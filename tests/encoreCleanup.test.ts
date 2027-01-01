import { expect, test } from 'bun:test'
import { Auto2024 } from '../src/2024/auto'
import { opponent, wingEdge } from '../src/2024/zones'
import { sides, LENGTH, WIDTH, STAGES, SPEAKERS, X, type Alliance } from '../src/2024/field'
import { ampDock, ampWall, SHOOTER, solveShot } from '../src/2024/notes'
import { Match2024 } from '../src/2024/rules'
import type { AutoView } from '../src/2024/types'
import { clearFloor, Game2024, place, run, skipTo } from './encoreSetup'

function view(side: Alliance): AutoView {
  const match = new Match2024(side)
  match.elapsed = 30
  match.charge = 2
  const robot = { ...new Game2024({ side }).robot, x: X(side, 3.5), z: SPEAKERS[side].z }
  return {
    side,
    time: 30,
    seed: 1,
    robot,
    match,
    notes: [],
    peers: [],
    held: 'held',
    traffic: true,
    canClimb: true,
    autoAmplify: true,
    ready: false,
    passes: 0,
    target: 'speaker',
    margin: 0,
    passTarget: robot,
    solution: solveShot(robot, side),
  }
}

test('a stalled Speaker approach can switch shoulders without waiting out a blocked task', () => {
  for (const side of sides) {
    const pilot = new Auto2024()
    const v = view(side)
    const z = v.robot.z
    const first = pilot.command(v)
    expect(first.target).toBe('speaker')
    expect(pilot.path.at(-1)!.z).toBeCloseTo(z)
    expect(Math.abs(first.vx!)).toBeGreaterThan(1.45)
    v.peers = [{ x: X(side, 1.77), z: z + 0.5, vx: 0, vz: -2 }]
    // No odometry progress. Wait for a stall before abandoning the lane.
    pilot.command({ ...v, time: 30.4 })
    expect(pilot.path.at(-1)!.z).toBeCloseTo(z)
    const next = pilot.command({ ...v, time: 30.6 })
    expect(next.target).toBe('speaker')
    expect(next.aim).toBeTrue()
    expect(next.shoot).toBeFalse()
    expect(Math.abs(pilot.path.at(-1)!.z - z)).toBeGreaterThan(0.9)
  }
})

test('prefer the open pickup and retry a covered one only after its cooldown', () => {
  for (const side of sides) {
    const v = view(side)
    v.held = undefined
    v.robot.z = 1.5
    v.robot.yaw = side === 'blue' ? Math.PI : 0
    const first = { id: 0, x: X(side, 2), z: 1.5 }
    const second = { id: 1, x: X(side, 2.5), z: 2.98 }
    v.notes = [first, second]
    const pilot = new Auto2024()
    pilot.command(v)
    expect(pilot.action).toBe('Collect Note 1')
    v.peers = [{ ...first, vx: 0, vz: 0 }]
    const open = new Auto2024()
    open.command(v)
    expect(open.action).toBe('Collect Note 2')
    pilot.command({ ...v, time: 30.8 })
    expect(pilot.action).toBe('Collect Note 2')
    v.peers = []
    v.notes = [first]
    pilot.command({ ...v, time: 31 })
    expect(pilot.action).toBe('Search for Notes')
    pilot.command({ ...v, time: 31.6 })
    expect(pilot.action).toBe('Collect Note 1')
  }
})

test('an expiring boost only accelerates a viable shot that can still arrive in time', () => {
  const attempt = (margin: number, slack: number) => {
    const v = view('blue')
    const match = new Match2024('blue')
    match.elapsed = 20
    match.charge = 2
    match.amplify()
    match.elapsed = 30 - v.solution.time - slack
    const pilot = new Auto2024()
    pilot.command({ ...v, held: undefined, match, time: match.elapsed - 0.4 })
    return pilot.command({ ...v, ready: true, margin, match, time: match.elapsed }).shoot
  }
  expect(attempt(4, 0.3)).toBeFalse()
  expect(attempt(5, SHOOTER.feedSeconds / 2)).toBeFalse()
  expect(attempt(5, 0.3)).toBeTrue()
})

