// Offline role search. Each job is tuned in full games with the other
// pilots frozen. Change one decision profile at a time and score both sides.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024, type Role } from '../../src/2024/game'
import { MATCH_SECONDS, AUTO_SECONDS } from '../../src/2024/rules'
import { sides, type Alliance } from '../../src/2024/field'
import {
  baseline,
  trained,
  strategies,
  rolesFor,
  type Strategy,
  type Policy,
} from '../../src/2024/strategy'

await loadPhysics()

const trainingSeeds = [391, 6121]
// Pair both colors at every held-out seed, with disjoint role fixtures.
const testSeeds = [
  [2963, 7159, 867],
  [8012, 1639, 432],
  [5208, 2917, 9776],
]
const keys = ['cleanup', 'passer', 'specialist'] as const

function play(
  home: Strategy,
  away: Strategy,
  role: Role,
  side: Alliance,
  seed: number,
  policy: Policy,
  opponentPolicy: Policy,
) {
  const g = new Game2024({
    homeDefense: home,
    defense: away,
    role,
    side,
    seed,
    policy,
    opponentPolicy,
  })
  g.step(MATCH_SECONDS)
  if (g.role !== role || g.match.phase !== 'done' || g.away?.match.phase !== 'done')
    throw new Error('Incomplete fixture')
  const [ours, rival] = [g.home, g.away].map((t) => {
    const shots = t.launches.filter((l) => l.time > AUTO_SECONDS)
    return {
      earned: t.match.score - t.match.foulPoints,
      score: t.match.score,
      steals: t.steals,
      feeds: shots.filter((l) => l.target === 'pass').length,
      lead: {
        passes: shots.filter((l) => l.target === 'pass' && l.player === t.names[0]).length,
        goals: shots.filter((l) => l.scored && l.player === t.names[0]).length,
        steals: t.takeaways[0],
      },
    }
  })
  return { home, away, role, side, seed, policy, opponentPolicy, ours, rival }
}

function search(home: Strategy, intercept = false) {
  const reference = intercept ? trained : baseline
  const selected = { ...reference[home] }
  const seeds = intercept ? [4521, 930] : trainingSeeds
  for (const [index, role] of rolesFor(home).entries()) {
    if (intercept && role !== 'cycler') continue
    const job = intercept ? 'intercept' : keys[index]
    const candidates = [0, 1, 2] as const
    const totals = candidates.map((variant) => ({
      variant,
      earned: 0,
      allowed: 0,
      games: 0,
      utility: 0,
    }))
    for (const away of strategies) {
      if (away === home) continue
      for (const seed of seeds)
        for (const side of sides)
          for (const variant of candidates) {
            const row = play(
              home,
              away,
              role,
              side,
              seed,
              { ...reference[home], [job]: variant },
              reference[away],
            )
            console.log(JSON.stringify({ ...row, variant }))
            const entry = totals[variant]
            entry.games++
            entry.earned += row.ours.earned
            entry.allowed += row.rival.score
            // Optimize point differential, rewarding earned offense without
            // treating a foul by the rival as a successful scoring cycle.
            entry.utility += row.ours.earned - row.rival.score
          }
    }
    totals.sort((a, b) => b.utility - a.utility || b.earned - a.earned || a.variant - b.variant)
    selected[job] = totals[0].variant
    console.log(JSON.stringify({ home, job, totals }))
  }
  console.log(JSON.stringify({ home, selected }))
}
// Keep the rival on its installed policy when comparing before and after.
function evaluate(home: Strategy, policy: Policy) {
  for (const away of strategies)
    for (const [i, role] of rolesFor(home).entries())
      for (const seed of testSeeds[i])
        for (const side of sides)
          console.log(JSON.stringify(play(home, away, role, side, seed, policy, trained[away])))
}

const args = process.argv.slice(2)
const mode = args.find((arg) => arg.startsWith('--'))
const requested = args.find((arg) => !arg.startsWith('--'))
if (
  args.length !== Number(!!mode) + Number(!!requested) ||
  (mode && !['--evaluate', '--baseline', '--intercept'].includes(mode)) ||
  (requested && (!strategies.some((s) => s === requested) || mode === '--intercept'))
)
  throw new Error(
    'Usage: bun tools/2024/train.ts [--evaluate|--baseline] [double|steal|single] or --intercept',
  )
if (mode === '--intercept') search('steal', true)
else
  for (const home of strategies) {
    if (requested && requested !== home) continue
    if (mode) evaluate(home, (mode === '--baseline' ? baseline : trained)[home])
    else search(home)
  }
