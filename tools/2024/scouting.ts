// Matched full games. The evaluator reads ground truth after the pilots act.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024 } from '../../src/2024/game'
import { sides } from '../../src/2024/field'
import { AUTO_SECONDS, ENDGAME_START, MATCH_SECONDS } from '../../src/2024/rules'
import { rolesFor, strategies } from '../../src/2024/strategy'

await loadPhysics()

const [mode, color] = process.argv.slice(2)
if ((mode !== 'adaptive' && mode !== 'double') || (color && !sides.some((s) => s === color)))
  throw Error('Expected double|adaptive [blue|red]')
for (const defense of [...strategies, 'random'] as const)
  for (const [i, role] of rolesFor('double').entries())
    // Two fresh seeds per role, balanced across the rival coach's openings.
    for (const seed of [
      [16811, 42899],
      [57839, 90911],
      [31723, 71317],
    ][i])
      for (const side of sides) {
        if (color && side !== color) continue
        const g = new Game2024({ side, seed, role, defense, homeDefense: mode })
        const rival = g.away!
        g.step(AUTO_SECONDS)
        const opening = [g.match.score, rival.match.score]
        let correct = 0,
          unknown = 0,
          total = 0,
          first: number | undefined
        const reads: { at: number; plan: string }[] = []
        const changes = [{ at: g.time, plan: rival.tactic }]
        for (let j = 0; j < (MATCH_SECONDS - AUTO_SECONDS) * 10; j++) {
          g.step(0.1)
          if (changes.at(-1)!.plan !== rival.tactic)
            changes.push({ at: g.time, plan: rival.tactic })
          if (j >= (ENDGAME_START - AUTO_SECONDS) * 10 || !g.scout) continue
          const read = g.scout.estimate
          if (read) first ??= g.time
          if ((reads.at(-1)?.plan ?? '?') !== (read ?? '?'))
            reads.push({ at: g.time, plan: read ?? '?' })
          if (j < 100) continue
          total++
          if (!read) unknown++
          else if (read === rival.tactic) correct++
        }
        if (g.match.phase !== 'done') throw Error('Incomplete match')
        console.log(
          JSON.stringify({
            mode,
            defense,
            role,
            seed,
            side,
            opening,
            ours: g.match.score,
            earned: g.match.score - g.match.foulPoints,
            theirs: rival.match.score,
            margin: g.match.score - rival.match.score,
            correct,
            unknown,
            total,
            first,
            changes,
            reads,
            switches: g.scout?.switches,
          }),
        )
      }
