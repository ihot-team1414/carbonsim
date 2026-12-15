import { expect, test } from 'bun:test'
import { Game2024 } from '../src/2024/game'
import { RivalCoach } from '../src/2024/adaptive'
import { AmpQueue } from '../src/2024/pair'
import { ampDock, floorNote, solveShot } from '../src/2024/notes'
import { X, sides } from '../src/2024/field'
import { trained } from '../src/2024/strategy'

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

test('the adaptive opponent defers a switch through a feed and keeps the same match and robots', () => {
  const g = new Game2024({ defense: 'adaptive', role: 'cycler' })
  expect(g.homeDefense).toBe('steal')
  const away = g.away!,
    coach = new RivalCoach(g.seed)
  const opening = away.tactic
  const roster = away.players.slice(),
    bodies = away.players.map((p) => p.body),
    m = away.match
  const [cleanup, guard, scorer] = roster
  guard.held = undefined
  const held = scorer.held
  m.elapsed = 33
  m.charge = 1
  cleanup.held!.state = 'feed'
  away.adapt(coach, g.match)
  expect(away.tactic).toBe(opening)
  cleanup.held = undefined
  m.elapsed += 0.3
  away.adapt(coach, g.match)
  expect(away.tactic).toBe(opening === 'double' ? 'steal' : 'double')
  expect(away.match).toBe(m)
  expect(m.charge).toBe(1)
  expect(scorer.held).toBe(held)
  roster.forEach((p, i) => {
    expect(away.players[i]).toBe(p)
    expect(p.body).toBe(bodies[i])
  })
  expect(g.nextMatch().defense).toBe('adaptive')
  expect(g.nextMatch().home.policy).toEqual(trained.steal)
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
