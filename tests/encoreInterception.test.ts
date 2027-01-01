import { expect, test } from 'bun:test'
import { Interception } from '../src/2024/interception'
import { X, sign, sides, type Alliance } from '../src/2024/field'
import { FlightCamera } from '../src/2024/flights'
import { floorNote, Game2024, skipTo } from './encoreSetup'

function drill(side: Alliance) {
  const g = new Game2024({ side, role: 'passer', homeDefense: 'single', defense: 'single' })
  const p = g.home.lead
  p.held = undefined
  const at = (x: number, z: number) => ({ x: X(side, x), z })
  Object.assign(p.body, at(8.1, 1.6))
  const option = new Interception(p)
  const notes = [floorNote(0, at(9.18, 1.6))]
  const expose = (t: number) => {
    p.observe(t, notes)
    option.observe(t, g.home.players, g.away!.players, g.away!.match)
  }
  const run = (time: number, job: 'guard' | 'scorer' | 'passer' = 'passer') => {
    g.match.elapsed = time
    return option.command(g.match, job)
  }
  return { g, p, at, option, notes, run, expose }
}

test('both colors redirect empty pilots using delivered frames, never a live floor Note', () => {
  for (const side of sides)
    for (const job of ['scorer', 'passer'] as const) {
      const { p, option, notes, run, expose } = drill(side)
      expose(35)
      expect(run(35.07, job)).toBeUndefined()
      notes[0].z = 5.4
      const cmd = run(35.09, job)
      expect(cmd?.intake).toBeTrue()
      expect(option.options[0].z).toBe(1.6)
      expect(cmd!.vx! * sign(side)).toBeGreaterThan(0)
      p.held = notes[0]
      p.held.state = 'intake'
      const next = run(35.1, job)
      if (job === 'scorer') expect(next).toBeUndefined()
      else expect(next).toMatchObject({ aim: true, target: 'pass' })
    }
})

test('closer empty teammate, lost race, protected tape, endgame and failed pursuit abandon a steal', () => {
  for (const side of sides) {
    for (const team of ['home', 'away'] as const) {
      const { g, at, run, expose } = drill(side)
      const close = g[team]!.players[1]
      Object.assign(close.body, at(9.3, 1.6))
      close.held = undefined
      expose(35)
      expect(run(35.1)).toBeUndefined()
    }
    const { p, notes, at, run, expose } = drill(side)
    expose(10)
    expect(run(10.1)).toBeUndefined()
    expose(28)
    expect(run(28.1)?.intake).toBeTrue()
    expose(29.1)
    expect(run(29.2)).toBeUndefined()
    expose(29.5)
    expect(run(29.6)).toBeUndefined()
    Object.assign(p.body, at(13.9, 1.75))
    Object.assign(notes[0], at(14.5, 0.39))
    expose(50)
    expect(run(50.1)).toBeUndefined()
    Object.assign(p.body, at(8.1, 1.6))
    Object.assign(notes[0], at(9.18, 1.6))
    expose(132)
    expect(run(132.1)).toBeUndefined()
  }
})

test('a quiet defender can deny a burst, give up a stale target and respect manual takeover', () => {
  for (const side of sides) {
    const { g, p, at, option, run, expose } = drill(side)
    Object.assign(p.body, at(7.65, 1.6))
    expose(28)
    expect(run(28.1, 'guard')).toBeUndefined()
    g.away!.match.charge = 2
    expose(28.2)
    expect(run(28.3, 'guard')?.intake).toBeTrue()
    expect(run(28.6, 'guard')).toBeUndefined()
    expect(option.action).toBe('')
    const game = new Game2024({ side, homeDefense: 'single', role: 'defender', defense: 'single' })
    const guard = game.home.lead
    Object.assign(guard.body, at(7.65, 6.95))
    guard.held = undefined
    const pile = [floorNote(0, at(8.52, 6.95)), floorNote(1, at(9.22, 6.95))]
    const observe = (t: number) => {
      game.match.elapsed = t
      game.home.observe(pile, [game.robot, ...game.peers], game.away)
      game.match.elapsed += 0.1
      game.home.decide()
    }
    observe(35)
    expect(game.home.actions[0]).toBe('Steal Note 1')
    expect(game.home.defender).toBeUndefined()
    expect(game.home.options[0].chosen).toBeTrue()
    expect(game.home.path.length).toBeGreaterThan(1)
    game.home.decide(true)
    expect(game.home.actions[0]).not.toContain('Steal Note')
    Object.assign(game.away!.players[2].body, at(6.1, 7.25))
    observe(36)
    expect(game.home.actions[0]).toBe('Cut off pass')
    expect(game.home.defender).toBe('1414')
  }
})

test('an estimated pass needs two exposures except under the existing perfect-vision handicap', () => {
  const normal = new FlightCamera(),
    perfect = new FlightCamera(true)
  const b = { x: 7, z: 1.4 }
  const n = floorNote(0, { x: 8, z: 1.4 })
  Object.assign(n, { state: 'flight', y: 1, vx: 3, vy: 0 })
  normal.record(32, b, [n])
  perfect.record(32, b, [n])
  const landing = perfect.snapshot(32)[0]
  expect(landing.x).toBeGreaterThan(9)
  n.x += 0.15
  n.y -= (9.80665 * 0.05 ** 2) / 2
  normal.record(32.05, b, [n])
  n.x = 14
  expect(normal.snapshot(32.12)).toHaveLength(0)
  expect(Math.abs(normal.snapshot(32.14)[0].x - landing.x)).toBeLessThan(0.1)
  expect(perfect.snapshot(32.3)).toHaveLength(0)
})

