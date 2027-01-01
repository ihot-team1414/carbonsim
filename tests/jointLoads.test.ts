import { expect, test } from 'bun:test'
import { defaultBattery, powertrain } from '../shared/physics/powertrain'
import {
  emptyField,
  gravity,
  loadPhysics,
  mechanismOf,
  RigidWorld,
  Track,
  turn,
} from '../shared/physics/rigid'
import { add, dot, multiply, rotate, type Pose } from '../shared/physics/rigid/math'
import { mounted, solveLinks, type Joint, type RobotSpec, type Vec3 } from '../shared/robot'
import {
  contactLoads,
  jointLoads,
  jointLoadTrace,
  recordedJointLoadTrace,
  type JointLoadModel,
} from '../shared/robot/jointLoads'
import { makePrototype } from '../shared/robot/prototype'
import { rate, sequence, Trial } from '../shared/trial'
import { team2910 } from '../src/2023/robots/team2910'
import { flexibleAtoll } from '../src/2025/robots/atollFlex'
import { experiment } from '../src/bench/experiment'
import { seasonPieces } from '../src/bench/pieces'
import { describe, toFragment } from '../src/bench/setup'
import { inspectTrial, readTrial } from '../tools/check-trial'

const origin: Vec3 = [0, 0, 0]
const lift: Joint = {
  id: 'lift',
  type: 'prismatic',
  origin,
  axis: [0, 1, 0],
  min: 0,
  max: 1,
  rate: 2,
  acceleration: 6,
}
const pivot: Joint = {
  id: 'arm',
  type: 'revolute',
  origin,
  axis: [0, 0, 1],
  min: -Math.PI,
  max: Math.PI,
  rate: 6,
  acceleration: 18,
}
const rig = (...joints: Joint[]): RobotSpec => ({
  id: 'test',
  name: 'Load test',
  team: 0,
  credit: { url: '', terms: '' },
  half: 0.4,
  mass: 50,
  joints,
  colliders: [],
  rollers: [],
  pockets: [],
  poses: {},
  handles: {},
})
const carriage = { link: 'lift', mass: 8, at: origin }
const motor = { motor: 'neo', ratio: 8, efficiency: 0.85 } as const

test('a contact opposes its moment arm on every parent, including a coupled slide', () => {
  const robot = rig(
    lift,
    { ...lift, id: 'stage', parent: 'lift', follows: { joint: 'lift', ratio: 0.5 } },
    { ...pivot, parent: 'stage', origin: [0.1, 0, 0] },
  )
  const model = { moving: robot.joints.map(({ id }) => ({ link: id, at: origin, mass: 0 })) }
  const q = [0.2, 0]
  // A downward 40 N load at 0.4 m demands +16 N·m. The supplied
  // anticlockwise couple helps by 2 N·m. Only the force loads the slide.
  const contact = { link: 'arm', at: [0.5, 0.3, 0], force: [0, -40, 0], torque: [0, 0, 2] } as const
  const [slide, angle] = jointLoads(robot, model, { q, contacts: [contact] }).joints
  expect(slide.contact).toBeCloseTo(60, 10)
  expect(slide.effort).toBeCloseTo(60, 10)
  expect(angle.contact).toBeCloseTo(14, 10)
  expect(angle.effort).toBeCloseTo(14, 10)
  const pair = jointLoads(robot, model, {
    q,
    contacts: [
      { ...contact, torque: origin },
      { link: 'arm', at: [0.2, 0.3, 0], force: [0, 40, 0] },
      { link: 'base', at: [0, 0, 0], force: [42, 73, 0] },
    ],
  })
  expect(pair.joints[0].contact).toBe(0)
  expect(pair.joints[1].contact).toBeCloseTo(12, 10)
  expect(() =>
    jointLoads(robot, model, { q, contacts: [{ ...contact, link: 'missing' }] }),
  ).toThrow(/Unknown contact/)
  expect(() =>
    jointLoads(robot, model, { q, contacts: [{ ...contact, force: [0, NaN, 0] }] }),
  ).toThrow(/finite/)
})

test('recorded contact loads use world coordinates, the actual parent pivot and the ending tick', () => {
  const robot = rig(pivot)
  const model = { moving: [{ link: 'arm', at: origin, mass: 0 }] }
  const rotation = turn([0, 1, 0], Math.PI / 2)
  const frame = {
    joints: [0],
    links: {
      base: { position: [2, 0, 1], rotation },
      arm: { position: [2, 0, 0.99], rotation },
    },
  } as const
  const frames = [
    frame,
    { ...frame, contacts: [{ link: 'arm', at: [2, 0, 0.5], force: [0, -10, 0] } as const] },
    frame,
  ]
  const trace = recordedJointLoadTrace(robot, model, frames, 1 / 120)
  expect(trace.samples[0].joints[0].contact).toBe(0)
  expect(trace.samples[1].joints[0].contact).toBeCloseTo(5, 10)
  expect(trace.samples[2].joints[0].contact).toBe(0)
  expect(trace.summary.joints[0].peakContact).toBeCloseTo(5, 10)
  expect(trace.summary.joints[0].contactTime).toBe(1 / 120)
})

