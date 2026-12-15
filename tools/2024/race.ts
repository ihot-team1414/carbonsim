// Regression schedule for the Adaptive alliance against a fixed, faster lineup.
// Keep the seed, roster slot and color paired across revisions. Score both
// alliances after the horn, without supplying the pilots any extra data.
import { Game2024 } from '../../src/2024/game'
import { sides } from '../../src/2024/field'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'
import { rolesFor, strategies } from '../../src/2024/strategy'

const [batch, color] = process.argv.slice(2)
if (batch !== 'first' && batch !== 'second') throw Error('Expected first or second')
const seeds = batch === 'first' ? [46021, 71993] : [83417, 96043]
if (color && !sides.some((s) => s === color)) throw Error('Expected blue or red')
console.log(
  'seed,role,rival,side,auto,rivalAuto,home,away,foulsWon,foulsConceded,deliveries,boosted,rivalBoosted,switches',
)
for (const [i, role] of rolesFor('double').entries())
  for (const [j, defense] of strategies.entries())
    for (const seed of seeds)
      for (const side of sides) {
        if (color && color !== side) continue
        const trial = seed + 293 * (i * strategies.length + j)
        const game = new Game2024({
          seed: trial,
          role,
          defense,
          side,
          homeDefense: 'adaptive',
          difficulty: 'overpowered',
          comms: 'noisy',
        })
        const away = game.away!
        game.step(AUTO_SECONDS)
        const auto = [game.match.score, away.match.score]
        game.step(MATCH_SECONDS - AUTO_SECONDS)
        if (game.match.phase !== 'done' || away.match.phase !== 'done' || away.tactic !== defense)
          throw Error('Invalid fixture')
        const deliveries = game.launches.filter(
          (l) =>
            l.time > AUTO_SECONDS &&
            l.target === 'pass' &&
            l.receivedBy &&
            !l.intercepted &&
            l.receivedBy !== l.player,
        )
        console.log(
          [
            trial,
            role,
            defense,
            side,
            ...auto,
            game.match.score,
            away.match.score,
            game.match.foulPoints,
            away.match.foulPoints,
            deliveries.length,
            game.match.counts.amplified,
            away.match.counts.amplified,
            game.scout!.switches.length,
          ].join(','),
        )
      }
