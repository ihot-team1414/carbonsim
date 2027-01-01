// Matched Teleop diagnostics. Duration measures proximity and motion, not
// whether the referee declared a pin or whether a particular play was useful.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024 } from '../../src/2024/game'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'
import { X } from '../../src/2024/field'

await loadPhysics()

const fixtures = [
  [16811, 'cleanup', 'adaptive', 'double'],
  [1414, 'cycler', 'steal', 'double'],
  [930, 'cycler', 'steal', 'double'],
  [31723, 'stage', 'adaptive', 'double'],
  [57839, 'passer', 'adaptive', 'double'],
  [1414, 'stage', 'adaptive', 'steal'],
  [51, 'cleanup', 'adaptive', 'single'],
  [16811, 'cleanup', 'adaptive', 'steal'],
  [57839, 'passer', 'adaptive', 'single'],
] as const

function duration() {
  let samples = 0,
    longest = 0
  return {
    tick(active: boolean) {
      samples = active ? samples + 1 : 0
      longest = Math.max(longest, samples)
    },
    get seconds() {
      return longest / 10
    },
  }
}
const side = process.argv.slice(2).find((arg) => arg !== '--equal') ?? 'blue'
if (side !== 'blue' && side !== 'red') throw new Error('Expected blue or red')
for (const [seed, role, homeDefense, defense] of fixtures) {
  const game = new Game2024({
    seed,
    role,
    side,
    homeDefense,
    defense,
    difficulty: 'overpowered',
    equalRobots: process.argv.includes('--equal'),
    comms: 'noisy',
  })
  const away = game.away!
  const rail = game.home.players.flatMap((a) =>
    away.players.map((b) => {
      const counter = duration()
      return {
        counter,
        tick() {
          const r = a.body,
            s = b.body
          counter.tick(
            Math.min(r.z, s.z) > 6 &&
              Math.hypot(r.x - s.x, r.z - s.z) < 1.55 &&
              Math.max(Math.hypot(r.vx, r.vz), Math.hypot(s.vx, s.vz)) < 0.5,
          )
        },
      }
    }),
  )
  const pocket = game.home.players.map(() => duration())
  for (let i = 0; i < MATCH_SECONDS * 10; i++) {
    game.step(0.1)
    if (away.tactic !== defense) throw new Error('Opponent changed strategy')
    if (i < AUTO_SECONDS * 10) continue
    for (const pair of rail) pair.tick()
    game.home.players.forEach((p, k) =>
      pocket[k].tick(!p.held && X(side, p.body.x) > 11 && p.body.z < 3.5),
    )
  }
  if (game.match.phase !== 'done' || away.match.phase !== 'done')
    throw new Error('Incomplete match')
  console.log(
    JSON.stringify({
      equalRobots: game.equalRobots,
      side,
      seed,
      role,
      homeDefense,
      defense,
      home: game.match.score,
      away: away.match.score,
      slowRail: Math.max(...rail.map((r) => r.counter.seconds)),
      emptyPocket: Math.max(...pocket.map((p) => p.seconds)),
      switches: game.scout?.switches.map((s) => [+s.at.toFixed(1), s.read, s.plan]),
    }),
  )
}