test('the high Reef grip supports the ball once at rest and replays the same link reaction', async () => {
  await loadPhysics()
  const setup = await readTrial('atoll-algae-high')
  const rig = experiment(setup.place, setup.robot.spec, seasonPieces, setup.sample)
  const trial = new Trial(rig, setup.start, setup.run!)
  try {
    trial.rewind(trial.length / rate)
    const { robot } = trial
    expect(robot.held).toHaveLength(1)
    expect(robot.gripLoads).toHaveLength(1)
    const ball = robot.held[0]
    const weight = rig.pieces[ball.kind].mass * gravity
    const loads = contactLoads(robot, 1 / rate)
    expect(loads.reduce((sum, p) => sum + p.force[1], 0)).toBeCloseTo(-weight, 1)
    const { links } = mechanismOf(robot.spec)
    const { samples } = recordedJointLoadTrace(
      robot.spec,
      { moving: robot.spec.balance!.moving! },
      [
        {
          joints: robot.joints,
          links: Object.fromEntries(links.map((name) => [name, robot.link(name)])),
          contacts: loads,
        },
      ],
      1 / rate,
    )
    expect(samples[0].joints[0].contact).toBeCloseTo(weight, 1)
    trial.rewind(0)
    expect(trial.robot.gripLoads).toHaveLength(0)
    trial.rewind(trial.length / rate)
    expect(contactLoads(trial.robot, 1 / rate)).toEqual(loads)
  } finally {
    trial.free()
  }
}, 100000)

test('uniform bar, tip payload and torsion spring match static moment and parallel-axis inertia', () => {
  const length = 0.9,
    mass = 4,
    tip = 1.25
  const centerI = (mass * length ** 2) / 12
  const model: JointLoadModel = {
    moving: [{ link: 'arm', mass, at: [length / 2, 0, 0], inertia: [0, centerI, centerI] }],
    payloads: [{ link: 'arm', mass: tip, at: [length, 0, 0], inertia: [0.01, 0.01, 0.01] }],
    springs: { arm: { stiffness: 8, rest: 0.4, preload: 2.1 } },
  }
  const robot = rig(pivot)
  const {
    joints: [arm],
    feasible,
  } = jointLoads(robot, model, { q: [0], speed: [3], acceleration: [2.5] })
  const weight = gravity * length * (mass / 2 + tip)
  const torque = 2.5 * ((mass * length ** 2) / 3 + tip * length ** 2 + 0.01)
  expect(arm.unit).toBe('N·m')
  expect(arm.gravity).toBeCloseTo(weight, 10)
  expect(arm.inertia).toBeCloseTo(torque, 10)
  expect(arm.spring).toBeCloseTo(5.3, 10)
  expect(arm.effort).toBeCloseTo(weight + torque - 5.3, 10)
  expect(arm.watts).toBeCloseTo(arm.effort * 3, 10)
  expect(feasible).toBeNull()
  expect(jointLoads(robot, model, { q: [Math.PI / 2] }).joints[0].gravity).toBeCloseTo(0, 10)
  expect(jointLoads(robot, model, { q: [Math.PI] }).joints[0].gravity).toBeCloseTo(-weight, 10)
})

test('a two-part tackle halves drum torque, doubles cable speed and preserves signed power', () => {
  const model: JointLoadModel = {
    moving: [carriage],
    payloads: [{ link: 'lift', mass: 0.5, at: [0.3, 0.1, 0] }],
    springs: { lift: { stiffness: 30, rest: 0.7, preload: 3 } },
    drives: { lift: { ...motor, drumRadius: 0.02, reeving: 2 } },
  }
  for (const speed of [0.25, 0, -0.25]) {
    const {
      joints: [load],
      power,
    } = jointLoads(rig(lift), model, { q: [0.4], speed: [speed], acceleration: [2] })
    const force = 8.5 * (gravity + 2) - (3 + 30 * 0.3)
    const expected = powertrain([{ ...motor, speed: speed * 100, torque: force * 0.01 }])
    expect(load.effort).toBeCloseTo(force, 10)
    expect(load.unit).toBe('N')
    expect(load.motor!.speed).toBeCloseTo(100 * speed, 10)
    expect(load.motor!.torque).toBeCloseTo(force * 0.01, 10)
    expect(load.motor!.rpm).toBeCloseTo((100 * speed * motor.ratio * 30) / Math.PI, 8)
    expect(load.motor!.outputWatts).toBeCloseTo(force * speed, 10)
    expect(load.motor!.current).toBeCloseTo(expected.loads[0].current, 10)
    expect(power!.busVolts).toBeCloseTo(expected.busVolts, 10)
    if (!speed) expect(load.motor!.copperWatts).toBeGreaterThan(0)
  }
})

test('cascaded stages, inverted counterweight and offset follower springs reflect to the single actuator', () => {
  const robot = rig(
    lift,
    { ...lift, id: 'second', parent: 'lift', follows: { joint: 'lift', ratio: 1 } },
    {
      ...lift,
      id: 'tool',
      parent: 'second',
      follows: { joint: 'second', ratio: 0.5, offset: 0.1 },
    },
    { ...lift, id: 'counter', follows: { joint: 'tool', ratio: -2, offset: 1.2 } },
  )
  const model: JointLoadModel = {
    moving: robot.joints.map((j, i) => ({ link: j.id, at: origin, mass: [2, 3, 4, 5][i] })),
    payloads: [{ link: 'tool', mass: 1, at: origin }],
    springs: { tool: { stiffness: 50, rest: 0.6 }, counter: { stiffness: 20, rest: 1 } },
  }
  const { joints } = jointLoads(robot, model, { q: [0.3], acceleration: [3] })
  // Velocities in units of lift speed are 1, 2, 2.5 and -1.
  expect(joints).toHaveLength(1)
  expect(joints[0].gravity).toBeCloseTo(gravity * (2 + 3 * 2 + 5 * 2.5 - 5), 10)
  expect(joints[0].inertia).toBeCloseTo(3 * (2 + 3 * 4 + 5 * 2.5 ** 2 + 5), 10)
  expect(joints[0].spring).toBeCloseTo(0.5 * 50 * (0.6 - 0.25) - 20 * (1 - 0.7), 10)
})

