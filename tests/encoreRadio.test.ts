import { expect, test } from 'bun:test'
import { Game2024 } from '../src/2024/game'
import { Radio, LineupCall } from '../src/2024/radio'
import { StrategyScout } from '../src/2024/scout'
import { Incoming } from '../src/2024/cycle'
import { X, sign, sides } from '../src/2024/field'
import { ampDock, floorNote } from '../src/2024/notes'
import { STEP_SECONDS } from '../shared/sim'

test('calls are repeatable, jittered, noisy and lossy, with no backwards delivery or stale state', () => {
  function run(seed: number) {
    const radio = new Radio(seed)
    const channel = radio.channel<{ sent: number; x: number }>(1)
    const out: number[][] = []
    for (let i = 0; i < 3000; i++) {
      const t = i / 100
      channel.send(t, (position) => ({ sent: t, x: position(5) }))
      const msg = channel.read(t)
      if (!msg || msg.sent === out.at(-1)?.[0]) continue
      expect(msg.sent).toBeGreaterThan(out.at(-1)?.[0] ?? -1)
      expect(t - msg.sent).toBeGreaterThanOrEqual(0.18 - 1e-8)
      expect(t - msg.sent).toBeLessThan(0.49)
      expect(Math.abs(msg.x - 5)).toBeLessThanOrEqual(0.15)
      out.push([msg.sent, t, msg.x])
    }
    expect(radio.sent).toBe(150)
    expect(radio.lost).toBeGreaterThan(0)
    expect(out.length).toBeGreaterThan(100)
    expect(channel.read(31)).toBeUndefined()
    return out
  }
  const a = run(1414)
  expect(a).toEqual(run(1414))
  expect(a).not.toEqual(run(254))
  expect(a.some(([s, r, x]) => r - s < 0.25 && x > 5)).toBeTrue()
  expect(a.some(([s, r, x]) => r - s > 0.4 && x < 5)).toBeTrue()
})

test('a change requires a delivered, still-current call and cancels on a lost read or manual takeover', () => {
  const radio = new Radio(1414)
  const line = new LineupCall(radio)
  expect(line.ready(21, 'single')).toBeFalse()
  expect(line.ready(21.15, 'single')).toBeFalse()
  expect(line.ready(21.3)).toBeFalse()
  expect(line.ready(21.6, 'single')).toBeFalse()
  expect(line.ready(21.7, 'steal')).toBeFalse()
  expect(line.ready(22.1, 'steal')).toBeFalse()
  expect(line.ready(22.59, 'steal')).toBeTrue()
  expect(line.ready(22.6, 'single')).toBeFalse()
  expect(line.ready(22.7)).toBeFalse()
})

test('scout adds radio time only to teammates’ sightings and cannot carry a report through blindness', () => {
  const sight = (x: number, z: number) => ({ x, z })
  const rivals = [
    { body: sight(3, 5), held: true },
    { body: sight(7.3, 7.4), held: true },
  ]
  const direct = new StrategyScout('blue', new Radio(1414))
  const remote = new StrategyScout('blue', new Radio(1414))
  const blind = sight(16, 1),
    local = sight(5, 6)
  const frames = (start: number, end: number, visible = true) => {
    for (let i = start; i <= end; i++) {
      for (const scout of [direct, remote]) {
        const observers = scout === direct ? [local, blind] : [blind, local]
        scout.observe(i / 20, visible ? observers : [blind], rivals)
        scout.update(i / 20 + 0.08)
      }
    }
  }
  frames(400, 435)
  expect(direct.estimate).toBe('double')
  expect(remote.estimate).toBeUndefined()
  frames(436, 540)
  expect(remote.estimate).toBe('double')
  frames(541, 575, false)
  expect(remote.recommendation(28.83)).toBeUndefined()
  frames(576, 695, false)
  expect(remote.estimate).toBeUndefined()
})