test('approach presets obey arm limits and never start the feed or override Live drive', () => {
  for (const manual of [true, false]) {
    const g = new Game2024({ traffic: false })
    const p = g.home.cleanup
    clearFloor(g)
    place(g, p, { ...ampDock(g.side), z: 1.85, yaw: -Math.PI / 2 })
    p.command = { target: 'amp' }
    const stowed = p.pitch
    run(g, 0.25, [p], { manual })
    const raised = p.pitch - stowed
    if (manual) expect(raised).toBeCloseTo(0, 2)
    else {
      expect(raised).toBeGreaterThan(0.1)
      expect(raised).toBeLessThan(0.25 * SHOOTER.slew * 1.05)
    }
    run(g, 1, [p], { manual })
    expect(p.pitch).toBeLessThanOrEqual(SHOOTER.ampHigh + 0.01)
    if (!manual) expect(p.speed).toBeGreaterThan(2)
    const reading = p.sense().grasp
    expect(reading?.state).toBe('held')
    expect(p.ready).toBeFalse()
  }
})

test('the Amp deposit works from a robot that leans on the wall, a little off center', () => {
  for (const side of sides) {
    let made = 0
    const offsets = [-0.05, -0.02, 0.02, 0.05]
    for (const offset of offsets) {
      const g = new Game2024({ side, traffic: false, mode: 'manual', seed: 7 + 100 * offset })
      skipTo(g, 20)
      const dock = ampDock(side)
      place(g, g.home.lead, { x: dock.x + offset, z: ampWall + 0.06, yaw: -Math.PI / 2 })
      expect(solveShot({ ...g.robot, z: ampWall }, side, 'amp').reachable).toBeTrue()
      expect(solveShot({ ...g.robot, z: 0.68 }, side, 'amp').reachable).toBeFalse()
      for (let i = 0; i < 35 && !g.match.counts.amp; i++)
        g.step(0.1, { target: 'amp', aim: !g.launches.length, shoot: true, vz: -0.3 })
      made += g.match.counts.amp
    }
    expect(made).toBeGreaterThanOrEqual(offsets.length - 1)
  }
}, 60_000)

test('a lone supplier turns back sooner and keeps its chosen carpet target through the feed', () => {
  for (const side of sides) {
    const g = new Game2024({ side })
    const p = g.home.passers[1]
    const b = p.player.body
    Object.assign(b, { x: X(side, 12), z: 7.4 })
    p.command(24, true, false)
    const paired = X(side, p.path.at(-1)!.x)
    p.command(24, true, true)
    const single = X(side, p.path.at(-1)!.x)
    expect(single).toBeGreaterThan(paired)
    expect(single + b.half * Math.SQRT2).toBeLessThan(LENGTH - wingEdge)
    const target = { ...p.player.passTarget }
    p.player.held!.state = 'feed'
    p.player.passes++
    p.command(24.1, true, true)
    expect(p.player.passTarget).toEqual(target)
    // Both launch lanes leave room to rotate beside the protected Stage.
    const boundary = Math.max(...STAGES[opponent(side)].zone.map((p) => p.z))
    for (const passer of g.home.passers) {
      Object.assign(passer.player.body, b)
      passer.command(134)
      const z = passer.path.at(-1)!.z
      expect(z - b.half * Math.SQRT2).toBeGreaterThan(boundary)
      expect(z + b.half * Math.SQRT2).toBeLessThan(WIDTH)
    }
  }
})

test('cleanup keeps scoring with a live defender on it', () => {
  const g = new Game2024({ seed: 1414, role: 'cleanup', defense: 'press' })
  skipTo(g, 15.2)
  g.step(45)
  const shots = g.launches.filter((l) => l.target !== 'pass')
  const made = shots.filter((l) => l.scored)
  expect(g.away!.aimContact).toBeLessThan(12)
  expect(shots.length).toBeGreaterThan(5)
  expect(made.length / shots.length).toBeGreaterThan(0.6)
  expect(shots.length - made.length).toBeGreaterThanOrEqual(g.misses)
  expect(g.credits).toHaveLength(made.length)
  expect(g.match.counts.amp).toBeGreaterThan(1)
  expect(g.players.some((p) => p.fallen)).toBeFalse()
}, 300_000)

