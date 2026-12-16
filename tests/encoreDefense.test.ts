import { expect, test } from 'bun:test'
import { FieldContacts, bumperClearance } from '../shared/physics'
import { Game2024 } from '../src/2024/game'
import { FIELD, SUBWOOFER, TRUSS_FEET, X, sides } from '../src/2024/field'
import { ENDGAME_START } from '../src/2024/rules'
import { Press, supplyExit } from '../src/2024/press'

test('physical Stage feet have local contact normals and empty bounding-box corners', () => {
  const walls = new FieldContacts(FIELD)
  const b = new Game2024().robot
  for (const f of TRUSS_FEET) {
    const range = f.half + b.half
    Object.assign(b, { x: f.x + f.c * range, z: f.z + f.s * range, yaw: f.yaw })
    expect(walls.backed(b, -f.c, -f.s, 1e-5, 0.5)).toBeTrue()
    expect(walls.backed(b, -f.s, f.c, 1e-5, 0.5)).toBeFalse()
    b.x += 0.05 * f.c
    b.z += 0.05 * f.s
    expect(walls.backed(b, -f.c, -f.s, 0.02, 0.5)).toBeFalse()
  }
})

test('press waits for the delivered frame before reacting to possession and respects Amp cover', () => {
  const g = new Game2024({ role: 'defender' })
  const pilot = new Press(17),
    player = g.home.lead,
    scorer = g.away!.cleanup
  player.held = undefined
  Object.assign(player.body, { x: X('red', 2.8), z: 3.7 })
  Object.assign(scorer.body, { x: X('red', 2), z: 2.1 })
  const act = (t: number) => {
    let action = ''
    pilot.command(t, player, (label) => {
      action = label
      return { vx: 0, vz: 0, omega: 0 }
    })
    return action
  }
  pilot.observe(16, player.body, scorer)
  expect(act(16.07)).toBe('Guard Speaker')
  expect(act(16.09)).toBe('Pressure shot')
  scorer.body.z = 0.61
  pilot.observe(16.1, player.body, scorer)
  expect(act(16.17)).toBe('Pressure shot')
  expect(act(16.19)).toBe('Block Amp exit')
})

test('brake for a fast Amp entry using the delivered second frame, then guard the exit', () => {
  const g = new Game2024({ role: 'defender' })
  const press = new Press(17),
    player = g.home.lead,
    scorer = g.away!.cleanup
  player.held = undefined
  const b = player.body
  Object.assign(b, { x: X('red', 2.24), z: 2.91, vz: -2.5 })
  Object.assign(scorer.body, { x: X('red', 1.83), z: 2.26 })
  const act = (time: number) => {
    let action = ''
    let x = 0
    press.command(time, player, (label, p) => {
      action = label
      x = p.x
      return { vx: 0, vz: 0, omega: 0 }
    })
    return { action, x }
  }
  press.observe(16, b, scorer)
  scorer.body.z = 2.1
  press.observe(16.05, b, scorer)
  expect(act(16.12).action).toBe('Pressure shot')
  const braking = act(16.14)
  expect(braking.action).toBe('Block Amp exit')
  expect(braking.x).toBeCloseTo(b.x)
  scorer.body.z = 2.36
  press.observe(16.15, b, scorer)
  expect(act(16.24).action).toBe('Pressure shot')
})

