import { expect, test } from 'bun:test'
import { Cycle } from '../src/2024/cycle'
import { Game2024 } from '../src/2024/game'
import { sides, sign, SOURCES, X, NOTE_RADIUS } from '../src/2024/field'
import { floorNote, loose } from '../src/2024/notes'
import { STEP_SECONDS } from '../shared/sim'
import { SupplyDefense } from '../src/2024/press'
import { capture } from '../src/2024/replay'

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
    // The Note starts flush with the wall, beyond a legal robot-center
    // path. Let it actually roll before taking the next exposure.
    for (let i = 0; i < 36; i++) loose(g.notes.at(-1)!, side, [], STEP_SECONDS)
    p.observe(40.2, g.notes)
    g.match.elapsed = 40.3
    g.home.decide()
    expect(g.home.actions[0]).toBe('Collect Note ' + g.notes.length)
    decide(124)
    expect(g.home.actions[0]).not.toBe('Collect at Source')
  }
})

test('both Source lanes feed from the wall, share one clock and roll to their own pickups', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'double' })
    const { a, inward, mouths, width } = SOURCES[side]
    const distance = (p: typeof a, q: typeof a) => Math.hypot(p.x - q.x, p.z - q.z)
    expect(distance(mouths[0], mouths[1])).toBeCloseTo((2 * width) / 3, 9)
    const initial = g.notes.length
    for (const [i, runner] of g.home.passers.entries()) {
      const p = runner.player
      p.held = undefined
      Object.assign(p.body, { x: runner.pad.x - sign(side) * 1.5, z: runner.pad.z })
      g.match.elapsed = i ? 31.24 : 10
      g.home.supply(g.notes, false)
      expect(g.notes.length).toBe(initial + i)
      g.match.elapsed = 30 + i * 1.25
      g.home.supply(g.notes, false)
      const ring = g.notes.at(-1)!
      expect(ring.id).toBe(initial + i)
      expect(ring).toMatchObject(mouths[i])
      expect((ring.x - a.x) * inward.x + (ring.z - a.z) * inward.z).toBeCloseTo(NOTE_RADIUS, 9)
      expect(ring.vx * inward.x + ring.vz * inward.z).toBeGreaterThan(0)
      for (let j = 0; j < 240; j++) loose(ring, side, [], STEP_SECONDS)
      expect(distance(ring, runner.pad)).toBeLessThan(0.012)
      expect(Math.hypot(ring.vx, ring.vz)).toBe(0)
      p.held = ring
      ring.state = 'held'
    }
  }
})

test('shared requests alternate openings without creating a second stock of Notes', () => {
  for (const side of sides) {
    const g = new Game2024({ side, traffic: false, mode: 'manual' })
    const { feed, mouths } = SOURCES[side]
    g.home.lead.held = undefined
    Object.assign(g.robot, feed)
    const start = g.notes.length
    for (let i = 0; i < 46; i++) {
      g.match.elapsed = 20 + i * 2
      g.home.supply(g.notes, true)
      if (i === 45) break
      expect(g.notes[start + i]).toMatchObject(mouths[i % 2])
      // Leave the ring elsewhere on the carpet, with no scoring returns.
      Object.assign(g.notes[start + i], { x: 8, z: 5 })
    }
    expect(g.notes).toHaveLength(start + 45)
  }
})

test('a blocked Source uses the open bay and a passer recovers a stranded Note along the ramp', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'double' })
    const [first, second] = SOURCES[side].mouths
    const [runner] = g.home.passers
    const p = runner.player
    p.held = undefined
    Object.assign(p.body, runner.pad, { x: runner.pad.x - sign(side) * 0.62 })
    g.match.elapsed = 32
    const original = g.notes.length
    const block = (at: typeof first) => ({ ...p.body, ...at })
    g.home.supply(g.notes, false, [block(first), block(second)])
    expect(g.notes.length).toBe(original)
    g.home.supply(g.notes, false, [block(first)])
    expect(g.notes.at(-1)).toMatchObject(second)
    const stuck = g.notes.at(-1)!
    Object.assign(stuck, first, { vx: 0, vz: 0 })
    g.match.elapsed = 35
    g.home.supply(g.notes, false)
    expect(g.notes.length).toBe(original + 1)
    p.observe(35, [stuck])
    expect(runner.command(35.1).intake).toBeTrue()
    expect(runner.action).toBe('Load at Source')
    expect(runner.path.at(-1)).toMatchObject(first)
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

