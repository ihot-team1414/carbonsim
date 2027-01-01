// Switch only the stealing alliance's opportunity policy. Keep opposing
// strategy, seed, color, hardware, calls and other pilots paired.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024, tickSeconds } from '../../src/2024/game'
import { sides } from '../../src/2024/field'
import { MATCH_SECONDS, AUTO_SECONDS } from '../../src/2024/rules'
import { trained, strategies, rolesFor, type Strategy, type Variant } from '../../src/2024/strategy'

await loadPhysics()

const holdout = [
  [29677, 23039, 30047, 36643],
  [16477, 47869, 19531, 25121],
  [26813, 41143, 15877, 46399],
]
const fit = [391, 6121, 930]
const [mode, opponent, candidate, extra] = process.argv.slice(2)
const variants: Record<string, Variant> = { off: 0, selective: 1, pressure: 2 }
if (
  extra !== undefined ||
  !['--fit', '--evaluate'].includes(mode) ||
  (opponent && !strategies.some((s) => s === opponent)) ||
  (candidate && !Object.hasOwn(variants, candidate))
)
  throw new Error('Expected --fit|--evaluate [double|single|steal [off|selective|pressure]]')

function series(away: Strategy, challenge: Variant) {
  for (const [slot, role] of rolesFor('steal').entries()) {
    for (const seed of mode === '--fit' ? [fit[slot]] : holdout[slot])
      for (const side of sides) {
        const game = new Game2024({
          seed,
          side,
          homeDefense: 'steal',
          role,
          defense: away,
          policy: { ...trained.steal, challenge },
          opponentPolicy: trained[away],
        })
        const team = game.home,
          rival = game.away!
        const slotIndex = role === 'cleanup' ? 1 : role === 'defender' ? 2 : 0
        const cycler = team.players[slotIndex]
        const name = team.names[slotIndex]
        // Count all solved contact between this pair, even if neither pilot
        // was assigned to defense. Deduplicate iterative solves within a tick.
        let last = -1,
          contact = 0,
          aim = 0,
          shots = 0,
          lastFeed = -1
        const impact = game.referee.impact.bind(game.referee)
        const scorer = rival.cleanup
        game.referee.impact = (a, b) => {
          impact(a, b)
          if (
            game.time <= AUTO_SECONDS ||
            last === game.time ||
            !((a === cycler && b === scorer) || (a === scorer && b === cycler))
          )
            return
          last = game.time
          contact += tickSeconds
          if (!scorer.held || scorer.target !== 'speaker') return
          if (scorer.command.aim) aim += tickSeconds
          if (scorer.held.state === 'feed' && scorer.releases !== lastFeed) {
            lastFeed = scorer.releases
            shots++
          }
        }
        game.step(MATCH_SECONDS)
        if (game.match.phase !== 'done' || rival.match.phase !== 'done' || game.role !== role)
          throw new Error('Incomplete match')
        const score = team.match.score,
          earned = score - team.match.foulPoints,
          allowed = rival.match.score
        const launches = team.launches.filter((l) => l.time > AUTO_SECONDS && l.player === name)
        console.log(
          JSON.stringify({
            away,
            role,
            seed,
            side,
            challenge,
            score,
            earned,
            allowed,
            utility: earned - allowed,
            conceded: rival.match.foulPoints,
            steals: team.takeaways[slotIndex],
            passes: launches.filter((l) => l.target === 'pass').length,
            goals: launches.filter((l) => l.scored).length,
            contact,
            aim,
            shots,
            pressure: team.aimContact,
            contests: team.feedsContested,
            opponentBoosted: rival.match.counts.amplified,
            calls: game.referee.calls.filter((c) => c.player === name).map((c) => c.detail),
          }),
        )
      }
  }
}
for (const away of strategies)
  if (opponent ? opponent === away : mode === '--evaluate' || away !== 'steal') {
    const profiles: Variant[] = candidate
      ? [variants[candidate]]
      : mode === '--fit'
        ? Object.values(variants)
        : [0, trained.steal.challenge ?? 0]
    for (const v of profiles) series(away, v)
  }