test('a real kick-plate pin counts, releases for six feet and five seconds, then re-engages', () => {
  for (const side of sides) {
    const g = new Game2024({ side, mode: 'manual', defense: 'press', equalRobots: true })
    g.home.match.elapsed = g.away!.match.elapsed = 30
    const b = g.robot,
      p = g.away!.designatedDefender!,
      d = p.body
    p.held!.state = 'scored'
    p.held = undefined
    // Start the supplier in its own lane at 30 s. A fresh spawn
    // beside the pinned robot would occupy the defender's release.
    Object.assign(g.home.players[2].body, { x: X(side, 9.65), z: 7.4 })
    b.x = X(side, SUBWOOFER.depth + b.half)
    d.x = X(side, 2.8)
    d.z = b.z
    g.step(2, { aim: true })
    expect(g.away!.actions[1]).toBe('Pin at Speaker')
    expect(g.referee.pinSeconds(p)).toBeGreaterThan(1)
    expect(g.away!.aimContact).toBeGreaterThan(1)
    g.step(2, { aim: true })
    expect(g.away!.actions[1]).toBe('Release pin')
    expect(bumperClearance(d, b, d.half, b.half)).toBeGreaterThan(1.8288)
    expect(g.referee.pinSignal(p)?.seconds).toBe(0)
    const exit = { x: d.x, z: d.z }
    g.step(2, { aim: true })
    expect(Math.hypot(d.x - exit.x, d.z - exit.z)).toBeGreaterThan(1.1)
    expect(g.referee.pinSignal(p)?.seconds).toBe(0)
    g.step(2.5, { aim: true })
    expect(g.referee.pinSignal(p)?.seconds).toBe(0)
    g.step(0.5, { aim: true })
    expect(g.referee.pinSignal(p)).toBeUndefined()
    expect(g.away!.actions[1]).toBe('Pin at Speaker')
    // Keep the same shooter at the kick plate through another legal
    // separation. Fire during the third pin, when contact is guaranteed.
    g.step(10.5, { aim: true })
    expect(g.away!.aimContact).toBeGreaterThan(5)
    expect(g.away!.feedsContested).toBe(0)
    g.step(0.5, { aim: true, shoot: true })
    expect(g.held).toBeUndefined()
    expect(g.away!.feedsContested).toBe(1)
    expect(g.referee.calls).toHaveLength(0)
  }
})

test('1414 can play either color on defense, pressure a moving scorer and leave a functioning offense', () => {
  for (const side of sides) {
    const g = new Game2024({
      side,
      role: 'defender',
      homeDefense: 'press',
      defense: 'press',
      seed: side === 'blue' ? 1414 : 902,
    })
    const rival = g.away!
    expect(g.home.designatedDefender).toBe(g.home.lead)
    expect(g.nextMatch().role).toBe('defender')
    expect(g.defense).toBe('press')
    const actions = new Set<string>()
    let multi = false,
      premature = false,
      late = false
    for (let i = 0; i < 4500; i++) {
      g.step(1 / 30)
      if (g.time <= 15) premature ||= !!g.home.defender
      if (g.time > ENDGAME_START + 1) late ||= !!g.home.defender
      for (const t of [g.home, rival]) multi ||= t.defense.filter((p) => p.active).length > 1
      if (g.home.defender === '1414') actions.add(g.action)
    }
    expect(multi).toBeFalse()
    expect(premature).toBeFalse()
    expect(late).toBeFalse()
    expect(actions.has('Cut off pickup')).toBeTrue()
    expect(actions.has('Pressure shot')).toBeTrue()
    // A mobile scorer can now evade a feed contest. Require real pressure
    // during aim and successful releases with a clean feed on both sides.
    expect(g.home.aimContact).toBeGreaterThan(0)
    const scores = rival.launches.filter((l) => l.time > 15 && l.scored === 'speaker')
    expect(scores.length).toBeGreaterThan(g.home.feedsContested)
    expect(g.supplyPasses).toBeGreaterThan(15)
    expect(
      g.launches.some((l) => l.player === 'P1' && l.scored === 'speaker' && l.time > 15),
    ).toBeTrue()
    expect(rival.match.counts.amplified).toBeGreaterThan(0)
    expect(g.match.phase).toBe('done')
  }
}, 45000)

test('manual drive takes the defensive slot away from the pilot and the opponent setting is independent', () => {
  const g = new Game2024({ role: 'defender', defense: 'off' })
  g.step(22)
  expect(g.home.defender).toBe('1414')
  expect(g.away!.defender).toBeUndefined()
  g.mode = 'manual'
  g.step(0.1, { vx: 1 })
  expect(g.home.defender).toBeUndefined()
  expect(g.home.lead.command.vx).toBe(1)
  g.mode = 'auto'
  g.step(0.1)
  expect(g.home.defender).toBe('1414')
})

