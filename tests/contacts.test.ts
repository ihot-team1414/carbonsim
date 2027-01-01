import { expect, test } from 'bun:test'
import { clearance } from '../src/2023/avoidance'
import { reference } from '../src/2023/chassis'
import { LiveContact, lineup, observedDrive, contactReplay } from '../src/2023/contacts'
import { Driver } from '../src/2023/drive'
import { Match } from '../src/2023/match'
import { defaults, plan, startingBase } from '../src/2023/motion'
import { Solo } from '../src/2023/solo'
import { Traffic } from '../src/2023/traffic'

const { hypot } = Math

test('motors and tyres keep a clear route without any correction to it', () => {
  const traffic = new Traffic(true),
    match = new Match()
  traffic.now = 7.75
  const p = traffic.start(match.auto(defaults, startingBase(defaults))!, 0, match)
  const empty = observedDrive(p, () => [])
  expect(empty.last).toBeUndefined()
  expect(empty.changes ?? []).toEqual([])
  // A real drive is a few centimetres behind while it speeds up or turns.
  expect(empty.maxOffset).toBeGreaterThan(0.001)
  expect(empty.maxOffset).toBeLessThan(0.12)
  expect(empty.plan.drop).toBeCloseTo(p.drop, 0)
  expect(empty.plan.flight.scored).toBeTrue()
  // Others are in the way now and then. It still gets there.
  const steered = observedDrive(p, traffic.world())
  expect(steered.plan.flight.scored).toBeTrue()
}, 30000)

test('the chassis stands still in place for the grip and the release, and is under way in between', () => {
  for (const moveArmWhileDriving of [false, true]) {
    const p = plan({ ...defaults, moveArmWhileDriving }, { mode: 'cycle', x: -4, z: 2 })
    const reach = p.phases.find((ph) => ph.name === 'Approach')!
    expect(!!reach.approach).toBe(moveArmWhileDriving)
    const run = observedDrive(p, () => [], 0, false)
    for (const [t, goal] of [
      [run.plan.grab, p.pick],
      [run.plan.drop, p.dock],
    ] as const) {
      const { own } = run.sample(t)!
      expect(hypot(own.vx, own.vz)).toBeLessThan(0.12)
      expect(hypot(own.x - goal[3], own.z - goal[4])).toBeLessThan(0.022)
      expect(Math.abs(Math.sin(own.yaw - p.robot(p.phases.at(-1)!.end).yaw))).toBeLessThan(1)
    }
    const { own } = run.sample((run.plan.driveStart + run.plan.deploy) / 2)!
    expect(hypot(own.vx, own.vz)).toBeGreaterThan(1.5)
    expect(run.plan.flight.scored).toBeTrue()
  }
}, 60000)

test('a robot that starts beside its line closes in on it and still scores', () => {
  const p = plan(defaults, { mode: 'score', x: -3.4, z: -1.9, yaw: 0.05 })
  const { q, yaw } = p.robot(0)
  const own = { x: q[3] - 0.05, z: q[4] + 0.06, yaw: yaw + 0.04, vx: 0, vz: 0, omega: 0 }
  const run = observedDrive(p, () => [], 0, true, undefined, {
    camera: { seed: 1, elapsed: 0, frames: [] },
    peers: [],
    own: { ...own, half: 0.45, mass: 52 },
  })
  const first = run.sample(0)!.own
  // It starts where it was put. Nothing moves it over to the line at once.
  expect(hypot(first.x - own.x, first.z - own.z)).toBeLessThan(0.003)
  const soon = run.sample(1 / 60)!.own
  expect(hypot(soon.x - first.x, soon.z - first.z)).toBeLessThan(0.01)
  const end = run.sample(run.plan.drop)!.own
  expect(hypot(end.x - p.dock[3], end.z - p.dock[4])).toBeLessThan(0.022)
  expect(run.plan.flight.scored).toBeTrue()
}, 30000)

test('a direct run into another robot shoves it off its line, and the cone stays in the hand', () => {
  const traffic = new Traffic(true),
    match = new Match()
  const p = match.auto(defaults, startingBase(defaults))!
  const replay = contactReplay(p, traffic.world())
  const hit = replay.first!
  expect(hit.impulse).toBeGreaterThan(20)
  expect(replay.maxOffset).toBeGreaterThan(0.1)
  expect(replay.aligned).toBe(true)
  let closest = 1,
    peerError = 0
  for (let t = hit.time; t <= replay.plan.total; t += 0.005) {
    const frame = replay.sample(t)!
    const other = frame.peers[hit.index]
    const target = traffic.world()(t)[hit.index]
    peerError = Math.max(peerError, hypot(other.x - target.x, other.z - target.z))
    for (const b of frame.peers) closest = Math.min(closest, clearance(frame.own, b))
  }
  // The others are up to 5 cm bigger than `clearance` takes them for, or smaller, and
  // bumpers give. Nobody passes through anybody.
  expect(closest).toBeGreaterThan(-0.1)
  expect(peerError).toBeGreaterThan(0.05)
  const after = replay.plan.sample(hit.time + 0.3)
  expect(replay.plan.sample(hit.time + 0.3)).toEqual(after)
  expect(replay.plan.sample(replay.plan.drop).phase.name).toBe('Release')
  expect(replay.plan.flight.scored).toBeTrue()
}, 60000)

test('a stationary driver is pushed away by a robot that keeps driving', () => {
  const at = (t: number) => [{ x: -6.2 + 3 * t, z: 1.15, yaw: 0, vx: 3, vz: 0 }]
  const driver = new Driver(),
    eyes = new LiveContact()
  driver.pose = { x: -5, z: 1, yaw: 0 }
  const solo = new Solo(defaults, driver.pose, undefined, lineup(at, 0))
  for (let i = 1; i <= 30; i++)
    solo.advance(
      1 / 60,
      () => driver.ask(defaults, new Set()),
      (ago) => reference(at, i / 60 - ago),
      () => {
        driver.read(solo.body)
        eyes.see(solo.field, i / 60)
      },
    )
  expect(eyes.last!.impulse).toBeGreaterThan(25)
  expect(eyes.last!.closing).toBeGreaterThan(1.5)
  expect(driver.pose.x).toBeGreaterThan(-4.95)
  expect(driver.twist.vx).toBeGreaterThan(0)
  expect(eyes.peers![0].vx).toBeLessThan(2.9)
  expect(driver.moved).toBe(true)
  solo.free()
})
