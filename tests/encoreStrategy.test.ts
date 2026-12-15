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
