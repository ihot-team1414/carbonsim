import { expect, test } from 'bun:test'
import { gravity } from '../../shared/physics/gravity'
import { defaultBattery } from '../../shared/physics/powertrain'
import {
  checkField,
  emptyField,
  RigidWorld,
  Simulation,
  Track,
  type PieceSpec,
  type WorldSpec,
} from '../../shared/physics/rigid'
import { compile, pressedBody } from '../../shared/physics/rigid/dents'
import { identity } from '../../shared/physics/rigid/math'
import { Mechanism } from '../../shared/physics/rigid/mechanism'
import {
  estimatedTolerances,
  gripFactor,
  motorFactor,
  readTolerances,
  varyField,
  varyRobot,
  type Tolerances,
} from '../../shared/physics/rigid/tolerances'
import { press } from '../../shared/physics/rigid/wheels'
import type { RobotSpec } from '../../shared/robot'
import { robot as swift } from '../../src/2022/robot'
import { robot as peregrine } from '../../src/2026/robot'
import { forklift, spool, yard } from './otherGames'

const fixed = (x: number) => [x, x] as const
const start = { x: 0, z: 0, yaw: 0 }
const power = { grip: 1.1, openVolts: 12.6, resistance: 0.016, supplyLimit: 60 }
const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.075 } }],
  mass: 0.2,
  inertia: [0.00045, 0.00045, 0.00045],
  material: { friction: 0.5, restitution: 0.6 },
  skin: { stiffness: 5000 },
}
const lift: RobotSpec = {
  ...forklift,
  drivetrain: { hardware: { power }, limits: { maxForce: 310 } },
  joints: [
    ...forklift.joints,
    {
      ...forklift.joints[0],
      id: 'stage',
      rate: 0.6,
      acceleration: 3,
      follows: { joint: 'lift', ratio: 0.5 },
    },
  ],
  rollers: [forklift.rollers[0], { ...forklift.rollers[1], pull: 95 }],
  shots: { high: { speed: 5, direction: [1, 0, 0] } },
}

test('omitted and neutral settings keep the original design and every recording sample', () => {
  function record(t?: Tolerances) {
    const world = new RigidWorld(varyField({ ...emptyField, pieces: { spool } }, t))
    try {
      const cart = world.addRobot(varyRobot(forklift, 0, t), start, 'low')
      const id = world.add('spool', { position: [0.62, 0, 0] })
      cart.intake()
      const track = new Track()
      track.record(world)
      for (let i = 0; i < 84; i++) {
        if (i === 36) cart.aim('high')
        world.step()
        track.record(world)
      }
      expect(world.get(id)?.holder).toBe(0)
      return { hash: world.hash(), frames: track.pack() }
    } finally {
      world.free()
    }
  }
  const baseline = record()
  for (const t of [
    undefined,
    { seed: 7 },
    {
      seed: 0,
      mass: fixed(1),
      rollerRadius: fixed(1),
      railOffset: fixed(0),
      jointRate: fixed(1),
      fieldRebound: fixed(1),
      motorDrift: 0,
      gripDrift: 0,
    },
  ]) {
    expect(varyRobot(forklift, 0, t)).toBe(forklift)
    expect(varyField(emptyField, t)).toBe(emptyField)
    expect(motorFactor(t, 0, 1, 0.33)).toBe(1)
    expect(gripFactor(t, 0, 1, 0.33)).toBe(1)
    expect(record(t)).toEqual(baseline)
  }
})