test('chase a visible incoming delivery before it hits the ground and yield to a new floor sighting', () => {
  for (const side of sides) {
    const { at, expose, run, notes, option } = drill(side)
    const n = notes[0]
    Object.assign(n, at(8.23, 1.6), { state: 'flight', y: 1 })
    expose(35)
    n.x += sign(side) * 0.15
    n.y -= (9.80665 * 0.05 ** 2) / 2
    expose(35.05)
    expect(run(35.12)).toBeUndefined()
    expect(run(35.14)?.intake).toBeTrue()
    expect(option.action).toBe('Intercept pass 1')
    expect(X(side, option.options[0].x)).toBeGreaterThan(9)
    Object.assign(n, at(9.2, 1.7), { state: 'floor' })
    expose(35.45)
    expect(run(35.54)?.intake).toBeTrue()
    expect(option.action).toBe('Steal Note 1')
    expect(option.options[0].z).toBe(1.7)
  }
})

test('a passer carries a turnover out of the opposing Wing and locks the outlet through release', () => {
  for (const side of sides) {
    const { p, at, expose, run, notes } = drill(side)
    Object.assign(p.body, at(12.6, 1.7))
    Object.assign(notes[0], at(13.43, 1.7))
    expose(35)
    expect(run(35.1)?.intake).toBeTrue()
    p.held = notes[0]
    p.held.state = 'held'
    const carry = run(35.2)!
    expect(carry.shoot).toBeFalsy()
    expect(carry.vx! * sign(side)).toBeLessThan(0)
    p.body.x = X(side, 9.5)
    expect(run(36)).toMatchObject({ shoot: true, target: 'pass' })
    const target = { ...p.passTarget }
    p.held.state = 'feed'
    expect(run(36.1)?.aim).toBeTrue()
    expect(p.passTarget).toEqual(target)
  }
})

test('a contested handoff moves to the open side or requests a carry after the camera delay', () => {
  for (const side of sides) {
    const game = new Game2024({ side, homeDefense: 'double', defense: 'single' })
    const [middle, rail] = game.home.passers
    const mark = game.away!.lead
    Object.assign(middle.player.body, { x: X(side, 6.75), z: 1.45 })
    Object.assign(mark.body, { x: X(side, 8.12), z: 0.89 })
    middle.observe(30, rail.player, [mark])
    expect(middle.handoff(30.07, true).alternate).toBeUndefined()
    expect(middle.handoff(30.1, true).alternate!.z).toBeGreaterThan(1.45)
    Object.assign(mark.body, { x: X(side, 6.99), z: 1.43 })
    middle.observe(30.2, rail.player, [mark])
    expect(middle.handoff(30.3, true).carry).toBeTrue()
    expect(middle.handoff(30.3, false).carry).toBeFalse()
  }
})

test('both alliances pursue the same opportunity from their own side of the carpet', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'single', defense: 'single', equalRobots: true })
    const teams = [g.home, g.away!]
    const notes = teams.map((team, i) => {
      const p = team.cleanup
      p.held = undefined
      const z = i ? 6.8 : 1.6
      Object.assign(p.body, { x: X(team.side, 8.1), z })
      return floorNote(i, { x: X(team.side, 9.18), z })
    })
    for (const [i, team] of teams.entries()) {
      team.match.elapsed = 35
      team.observe(notes, [g.robot, ...g.peers], teams[1 - i])
      team.match.elapsed += 0.1
      team.decide()
      expect(team.actions[0]).toBe('Steal Note ' + (i + 1))
      expect(team.cleanup.command.intake).toBeTrue()
      expect(team.cleanup.command.vx! * sign(team.side)).toBeGreaterThan(0)
      expect(team.tactic).toBe('single')
    }
  }
})

test('actual turnovers survive noisy radio and irregular playback batches', () => {
  const options = {
    seed: 1,
    homeDefense: 'adaptive',
    defense: 'steal',
    comms: 'noisy',
  } as const
  const match = new Game2024(options),
    replay = new Game2024(options)
  skipTo(match, 15.2)
  skipTo(replay, 15.2)
  match.step(8)
  for (let i = 0; i < 8; i++) {
    replay.step(0.017)
    replay.step(0.983)
  }
  expect(match.launches.length).toBeGreaterThan(0)
  expect(match.home.launches).toEqual(replay.home.launches)
  expect(match.away!.launches).toEqual(replay.away!.launches)
  expect(match.home.radio).toEqual(replay.home.radio)
  expect(match.peers).toEqual(replay.peers)
  const teams = [match.home, match.away!]
  const lost = () =>
    teams.flatMap((t) => t.launches.filter((l) => l.target === 'pass' && l.intercepted))
  while (match.time < 75 && !lost().length) match.step(1)
  expect(lost().length).toBeGreaterThan(0)
  for (const pass of lost()) {
    const from = teams.find((t) => t.launches.includes(pass))!
    expect(pass.receivedBy).toBeDefined()
    expect(from.names).not.toContain(pass.receivedBy!)
  }
  expect(match.away!.tactic).toBe(options.defense)
}, 300_000)