test('telescoping arm includes radial acceleration and Coriolis torque in the rotating frame', () => {
  const robot = rig(pivot, { ...lift, parent: 'arm', origin: [0.3, 0, 0], axis: [1, 0, 0] })
  const model = { moving: [{ link: 'arm', at: origin, mass: 0 }, carriage] }
  const angle = -0.21,
    r = 0.8,
    omega = 1.8,
    speed = 0.4,
    alpha = -0.5,
    acceleration = 1
  const {
    joints: [arm, slide],
  } = jointLoads(robot, model, {
    q: [angle, r - 0.3],
    speed: [omega, speed],
    acceleration: [alpha, acceleration],
  })
  expect(arm.inertia).toBeCloseTo(8 * (r ** 2 * alpha + 2 * r * omega * speed), 10)
  expect(arm.gravity).toBeCloseTo(8 * gravity * r * Math.cos(angle), 10)
  expect(slide.inertia).toBeCloseTo(8 * (acceleration - r * omega ** 2), 10)
  expect(slide.gravity).toBeCloseTo(8 * gravity * Math.sin(angle), 10)
})

test('rotated principal axes produce the rigid body gyroscopic moment on a turning chassis', () => {
  const model: JointLoadModel = {
    moving: [
      {
        link: 'arm',
        at: origin,
        mass: 5,
        inertia: [2, 3, 4],
        rotation: turn([0, 0, 1], Math.PI / 2),
      },
    ],
  }
  const load = jointLoads(rig(pivot), model, {
    q: [0],
    baseOmega: [2, 3, 0],
    baseAlpha: [0, 0, 1.5],
    acceleration: [1],
  }).joints[0]
  // In chassis axes I = diag(3,2,4). Torque along Z = Iz αz + (Iy - Ix) ωx ωy.
  expect(load.effort).toBeCloseTo(4 * 2.5 + (2 - 3) * 2 * 3, 10)
  const rail = rig({ ...lift, axis: [0.6, 0.8, 0] })
  const tilted = jointLoads(
    rail,
    { moving: [carriage], gravity: [-3, -9, 0] },
    { q: [0.5], baseAcceleration: [2, 1, 0] },
  )
  expect(tilted.joints[0].effort).toBeCloseTo(8 * (0.6 * 5 + 0.8 * 10), 10)
})

test('a pitching arm on a turning turret agrees with the two-coordinate energy equations', () => {
  const turret = { ...pivot, id: 'turret', axis: [0, 1, 0] as Vec3 }
  const robot = rig(turret, { ...pivot, parent: 'turret' })
  const r = 0.6,
    mass = 3
  const inertia: Vec3 = [0.02, 0.09, 0.1]
  const model: JointLoadModel = {
    moving: [
      { link: 'turret', mass: 0, at: origin },
      { link: 'arm', mass, at: [r, 0, 0], inertia },
    ],
  }
  const pitch = 0.43,
    yawRate = -1.5,
    pitchRate = 0.8,
    yawAccel = 0.23,
    pitchAccel = -2.2
  const {
    joints: [yaw, arm],
  } = jointLoads(robot, model, {
    q: [-0.9, pitch],
    speed: [yawRate, pitchRate],
    acceleration: [yawAccel, pitchAccel],
  })
  // K = (H(pitch) * yawRate² + (mr² + Iz) * pitchRate²) / 2.
  const [ix, iy, iz] = inertia
  const mr2 = mass * r ** 2
  const h = ix * Math.sin(pitch) ** 2 + (mr2 + iy) * Math.cos(pitch) ** 2
  const dh = (ix - iy - mr2) * Math.sin(2 * pitch)
  expect(yaw.effort).toBeCloseTo(h * yawAccel + dh * yawRate * pitchRate, 10)
  expect(arm.effort).toBeCloseTo(
    (mr2 + iz) * pitchAccel - 0.5 * dh * yawRate ** 2 + mass * gravity * r * Math.cos(pitch),
    10,
  )
})

test('a real 2910 motion matches the potential gradient from the independent rendering kinematics', () => {
  const { poses, joints, pockets } = team2910
  const moving = joints.map((j, i) => ({ link: j.id, mass: i + 1, at: [0.13, -0.08, 0] as Vec3 }))
  const pocket = pockets.find((p) => p.piece === 'cone')!
  const payloads = [{ link: pocket.link, at: pocket.at, mass: 0.65 }]
  const positions = mechanismOf(team2910).trace(poses['ground:cone'], [poses['high:cone']], 1 / 120)
  const { samples } = jointLoadTrace(team2910, { moving, payloads }, positions, 1 / 120)
  const potential = (q: number[]) => {
    const links = solveLinks(team2910, q)
    return [...moving, ...payloads].reduce(
      (sum, b) => sum + b.mass * gravity * mounted(links, b).position.y,
      0,
    )
  }
  expect(samples.length).toBeGreaterThan(50)
  for (let step = 1; step < samples.length - 1; step += 7) {
    for (const [i, load] of samples[step].joints.entries()) {
      const h = 1e-5
      const energy = (delta: number) =>
        potential(positions[step].map((q, j) => (i === j ? q + delta : q)))
      expect(load.gravity).toBeCloseTo((energy(h) - energy(-h)) / (2 * h), 6)
    }
  }
})

