import { expect, test } from 'bun:test'
import { launchTime } from '../src/2023/match'
import { CUBE_FEED, folded, grip, inside, windUp } from '../src/2023/motion'
import { terrainPose } from '../src/2023/terrain'
import { cleanDrive, cleanPairs, cleanSummary } from '../tools/armTiming'

for (const cube of [false, true]) {
  const piece = cube ? 'cube' : 'cone'
  test(`the ${piece} timing control keeps the same feed, docks, grip and landing`, () => {
    const stopped = cleanDrive(1414, 0, cube, false)
    const moving = cleanDrive(1414, 0, cube, true)
    const p = moving.next,
      baseline = stopped.next
    expect(stopped.handoff).toBe(stopped.prior.stowed)
    expect(baseline.req.brake).toBeUndefined()
    expect(moving.handoff).toBe(launchTime(moving.prior))
    expect(moving.handoff).toBeLessThan(moving.prior.settled)
    expect(p.req.brake!.phase.end).toBeCloseTo(moving.prior.stowed - moving.handoff, 9)
    expect(p.phases[0].name).toBe('Retract')
    expect(p.phases[0].end).toBe(p.req.brake!.phase.end)
    expect(p.sample(p.phases[0].end).speed).toBeGreaterThan(1)
    for (const { prior, handoff, next } of [stopped, moving]) {
      expect(next.sample(0).q).toEqual(prior.sample(handoff).q)
      expect(next.sample(0).yaw).toBe(prior.sample(handoff).yaw)
      expect(next.sample(next.intakeStart).held).toBeFalse()
      expect(next.sample(next.driveStart).held).toBeTrue()
      expect(next.sample(next.grab).speed).toBe(0)
      expect(next.sample(next.drop).speed).toBe(0)
      expect(next.flight.scored).toBeTrue()
      if (cube) {
        expect(next.feedStart).toBeCloseTo(windUp, 9)
        expect(next.feedStart + next.incoming!.duration).toBeLessThan(next.intakeStart)
      }
    }
    expect(p.sample(0).q.slice(3)).toEqual(baseline.sample(0).q.slice(3))
    expect(p.pick).toEqual(baseline.pick)
    expect(p.dock).toEqual(baseline.dock)
    for (const [i, v] of p.sample(p.feedStart).cargo.entries())
      expect(v).toBeCloseTo(baseline.sample(baseline.feedStart).cargo[i], 2)
    // The same pickup and release, give or take how the piece happens to bounce.
    const apart = (a: number, b: number) =>
      Math.hypot(...p.sample(a).cargo.map((v, i) => v - baseline.sample(b).cargo[i]))
    expect(apart(p.grab, baseline.grab)).toBeLessThan(0.02)
    expect(apart(p.settled, baseline.settled)).toBeLessThan(cube ? 0.3 : 0.08)

    const approach = p.phases.find((ph) => ph.name === 'Approach')!
    const stop = approach.approach!.stop
    const ready = p.sample(stop - (cube ? 0.3 : 0.1))
    expect(ready.speed).toBeGreaterThan(0.05)
    if (cube) {
      // The hand is nearly all the way out while the robot brakes, high above the
      // cube, and comes down over it.
      const entry = p.sample(p.intakeStart)
      expect(ready.f.mx - ready.q[3]).toBeWithin(
        entry.f.mx - entry.q[3] - 0.15,
        entry.f.mx - entry.q[3] + 1e-9,
      )
      expect(ready.f.y).toBeGreaterThan(entry.f.y)
      expect(entry.f.y).toBeGreaterThan(grip('cube') + CUBE_FEED)
    } else for (let i = 0; i < 3; i++) expect(ready.q[i]).toBeCloseTo(p.sample(stop).q[i], 0)
    expect(inside(ready.q, piece, false)).toBeFalse()
    const parked = baseline.phases.find((ph) => ph.name === 'Approach')!
    expect(parked.at(parked.start).slice(0, 3)).toEqual(folded().slice(0, 3))
    expect(parked.at(parked.start).slice(3)).toEqual(parked.at(parked.end).slice(3))
    for (let i = 0; i / 180 < p.free; i++) {
      const t = i / 180,
        s = p.sample(t)
      if (terrainPose(s.q[3], s.q[4], s.yaw).surface === 'charge station')
        expect(s.q.slice(0, 3)).toEqual(folded().slice(0, 3))
      expect(p.forces(t).usage).toBeLessThanOrEqual(1)
    }
  })
}

test('driving during real roller travel saves time on both legs of every matched clean cycle', () => {
  const pairs = cleanPairs()
  expect(new Set(pairs.map(({ piece, row, seed }) => [piece, row, seed].join('/'))).size).toBe(48)
  for (const { stopped, concurrent, piece } of pairs) {
    for (const run of [stopped, concurrent])
      expect(run.seconds).toBeCloseTo(run.pickup + run.score, 9)
    for (const stage of Object.values(stopped.arm)) {
      expect(stage.moving).toBe(0)
      expect(stage.rollingTravel).toBe(0)
    }
    // Both modes must perform the same work, including the previous stow.
    // Integrating at 180 Hz can shift a few millimetres across phase edges.
    const travel = (run: typeof stopped) =>
      Object.values(run.arm).reduce((sum, stage) => sum + stage.travel, 0)
    expect(stopped.arm.Retract.travel).toBeGreaterThan(1)
    expect(Math.abs(travel(stopped) - travel(concurrent))).toBeLessThan(0.01)
    expect(concurrent.arm.Approach.rollingTravel).toBeGreaterThan(piece === 'cube' ? 1 : 0.3)
    expect(concurrent.arm.Deploy.rollingTravel).toBeGreaterThan(0.65)
    expect(concurrent.arm.Retract.moving).toBeGreaterThan(0.3)
    // At the chute the hand is out for a third of a second in all.
    expect(concurrent.arm.Tuck.moving).toBeGreaterThan(0.1)
    expect(stopped.pickup - concurrent.pickup).toBeGreaterThan(0.6)
    expect(stopped.score - concurrent.score).toBeGreaterThan(0.75)
  }
  const summary = cleanSummary(pairs)
  expect(summary.count).toBe(48)
  expect(summary.faster).toBe(48)
  expect(summary.saved).toBeCloseTo(summary.stopped.seconds - summary.concurrent.seconds, 9)
  expect(summary.percentSaved).toBeGreaterThan(15)
  expect(summary.concurrent.moving).toBeGreaterThan(2.5)
  expect(summary.stopped.moving).toBe(0)
  const cubes = pairs.filter(({ piece }) => piece === 'cube')
  expect(cubes.length).toBe(24)
  expect(cubes.filter((p) => p.concurrent.arm.Lift.moving > 0.02).length).toBeGreaterThan(12)
}, 30000)