test('during endgame a passer yields to a delivered opponent beside the protected Stage', () => {
  for (const side of sides) {
    const game = new Game2024({ side })
    const passer = game.home.passers[0]
    const partner = game.home.passers[1].player
    const rival = game.away!.cleanup
    const enemy = opponent(side)
    Object.assign(passer.player.body, { x: X(enemy, 5.5), z: 6.45 })
    Object.assign(rival.body, { x: X(enemy, 6.6), z: 6.08 })
    passer.observe(131, partner, [rival])
    passer.command(131.07)
    expect(passer.action).not.toBe('Yield at Stage')
    const yieldCommand = passer.command(131.09)
    expect(passer.action).toBe('Yield at Stage')
    expect(yieldCommand.vz!).toBeGreaterThan(0)
    expect(yieldCommand.vx!).toBe(0)
    expect(yieldCommand.shoot).toBeUndefined()
    rival.body.z = 3
    passer.observe(131.1, partner, [rival])
    passer.command(131.2)
    expect(passer.action).not.toBe('Yield at Stage')
  }
})

test('a failed corner pickup waits for observed Note motion before a retry', () => {
  for (const side of sides) {
    const v = view(side)
    const corner = { id: 53, x: X(side, 0.22), z: 0.22 }
    const pilot = new Auto2024()
    Object.assign(v, { held: undefined, notes: [corner] })
    Object.assign(v.robot, { x: X(side, 1.45), z: 1.2 })
    pilot.command(v)
    expect(pilot.pickup).toBe(53)
    pilot.command({ ...v, time: 30.4, pullback: { x: X(side, 1.9), z: 1.6 } })
    expect(pilot.options[0].chosen).toBeTrue()
    pilot.command({ ...v, time: 42 })
    expect(pilot.pickup).toBeUndefined()
    pilot.command({ ...v, time: 42.1, notes: [{ ...corner, x: X(side, 1.02), z: 0.84 }] })
    expect(pilot.pickup).toBe(53)
  }
})

test('recovering from a moving defender rechecks the pickup before a full cycle elapses', () => {
  for (const traffic of [true, false]) {
    const v = view('blue')
    const pilot = new Auto2024()
    const note = { x: 2, z: 1.5, id: 0 }
    v.robot.z = 1.5
    v.held = undefined
    v.notes = [note]
    pilot.command(v)
    expect(pilot.pickup).toBe(0)
    const peers = traffic ? [{ x: 2.35, z: 1.5, vx: 0, vz: 1 }] : []
    pilot.command({ ...v, time: 30.5, peers, pullback: { x: 4.3, z: 1.5 } })
    pilot.command({ ...v, time: 31.2 })
    expect(pilot.pickup).toBeUndefined()
    pilot.command({ ...v, time: 31.8 })
    expect(pilot.pickup === 0).toBe(traffic)
  }
})

test('a search holds the receiving lane, extends once and breaks for a real pass', () => {
  for (const side of sides) {
    const v = view(side)
    const pilot = new Auto2024()
    v.held = undefined
    v.landings = []
    pilot.command(v)
    const lane = pilot.path.at(-1)!
    Object.assign(v.robot, lane)
    pilot.command({ ...v, time: 33 })
    expect(pilot.path.at(-1)).toEqual(lane)
    pilot.command({ ...v, time: 34.3 })
    const midfield = pilot.path.at(-1)!
    expect(X(side, midfield.x)).toBeGreaterThan(6)
    Object.assign(v.robot, midfield)
    pilot.command({ ...v, time: 39 })
    expect(pilot.path.at(-1)).toEqual(midfield)
    const pass = { id: 14, x: X(side, 4.41), z: 1.58, at: 39.9 }
    v.landings = [pass]
    const go = pilot.command({ ...v, time: 39.1 })
    expect(go.intake).toBeTrue()
    expect(pilot.action).toBe('Meet incoming pass')
    expect(pilot.path.at(-1)?.z).toBeCloseTo(pass.z)
    pilot.command({ ...v, time: 39.2, landings: [] })
    expect(pilot.action).toBe('Search for Notes')
    v.notes = [{ id: 13, x: X(side, 7.15), z: 3.1 }]
    pilot.command({ ...v, time: 39.3 })
    expect(pilot.pickup).toBe(13)
  }
})

