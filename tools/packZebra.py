"""Pack synchronized Einstein teleop segments from analyzeMatches.py's cache."""
import html
import json
from pathlib import Path
import re

import numpy as np
from scipy.ndimage import gaussian_filter1d, map_coordinates
from scipy.signal import savgol_filter

ROOT = Path(__file__).resolve().parents[1]
# Only these eight cached playoffs have telemetry for all six robots.
# Stay in teleop, with low speeds near the shared turnarounds where possible.
WINDOWS = {
    6: (52.8, 94.0),
    4: (23.2, 67.4),
    5: (38.8, 92.4),
    8: (29.6, 80.2),
    9: (29.0, 69.0),
    10: (35.4, 78.0),
    12: (52.8, 97.4),
    13: (78.0, 129.0),
}
HZ = 5
CENTER = -5.3226
MIN_X, MAX_Z = CENTER - 8.270526, 1.2602 + 4.008088
BUMPER = 0.45085


def read_tracks(game, start, end):
    page = (ROOT / f'output/matches/{game}.html').read_text()
    record = re.search('data-zebramotionworks="([^"]+)"', page)
    data = json.loads(html.unescape(record[1]))
    assert data['key'] == f'2023cmptx_{game}'
    times = np.asarray(data['times'])
    # Keep the original 10 Hz timestamps in lockstep, including filter padding.
    first, last = round(10 * start), round(10 * end)
    window = slice(first - 4, last + 5)
    np.testing.assert_allclose(times[window], np.arange(first - 4, last + 5) / 10)
    teams, tracks = [], []
    for color in ('blue', 'red'):
        for bot in data['alliances'][color]:
            team = int(bot['team_key'][3:])
            teams.append(dict(team=team, alliance=color))
            # Red starts at low Zebra X. Y increases away from the loading
            # stations, toward the negative-Z cable lane in the field STEP.
            xy = np.array([bot['xs'], bot['ys']], dtype=float).T[window]
            tracks.append([MIN_X, MAX_Z] + xy * [.3048, -.3048])
    tags = np.stack(tracks)
    assert len({bot['team'] for bot in teams}) == 6
    assert np.isfinite(tags).all()
    assert np.linalg.norm(np.diff(tags, axis=1), axis=2).max() < .68
    assert 10 % HZ == 0
    return teams, savgol_filter(tags, 9, 3, axis=1)[:, 4:-4:10 // HZ]


# Same inside faces, dividers and station side guards as navigation.fieldClear.
# Keep the ramp ends open. Several robots drive straight over the decks.
def obstacles():
    yield -.411, 1.57, 2.739, 2.752
    yield 2 * CENTER - 1.57, 2 * CENTER + .411, 2.739, 2.752
    yield CENTER - 7.914, 2 * CENTER - 1.57, -3, 2.74
    for x in (CENTER - 4.384326, CENTER + 4.384326):
        for z in (-.004307 - 1.2319, -.004307 + 1.2319):
            yield x - .6604, x + .6604, z - .003175, z + .003175


def smooth(values, sigma):
    return gaussian_filter1d(values, sigma, axis=1, mode='mirror')


def heading(points):
    # Tags have no heading. Estimate a swerve drive turning through midfield
    # to face each end wall, without spinning in response to tag jitter.
    u = np.clip(.5 + (points[:, :, 0] - CENTER) / 7, 0, 1)
    return smooth(np.pi * (1 - u * u * (3 - 2 * u)), 1.5)


def project_field(points, yaw):
    x, z = points.transpose(2, 0, 1)
    r = BUMPER * (np.abs(np.cos(yaw)) + np.abs(np.sin(yaw))) + .055
    x[:] = np.clip(x, CENTER - 7.914 + r, 1.57 - r)
    z[:] = np.clip(z, 1.2602 - 4.008088 + r, MAX_Z - r)
    for a, b, c, d in obstacles():
        gaps = np.stack([x - a + r, b - x + r, z - c + r, d - z + r])
        side = gaps.argmin(axis=0)
        depth = np.maximum(gaps.min(axis=0), 0)
        x += depth * np.select([side == 0, side == 1], [-1, 1])
        z += depth * np.select([side == 2, side == 3], [-1, 1])


def separate(points):
    # Tag locations differ from chassis centers. Separate close passes using
    # circumscribed bumper circles, sharing the displacement between robots.
    for i in range(len(points)):
        for j in range(i):
            delta = points[i] - points[j]
            distance = np.linalg.norm(delta, axis=1, keepdims=True)
            shift = .5 * delta * np.maximum(0, 1.31 / np.maximum(distance, 1e-9) - 1)
            points[i] += shift
            points[j] -= shift


def fit(tags):
    # Sample the same mirrored uniform cubic as the player, including the
    # intervals between controls. Spread corrections over neighbouring knots
    # to avoid sudden speed changes at the edge of a constraint.
    step = 10  # 50 Hz clearance checks
    t = np.arange((tags.shape[1] - 1) * step + 1) / step

    def sample(a):
        return np.array([[map_coordinates(col, [t], mode='mirror', prefilter=False)
                          for col in row.T] for row in a]).transpose(0, 2, 1)

    yaw = heading(tags)
    angles = sample(yaw[:, :, None])[:, :, 0]
    controls = smooth(tags, .85)
    for iteration in range(300):
        # The acceleration at a knot is the centered second difference
        # divided by dt². Its magnitude between knots cannot exceed that
        # of the two endpoints. Ease hard stops, including both reversals.
        bend = np.diff(np.pad(controls, ((0, 0), (1, 1), (0, 0)), 'reflect'), 2, axis=1)
        acceleration = np.linalg.norm(bend, axis=2, keepdims=True) * HZ**2
        controls += .4 * bend * np.maximum(0, 1 - 5.5 / np.maximum(acceleration, 1))
        curve = sample(controls)
        corrected = curve.copy()
        project_field(corrected, angles)
        # A second robot can push a projected center back toward a fixture.
        # Check field and pair constraints independently before stopping.
        field_error = np.abs(corrected - curve).max()
        separate(corrected)
        correction = corrected - curve
        # Stop when the fitted spline is comfortably inside our clearance
        # margins, leaving room for rounding and between-sample motion.
        if (iteration >= 120 and field_error < .03
                and np.abs(correction).max() < .015 and acceleration.max() < 5.6):
            break
        controls += smooth(correction, step)[:, ::step]
    return np.dstack([controls, yaw])


def main():
    output = [
        '// Generated by tools/packZebra.py from cached Zebra MotionWorks data.',
        f'export const zebraHz = {HZ}',
        '// Interleaved world X, Z (mm), unwrapped estimated yaw (mrad).',
        "export const zebraData: { match: string; start: number; end: number; teams: { team: number; alliance: 'red' | 'blue' }[]; controls: number[][] }[] = [",
    ]
    for n, (start, end) in WINDOWS.items():
        game = f'sf{n}m1'
        teams, tags = read_tracks(game, start, end)
        controls = fit(tags)
        output.extend([
            '  {',
            f"    match: '2023cmptx_{game}', start: {start}, end: {end},",
            '    teams: [',
            *[f"      {{ team: {t['team']}, alliance: '{t['alliance']}' }}," for t in teams],
            '    ],',
            '    controls: [',
        ])
        for team, track in zip(teams, controls):
            output.append(f"      [ // {team['team']}")
            values = np.rint(track * 1000).astype(int).ravel()
            for i in range(0, len(values), 15):
                output.append('        ' + ','.join(map(str, values[i:i + 15])) + ',')
            output.append('      ],')
        output.extend(['    ],', '  },'])
    output.append(']')
    (ROOT / 'src/2023/zebraData.ts').write_text('\n'.join(output) + '\n')


if __name__ == '__main__':
    main()
