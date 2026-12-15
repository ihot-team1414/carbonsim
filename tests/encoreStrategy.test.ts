import { expect, test } from 'bun:test'
import { Game2024 } from '../src/2024/game'
import { Incoming } from '../src/2024/cycle'
import { floorNote } from '../src/2024/notes'
import { X, sides } from '../src/2024/field'
import { rolesFor, specialist, strategies, trained } from '../src/2024/strategy'

test('every matchup cycles through all three 1414 jobs without swapping the two opening lanes', () => {
  for (const side of sides)
    for (const homeDefense of strategies)
      for (const defense of strategies) {
        let g = new Game2024({ seed: 5581, side, homeDefense, defense })
        const opening = g.home.players.map((p) => p.body.z).sort()
        for (const role of rolesFor(homeDefense)) {
          expect(g.role).toBe(role)
          expect(g.home.policy).toEqual(trained[homeDefense])
          expect(g.away!.policy).toEqual(trained[defense])
          expect(g.home.players.map((p) => p.body.z).sort()).toEqual(opening)
          expect(g.home.players[0].body).toBe(g.robot)
          expect(g.home.cleanup === g.home.lead).toBe(role === 'cleanup')
          expect(g.home.designatedDefender === g.home.lead).toBe(role === 'defender')
          if (role === 'passer') expect(g.robot.z).toBe(1.03)
          if (role === specialist[homeDefense]) expect(g.robot.z).toBe(5.4)
          expect(g.home.passers[0].pad).not.toEqual(g.home.passers[1].pad)
          g = g.nextMatch()
        }
        expect(g.role).toBe('cleanup')
      }
})

test('reading an incoming pass requires two delayed exposures and expires without a new track', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'cycler' })
    const pilot = g.home.lead
    const camera = new Incoming()
    Object.assign(pilot.body, { x: X(side, 12.5), z: 1.6 })
    const n = floorNote(0, { x: X(side, 11.4), z: 2.4 })
    n.state = 'flight'
    camera.observe(22, pilot, [n])
    n.x = X(side, 11.6)
    n.z = 2.325
    camera.observe(22.05, pilot, [n])
    n.z = 5.8
    expect(camera.predict(22.09, pilot)).toBeUndefined()
    expect(camera.predict(22.12, pilot)).toBeUndefined()
    expect(camera.predict(22.14, pilot)).toBeCloseTo(1.56, 6)
    expect(camera.predict(23, pilot)).toBeUndefined()
  }
})

test('a cycler can steal from either wing, must clear it, and commits to one pass target', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'double' })
    const p = g.home.passers[0],
      a = p.player
    const held = a.held!
    a.held = undefined
    Object.assign(a.body, { x: X(side, 13), z: 1.45 })
    const n = floorNote(1, { x: X(side, 14.2), z: 1.48 })
    a.observe(24, [n])
    const command = (t: number) => p.command(t, true, true, false, g.match)
    command(24.07)
    expect(p.action).toBe('Watch passing lane')
    command(24.09)
    expect(p.action).toContain('Steal Note')
    a.held = held
    expect(command(24.18).shoot).toBeFalse()
    a.body.x = X(side, 9.47)
    expect(command(25.8).shoot).toBeTrue()
    const target = { ...a.passTarget }
    held.state = 'feed'
    g.match.charge = 2
    g.match.elapsed = 26
    g.match.amplify()
    expect(command(26.03).target).toBe('pass')
    expect(a.passTarget).toEqual(target)
  }
})

test('the single defender protects deliveries only after an intruder enters its camera history', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'single', defense: 'steal', role: 'defender' })
    const guard = g.home.lead
    const d = g.home.defense[1]
    guard.held = undefined
    Object.assign(guard.body, { x: X(side, 5.1), z: 6.7 })
    const other = g.away!
    Object.assign(other.players[1].body, { x: X(side, 4.8), z: 1.42 })
    d.observe(25, [other.cleanup, other.players[1]])
    d.command(25.07, true)
    expect(d.action).toBe('Watch Source lane')
    d.command(25.09, true)
    expect(d.action).toBe('Cross for cover')
    Object.assign(guard.body, { x: X(side, 4.15), z: 1.42 })
    d.command(26, true)
    expect(d.action).toBe('Protect deliveries')
    d.command(128, true)
    expect(d.active).toBeFalse()
  }
})