test('fixed spans alter hardware once, preserving shaft torque and geared joint travel', () => {
  const before = structuredClone(lift)
  const t: Tolerances = {
    seed: 5,
    mass: fixed(1.1),
    driveGrip: fixed(0.9),
    battery: fixed(0.95),
    resistance: fixed(1.25),
    rollerRpm: fixed(1.1),
    rollerRadius: fixed(0.9),
    rollerGrip: fixed(0.75),
    rollerStiffness: fixed(1.2),
    railOffset: fixed(0.001),
    jointRate: fixed(0.8),
  }
  const sampled = varyRobot(lift, 0, t)
  expect(sampled).toEqual(varyRobot(lift, 4, { ...t, seed: 0xffffffff }))
  expect(lift).toEqual(before)
  expect(sampled.mass).toBeCloseTo(55, 12)
  expect(sampled.drivetrain?.hardware?.power).toEqual({
    grip: 1.1 * 0.9,
    openVolts: 12.6 * 0.95,
    resistance: 0.02,
    supplyLimit: 60,
  })
  expect(sampled.drivetrain?.limits).toEqual(lift.drivetrain!.limits)
  for (const [i, r] of sampled.rollers.entries()) {
    const nominal = lift.rollers[i]
    expect(r.at[2]).toBeCloseTo((i ? 1 : -1) * 0.088, 14)
    expect(r.radius).toBeCloseTo(0.045, 14)
    expect(r.speed / r.radius).toBeCloseTo(33, 12)
    expect(r.pull! * r.radius).toBeCloseTo((nominal.pull ?? 80) * nominal.radius, 12)
    expect(r.stiffness).toBe(3000)
    expect(r.friction).toBe(0.75)
    expect(r.wheels).toEqual(nominal.wheels)
  }
  for (const [i, j] of sampled.joints.entries()) {
    const nominal = lift.joints[i]
    expect(j.rate).toBe(nominal.rate * 0.8)
    expect(j.rate ** 2 / j.acceleration).toBeCloseTo(nominal.rate ** 2 / nominal.acceleration, 14)
    expect(j.follows).toEqual(nominal.follows)
  }
  expect(sampled.shots).toEqual(lift.shots)
  expect(sampled.poses).toEqual(lift.poses)
  expect(sampled.pockets).toEqual(lift.pockets)
})

test('a robot without a listed battery varies from the usual one, and zero resistance stays zero', () => {
  const t = { seed: 1, battery: fixed(0.9), driveGrip: fixed(0.8), resistance: fixed(2) }
  expect(varyRobot(forklift, 0, t).drivetrain).toEqual({
    hardware: {
      power: {
        grip: 0.8,
        openVolts: defaultBattery.openVolts * 0.9,
        resistance: defaultBattery.resistance * 2,
        supplyLimit: 120,
      },
    },
  })
  const drivetrain = { hardware: { power: { ...power, resistance: 0 } } }
  const varied = varyRobot({ ...lift, drivetrain }, 0, t)
  expect(varied.drivetrain?.hardware?.power?.resistance).toBe(0)
})

test('traction and mass constrain acceleration while voltage matters under load', () => {
  function drive(settings?: Tolerances) {
    const sim = new Simulation({ pieces: {}, walls: { bounds: [-20, 20, -3, 3] } })
    try {
      // The low forks would drag on the carpet.
      sim.addRobot(varyRobot(lift, 0, settings), start, 'high')
      const speeds: number[] = []
      for (let i = 0; i < 100; i++) {
        sim.step([{ vx: 5.12, vz: 0, omega: 0 }])
        speeds.push(sim.bodies[0].vx)
      }
      return speeds
    } finally {
      sim.free()
    }
  }
  const fresh = drive()
  const slippery = drive({ seed: 0, driveGrip: fixed(0.4) })
  const heavy = drive({ seed: 0, mass: fixed(1.2) })
  const weak = drive({ seed: 0, battery: fixed(0.8) })
  // Spinning tyres hold what their grip allows, whatever the motors do.
  const gained = (slippery[59] - slippery[19]) / (40 / 120)
  expect(gained).toBeWithin(0.9 * gravity * power.grip * 0.4, 1.02 * gravity * power.grip * 0.4)
  expect(heavy[40] / fresh[40]).toBeWithin(0.8, 0.95)
  expect(weak[11]).toBeCloseTo(fresh[11], 2)
  expect(weak[99]).toBeLessThan(fresh[99] - 0.5)
})

