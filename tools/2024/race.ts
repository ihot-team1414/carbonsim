// Regression schedule for the Adaptive alliance against a fixed, faster lineup.
// Keep the seed, roster slot and color paired across revisions. Score both
// alliances after the horn, without supplying the pilots any extra data.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024, type Launch } from '../../src/2024/game'
import { sides } from '../../src/2024/field'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'
import { rolesFor, strategies } from '../../src/2024/strategy'

await loadPhysics()

const [batch, color, opponent] = process.argv.slice(2)
if (batch !== 'first' && batch !== 'second' && batch !== 'fresh')
  throw Error('Expected first, second or fresh')
const seeds =
  batch === 'fresh' ? [159284, 185256] : batch === 'first' ? [46021, 71993] : [83417, 96043]
if (opponent && !strategies.some((s) => s === opponent))
  throw Error('Expected double, single or steal')
if (color && color !== 'all' && !sides.some((s) => s === color)) throw Error('Expected blue or red')
console.log(
  'seed,role,rival,side,auto,rivalAuto,home,away,foulsWon,foulsConceded,deliveries,boosted,rivalBoosted,switches,rivalPasses,rivalDeliveries,interceptions,takeaways',
)
for (const [i, role] of rolesFor('double').entries())
  for (const [j, defense] of strategies.entries())
    for (const seed of seeds)
      for (const side of sides) {
        if (color && color !== 'all' && color !== side) continue
        if (opponent && defense !== opponent) continue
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
        const pass = (l: Launch) => l.time > AUTO_SECONDS && l.target === 'pass'
        const delivered = (l: Launch) => l.receivedBy && !l.intercepted && l.receivedBy !== l.player
        const deliveries = game.launches.filter(pass).filter(delivered)
        const rival = away.launches.filter(pass)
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
            rival.length,
            rival.filter(delivered).length,
            rival.filter((l) => l.intercepted).length,
            game.home.steals,
          ].join(','),
        )
      }