test('a full match can turn a stolen delivery into a legal same-Note relay and a teammate pickup', () => {
  const g = new Game2024({ seed: 4521, homeDefense: 'steal', defense: 'double', role: 'cycler' })
  g.step(150)
  const stolen = g.away!.launches.filter((l) => l.intercepted && l.receivedBy === '1414')
  expect(stolen.length).toBeGreaterThan(0)
  expect(g.home.takeaways[0]).toBeGreaterThanOrEqual(stolen.length)
  expect(
    stolen.some((s) =>
      g.launches.some(
        (l) =>
          l.id === s.id &&
          l.time > s.time &&
          l.player === '1414' &&
          l.zone === 'Midfield' &&
          l.receivedBy === 'P1' &&
          l.target === 'pass',
      ),
    ),
  ).toBeTrue()
  expect(g.home.takeaways.reduce((sum, n) => sum + n, 0)).toBe(g.home.steals)
  expect(
    g.launches.some((l) => l.time > 15 && l.player === '1414' && l.target === 'speaker'),
  ).toBeTrue()
}, 45000)

test('the cycler can challenge a loaded scorer, break off for a better steal and leave with it', () => {
  for (const side of sides) {
    const game = new Game2024({ side, role: 'cycler', defense: 'double', homeDefense: 'steal' })
    const pilot = game.home.lead,
      scorer = game.away!.cleanup
    const d = game.home.defense[1]
    const here = (x: number, z: number) => ({ x: X(side, x), z })
    const held = pilot.held!
    pilot.held = undefined
    Object.assign(pilot.body, here(12.6, 1.8))
    Object.assign(scorer.body, here(14.6, 2.1))
    d.observe(32, [scorer])
    expect(d.command(32.07, true)).toBeUndefined()
    expect(d.command(32.09, false)).toBeUndefined()
    const play = d.command(32.09, true)
    expect(d.action).toBe('Disrupt shot')
    expect(game.home.defender).toBe('1414')
    expect(play?.intake).toBeTrue()
    expect((side === 'blue' ? 1 : -1) * play!.vx!).toBeGreaterThan(0)
    // The Note enters our intake corridor while the challenge is active.
    const n = floorNote(0, here(13.18, 1.8))
    pilot.observe(32.1, [n])
    d.observe(32.1, [scorer])
    expect(d.command(32.17, true)).toBeDefined()
    expect(d.command(32.19, true)).toBeUndefined()
    expect(game.home.defender).toBeUndefined()
    pilot.held = held
    pilot.observe(32.2, [])
    d.observe(32.2, [scorer], true)
    expect(d.command(32.3, true)).toBeUndefined()
    expect(game.home.passers[0].command(32.3, true, true, false, game.match).shoot).toBeFalse()
    expect(game.home.passers[0].action).toBe('Relay from midfield')
  }
})

test('a contested delivery prompts a pickup block, a second rival opens the supply detour', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'single' })
    const c = g.home.lead,
      other = g.away!,
      d = g.home.defense[1],
      p = g.home.passers[0]
    const guard = other.designatedDefender!,
      scorer = other.cleanup
    c.held = scorer.held = undefined
    Object.assign(c.body, { x: X(side, 12.8), z: 1.76 })
    Object.assign(scorer.body, { x: X(side, 14.7), z: 2.12 })
    c.observe(34, [floorNote(0, { x: X(side, 14.3), z: 2.5 })])
    d.observe(34, [scorer])
    expect(d.command(34.1, true)?.intake).toBeTrue()
    expect(d.action).toBe('Block pickup')
    Object.assign(guard.body, { x: X(side, 11.7), z: 1.61 })
    d.observe(34.1, [scorer])
    d.observe(34.15, [scorer, guard])
    p.observe(34.15, g.home.passers[1].player, [scorer, guard])
    expect(d.command(34.22, true)).toBeDefined()
    expect(d.command(34.24, true)).toBeUndefined()
    p.command(34.24, true, true, false, g.match)
    expect(p.action).toBe('Round the guard')
    expect(p.wantsSource).toBeTrue()
  }
})

