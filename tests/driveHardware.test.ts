import { expect, test } from 'bun:test'
import {
  bumperClearance,
  chassis,
  checkDrive,
  collide,
  defaultDrive,
  defaultLimits,
  driveProfile,
  DriveWorld,
  FieldContacts,
  stop,
  swerve,
  type Body,
  type DriveSpec,
} from '../shared/physics'
import { STEP_SECONDS as dt } from '../shared/sim'

const { abs, cos, sin, hypot, PI } = Math
const bounds = [-30, 30, -30, 30] as const
const body = (data: Partial<Body> = {}): Body => ({
  ...stop,
  x: 0,
  z: 0,
  yaw: 0,
  mass: 52,
  half: 0.45,
  ...data,
})
const inch = 0.0254
// Atoll's design contract. Chassis X is forward and Z is to the right.
const atoll = {
  half: 17.25 * inch,
  halfLength: 18.25 * inch,
  mass: 138.5 * 0.4536,
}
const drivetrain = {
  hardware: {
    wheelbase: 12.375 * inch,
    trackwidth: 11.375 * inch,
    driveRatio: 6.03,
    wheelRadius: 2 * inch,
    driveMotor: { rpm: 5784.65, stall: 9.3615, amps: 476.1, idle: 3.496 },
    currentLimit: 120,
    voltageLimit: 12,
    power: { grip: 1.1, supplyLimit: 70, openVolts: 12.6, resistance: 0.015 },
  },
  limits: { maxSpeed: 5, maxOmega: 9, acceleration: 8, angularAcceleration: 24 },
} satisfies DriveSpec

test('robot files describe hardware and limits, with derived module positions kept out of JSON', () => {
  const defaults = driveProfile()
  expect(defaults).toEqual({ drive: defaultDrive, limits: defaultLimits })
  expect(defaults.drive.driveMotor).not.toBe(defaultDrive.driveMotor)
  const tuned = driveProfile(drivetrain)
  expect(tuned.drive.driveMotor).not.toBe(drivetrain.hardware.driveMotor)
  expect(tuned.drive.power).not.toBe(drivetrain.hardware.power)
  expect(checkDrive(JSON.parse(JSON.stringify(drivetrain)))).toEqual([])
  expect(
    checkDrive({ hardware: { power: { ...drivetrain.hardware.power, resistance: 0 } } }),
  ).toEqual([])
  for (const invalid of [
    null,
    [],
    1,
    new Date(),
    { modules: [] },
    { limits: null },
    { hardware: [] },
    { limits: { topSpeed: 1 } },
    { limits: { maxForce: -1 } },
    { limits: { maxOmega: NaN } },
    { limits: { acceleration: 1e300 } },
    { hardware: { wheelRadius: 1e-300 } },
    { hardware: { trackwidth: 0 } },
    { hardware: { driveRatio: '6' } },
    { hardware: { efficiency: 1.1 } },
    { hardware: { modules: [[1, 1]] } },
    { hardware: { driveMotor: { rpm: 4000 } } },
    { hardware: { driveMotor: { ...defaultDrive.driveMotor, idle: 200 } } },
    { hardware: { driveMotor: { ...defaultDrive.driveMotor, rpm: Infinity } } },
    { hardware: { power: { ...drivetrain.hardware.power, limit: 15 } } },
    { hardware: { power: { ...drivetrain.hardware.power, grip: 0 } } },
    { hardware: { power: { ...drivetrain.hardware.power, resistance: -1 } } },
    { hardware: { power: { grip: 1.1 } } },
  ]) {
    expect(checkDrive(invalid).join()).toContain('drivetrain')
    expect(() => driveProfile(invalid as DriveSpec)).toThrow(RangeError)
  }
})

