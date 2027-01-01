// Keep each roster fixed for the full match. Measure loaded trips on the
// rail from acquisition to release, counting a Note once per possession.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024, tickSeconds } from '../../src/2024/game'
import { sides } from '../../src/2024/field'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'

await loadPhysics()

for (const seed of [16811, 1414, 57839])
  for (const side of sides)
    for (const homeDefense of ['double', 'single'] as const) {
      const defense = seed === 57839 ? 'single' : 'steal'
      const game = new Game2024({
        seed,
        side,
        homeDefense,
        defense,
        role: 'passer',
        comms: 'noisy',
        difficulty: 'overpowered',
        equalRobots: process.argv.includes('--equal'),
      })
      const p = game.home.lead
      const hit = new Set<number>(),
        last = new Set<number>()
      const impact = game.referee.impact.bind(game.referee)
      game.referee.impact = (a, b) => {
        impact(a, b)
        if (game.time > AUTO_SECONDS && p.held && a.side !== b.side && (a === p || b === p)) {
          hit.add(p.releases)
          last.add(game.time)
        }
      }
      const actions: Record<string, number> = {}
      for (let i = 0; i < MATCH_SECONDS * 10; i++) {
        game.step(0.1)
        if (game.time > AUTO_SECONDS && p.held)
          actions[game.action] = (actions[game.action] ?? 0) + 1
      }
      const passes = game.launches.filter(
        (l) => l.time > AUTO_SECONDS && l.player === '1414' && l.target === 'pass',
      )
      const delivered = passes.filter(
        (l) => !l.intercepted && l.receivedBy && l.receivedBy !== '1414',
      )
      console.log(
        JSON.stringify({
          equalRobots: game.equalRobots,
          seed,
          side,
          homeDefense,
          defense,
          passes: passes.length,
          received: delivered.length,
          hitTrips: hit.size,
          seconds: +(last.size * tickSeconds).toFixed(3),
          score: game.match.score,
          conceded: game.away!.match.foulPoints,
          actions,
        }),
      )
    }
