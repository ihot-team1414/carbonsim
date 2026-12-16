import { expect, test } from 'bun:test'
import { Cycle } from '../src/2024/cycle'
import { Game2024 } from '../src/2024/game'
import { sides, sign, SOURCES, X } from '../src/2024/field'
import { floorNote } from '../src/2024/notes'
import { SupplyDefense } from '../src/2024/press'

test('cleanup pilots on both colors leave an empty Wing for supply, then break for an observed pickup', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'double', defense: 'single' })
    const { home } = g
    const p = home.cleanup
    p.held = undefined
    Object.assign(p.body, { x: X(side, 3.5), z: 1.74 })
    const decide = (time: number) => {
      g.match.elapsed = time
      home.decide()
      return home.actions[0]
    }
    p.observe(29.9, [])
    expect(decide(30)).toBe('Search for Notes')
    expect(decide(32.5)).toBe('Search for Notes')
    expect(X(side, g.path.at(-1)!.x)).toBeGreaterThan(6)
    Object.assign(p.body, { x: X(side, 6.86), z: 3.7 })
    expect(decide(35.5)).toBe('Collect at Source')
    expect(g.path.at(-1)).toMatchObject(SOURCES[side].feed)
    const spare = floorNote(0, { x: X(side, 7.86), z: 3.7 })
    p.observe(35.6, [spare])
    expect(decide(35.67)).toBe('Collect at Source')
    expect(decide(35.7)).toBe('Collect Note 1')
    expect(p.command.intake).toBeTrue()
    expect(p.command.vx! * sign(side)).toBeGreaterThan(0)
  }
})

test('a cleanup run can request a real Source Note without a teammate, with no late dispatch', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'single', defense: 'single' })
    const p = g.home.cleanup
    p.held = undefined
    const here = SOURCES[side].feed
    for (const n of g.notes) if (n.state === 'floor') n.state = 'scored'
    Object.assign(p.body, { x: X(side, 6.86), z: 3.7 })
    const decide = (time: number) => {
      g.match.elapsed = time
      p.observe(time - 0.1, [])
      g.home.decide()
      g.home.supply(g.notes, false)
    }
    decide(32)
    decide(39)
    expect(g.home.actions[0]).toBe('Collect at Source')
    const initial = g.notes.length
    Object.assign(p.body, { x: here.x - sign(side) * 1.5, z: here.z })
    decide(40)
    expect(g.notes.length).toBe(initial + 1)
    expect(g.notes.at(-1)!.state).toBe('floor')
    decide(40.1)
    expect(g.notes.length).toBe(initial + 1)
    p.observe(40.2, g.notes)
    g.match.elapsed = 40.3
    g.home.decide()
    expect(g.home.actions[0]).toBe('Collect Note ' + g.notes.length)
    decide(124)
    expect(g.home.actions[0]).not.toBe('Collect at Source')
  }
})

test('a stalled relay call expires but actual feed keeps the receiver through flight', () => {
  for (const side of sides) {
    const game = new Game2024({ side, homeDefense: 'steal', role: 'cycler', comms: 'instant' })
    const { home } = game,
      hunter = home.lead,
      receiver = home.cleanup
    receiver.held = undefined
    Object.assign(receiver.body, { x: X(side, 2.1), z: 1.5 })
    Object.assign(hunter.body, { x: X(side, 13.5), z: 6.2 })
    receiver.observe(40, [])
    const decide = (time: number) => {
      game.match.elapsed = time
      home.decide()
      return home.actions[1]
    }
    expect(decide(40.1)).toBe('Meet relay')
    expect(decide(42.7)).toBe('Collect at Source')
    expect(decide(43.1)).toBe('Collect at Source')
    hunter.held!.state = 'feed'
    hunter.target = 'pass'
    expect(decide(43.2)).toBe('Meet relay')
    hunter.held = undefined
    expect(decide(44)).toBe('Meet relay')
    expect(decide(45.5)).toBe('Collect at Source')
  }
})

test('only a flexible guard leaves an empty rail for a fresh loaded run through the truss', () => {
  for (const side of sides)
    for (const flexible of [true, false]) {
      const p = new Game2024({ side }).home.lead
      p.held = undefined
      Object.assign(p.body, { x: X(side, 6.83), z: 6.86 })
      const guard = new SupplyDefense(0, 0, true, flexible)
      const runner = { x: X(side, 5), z: 4.2, vx: 1.8 * sign(side), vz: 0 }
      let action = ''
      const drive = (label: string) => {
        action = label
        return { vx: 0, vz: 0, omega: 0 }
      }
      const decide = (time: number, loaded: boolean, frame = time) => {
        guard.command(time, p, [runner], drive, frame, [loaded])
        return action
      }
      expect(decide(30, false)).toBe('Watch Source lane')
      expect(decide(30.5, true, 30)).toBe('Watch Source lane')
      expect(decide(31, true)).toBe(flexible ? 'Challenge inside pass' : 'Watch Source lane')
      expect(decide(31.1, false)).toBe('Watch Source lane')
      const rail = { ...runner, z: 7.1 }
      guard.command(32, p, [runner, rail], drive, 32, [true, true])
      expect(action).toBe('Cut off pass')
      expect(decide(32.1, true)).toBe('Watch Source lane')
    }
})

