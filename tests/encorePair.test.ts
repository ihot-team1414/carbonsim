import { expect, test } from 'bun:test'
import { AmpQueue } from '../src/2024/pair'
import { ampDock, solveShot } from '../src/2024/notes'
import { X, sides, NOTE_RADIUS } from '../src/2024/field'
import { wingEdge } from '../src/2024/zones'
import { trained } from '../src/2024/strategy'
import { clearFloor, floorNote, Game2024, place } from './encoreSetup'

test('either loaded cycler can win the Amp and its flight reserves the second charge', () => {
  for (const side of sides) {
    const game = new Game2024({ side, homeDefense: 'steal', defense: 'double', role: 'cycler' })
    const [a, b] = game.home.players
    const m = game.match
    m.elapsed = 40
    m.charge = 1
    const queue = new AmpQueue()
    for (const [near, far] of [
      [a, b],
      [b, a],
    ]) {
      Object.assign(near.body, ampDock(side), { yaw: -Math.PI / 2 })
      Object.assign(far.body, { x: X(side, 4.5), z: 2.4 })
      queue.assign(m, [a, b])
      expect(queue.owner).toBe(near)
      expect(queue.pending(m)).toBeTrue()
      game.home.decide()
      expect(near.command.target).toBe('amp')
      expect(far.command.target).toBe('speaker')
    }
    b.target = 'amp'
    b.held!.state = 'feed'
    queue.assign(m, [a, b])
    expect(queue.owner).toBe(b)
    b.held = undefined
    queue.assign(m, [a, b])
    expect(queue.owner).toBeUndefined()
    expect(queue.pending(m)).toBeTrue()
    m.elapsed += 0.2
    m.scoreNote('amp')
    queue.assign(m, [a, b])
    expect(queue.owner).toBeUndefined()
    expect(queue.pending(m)).toBeFalse()
    expect(m.amplify()).toBeTrue()
    queue.assign(m, [a, b])
    expect(queue.owner).toBeUndefined()
    m.elapsed += 10
    queue.assign(m, [a, b])
    expect(queue.owner).toBe(a)
  }
})

test('available cyclers reserve distinct visible pickups and leave a manual pilot in control', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'double' })
    const [a, b, guard] = g.home.players
    const here = (x: number, z: number) => ({ x: X(side, x), z })
    Object.assign(a.body, here(2.9, 1.6))
    Object.assign(b.body, here(2.4, 1.5))
    const floor = [floorNote(0, here(3.3, 1.5)), floorNote(1, here(2.6, 2.9))]
    for (const p of [a, b, guard]) {
      p.held = undefined
      p.observe(35, floor)
    }
    g.match.elapsed = 35.09
    g.home.decide()
    const actions = g.home.actions.slice(0, 2)
    expect(actions.sort()).toEqual(['Collect Note 1', 'Collect Note 2'])
    const cmd = (a.command = { vx: 1.5, shoot: true })
    g.home.decide(true)
    expect(a.command).toBe(cmd)
    expect(g.home.hunter).toBe('P1')
    expect(g.home.defender).toBe('P2')
  }
})

test('rail handoff uses delivered possession only and Single keeps its original mark', () => {
  for (const side of sides)
    for (const homeDefense of ['single', 'steal'] as const) {
      const g = new Game2024({ side, homeDefense, role: 'defender', defense: 'double' })
      const d = g.home.defense[1],
        guard = g.home.lead
      const [scorer, inner, outer] = g.away!.players
      const here = (x: number, z: number) => ({ x: X(side, x), z })
      guard.held = undefined
      Object.assign(guard.body, here(5.2, 6.8))
      Object.assign(inner.body, here(5.21, 6.3))
      Object.assign(outer.body, here(5.9, 7.34))
      const load = inner.held
      inner.held = undefined
      d.observe(25, [scorer, inner, outer])
      const mark = (t: number) => {
        d.command(t, true)
        return d.path.at(-1)!.z
      }
      expect(mark(25.09)).toBeGreaterThan(7)
      inner.held = load
      outer.held = undefined
      d.observe(25.1, [scorer, inner, outer])
      expect(mark(25.17)).toBeGreaterThan(7)
      expect(mark(25.19) < 6.5).toBe(homeDefense === 'steal')
    }
})