test('rail spacing follows the gap, including all three shafts on a rail and their solid axles', () => {
  const t = { seed: 22, railOffset: fixed(0.0006) }
  const side = varyRobot(swift, 0, t)
  for (const [i, r] of side.rollers.entries()) {
    const [x, y, z] = swift.rollers[i].at
    expect(r.at).toEqual([x, y, z + Math.sign(z) * 0.0006])
  }
  const stacked = varyRobot(peregrine, 2, t)
  expect(stacked.rollers[0].at).toEqual(peregrine.rollers[0].at)
  const pair = stacked.rollers.filter((r) => r.link === 'hood')
  expect(pair).toHaveLength(2)
  for (const r of pair) {
    const y = peregrine.rollers.find((p) => p.id === r.id)!.at[1]
    expect(r.at[1] - y).toBeCloseTo(Math.sign(y) * 0.0006, 14)
    expect(
      stacked.colliders.some(
        (c) =>
          c.shape.type === 'cylinder' && c.link === r.link && c.at.every((v, j) => v === r.at[j]),
      ),
    ).toBeTrue()
  }
})

test('the same surface has one response throughout a field, including untagged parts', () => {
  const field: WorldSpec = {
    ...yard,
    surfaces: { ...yard.surfaces, untagged: { friction: 1, restitution: 1.05 } },
  }
  const before = structuredClone(field)
  const changed = varyField(field, { seed: 0, fieldFriction: fixed(0.8), fieldRebound: fixed(1.1) })
  expect(field).toEqual(before)
  expect(changed.surfaces!.ice).toEqual({ friction: 0.2 * 0.8, restitution: 1.1 })
  expect(changed.surfaces!.untagged.restitution).toBeCloseTo(1.155, 12)
  const names = new Set(changed.fixtures![1].parts.map((p) => p.surface!))
  expect(names.size).toBe(1)
  const [key] = names
  expect(key).not.toBe('untagged')
  expect(changed.surfaces![key]).toEqual({ friction: 0.8, restitution: 1.1 })
  expect(changed.pieces).toBe(field.pieces)
  expect(changed.regions).toBe(field.regions)
  expect(checkField(changed)).toEqual([])
})

test('a softer surface changes the bounce through contact, leaving free fall identical', () => {
  const drop = (factor: number) => {
    const spec = { ...emptyField, pieces: { ball }, rate: 240 }
    const world = new RigidWorld(varyField(spec, { seed: 7, fieldRebound: fixed(factor) }))
    try {
      const state = world.get(world.add('ball', { position: [0, 1.075, 0] }))!
      world.advance(0.25)
      const falling = structuredClone(state)
      let height = 0
      for (let i = 0; i < 140; i++) {
        world.step()
        if (state.velocity[1] > 0) height = Math.max(height, state.position[1] - 0.075)
      }
      return { falling, height }
    } finally {
      world.free()
    }
  }
  const nominal = drop(1),
    soft = drop(0.75)
  expect(soft.falling).toEqual(nominal.falling)
  expect(nominal.height).toBeCloseTo(0.6 ** 2, 2)
  expect(soft.height / nominal.height).toBeCloseTo(0.75 ** 2, 2)
})

test('seed, seat and component names fix a sample independently of setup and lookup order', () => {
  const t = estimatedTolerances(1414)
  const first = varyRobot(lift, 2, t)
  // Pin these draws across replay revisions and engines.
  expect(first.mass).toBe(50.05330063961446)
  expect(first.rollers[0].radius).toBe(0.04963728212669957)
  expect(first.drivetrain!.hardware!.power!.openVolts).toBe(12.524460264178922)
  expect(varyField(yard, t).surfaces!.ice.friction).toBe(0.19703365909401327)
  expect(motorFactor(t, 2, 1, 3.125)).toBe(0.9959934866698785)
  expect(gripFactor(t, 2, 1, 3.125)).toBe(1.004227171017032)
  expect(first.joints[1].rate).toBe(first.joints[0].rate / 2)
  expect(varyRobot(lift, 1, t).mass).not.toBe(first.mass)
  expect(varyRobot(lift, 2, { ...t, seed: 0 }).mass).not.toBe(first.mass)
  expect(varyRobot(lift, 2, { seed: t.seed, mass: t.mass }).mass).toBe(first.mass)
  const reversed = { ...lift, rollers: [...lift.rollers].reverse() }
  expect(varyRobot(reversed, 2, t).rollers).toEqual([...first.rollers].reverse())
  const roundTrip = readTolerances(JSON.parse(JSON.stringify(t)))
  expect(varyRobot(lift, 2, roundTrip)).toEqual(first)
  expect(varyField(yard, roundTrip)).toEqual(varyField(yard, t))
})

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
function covariance(xs: number[], ys: number[]) {
  const x = mean(xs),
    y = mean(ys)
  return mean(xs.map((v, i) => (v - x) * (ys[i] - y)))
}
function correlation(x: number[], y: number[]) {
  return covariance(x, y) / Math.sqrt(covariance(x, x) * covariance(y, y))
}

