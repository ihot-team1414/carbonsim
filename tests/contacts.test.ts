import { expect, test } from 'bun:test'
import { clearance } from '../src/2023/avoidance'
import { LiveContact, observedDrive, contactReplay, type ContactData } from '../src/2023/contacts'
import { Driver } from '../src/2023/drive'
import { Match } from '../src/2023/match'
import {
  BUMPER,
  defaults,
  DRIVE_ACCEL,
  fk,
  GRID,
  grip,
  laneZ,
  plan,
  startingBase,
} from '../src/2023/motion'
import { Perception } from '../src/2023/perception'
import { weights } from '../src/2023/physics'
import { Traffic } from '../src/2023/traffic'

test('a clear route needs no correction or replay time change', () => {
  const traffic = new Traffic(true),
    match = new Match()
  traffic.now = 7.75
  const p = traffic.start(match.auto(defaults, startingBase(defaults))!, 0, match)
  const empty = observedDrive(p, () => [])
  expect(empty.last).toBeUndefined()
  expect(empty.changes ?? []).toEqual([])
  expect(empty.maxOffset).toBeLessThan(1e-9)
  expect(empty.plan.drop).toBeCloseTo(p.drop, 0)
  const steered = observedDrive(p, traffic.world())!
  expect(steered.last).toBeUndefined()
  expect(steered.plan.flight.scored).toBeTrue()
})
test('a pickup stop removes residual translation but preserves a rolling join and a departure from rest', () => {
  const dt = 1 / 180
  // A distant peer keeps the measured wheel samples even on a clear route.
  const far = () => [{ x: -12, z: -1.2, vx: 0, vz: 0, yaw: 0 }]
  for (const moveArmWhileDriving of [false, true]) {
    const p = plan({ ...defaults, moveArmWhileDriving }, { mode: 'cycle', x: -4, z: 2 })
    const reach = p.phases.find((ph) => ph.name === 'Approach')!
    const stop = reach.approach?.stop ?? reach.start
    const start = p.phases.find((ph) => ph.name === 'Drive')!.start
    const wheels = (t: number) =>
      observedDrive(p, far, t, false, undefined, undefined, t + dt)!.sample(t)!.own
    expect(!!reach.approach).toBe(moveArmWhileDriving)
    expect(p.sample(start).speed > 0).toBe(moveArmWhileDriving)
    expect(p.sample(stop - dt / 4).speed).toBeGreaterThan(0)
    for (const t of [stop - dt / 4, start]) {
      const a = p.sample(t - dt / 2),
        b = p.sample(t + dt / 2)
      const { vx, vz } = wheels(t)
      expect(Math.hypot(vx, vz)).toBeGreaterThan(0)
      expect(vx).toBe((b.q[3] - a.q[3]) / dt)
      expect(vz).toBe((b.q[4] - a.q[4]) / dt)
    }
    for (const t of [stop, stop + dt / 4]) {
      const { vx, vz } = wheels(t)
      expect(Math.hypot(vx, vz)).toBeLessThan(1e-5)
    }
  }
})
test('docking feedback waits for a held translation even while the chassis turns', () => {
  const dt = 1 / 180
  const p = plan(defaults, {
    mode: 'score',
    x: GRID - BUMPER,
    z: laneZ(defaults.section, defaults.col),
    yaw: Math.PI / 2,
  })
  // Back away from the rail, then turn in place. The second tick ends
  // just after the stop, with a small measured drift still to brake.
  const turn = p.phases.find((ph) => ph.name === 'Square')!
  const from = turn.start - 1.75 * dt
  const { q, yaw } = p.sample(from)
  const own = {
    x: q[3] + 0.006,
    z: q[4] - 0.004,
    yaw,
    vx: 0.08,
    vz: -0.04,
    omega: 0,
    half: BUMPER,
    mass: weights(p.c, true).reduce((a, b) => a + b),
  }
  let data!: ContactData
  const run = observedDrive(
    p,
    () => [],
    from,
    true,
    (d) => (data = d),
    {
      camera: new Perception(1).memory(0),
      peers: [],
      own,
    },
    from + 3 * dt,
  )!
  expect(data.frames[0].own).toEqual(own)
  for (const i of [1, 2, 3]) {
    const t = data.times[i]
    const s = p.sample(t)
    expect(s.speed > 0).toBe(i === 1)
    const vx = i === 1 ? (p.sample(t + dt / 2).q[3] - p.sample(t - dt / 2).q[3]) / dt : 0
    // Compare the actual request before traction limits. The arrival
    // has zero feedforward but the same tracking gain as the approach.
    const prior = data.frames[i - 1].own
    const gain = i === 3 ? 14 : 4.8
    const dx = s.q[3] - prior.x - ((vx + prior.vx) * dt) / 2
    const dz = s.q[4] - prior.z - (prior.vz * dt) / 2
    expect(data.wheelRequests![2 * i]).toBeCloseTo(vx + gain * dx, 10)
    expect(data.wheelRequests![2 * i + 1]).toBeCloseTo(gain * dz, 10)
    const b = data.frames[i].own
    expect(Math.hypot(b.vx - prior.vx, b.vz - prior.vz)).toBeLessThanOrEqual(
      DRIVE_ACCEL * dt + 1e-8,
    )
    expect(Math.abs(b.omega - prior.omega)).toBeLessThanOrEqual(8 * dt + 1e-8)
    expect(run.plan.forces(from + (i - 0.5) * dt).usage).toBeLessThanOrEqual(1.000001)
  }
  expect(data.frames[2].own.vx).toBeGreaterThan(0)
  expect(data.frames[3].own.omega).toBeLessThan(0)
})
test('a direct run transfers momentum to 3655, tracks the grip and recovers at the grid', () => {
  const traffic = new Traffic(true),
    match = new Match()
  const p = match.auto(defaults, startingBase(defaults))!
  const replay = contactReplay(p, traffic.world())!
  const hit = replay.first!
  expect(traffic.replay.teams[hit.index].team).toBe(3655)
  expect(hit.impulse).toBeGreaterThan(50)
  expect(replay.maxOffset).toBeGreaterThan(0.15)
  expect(replay.aligned).toBe(true)
  let closest = 1,
    peerError = 0
  const after = replay.plan.sample(hit.time + 0.3)
  for (let t = hit.time; t <= replay.plan.total; t += 0.005) {
    const frame = replay.sample(t)!
    const other = frame.peers[hit.index]
    const target = traffic.world()(t)[hit.index]
    peerError = Math.max(peerError, Math.hypot(other.x - target.x, other.z - target.z))
    for (const b of frame.peers) closest = Math.min(closest, clearance(frame.own, b))
    const s = replay.plan.sample(t)
    if (s.held) {
      const tool = fk(s.q, p.c.piece)
      // The wheels give a little under a hit, and the deck lifts them both.
      expect(Math.abs(s.cargo[1] - tool.y + grip(p.c.piece))).toBeLessThan(0.35)
      const reach = Math.hypot(s.cargo[0] - s.q[3], s.cargo[2] - s.q[4])
      expect(Math.abs(reach - (tool.x - s.q[3]))).toBeLessThan(0.12)
    }
  }
  expect(closest).toBeGreaterThan(-0.002)
  expect(peerError).toBeGreaterThan(0.05)
  expect(replay.plan.sample(hit.time + 0.3)).toEqual(after)
  expect(replay.plan.sample(replay.plan.drop).phase.name).toBe('Release')
  // The cone ends up on the same post, hanging in its own way.
  const [a, b] = [replay.plan, p].map((v) => v.sample(v.settled).cargo)
  expect(Math.hypot(...a.map((v, i) => v - b[i]))).toBeLessThan(0.1)
})
test('a stationary driver can receive a physical push with steering disabled', () => {
  const driver = new Driver(),
    world = new LiveContact()
  driver.pose = { x: -5, z: 1, yaw: 0 }
  const at = (t: number) => [{ x: -6.2 + 3 * t, z: 1.15, yaw: 0, vx: 3, vz: 0 }]
  for (let i = 0; i < 18; i++) {
    driver.step(defaults, new Set(), 1 / 60, undefined, (elapsed, dt) =>
      world.advance(driver, defaults, at, i / 60 + elapsed, dt),
    )
  }
  expect(world.last!.impulse).toBeGreaterThan(25)
  expect(driver.pose.x).toBeGreaterThan(-4.9)
  expect(driver.twist.vx).toBeGreaterThan(0)
  expect(world.peers![0].vx).toBeLessThan(3)
  expect(driver.moved).toBe(true)
})
