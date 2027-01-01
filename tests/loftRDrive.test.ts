import { expect, test } from 'bun:test'
import { loadPhysics } from '../shared/physics/rigid'
import { checkRobot, readRobotSpec } from '../shared/robot'
import { Trial } from '../shared/trial'
import { loft } from '../src/2026/loft'
import { loftRDrive as drive } from '../src/2026/loftRDrive'
import { robot } from '../src/2026/robot'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { describe, restore } from '../src/bench/setup'
import { fire } from '../tools/kickoff/loft'
await loadPhysics()

test('the opt-in drive banks have physical axles and separate motor budgets', () => {
  expect([robot.id, loft.id, drive.id]).toEqual(['peregrine', 'loft', 'loft-r-drive'])
  expect(
    [robot, loft, drive].map((r) => r.rollers.filter((t) => t.link === 'hood').length),
  ).toEqual([2, 6, 4])
  expect([robot.rollerDrives, loft.rollerDrives]).toEqual([undefined, undefined])
  expect(checkRobot(drive)).toEqual([])
  expect(readRobotSpec(JSON.parse(JSON.stringify(drive))).problems).toEqual([])
  expect(drive.rollerDrives?.length).toBe(9)
  for (const r of drive.rollers.filter((r) => r.link === 'hood')) {
    const axle = drive.colliders.find(
      (c) =>
        c.link === 'hood' && c.shape.type === 'cylinder' && r.at.every((x, i) => x === c.at[i]),
    )
    if (axle?.shape.type !== 'cylinder') throw Error('Missing ' + r.id)
    expect(axle.shape.radius).toBe(r.id.startsWith('feed') ? 0.01 : 0.011)
    const driveGroup = drive.rollerDrives!.find((d) => d.shafts[0].roller === r.id)!
    const gear = driveGroup.shafts[0]
    const mass =
      (driveGroup.inertia + gear.inertia * gear.ratio ** 2) / (gear.ratio * r.radius) ** 2
    expect(mass).toBeCloseTo(r.id.startsWith('feed') ? 0.480226 : 0.500848, 5)
  }
  expect(() => fire({ seed: 0, stock: true, loftRDrive: true })).toThrow()
})

test('a swept volley repeats from loose Fuel, seeds and input changes alone', () => {
  const r = fire(
    { seed: 93801, loftRDrive: true, range: 2.66, azimuth: 0.18, rate: 120, seconds: 8.5 },
    true,
  )
  expect(r.options.control).toBe(60)
  expect(r.options.sweptTreads).toBe(true)
  expect(r.maxDuty).toBeLessThanOrEqual(1)
  expect(r.pinched).toBeGreaterThan(0)
  expect(r.scored).toBeGreaterThan(0)
  expect(r.fits).toBeGreaterThan(0)
  const setup = restore(JSON.parse(JSON.stringify(describe(r.setup!))))
  if (typeof setup === 'string') throw Error(setup)
  expect(setup.sample?.sweptTreads).toBe(true)
  expect(setup.start.pieces.every((p) => !p.velocity && !p.spin)).toBe(true)
  expect(setup.run!.log.every((e) => e.step % 2 === 0)).toBe(true)
  expect(setup.run!.changes).toEqual([])
  const trial = new Trial(
    experiment(setup.place, setup.robot.spec, seasonPieces, setup.sample),
    setup.start,
    setup.run,
  )
  try {
    let checked = 0
    while (trial.repeat())
      for (const s of r.shots)
        if (Math.round(s.release.t * 120) === trial.step) {
          const b = trial.pieces.find((p) => p.id === s.id)!
          expect([b.position, b.velocity, b.spin]).toEqual([s.release.p, s.release.v, s.release.w])
          checked++
        }
    expect(checked).toBe(r.shots.length)
    expect(trial.events.filter((e) => e.type === 'scored').map((e) => e.piece)).toEqual(r.outlets)
  } finally {
    trial.free()
  }
}, 100000)