// Horizontal 120 mm gap above the chassis. Start the feed clear of both
// treads so a smaller gap cannot give the ball energy at creation.
const shooter: RobotSpec = {
  ...forklift,
  rollers: ([-1, 1] as const).map((side) => ({
    id: side < 0 ? 'lower' : 'upper',
    link: 'base',
    at: [0, 0.6 + side * 0.11, 0],
    axis: [0, 0, 1],
    radius: 0.05,
    wheels: [0],
    width: 0.05,
    stiffness: 10000,
    friction: 1.1,
    pull: 115,
    inward: side,
    speed: 8,
  })),
}

test('one unchanged squeeze sees tread slip and motor drift in different operating regimes', () => {
  const mechanism = new Mechanism(shooter)
  const motion = mechanism.start(start, [0])
  motion.drive = motion.command = motion.output = [1, 1]
  const dt = 1 / 2400
  const pose = { position: [0, 0.6, 0], rotation: identity } as const
  function squeeze(t: Tolerances, time: number, speed: number) {
    const shafts = mechanism.rollers(motion, dt)
    for (const [i, s] of shafts.entries()) {
      s.target *= motorFactor(t, 0, i, time)
      s.friction *= gripFactor(t, 0, i, time)
    }
    const body = pressedBody(compile(ball), pose, { velocity: [speed, 0, 0], spin: [0, 0, 0] })
    return press(shafts, [], [], body, dt, 9.80665)!
  }
  const grip = { seed: 1414, gripDrift: 0.025 }
  const slip = squeeze(grip, 0.1, 2)
  const later = squeeze(grip, 0.4, 2)
  expect(later.force).toBe(slip.force)
  expect(later.traction).not.toBe(slip.traction)
  for (const p of [slip, later]) expect(p.impulse[0]).toBeCloseTo(p.traction * dt, 8)
  const motor = { seed: 1414, motorDrift: 0.012 }
  // An already slipping tread cannot push harder simply by spinning faster.
  const difference = (v: number) =>
    Math.abs(squeeze(motor, 0.1, v).impulse[0] - squeeze(motor, 0.4, v).impulse[0])
  expect(difference(2)).toBeLessThan(1e-12)
  expect(difference(8)).toBeGreaterThan(0.0001)
})

function shoot(world: RigidWorld) {
  const id = world.add('ball', { position: [-0.08, 0.6, 0], velocity: [2, 0, 0] })
  const ball = world.get(id)!
  let peak = 0
  for (let step = 0; step < 0.08 * world.rate; step++) {
    world.step()
    const contact = world.robots[0].gripping[0]
    if (contact) peak = Math.max(peak, contact.force)
    else if (peak && ball.position[0] > 0) {
      world.remove(id)
      return { speed: ball.velocity[0], spin: ball.spin[2], peak }
    }
  }
  throw new Error('The ball did not pass through the wheels')
}

test('hardware spread changes actual launch speed and load at two contact resolutions', () => {
  function trials(rate: number) {
    const shots = Array.from({ length: 24 }, (_, seed) => {
      const world = new RigidWorld({ rate, pieces: { ball } })
      try {
        const design = varyRobot(shooter, 0, estimatedTolerances(seed))
        world.addRobot(design, start, 'low').spin({ lower: 1, upper: 1 })
        world.advance(0.1)
        return shoot(world)
      } finally {
        world.free()
      }
    })
    const speeds = shots.map((s) => s.speed)
    const peaks = shots.map((s) => s.peak)
    expect(Math.sqrt(covariance(speeds, speeds))).toBeGreaterThan(0.025)
    expect(Math.sqrt(covariance(speeds, speeds))).toBeLessThan(0.15)
    expect(Math.max(...peaks) - Math.min(...peaks)).toBeGreaterThan(5)
    return mean(speeds)
  }
  const lower = trials(2400),
    higher = trials(4800)
  expect(Math.abs(higher - 8)).toBeLessThan(0.2)
  expect(Math.abs(higher - lower)).toBeLessThan(0.04)
})