test('one empty cycler can contest a shot while the guard stays on the rail', () => {
  const g = new Game2024({ homeDefense: 'steal', defense: 'double', role: 'cycler' })
  const [a, b, guard] = g.home.players
  const scorer = g.away!.cleanup
  a.held = b.held = guard.held = undefined
  Object.assign(guard.body, { x: 5, z: 6.7 })
  Object.assign(a.body, { x: 12.8, z: 1.82 })
  Object.assign(b.body, { x: 12.8, z: 2.92 })
  Object.assign(scorer.body, { x: 14.5, z: 2.12 })
  for (const play of g.home.defense) play.observe(31, [scorer])
  g.match.elapsed = 31.09
  g.home.decide()
  expect(g.home.defender).toBe('P2')
  expect(g.home.defense.filter((d) => d.opportunity)).toHaveLength(1)
  expect(g.home.actions).toContain('Disrupt shot')
  expect(g.home.contester).toBeDefined()
  const d = g.home.defense.find((d) => d.opportunity)!
  d.observe(32, [scorer])
  expect(d.command(32.09, false, true)).toBeUndefined()
  expect(d.opportunity).toBeFalse()
})

test('random rivals make one seeded choice, even with legacy links and new match rotations', () => {
  const openings = new Set()
  for (let seed = 1; seed <= 30; seed++) {
    const g = new Game2024({ seed, defense: 'adaptive', role: 'cycler' })
    const away = g.away!
    const replay = new Game2024({ seed, defense: 'random' })
    expect(g.homeDefense).toBe('steal')
    expect(replay.homeDefense).toBe('adaptive')
    expect(away.tactic).toBe(replay.away!.tactic)
    openings.add(away.tactic)
    away.players.forEach((p) => (p.held = undefined))
    expect(away.counter(away.tactic === 'double' ? 'single' : 'double')).toBeFalse()
    const next = g.nextMatch()
    expect(next.defense).toBe('random')
    expect(next.away!.tactic).toBe(new Game2024({ seed: next.seed }).away!.tactic)
    expect(next.home.policy).toEqual(trained.steal)
  }
  expect(openings).toEqual(new Set(['steal', 'double', 'single']))
})

test('a ready Speaker shot waits for the second Amp crossing and manual timing still owns the button', () => {
  for (const manual of [false, true]) {
    const g = new Game2024({ role: 'cycler', homeDefense: 'steal', defense: 'double' })
    const [amp, speaker] = g.home.players
    Object.assign(amp.body, ampDock('blue'), { yaw: -Math.PI / 2 })
    Object.assign(speaker.body, { x: 2.15, z: 2.66 })
    speaker.solution = solveShot(speaker.body, speaker.side)
    speaker.ready = true
    g.match.elapsed = 52
    g.match.charge = 1
    g.autoAmplify = !manual
    g.home.decide()
    expect(speaker.command.target).toBe('speaker')
    expect(speaker.command.shoot).toBeFalse()
    expect(g.home.actions[1]).toBe('Stage for amplification')
    expect(g.match.amplify()).toBeFalse()
    g.match.scoreNote('amp')
    amp.held = undefined
    g.match.elapsed += 0.1
    g.home.decide()
    g.match.elapsed += 0.2
    g.home.decide()
    expect(speaker.command.amplify).toBe(!manual)
    expect(speaker.command.shoot).toBe(!manual)
    g.home.prepare(false)
    expect(g.match.amplified).toBe(!manual)
    if (manual) {
      expect(g.match.amplify()).toBeTrue()
      g.home.decide()
      expect(speaker.command.shoot).toBeTrue()
    }
  }
})

test('a cycler can recover the relay after coverage clears and lock a neutral drop through feed', () => {
  for (const side of sides) {
    const game = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'double' })
    const { home, match } = game
    const hunter = home.lead,
      mate = home.cleanup
    const rival = game.away!.cleanup
    const at = (x: number, z = 1.52) => ({ x: X(side, x), z })
    mate.held = undefined
    Object.assign(hunter.body, at(13))
    Object.assign(mate.body, at(2.3))
    Object.assign(rival.body, at(3.1))
    const command = (t: number) => {
      match.elapsed = t
      home.decide()
      return hunter.command
    }
    mate.observe(39.9, [])
    // A deep receiver needs the hunter to leave the far Wing first.
    home.defense[0].observe(40, [rival])
    expect(command(40.07).target).toBe('pass')
    expect(hunter.passTarget).toEqual(at(2.4, 1.44))
    expect(hunter.command.shoot).toBeFalse()
    expect(command(40.09).target).toBe('amp')
    Object.assign(mate.body, at(6))
    Object.assign(rival.body, at(7, 5))
    home.defense[0].observe(40.1, [rival])
    expect(command(40.17).target).toBe('amp')
    const outlet = command(40.19)
    expect(outlet.target).toBe('pass')
    expect(outlet.aim && outlet.shoot).toBeTrue()
    const landing = { ...hunter.passTarget }
    expect(X(side, landing.x)).toBeGreaterThan(7)
    expect(X(side, landing.x)).toBeLessThan(8)
    expect(home.actions).toContain('Meet relay')
    // The receiver changes direction and coverage returns mid-stroke.
    hunter.held!.state = 'feed'
    hunter.target = 'pass'
    Object.assign(mate.body, at(2))
    Object.assign(rival.body, at(3.1))
    home.defense[0].observe(40.2, [rival])
    expect(command(40.29).target).toBe('pass')
    expect(hunter.passTarget).toEqual(landing)
  }
})

