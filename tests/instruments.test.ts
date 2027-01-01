import { afterEach, expect, test } from 'bun:test'
import {
  emptyField,
  RigidWorld,
  turn,
  type PieceSpec,
  type Pose,
  type WorldSpec,
} from '../shared/physics/rigid'
import type { RobotSpec } from '../shared/robot'
import { Instruments, type InstrumentFrame } from '../shared/sim/instruments'

const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.06 } }],
  mass: 0.2,
  inertia: [0.000288, 0.000288, 0.000288],
  skin: { stiffness: 1500, firm: 0.025 },
  material: { friction: 0.6, restitution: 0 },
}
const catcher: RobotSpec = {
  id: 'catcher',
  name: 'Catcher',
  team: 0,
  credit: { url: '', terms: '' },
  mass: 50,
  half: 0.34,
  joints: [
    {
      id: 'tray',
      type: 'prismatic',
      origin: [0.45, 0.25, 0],
      axis: [1, 0, 0],
      min: 0,
      max: 0.4,
      rate: 2.2,
      acceleration: 32,
    },
  ],
  colliders: [{ link: 'tray', at: [0, 0, 0], shape: { type: 'box', half: [0.14, 0.01, 0.15] } }],
  rollers: [],
  pockets: [],
  handles: {},
  poses: { stow: [0], catch: [0.4] },
}
const origin = { x: 0, z: 0, yaw: 0 }
const worlds: RigidWorld[] = []
afterEach(() => worlds.splice(0).forEach((world) => world.free()))
function open(spec: WorldSpec = { ...emptyField, pieces: { ball } }) {
  const world = new RigidWorld(spec)
  worlds.push(world)
  return world
}

const panel = {
  throat: { type: 'beam', from: [0.85, 1.75, -0.2], to: [0.85, 1.75, 0.2] },
  extension: { type: 'encoder', joint: 'tray', resolution: 0.001 },
  heading: { type: 'gyro', noise: 0.004 },
} as const

// This is the complete controller. The tray stays put until a signal arrives.
function command(frame?: InstrumentFrame<typeof panel>) {
  if (frame?.values.throat) return 'catch'
}

test('a delayed beam trips a real catch after the ball has left the beam, and replays exactly', () => {
  const bank = new Instruments(panel, { framePeriod: 1 / 60, latency: 0.075, seed: 17 })
  function drop(connected: boolean) {
    const world = open()
    const robot = world.addRobot(catcher, origin, 'stow')
    const id = world.add('ball', { position: [0.85, 2.05, 0] })
    const trace = []
    let reacted = false
    for (let step = 0; step < 120; step++) {
      const frame = bank.sample(world, robot)
      trace.push(frame)
      if (step < 9) expect(frame).toBeUndefined()
      if (!reacted) expect(robot.joints[0]).toBe(0)
      const pose = command(connected ? frame : undefined)
      if (pose && !reacted) {
        expect(frame!.time).toBeCloseTo(28 / 120, 12)
        expect(world.time - frame!.time).toBeCloseTo(0.075, 12)
        expect(world.get(id)!.position[1]).toBeLessThan(1.75 - 0.06)
        robot.aim(pose)
        reacted = true
      }
      world.step()
    }
    expect(reacted).toBe(connected)
    expect(world.touching(id)).toEqual([
      connected ? { type: 'robot', id: 0, link: 'tray' } : { type: 'fixture', id: 'carpet' },
    ])
    expect(world.get(id)!.position[1]).toBeCloseTo(connected ? 0.32 : 0.06, 2)
    return { trace, hash: world.hash() }
  }
  const first = drop(true)
  bank.reset()
  expect(drop(true)).toEqual(first)
  bank.reset()
  drop(false)
})

test('a late exposure pays full latency and the gyro holds a frozen, calibrated sample', () => {
  const world = open()
  const robot = world.addRobot(catcher, origin, 'stow')
  const bank = new Instruments(
    {
      heading: { type: 'gyro', bias: -0.02, drift: 0.012 },
      tilt: { type: 'gyro', axis: 'pitch' },
    },
    { framePeriod: 1 / 13, latency: 0.013 },
  )
  expect(bank.sample(world, robot)).toBeUndefined()
  robot.drive({ ...origin, yaw: 0.6, pitch: 0.1 })
  world.advance(10 / 120)
  const first = bank.sample(world, robot)!
  expect(first).toEqual({ time: 0, values: { heading: -0.02, tilt: 0 } })
  robot.drive({ ...origin, yaw: 1.2, pitch: -0.1 })
  world.step()
  // The nominal 1/13 + 13 ms has elapsed. The actual 10/120 + 13 ms has not.
  expect(bank.sample(world, robot)).toBe(first)
  world.step()
  const delivered = bank.sample(world, robot)!
  expect(delivered.time).toBeCloseTo(10 / 120, 12)
  expect(delivered.values.heading).toBeCloseTo(0.6 - 0.02 + 0.012 * (10 / 120), 12)
  expect(delivered.values.tilt).toBeCloseTo(0.1, 12)
  expect(Object.isFrozen(delivered.values)).toBeTrue()
  expect(Object.isFrozen(delivered)).toBeTrue()
  expect(bank.sample(world, robot)).toBe(delivered)
  bank.reset()
  expect(bank.sample(world, robot)).toBeUndefined()
  world.advance(2 / 120)
  expect(bank.sample(world, robot)!.values.heading).toBeCloseTo(1.2 - 0.02, 12)
})

