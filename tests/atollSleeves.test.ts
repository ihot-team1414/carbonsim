import { expect, test } from 'bun:test'
import { estimatedTolerances, loadPhysics, varyRobot } from '../shared/physics/rigid'
import { readRobotSpec } from '../shared/robot'
import { checkRevision, rate, scoresAt, Trial } from '../shared/trial'
import { reefBranch, threaded } from '../src/2025/reef'
import { flexibleAtoll } from '../src/2025/robots/atollFlex'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { trials, trialSetup } from '../src/bench/trials'
import { atollSleeves } from '../src/2025/robots/atollSleeves'
import { comparison, robots } from '../src/bench/robots'
import { describe, restore } from '../src/bench/setup'

await loadPhysics()
const serial = JSON.parse(JSON.stringify({ spec: atollSleeves }))
const { spec: loaded, problems } = readRobotSpec(serial)

test('the four jaw shafts stay geared during pickup, braking and ejection', () => {
  for (const robot of [flexibleAtoll, atollSleeves]) {
    for (const name of ['atoll-algae-low', 'atoll-net-target']) {
      const { place, start, run } = trialSetup(name)!
      const trial = new Trial(
        experiment(place, robot, seasonPieces, { mode: 'nominal', seed: 0 }),
        start,
        run,
      )
      try {
        let mismatch = 0,
          peak = 0
        while (trial.repeat()) {
          const treads = trial.robot.treads
          const angular = robot.rollers
            .slice(2)
            .map((r, i) => (treads[i + 2] / r.radius) * (r.id.startsWith('front') ? 18 / 32 : 1))
          mismatch = Math.max(mismatch, Math.max(...angular) - Math.min(...angular))
          peak = Math.max(peak, Math.abs(angular[0]))
        }
        expect(peak).toBeGreaterThan(30)
        expect(mismatch).toBeLessThan(1e-8)
      } finally {
        trial.free()
      }
    }
  }
})

test('the Bench switches between stock and sleeves without changing specimen or commands', () => {
  const setup = trialSetup('atoll-net-target', { mode: 'limits', seed: 6 })!
  const prototype = comparison(setup.robot)!.robot
  expect(prototype.spec).toBe(atollSleeves)
  expect(prototype.look).toBe('mesh')
  expect(prototype.sleevesOver).toBe(setup.robot.spec)
  expect(comparison({ ...setup.robot, spec: structuredClone(setup.robot.spec) })).toBeUndefined()
  const restored = restore(JSON.parse(JSON.stringify(describe({ ...setup, robot: prototype }))))
  if (typeof restored === 'string') throw Error(restored)
  expect(restored.sample).toEqual(setup.sample)
  expect(restored.run).toEqual(setup.run)
  expect(restored.robot).toBe(robots.get(atollSleeves.id)!)
  expect(comparison(restored.robot)!.robot).toBe(setup.robot)
})

