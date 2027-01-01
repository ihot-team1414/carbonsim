// Offline policy search. Every rotation faces every other one in both
// roster slots with identical seeds, colors and 1414 roles for the rematch.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024, type GameOptions, type Rotation } from '../../src/2024/game'
import { supplyExit } from '../../src/2024/press'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'

await loadPhysics()

const rotations: Rotation[] = [
  { start: 31, finish: 77 },
  { start: 31, finish: 90 },
  { start: 25, finish: 95 },
  { start: 40, finish: 103 },
]
const fixtures = [
  { seed: 1414, side: 'blue', role: 'cleanup' },
  { seed: 51, side: 'red', role: 'passer' },
] as const
function play(options: GameOptions) {
  const game = new Game2024(options)
  game.step(MATCH_SECONDS)
  return [game.home, game.away!].map(({ match, launches }) => ({
    earned: match.score - match.foulPoints,
    score: match.score,
    feeds: launches.filter(
      (l) => l.target === 'pass' && l.time > AUTO_SECONDS && l.time < supplyExit,
    ).length,
  }))
}

function search() {
  const totals = rotations.map((rotation) => ({
    rotation,
    games: 0,
    earned: 0,
    against: 0,
    fitness: 0,
  }))
  for (let i = 0; i < rotations.length; i++) {
    for (let j = i + 1; j < rotations.length; j++) {
      for (const fixture of fixtures) {
        for (const [home, away] of [
          [i, j],
          [j, i],
        ]) {
          const scores = play({
            ...fixture,
            homeDefense: 'flex',
            defense: 'flex',
            rotation: rotations[home],
            opponentRotation: rotations[away],
          })
          console.log(JSON.stringify({ ...fixture, home, away, scores }))
          for (const [slot, index] of [home, away].entries()) {
            const t = totals[index]
            t.games++
            t.earned += scores[slot].earned
            t.against += scores[1 - slot].score
            // Reward earned offense, penalize points allowed (including
            // our fouls). No upside from drawing a penalty.
            t.fitness += 1.3 * scores[slot].earned - scores[1 - slot].score
          }
        }
      }
    }
  }
  const ranked = totals
    .sort((a, b) => b.fitness - a.fitness)
    .map((t) => ({
      rotation: t.rotation,
      games: t.games,
      earned: t.earned / t.games,
      against: t.against / t.games,
      fitness: t.fitness / t.games,
    }))
  console.log(JSON.stringify({ winner: ranked[0].rotation, ranked }))
}

// Evaluate the installed defaults on different seeds. Swapping tactics
// here checks both rosters against a persistent pass defender.
function evaluate() {
  const roles = { cleanup: [383, 4011, 84, 1918], passer: [5608, 820], defender: [1361, 601] }
  const modes = ['flex', 'contain'] as const
  for (const homeDefense of modes)
    for (const defense of modes) {
      for (const role of Object.keys(roles) as (keyof typeof roles)[]) {
        for (const side of ['blue', 'red'] as const)
          for (const seed of roles[role]) {
            const options = { homeDefense, defense, role, side, seed }
            console.log(JSON.stringify({ ...options, scores: play(options) }))
          }
      }
    }
}

if (process.argv.includes('--evaluate')) evaluate()
else search()