test('a tray-mounted beam follows the measured joint and yaw, including its own occluders', () => {
  const world = open()
  const robot = world.addRobot(catcher, { x: 2, z: -1, yaw: Math.PI / 2 }, 'stow')
  // Local +X is now field +Z. The tray occupies the first 14 cm of this ray.
  const ray = { link: 'tray', from: [0, 0, 0], to: [1, 0, 0] } as const
  const bank = new Instruments(
    {
      blocked: { ...ray, type: 'range' },
      clear: { ...ray, type: 'range', ignoreSelf: true },
      short: { ...ray, type: 'beam', ignoreSelf: true, to: [0.55, 0, 0] },
    },
    { framePeriod: world.dt, latency: 0 },
  )
  const id = world.add('ball', { position: [2, 0.25, 0.25] })
  robot.follow([0.3])
  const before = bank.sample(world, robot)!.values
  expect(before.blocked).toBe(0)
  expect(before.clear).toBeCloseTo(0.8 - 0.06, 8)
  expect(before.short).toBeFalse()
  world.step()
  const after = bank.sample(world, robot)!.values
  const dy = world.get(id)!.position[1] - 0.25
  expect(after.clear).toBeCloseTo(0.5 - Math.sqrt(0.06 ** 2 - dy ** 2), 6)
  expect(after.short).toBeTrue()
  expect(before.short).toBeFalse()
})

test('a nearer field surface masks a ball, and a raised gate reveals it', () => {
  const gate: Pose = { position: [0.8, 1, 0], rotation: turn([0, 1, 0], Math.PI / 2) }
  const world = open({
    pieces: { ball },
    fixtures: [
      {
        id: 'gate',
        at: gate.position,
        rotation: gate.rotation,
        moving: true,
        parts: [{ at: [0, 0, 0.1], shape: { type: 'box', half: [0.15, 0.2, 0.02] } }],
      },
    ],
  })
  const robot = world.addRobot(catcher, origin, 'stow')
  const range = new Instruments(
    { front: { type: 'range', from: [0.5, 1, 0], to: [2, 1, 0] } },
    { framePeriod: world.dt, latency: 0 },
  )
  const id = world.add('ball', { position: [1.5, 1, 0] })
  // The commanded pose cannot reveal the ball before the gate actually moves.
  world.move('gate', { ...gate, position: [0.8, 1.5, 0] })
  expect(range.sample(world, robot)!.values.front).toBeCloseTo(0.8 + 0.1 - 0.02 - 0.5, 8)
  world.step()
  expect(range.sample(world, robot)!.values.front).toBeCloseTo(1 - 0.06, 5)
  world.remove(id)
  world.step()
  expect(range.sample(world, robot)!.values.front).toBeNull()
})

test('beam thickness, finite endpoints and a ring opening use the actual solid', () => {
  const ring: PieceSpec = {
    ...ball,
    body: [{ shape: { type: 'torus', radius: 0.14, tube: 0.025 } }],
  }
  const world = open({ pieces: { ring } })
  const robot = world.addRobot(catcher, origin, 'stow')
  world.add('ring', { position: [1, 1, 0] })
  const ray = (x: number) => ({ from: [x, 1.2, 0], to: [x, 0.8, 0] }) as const
  const bank = new Instruments(
    {
      hole: { type: 'beam', ...ray(1) },
      tube: { type: 'range', ...ray(1.14) },
      short: { type: 'beam', ...ray(1.14), to: [1.14, 1.026, 0] },
      edge: { type: 'beam', ...ray(1.167), radius: 0.003 },
      thin: { type: 'beam', ...ray(1.167) },
    },
    { latency: 0 },
  )
  const read = bank.sample(world, robot)!.values
  expect(read.hole).toBeFalse()
  expect(read.tube).toBeCloseTo(0.175, 8)
  expect(read.short).toBeFalse()
  expect(read.edge).toBeTrue()
  expect(read.thin).toBeFalse()
})