test('the two cyclers must hear a receiver, then call the outlet back, on both field orientations', () => {
  for (const side of sides) {
    const g = new Game2024({ side, role: 'cycler', homeDefense: 'steal', comms: 'noisy' })
    const { lead, cleanup } = g.home
    cleanup.held = undefined
    Object.assign(lead.body, { x: X(side, 13), z: 1.52 })
    Object.assign(cleanup.body, { x: X(side, 6), z: 1.52 })
    cleanup.observe(39.9, [])
    const at = (time: number) => {
      g.match.elapsed = time
      g.home.decide()
    }
    at(40)
    expect(lead.command.target).not.toBe('pass')
    expect(g.home.ampOwner).toBeUndefined()
    for (let j = 1; j <= 10; j++) at(40 + j / 30)
    expect(lead.command.target).toBe('pass')
    expect(g.home.actions).not.toContain('Meet relay')
    for (let j = 11; j <= 36; j++) at(40 + j / 30)
    expect(g.home.actions).toContain('Meet relay')
    expect(g.home.ampOwner).toBeUndefined()
    g.home.clearCalls()
    at(41.1)
    expect(g.home.actions).not.toContain('Meet relay')
  }
})

test('Amp and pickup reservations use reported positions and claims, never a live partner fallback', () => {
  const g = new Game2024({ role: 'cycler', homeDefense: 'steal', comms: 'noisy' })
  const { lead, cleanup } = g.home
  cleanup.held = undefined
  Object.assign(lead.body, ampDock('blue'), { yaw: -Math.PI / 2 })
  const at = (time: number) => {
    g.match.elapsed = time
    g.home.decide()
  }
  at(40)
  expect(g.home.ampOwner).toBeUndefined()
  at(40.5)
  expect(g.home.ampOwner).toBe('1414')
  lead.held = undefined
  at(40.51)
  expect(g.home.ampOwner).toBe('1414')
  g.home.clearCalls()
  Object.assign(lead.body, { x: 5.8, z: 1.52 })
  Object.assign(cleanup.body, { x: 6, z: 1.52 })
  for (const p of [lead, cleanup]) p.observe(41.9, [floorNote(0, { x: 6.75, z: 1.52 })])
  const claims = () => g.home.actions.filter((a) => a === 'Collect Note 1').length
  at(42)
  expect(claims()).toBe(2)
  for (let j = 1; j <= 30; j++) at(42 + j / 30)
  expect(claims()).toBe(1)
})

test('dedicated passers announce the landing and observers prefer the actual Note', () => {
  for (const comms of ['classic', 'instant', 'noisy'] as const) {
    const g = new Game2024({ comms, homeDefense: 'double' })
    const c = g.home.cleanup,
      p = g.home.passers[0].player
    c.held = undefined
    Object.assign(c.body, { x: 4, z: 1.52 })
    c.observe(39.9, [])
    g.match.elapsed = 40
    p.target = 'pass'
    p.passTarget = { x: 1.78, z: 1.52 }
    g.home.launch(1, p, p.held!)
    p.held = undefined
    g.home.decide()
    expect(g.home.actions.includes('Meet relay')).toBe(comms === 'instant')
    g.match.elapsed = 40.5
    g.home.decide()
    expect(g.home.actions.includes('Meet relay')).toBe(comms !== 'classic')
    c.observe(40.5, [floorNote(0, { x: 3, z: 1.5 })])
    g.match.elapsed = 40.59
    g.home.decide()
    expect(g.home.actions[0]).toBe('Collect Note 1')
  }
})

test('only Overpowered gets all Notes and exact, unoccluded current tracks at every decision', () => {
  for (const side of sides) {
    const g = new Game2024({ side, comms: 'noisy', difficulty: 'overpowered', defense: 'steal' })
    const away = g.away!
    expect(away.radio).toBeUndefined()
    expect(away.comms).toBe('instant')
    expect(g.home.radio).toBeDefined()
    expect(g.estimate.tracks).toEqual([])
    for (const p of g.home.players) expect(p.floor(0)).toEqual([])
    for (const p of away.players) expect(p.floor(0)).toHaveLength(11)
    expect(away.tracker.snapshot(0).tracks).toHaveLength(5)
    g.step(6 * STEP_SECONDS)
    const time = g.time
    Object.assign(g.robot, { vx: 2.51, vz: -0.79, omega: 1.61, yaw: 0.8 })
    const body = { ...g.robot }
    const n = g.notes[0]
    n.x = 2.81
    g.step(STEP_SECONDS)
    const snapshot = away.tracker.snapshot(g.time)
    expect(snapshot.tracks[0]).toMatchObject({
      x: body.x,
      z: body.z,
      vx: 2.51,
      vz: -0.79,
      omega: 1.61,
      yaw: 0.8,
      seen: time,
      uncertainty: 0,
    })
    expect(away.lead.floor(g.time)[0].x).toBe(2.81)
    n.x = 3
    expect(away.lead.floor(g.time)[0].x).toBe(2.81)
    expect(g.estimate.tracks).toEqual([])
    const next = g.nextMatch()
    expect(next.comms).toBe('noisy')
    expect(next.difficulty).toBe('overpowered')
    expect(next.away!.perfect).toBeTrue()
    expect(next.home.radio!.sent).toBe(0)
    const standard = new Game2024({ side, comms: 'noisy' })
    expect(standard.away!.radio).toBeDefined()
    expect(standard.away!.lead.floor(0)).toEqual([])
    expect(standard.away!.lead.floor(0.081).length).toBeLessThan(11)
    expect(standard.away!.tracker.snapshot(0).tracks).toEqual([])
    expect(standard.away!.lead.body.mass).toBe(away.lead.body.mass)
  }
})