test('quadratic recorded motion recovers derivatives even at endpoints and retains the actual speed', () => {
  const robot = rig(lift)
  const dt = 0.1
  const q = Array.from({ length: 5 }, (_, i) => [0.1 + 0.4 * i * dt + 2.1 * (i * dt) ** 2])
  const { samples, summary } = jointLoadTrace(robot, { moving: [carriage] }, q, dt)
  for (const {
    time,
    joints: [j],
  } of samples) {
    expect(j.speed).toBeCloseTo(0.4 + 4.2 * time, 10)
    expect(j.acceleration).toBeCloseTo(4.2, 10)
    expect(j.effort).toBeCloseTo(8 * (gravity + 4.2), 10)
  }
  expect(summary.joints[0].speedExceeded).toBe(true)
  expect(summary.joints[0].peakSpeed).toBeCloseTo(2.08, 10)
  expect(summary.joints[0].speedTime).toBeCloseTo(0.4, 10)
  expect(summary.feasible).toBeNull()
  const hold = jointLoadTrace(robot, { moving: [carriage] }, [[0.5]], dt)
  expect(hold.samples[0].joints[0].effort).toBeCloseTo(8 * gravity, 10)
  expect(hold.summary.duration).toBe(0)
})

async function prototypeMove(spec: RobotSpec, steps: number) {
  await loadPhysics()
  const world = new RigidWorld({ ...emptyField, pieces: {} })
  const track = new Track()
  try {
    const robot = world.addRobot(spec, { x: 0, z: 0, yaw: 0 }, 'floor')
    track.record(world)
    robot.aim('shoot', true)
    for (let i = 0; i < steps; i++) {
      world.step()
      track.record(world)
    }
    expect(robot.arrived).toBeTrue()
    const { dt } = world
    const history = Array.from({ length: steps + 1 }, (_, i) => track.robot(robot.id, i * dt))
    const model: JointLoadModel = {
      moving: [carriage, { link: 'arm', at: origin, mass: 0 }],
      payloads: [{ link: 'arm', at: spec.pockets[0].at, mass: 1 }],
    }
    return { dt, history, model }
  } finally {
    world.free()
  }
}

test('encoder-only dynamics match an independently recorded rigid prototype, including stops', async () => {
  const spec = { ...makePrototype(), flex: undefined }
  const { dt, history, model } = await prototypeMove(spec, 160)
  const [x, y] = spec.pockets[0].at
  const { samples } = jointLoadTrace(
    spec,
    model,
    history.map((s) => s.joints),
    dt,
  )
  expect(samples[15].joints[0].acceleration).toBeCloseTo(5, 3)
  expect(samples[15].joints[0].effort).toBeGreaterThan(9 * (gravity + 4))
  // Differentiate the absolute pocket height recorded by the simulator,
  // independently of the Newton–Euler recursion.
  const height = (i: number) => {
    const { position, rotation } = history[i].links.arm
    const [, , qz, qw] = rotation
    return position[1] + 2 * qw * qz * x + (1 - 2 * qz * qz) * y
  }
  for (const i of [12, 50, 95, 155]) {
    const [lift, arm] = samples[i].joints
    const a = (height(i - 1) + height(i + 1) - 2 * height(i)) / dt ** 2
    expect(lift.effort).toBeCloseTo(8 * (gravity + lift.acceleration) + gravity + a, 3)
    expect(arm.gravity).toBeCloseTo(gravity * (x * Math.cos(arm.q) - y * Math.sin(arm.q)), 8)
  }
  expect(samples.at(-1)!.joints[0].effort).toBeCloseTo(9 * gravity, 8)
})

test('the sprung prototype carries the actual pocket about the driven pivot as it moves and settles', async () => {
  const spec = makePrototype()
  const { dt, history, model } = await prototypeMove(spec, 260)
  const [x, y] = spec.pockets[0].at
  const [px, py] = spec.joints[1].origin
  const inertia = 0.02
  model.payloads = [{ ...model.payloads![0], inertia: [inertia, inertia, inertia] }]
  const { samples } = recordedJointLoadTrace(spec, model, history, dt)
  const rigid = jointLoadTrace(
    spec,
    model,
    history.map((s) => s.joints),
    dt,
  )
  const pocket = history.map(({ links }) => {
    const {
      position,
      rotation: [, , z, w],
    } = links.arm
    const angle = 2 * Math.atan2(z, w)
    return [
      position[0] + x * Math.cos(angle) - y * Math.sin(angle),
      position[1] + x * Math.sin(angle) + y * Math.cos(angle),
      angle,
      links.lift.position[1],
    ]
  })
  for (const i of [1, 12, 50, 95, 110, 125, 155]) {
    const [lift, arm] = samples[i].joints
    const [cx, cy, , height] = pocket[i]
    const [ax, ay, alpha, heave] = pocket[i].map(
      (p, k) => (pocket[i - 1][k] + pocket[i + 1][k] - 2 * p) / dt ** 2,
    )
    expect(lift.effort).toBeCloseTo(8 * (gravity + heave) + gravity + ay, 8)
    expect(arm.gravity).toBeCloseTo(gravity * (cx - px), 10)
    expect(arm.inertia).toBeCloseTo((cx - px) * ay - (cy - height - py) * ax + inertia * alpha, 8)
    expect(arm.speed).toBe(rigid.samples[i].joints[1].speed)
  }
  expect(samples[12].joints[0].effort - rigid.samples[12].joints[0].effort).toBeGreaterThan(0.3)
  // The encoders have stopped, but the mount has not.
  expect(samples[125].joints[1].speed).toBe(0)
  expect(Math.abs(samples[125].joints[1].inertia)).toBeGreaterThan(0.1)
  expect(samples.at(-1)!.joints[0].effort).toBeCloseTo(9 * gravity, 8)
})