test('a busy receiver and a closing boost favor parallel finishes, with time to score', () => {
  for (const side of sides) {
    const game = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'double' })
    const { home, match } = game
    const hunter = home.lead,
      mate = home.cleanup
    Object.assign(hunter.body, { x: X(side, 13), z: 1.65 })
    Object.assign(mate.body, { x: X(side, 3.2), z: 2.1 })
    match.elapsed = 42
    match.charge = 2
    expect(match.amplify()).toBeTrue()
    home.decide()
    expect(hunter.command.target).toBe('pass')
    match.elapsed = 47.7
    home.decide()
    expect(hunter.command.target).toBe('speaker')
    // Carry remains committed after the partner releases.
    mate.held = undefined
    match.elapsed += 0.3
    home.decide()
    expect(hunter.command.target).toBe('speaker')
  }
})

test('a far-wing pass is picked up in midfield before entering the home wing on both colors', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'cycler', homeDefense: 'steal', defense: 'double' })
    const { lead, cleanup } = g.home
    g.match.elapsed = g.away!.match.elapsed = 40
    clearFloor(g)
    // The rivals watch from their own end.
    for (const [i, p] of g.away!.players.entries())
      place(g, p, { x: X(side, 15.4), z: 3 + 1.1 * i }, false)
    place(g, lead, { x: X(side, 12.93), z: 1.57 })
    place(g, cleanup, { x: X(side, 6.62), z: 1.52 }, false)
    const id = lead.held!.id
    let pickup: number | undefined
    for (let j = 0; j < 180; j++) {
      g.step(1 / 30)
      if (g.home.cleanup.held?.id === id) {
        // The intake can be over the tape while the chassis is behind it.
        // Check the ring at pickup, which is what G414 constrains.
        pickup = X(side, g.notes[id].x)
        break
      }
    }
    const pass = g.home.launches.find((l) => l.id === id)
    expect(pass?.target).toBe('pass')
    expect(pass?.zone).toBe('Opponent wing')
    expect(pass?.receivedBy).toBe('P1')
    expect(pickup! - NOTE_RADIUS).toBeGreaterThan(wingEdge)
    expect(pickup).toBeLessThan(8.5)
    expect(g.referee.calls.filter((c) => c.rule === 'G414')).toEqual([])
  }
}, 60_000)

test('two loaded midfield cyclers never call for simultaneous handoffs in any profile', () => {
  for (const coordination of [0, 1, 2] as const) {
    const g = new Game2024({
      role: 'cycler',
      homeDefense: 'steal',
      defense: 'double',
      policy: { ...trained.steal, coordination },
    })
    g.match.elapsed = 32
    Object.assign(g.home.lead.body, { x: 8.8, z: 1.5 })
    Object.assign(g.home.cleanup.body, { x: 9.1, z: 3.9 })
    g.home.decide()
    expect(g.home.lead.command.target).not.toBe('pass')
    expect(g.home.cleanup.command.target).not.toBe('pass')
  }
})

test('an advanced receiver gets a steady midfield call through a Source dodge', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'steal', role: 'cycler', comms: 'instant' })
    const { lead, cleanup } = g.home
    const at = (x: number, z: number) => ({ x: X(side, x), z })
    cleanup.held = undefined
    Object.assign(cleanup.body, at(5, 1.57))
    cleanup.observe(39.9, [])
    Object.assign(lead.body, at(14.5, 6.4))
    g.match.elapsed = 40
    g.home.decide(false, true)
    expect(lead.command).toMatchObject({ target: 'pass', aim: true, shoot: true })
    const spot = { ...lead.passTarget }
    expect(X(side, spot.x)).toBeGreaterThan(7)
    expect(X(side, spot.x)).toBeLessThan(8)
    Object.assign(lead.body, at(14.2, 5.1))
    g.match.elapsed += 0.4
    g.home.decide(false, true)
    expect(lead.passTarget).toEqual(spot)
    expect(g.home.actions).toContain('Meet relay')
    expect(g.home.counter('double')).toBeFalse()
    lead.held = undefined
    g.match.elapsed += 0.2
    g.home.decide(false, true)
    g.match.charge = 2
    expect(g.home.counter('double')).toBeFalse()
    expect(g.match.amplify()).toBeTrue()
    expect(g.home.counter('double')).toBeFalse()
    g.match.elapsed += 10.1
    expect(g.home.counter('double')).toBeTrue()
  }
})