test('pickup lookahead cancels a teammate pickup claim or moved second Note', () => {
  const v = view('blue')
  v.held = undefined
  v.landings = []
  v.robot.x = 4.56
  v.robot.z = 1.65
  v.robot.yaw = Math.PI
  const n = { id: 12, x: 3.08, z: 1.65 },
    next = { id: 17, x: 2.42, z: 2.96 }
  for (const notes of [[n], [n, { ...next, z: 2.54 }], [n, next]]) {
    const pilot = new Auto2024()
    pilot.command({ ...v, notes: [n, next] })
    expect(pilot.options.some((p) => p.label === 'Next · Note 18')).toBeTrue()
    const peers = notes[1] === next ? [{ ...next, vx: 0, vz: 0 }] : []
    pilot.command({ ...v, notes, peers, time: 30.04 })
    expect(pilot.options.some((p) => p.label.startsWith('Next'))).toBeFalse()
  }
})

test('wait for three distinct pickups before spending an automatic charge', () => {
  for (const side of sides) {
    const pilot = new Auto2024()
    const v = view(side)
    const point = (id: number, z: number) => ({ id, x: X(side, 2.6), z })
    const ready: AutoView = {
      ...v,
      resupply: true,
      suppliers: 1,
      margin: 9,
      ready: true,
      notes: [point(1, 1.2), point(2, 2.3)],
    }
    const arrivals = [
      { ...point(2, 2.3), at: v.time + 0.3 },
      { ...point(3, 2.9), at: v.time - 0.1 },
      { ...point(4, 6.5), at: v.time + 0.7 },
      { ...point(5, 2.5), at: v.time + 3 },
    ]
    const waiting = pilot.command({ ...ready, landings: arrivals })
    expect(waiting.amplify).toBeFalse()
    expect(waiting.shoot).toBeFalse()
    const stocked = { ...ready, landings: [{ ...point(3, 2.9), at: v.time + 0.7 }] }
    expect(pilot.command({ ...stocked, autoAmplify: false }).amplify).toBeFalse()
    expect(pilot.command({ ...stocked, ready: false }).amplify).toBeFalse()
    expect(pilot.command({ ...stocked, waitForCharge: true }).shoot).toBeFalse()
    expect(pilot.command(stocked)).toMatchObject({ amplify: true, shoot: true })
  }
})

test('a lost look cannot renew the supply wait or spend the next charge early', () => {
  const pilot = new Auto2024()
  const v = view('blue')
  const match = new Match2024()
  match.charge = 2
  const decide = (time: number, ready = true) => {
    match.elapsed = time
    return pilot.command({ ...v, time, match, ready, margin: 9, resupply: true, suppliers: 1 })
  }
  expect(decide(30).amplify).toBeFalse()
  const double = new Auto2024()
  const ready = { ...v, ready: true, margin: 9, resupply: true, suppliers: 2 as const }
  expect(double.command(ready).amplify).toBeFalse()
  expect(double.command({ ...ready, time: 38.1 }).amplify).toBeTrue()
  expect(decide(41.9, false).amplify).toBeFalse()
  expect(decide(42.1)).toMatchObject({ amplify: true, shoot: true })
  expect(match.amplify()).toBeTrue()
  expect(decide(43).amplify).toBeFalse()
  match.charge = 2
  expect(decide(60).amplify).toBeFalse()
  match.elapsed = 137
  expect(
    new Auto2024().command({
      ...v,
      time: match.elapsed,
      match,
      ready: true,
      margin: 9,
      resupply: true,
      suppliers: 1,
    }).amplify,
  ).toBeTrue()
})

test('finish an amplified shot before leaving for the Stage, then climb once empty', () => {
  for (const side of sides) {
    const pilot = new Auto2024()
    const match = new Match2024(side)
    match.elapsed = 143
    match.charge = 2
    expect(match.amplify()).toBeTrue()
    match.elapsed = 145
    const v: AutoView = {
      ...view(side),
      match,
      time: 145,
      ready: true,
      resupply: true,
      suppliers: 1,
      margin: 9,
    }
    expect(pilot.command(v)).toMatchObject({ target: 'speaker', shoot: true })
    expect(pilot.command({ ...v, held: undefined, ready: false }).climb).toBeTrue()
  }
})