test('an empty rail or a stationary feeder frees the guard to supply until a crossing is observed', () => {
  for (const side of sides)
    for (const homeDefense of ['single', 'steal'] as const) {
      const g = new Game2024({ side, homeDefense, role: 'defender', defense: 'double' })
      const guard = g.home.lead
      const runner = g.away!.players[2]
      const play = g.home.defense[1]
      const here = (x: number) => ({ x: X(side, x), z: 7.2 })
      Object.assign(guard.body, here(5.9))
      guard.held = undefined
      Object.assign(runner.body, here(2.7))
      const frames = homeDefense === 'single' ? [runner] : []
      for (let i = 0; i < 20; i++) {
        const time = 32 + i / 10
        play.observe(time, frames)
        play.command(time + 0.09, true)
        if (i < 16) expect(play.supplying).toBeFalse()
      }
      expect(play.supplying).toBeTrue()
      expect(play.active).toBeFalse()
      Object.assign(runner.body, here(6.8))
      play.observe(34, [runner])
      expect(play.command(34.07, true)).toBeUndefined()
      expect(play.supplying).toBeTrue()
      play.command(34.09, true)
      expect(play.supplying).toBeFalse()
      expect(play.action).toBe('Cut off pass')
    }
})

test('an old empty frame, a pin or a late opening cannot start a supply trip', () => {
  const g = new Game2024({ side: 'blue', homeDefense: 'single', role: 'defender' })
  const guard = g.home.lead
  const play = g.home.defense[1]
  Object.assign(guard.body, { x: 5.9, z: 7.2 })
  guard.held = undefined
  for (const start of [32, 60, 123]) {
    guard.pinCount = start === 60 ? { started: start, seconds: 1 } : undefined
    for (let step = 0; step < 25; step++) {
      const time = start + step / 10
      if (start !== 32 || step === 0) play.observe(time, [])
      play.command(time + 0.09, true)
      expect(play.supplying).toBeFalse()
    }
  }
})

test('a guard finishes a supply run past midfield, then returns to its assignment with the same roster', () => {
  for (const side of sides)
    for (const tactic of ['single', 'steal'] as const) {
      const g = new Game2024({ side, homeDefense: tactic, defense: tactic, role: 'defender' })
      for (const team of [g.home, g.away!]) {
        const guard = team.designatedDefender!
        const i = team.passers.findIndex((r) => r.player === guard)
        const play = team.defense[i + 1]
        const runner = team.passers[i]
        const here = (x: number) => ({ x: X(team.side, x), z: 7.14 })
        guard.held = undefined
        Object.assign(guard.body, here(5.5))
        for (let step = 0; step < 20; step++) {
          const time = 30 + step / 10
          play.observe(time, [])
          team.match.elapsed = time + 0.09
          team.decide()
        }
        expect(team.defender).toBeUndefined()
        const frame = () => {
          const saved = capture(g, 'speaker', 1, '')
          return team === g.home ? saved.home : saved.away!
        }
        const trip = frame()
        expect(trip.guardSupplying).toBeTrue()
        expect(guard.command.vx! * sign(team.side)).toBeGreaterThan(0)
        const rival = (team === g.home ? g.away! : g.home).cleanup
        Object.assign(rival.body, here(6))
        Object.assign(guard.body, runner.pad, { x: runner.pad.x - sign(team.side) * 0.82 })
        play.observe(32, [rival])
        team.match.elapsed = 32.09
        team.decide()
        expect(play.supplying).toBeTrue()
        const count = g.notes.length
        team.supply(g.notes, false)
        expect(g.notes).toHaveLength(count + 1)
        expect(g.notes[count]).toMatchObject(SOURCES[team.side].mouths[runner.bay])
        guard.held = g.notes[count]
        guard.held.state = 'held'
        team.decide()
        expect(play.supplying).toBeFalse()
        expect(frame().guardSupplying).toBeFalse()
        expect(trip.guardSupplying).toBeTrue()
        expect(guard.command.target).toBe('pass')
        guard.held = undefined
        Object.assign(guard.body, here(7))
        team.decide()
        expect(team.defender).toBe(team.names[team.players.indexOf(guard)])
        expect(team.tactic).toBe(tactic)
      }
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