test('rear sleeves keep stock shaft rpm and torque, CAD mounts and recordings', () => {
  expect(problems).toEqual([])
  expect(loaded!.mesh).toBeUndefined()
  expect(flexibleAtoll.mesh).toBe('robots/atoll.bin')
  expect(loaded!.flex).toEqual(flexibleAtoll.flex)
  expect(loaded!.flex).toHaveLength(4)
  expect(loaded!.poses).toEqual(flexibleAtoll.poses)
  expect(loaded!.pockets).toEqual(flexibleAtoll.pockets)
  expect(loaded!.joints).toEqual(flexibleAtoll.joints)
  expect(loaded!.rollers.map((r) => r.id)).toEqual(flexibleAtoll.rollers.map((r) => r.id))
  const revised = []
  for (const [i, shaft] of atollSleeves.rollers.entries()) {
    const stock = flexibleAtoll.rollers[i]
    expect(shaft).not.toBe(stock)
    if (shaft.id !== 'rearBack' && shaft.id !== 'rearForward') {
      expect(shaft).toEqual(stock)
      continue
    }
    revised.push(shaft.id)
    expect(stock.radius).toBeCloseTo(2 * 0.0254, 12)
    expect(shaft.radius).toBeCloseTo(2.09375 * 0.0254, 12)
    expect(shaft.width).toBeCloseTo(1.75 * 0.0254, 12)
    expect(shaft.speed / shaft.radius).toBeCloseTo(stock.speed / stock.radius, 10)
    const { radius, width, speed } = shaft
    expect(shaft).toEqual({ ...stock, radius, width, speed })
    const rear = (r: typeof flexibleAtoll) => {
      const drive = r.rollerDrives!.find((d) => d.shafts.some((g) => g.roller === shaft.id))!
      const gear = drive.shafts.find((g) => g.roller === shaft.id)!
      return { torque: drive.limit / Math.abs(gear.ratio), inertia: gear.inertia }
    }
    const original = rear(flexibleAtoll),
      withSleeve = rear(loaded!)
    expect(withSleeve.torque).toBeCloseTo(3.71127, 4)
    expect(withSleeve.torque).toEqual(original.torque)
    const mass = Math.PI * width! * (radius ** 2 - stock.radius ** 2) * 1100
    expect(withSleeve.inertia - original.inertia).toBeCloseTo(
      (mass * (radius ** 2 + stock.radius ** 2)) / 2,
      12,
    )
  }
  expect(revised).toHaveLength(2)
  // Matched wear, build error and motor spread should preserve both invariants.
  const sample = estimatedTolerances(6)
  const stock = varyRobot(flexibleAtoll, 0, sample)
  const next = varyRobot(loaded!, 0, sample)
  for (const [i, shaft] of next.rollers.entries()) {
    const before = stock.rollers[i]
    expect(shaft.at).toEqual(before.at)
    expect(shaft.stiffness).toBe(before.stiffness)
    expect(shaft.friction).toBe(before.friction)
    expect(shaft.speed / shaft.radius).toBeCloseTo(before.speed / before.radius, 10)
    expect(shaft.pull).toBeUndefined()
  }
  expect(next.rollerDrives?.map((d) => d.limit)).toEqual(stock.rollerDrives?.map((d) => d.limit))
  for (const example of trials) {
    if (!example.id.startsWith('atoll')) continue
    const { robot, start, run } = example.create()
    if (robot.id === flexibleAtoll.id) checkRevision(robot.spec, loaded!, start, run!)
  }
})

for (const [name, target, seed] of [
  ['atoll-net-target', 'Net', 6],
  ['atoll-processor-target', 'Processor', 6],
  ['atoll-processor-target', 'Processor', 31],
  ['atoll-l4', 'L4 right', 19],
] as const) {
  test(
    'sleeved Atoll holds and releases on ' + target + ' at full range, seed ' + seed,
    () => {
      const { place, start, run } = trialSetup(name)!
      const command = run!.log.find((x) => x.command.wheels === 'out')!.step
      const trial = new Trial(
        experiment(place, loaded!, seasonPieces, { mode: 'limits', seed }),
        start,
        run,
      )
      try {
        let clashes = 0
        let peak = 0
        const branch = name === 'atoll-l4' ? reefBranch('L4') : undefined
        const piece = trial.pieces[0]
        let seated = 0
        while (trial.repeat()) {
          // The bumper rests against the Reef.
          clashes += trial.robot.clashes.filter((c) => c.link !== 'base').length
          for (const c of trial.robot.gripping)
            peak = Math.max(
              peak,
              c.rollers.reduce((sum, force) => sum + force, 0),
            )
          if (trial.step === command) {
            expect(piece.holder).toBe(trial.robot.id)
            // The folded intake can also register as a grip on this robot.
            if (branch) expect(piece.position[1]).toBeGreaterThan(branch.tip[1])
          }
          if (branch && trial.step > command)
            seated = piece.asleep && threaded(piece, branch) ? seated + 1 : 0
        }
        expect(clashes).toBe(0)
        expect(trial.robot.held).toHaveLength(0)
        expect(trial.events.filter((e) => e.type === 'released').map((e) => e.step)).toEqual([
          command + 1,
        ])
        expect(scoresAt(trial.events).map((e) => e.region)).toContain(target)
        // Regression ceilings for these examples only, not hardware ratings.
        if (branch) {
          expect(trial.events.some((e) => e.type === 'released' && e.speed > 2)).toBe(true)
          expect(threaded(piece, branch)).toBe(true)
          expect(seated).toBeGreaterThan(rate)
          expect(trial.chassis.z - loaded!.half).toBeGreaterThan(0.45)
          expect(peak).toBeLessThan(330)
        } else {
          expect(trial.events.some((e) => e.type === 'slipped' || e.type === 'struck')).toBe(false)
          expect(peak).toBeLessThan(100)
        }
      } finally {
        trial.free()
      }
    },
    120000,
  )
}
