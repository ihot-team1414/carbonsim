// One row per complete game. Interceptions count only the first pickup
// of an opposing Teleop pass, excluding rebounds from missed shots.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024 } from '../../src/2024/game'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'
import type { Alliance2024 } from '../../src/2024/alliance'
import { openings } from './openings'

await loadPhysics()

function record(team: Alliance2024, { notes }: Game2024) {
  const { match } = team
  const passes = team.launches.filter((l) => l.target === 'pass' && l.time > AUTO_SECONDS)
  const lost = passes.filter((l) => l.intercepted)
  const far = passes.filter((l) => l.zone === 'Opponent wing')
  // A ring can change sides multiple times. Count its final destination
  // only once per team. Every new dispatch from the Source has a new ID.
  const distinct = new Set(lost.map((l) => l.id))
  const conceded = [...distinct].filter((id) => {
    const goal = notes[id].scoredFor
    return goal !== undefined && goal !== team.side
  })
  const windows = match.windows.map((w) => w.shots.length)
  return [
    match.score,
    match.foulPoints,
    passes.length,
    lost.length,
    far.length,
    far.filter((l) => l.intercepted).length,
    distinct.size,
    conceded.length,
    windows.length,
    windows.filter((n) => n === 4).length,
    match.counts.amplified,
  ]
}

const set = process.argv[2] ?? 'all'
if (!['all', 'validation', 'linked'].includes(set))
  throw Error('Expected all, validation or linked')
const policy = process.argv[3] ?? 'adapt'
const passPolicy = policy === 'area' ? 'adapt' : policy
if (passPolicy !== 'adapt' && passPolicy !== 'intercept' && passPolicy !== 'original')
  throw Error('Expected original, intercept, adapt or area')
const columns = [
  'score',
  'foulPoints',
  'passes',
  'lost',
  'farPasses',
  'farLost',
  'lostNotes',
  'lostNotesScoredAgainst',
  'windows',
  'full',
  'amplified',
]
console.log(
  [
    'batch',
    'policy',
    'seed',
    'side',
    'role',
    'rival',
    'difficulty',
    ...columns,
    ...columns.map((k) => 'away_' + k),
  ].join(','),
)
for (const opening of openings()) {
  const seed = opening.seed + (set === 'validation' ? 13867 : 0)
  if (set === 'linked' && (seed !== 72579 || opening.side !== 'red')) continue
  const g = new Game2024({
    ...opening,
    seed,
    passPolicy,
    passVision: policy === 'area' ? 'area' : 'previous',
  })
  g.step(MATCH_SECONDS)
  const rival = g.away!
  if (g.match.phase !== 'done' || rival.match.phase !== 'done') throw Error('Missing horn')
  console.log(
    [
      set,
      policy,
      seed,
      opening.side,
      opening.role,
      opening.defense,
      opening.difficulty,
      ...record(g.home, g),
      ...record(rival, g),
    ].join(','),
  )
}