test('a checkpoint keeps sampled hardware and the phase of each running variation', () => {
  const t = estimatedTolerances(1414)
  const spec = { rate: 2400, pieces: { ball } }
  const world = new RigidWorld(spec)
  try {
    const design = varyRobot(shooter, 0, t)
    world.addRobot(design, start, 'low').spin({ lower: 1, upper: 1 })
    world.advance(0.1)
    shoot(world)
    const saved = structuredClone(world.save())
    const replay = new RigidWorld(spec, saved)
    try {
      const resume = (w: RigidWorld, settings: Tolerances) => {
        w.advance(0.35)
        const time = w.time
        return {
          motor: motorFactor(settings, 0, 1, time),
          grip: gripFactor(settings, 0, 1, time),
          exit: shoot(w),
          hash: w.hash(),
        }
      }
      expect(replay.robots[0].spec).toEqual(design)
      const settings = readTolerances(JSON.parse(JSON.stringify(t)))
      expect(resume(replay, settings)).toEqual(resume(world, t))
    } finally {
      replay.free()
    }
  } finally {
    world.free()
  }
})

test('practice estimates have bounded spread and partial battery and wear correlations', () => {
  const samples = Array.from({ length: 512 }, (_, seed) => {
    const t = estimatedTolerances(seed)
    const robot = varyRobot(lift, 1, t)
    const drive = robot.drivetrain!.hardware!.power!
    const roller = robot.rollers[0]
    const surface = varyField(yard, t).surfaces!.ice
    return {
      mass: robot.mass / lift.mass,
      driveGrip: drive.grip / power.grip,
      battery: drive.openVolts / power.openVolts,
      resistance: drive.resistance / power.resistance,
      rollerRpm: roller.speed / roller.radius / 30,
      rollerRadius: roller.radius / 0.05,
      rollerStiffness: roller.stiffness / 2500,
      rollerGrip: roller.friction,
      railOffset: -(roller.at[2] + 0.087),
      jointRate: robot.joints[0].rate / 1.2,
      fieldFriction: surface.friction / 0.2,
      fieldRebound: surface.restitution,
    }
  })
  type Key = keyof (typeof samples)[number]
  const series = (name: Key) => samples.map((s) => s[name])
  const t = estimatedTolerances(0)
  for (const key of Object.keys(samples[0]) as Key[]) {
    const [low, high] = t[key]!
    const xs = series(key)
    expect(Math.min(...xs), key).toBeGreaterThanOrEqual(low)
    expect(Math.max(...xs), key).toBeLessThanOrEqual(high)
    expect(Math.abs(mean(xs) - (low + high) / 2), key).toBeLessThan(0.04 * (high - low))
    // A triangular draw has standard deviation (high - low) / sqrt(24).
    const relative = Math.sqrt(covariance(xs, xs)) / (high - low)
    expect(relative, key).toBeGreaterThan(0.17)
    expect(relative, key).toBeLessThan(0.24)
  }
  const charge = correlation(series('battery'), series('resistance'))
  const wear = correlation(series('rollerRadius'), series('rollerGrip'))
  expect(charge).toBeLessThan(-0.35)
  expect(charge).toBeGreaterThan(-0.65)
  expect(wear).toBeGreaterThan(0.35)
  expect(wear).toBeLessThan(0.65)
})