test('measured module centres set steering, RPM, torque and the inverse kinematics', () => {
  const { drive, limits } = driveProfile(drivetrain)
  const { wheelbase: x, trackwidth: z } = drivetrain.hardware
  expect(drive.modules).toEqual([
    [-x, -z],
    [-x, z],
    [x, -z],
    [x, z],
  ])
  expect(limits.maxForce).toBe(defaultLimits.maxForce)
  expect(limits.maxOmega).toBe(9)
  const yaw = -0.71
  const turn = swerve({ ...stop, omega: 3 }, yaw, 0, 0, atoll.mass, 8, drive)
  const radius = hypot(x, z)
  for (const wheel of turn) {
    expect(wheel.speed).toBeCloseTo(radius * 3, 12)
    expect(wheel.rpm).toBeCloseTo((radius * 3 * 6.03 * 30) / (PI * 2 * inch), 9)
    expect(wheel.torque).toBeCloseTo((atoll.mass / 4) * radius * 8 * 2 * inch, 12)
  }
  const twist = { vx: 1.2, vz: -2.1, omega: 2.74 }
  const measured = chassis(swerve(twist, yaw, 0, 0, atoll.mass, 0, drive), yaw, drive)
  for (const key of ['vx', 'vz', 'omega'] as const)
    expect(measured[key]).toBeCloseTo(twist[key], 12)
})

test('current and force limits follow each chassis across roster changes and can be reset', () => {
  const world = new DriveWorld({ bounds })
  const a = body({ ...atoll, z: -3 }),
    b = body({ mass: 60 }),
    c = body({ z: 3 })
  const { drive, limits } = driveProfile({
    hardware: { currentLimit: 5, driveRatio: 5.5, wheelRadius: 0.04 },
  })
  world.setDrive(a, { drive, limits })
  world.setDrive(b, driveProfile({ limits: { maxForce: 90, maxSpeed: 0.4, maxOmega: 0.1 } }))
  const ahead = { ...stop, vx: 20 }
  const amps: number[] = []
  world.step([a, b, c], [ahead, ahead, ahead], dt, undefined, (i, wheels) => {
    amps[i] = wheels[0].current
  })
  const currentLimited =
    (4 * 5 * drive.driveMotor.stall * 5.5 * drive.efficiency) /
    (drive.driveMotor.amps * 0.04 * a.mass)
  expect(a.vx / dt).toBeWithin(currentLimited - limits.acceleration / 1024, currentLimited + 1e-10)
  expect(amps[0]).toBeWithin(4.95, 5.00001)
  expect(b.vx / dt).toBeCloseTo(90 / b.mass, 10)
  expect(c.vx / dt).toBeCloseTo(defaultLimits.acceleration, 10)
  world.step([c, b, a], [ahead, { ...ahead, omega: 10 }, ahead], 0.5)
  expect(a.vx).toBeLessThan(1)
  expect(b.vx).toBeCloseTo(0.4, 10)
  expect(b.omega).toBeCloseTo(0.1, 10)
  expect(c.vx).toBeGreaterThan(2)
  world.setDrive(a)
  const before = a.vx
  world.step([a], [ahead], dt)
  expect((a.vx - before) / dt).toBeCloseTo(defaultLimits.maxForce / a.mass, 10)
  world.setDrive(c, driveProfile({ limits: { maxSpeed: 0 } }))
  world.step([c], [stop], 1)
  expect(c.vx).toBe(0)
  expect(Number.isFinite(c.x)).toBeTrue()
})

test('stock swerve keeps its original acceleration, saturation and turn trajectory', () => {
  // Reference from the square drivetrain before rectangular modules were supported.
  const b = body({ yaw: 0.157 })
  const world = new DriveWorld({ bounds })
  for (const request of [
    { vx: 8, vz: 0, omega: 1.24 },
    { vx: 0, vz: 4, omega: -3 },
    { vx: -4, vz: -4, omega: 6.7 },
    stop,
  ])
    world.step([b], [request], 0.5)
  expect(b.x).toBeCloseTo(1.9319740074134222, 12)
  expect(b.z).toBeCloseTo(1.200596679827997, 12)
  expect(b.yaw).toBeCloseTo(0.08631394675926021, 12)
  expect([b.vx, b.vz, b.omega]).toEqual([0, 0, 0])
})

const angle = 0.74,
  c = cos(angle),
  s = sin(angle)
const local = (x: number, z: number) => ({ x: 3 + c * x - s * z, z: 1 + s * x + c * z })
const long = { halfLength: 0.61, half: 0.19 }