test('a tilted rail on an accelerating base projects world gravity and preserves encoder power', () => {
  const spec = rig(lift)
  const mechanism = mechanismOf(spec)
  const pitch = 0.6,
    roll = -0.3,
    dt = 0.05
  const model: JointLoadModel = {
    moving: [carriage],
    drives: { lift: { ...motor, drumRadius: 0.02 } },
    springs: { lift: { stiffness: 25, rest: 0.4 } },
  }
  const frames = Array.from({ length: 5 }, (_, i) => {
    const t = i * dt
    const joints = [0.2 + 0.4 * t + t * t]
    const [base, lift] = mechanism.solve(
      { x: 1.5 * t * t, y: -0.5 * t * t, z: 2 * t * t, yaw: Math.PI / 2, pitch, roll },
      joints,
    )
    return { joints, links: { base, lift } }
  })
  const { samples } = recordedJointLoadTrace(spec, model, frames, dt)
  // The rail is +Y rotated by roll, pitch, then simulator yaw (+X to +Z).
  const vertical = Math.cos(pitch) * Math.cos(roll)
  const along = -3 * Math.sin(roll) - vertical - 4 * Math.sin(pitch) * Math.cos(roll)
  for (const {
    time,
    joints: [load],
  } of samples) {
    expect(load.gravity).toBeCloseTo(8 * gravity * vertical, 10)
    expect(load.inertia).toBeCloseTo(8 * (along + 2), 10)
    expect(load.spring).toBeCloseTo(25 * (0.4 - load.q), 10)
    expect(load.motor!.outputWatts).toBeCloseTo(load.effort * (0.4 + 2 * time), 10)
  }
  const hold = recordedJointLoadTrace(spec, model, [frames[2]], dt).samples[0].joints[0]
  expect(hold.gravity).toBeCloseTo(8 * gravity * vertical, 10)
  expect(hold.inertia).toBe(0)
  expect(hold.speed).toBe(0)
})

test('a turning base produces angular acceleration and gyroscopic torque across quaternion sign changes', () => {
  const model: JointLoadModel = {
    moving: [
      {
        link: 'arm',
        mass: 5,
        at: origin,
        inertia: [2, 3, 4],
        rotation: turn([0, 0, 1], Math.PI / 2),
      },
    ],
  }
  const dt = 0.09,
    ramp = 0.75
  // Start off-axis so the world and body rotation vectors are different.
  const start = turn([0, 1, 0], 0.64)
  const frames = Array.from({ length: 6 }, (_, i) => {
    const t = i * dt
    const angle = Math.PI - 0.3 + 7 * (t + (ramp * t * t) / 2)
    const rotation = multiply(start, turn([2 / 7, 3 / 7, 6 / 7], angle + (i % 2) * 2 * Math.PI))
    const pose = { position: origin, rotation }
    return { joints: [0], links: { base: pose, arm: pose } }
  })
  const { samples } = recordedJointLoadTrace(rig(pivot), model, frames, dt)
  // In the turning frame I = diag(3,2,4) and ω = (2,3,6)(1 + ramp t).
  for (const {
    time,
    joints: [arm],
  } of samples) {
    expect(arm.inertia).toBeCloseTo(4 * 6 * ramp - 2 * 3 * (1 + ramp * time) ** 2, 10)
    expect(arm.watts).toBe(0)
  }
})

test('actual directional mount motion agrees with virtual work through Atoll parents and followers', () => {
  const spec = flexibleAtoll
  const mechanism = mechanismOf(spec)
  const moving = spec.balance!.moving!
  const dt = 1 / 120
  const joints = spec.poses.L4
  const chassis = { x: 0.5, z: -1, yaw: 0.7, pitch: -0.2, roll: 0.15 }
  const state = mechanism.start(chassis, joints)
  function frame(poses: Pose[]) {
    return { joints, links: Object.fromEntries(mechanism.links.map((id, i) => [id, poses[i]])) }
  }
  const before = frame(state.to)
  for (const link of ['jawRear', 'intake']) {
    const mount = before.links[link]
    mechanism.impulse(state, link, add(mount.position, [0.09, 0.04, 0]), [0.04, -0.025, 0.03])
  }
  mechanism.advance(state, dt)
  const center = frame(state.to)
  const offsets = mechanism.deflections(state)
  expect(offsets.find((d) => d.link === 'carriage')!.elastic).toBeGreaterThan(0)
  mechanism.advance(state, dt)
  const after = frame(state.to)
  const { samples } = recordedJointLoadTrace(spec, { moving }, [before, center, after], dt)
  const h = 1e-5
  // Perturb one encoder while keeping the measured local offsets fixed.
  // Evaluate point work directly, independently of wrench propagation.
  for (const [i, load] of samples[1].joints.entries()) {
    const shift = (delta: number) =>
      frame(
        mechanism.solve(
          chassis,
          joints.map((q, k) => (k === i ? q + delta : q)),
          offsets,
        ),
      )
    const plus = shift(h),
      minus = shift(-h)
    let weight = 0,
      inertial = 0
    for (const { link, at, mass } of moving) {
      const point = ({ links }: typeof center) =>
        add(links[link].position, rotate(links[link].rotation, at))
      const delta = add(point(plus), point(minus), -1)
      const second = add(add(point(before), point(after)), point(center), -2)
      weight += (mass * gravity * delta[1]) / (2 * h)
      inertial += (mass * dot(delta, second)) / (2 * h * dt ** 2)
    }
    expect(load.gravity).toBeCloseTo(weight, 7)
    expect(load.inertia).toBeCloseTo(inertial, 7)
  }
})

