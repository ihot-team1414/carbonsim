// Full matches, common seeds and colors. Only the home decision profile changes.
import { readFileSync } from 'node:fs'
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024, type GameOptions } from '../../src/2024/game'
import { sides } from '../../src/2024/field'
import { AUTO_SECONDS, MATCH_SECONDS } from '../../src/2024/rules'
import { trained, rolesFor, type Policy } from '../../src/2024/strategy'

await loadPhysics()

const [mode, opponent, which] = process.argv.slice(2)
const old: Policy = { cleanup: 1, passer: 1, specialist: 2, intercept: 1, challenge: 2 }
const plans = {
  old,
  installed: trained.steal,
  ...Object.fromEntries(
    [0, 1, 2].map((coordination) => [String(coordination), { ...old, coordination }]),
  ),
} as Record<string, Policy>
const training = [24509, 75313, 88237]
const fixtures = mode === '--fit' ? training : [37003, 81031, 66343]
// Cross every evaluation seed with every job on both alliances.
const seeds =
  mode === '--relay'
    ? [19207, 38453, 47917, 57467, 72559, 95021]
    : mode === '--repeat'
      ? [6427, 10589, 50611]
      : undefined
// Rank only complete matched sets. Never include held-out games or
// reward the policy for attracting fouls during profile selection.
if (mode === '--rank') {
  const rows = readFileSync(0, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const expected = new Set(
    ['random', 'double'].flatMap((away) =>
      rolesFor('steal').flatMap((role, i) =>
        sides.map((side) => [away, role, training[i], side].join('/')),
      ),
    ),
  )
  const profiles = ['0', '1', '2']
  if (rows.length !== profiles.length * expected.size) throw Error('Expected 36 games')
  const order = profiles
    .map((which) => {
      const games = rows.filter((r) => r.which === which)
      const remaining = new Set(expected)
      for (const r of games) {
        if (
          r.mode !== '--fit' ||
          !remaining.delete([r.opponent, r.role, r.seed, r.side].join('/')) ||
          !Number.isFinite(r.utility) ||
          r.utility !== r.ours.earned - r.theirs.score
        )
          throw Error('Unexpected training row')
      }
      if (remaining.size) throw Error('Incomplete training set')
      const mean = (key: string) => games.reduce((sum, r) => sum + r[key], 0) / games.length
      return {
        which,
        utility: mean('utility'),
        margin: mean('margin'),
        wins: games.filter((g) => g.margin > 0).length,
      }
    })
    .sort((a, b) => b.utility - a.utility || b.margin - a.margin)
  console.log(JSON.stringify(order, null, 2))
  process.exit(0)
}
if (
  !['--fit', '--evaluate', '--repeat', '--relay'].includes(mode) ||
  !['double', 'steal', 'single', 'random'].includes(opponent) ||
  !Object.hasOwn(plans, which)
)
  throw Error(
    'Expected --fit|--evaluate|--repeat|--relay double|steal|single|random old|installed|0|1|2',
  )
for (const [i, role] of rolesFor('steal').entries())
  for (const seed of seeds ?? [fixtures[i]])
    for (const side of sides) {
      const game = new Game2024({
        homeDefense: 'steal',
        defense: opponent as GameOptions['defense'],
        policy: plans[which],
        opponentPolicy:
          opponent === 'steal'
            ? old
            : mode === '--fit' && opponent === 'random'
              ? plans['1']
              : undefined,
        side,
        role,
        seed,
      })
      const { home, away } = game
      if (!away) throw Error('Missing opponent')
      game.step(AUTO_SECONDS)
      const auto = [home, away].map((t) => t.match.score)
      let challenge = 0,
        guard = 0,
        other = 0,
        concurrent = 0
      const intents = new Set<string>()
      for (let j = 0; j < (MATCH_SECONDS - AUTO_SECONDS) * 30; j++) {
        game.step(1 / 30)
        const job = home.defender
        if (job === home.names[home.players.indexOf(home.designatedDefender!)]) guard++
        else if (job) challenge++
        if (home.contester && job) concurrent++
        if (
          home.actions.some((a) =>
            ['Disrupt shot', 'Block pickup', 'Screen scorer', 'Cover Amp exit'].includes(a),
          )
        )
          other++
        intents.add(away.tactic)
      }
      // Link by Note, order and owner. Stop at the next release so a
      // later recovery cannot turn a broken handoff into a conversion.
      const events = [...home.launches, ...away.launches].sort((a, b) => a.time - b.time)
      const next = (l: (typeof events)[number]) =>
        events.find((e) => e.id === l.id && e.time > l.time)
      const [ours, theirs] = [home, away].map((t, i) => {
        const m = t.match,
          c = m.counts
        if (m.phase !== 'done') throw Error('Incomplete match')
        const shots = t.launches.filter((l) => l.time > AUTO_SECONDS)
        const passes = shots.filter((l) => l.target === 'pass')
        const deliveries = passes.filter(
          (l) => l.receivedBy && l.receivedBy !== l.player && !l.intercepted,
        )
        const stolen = (i ? home : away).launches.filter(
          (l) => l.time > AUTO_SECONDS && l.intercepted,
        )
        const follow = stolen.flatMap((l) => {
          const n = next(l)
          return n && n.player === l.receivedBy ? [n] : []
        })
        return {
          score: m.score,
          earned: m.score - m.foulPoints,
          auto: auto[i],
          tp: c.amp + c.amplified * 5 + c.speaker * 2,
          amp: c.amp,
          boost: c.amplified,
          speaker: c.speaker,
          windows: m.windows.length,
          passes: passes.length,
          received: passes.filter((l) => l.receivedBy && !l.intercepted).length,
          intercepted: passes.filter((l) => l.intercepted).length,
          steals: t.steals,
          neutral: passes.filter((l) => l.zone === 'Opponent wing').length,
          handoffs: deliveries.length,
          afterSteal: {
            relayed: follow.filter((l) => l.target === 'pass').length,
            finished: follow.filter((l) => l.scored).length,
            assisted: follow.filter((l) => {
              const n = next(l)
              return deliveries.includes(l) && n?.player === l.receivedBy && n?.scored
            }).length,
          },
          transfers: game.referee.calls.filter((c) => c.side === t.side && c.rule === 'G414')
            .length,
          roles: t.names.map((name) => {
            const own = shots.filter((l) => l.player === name)
            return {
              name,
              amp: own.filter((l) => l.scored === 'amp').length,
              speaker: own.filter((l) => l.scored === 'speaker').length,
              pass: own.filter((l) => l.target === 'pass').length,
            }
          }),
        }
      })
      console.log(
        JSON.stringify({
          mode,
          opponent,
          which,
          seed,
          role,
          side,
          ours,
          theirs,
          margin: ours.score - theirs.score,
          utility: ours.earned - theirs.score,
          guard: guard / 30,
          challenge: challenge / 30,
          opportunity: other / 30,
          concurrent: concurrent / 30,
          tactics: [...intents],
        }),
      )
    }