test('a distant pass can be intercepted on the first exact frame, without waiting for a camera pair', () => {
  for (const side of sides) {
    const g = new Game2024({ side, difficulty: 'overpowered' })
    const p = g.away!.lead
    const n = floorNote(1, { x: X(p.side, 11.6), z: 2.325 })
    Object.assign(n, { state: 'flight', vx: sign(p.side) * 4, vz: -1.5 })
    const exact = new Incoming(true)
    exact.observe(23, p, [n])
    n.vz = 9
    expect(exact.predict(23, p)).toBeCloseTo(1.56, 6)
    const normal = new Incoming()
    normal.observe(23, p, [n])
    expect(normal.predict(23, p)).toBeUndefined()
  }
})

test('both rival vision settings hold their opening even while behind under pressure', () => {
  for (const difficulty of ['standard', 'overpowered'] as const) {
    const game = new Game2024({
      difficulty,
      comms: 'noisy',
      defense: 'random',
      homeDefense: 'double',
    })
    const away = game.away!
    const initial = away.tactic
    game.match.elapsed = away.match.elapsed = 33
    away.passers[0].player.held = undefined
    for (let i = 0; i < 8; i++) game.match.scoreNote('speaker')
    Object.assign(game.robot, { x: X(away.side, 3.8), z: 1.8 })
    game.step(STEP_SECONDS)
    if (difficulty === 'overpowered')
      expect(away.defense.every((d) => d.deliveriesCovered(game.time))).toBeTrue()
    for (let i = 0; i < 12; i++) {
      game.step(10)
      expect(away.tactic).toBe(initial)
    }
    expect(away.match.phase).toBe('done')
  }
}, 60000)

test('changing playback batches leaves all noisy calls and the Overpowered match unchanged', () => {
  for (const defense of ['double', 'steal', 'single'] as const) {
    const options = {
      // Hold the original passing routes fixed to isolate the radio's
      // lineup-change timing. Contested play has its own replay check.
      passPolicy: 'original',
      seed: 16811,
      homeDefense: 'adaptive',
      defense,
      comms: 'noisy',
      difficulty: 'overpowered',
    } as const
    const a = new Game2024(options),
      b = new Game2024(options)
    // Hold the charge so we can check both sides of the delayed lineup
    // change after the opening supply trial expires.
    a.autoAmplify = b.autoAmplify = false
    const advance = (tenths: number) => {
      a.step(tenths / 10)
      for (let i = 0; i < tenths; i++) {
        b.step(0.017)
        b.step(0.083)
        void b.estimate
      }
    }
    advance(defense === 'single' ? 238 : 320)
    expect(a.home.radio!.lost).toBeGreaterThan(0)
    expect(a.scout!.estimate).toBe(defense)
    expect(a.home.tactic).toBe('double')
    expect(a.scout!.switches).toHaveLength(0)
    expect(a.scout!.switches).toEqual(b.scout!.switches)
    advance(defense === 'single' ? 202 : 120)
    expect(a.coveringRunner).toBeFalse()
    expect(a.scout!.switches).toHaveLength(0)
    advance(20)
    expect(a.coveringRunner).toBe(defense === 'single')
    if (defense === 'steal') expect(a.scout!.switches).toHaveLength(0)
    else expect(a.scout!.switches[0]?.plan).toBe(defense === 'double' ? 'single' : 'steal')
    expect(a.home.radio).toEqual(b.home.radio)
    expect(a.scout!.switches).toEqual(b.scout!.switches)
    expect(a.peers).toEqual(b.peers)
    expect(a.robot).toEqual(b.robot)
    expect(a.launches).toEqual(b.launches)
    expect(a.away!.launches).toEqual(b.away!.launches)
    expect(a.notes).toEqual(b.notes)
  }
}, 30000)