test('mixed defense shares one assignment across Source pressure, raids and screens', () => {
  const game = new Game2024({ seed: 1414, defense: 'mixed' })
  const jobs = new Set<string>()
  let most = 0
  for (let i = 0; i < 4500; i++) {
    game.step(1 / 30)
    for (const team of [game.home, game.away!]) {
      const n = team.defense.filter((d) => d.active).length
      const screens = team.actions.filter((a) => a === 'Screen defender').length
      most = Math.max(most, n + screens)
      if (team.defender) jobs.add(team.defender)
    }
  }
  expect(most).toBe(1)
  expect(jobs.has('1414')).toBeTrue()
  expect(jobs.has('P1') || jobs.has('P2')).toBeTrue()
}, 25000)

test('pass defense follows the delayed lane track, backs out of a shove and yields to the referee', () => {
  for (const side of sides) {
    const game = new Game2024({ side, role: 'defender', homeDefense: 'contain' })
    const player = game.home.lead,
      play = game.home.defense[1]
    const enemy = game.away!,
      passer = enemy.players[2]
    player.held = undefined
    Object.assign(player.body, { x: X(side, 7.8), z: 7.25 })
    Object.assign(passer.body, { x: X(side, 6.8), z: 7.25 })
    play.observe(20, [enemy.cleanup, passer])
    play.command(20.07, true)
    expect(play.action).toBe('Watch Source lane')
    play.command(20.09, true)
    expect(play.action).toBe('Cut off pass')
    // Both robots are stopped in open space with the passer on the
    // homeward side. Reversing straight into it would sustain the jam.
    const exit = play.command(22.56, true)!
    expect(play.action).toBe('Reset passing lane')
    expect(exit.vz!).toBeLessThan(0)
    expect(exit.vx).toBe(0)
    Object.assign(passer.body, { x: X(side, 2.05), z: 7.4 })
    play.observe(22.6, [enemy.cleanup, passer])
    play.command(23.3, true)
    expect(play.action).toBe('Reset passing lane')
    play.command(23.8, true)
    expect(play.action).toBe('Guard Source exit')
    expect(X(side, play.path.at(-1)!.x)).toBeGreaterThan(4)
    player.pinCount = { started: 21.4, seconds: 2.5 }
    play.command(23.9, true)
    expect(play.action).toBe('Release pin')
    expect(play.active).toBeFalse()
    player.pinCount = undefined
    play.command(24, false)
    expect(play.action).toBe('')
    play.command(126, true)
    expect(play.active).toBeTrue()
    play.command(145, true)
    expect(play.active).toBeTrue()
    play.command(146, true)
    expect(play.action).toBe('Park at Stage')
    expect(play.active).toBeFalse()
    Object.assign(player.body, { x: X(side, 6.2), z: 4.1 })
    play.command(147, true)
    expect(play.action).toBe('Clear climb lane')
    expect(X(side, play.path.at(-1)!.x)).toBeGreaterThan(7.5)
    play.command(148.5, true)
    expect(play.action).toBe('Park at Stage')
    expect(X(side, play.path.at(-1)!.x)).toBeLessThan(6.3)
  }
})

test('both alliances can deny passes independently and role rotation preserves the matchup', () => {
  const game = new Game2024({ defense: 'flex' })
  expect(game.homeDefense).toBe('flex')
  expect(game.defense).toBe('flex')
  expect(game.home.designatedDefender).toBe(game.home.players[1])
  const next = game.nextMatch()
  expect(next.homeDefense).toBe(game.homeDefense)
  expect(next.defense).toBe(game.defense)
  expect(next.home.designatedDefender).toBe(next.home.players[2])
  expect(next.home.passers[0].pad).toEqual(game.home.passers[1].pad)
  const reverse = new Game2024({ side: 'red', homeDefense: 'off', defense: 'contain' })
  expect(reverse.home.designatedDefender).toBeUndefined()
  expect(reverse.away!.designatedDefender).toBe(reverse.away!.players[1])
  expect(reverse.nextMatch().homeDefense).toBe('off')
  const legacy = new Game2024({ defense: 'raid' })
  expect(legacy.homeDefense).toBe('raid')
})