test('running drift is smooth in seconds, correlated across shafts and independent across seats', () => {
  const t = estimatedTolerances(2026)
  for (const [factor, peak] of [
    [motorFactor, t.motorDrift!],
    [gripFactor, t.gripDrift!],
  ] as const) {
    const samples = Array.from({ length: 3600 }, (_, i) => factor(t, 0, 0, i / 120))
    expect(Math.min(...samples)).toBeGreaterThanOrEqual(1 - peak)
    expect(Math.max(...samples)).toBeLessThanOrEqual(1 + peak)
    const step = (ticks: number) => samples.slice(ticks).map((v, i) => Math.abs(v - samples[i]))
    expect(Math.max(...step(1))).toBeLessThan(0.001)
    expect(mean(step(24))).toBeGreaterThan(0.1 * peak)
    for (const i of [65, 1, 2040, 315, 0]) expect(factor(t, 0, 0, (i * 20) / 2400)).toBe(samples[i])
    expect(factor(t, 0, 1, 3)).not.toBe(samples[360])
    expect(factor(t, 1, 0, 3)).not.toBe(samples[360])
  }
  const motors = (seat: number, shaft: number) =>
    Array.from({ length: 512 }, (_, seed) => motorFactor({ ...t, seed }, seat, shaft, 1.2))
  const one = motors(1, 0)
  expect(correlation(one, motors(1, 1))).toBeGreaterThan(0.4)
  expect(Math.abs(correlation(one, motors(2, 0)))).toBeLessThan(0.1)
})

test('only plain, bounded data survives parsing and callers cannot edit a saved span', () => {
  const mass = [0.9, 1.1]
  const parsed = readTolerances({ seed: 0xffffffff, motorDrift: 0.02, mass })
  const reordered = readTolerances({ mass, motorDrift: 0.02, seed: 0xffffffff })
  mass[1] = 5
  expect(parsed.mass).toEqual([0.9, 1.1])
  expect(JSON.stringify(parsed)).toBe(JSON.stringify(reordered))
  let calls = 0
  const getter = {
    enumerable: true,
    get() {
      calls++
      return 1
    },
  }
  for (const invalid of [
    undefined,
    null,
    {},
    [],
    new Date(),
    Object.create({ seed: 5 }),
    ...[-1, 0.5, 2 ** 32, NaN, Infinity, '5'].map((seed) => ({ seed })),
    { seed: 0, velocity: fixed(0.9) },
    { seed: 0, constructor: 5 },
    { seed: 0, [Symbol('hidden')]: 1 },
    Object.defineProperty({ seed: 0 }, 'x', { value: 1 }),
    Object.defineProperty({}, 'seed', getter),
    { seed: 0, mass: Object.defineProperty([1, 1], '0', getter) },
    ...[
      null,
      1,
      [],
      [1],
      Array(2),
      [1, 1, 1],
      ['1', 1],
      [NaN, 1],
      [1, Infinity],
      [0, 1],
      [1, 0.8],
      Object.assign([1, 1], { other: true }),
      new Float64Array([1, 1]),
    ].map((mass) => ({ seed: 0, mass })),
    { seed: 4, driveGrip: fixed(0) },
    { seed: 4, battery: fixed(1.2) },
    { seed: 4, rollerRadius: fixed(0) },
    { seed: 4, railOffset: fixed(0.011) },
    { seed: 4, jointRate: fixed(-1) },
    { seed: 4, fieldRebound: fixed(-1) },
    { seed: 4, motorDrift: NaN },
    { seed: 4, motorDrift: 0.101 },
    { seed: 4, gripDrift: -0.1 },
    { seed: 4, gripDrift: [0, 0.02] },
  ])
    expect(() => readTolerances(invalid)).toThrow()
  expect(calls).toBe(0)
})

test('reject invalid channels, simulation times and samples that exceed solver limits', () => {
  const t = estimatedTolerances(0)
  expect(() => varyRobot(lift, -1, t)).toThrow(/seat/)
  expect(() => motorFactor(t, 0.1, 0, 0)).toThrow(/seat/)
  expect(() => gripFactor(t, 0, -1, 0)).toThrow(/shaft/)
  for (const time of [NaN, Infinity, -1])
    expect(() => motorFactor(t, 0, 0, time)).toThrow(/seconds/)
  const max = { ...lift, rollers: [{ ...lift.rollers[0], speed: 60 }] }
  expect(() => varyRobot(max, 1, { seed: 0, rollerRpm: fixed(1.05) })).toThrow(/speed/)
  const floor = { surfaces: { carpet: { friction: 2e38, restitution: 1 } } }
  expect(() => varyField(floor, { seed: 2, fieldFriction: fixed(2) })).toThrow(/carpet/)
})
