import { expect, test } from 'bun:test'
import { clearance } from '../src/avoidance'
import { LiveContact, observedDrive, contactReplay } from '../src/contacts'
import { Driver } from '../src/drive'
import { Match } from '../src/match'
import { defaults, fk, grip, startingBase } from '../src/motion'
import { Traffic } from '../src/traffic'

test('a clear route needs no correction or replay time change', () => {
  const traffic = new Traffic(true),
    match = new Match()
  const p = traffic.start(match.auto(defaults, startingBase(defaults))!, 0, match)
  const empty = observedDrive(p, () => [])
  expect(empty).toBeUndefined()
  const steered = observedDrive(p, traffic.world())!
  expect(steered.last).toBeUndefined()
  expect(steered.plan.flight.scored).toBeTrue()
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
      expect(s.cargo[1]).toBeCloseTo(tool.y - grip(p.c.piece), 8)
      expect(s.cargo[0]).toBeCloseTo(s.q[3] + Math.cos(s.yaw) * (tool.x - s.q[3]), 8)
    }
  }
  expect(closest).toBeGreaterThan(-0.002)
  expect(peerError).toBeGreaterThan(0.05)
  expect(replay.plan.sample(hit.time + 0.3)).toEqual(after)
  expect(replay.plan.sample(replay.plan.drop).phase.name).toBe('Release')
  expect(replay.plan.sample(replay.plan.settled).cargo).toEqual(p.sample(p.settled).cargo)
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
