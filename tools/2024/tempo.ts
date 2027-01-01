// Offline scoring only. Never expose a solved possession or a future
// crossing to the pilots. Use the same openings as workrate.ts.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024 } from '../../src/2024/game'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'
import { openings } from './openings'

await loadPhysics()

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

// Use a second, non-overlapping set of seeds for validation.
const set = process.argv[2] ?? 'all'
const offset = set === 'validation' ? 13867 : 0
if (!['all', 'cleanup', 'rotation', 'linked', 'single', 'validation'].includes(set))
  throw Error('Expected all, cleanup, rotation, linked, single or validation')
console.log(
  'seed,side,role,rival,difficulty,max1414,excess1414,maxTeam,excessTeam,windows,amplified,full,notes,earned,score,against,awayAmplified,waitTeam,stillTeam,still1414,hold1414,still30to40,regular,partialWithoutMiss,latePartial,g414',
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
  const g = new Game2024({ ...options, seed: seed + offset })
  let wait = 0,
    stillTeam = 0,
    still1414 = 0,
    streak = 0,
    longest = 0,
    opening = 0
  const team = g.home
  const gaps = team.players.map(() => new Gap())
  for (let j = 1; j <= MATCH_SECONDS * hz; j++) {
    g.step(1 / hz)
    if (j <= AUTO_SECONDS * hz || j > (MATCH_SECONDS - 5.6) * hz) continue
    const { defender, contester, actions } = team
    team.players.forEach((p, k) => {
      // Loaded waiting is invisible to the possession gap. Low speed
      // also includes aiming and feed time, so report the action separately.
      const still = !!p.held && g.match.charge === 2 && Math.hypot(p.body.vx, p.body.vz) < 0.25
      if (actions[k] === 'Wait for supply') wait++
      if (still) stillTeam++
      if (p === team.lead) {
        streak = still ? streak + 1 : 0
        longest = Math.max(longest, streak)
        if (still) {
          still1414++
          if (j > 30 * hz && j <= 40 * hz) opening++
        }
      }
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
  // Count attempts by launch time only for partial bursts. A successful
  // crossing after the deadline belongs to ordinary scoring.
  const partial = m.windows.filter((w) => w.shots.length < 4)
  const clean = partial.filter(
    (w) =>
      !g.launches.some(
        (l) => l.target === 'speaker' && !l.scored && l.time >= w.start && l.time < w.start + 10,
      ),
  )
  console.log(
    [
      seed + offset,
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
      wait / hz,
      stillTeam / hz,
      still1414 / hz,
      longest / hz,
      opening / hz,
      m.counts.speaker,
      clean.length,
      partial.filter((w) => w.start + 10 > MATCH_SECONDS).length,
      g.referee.calls.filter((c) => c.side === side && c.rule === 'G414').length,
    ].join(','),
  )
}
