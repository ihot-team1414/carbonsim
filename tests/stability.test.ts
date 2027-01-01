import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  robotStability,
  stability,
  type StabilityBody,
  type StabilityModel,
  type StabilityReport,
} from '../shared/physics/stability'
import { makePrototype } from '../shared/robot/prototype'
import { atoll } from '../src/2025/robots/atoll'

const g = 9.80665,
  a = 0.4,
  b = 0.3,
  h = 0.5,
  mass = 60,
  weight = mass * g
const body: StabilityBody = {
  mass,
  center: [0, h, 0],
  drivetrain: { hardware: { wheelbase: a, trackwidth: b } },
}

// Sum reactions independently in chassis coordinates. Positive yaw is +X to +Z.
function balance(p: StabilityReport) {
  const sum = (f: (w: StabilityReport['wheels'][number]) => number) =>
    p.wheels.reduce((s, w) => s + f(w), 0)
  expect(p.wheels.every((w) => w.normal >= 0)).toBeTrue()
  expect(sum((w) => w.normal)).toBeCloseTo(p.normal, 9)
  expect(sum((w) => w.normal * w.x)).toBeCloseTo(p.normal * p.pressure!.x, 9)
  expect(sum((w) => w.normal * w.z)).toBeCloseTo(p.normal * p.pressure!.z, 9)
  expect(sum((w) => w.fx)).toBeCloseTo(p.fx, 9)
  expect(sum((w) => w.fz)).toBeCloseTo(p.fz, 9)
  expect(sum((w) => w.x * w.fz - w.z * w.fx)).toBeCloseTo(p.yawMoment, 9)
}

test('corner weights and longitudinal transfer use half spacings, with correct braking sign', () => {
  const rest = stability(body)
  expect(rest.normal).toBeCloseTo(weight, 10)
  expect(rest.wheels.map((w) => [w.x, w.z])).toEqual([
    [-a, -b],
    [-a, b],
    [a, -b],
    [a, b],
  ])
  for (const wheel of rest.wheels) expect(wheel.normal).toBeCloseTo(weight / 4, 10)
  expect(rest.margin).toBeCloseTo(b, 12)
  expect(rest.feasible).toBeTrue()
  for (const sign of [-1, 1]) {
    const p = stability(body, { acceleration: [sign * 0.4 * g, 0, 0] })
    balance(p)
    expect(p.pressure!.x).toBeCloseTo(-sign * 0.2, 12)
    expect(p.edge).toBe(sign > 0 ? 'rear' : 'front')
    const nearest = p.edges.find((e) => e.edge === p.edge)!
    expect(nearest.margin).toBeCloseTo(0.2, 12)
    expect(nearest.moment).toBeCloseTo(weight * 0.2, 10)
    expect(nearest.accelerationMargin).toBeCloseTo(0.4 * g, 12)
    for (const wheel of p.wheels)
      expect(wheel.normal).toBeCloseTo((weight * (sign * wheel.x > 0 ? 1 : 3)) / 8, 10)
  }
})

test('the incipient edge and a demand beyond it never require negative wheel loads', () => {
  for (const fraction of [1, 1.25]) {
    const p = stability(body, { acceleration: [(-fraction * a * g) / h, 0, 0], grip: 1.3 })
    expect(p).toMatchObject({ tipping: true, edge: 'front', slipping: false, feasible: false })
    expect(p.pressure!.x).toBeCloseTo(fraction * a, 12)
    expect(p.margin).toBeCloseTo((1 - fraction) * a, 12)
    for (const wheel of p.wheels) {
      expect(wheel.unloaded).toBe(wheel.x < 0)
      expect(wheel.normal).toBeCloseTo(wheel.x < 0 ? 0 : weight / 2, 10)
    }
  }
  const corner = stability(
    { ...body, center: [a, h, b] },
    { alpha: 2, acceleration: [2 * b, 0, -2 * a] },
  )
  expect(corner.wheels.filter((w) => !w.unloaded)).toHaveLength(1)
  expect(corner.yawResidual).toBeCloseTo(corner.yawInertia * 2, 10)
  expect(corner.requiredGrip).toBeNull()
  expect(corner.wheels.every((w) => Number.isFinite(w.fx + w.fz))).toBeTrue()
  const x = a - 1e-11,
    z = b - 1e-11
  const near = stability(
    { ...body, center: [x, h, z] },
    { alpha: 2, acceleration: [2 * z, 0, -2 * x] },
  )
  balance(near)
  expect(near.slipping).toBeTrue()
  expect(near.tipping).toBeFalse()
})

test('one diagonal wheel can lift before tipping, with three contacts in equilibrium', () => {
  const p = stability({ ...body, center: [0.8 * a, h, 0.6 * b] })
  balance(p)
  expect(p.tipping).toBeFalse()
  expect(p.wheels.map((w) => w.unloaded)).toEqual([true, false, false, false])
  const expected = [0, 0.1, 0.2, 0.7]
  p.wheels.forEach((w, i) => expect(w.normal / weight).toBeCloseTo(expected[i], 12))
  for (const u of [-1, -0.95, -0.5, 0, 0.5, 0.95, 1])
    for (const v of [-1, -0.85, -0.5, 0, 0.5, 0.85, 1])
      balance(stability(body, { acceleration: [(-g * a * u) / h, 0, (-g * b * v) / h] }))
})

