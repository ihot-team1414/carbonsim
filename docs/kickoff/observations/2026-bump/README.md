# Fuel rebounds on the Bump and inside the Hub

The same ball can hit two grades of HDPE on one trip. The [Bump](https://firstfrc.blob.core.windows.net/frc2026/Manual/2026GameManual.pdf#page=25)
has a 12.7 mm textured face at 15°. The [Hub deck](../../../2026/counter.md) has
6.35 mm white sheet at 21°. Each assembly has different supports. The ratios
below include the effects of panel motion, spin, ball condition and mounting.
They apply to Fuel on these assemblies. There is no evidence here for changing
the bounce of all plastic stock.

| Assembly | Evidence | Normal speed ratio in the solver |
| --- | --- | ---: |
| Textured Bump | Four paired-camera rebounds, median 0.666 | 0.65 |
| Clear Hub funnel | Three single-camera rebounds, median 0.324 | 0.32 |
| White Hub deck | One partially hidden departure and two conditional upper bounds | 0.37 |

[Ten contacts with frame numbers and speed estimates](contacts.csv) ·
[Season settings](../../../../src/2026/fuel.ts) ·
[Mounted Bump test](../../../../tests/rebuiltRamp.test.ts) ·
[Hub tests](../../../../tests/rebuiltCounter.test.ts)

## Sacramento Q21

Both the wide and inset views show the approach and departure in
[these four plays](https://www.thebluealliance.com/match/2026casac_qm21).
Each contact is on the red Bump’s alliance-facing slope, at least 11 cm
inside the edge. Speeds are magnitudes perpendicular to the panel in m/s.

| HD frame | Incoming | Outgoing | Ratio | Middle 90% of refits |
| ---: | ---: | ---: | ---: | ---: |
| [2456][s1] | 4.51 | 3.10 | 0.686 | 0.648–0.726 |
| [4096][s2] | 5.54 | 3.51 | 0.634 | 0.614–0.663 |
| [7156][s3] | 4.89 | 3.32 | 0.680 | 0.651–0.717 |
| [7170][s3] | 4.53 | 2.96 | 0.652 | 0.618–0.689 |

Use zero-based 1920 × 1080 frames. The 60 Hz video updates about every
second frame. Sample frame 2n at 30 Hz tick n, excluding held poses.
The [centre observations](observations.csv) give the HD and 854 × 480
calibration coordinates, camera 0 for the wide view and 1 for the inset.
In [the camera fits](cameras.json), each row holds the camera position in
WPILib metres, fixed-axis XYZ Euler angles in radians, focal length, principal
point and two radial distortion coefficients. Subtract the camera position,
map (X,Y,Z) to (X,−Z,Y), rotate, divide by depth and apply the radial factor
1 + k₁r² + k₂r⁴ before scaling to pixels. The wide and red inset landmark
fits have RMS errors of 0.89 and 1.06 calibration pixels. Add 0.43 ticks
to the inset timestamps for the red side.

Fit the time, point on the finite face, small per-view offsets and two
independent velocities jointly by reprojection error. At contact put the
centre 75 mm from the panel along its normal (±sin 15°, 0, cos 15°). Use
WPILib X toward Red, Y away from the wide camera, Z up. For the free arcs
use gravity 9.80665 m/s² and quadratic drag −0.031 |v|v, based on
[team 5987’s descent estimate](https://www.chiefdelphi.com/t/518256/1).
Divide outgoing normal speed by incoming normal speed. The fit has no
friction or rebound target. The [results](results.csv) include shorter
windows, fits omitting the contact frame and a Runge–Kutta check.
[Triangulating paired rays](triangulated.csv) gives 0.672, 0.624, 0.678
and 0.632 when fitting the relative camera timing.

Across 160 refits varying camera landmarks, timing, centre picks, slope,
crest, ball size, drag and arc acceleration, the middle 90% of medians was
0.642–0.691. That measures sensitivity to the reconstruction. Four clearly
visible bounces in one match cannot establish the population distribution.
Three more contacts lose the second camera on departure. Two faster shots
near 7.1 m/s give about 0.63. A slower, single-view
[Pikes Peak Q1](https://www.youtube.com/watch?v=qvK9pHMQIFI&t=135s)
contact gives [0.710 at 1.94 m/s](pikes-results.csv) on the Blue Bump.

## Timing check in the game

Use the incoming velocities in the fit table and compare with the next
[observed carpet contact](landing-check.csv). Flight duration is
`(observed_tick − tick) / 30`. The regression starts each trajectory
slightly over a step before impact, varies the phase four ways and lets
the field determine departure and landing. The first four trajectories
give the following median absolute errors, in seconds. The two additional
landing checks use frames 5140 and 10092.

| Fuel setting on the Bump | 60 Hz | 120 Hz | 240 Hz |
| --- | ---: | ---: | ---: |
| 0.47 | 0.156 | 0.168 | 0.173 |
| 0.65 | 0.021 | 0.025 | 0.025 |
| 0.66 | 0.017 | 0.022 | 0.027 |

At 0.65 all six returns stay within two 30 Hz video ticks over the tested
rates and phases. The lower setting within the measured range limits
overshoot in the 60 Hz game. The reconstruction and the landing check
share the incoming track. This is a consistency check on the solver.

## FIRST Field Tour

The [early][t1] and [later][t2] sequences show the inside of the Hub.
The repeated early shot is counted once. Register the fixed hardware in
the 29.97 Hz view, fit the camera to 29 landmarks and use colour thresholds
to estimate the ball’s centre and apparent radius. Constrain the centre at
contact to the [STEP surface](../../../2026/counter.md#funnel-and-deck)
plus the ball radius. A free apparent-radius bias allows for blur and
clipping. The single view leaves more uncertainty in depth and spin.

The [three usable funnel hits](hub-results.csv) at frames 616, 3269 and 3291
give ratios 0.339, 0.324 and 0.236. Omitting apparent size raises these to
about 0.37, 0.34 and 0.31. Exclude the much closer rim hit at frame 598.
The thin polycarbonate faces are modelled separately from the aluminium lip.

For the deck, mask the metal edge and fit only the visible yellow arc.
At frames 608 and 3279 the metal would obscure the centre above about
1.36 m for the measured rays. With **no hidden second impact**, this limits
the two rebounds to about 0.42 and 0.44. Changing how the first outline
is extracted changes its result substantially. The [second track](rim-results.csv)
gives 0.37, with a 0.29–0.45 range in the refits. This value is provisional.
An unseen rim strike or a different panel deflection could change it.

[s1]: https://www.youtube.com/watch?v=e6BkyVPaI7E&t=40s
[s2]: https://www.youtube.com/watch?v=e6BkyVPaI7E&t=67s
[s3]: https://www.youtube.com/watch?v=e6BkyVPaI7E&t=118s
[t1]: https://www.youtube.com/watch?v=zwwqWDAw2JU&t=19s
[t2]: https://www.youtube.com/watch?v=zwwqWDAw2JU&t=108s