function supplyDrill(seed: number) {
  const game = new Game2024({
    seed,
    homeDefense: 'contain',
    defense: 'press',
    // Keep this equal-hardware guard drill on its original receiver timing.
    passVision: 'previous',
    equalRobots: true,
  })
  const rival = game.away!
  const jobs = new Set<string>()
  let multiple = false,
    outOfPeriod = false,
    stalled = 0,
    longest = 0
  for (let i = 0; i < 4500; i++) {
    game.step(1 / 30)
    const home = game.home
    for (const team of [home, rival]) {
      const active =
        team.defense.filter((d) => d.active).length + team.passers.filter((p) => p.screening).length
      multiple ||= active > 1
    }
    if (game.time <= 15 || game.time > supplyExit + 0.1) outOfPeriod ||= !!home.defender
    jobs.add(home.actions[1])
    const d = home.designatedDefender!.body,
      p = rival.players[2].body
    const close = Math.hypot(d.x - p.x, d.z - p.z) < 1.4
    const slow = Math.max(Math.hypot(d.vx, d.vz), Math.hypot(p.vx, p.vz)) < 0.25
    stalled = close && slow ? stalled + 1 : 0
    longest = Math.max(stalled, longest)
  }
  expect(multiple).toBeFalse()
  expect(outOfPeriod).toBeFalse()
  expect(jobs.has('Cut off pass')).toBeTrue()
  expect(jobs.has('Reset passing lane')).toBeTrue()
  expect(longest / 30).toBeLessThan(3)
  expect(game.match.parks).toBeGreaterThan(0)
  const feeds = (team: typeof game.home) =>
    team.launches.filter((l) => l.target === 'pass' && l.time > 15 && l.time < 126)
  const own = feeds(game.home),
    away = feeds(rival)
  expect(own.every((l) => l.player === 'P2' && l.zone === 'Midfield')).toBeTrue()
  expect(own.some((l) => l.time > 110 && l.receivedBy === '1414')).toBeTrue()
  expect(away.length).toBeLessThan(own.length)
  expect(away.some((l) => l.time > 110)).toBeTrue()
  expect(game.match.score - game.match.foulPoints).toBeGreaterThan(120)
  expect(game.match.score).toBeGreaterThan(rival.match.score)
  expect(rival.match.foulPoints).toBe(0)

  return own.length
}

test('one supplier keeps feeding through defense while the other slot denies passes and parks', () => {
  // Keep the original pressure drill alongside a fast two-bay run.
  // Check sustained supply in both, and the peak rate across the pair.
  const feeds = [1414, 1417].map(supplyDrill)
  expect(Math.min(...feeds)).toBeGreaterThanOrEqual(24)
  expect(Math.max(...feeds)).toBeGreaterThan(25)
}, 90000)

test('a solo passer takes the open Stage gap only after seeing the rail guard on camera', () => {
  for (const side of sides) {
    for (const blocked of [false, true]) {
      const g = new Game2024({ side, defense: 'contain' })
      const [partner, p] = g.home.passers
      const [, guard, cover] = g.away!.players
      Object.assign(p.player.body, { x: X(side, 13.25), z: 7.15 })
      Object.assign(guard.body, { x: X(side, 11.21), z: 6.6 })
      Object.assign(cover.body, { x: X(side, 10.4), z: blocked ? 4.17 : 1.4 })
      p.observe(28, partner.player, [guard, cover])
      // Move the live bodies after exposure. A controller that looked
      // straight into the world would see a different open lane.
      guard.body.z = 1
      cover.body.z = 1
      p.command(28.07, true, true)
      expect(p.path.at(-1)!.z).toBeGreaterThan(6)
      const cut = p.command(28.09, true, true)
      expect(p.action === 'Cut under Stage').toBe(!blocked)
      expect(cut.shoot).toBeFalsy()
      if (!blocked) {
        // Keep a legal pass alive as the truss route closes. If a
        // shove puts the bumper back over the Wing line, leave now.
        Object.assign(p.player.body, { x: X(side, 9.55), z: 4.2 })
        expect(p.command(124.02, true, true).shoot).toBeTrue()
        expect(p.action).toBe('Pass to wing')
        p.player.body.x = X(side, 10.75)
        expect(p.command(124.1, true, true).shoot).toBeFalsy()
        expect(p.action).toBe('Exit truss')
        expect(X(side, p.path.at(-1)!.x)).toBeGreaterThan(12)
        p.player.body.x = X(side, 9.55)
        expect(p.command(126.1, true, true).shoot).toBeFalsy()
        expect(p.action).toBe('Exit truss')
      }
    }
  }
})

