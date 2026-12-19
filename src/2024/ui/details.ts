import type { Frame } from '../replay'
import type { Strategy } from '../strategy'
import { strategyNames } from '../strategy'
import trials from './interceptions2024.csv?raw'

export const trialDownload = 'data:text/csv;charset=utf-8,' + encodeURIComponent(trials)
export const lineup: Record<Strategy, string> = {
  double:
    'Two suppliers feed one scorer. Our rail passer can send a short pass to a midfield receiver, who redirects it toward the Speaker.',
  steal:
    'Two cyclers share scoring and hunting. Either can steal, pass home or disrupt an exposed pickup while the guard covers the rail.',
  single:
    'One passer supplies cleanup. The defender tracks one loaded runner between the truss and the wall, then releases and reacquires.',
}

// Table and download use identical CSV data.
const [header, ...lines] = trials
  .trim()
  .split(/\r?\n/)
  .map((line) => line.split(','))
const rows = lines.map((line) => Object.fromEntries(header.map((h, i) => [h, line[i]])))
const labels = {
  original: 'Previous relay',
  intercept: 'Both steal',
  adapt: 'Adjusted relay',
  area: '1414 only',
}

export function policies(filter: string) {
  return Object.entries(labels).map(([key, label]) => {
    const games = rows.filter((r) => r.policy === key && (filter === 'all' || r.rival === filter))
    const wins = games.filter((r) => Number(r.score) > Number(r.away_score)).length
    const total = (key: string) => games.reduce((sum, r) => sum + Number(r[key]), 0)
    const average = (key: string) => (total(key) / games.length).toFixed(1)
    return {
      key,
      label,
      wins: `${wins}/${games.length}`,
      score: `${average('score')}–${average('away_score')}`,
      boosts: `${((100 * total('full')) / total('windows')).toFixed(1)}%`,
    }
  })
}

const title = (text: string) => text[0].toUpperCase() + text.slice(1)

export function describe(frame: Frame) {
  const { home, away, scout, match } = frame
  const chosen = frame.insight.options.find((o) => o.chosen)
  const info = [
    chosen && !frame.liveDrive ? 'Target · ' + chosen.label : '',
    Math.hypot(frame.robot.vx, frame.robot.vz).toFixed(1) + ' m/s',
    frame.held ? 'Note in robot' : frame.sightings.length + ' floor Notes seen',
    match.amplified ? match.ampShotsLeft + ' amplified shots left' : match.charge + '/2 Amp charge',
  ]
  const calls = title(frame.comms)
  const vision = away?.perfect ? 'Overpowered' : 'Standard'

  const radio = home.radio
  return {
    choice: info.filter(Boolean).join('  ·  '),
    scout: scout
      ? [
          scout.estimate
            ? '1414 reads ' + strategyNames[scout.estimate] + '.'
            : match.phase === 'auto'
              ? 'Scouting starts in Teleop.'
              : 'No confirmed opponent read.',
          match.phase !== 'auto' && scout.reason,
          match.phase !== 'auto' &&
            scout.plan &&
            scout.plan !== home.tactic &&
            'Proposed switch to ' + strategyNames[scout.plan] + '.',
          match.phase !== 'auto' && (frame.liveDrive ? 'Live drive holds the lineup.' : scout.hold),
        ]
          .filter(Boolean)
          .join(' ')
      : '',
    config: [
      'Seed ' + frame.seed,
      frame.traffic && frame.homeDefense === 'adaptive' ? 'Adaptive' : '',
      frame.traffic ? calls + ' calls' : 'Solo practice',
      away ? vision + ' vision' : '',
      away &&
        (frame.passVision === 'area' ? 'Precise forecasts · 1414 only' : 'Previous pass model'),
      (frame.autoAmplify ? 'Auto' : 'Manual') + ' amplification',
    ]
      .filter(Boolean)
      .join(' · '),
    forecast: !away
      ? ''
      : frame.passVision === 'area'
        ? 'P1, P2 and all three rivals get a direction and one square on an 8 × 4 grid. Each square is about 2 m wide. They can move toward it, but must see the Note on the floor to target the pickup. Even instant calls and Overpowered vision leave the bounce location and time uncertain.'
        : 'The previous model lets both teams predict individual landing points for interceptions. Overpowered rivals can project a flight from one observation. The other robots need two.',
    sensors: away
      ? `This match uses ${calls} calls and ${vision} rival vision.` +
        (radio?.sent ? ` Our radio has lost ${radio.lost} of ${radio.sent} transmissions.` : '')
      : 'Solo practice uses 1414’s own camera. Team calls and rival vision apply when match traffic is on.',
  }
}