test('amplification expands the challenge range but Amp protection and pin release take priority', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'double' })
    const c = g.home.lead,
      d = g.home.defense[1],
      scorer = g.away!.cleanup
    c.held = undefined
    Object.assign(c.body, { x: X(side, 12.2), z: 1.83 })
    Object.assign(scorer.body, { x: X(side, 14.9), z: 1.86 })
    d.observe(35, [scorer])
    expect(d.command(35.09, true)).toBeUndefined()
    d.observe(35.1, [scorer], true)
    expect(d.command(35.19, true)).toBeDefined()
    expect(d.action).toBe('Disrupt shot')
    c.body.x = X(side, 12.6)
    scorer.body.z = 0.64
    d.observe(35.2, [scorer], true)
    d.command(35.29, true)
    expect(d.action).toBe('Cover Amp exit')
    expect(d.path.at(-1)!.z).toBeGreaterThan(1.7)
    c.pinCount = { started: 32.7, seconds: 2.6 }
    d.command(35.3, true)
    expect(d.action).toBe('Release pin')
    expect(d.active).toBeFalse()
    c.pinCount = undefined
    expect(d.command(36, true)).toBeUndefined()
    d.observe(128, [scorer], true)
    expect(d.command(128.09, true)).toBeUndefined()
  }
})

test('an intermittent blocker makes physical contact during aim and then returns to cycling', () => {
  const g = new Game2024({ seed: 930, role: 'cycler', homeDefense: 'steal', defense: 'double' })
  const actions = new Set<string>()
  let stealsAtFirstContact: number | undefined
  let resumed = false,
    overlap = false
  for (let i = 0; i < 4500; i++) {
    g.step(1 / 30)
    const active = g.home.defense.filter((p) => p.active)
    if (active.length > 1 || (active.length > 0 && g.home.passers.some((p) => p.screening)))
      overlap = true
    if (g.home.defender) {
      actions.add(g.action)
      if (g.home.aimContact > 0) stealsAtFirstContact ??= g.home.takeaways[0]
    } else if (
      stealsAtFirstContact !== undefined &&
      g.home.takeaways[0] > stealsAtFirstContact &&
      g.action === 'Relay from midfield'
    )
      resumed = true
  }
  expect(actions.has('Block pickup')).toBeTrue()
  expect(actions.has('Disrupt shot')).toBeTrue()
  expect(g.home.aimContact).toBeGreaterThan(0)
  expect(resumed).toBeTrue()
  expect(overlap).toBeFalse()
}, 45000)

test('cleanup can warn of a covered landing lane only after the frame arrives', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'steal' })
    const p = g.home.passers[0],
      cleanup = g.home.defense[0],
      rival = g.away!.players[1]
    const b = g.home.lead.body
    Object.assign(b, { x: X(side, 9.4), z: 1.54 })
    Object.assign(rival.body, { x: X(side, 2.59), z: 1.66 })
    cleanup.observe(38, [rival])
    expect(cleanup.deliveriesCovered(38.07)).toBeFalse()
    expect(cleanup.deliveriesCovered(38.09)).toBeTrue()
    // Point the relay closer to CRESCENDO's Amp when the landing spot is
    // occupied. A new camera frame cannot move the target mid-stroke.
    p.command(38.09, true, true, false, g.match, cleanup.deliveriesCovered(38.09))
    const spot = { ...p.player.passTarget }
    expect(X(side, spot.x)).toBeCloseTo(1.86)
    p.player.held!.state = 'feed'
    cleanup.observe(38.1, [])
    expect(cleanup.deliveriesCovered(38.19)).toBeFalse()
    p.command(38.19, true, true, false, g.match, false)
    expect(p.player.passTarget).toEqual(spot)
    // Decide to carry at the next pickup with an amplification bank.
    p.player.held = undefined
    p.command(40, true, true, false, g.match, false)
    p.player.held = floorNote(22, b)
    p.player.held.state = 'intake'
    g.match.charge = 2
    expect(p.command(41, true, true, false, g.match, true).target).toBe('speaker')
    expect(p.action).toBe('Carry to Speaker')
  }
})
