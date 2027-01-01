// Repeat a single Source cycle with a live rail guard. The other four
// jerseys stay at their starts, outside both routes. Stop at the release.
// Use passing.ts to measure actual receptions with all six pilots active.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024, tickSeconds } from '../../src/2024/game'
import { sides, X, sign } from '../../src/2024/field'
import { draw } from '../../shared/sim'
import { clearFloor, place } from '../../tests/encoreStage'

await loadPhysics()

const [batch = 'first', count = '6', guardMode = 'rail'] = process.argv.slice(2)
if (
  !['rail', 'pursuit'].includes(guardMode) ||
  !['first', 'second'].includes(batch) ||
  !Number.isSafeInteger(+count) ||
  +count < 1
)
  throw Error('Expected first|second [starts per matchup] [rail|pursuit]')
const guards = guardMode === 'rail' ? (['single', 'steal'] as const) : (['contain'] as const)
for (const defense of guards)
  for (const homeDefense of ['double', 'single'] as const)
    for (let i = 0; i < +count; i++)
      for (const side of sides) {
        const seed = (batch === 'first' ? 21319 : 63203) + 137 * i
        const g = new Game2024({
          side,
          seed,
          role: 'passer',
          homeDefense,
          defense,
          comms: 'noisy',
          difficulty: 'overpowered',
        })
        const { home, away, robot } = g
        if (!away) throw Error('Missing defender')
        const guard = away.designatedDefender!
        const runner = home.passers[0]
        const split = homeDefense === 'double'
        const start = i % 3 === 2 ? 131 : 40
        home.match.elapsed = away.match.elapsed = start
        clearFloor(g)
        // Vary both edges, initial closing speed and lateral momentum. Both
        // colors see the same relative poses with X and heading reflected.
        const dir = sign(side)
        const z = 6.33 + 1.15 * draw(seed, 2)
        const start1414 = {
          x: X(side, 9.65),
          z: 6.35 + 1.1 * draw(seed, 0),
          yaw: robot.yaw + dir * 0.62,
        }
        place(g, home.lead, start1414, false)
        const startGuard = {
          x: X(side, 11.12 + 1.28 * draw(seed, 1)),
          z,
          vx: -dir * 2 * draw(seed, 3),
          vz: (z > 6.9 ? -1 : 1) * 2.7 * draw(seed, 4),
        }
        place(g, guard, startGuard, false)
        home.decide = () => {
          home.lead.command = runner.command(
            g.time,
            false,
            !split,
            split ? 'split' : 'solo',
            home.match,
          )
          home.steer(home.lead)
        }
        away.decide = () => {
          guard.command = away.defense[away.players.indexOf(guard)].command(g.time, true) ?? {}
        }
        let contact = 0,
          stamp = -1,
          pickup: number | undefined
        const impact = g.referee.impact.bind(g.referee)
        g.referee.impact = (a, b) => {
          impact(a, b)
          if (
            g.time !== stamp &&
            ((a === guard && b === home.lead) || (b === guard && a === home.lead))
          ) {
            contact += tickSeconds
            stamp = g.time
          }
        }
        const moves = new Set<string>()
        for (let j = 0; j < 360 && !g.launches.length; j++) {
          g.step(1 / 30)
          if (home.lead.held) pickup ??= g.time - start
          moves.add(g.action)
          if (process.env.TRACE && j % 3 === 0)
            console.error(
              (g.time - start).toFixed(1),
              ...[robot, guard.body].flatMap((b) =>
                [X(side, b.x), b.z, dir * b.vx, b.vz].map((v) => v.toFixed(2)),
              ),
              g.action,
              away.actions[away.players.indexOf(guard)],
            )
        }
        const release = g.launches[0]
        if (release && (release.player !== '1414' || release.target !== 'pass'))
          throw Error('Unexpected release')
        const conceded = away.match.foulPoints
        const elapsed = release ? release.time - start : 12
        console.log(
          JSON.stringify({
            seed,
            side,
            defense,
            homeDefense,
            start,
            pickup,
            elapsed,
            legal: release?.zone === 'Midfield' && !conceded,
            conceded,
            contact,
            moves: [...moves],
          }),
        )
      }