test('the defender can read the inside route, then yields and returns to the outside lane', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'defender', defense: 'contain' })
    const guard = g.home.lead,
      play = g.home.defense[1],
      enemy = g.away!
    guard.held = undefined
    Object.assign(guard.body, { x: X(side, 5.6), z: 6.9 })
    Object.assign(enemy.players[2].body, { x: X(side, 5.15), z: 4.2 })
    play.observe(30, [enemy.cleanup, enemy.players[2]])
    play.command(30.07, true)
    expect(play.action).toBe('Watch Source lane')
    play.command(30.09, true)
    expect(play.action).toBe('Round Stage foot')
    guard.body.x = X(side, 6.71)
    play.command(31, true)
    expect(play.action).toBe('Challenge inside pass')
    play.command(32.6, true)
    expect(play.action).toBe('Watch Source lane')
  }
})

test('teammate variation is larger, seeded and stable through a possession', () => {
  function targets(seed: number, role: 'cleanup' | 'passer') {
    const g = new Game2024({ seed, role, defense: 'flex' })
    // Slot zero is P1 or 1414. Compare the same landing spot and random draw.
    const p = g.home.passers[0]
    Object.assign(p.player.body, { x: 11.4, z: 7.1 })
    p.command(55, true, false, 'shared')
    const first = { ...p.player.passTarget }
    p.command(56, true, false, 'shared')
    expect(p.player.passTarget).toEqual(first)
    return first
  }
  const spread = (role: 'cleanup' | 'passer') => {
    const a = targets(51, role),
      b = targets(52, role)
    expect(targets(51, role)).toEqual(a)
    return Math.hypot(a.x - b.x, a.z - b.z)
  }
  const leader = spread('passer')
  expect(leader).toBeGreaterThan(0)
  expect(spread('cleanup')).toBeGreaterThan(leader * 5)
})

test('both rotating alliances supply with two robots, defend again and keep the same rules', () => {
  const g = new Game2024({ seed: 1414, defense: 'flex' })
  const teams = [g.home, g.away!]
  const periods = teams.map(() => ({ early: false, late: false }))
  let multiple = false
  for (let i = 0; i < 4500; i++) {
    g.step(1 / 30)
    teams.forEach((team, j) => {
      const { start, finish } = team.shift!
      if (team.defender && team.time < start) periods[j].early = true
      if (team.defender && team.time > finish) periods[j].late = true
      multiple ||=
        team.defense.filter((d) => d.active).length +
          team.passers.filter((p) => p.screening).length >
        1
    })
  }
  expect(multiple).toBeFalse()
  expect(periods).toEqual([
    { early: true, late: true },
    { early: true, late: true },
  ])
  for (const team of teams) {
    const { start, finish } = team.shift!
    const feeds = team.launches.filter(
      (l) => l.time > start && l.time < finish && l.target === 'pass',
    )
    expect(new Set(feeds.map((l) => l.player))).toEqual(new Set(team.names.slice(1)))
    expect(feeds.every((l) => l.zone === 'Midfield')).toBeTrue()
    expect(team.match.windows.every((w) => w.shots.length <= 4)).toBeTrue()
    expect(team.match.score - team.match.foulPoints).toBeGreaterThanOrEqual(140)
    expect(team.match.phase).toBe('done')
  }
}, 45000)