test('simultaneous drives share the sagging bus, and an omitted drive never passes silently', () => {
  const robot = rig(lift, { ...lift, id: 'other' })
  const moving = [carriage, { ...carriage, link: 'other' }]
  const drive = { ...motor, ratio: 5, drumRadius: 0.025 }
  const battery = { openVolts: 12.6, resistance: 0.25 }
  const motion = { q: [0.5, 0.5], speed: [1, 1] }
  const partial = jointLoads(robot, { moving, battery, drives: { other: drive } }, motion)
  expect(partial.power!.feasible).toBe(true)
  expect(partial.feasible).toBeNull()
  expect(partial.joints[0].motor).toBeUndefined()
  expect(partial.joints[1].motor!.feasible).toBe(true)
  const both = jointLoads(robot, { moving, battery, drives: { lift: drive, other: drive } }, motion)
  expect(both.feasible).toBe(false)
  expect(both.power!.overloaded).toBe(true)
  expect(both.joints[0].motor!.exceeded).toContain('source power')
  const limited = jointLoads(
    robot,
    { moving, drives: { other: { ...drive, currentLimit: 1 } } },
    motion,
  )
  expect(limited.feasible).toBe(false)
  // A known battery overload still rules out a move before motors are chosen.
  const source = jointLoads(robot, { moving, battery: { ...battery, otherWatts: 180 } }, motion)
  expect(source.power!.overloaded).toBeTrue()
  expect(source.feasible).toBeFalse()
})

test('malformed mass properties, drives, samples and unmodeled links fail before sizing', () => {
  const robot = rig(lift)
  const model = { moving: [carriage] }
  const run = (overrides: Partial<JointLoadModel>) =>
    jointLoads(robot, { ...model, ...overrides }, { q: [0] })
  expect(() => run({ moving: [] })).toThrow(/missing moving mass/i)
  expect(() => run({ moving: [{ ...carriage, mass: 51 }] })).toThrow(/exceeds/)
  expect(() => run({ moving: [{ ...carriage, mass: NaN }] })).toThrow(/mass/)
  expect(() => run({ payloads: [{ ...carriage, link: 'other' }] })).toThrow(/other/)
  expect(() => run({ payloads: [{ ...carriage, inertia: [1, 2, 8] }] })).toThrow(/inertia/)
  expect(() => run({ moving: [{ ...carriage, rotation: [0, 0, 0, 0] }] })).toThrow(/quaternion/)
  expect(() => run({ springs: { lift: { stiffness: -1, rest: 0.2 } } })).toThrow(/spring/)
  expect(() => run({ drives: { lift: motor } })).toThrow(/drumRadius/)
  expect(() => run({ drives: { lift: { ...motor, drumRadius: 0.1, reeving: 0 } } })).toThrow(
    /reeving/,
  )
  expect(() => run({ drives: { nonexistent: motor } })).toThrow(/nonexistent/)
  expect(() => jointLoads(robot, model, { q: [1.1] })).toThrow(/travel/)
  expect(() => jointLoads(robot, model, { q: [0], speed: [Infinity] })).toThrow(/speed/)
  expect(() => jointLoadTrace(robot, model, [[0]], 0)).toThrow(/dt/)
  expect(() => jointLoadTrace(robot, model, [[0], [1]], 1)).toThrow(/three/)
  expect(() => jointLoadTrace(robot, model, [[0], [], [0]], 1)).toThrow(/positions/)
  const [base, rail] = mechanismOf(robot).solve({ x: 0, z: 0, yaw: 0 }, [0])
  const frame = { joints: [0], links: { base, lift: rail } }
  const recorded = (links: Record<string, Pose>) =>
    recordedJointLoadTrace(robot, model, [{ ...frame, links }], 1)
  expect(() => recorded({ lift: rail })).toThrow(/links.base/)
  expect(() => recorded({ base })).toThrow(/links.lift/)
  expect(() => recorded({ base, lift: { ...rail, rotation: [0, 0, 0, 0] } })).toThrow(
    /unit quaternion/,
  )
  expect(() => recorded({ base, lift: { ...rail, position: [NaN, 0, 0] } })).toThrow(/position/)
  expect(() => recordedJointLoadTrace(robot, model, [frame, frame], 1)).toThrow(/three/)
  expect(() => recordedJointLoadTrace(robot, model, [frame], 0)).toThrow(/dt/)
  expect(() =>
    recordedJointLoadTrace(robot, model, [{ ...frame, swerve: [] }, frame, frame], 1),
  ).toThrow(/swerve.*frames\[1\]/)
})

const run = (args: string[], data?: unknown) =>
  Bun.spawnSync({
    cmd: [process.execPath, 'tools/kickoff/loads.ts', ...args],
    stdin: data ? Buffer.from(JSON.stringify(data)) : 'ignore',
  })