test('the YZX chassis pose projects gravity and world acceleration onto the wheel plane', () => {
  const pitch = 0.21,
    roll = 0.16
  const p = stability(body, { yaw: 1.5, pitch, roll })
  balance(p)
  expect(p.normal).toBeCloseTo(weight * Math.cos(pitch) * Math.cos(roll), 10)
  expect(p.fx).toBeCloseTo(weight * Math.sin(pitch), 10)
  expect(p.fz).toBeCloseTo(-weight * Math.cos(pitch) * Math.sin(roll), 10)
  expect(p.pressure!.x).toBeCloseTo((-h * Math.tan(pitch)) / Math.cos(roll), 12)
  expect(p.pressure!.z).toBeCloseTo(h * Math.tan(roll), 12)
  const cross = stability(body, { yaw: Math.PI / 2, acceleration: [3, 0, 0] })
  expect(cross.edge).toBe('right')
  expect(cross.fz).toBeCloseTo(-mass * 3, 10)
  expect(cross.pressure!.x).toBeCloseTo(0, 12)
  const grade = stability(body, { pitch, grip: 0.1 })
  expect(grade.requiredGrip).toBeCloseTo(Math.tan(pitch), 12)
  expect(grade.frictionLimit).toBeCloseTo(0.1 * weight * Math.cos(pitch), 10)
  expect(grade.frictionMargin).toBeLessThan(0)
  expect(grade).toMatchObject({ slipping: true, tipping: false })
})

test('steady curves, offset rotation and spin-up demand both force and yaw moment', () => {
  const curve = stability(body, { localVelocity: [3, 0], omega: 1.2 })
  expect(curve.edge).toBe('left')
  expect(curve.pressure!.z).toBeCloseTo((-h * 3 * 1.2) / g, 12)
  expect(curve.requiredGrip).toBeCloseTo((3 * 1.2) / g, 12)
  const spin = stability({ ...body, yawInertia: 6 }, { alpha: 12, grip: 0.2 })
  balance(spin)
  expect(spin.yawMoment).toBeCloseTo(72, 10)
  expect(spin.requiredGrip).toBeCloseTo(72 / (weight * Math.hypot(a, b)), 12)
  expect(spin.frictionMargin).toBeGreaterThan(0)
  expect(spin.slipping).toBeTrue()
  expect(spin.wheels.every((w) => w.frictionMargin < 0)).toBeTrue()
  const offset = stability(
    { ...body, center: [0.1, h, 0.05] },
    {
      acceleration: [0.4, 1, 0.2],
      omega: 2,
      alpha: 1.1,
    },
  )
  balance(offset)
  expect(offset.fx).toBeCloseTo(mass * (0.4 - 4 * 0.1 - 1.1 * 0.05), 10)
  expect(offset.fz).toBeCloseTo(mass * (0.2 - 4 * 0.05 + 1.1 * 0.1), 10)
  expect(offset.normal).toBeCloseTo(mass * (g + 1), 10)
})

test('zero, negative and near-zero normal force produce no imaginary support point', () => {
  for (const motion of [
    { acceleration: [2, -g, 0] },
    { pitch: Math.PI / 2 },
    { roll: Math.PI },
  ] as const) {
    const p = stability(body, motion)
    expect(p).toMatchObject({
      airborne: true,
      feasible: false,
      normal: 0,
      pressure: null,
      margin: null,
      edge: null,
      edges: [],
      requiredGrip: null,
      frictionLimit: 0,
    })
    for (const w of p.wheels) expect(w).toMatchObject({ normal: 0, unloaded: true, fx: 0, fz: 0 })
  }
  const flat = stability({ ...body, center: [0, 0, 0] }, { grip: 0 })
  expect(flat.feasible).toBeTrue()
  expect(flat.edges.every((e) => e.accelerationMargin === null)).toBeTrue()
  const tiny = stability(
    { ...body, center: [0, 1e-317, 0] },
    {
      yaw: 1e30,
      acceleration: [3, 0, 0],
    },
  )
  expect(tiny.edges.every((e) => e.accelerationMargin === null)).toBeTrue()
  expect(Math.hypot(tiny.fx, tiny.fz)).toBeCloseTo(3 * mass, 10)
})