test('double passing splits the staging lanes and keeps the target through release', () => {
  for (const side of sides) {
    const g = new Game2024({ side, homeDefense: 'double', role: 'cleanup' })
    g.match.elapsed = 40
    const [inside, rail] = g.home.passers
    for (const p of [inside, rail]) Object.assign(p.player.body, { x: X(side, 9.2), z: 7.12 })
    const targets = () =>
      [inside, rail].map((p) => {
        p.command(g.time, true, false, 'split', g.match)
        return { ...p.player.passTarget }
      })
    g.match.charge = 1
    const [near, first] = targets()
    g.match.charge = 2
    const [same, far] = targets()
    expect(same).toEqual(near)
    expect(far.z - first.z).toBeCloseTo(1.5)
    expect(g.match.amplify()).toBeTrue()
    expect(targets()[1]).toEqual(far)
    rail.player.held!.state = 'feed'
    g.match.elapsed += 10
    expect(targets()[1]).toEqual(far)
    rail.player.held!.state = 'held'
    expect(targets()[1]).toEqual(first)
  }
})

test('a dry pocket gets one ordinary cycle without spending or renewing the charge', () => {
  for (const side of sides) {
    const pilot = new Auto2024()
    const v: AutoView = { ...view(side), margin: 8, ready: true, suppliers: 2, resupply: true }
    const at = (time: number, extra: Partial<AutoView> = {}) =>
      pilot.command({ ...v, time, ...extra })
    expect(at(30)).toMatchObject({ amplify: false, shoot: false })
    const inbound = { x: X(side, 2.55), z: 1.7, id: 10, at: 32.7 }
    expect(at(31.8, { landings: [inbound] }).shoot).toBeFalse()
    expect(at(32)).toMatchObject({ target: 'speaker', shoot: true, amplify: false })
    at(32.2, { held: undefined, ready: false })
    expect(pilot.supplying).toBeTrue()
    at(32.4, { held: undefined, ready: false, notes: [{ id: 12, x: X(side, 4.1), z: 1.5 }] })
    expect(pilot.pickup).toBe(12)
    expect(at(35)).toMatchObject({ shoot: false, amplify: false })
    expect(at(38.1)).toMatchObject({ shoot: true, amplify: true })
    const manual = new Auto2024()
    for (const time of [30, 32, 45])
      expect(manual.command({ ...v, autoAmplify: false, time })).toMatchObject({
        shoot: false,
        amplify: false,
      })
  }
})

test('the last nearby pickup can finish an active burst with time for the shot', () => {
  const pilot = new Auto2024()
  const v = view('red')
  const match = new Match2024('red')
  match.elapsed = 142
  match.charge = 2
  match.amplify()
  const next: AutoView = {
    ...v,
    match,
    time: 145,
    held: undefined,
    suppliers: 2,
    notes: [{ x: X('red', 2.7), z: 2, id: 23 }],
  }
  match.elapsed = 145
  expect(pilot.command(next).intake).toBeTrue()
  expect(pilot.pickup).toBe(23)
  match.elapsed = 149
  expect(pilot.command({ ...next, time: 149 }).climb).toBeTrue()
})

test('the cleanup opening banks a charge and spends it on nearby Notes', () => {
  const g = new Game2024({
    seed: 72579,
    side: 'red',
    role: 'cleanup',
    homeDefense: 'adaptive',
    defense: 'single',
    comms: 'noisy',
    difficulty: 'overpowered',
  })
  skipTo(g, 15.2)
  while (g.time < 90 && (!g.match.windows.length || g.match.amplified)) g.step(0.25)
  const [first] = g.match.windows
  expect(first).toBeDefined()
  expect(first.shots.length).toBeGreaterThanOrEqual(2)
  expect(first.shots[0]).toBeLessThan(2)
  expect(g.match.counts.amplified).toBe(first.shots.length)
  expect(g.referee.calls.some((c) => c.side === 'red' && c.rule === 'G414')).toBeFalse()
}, 300_000)