test('CLI example is editable, returns a signed trace, and distinguishes failure from bad input', () => {
  const example = run(['--example'])
  expect(example.exitCode, example.stderr.toString()).toBe(0)
  const input = JSON.parse(example.stdout.toString())
  const demo = run(['-', '--trace', '--fail'], input)
  expect(demo.exitCode, demo.stderr.toString()).toBe(0)
  const { samples, summary } = JSON.parse(demo.stdout.toString())
  expect(samples).toHaveLength(summary.frames)
  expect(summary.feasible).toBe(true)
  expect(summary.joints[0].peakEffort).toBeGreaterThan(100)
  const lift = summary.joints[0]
  const peak = samples.find((frame: { time: number }) => frame.time === lift.accelerationTime)
  expect(Math.abs(peak.joints[0].acceleration)).toBe(lift.peakAcceleration)
  expect(summary.joints[1].peakEffort).toBeGreaterThan(10)
  expect(samples.at(-1).joints[0].q).toBeCloseTo(makePrototype().poses.shoot[0], 6)
  input.model.drives.lift.ratio = 12
  const overspeed = run(['-', '--json', '--fail'], input)
  expect(overspeed.exitCode).toBe(1)
  const { summary: geared } = JSON.parse(overspeed.stdout.toString())
  expect(geared.joints[0].exceeded).toContain('voltage')
  expect(geared.joints[0].peakMotorAmps).toBeLessThan(summary.joints[0].peakMotorAmps)
  input.model.drives.lift.ratio = 7
  input.robot = makePrototype()
  delete input.poses
  input.positions = [
    [0.2, 0],
    [0.19, 0],
    [0.18, 0],
  ]
  input.model.drives.lift.currentLimit = 1
  const failed = run(['-', '--trace', '--fail'], input)
  expect(failed.exitCode, failed.stderr.toString()).toBe(1)
  const report = JSON.parse(failed.stdout.toString())
  expect(report.summary.firstFailure).toBe(0)
  expect(report.samples[0].joints[0].watts).toBeLessThan(0)
  expect(report.summary.joints[0].exceeded).toContain('stator current')
  input.model.drives.lift.drumRadius = 0
  const invalid = run(['-'], input)
  expect(invalid.exitCode).toBe(2)
  expect(invalid.stderr.toString()).toContain('drumRadius')
}, 30_000)

test('loads CLI reports grip and free contact loads with drive demand on the same ticks', () => {
  const missing = run(['--contacts'])
  expect(missing.exitCode).toBe(2)
  expect(missing.stderr.toString()).toContain('--contacts requires --trial')

  const result = run(['--trial', 'atoll-algae-high', '--trace', '--contacts', '--swerve'])
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  const { model, trial, summary, samples } = JSON.parse(result.stdout.toString())
  expect(model.payloads).toBeUndefined()
  expect(trial.contacts.piecePatches).toBeGreaterThan(0)
  expect(trial.contacts.gripTicks).toBeGreaterThan(120)
  expect(trial.contacts.unmeasuredClashTicks).toBe(0)
  expect(trial.contacts.flexibleGripTicks).toBe(0)
  expect(summary.swerve).toBeDefined()
  expect(summary.feasible).toBeNull()
  const lift = summary.joints[0]
  const peak = samples[Math.round(lift.contactTime * rate)].joints[0]
  expect(lift.peakContact).toBeGreaterThan(10)
  expect(Math.abs(peak.contact)).toBeCloseTo(lift.peakContact, 10)
  expect(peak.effort).toBeCloseTo(peak.gravity + peak.inertia + peak.contact - peak.spring, 9)
  expect(samples[0].joints[0].contact).toBe(0)
  expect(samples.at(-1).joints[0].contact).toBeCloseTo(1.012 * gravity, 1)
}, 100_000)

test('loads CLI preserves the command clock but measures every physics substep', async () => {
  const source = '?trial=atoll-spring-l2&sample=nominal&physicsRate=240'
  const setup = await readTrial(source)
  const result = run(['--trial', source, '--physics-rate', '480', '--contacts', '--json'])
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  const { dt, trial, summary } = JSON.parse(result.stdout.toString())
  expect(trial.sample.physicsRate).toBe(480)
  expect(dt).toBe(1 / 480)
  expect(summary.frames).toBe(1 + setup.run!.length * (480 / rate))
  expect(summary.duration).toBeCloseTo(setup.run!.length / rate, 10)
  expect(trial.contacts.piecePatches).toBeGreaterThan(0)
  expect(trial.contacts.gripTicks).toBe(0)
  const invalid = run(['--trial', source, '--physics-rate', '125'])
  expect(invalid.exitCode).toBe(2)
}, 100_000)

test('loads CLI replays a sampled bench run with its own balance masses and no inferred game piece', async () => {
  const source = '?trial=atoll-net&sample=typical&seed=37'
  const setup = await readTrial(source)
  const reference = await inspectTrial(setup)
  const flags = ['--trial', source]
  const example = run([...flags, '--example'])
  expect(example.exitCode, example.stderr.toString()).toBe(0)
  const input = JSON.parse(example.stdout.toString())
  expect(input.model.payloads).toBeUndefined()
  expect(input.model.moving[0].mass).not.toBe(setup.robot.spec.balance!.moving![0].mass)
  const result = run([...flags, '--trace', '--fail'])
  expect(result.exitCode, result.stderr.toString()).toBe(1)
  const report = JSON.parse(result.stdout.toString())
  expect(report.trial).toEqual({ hash: reference.hash, sample: setup.sample })
  expect(report.model).toEqual(input.model)
  expect(report.summary.feasible).toBeNull()
  expect(report.summary.frames).toBe(reference.steps + 1)
  expect(report.samples.at(-1).time).toBeCloseTo(reference.seconds, 12)
  // The intake encoder is parked throughout this move. Base motion and
  // deflection still require torque at its drive.
  const intake = report.summary.joints.findIndex((j: { id: string }) => j.id === 'intake')
  expect(report.summary.joints[intake].peakSpeed).toBeLessThan(0.3)
  expect(
    report.samples.some(
      (s: { joints: { inertia: number }[] }) => Math.abs(s.joints[intake].inertia) > 0.1,
    ),
  ).toBeTrue()
  input.model.drives = { arm: { ...motor, currentLimit: 1 } }
  const custom = run([...flags, '-', '--json', '--fail'], input)
  expect(custom.exitCode, custom.stderr.toString()).toBe(1)
  const { summary } = JSON.parse(custom.stdout.toString())
  expect(summary.feasible).toBeFalse()
  expect(summary.joints.find((j: { id: string }) => j.id === 'arm').exceeded).toContain(
    'stator current',
  )
  const invalid = run([...flags, '-'], { ...input, positions: [[0]] })
  expect(invalid.exitCode).toBe(2)
  expect(invalid.stderr.toString()).toContain('positions')
}, 30_000)