test('Atoll uses the real stage follower and arm pocket in a loaded L4 pose', () => {
  const inch = 0.0254,
    piece = 1.45 * 0.45359237
  const pocket = atoll.pockets.find((p) => p.link === 'arm' && p.piece === 'coral')!
  const model: StabilityModel = {
    base: [0, 0.2, 0],
    moving: [{ link: 'stage1', at: [0, 0.6, 0], mass: 4 }],
    payloads: [{ ...pocket, mass: piece }],
  }
  const p = robotStability(atoll, 'L4', model)
  balance(p)
  expect(p.mass).toBeCloseTo(atoll.mass + piece, 12)
  expect(p.grip).toBe(1.1)
  expect(p.wheels[3].x).toBeCloseTo(12.375 * inch, 12)
  expect(p.wheels[3].z).toBeCloseTo(11.375 * inch, 12)
  const rise = atoll.poses.L4[0] / 2
  const coralY = (77.6 + 13 * Math.sin(Math.PI / 180)) * inch
  const coralZ = -(4.03 + 13 * Math.cos(Math.PI / 180)) * inch
  expect(p.center[0]).toBeCloseTo((piece * 7.713 * inch) / p.mass, 10)
  expect(p.center[1]).toBeCloseTo(
    ((atoll.mass - 4) * 0.2 + 4 * (0.6 + rise) + piece * coralY) / p.mass,
    10,
  )
  expect(p.center[2]).toBeCloseTo((piece * coralZ) / p.mass, 10)
  expect(robotStability(atoll, atoll.poses.L4, model)).toEqual(p)
  expect(p.center[1]).toBeGreaterThan(robotStability(atoll, 'stow', model).center[1])
})

test('an offset elevated attachment contributes its own spin moment without double-counting its mass', () => {
  const spec = makePrototype()
  const model: StabilityModel = {
    base: [0, 0.18, 0],
    moving: [{ link: 'lift', mass: 5, at: [0.2, 0.3, 0] }],
  }
  const p = robotStability(spec, 'high', model, { omega: 3, alpha: 2 })
  balance(p)
  expect(p.mass).toBe(spec.mass)
  const height = spec.poses.high[0] + 0.3
  expect(p.pressure!.x).toBeCloseTo((5 * 0.2 * (g + height * 9)) / p.normal, 12)
  expect(p.pressure!.z).toBeCloseTo((-height * 5 * 0.2 * 2) / p.normal, 12)
})

test('invalid mass, dimensions, motion, named links and joint positions fail before reporting loads', () => {
  expect(() => stability({ ...body, mass: -1 })).toThrow('mass')
  expect(() => stability({ ...body, center: [0, -1, 0] })).toThrow('COM')
  expect(() => stability({ ...body, center: [0, NaN, 0] })).toThrow('center')
  expect(() => stability({ ...body, drivetrain: { hardware: { wheelbase: 0 } } })).toThrow(
    'wheelbase',
  )
  expect(() => stability(body, { acceleration: [0, Infinity, 0] })).toThrow('acceleration')
  expect(() => stability(body, { grip: -0.1 })).toThrow('grip')
  expect(() => stability(body, { omega: NaN })).toThrow('omega')
  const spec = makePrototype()
  const model: StabilityModel = { base: [0, 0.2, 0] }
  expect(() => robotStability(spec, 'toString', model)).toThrow('no pose')
  expect(() => robotStability(spec, [], model)).toThrow('joint')
  expect(() => robotStability(spec, [-1, 0], model)).toThrow('travel')
  const part = { link: 'lift', mass: spec.mass + 1, at: model.base }
  expect(() => robotStability(spec, 'stow', { ...model, moving: [part] })).toThrow('base mass')
  expect(() =>
    robotStability(spec, 'stow', { ...model, payloads: [{ ...part, link: 'unknown' }] }),
  ).toThrow('Unknown mass link')
})

test('the CLI reads exported JSON and model data, flags braking risk and rejects bad inputs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stability-'))
  try {
    const file = join(dir, 'robot.json'),
      model = join(dir, 'model.json')
    const spec = makePrototype()
    writeFileSync(file, JSON.stringify({ spec, poses: { high: 'ignore precomputed transforms' } }))
    writeFileSync(
      model,
      JSON.stringify({
        base: [0, 0.18, 0],
        moving: [{ link: 'lift', mass: 10, at: [0.2, 0.32, 0] }],
      }),
    )
    const cli = (...args: string[]) =>
      Bun.spawnSync([
        process.execPath,
        'tools/kickoff/stability.ts',
        file,
        '--model',
        model,
        ...args,
      ])
    const run = cli(
      '--json',
      '--strict',
      '--pose',
      'stow',
      '--pose',
      'high',
      '--payload',
      '0.23',
      '--ax=-8',
    )
    expect(run.exitCode, run.stderr.toString()).toBe(1)
    const result = JSON.parse(run.stdout.toString())
    expect(result.robot).toBe(spec.id)
    expect(result.poses[0]).toMatchObject({ pose: 'stow', feasible: true })
    expect(result.poses[1]).toMatchObject({ pose: 'high', tipping: true, edge: 'front' })
    expect(result.poses[1].mass).toBeCloseTo(spec.mass + 0.23, 10)
    expect(cli('--ax=NaN').exitCode).toBe(2)
    writeFileSync(model, JSON.stringify({ base: [0, 0.2, 0], mooving: [] }))
    expect(cli().stderr.toString()).toContain('Unknown model field')
  } finally {
    rmSync(dir, { recursive: true })
  }
})