test('a rotated rectangular field box meets the nose or side without spurious torque', () => {
  const box = { ...local(0, 0), half: 0.16, halfLength: 0.75, yaw: angle }
  const walls = new FieldContacts({ bounds, oriented: [box] }, undefined, undefined, () => 0.25)
  for (const turn of [0, PI / 2, -PI / 2, PI]) {
    const start = body({ ...long, ...local(2, 0), yaw: angle + turn, vx: -4 * c, vz: -4 * s })
    const b = { ...start, ...local(-2, 0.05) }
    walls.constrain(b, start)
    const radius = abs(turn) === PI / 2 ? long.half : long.halfLength
    const contact = local(box.halfLength + radius, 0.05)
    expect(b.x).toBeCloseTo(contact.x, 10)
    expect(b.z).toBeCloseTo(contact.z, 10)
    expect(b.vx).toBeCloseTo(c, 10)
    expect(b.vz).toBeCloseTo(s, 10)
    expect(b.omega).toBeCloseTo(0, 10)
    expect(walls.backed(b, -c, -s, 1e-8, 0.95)).toBeTrue()
    expect(walls.backed(b, -s, c, 1e-8, 0.5)).toBeFalse()
    expect(walls.clearExit(start, b.x - 0.01 * c, b.z - 0.01 * s, b.half)).toBeFalse()
  }
})

test('a rotating corner sweeps through a finite tilted rail between two clear poses', () => {
  const p = local(0, -1.5),
    q = local(0, 1.5)
  const walls = new FieldContacts({ bounds, segments: [[p.x, p.z, q.x, q.z]] })
  const distance = 0.62
  const start = body({ ...long, ...local(distance, 0), yaw: angle, omega: 1 })
  const end = { ...start, yaw: angle + 1.2 }
  const hit =
    Math.atan2(long.half, long.halfLength) - Math.acos(distance / hypot(long.half, long.halfLength))
  walls.constrain(end, start, false, false)
  expect(end.yaw).toBeCloseTo(angle + hit, 7)
  expect(end.omega).toBe(0)
  expect(walls.coast(start, 1.2, false)(1.2).yaw).toBeCloseTo(angle + hit, 7)
  const beyond = body({ ...long, ...local(-2, 2), yaw: angle })
  walls.constrain(beyond, { ...local(2, 2), yaw: angle })
  expect(beyond.x).toBe(local(-2, 2).x)
})

test('a corner strike turns the chassis according to its rectangular moment of inertia', () => {
  const yaw = 0.18
  const x = long.halfLength * cos(yaw) + long.half * sin(yaw)
  const arm = long.half * cos(yaw) - long.halfLength * sin(yaw)
  const massOverI = 3 / (long.halfLength ** 2 + long.half ** 2)
  const delta = (3 * 1.3) / (1 + massOverI * arm ** 2)
  const b = body({ ...long, x, yaw, vx: -3 })
  new FieldContacts({ bounds: [0, 10, -5, 5] }, undefined, undefined, () => 0.3).constrain(b)
  expect(b.vx).toBeCloseTo(-3 + delta, 10)
  expect(b.omega).toBeCloseTo(-massOverI * arm * delta, 10)
})