test('recorded prototype lift and swerve pass alone but exceed lift voltage together', async () => {
  const spec = makePrototype()
  const { run: motion, hold } = sequence(spec)
  hold(rate, 'shoot', { vx: 2 })
  hold(90, 'shoot')
  const source = async (robot: RobotSpec) => {
    const data = describe(
      {
        robot: { id: robot.id, loaded: true, look: 'shapes', from: 'file', spec: robot },
        piece: 'fuel',
        place: 'empty',
        invented: [],
        pose: 'floor',
        start: { robot: { x: 0, z: 0, yaw: 0 }, joints: robot.poses.floor, pieces: [] },
        run: motion,
      },
      true,
    )
    return '#' + (await toFragment(data))
  }
  const flags = ['--trial', await source(spec), '--trace', '--fail', '-']
  const { drives, battery } = JSON.parse(run(['--example']).stdout.toString()).model
  const moving = spec.balance!.moving!
  const hardware = { model: { moving, drives, battery } }
  const alone = run(flags, hardware)
  expect(alone.exitCode, alone.stderr.toString()).toBe(0)
  const joints = JSON.parse(alone.stdout.toString())
  expect(joints.summary.swerve).toBeUndefined()
  const wheels = run([...flags, '--swerve'], { model: { moving, battery } })
  expect(wheels.exitCode, wheels.stderr.toString()).toBe(1)
  const drive = JSON.parse(wheels.stdout.toString())
  expect(drive.summary.feasible).toBeNull()
  expect(drive.summary.swerve.exceeded).toEqual([])
  const combined = run([...flags, '--swerve'], hardware)
  // The simulated motors already live with this battery, so what they did is feasible.
  expect(combined.exitCode, combined.stderr.toString()).toBe(0)
  const { summary, samples, trial } = JSON.parse(combined.stdout.toString())
  expect(trial).toEqual(joints.trial)
  expect(samples).toHaveLength(motion.length + 1)
  expect(summary.minBusVolts).toBeWithin(9, 11.9)
  expect(summary.swerve.battery).toEqual(battery)
  expect(samples[0].power.swerve.watts).toBe(0)
  expect(samples.at(-1).power.swerve.watts).toBeLessThan(20)
  for (const [i, sample] of samples.entries()) {
    const { power } = sample
    const joint = joints.samples[i]
    expect(sample.joints[0].speed).toBe(joint.joints[0].speed)
    expect(sample.joints[0].motor.volts).toBe(joint.joints[0].motor.volts)
    expect(power.watts).toBeCloseTo(joint.power.watts + drive.samples[i].power.swerve.watts, 9)
    expect(power.busVolts).toBeCloseTo(
      battery.openVolts - battery.resistance * power.supplyAmps,
      10,
    )
  }
  const ideal = run([...flags, '--swerve'], {
    model: { moving, drives, battery: { ...battery, resistance: 0 } },
  })
  expect(ideal.exitCode, ideal.stderr.toString()).toBe(0)
  expect(JSON.parse(ideal.stdout.toString()).summary.minBusVolts).toBe(battery.openVolts)
  const legacy = await source({ ...spec, drivetrain: undefined })
  const old = run(['--trial', legacy, '--json', '--swerve'])
  expect(old.exitCode, old.stderr.toString()).toBe(0)
  const { swerve } = JSON.parse(old.stdout.toString()).summary
  expect(swerve.battery.resistance).toBe(defaultBattery.resistance)
  expect(swerve.peakWatts).toBeGreaterThan(0)
  expect(run(['--swerve']).exitCode).toBe(2)
}, 30_000)

test('sampled Atoll reports actual drive substeps and battery without changing the recording', async () => {
  const source = '?trial=atoll-l4&sample=typical&seed=37'
  const setup = await readTrial(source)
  await loadPhysics()
  const rig = experiment(setup.place, setup.robot.spec, seasonPieces, setup.sample)
  const trial = new Trial(rig, setup.start, setup.run)
  try {
    const watts = [0]
    let peak = 0
    while (
      trial.repeat((_, wheels) => {
        peak = Math.max(
          peak,
          wheels.reduce((sum, w) => sum + Math.max(0, w.volts * w.amps), 0),
        )
      })
    ) {
      watts.push(peak)
      peak = 0
    }
    const result = run(['--trial', source, '--trace', '--swerve'])
    expect(result.exitCode, result.stderr.toString()).toBe(0)
    const report = JSON.parse(result.stdout.toString())
    expect(report.trial.hash).toBe(trial.hash())
    const { openVolts, resistance } = trial.robot.spec.drivetrain!.hardware!.power!
    expect(report.summary.swerve.battery).toEqual({ openVolts, resistance })
    expect(openVolts).not.toBe(setup.robot.spec.drivetrain!.hardware!.power!.openVolts)
    expect(report.summary.swerve.peakWatts).toBeGreaterThan(0)
    expect(report.samples.map((s: { power: { watts: number } }) => s.power.watts)).toEqual(watts)
    expect(report.summary.feasible).toBeNull()
  } finally {
    trial.free()
  }
}, 30_000)