test('a beam needs extra clearance to release after the robot passes a fixed post', () => {
  const world = open({
    pieces: {},
    fixtures: [
      {
        id: 'post',
        at: [0.8, 0.5, 0],
        parts: [{ shape: { type: 'cylinder', radius: 0.06, halfHeight: 0.1 } }],
      },
    ],
  })
  const robot = world.addRobot(catcher, origin, 'stow')
  const bank = new Instruments(
    {
      front: {
        type: 'beam',
        from: [0.5, 0.5, 0],
        to: [1, 0.5, 0],
        radius: 0.002,
        hysteresis: 0.004,
      },
    },
    { framePeriod: world.dt, latency: 0 },
  )
  function pass(z: number) {
    robot.drive({ ...origin, z })
    world.step()
    return bank.sample(world, robot)!.values.front
  }
  expect([0.065, 0.061, 0.065, 0.067].map(pass)).toEqual([false, true, true, false])
})

test('switches latch at capture even with three frames in flight, and reset clears the latches', () => {
  const world = open()
  const robot = world.addRobot(
    {
      ...catcher,
      joints: [
        ...catcher.joints,
        {
          ...catcher.joints[0],
          id: 'return',
          min: -0.7,
          follows: { joint: 'tray', ratio: -2, offset: 0.1 },
        },
      ],
    },
    origin,
    [0.304],
  )
  const bank = new Instruments(
    {
      position: { type: 'encoder', joint: 'tray', resolution: 0.01 },
      follower: { type: 'encoder', joint: 'return' },
      out: { type: 'limit', joint: 'tray', side: 'max', at: 0.3, hysteresis: 0.02 },
      home: { type: 'limit', joint: 'tray', side: 'min', at: 0.01, hysteresis: 0.02 },
    },
    { framePeriod: world.dt, latency: 3 * world.dt },
  )
  const read = () => bank.sample(world, robot)?.values
  function move(q: number) {
    robot.follow([q])
    world.step()
    return read()
  }
  expect(read()).toBeUndefined()
  expect(move(0.29)).toBeUndefined()
  expect(move(0.27)).toBeUndefined()
  const first = move(0.005)!
  expect(first.position).toBeCloseTo(0.3, 12)
  expect(first.follower).toBeCloseTo(0.1 - 2 * 0.304, 12)
  expect(first.out).toBeTrue()
  expect(move(0.025)!.out).toBeTrue()
  expect(move(0.035)!.out).toBeFalse()
  expect(move(0.31)!.home).toBeTrue()
  expect(move(0.29)!.home).toBeTrue()
  expect(move(0.29)!.home).toBeFalse()
  bank.reset()
  expect(read()).toBeUndefined()
  world.advance(3 * world.dt)
  expect(read()!.out).toBeFalse()
})

test('seeded noise belongs to a named channel and tick, independent of polling and other sensors', () => {
  const world = open()
  const robot = world.addRobot(catcher, origin, 'stow')
  const timing = { framePeriod: world.dt, latency: 0, seed: 51 }
  const single = new Instruments({ heading: panel.heading }, timing)
  const several = new Instruments(panel, timing)
  const changed = new Instruments(panel, { ...timing, seed: 52 })
  const seen = new Set<number>()
  for (let i = 0; i < 24; i++) {
    const sample = single.sample(world, robot)!
    expect(single.sample(world, robot)).toBe(sample)
    const value = sample.values.heading
    expect(Math.abs(value)).toBeLessThanOrEqual(0.004)
    expect(value).toBe(several.sample(world, robot)!.values.heading)
    expect(value).not.toBe(changed.sample(world, robot)!.values.heading)
    seen.add(value)
    world.step()
  }
  expect(seen.size).toBe(24)
})

test('bad timing, geometry and hardware names fail without publishing a partial reading', () => {
  expect(() => new Instruments(panel, { framePeriod: 0 })).toThrow()
  expect(() => new Instruments(panel, { latency: -1 })).toThrow()
  expect(() => new Instruments({ g: { type: 'gyro', noise: NaN } })).toThrow()
  expect(() => new Instruments({ b: { ...panel.throat, to: panel.throat.from } })).toThrow()
  expect(() => new Instruments({ b: { ...panel.throat, hysteresis: -1 } })).toThrow()
  const world = open()
  const robot = world.addRobot(catcher, origin, 'stow')
  const other = world.addRobot(catcher, { ...origin, z: 2 }, 'stow')
  const bank = new Instruments(panel)
  bank.sample(world, robot)
  expect(() => bank.sample(world, other)).toThrow(/Reset/)
  bank.reset()
  expect(bank.sample(world, other)).toBeUndefined()
  const broken = new Instruments({ ...panel, unknown: { type: 'encoder', joint: 'lift' } })
  expect(() => broken.sample(world, robot)).toThrow(/no joint lift/)
  expect(() => broken.sample(world, robot)).toThrow(/no joint lift/)
})