// Project actual vertices, independently of the solver's support radii.
function gap(a: Body, b: Body) {
  const corners = ({ x, z, yaw, half, halfLength = half }: Body) =>
    [-halfLength, halfLength].flatMap((u) =>
      [-half, half].map((v) => ({
        x: x + u * cos(yaw) - v * sin(yaw),
        z: z + u * sin(yaw) + v * cos(yaw),
      })),
    )
  const left = corners(a),
    right = corners(b)
  return Math.max(
    ...[a.yaw, b.yaw, a.yaw + PI / 2, b.yaw + PI / 2].map((axis) => {
      const project = ({ x, z }: { x: number; z: number }) => x * cos(axis) + z * sin(axis)
      const u = left.map(project),
        v = right.map(project)
      return Math.max(Math.min(...u) - Math.max(...v), Math.min(...v) - Math.max(...u))
    }),
  )
}
test('mixed bumper pairs separate on the correct face and turn about the reported contact', () => {
  const inertia = (b: Body) => (b.mass * (b.half ** 2 + (b.halfLength ?? b.half) ** 2)) / 3
  const energy = (b: Body) => b.mass * (b.vx ** 2 + b.vz ** 2) + inertia(b) * b.omega ** 2
  let strikes = 0,
    misses = 0
  for (const shape of [{ half: 0.36 }, atoll, long, { half: 0.55, halfLength: 0.2 }])
    for (const yaw of [-1.4, -0.55, 0, 0.36, 1.2, PI / 2])
      for (const distance of [0.5, 0.77, 1, 1.3]) {
        const a = body({ ...atoll, vx: 2, vz: 0.2, omega: 0.4, yaw: 0.3 })
        const b = body({ ...shape, x: distance, z: 0.32, vx: -1, vz: 0.1, yaw })
        const before = gap(a, b)
        expect(bumperClearance(a, b, a.half, b.half)).toBeCloseTo(before, 11)
        const oldA = { ...a },
          oldB = { ...b }
        const hit = collide(a, b)
        if (before > 0) {
          expect(hit).toBeUndefined()
          misses++
          continue
        }
        if (!hit) throw new Error('Overlapping bumpers had no contact')
        if (hit.impulse > 0) strikes++
        else expect(hit.closing).toBe(0)
        expect(gap(a, b)).toBeCloseTo(0, 10)
        expect(energy(a) + energy(b)).toBeLessThanOrEqual(energy(oldA) + energy(oldB))
        for (const key of ['vx', 'vz'] as const)
          expect(a.mass * (a[key] - oldA[key]) + b.mass * (b[key] - oldB[key])).toBeCloseTo(0, 10)
        for (const [q, old] of [
          [a, oldA],
          [b, oldB],
        ]) {
          const angularImpulse =
            q.mass * ((hit.x - q.x) * (q.vz - old.vz) - (hit.z - q.z) * (q.vx - old.vx))
          expect(inertia(q) * (q.omega - old.omega)).toBeCloseTo(angularImpulse, 10)
        }
      }
  expect(strikes).toBeGreaterThan(30)
  expect(misses).toBeGreaterThan(10)
})

test('the world clearance shortcut bounds the long side and preserves a rail stop', () => {
  const field = { bounds: [0, 10, 0, 10] as const }
  let skipped = 0,
    checked = 0
  const world = new DriveWorld(field, undefined, undefined, {
    clear(x, z, radius) {
      expect(radius).toBeGreaterThanOrEqual(long.halfLength)
      const open = Math.min(x, z, 10 - x, 10 - z) > radius
      if (open) skipped++
      else checked++
      return open
    },
  })
  const b = body({ ...long, x: 1.5, z: 2 })
  world.step([b], [{ ...stop, vx: -4 }], 1)
  expect(skipped).toBeGreaterThan(0)
  expect(checked).toBeGreaterThan(0)
  expect(b.x).toBeCloseTo(long.halfLength, 10)
  expect(b.vx).toBe(0)
})

test('precomputed field bounds never skip a rotating contact, including a tilted box or rail tip', () => {
  const field = {
    bounds,
    oriented: [{ x: 3, z: 1, yaw: angle, half: 0.1, halfLength: 1.2 }],
    segments: [[-1, 0.5, 0, -0.25]] as const,
  }
  const fast = new FieldContacts(field)
  const full = new FieldContacts(field, () => false)
  let stops = 0
  for (const shape of [atoll, long, { half: 0.4 }])
    for (const x of [-1.2, 0.4, 2, 3.9, 5.5])
      for (const yaw of [-1.2, 0, 0.3, 1.5]) {
        const start = { x, z: -1.5, yaw }
        const a = body({ ...shape, x, z: 2, yaw: yaw + 0.8, vz: 3.5, omega: 0.8 })
        const b = { ...a }
        fast.constrain(a, start)
        full.constrain(b, start)
        expect(a).toEqual(b)
        if (a.z < 2) stops++
      }
  expect(stops).toBeGreaterThan(20)
})

test('reordering two robots cannot recharge the same compressed bumper patch', () => {
  const world = new DriveWorld({ bounds }, undefined, undefined, {
    rebound: () => 0,
    material: { give: 0.002, resetGap: 0.1, wallFriction: 0.2 },
  })
  const a = body(atoll),
    b = body({ x: atoll.halfLength + 0.45 })
  const push = { ...stop, vx: 2 },
    oppose = { ...stop, vx: -2 }
  let hits = 0
  const hit = () => hits++
  world.step([a, b], [push, oppose], dt, hit)
  world.step([b, a], [oppose, push], dt, hit)
  expect(hits).toBe(1)
  world.step([a, b], [oppose, push], 0.4, hit)
  world.step([b, a], [oppose, push], 1, hit)
  expect(hits).toBe(2)
})
