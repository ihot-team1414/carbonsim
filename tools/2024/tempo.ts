// Offline scoring only. Never expose a solved possession or a future
// crossing to the pilots. Use the same openings as workrate.ts.
import { Game2024 } from '../../src/2024/game'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'
import { openings } from './openings'

const hz = 10
// Count only the tail past six seconds of each uninterrupted gap.
// Two short transits are cheaper than one long empty lap.
class Gap {
  ticks = 0
  max = 0
  excess = 0
  sample(empty: boolean) {
    this.ticks = empty ? this.ticks + 1 : 0
    this.max = Math.max(this.ticks, this.max)
    if (this.ticks > 6 * hz) this.excess++
  }
}

const set = process.argv[2] ?? 'all'
if (!['all', 'cleanup', 'rotation', 'linked', 'single'].includes(set))
  throw Error('Expected all, cleanup, rotation, linked or single')
console.log(
  'seed,side,role,rival,difficulty,max1414,excess1414,maxTeam,excessTeam,windows,amplified,full,notes,earned,score,against,awayAmplified',
)
for (const options of openings()) {
  const { seed, side, role, defense, difficulty } = options
  const cleanup = role === 'cleanup'
  if (
    (set === 'cleanup' && !cleanup) ||
    (set === 'rotation' && cleanup) ||
    (set === 'linked' && (seed !== 72579 || side !== 'red')) ||
    (set === 'single' && defense !== 'single')
  )
    continue
  const g = new Game2024(options)
  const team = g.home
  const gaps = team.players.map(() => new Gap())
  for (let j = 1; j <= MATCH_SECONDS * hz; j++) {
    g.step(1 / hz)
    if (j <= AUTO_SECONDS * hz || j > (MATCH_SECONDS - 5.6) * hz) continue
    const { defender, contester } = team
    team.players.forEach((p, k) => {
      const name = team.names[k]
      gaps[k].sample(
        !p.held &&
          defender !== name &&
          contester !== name &&
          !team.passers.some((r) => r.player === p && r.screening),
      )
    })
  }
  const m = g.match,
    away = g.away!.match
  if (m.phase !== 'done' || away.phase !== 'done') throw Error('Missing horn')
  const buckets = m.windows.map((w) => w.shots.length)
  if (buckets.reduce((n, x) => n + x, 0) !== m.counts.amplified)
    throw Error('Missing window credit')
  console.log(
    [
      seed,
      side,
      role,
      defense,
      difficulty,
      gaps[0].max / hz,
      gaps[0].excess / hz,
      Math.max(...gaps.map((r) => r.max)) / hz,
      gaps.reduce((n, r) => n + r.excess, 0) / hz,
      buckets.join('|'),
      m.counts.amplified,
      buckets.filter((n) => n === 4).length,
      m.notePoints,
      m.score - m.foulPoints,
      m.score,
      away.score,
      away.counts.amplified,
    ].join(','),
  )
}
