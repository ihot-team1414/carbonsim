// Print one matched row for each opening. Run with blue and red separately
// or omit the color to run the complete set in one process.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024 } from '../../src/2024/game'
import { sides } from '../../src/2024/field'
import { MATCH_SECONDS } from '../../src/2024/rules'
import { rolesFor, strategies } from '../../src/2024/strategy'

await loadPhysics()

const color = process.argv[2]
if (color && !sides.some((s) => s === color)) throw Error('Expected blue or red')
const profiles = [
  { comms: 'instant', difficulty: 'standard' },
  { comms: 'noisy', difficulty: 'standard' },
  { comms: 'noisy', difficulty: 'overpowered' },
  { comms: 'instant', difficulty: 'overpowered' },
] as const
console.log(
  [
    'side',
    'opponent',
    'role',
    'seed',
    ...profiles.flatMap(({ comms, difficulty }) =>
      ['ours', 'theirs', 'switches', 'sent', 'lost'].map((field) =>
        [comms, difficulty, field].join('_'),
      ),
    ),
  ].join(','),
)
for (const side of sides) {
  if (color && side !== color) continue
  for (const defense of [...strategies, 'random'] as const)
    for (const [i, role] of rolesFor('double').entries()) {
      const seed = [16811, 57839, 31723][i]
      const row: (string | number)[] = [side, defense, role, seed]
      for (const profile of profiles) {
        const g = new Game2024({ side, seed, role, defense, homeDefense: 'adaptive', ...profile })
        g.step(MATCH_SECONDS)
        if (g.match.phase !== 'done' || g.away?.match.phase !== 'done')
          throw Error('Incomplete game')
        const calls = g.home.radio
        row.push(
          g.match.score,
          g.away.match.score,
          g.scout!.switches.length,
          calls?.sent ?? 0,
          calls?.lost ?? 0,
        )
      }
      console.log(row.join(','))
    }
}