test('an empty partner cannot renew standby after the last reported possession', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'cleanup', homeDefense: 'steal', comms: 'instant' })
    const receiver = g.home.cleanup
    const hunter = g.home.passers.find((r) => r.player !== g.home.designatedDefender)!.player
    hunter.held = undefined
    Object.assign(receiver.body, { x: X(side, 2), z: 1.5 })
    Object.assign(hunter.body, { x: X(side, 12.3), z: 1.5 })
    receiver.observe(39.9, [])
    const decide = (time: number) => {
      g.match.elapsed = time
      g.home.decide(false, true)
      return g.home.actions[0]
    }
    decide(40)
    receiver.held = undefined
    expect(decide(40.1)).toBe('Meet relay')
    expect(X(side, g.path.at(-1)!.x)).toBeCloseTo(5.6)
    expect(decide(41.7)).toBe('Meet relay')
    expect(decide(41.9)).toBe('Collect at Source')
    expect(g.path.at(-1)).toMatchObject(SOURCES[side].feed)
  }
})

test('a dry late interception allows one outside supply run and leaves time to park', () => {
  for (const side of sides) {
    const game = new Game2024({ side, homeDefense: 'steal', role: 'cycler' })
    const hunter = game.home.lead
    hunter.held = undefined
    Object.assign(hunter.body, { x: X(side, 12.3), z: 1.5 })
    const cycle = new Cycle(hunter, 1, 1, true)
    let action = '',
      x = 0
    const decide = (time: number) => {
      game.match.elapsed = time
      cycle.command(
        time,
        game.match,
        [],
        (label, point) => {
          action = label
          x = X(side, point.x)
          return {}
        },
        false,
        true,
        undefined,
        5,
        true,
      )
      return action
    }
    expect(decide(124)).toBe('Cut off delivery')
    expect(decide(125)).toBe('Cut off delivery')
    expect(decide(126)).toBe('Round Stage foot')
    expect(x).toBeGreaterThan(14)
    expect(decide(144.1)).toBe('Return for Park')
    expect(x).toBeLessThan(7)
  }
})

test('the two-leg relay acts on delivered counts, keeps a committed feed and resumes direct supply', () => {
  for (const side of sides) {
    for (const role of ['cleanup', 'passer'] as const) {
      const g = new Game2024({
        side,
        role,
        homeDefense: 'double',
        defense: 'single',
        comms: 'noisy',
      })
      const [middle, rail] =
        role === 'cleanup' ? g.home.passers : [g.home.passers[1], g.home.passers[0]]
      const state = (time: number) => {
        g.match.elapsed = time
        g.home.decide()
        return rail.action
      }
      Object.assign(rail.player.body, { x: X(side, 13.8), z: 7.15 })
      Object.assign(middle.player.body, { x: X(side, 7.1), z: 1.45 })
      const stock = Array.from({ length: 4 }, (_, id) =>
        floorNote(id, { x: X(side, 7.6), z: 0.7 + id * 0.5 }),
      )
      middle.player.observe(30, stock)
      expect(state(30.05)).toBe('Outlet to midfield')
      const target = { ...rail.player.passTarget }
      expect(X(side, target.x)).toBeGreaterThan(7)
      expect(middle.action).toBe('Relay to wing')
      expect(X(side, middle.player.passTarget.x)).toBeLessThan(3.35)
      expect(middle.relayNotes(30.07)).toHaveLength(0)
      expect(middle.relayNotes(30.09)).toHaveLength(4)
      // Move the actual Notes after exposure. The first delivered call
      // still counts all four and has its own delay after the camera.
      stock.forEach((n) => {
        n.z = 7
      })
      expect(state(30.21)).toBe('Outlet to midfield')
      expect(state(30.35)).toBe('Outlet to midfield')
      rail.player.held!.state = 'feed'
      for (let j = 0; j < 10; j++) state(30.5 + j * 0.2)
      expect(rail.player.passTarget).toEqual(target)
      rail.player.held!.state = 'held'
      expect(state(32.45)).not.toBe('Outlet to midfield')
      g.home.clearCalls()
      expect(state(32.5)).toBe('Outlet to midfield')
    }
  }
})

test('midfield can abandon a blocked pickup and take a Source trip when the relay goes dry', () => {
  const g = new Game2024({ side: 'blue', homeDefense: 'double', role: 'cleanup' })
  const p = g.home.passers[0]
  Object.assign(p.player.body, { x: 6.74, z: 1.45 })
  p.player.held = undefined
  const run = (time: number) => {
    p.command(time, true, false, 'relay', g.match)
    return p.action
  }
  const first = floorNote(0, { x: 7.52, z: 1.45 })
  const next = floorNote(1, { x: 7.8, z: 2.05 })
  p.player.observe(29.9, [first, next])
  expect(run(30)).toBe('Collect relay')
  expect(p.path.at(-1)).toMatchObject({ x: first.x, z: first.z })
  run(34.6)
  expect(run(34.7)).toBe('Collect relay')
  expect(p.path.at(-1)).toMatchObject({ x: next.x, z: next.z })
  p.player.observe(35, [])
  expect(run(35.1)).toBe('Meet midfield relay')
  expect(run(41.2)).not.toBe('Meet midfield relay')
  expect(X('blue', p.path.at(-1)!.x)).toBeGreaterThan(8)
})
