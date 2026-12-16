// Sample all six jobs, including both sides of lineup changes. The offline
// distance check uses the solved world and never feeds a controller.
import { Game2024 } from '../../src/2024/game'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'
import { sides } from '../../src/2024/field'
import { strategies } from '../../src/2024/strategy'

const hz = 10
const park = MATCH_SECONDS - 11.5
class Streak {
  private ticks = 0
  total = 0
  longest = 0
  constructor(private minimum: number) {}
  sample(active: boolean) {
    if (active) {
      this.ticks++
      return
    }
    if (this.ticks >= this.minimum * hz) {
      this.total += this.ticks
      this.longest = Math.max(this.longest, this.ticks)
    }
    this.ticks = 0
  }
}

const set = process.argv[2] ?? 'cleanup'
if (set !== 'cleanup' && set !== 'rotation') throw Error('Expected cleanup or rotation')
const difficulty = set === 'rotation' ? 'standard' : 'overpowered'
const roles = set === 'rotation' ? (['passer', 'stage'] as const) : (['cleanup'] as const)
console.log(
  'seed,side,role,rival,difficulty,alliance,autoIdle,idle,longest,remote,passes,deliveries,goals,notePoints,foulPoints,score',
)
for (const role of roles)
  for (const [i, defense] of strategies.entries())
    for (const base of set === 'rotation' ? [role === 'passer' ? 46900 : 47779] : [46021, 71993])
      for (const side of sides) {
        const seed = base + 293 * i
        const g = new Game2024({
          seed,
          side,
          role,
          defense,
          homeDefense: 'adaptive',
          comms: 'noisy',
          difficulty,
        })
        const teams = [g.home, g.away!]
        const rows = teams.map((t) =>
          t.players.map(() => ({
            auto: new Streak(1),
            idle: new Streak(1),
            remote: new Streak(4),
          })),
        )
        for (let i = 1; i <= park * hz; i++) {
          g.step(1 / hz)
          const auto = i <= AUTO_SECONDS * hz
          const floor = g.notes.filter((n) => n.state === 'floor')
          teams.forEach((t, k) =>
            t.players.forEach((p, j) => {
              const b = p.body
              const free = !p.held && !p.pinCount && !p.command.climb && p.impact < 1
              const slow = free && Math.hypot(b.vx, b.vz) < 0.25
              const far = (q: { x: number; z: number }) => Math.hypot(q.x - b.x, q.z - b.z) > 2
              const row = rows[k][j]
              row.auto.sample(auto && slow)
              row.idle.sample(!auto && slow)
              row.remote.sample(
                !auto && free && floor.every(far) && teams[1 - k].players.every((o) => far(o.body)),
              )
            }),
          )
        }
        g.step(MATCH_SECONDS - park)
        teams.forEach((t, k) => {
          if (t.match.phase !== 'done') throw Error('Missing horn')
          const team = rows[k]
          for (const row of team) for (const s of Object.values(row)) s.sample(false)
          const seconds = (key: keyof (typeof team)[number]) =>
            team.reduce((n, r) => n + r[key].total, 0) / hz
          const passes = t.launches.filter((l) => l.target === 'pass')
          const received = passes.filter(
            (l) => l.receivedBy && l.player !== l.receivedBy && !l.intercepted,
          )
          console.log(
            [
              seed,
              side,
              role,
              defense,
              difficulty,
              k ? 'away' : 'home',
              seconds('auto'),
              seconds('idle'),
              Math.max(...team.map((r) => r.idle.longest)) / hz,
              seconds('remote'),
              passes.length,
              received.length,
              t.credits.length,
              t.match.notePoints,
              t.match.foulPoints,
              t.match.score,
            ].join(','),
          )
        })
      }
