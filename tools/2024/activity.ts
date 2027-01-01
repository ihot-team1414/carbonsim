// Replay 1414 in each defensive job. Keep contact, slow travel and commanded
// motion separate so a successful block cannot be mistaken for an idle robot.
import { loadPhysics } from '../../shared/physics/rigid'
import { Game2024, tickSeconds } from '../../src/2024/game'
import { sides, X } from '../../src/2024/field'
import { MATCH_SECONDS, AUTO_SECONDS } from '../../src/2024/rules'

await loadPhysics()

const fixtures = [
  ['single', 'double'],
  ['steal', 'double'],
  ['press', 'double'],
  ['single', 'steal'],
  ['steal', 'single'],
  ['flex', 'flex'],
] as const
const [filter = 'all', ...args] = process.argv.slice(2)
const seeds = args.length ? args.map(Number) : [6427, 10589, 50611]
const cases =
  filter === 'lineup'
    ? (['cleanup', 'cycler', 'defender'] as const).map((role) => ['steal', 'double', role] as const)
    : fixtures
        .filter(([job, rival]) => [job, job + '-' + rival, 'all'].includes(filter))
        .map(([job, rival]) => [job, rival, job === 'steal' ? 'cycler' : 'defender'] as const)
if (!cases.length || !seeds.every(Number.isSafeInteger))
  throw Error('Expected [job[-opponent]|lineup|all] [seeds...]')
for (const seed of seeds)
  for (const [job, rival, role] of cases)
    for (const side of sides) {
      const game = new Game2024({
        homeDefense: job,
        defense: rival,
        role,
        seed,
        side,
      })
      const { home, away, referee } = game
      if (!away) throw Error('Missing opponent')
      const lead = home.lead
      let last = -1,
        contact = 0,
        scorer = 0,
        late = 0,
        aim = 0
      const impact = referee.impact.bind(referee)
      referee.impact = (a, b) => {
        impact(a, b)
        if (
          game.time < AUTO_SECONDS ||
          game.time === last ||
          a.side === b.side ||
          (a !== lead && b !== lead)
        )
          return
        last = game.time
        contact += tickSeconds
        if (a === away.cleanup || b === away.cleanup) {
          scorer += tickSeconds
          if (away.cleanup.held && away.cleanup.command.aim && away.cleanup.target === 'speaker')
            aim += tickSeconds
        }
        if (last >= MATCH_SECONDS - 24) late += tickSeconds
      }
      const hz = 30
      const spells: {
        start: number
        seconds: number
        action: string
        x: number
        z: number
        requested: number
      }[] = []
      let ticks = 0,
        slow = 0,
        free = 0,
        active = 0,
        rail = 0,
        roam = 0,
        overlap = 0
      let first = { start: 0, action: '', x: 0, z: 0, requested: 0 }
      const flush = () => {
        if (ticks >= hz * 0.75) spells.push({ ...first, seconds: ticks / hz })
        ticks = 0
      }
      game.step(AUTO_SECONDS)
      for (let i = AUTO_SECONDS * hz; i < MATCH_SECONDS * hz; i++) {
        game.step(1 / hz)
        const b = lead.body,
          c = lead.command
        if (home.defender === home.names[0]) active++
        if (home.defense.filter((d) => d.active).length > 1) overlap++
        const guard = home.designatedDefender
        if (guard && home.defender === home.names[home.players.indexOf(guard)] && guard.body.z > 6)
          rail++
        if (X(side, home.cleanup.body.x) > 8.3) roam++
        if (Math.hypot(b.vx, b.vz) < 0.25) {
          slow++
          if (!lead.held && last < game.time - 0.1) {
            free++
            if (!ticks)
              first = {
                start: game.time,
                action: game.action,
                x: X(side, b.x),
                z: b.z,
                requested: Math.hypot(c.vx ?? 0, c.vz ?? 0),
              }
            ticks++
            continue
          }
        }
        flush()
      }
      flush()
      if (away.match.phase !== 'done' || game.match.phase !== 'done')
        throw Error('Incomplete match')
      console.log(
        JSON.stringify({
          job,
          role,
          goals: home.names.map(
            (player) =>
              home.launches.filter((l) => l.player === player && l.time > AUTO_SECONDS && l.scored)
                .length,
          ),
          teamSteals: home.steals,
          rival,
          seed,
          side,
          active: active / hz,
          slow: slow / hz,
          free: free / hz,
          idle: spells.reduce((s, p) => s + p.seconds, 0),
          longest: Math.max(0, ...spells.map((p) => p.seconds)),
          contact,
          scorer,
          late,
          aim,
          rail: rail / hz,
          roam: roam / hz,
          overlap,
          parks: home.match.parks,
          score: game.match.score,
          allowed: away.match.score,
          conceded: away.match.foulPoints,
          calls: referee.calls.filter((c) => c.player === home.names[0]).map((c) => c.detail),
          passes: away.launches.filter((l) => l.target === 'pass').length,
          steals: home.takeaways[0],
          spells,
        }),
      )
    }
