import { afterEach, expect, test } from 'bun:test'
import { inverseYawInertia, stop } from '../../shared/physics'
import {
  loadPhysics,
  mechanismOf,
  RigidWorld,
  Simulation,
  Track,
  type Fixture,
  type PieceSpec,
  type RigidRobot,
} from '../../shared/physics/rigid'
import { add, conjugate, dot, length, relative, rotate } from '../../shared/physics/rigid/math'
import type { LinkFlex, RobotSpec, Vec3 } from '../../shared/robot'
import { makePrototype } from '../../shared/robot/prototype'
import { Instruments } from '../../shared/sim/instruments'
import { ground, reach, setback, robot as swift } from '../../src/2022/robot'
import { expectPose } from '../posed'

await loadPhysics()
const open: { free(): void }[] = []
afterEach(() => open.splice(0).forEach((world) => world.free()))
const origin = { x: 0, z: 0, yaw: 0 }
const forward = (vx: number) => ({ ...stop, vx })
const arena = { walls: { bounds: [-6, 6, -6, 6] as const }, pieces: {} }
const wall: Fixture = {
  id: 'wall',
  parts: [{ at: [1.35, 0.5, 0], shape: { type: 'box', half: [0.05, 0.5, 2] } }],
}
// Characterization values, not measurements of a competition robot.
const hood = {
  link: 'hood',
  mass: 3,
  center: [0.08, 0, 0],
  inertia: 0.12,
  stiffness: 22500,
  damping: 215,
  travel: 0.058,
  angularStiffness: 750,
  angularDamping: 9,
  angularTravel: 0.18,
} satisfies LinkFlex
const rigid: RobotSpec = { ...swift, flex: undefined }
const flexible: RobotSpec = { ...swift, flex: [hood] }
const dt = 1 / 120

test('a point impulse and a free couple excite the mount once and release no extra energy', () => {
  const mechanism = mechanismOf(flexible)
  for (const rate of [60, 120, 240]) {
    const h = 1 / rate
    const motion = mechanism.start(origin, swift.poses.intake)
    const center = motion.to[mechanism.indexOf('hood')].position
    const at = add(center, [0, 0, 0.1])
    mechanism.impulse(motion, 'hood', at, [-1.2, 0, 0], [0, 0, 0.08])
    const replay = structuredClone(motion)
    // J²/2m + |r × J + L|²/2I. Damping and implicit integration can dissipate it.
    let energy = 1.2 ** 2 / (2 * hood.mass) + (0.12 ** 2 + 0.08 ** 2) / (2 * hood.inertia)
    for (let i = 0; i < rate / 2; i++) {
      mechanism.advance(motion, h)
      mechanism.advance(replay, h)
      const [r] = mechanism.deflections(motion)
      if (!i) {
        const v = -1.2 / (hood.mass + h * hood.damping + h * h * hood.stiffness)
        expect(r.velocity[0]).toBeCloseTo(v, 12)
        expect(r.displacement[0]).toBeCloseTo(v * h, 12)
        expect(r.rotation[1]).toBeLessThan(0)
        expect(r.rotation[2]).toBeGreaterThan(0)
        expect(r.force[0]).toBeCloseTo(v * (h * hood.stiffness + hood.damping), 10)
      }
      expect(r.kinetic + r.elastic).toBeLessThanOrEqual(energy + 1e-13)
      energy = r.kinetic + r.elastic
    }
    expect(energy).toBeLessThan(1e-10)
    expect(replay).toEqual(motion)
  }
})

test('radial travel stops dissipate outward speed and can unload in the next tick', () => {
  const mechanism = mechanismOf(flexible)
  const motion = mechanism.start(origin, swift.poses.intake)
  mechanism.impulse(motion, 'hood', [reach, ground, 0], [80, -50, 60], [12, 7, -4])
  mechanism.advance(motion, dt)
  const [hit] = mechanism.deflections(motion)
  expect(length(...hit.displacement)).toBeCloseTo(hood.travel, 12)
  expect(length(...hit.rotation)).toBeCloseTo(hood.angularTravel, 12)
  expect(dot(hit.displacement, hit.velocity)).toBeCloseTo(0, 12)
  expect(dot(hit.rotation, hit.spin)).toBeCloseTo(0, 12)
  mechanism.advance(motion, dt)
  const [next] = mechanism.deflections(motion)
  expect(next.kinetic + next.elastic).toBeLessThan(hit.kinetic + hit.elastic)
  expect(length(...next.displacement)).toBeLessThan(hood.travel)
  expect(length(...next.rotation)).toBeLessThan(hood.angularTravel)
})

test('holding a load gives F/k and M/k, independent of the sample rate', () => {
  for (const rate of [60, 240]) {
    const mechanism = mechanismOf(flexible)
    const motion = mechanism.start(origin, swift.poses.intake)
    for (let i = 0; i < rate; i++) {
      const at = motion.to[mechanism.indexOf('hood')].position
      mechanism.impulse(motion, 'hood', at, [-90 / rate, 0, 0], [0, 0.9 / rate, 0])
      mechanism.advance(motion, 1 / rate)
    }
    const [steady] = mechanism.deflections(motion)
    expect(steady.displacement[0]).toBeCloseTo(-90 / hood.stiffness, 10)
    expect(steady.rotation[1]).toBeCloseTo(0.9 / hood.angularStiffness, 10)
    expect(steady.force[0]).toBeCloseTo(-90, 8)
    expect(steady.moment[1]).toBeCloseTo(0.9, 8)
  }
})

test('link accelerations include a constant turn, pitch, roll and a translating chassis', () => {
  const mechanism = mechanismOf(flexible)
  const trace = (
    move: (t: number) => Partial<{ x: number; pitch: number; roll: number; yaw: number }>,
    steps = 1,
  ) => {
    const motion = mechanism.start(origin, swift.poses.intake)
    for (let i = 1; i <= steps; i++) {
      motion.target = { ...origin, ...move(i * dt) }
      motion.due = 1
      mechanism.advance(motion, dt)
    }
    return mechanism.deflections(motion)[0]
  }
  expect(trace((t) => ({ x: t })).displacement[0]).toBeLessThan(0)
  expect(trace((t) => ({ pitch: t })).rotation[2]).toBeLessThan(0)
  expect(trace((t) => ({ roll: t })).rotation[0]).toBeLessThan(0)
  expect(trace((t) => ({ yaw: t })).rotation[1]).toBeGreaterThan(0) // positive sim yaw is about -Y
  expect(trace((t) => ({ x: t }), 120).elastic).toBeLessThan(1e-12)
  const turn = trace((t) => ({ yaw: 4 * t }), 120)
  const radial = hood.mass * (reach + hood.center[0]) * 4 ** 2
  expect(turn.force[0]).toBeCloseTo(radial, 1)
  expect(turn.displacement[0]).toBeCloseTo(radial / hood.stiffness, 5)
})

test('a child load bends both mounts and the replay, tread centre and shaft direction agree', () => {
  const design = { ...swift, flex: [hood, { ...hood, link: 'slide' }] }
  const mechanism = mechanismOf(design)
  const state = mechanism.start({ ...origin, yaw: Math.PI / 2 }, swift.poses.intake)
  const tip = state.to[mechanism.indexOf('hood')]
  mechanism.impulse(state, 'hood', add(tip.position, [0, 0, 0.2]), [0, 1, 0])
  mechanism.advance(state, dt)
  const readings = mechanism.deflections(state)
  expect(readings.every((r) => r.displacement[1] > 0 && r.rotation[2] > 0)).toBeTrue()
  const links = mechanism.solve(
    state.chassis,
    swift.poses.intake,
    readings.map(({ link, displacement, rotation }) => ({ link, displacement, rotation })),
  )
  expect(links).toEqual(state.to)
  const [roller] = swift.rollers
  const moved = links[mechanism.indexOf(roller.link)]
  const [shaft] = mechanism.rollers(state, dt)
  expect(moved.position[1] - ground).toBeGreaterThan(readings[0].displacement[1])
  expect(length(...shaft.axisVelocity)).toBeGreaterThan(0)
  const expected = add(moved.position, rotate(moved.rotation, roller.at))
  const axis = rotate(moved.rotation, roller.axis)
  for (let i = 0; i < 3; i++) {
    expect(shaft.center[i] + dt * shaft.velocity[i]).toBeCloseTo(expected[i], 12)
    expect(shaft.axis[i] + dt * shaft.axisVelocity[i]).toBeCloseTo(axis[i], 12)
  }
  expect(mechanism.solve(state.chassis, swift.poses.intake)).not.toEqual(links)
})

test('an off-axis load does the same virtual work at a twisted tip and in each mount', () => {
  const design = { ...swift, flex: [hood, { ...hood, link: 'slide' }] }
  const mechanism = mechanismOf(design)
  const q = swift.poses.upper
  const state = mechanism.start({ ...origin, pitch: 0.19, yaw: -0.7, roll: 0.23 }, q)
  const tip = mechanism.indexOf('hood')
  const point = (poses: typeof state.to) => {
    const { position, rotation } = poses[tip]
    return add(position, rotate(rotation, [0.21, -0.02, 0.14]))
  }
  // Preload about several axes. A later lever torque is work-conjugate to
  // the rotation-vector rate only after accounting for this prior rotation.
  mechanism.impulse(state, tip, point(state.to), [2, -3, 1], [1, 1, -1])
  mechanism.advance(state, dt)
  const impulse: Vec3 = [-0.3, 0.7, 0.84]
  mechanism.impulse(state, tip, point(state.to), impulse)
  const offsets = mechanism.deflections(state)
  const step = 1e-5
  for (const [i, s] of state.flex!.entries()) {
    expect(length(...s.rotation)).toBeGreaterThan(0.01)
    for (const key of ['rotation', 'displacement'] as const) {
      const expected = key === 'rotation' ? s.twist : s.impulse
      for (let k = 0; k < 3; k++) {
        const sample = (amount: number) => {
          const changed = [...offsets]
          const value = [...changed[i][key]]
          value[k] += amount
          changed[i] = { ...changed[i], [key]: value }
          return dot(impulse, point(mechanism.solve(state.chassis, q, changed)))
        }
        expect((sample(step) - sample(-step)) / (2 * step)).toBeCloseTo(expected[k], 8)
      }
    }
  }
})

test('opposing jaws load both branches without shoving their common lift or chassis', () => {
  const slide = {
    type: 'prismatic',
    axis: [0, 1, 0],
    min: 0,
    max: 0.32,
    rate: 0.6,
    acceleration: 3,
  } as const
  const jaws: RobotSpec = {
    id: 'jaws',
    team: 0,
    name: 'Jaws',
    credit: { url: '', terms: '' },
    half: 0.36,
    mass: 48,
    joints: [
      { ...slide, id: 'lift', origin: [0.5, 0.4, 0] },
      { ...slide, id: 'low', parent: 'lift', origin: [0, -0.14, 0] },
      {
        ...slide,
        id: 'high',
        parent: 'lift',
        origin: [0, 0.14, 0],
        min: -0.32,
        max: 0,
        follows: { joint: 'low', ratio: -1 },
      },
    ],
    poses: { open: [0, 0], pinch: [0, 0.14], past: [0, 0.28] },
    colliders: ['low', 'high'].map((link) => ({
      link,
      at: [0, 0, 0],
      shape: { type: 'box', half: [0.06, 0.02, 0.06] },
    })),
    selfCollisions: [['low', 'high']],
    flex: ['lift', 'low', 'high'].map((link) => ({
      ...hood,
      link,
      center: [0, 0, 0],
      travel: 0.03,
    })),
    handles: {},
    pockets: [],
    rollers: [],
  }
  const world = new RigidWorld({ pieces: {} })
  open.push(world)
  const robot = world.addRobot(jaws, origin, 'open')
  for (const goal of ['pinch', 'past']) {
    robot.aim(goal)
    world.advance(1)
    world.step()
    const [lift, low, high] = robot.deflections
    expect(lift.kinetic + lift.elastic).toBe(0)
    expect(low.displacement[1]).toBeCloseTo(goal === 'pinch' ? -0.02 : -0.03, 3)
    expect(low.force[1] + high.force[1]).toBeCloseTo(0, 8)
    expect(robot.link('high').position[1] - robot.link('low').position[1]).toBeCloseTo(0.04, 3)
    expect(robot.reaction).toBeUndefined()
    expect(robot.shove).toBeUndefined()
    expect(robot.arrived).toBe(goal === 'pinch')
  }
})

const jawSlide = {
  type: 'prismatic',
  min: 0,
  max: 0.3,
  rate: 1,
  acceleration: 5,
} as const
const block = (link: string, at: Vec3) =>
  ({ link, at, shape: { type: 'box', half: [0.05, 0.05, 0.05] } }) as const
const jaw: RobotSpec = {
  id: 'jaw',
  team: 0,
  name: 'Jaw',
  credit: { url: '', terms: '' },
  mass: 50,
  half: 0.3,
  joints: [{ ...jawSlide, id: 'lift', axis: [0, 1, 0], origin: [0.6, 0.3, 0] }],
  colliders: [block('lift', [0, 0, 0]), block('base', [0.6, 0.6, 0])],
  poses: { stow: [0], close: [0.3] },
  rollers: [],
  pockets: [],
  handles: {},
}

test('a lift cannot keep charging opposite contacts on a trapped sprung pad', () => {
  // One robot raises a jaw toward a fixed plate. The other robot has a
  // 100 mm pad in the gap. Its motor only slides sideways.
  const pad: RobotSpec = {
    ...jaw,
    id: 'pad',
    joints: [{ ...jawSlide, id: 'pad', axis: [1, 0, 0], origin: [-0.6, 0.5, 0] }],
    colliders: [block('pad', [0, 0, 0])],
    flex: [{ ...hood, link: 'pad', center: [0, 0, 0] }],
  }
  for (const rate of [60, 120, 240]) {
    const sim = new Simulation({ ...arena, rate })
    open.push(sim)
    const clamp = sim.addRobot(jaw, origin, 'stow')
    const trapped = sim.addRobot(pad, { ...origin, x: 1.2 }, 'stow')
    let peak = 0,
      late = 0
    clamp.aim('close')
    for (let i = 0; i < 2 * rate; i++) {
      sim.step([stop, stop])
      // Both chassis can rock. Measure the pad's actual support on the
      // jaw normal against the two faces in the clamp's own frame.
      const { position, rotation } = relative(clamp.link('base'), trapped.link('pad'))
      const [x, y, z] = rotate(conjugate(rotation), [0, 1, 0])
      const half = 0.05 * (Math.abs(x) + Math.abs(y) + Math.abs(z))
      const overlap = Math.max(
        position[1] + half - 0.55,
        0.35 + clamp.joints[0] + half - position[1],
      )
      peak = Math.max(peak, overlap)
      if (i >= rate) late = Math.max(late, overlap)
    }
    // The motor's rotor and the jaw arrive at 1 m/s. The frames spring back
    // from that, then hold the stalled motor within a few millimetres.
    expect(peak).toBeLessThan(0.02)
    expect(late).toBeLessThan(0.008)
    expect(clamp.joints[0]).toBeWithin(0.1, 0.112)
    expect(trapped.joints[0]).toBeCloseTo(0, 3)
    const [effort] = sim.rig(0).efforts
    const squeeze = trapped.clashes.find((c) => c.other.type === 'robot' && c.other.link === 'lift')
    expect(squeeze!.impulse! * rate).toBeWithin(0.9 * effort, 1.1 * effort)
  }
})

test('a hit close to the pivot cannot launch either robot at a travel stop', () => {
  // A 3 mm lever and 0.3 mrad of pitch leave tiny but nonzero angular
  // and planar responses. At 0.35 rad the bases really can slide apart.
  const tip: Vec3 = [0.003, 0, 0]
  const lift: RobotSpec = {
    ...jaw,
    colliders: [{ link: 'lift', at: tip, shape: { type: 'ball', radius: 0.05 } }],
    flex: [{ ...hood, link: 'lift', center: [0, 0, 0] }],
  }
  const plate: RobotSpec = {
    ...jaw,
    id: 'plate',
    joints: [],
    poses: { stow: [] },
    colliders: [
      { link: 'base', at: [-0.6, 0.5, 0], shape: { type: 'box', half: [0.5, 0.05, 0.2] } },
    ],
  }
  for (const pitch of [0.0003, 0.35])
    for (const rate of [60, 120, 240]) {
      const world = new RigidWorld({ pieces: {}, rate })
      open.push(world)
      const arm = world.addRobot(lift, origin, 'stow')
      // Keep the plate centred above the tip at either inclination.
      const x = 0.6 + 0.6 * Math.cos(pitch) + 0.5 * Math.sin(pitch)
      const y = 0.6 * Math.sin(pitch) + 0.5 * (1 - Math.cos(pitch))
      const top = world.addRobot(plate, { ...origin, x, y, pitch }, 'stow')
      let peak = 0,
        closest = Infinity
      arm.aim('close')
      for (let i = 0; i < rate; i++) {
        world.step()
        const base = top.link('base')
        const center = add(base.position, rotate(base.rotation, plate.colliders[0].at))
        const up = rotate(base.rotation, [0, 1, 0])
        const { position, rotation } = arm.link('lift')
        const ball = add(position, rotate(rotation, tip))
        closest = Math.min(closest, dot(up, add(center, ball, -1)))
        peak = Math.max(peak, top.clashes[0]?.impulse ?? 0)
      }
      expect(closest).toBeWithin(0.0995, 0.1)
      expect(arm.arrived).toBeFalse()
      if (pitch === 0.0003) {
        expect(arm.joints[0]).toBeCloseTo(0.1 + hood.travel, 3)
        expect(arm.chassis.x).toBe(0)
        expect(top.chassis.x).toBe(x)
      } else {
        expect(arm.chassis.x).toBeGreaterThan(0)
        expect(top.chassis.x).toBeLessThan(x)
      }
      expect(peak).toBeGreaterThan(0)
      expect(peak * rate).toBeLessThan(2 * hood.stiffness * hood.travel)
    }
})

const tipMount = { ...hood, link: 'lift', center: [0, 0, 0], travel: 0.006 } satisfies LinkFlex
const offsetTip: RobotSpec = {
  ...jaw,
  joints: [{ ...jawSlide, id: 'lift', axis: [0, 1, 0], origin: [0.6, 0.3, 0.2] }],
  colliders: [{ link: 'lift', at: [0, 0, 0], shape: { type: 'ball', radius: 0.05 } }],
  flex: [tipMount],
}
const tipFence: Fixture = {
  id: 'fence',
  parts: [{ at: [0.7, 0.3, 0], shape: { type: 'box', half: [0.05, 0.2, 1] } }],
}

test('a bumper overlap repair cannot wind a mount or power a second impact against a fence', () => {
  for (const rate of [60, 120, 240]) {
    const world = new RigidWorld({ rate, pieces: {}, fixtures: [tipFence] })
    open.push(world)
    const bot = world.addRobot(offsetTip, origin, 'stow')
    // A wedged bumper can be pushed out of its obstacle every step,
    // even when the drive has already lost all incoming speed.
    for (let i = 0; i < 8; i++) {
      bot.drive({ ...origin, x: 0.012, yaw: -0.08 }, stop)
      world.step()
      expect(bot.link('lift').position[0]).toBeWithin(0.6, 0.6005)
      expect(bot.clashes[0].speed).toBe(0)
      expect(bot.clashes[0].impulse).toBeUndefined()
      expect(bot.reaction).toBeUndefined()
      const [d] = bot.deflections
      expect(d.kinetic + d.elastic).toBeLessThan(1e-16)
    }
    world.step()
    expect(bot.deflections[0].kinetic).toBeLessThan(1e-16)
  }
})

test('yaw repair preserves straight-line momentum and the mount still feels real braking', () => {
  for (const rate of [60, 120, 240]) {
    const world = new RigidWorld({ rate, pieces: {} })
    open.push(world)
    const bot = world.addRobot(offsetTip, origin, 'stow')
    // Coast for one second to remove the acceleration transient. Then
    // alternate pose corrections while the drive continues at 1 m/s.
    for (let i = 0; i < rate + 8; i++) {
      const shifted = i >= rate && i % 2 === 1
      const x = (i + 1) / rate + (shifted ? 0.012 : 0)
      bot.drive({ x, z: 0, yaw: shifted ? 0.08 : 0 }, forward(1))
      world.step()
      if (i >= rate) expect(length(...bot.deflections[0].force)).toBeLessThan(1e-8)
    }
    bot.drive(bot.chassis, stop)
    world.step()
    const force = rotate(bot.link('base').rotation, bot.deflections[0].force)
    const { mass, damping, stiffness } = tipMount
    const resistance = damping + stiffness / rate
    expect(force[0]).toBeCloseTo((mass * resistance) / (mass + resistance / rate), 8)
    expect(force[2]).toBeCloseTo(0, 8)
  }
})

test.each([60, 120, 240])(
  'a rail between two offset pads can correct overlap without amplifying yaw at %i Hz',
  (rate: number) => {
    // The sprung pad and the rigid stop touch opposite faces of the rail.
    // A bumper pose correction turns the outer pad into the rail. Sliding
    // it clear pushes the inner stop in at a shorter yaw lever.
    for (const [lever, yaw] of [
      [0.2, 0.01],
      [0.4, 0.02],
    ]) {
      for (const side of [-1, 1]) {
        const hooked: RobotSpec = {
          ...offsetTip,
          joints: [
            { ...jawSlide, id: 'lift', axis: [0, 1, 0], origin: [0.6, 0.3, -0.45 * side] },
            { ...jawSlide, id: 'stop', axis: [0, 1, 0], origin: [0.8, 0.3, -lever * side] },
          ],
          colliders: ['lift', 'stop'].map((link) => ({ ...offsetTip.colliders[0], link })),
          poses: { stow: [0, 0] },
        }
        const world = new RigidWorld({ rate, pieces: {}, fixtures: [tipFence] })
        open.push(world)
        const bot = world.addRobot(hooked, origin, 'stow')
        bot.drive({ ...origin, yaw: side * yaw }, stop)
        world.step()
        for (const hit of bot.clashes) {
          expect(hit.speed).toBe(0)
          expect(hit.impulse).toBeUndefined()
        }
        expect(Math.abs(bot.chassis.yaw)).toBeLessThan(yaw)
        expect(bot.link('lift').position[0]).toBeLessThanOrEqual(0.6005)
        expect(bot.link('stop').position[0]).toBeGreaterThanOrEqual(0.7995)
        expect(bot.reaction).toBeUndefined()
        world.step()
        const [mount] = bot.deflections
        expect(mount.kinetic + mount.elastic).toBeLessThan(1e-16)
      }
    }
  },
)

test('a rigid guard turning a stationary chassis into a sprung pad cannot power the pad', () => {
  // The drive projects both tips 12 mm into the wall. Stopping the rigid
  // guard yaws the chassis and drives the opposite tip even deeper.
  const links = ['guard', 'lift']
  const guarded: RobotSpec = {
    ...offsetTip,
    joints: links.map((id, i) => ({
      ...jawSlide,
      id,
      axis: [0, 1, 0],
      origin: [0.6, 0.3, i - 0.5],
    })),
    colliders: links.map((link) => ({ ...offsetTip.colliders[0], link })),
    poses: { stow: [0, 0] },
  }
  for (const rate of [60, 120, 240]) {
    const world = new RigidWorld({ rate, pieces: {}, fixtures: [tipFence] })
    open.push(world)
    const bot = world.addRobot(guarded, origin, 'stow')
    for (let i = 0; i < 8; i++) {
      bot.drive({ ...origin, x: 0.012 }, stop)
      world.step()
      expect(Math.abs(bot.chassis.yaw)).toBeGreaterThan(0.001)
      expect(bot.clashes).toHaveLength(2)
      for (const hit of bot.clashes) {
        expect(hit.speed).toBe(0)
        expect(hit.impulse).toBeUndefined()
        expect(bot.link(hit.link).position[0]).toBeLessThanOrEqual(0.6005)
      }
      expect(bot.reaction).toBeUndefined()
      const [d] = bot.deflections
      expect(d.kinetic + d.elastic).toBeLessThan(1e-16)
    }
  }
})

test('a high strike rocks the robot it hits and a checkpoint resumes mid-blow', () => {
  const high: RobotSpec = {
    ...offsetTip,
    balance: { base: [0, 0.2, 0], height: 0.9 },
    joints: [{ ...jawSlide, id: 'lift', axis: [0, 1, 0], origin: [0.6, 0.7, 0] }],
    flex: [{ ...hood, link: 'lift', center: [0, 0, 0] }],
  }
  for (const rate of [60, 120, 240]) {
    const field = { ...arena, rate }
    const sim = new Simulation(field)
    open.push(sim)
    sim.addRobot(high, origin)
    const parked = sim.addRobot(high, { ...origin, x: 3.5, yaw: Math.PI })
    for (let i = 0; i < 2 * rate && !parked.clashes.length; i++) sim.step([forward(2), stop])
    const hit = parked.clashes[0]
    expect(hit.impulse).toBeGreaterThan(0)
    const impulseX = hit.loads!.reduce((sum, load) => sum + load.impulse[0], 0)
    expect(impulseX).toBeGreaterThan(0)

    const replay = new Simulation(field, structuredClone(sim.save()))
    open.push(replay)
    let pitch = 0
    for (let i = 0; i < rate / 2; i++) {
      sim.step([stop, stop])
      replay.step([stop, stop])
      expect(replay.support(1)).toEqual(sim.support(1))
      pitch = Math.max(pitch, parked.chassis.pitch!)
    }
    // Struck half a metre above its mass centre, it leans away from the blow.
    expect(pitch).toBeGreaterThan(0.01)
    expect(replay.bodies).toEqual(sim.bodies)
    expect(replay.world.hash()).toEqual(sim.world.hash())
  }
})

test('two extended Swift intakes both compress, report opposite reactions and resume mid-crash', () => {
  const sim = new Simulation(arena)
  open.push(sim)
  const a = sim.addRobot(flexible, origin, 'intake')
  const b = sim.addRobot(flexible, { ...origin, x: 2.6, yaw: Math.PI }, 'intake')
  const drive = [forward(2), forward(-2)]
  for (let i = 0; i < 100 && !a.clashes.length; i++) sim.step(drive)
  expect(a.clashes[0].other).toEqual({ type: 'robot', id: 1, link: 'hood' })
  expect(b.clashes[0].other).toEqual({ type: 'robot', id: 0, link: 'hood' })
  expect(a.clashes[0].impulse).toBeGreaterThan(0)
  expect(a.clashes[0].impulse).toBe(b.clashes[0].impulse!)
  const loads = a.clashes[0].loads!
  expect(loads.some(({ at }) => at[2] > 0)).toBeTrue()
  expect(loads.some(({ at }) => at[2] < 0)).toBeTrue()
  expect(loads.reduce((sum, load) => sum + length(...load.impulse), 0)).toBeCloseTo(
    a.clashes[0].impulse!,
    10,
  )
  expect(b.clashes[0].loads).toEqual(
    loads.map(({ at, impulse: [x, y, z] }) => ({ at, impulse: [-x, -y, -z] satisfies Vec3 })),
  )
  expect(loads.reduce((sum, load) => sum + load.impulse[0], 0)).toBeLessThan(0)
  for (let i = 0; i < 3; i++) sim.step(drive)
  for (const bot of [a, b]) {
    expect(bot.deflections[0].displacement[0]).toBeLessThan(-0.001)
    expect(bot.deflections[0].force[0]).toBeLessThan(0)
    // The crash can drive the slides back against their motors.
    expect(bot.joints[1]).toBeWithin(reach - 0.08, reach + 0.001)
  }
  const replay = new Simulation(arena, structuredClone(sim.save()))
  open.push(replay)
  let peak = 0,
    slowest = Infinity
  for (let i = 0; i < 260; i++) {
    const command = i < 25 ? drive : i < 170 ? [forward(-1), forward(1)] : [stop, stop]
    sim.step(command)
    replay.step(command)
    const d = a.deflections[0]
    peak = Math.max(peak, -d.displacement[0])
    if (i < 25) slowest = Math.min(slowest, Math.abs(sim.bodies[0].vx))
    expect(length(...d.displacement)).toBeLessThanOrEqual(hood.travel + 1e-12)
    expect(replay.world.robots[0].deflections).toEqual(a.deflections)
    expect(replay.bodies).toEqual(sim.bodies)
  }
  expect(slowest).toBeLessThan(0.3)
  expect(peak).toBeGreaterThan(0.03)
  for (const bot of [a, b]) expect(bot.deflections[0].elastic).toBeLessThan(0.001)
})

test('a light robot hits a parked heavy one and both receive the same impulse in either order', () => {
  const light = { ...flexible, mass: 40 }
  const heavy = {
    ...swift,
    mass: 80,
    flex: [
      {
        ...hood,
        mass: 5,
        stiffness: 78000,
        damping: 360,
        angularStiffness: 2200,
        angularDamping: 25,
        inertia: 0.18,
      },
    ],
  }
  // Every blow is shared. The softer mount gives way further, and a rigid
  // opponent still gets its recoil.
  for (const sprung of [true, false]) {
    let reference: number | undefined
    for (const reverse of [false, true]) {
      const sim = new Simulation(arena)
      open.push(sim)
      const start = () => sim.addRobot(light, origin, 'intake')
      const park = () =>
        sim.addRobot(
          sprung ? heavy : { ...rigid, mass: heavy.mass },
          { ...origin, x: 2.1, yaw: Math.PI },
          'intake',
        )
      const [a, b] = reverse ? [park(), start()].reverse() : [start(), park()]
      const command = reverse ? [stop, forward(1.4)] : [forward(1.4), stop]
      let given = 0,
        taken = 0,
        soft = 0,
        stiff = 0
      for (let i = 0; i < 180; i++) {
        sim.step(command)
        const sum = (r: RigidRobot) =>
          r.clashes
            .filter((c) => c.other.type === 'robot')
            .flatMap((c) => c.loads ?? [])
            .reduce((total, load) => total + load.impulse[0], 0)
        given += sum(a)
        taken += sum(b)
        expect(sum(a) + sum(b)).toBeCloseTo(0, 9)
        soft = Math.max(soft, -a.deflections[0].displacement[0])
        if (sprung) stiff = Math.max(stiff, -b.deflections[0].displacement[0])
      }
      expect(taken).toBeGreaterThan(light.mass * 1.2)
      expect(given).toBeCloseTo(-taken, 6)
      if (reference !== undefined) expect(taken / reference).toBeWithin(0.99, 1.01)
      reference = taken
      if (sprung) {
        expect(stiff).toBeGreaterThan(0)
        expect(soft).toBeGreaterThan(stiff)
      } else expect(b.deflections).toEqual([])
    }
  }
})

// Look at the actual oriented solids. A pivot can be clear even while
// rotation carries the far edge well into the wall.
function railCorners() {
  const corners: Vec3[] = []
  for (const { link, at, shape } of swift.colliders) {
    if (link !== 'hood' || shape.type !== 'box') continue
    const [x, y, z] = shape.half
    for (const u of [-x, x])
      for (const v of [-y, y]) for (const w of [-z, z]) corners.push(add(at, [u, v, w]))
  }
  return corners
}
const corners = railCorners()
function leadingEdge(robot: RigidRobot) {
  const { position, rotation } = robot.link('hood')
  return position[0] + Math.max(...corners.map((p) => rotate(rotation, p)[0]))
}

test('a fast wall impact bottoms out the mounts and still keeps the rail corners outside', () => {
  for (const yaw of [0, 0.1]) {
    const sim = new Simulation({ ...arena, fixtures: [wall] })
    open.push(sim)
    const r = sim.addRobot(flexible, { ...origin, x: -0.6, yaw }, 'intake')
    let compression = 0,
      edge = -Infinity
    for (let i = 0; i < 145; i++) {
      sim.step([forward(3.8)])
      compression = Math.max(compression, length(...r.deflections[0].displacement))
      edge = Math.max(edge, leadingEdge(r))
    }
    expect(compression).toBeGreaterThan(0.9 * hood.travel)
    expect(edge).toBeGreaterThan(1.299)
    expect(edge).toBeLessThan(1.33) // the frame behind the mounts gives a little too
  }
})

test('a powered slide pushes against the field, stalls at the mount stops and can withdraw', () => {
  const retracted = [...swift.poses.intake]
  retracted[1] = setback
  // With the chassis clamped, only the mount and the extending actuator
  // can yield. At 750 mm the slide can finish under a static spring load.
  // At 680 mm both rails would need more travel than the stop permits.
  for (const [face, yaw, rate] of [
    [0.75, 0, 60],
    [0.68, 0, 120],
    [0.68, -0.3, 60],
  ]) {
    const plate: Fixture = {
      id: 'plate',
      parts: [{ at: [face + 0.05, 0.5, 0], shape: { type: 'box', half: [0.05, 0.5, 2] } }],
    }
    const world = new RigidWorld({ rate, pieces: {}, fixtures: [plate] })
    open.push(world)
    const bot = world.addRobot(flexible, { ...origin, yaw, firm: true }, retracted)
    bot.aim('intake')
    let impulse = 0,
      edge = -Infinity
    for (let j = 0; j < rate; j++) {
      world.step()
      edge = Math.max(edge, leadingEdge(bot))
      impulse = Math.max(impulse, bot.clashes[0]?.impulse ?? 0)
    }
    expect(edge).toBeGreaterThan(face - 0.001)
    expect(edge).toBeLessThan(face + 0.0006)
    expect(impulse).toBeGreaterThan(0)
    expect(impulse * rate).toBeLessThan(2 * hood.travel * hood.stiffness)
    expect(bot.chassis.x).toBe(0)
    expect(bot.reaction).toBeUndefined()
    expect(bot.arrived).toBe(face === 0.75)
    const d = bot.deflections[0]
    if (bot.arrived) {
      expect(bot.joints[1]).toBe(reach)
      expect(Math.abs(d.force[0] + bot.clashes[0].impulse! * rate)).toBeLessThan(5)
    } else {
      expect(bot.joints[1]).toBeLessThan(reach - 0.03)
      expect(length(...d.displacement)).toBeGreaterThan(hood.travel - 0.002)
      if (yaw) expect(length(...d.rotation)).toBeCloseTo(hood.angularTravel, 4)
    }
    bot.aim(retracted)
    world.advance(1)
    expect(bot.arrived).toBeTrue()
    expect(bot.deflections[0].elastic).toBeLessThan(1e-9)
  }
})

test('a lift stalls under a crossbar at the mount stops', () => {
  const gate: Fixture = {
    id: 'gate',
    parts: [{ at: [0.63, 0.6, 0], shape: { type: 'box', half: [0.05, 0.04, 0.25] } }],
  }
  const spec = makePrototype()
  const mount = spec.flex![0]
  // The highest point of either tilted rail inside the gate lies on one
  // of its long top edges, at the gate's near or far face.
  const edges = spec.colliders.flatMap(({ link, at, shape }) => {
    if (link !== 'arm' || at[1] !== 0 || shape.type !== 'box') return []
    const [x, y, z] = shape.half
    return [-z, z].map((side) => ({ start: add(at, [-x, y, side]), span: 2 * x }))
  })
  expect(edges).toHaveLength(4)
  for (const rate of [60, 120, 240]) {
    const sim = new Simulation({ ...arena, rate, fixtures: [gate] })
    open.push(sim)
    const bot = sim.addRobot(spec, origin, 'floor')
    bot.aim('high')
    let margin = Infinity,
      highest = -Infinity,
      peak = 0,
      held = 0
    for (let i = 0; i < 2 * rate; i++) {
      sim.step([stop])
      const { position, rotation } = bot.link('arm')
      const direction = rotate(rotation, [1, 0, 0])
      for (const { start, span } of edges) {
        const p = add(position, rotate(rotation, start))
        for (const x of [0.58, 0.68]) {
          const t = (x - p[0]) / direction[0]
          margin = Math.min(margin, t, span - t, 0.25 - Math.abs(p[2] + direction[2] * t))
          highest = Math.max(highest, p[1] + direction[1] * t)
        }
      }
      const j = bot.clashes[0]?.impulse ?? 0
      peak = Math.max(peak, j)
      if (i >= rate) held += j
    }
    expect(margin).toBeGreaterThan(0)
    // The mounts bottom out and the frame gives a few millimetres more.
    expect(highest).toBeWithin(0.56, 0.566)
    expect(bot.arrived).toBeFalse()
    // The load on the forward wheels pitches the chassis down a little.
    expect(bot.chassis.pitch!).toBeWithin(-0.006, -0.003)
    expect(bot.joints[0]).toBeWithin(0.25, 0.28)
    const [d] = bot.deflections
    expect(length(...d.displacement)).toBeWithin(0.5 * mount.travel, mount.travel + 0.002)
    expect(length(...d.rotation)).toBeWithin(0.9 * mount.angularTravel, mount.angularTravel + 0.005)
    // The gate carries what the stalled motor pushes, less the robot's own arm.
    const [effort] = sim.rig(0).efforts
    expect(held).toBeWithin(0.6 * effort, 1.05 * effort)
    expect(peak * rate).toBeLessThan(8 * effort)
    bot.aim('floor')
    for (let i = 0; i < 1.2 * rate; i++) sim.step([stop])
    expect(bot.arrived).toBeTrue()
    expect(bot.deflections[0].elastic).toBeLessThan(0.01)
  }
})

test('two range sensors and a joint encoder measure chassis braking and recovery at a wall', () => {
  const sim = new Simulation({ ...arena, fixtures: [wall] })
  open.push(sim)
  const bot = sim.addRobot(flexible, origin, 'intake')
  const bank = new Instruments(
    {
      chassis: { type: 'range', from: [0, ground, 0], to: [3, ground, 0], ignoreSelf: true },
      intake: { type: 'range', link: 'hood', from: [0, 0, 0], to: [3, 0, 0], ignoreSelf: true },
      extension: { type: 'encoder', joint: 'slide' },
    },
    { framePeriod: dt, latency: 0 },
  )
  let previous = bank.sample(sim.world, bot)!.values.chassis!
  let fastest = 0,
    slowest = Infinity,
    peak = 0,
    measured = 0
  for (let i = 0; i < 220; i++) {
    sim.step([forward(i < 100 ? 2 : i < 145 ? -1 : 0)])
    const { chassis, intake, extension } = bank.sample(sim.world, bot)!.values
    const closing = (previous - chassis!) / dt
    previous = chassis!
    measured = extension - (chassis! - intake!)
    // Hitting the wall drives the slide back a little against its motor.
    expect(extension).toBeWithin(setback - 0.01, reach + 0.001)
    expect(measured).toBeCloseTo(-bot.deflections[0].displacement[0], 2)
    fastest = Math.max(fastest, closing)
    peak = Math.max(peak, measured)
    if (bot.clashes.some((c) => c.other.type === 'fixture' && c.other.id === 'wall'))
      slowest = Math.min(slowest, Math.abs(closing))
  }
  expect(fastest).toBeGreaterThan(1.9)
  expect(slowest).toBeLessThan(0.25)
  expect(peak).toBeGreaterThan(0.03)
  expect(Math.abs(measured)).toBeLessThan(0.02)
})

test('a narrow moving gate hits a roller core, twists the idle mount and unloads it', () => {
  // At Z = 153 mm only the roller reaches this gate. The side rails start
  // at 202 mm. Save on the last free tick to check the first impact speed.
  const gate: Fixture = {
    id: 'gate',
    moving: true,
    at: [0.96, 0, 0],
    parts: [{ at: [0, ground, 0.153], shape: { type: 'box', half: [0.01, 0.06, 0.016] } }],
  }
  const world = new RigidWorld({ pieces: {}, fixtures: [gate] })
  open.push(world)
  const robot = world.addRobot(flexible, origin, 'intake')
  const move = (w: RigidWorld, x: number) => {
    w.move('gate', { position: [x, 0, 0], rotation: [0, 0, 0, 1] })
    w.step()
  }
  for (let i = 1; i <= 24; i++) move(world, 0.96 - 0.007 * i)
  expect(robot.clashes).toHaveLength(0)
  const replay = world.fork()
  open.push(replay)
  const track = new Track()
  track.record(world)
  for (let i = 25; i <= 30; i++) {
    for (const w of [world, replay]) move(w, 0.96 - 0.007 * i)
    track.record(world)
    if (i === 25) expect(robot.clashes[0].speed).toBeCloseTo(0.007 / dt, 4)
    expect(robot.clashes).toEqual(replay.robots[0].clashes)
    expect(robot.deflections).toEqual(replay.robots[0].deflections)
  }
  expect(robot.deflections[0].rotation[1]).toBeLessThan(-0.04)
  expect(robot.deflections[0].displacement[0]).toBeLessThan(-0.01)
  // A replay sees the same off-axis swing as the actual roller. The joint
  // encoder by itself would put it back at the unloaded angle.
  const frame = Track.from(structuredClone(track.pack())).robot(0, world.time)
  const actual = robot.link('hood')
  expect(track.live(world).robots[0].links.hood).toEqual(actual)
  expect(frame.joints[2]).toBe(0)
  expect(frame.deflections![0].rotation[1]).toBeCloseTo(robot.deflections[0].rotation[1], 7)
  actual.rotation.forEach((v, i) => expect(frame.links.hood.rotation[i]).toBeCloseTo(v, 6))
  actual.position.forEach((v, i) => expect(frame.links.hood.position[i]).toBeCloseTo(v, 6))
  // The recovering spring keeps pressing after both controllers stop.
  world.step()
  expect(robot.clashes[0].impulse).toBeGreaterThan(0)
  expect(robot.clashes[0].speed).toBeLessThan(0.2)
  for (let i = 1; i <= 21; i++) move(world, 0.75 + 0.01 * i)
  world.advance(0.5)
  expect(robot.clashes).toHaveLength(0)
  expect(robot.deflections[0].elastic).toBeLessThan(1e-10)
})

const radius = 0.04,
  mass = 0.2,
  moment = 0.4 * mass * radius ** 2
const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius }, at: [0, 0, 0] }],
  mass,
  inertia: [moment, moment, moment],
  skin: { stiffness: 1500, firm: 0.02 },
  material: { friction: 0.6, restitution: 0.3 },
}

// An impact twists a common fork into a resting ball. A third ball
// samples the return at the other jaw, with no chassis or motor work.
function forkImpact(
  rate: number,
  side: number,
  { strike = 6, incoming = 0, reactions = true } = {},
) {
  const mount = {
    link: 'fork',
    center: [0, 0, 0],
    mass: 4,
    inertia: 0.25,
    stiffness: 24000,
    damping: 245,
    travel: 0.028,
    angularStiffness: 1300,
    angularDamping: 17,
    angularTravel: 0.08,
  } satisfies LinkFlex
  const slide = { ...jawSlide, axis: [0, 1, 0] } as const
  const fork: RobotSpec = {
    ...jaw,
    poses: { stow: [0, 0, 0] },
    joints: [
      { ...slide, id: 'fork', origin: [0, 1, 0] },
      { ...slide, id: 'left', parent: 'fork', origin: [0, 0, -0.25] },
      { ...slide, id: 'right', parent: 'fork', origin: [0, 0, 0.25] },
    ],
    colliders: ['left', 'right'].map((link) => ({
      link,
      at: [0.25, 0, 0],
      shape: { type: 'box', half: [0.09, 0.09, 0.01] },
    })),
    flex: [mount],
  }
  const smooth = { friction: 0, restitution: 0 }
  const sphere = (kg: number): PieceSpec => {
    const radius = 0.09,
      inertia = 0.4 * kg * radius ** 2
    return {
      ...ball,
      body: [{ shape: { type: 'ball', radius } }],
      mass: kg,
      inertia: [inertia, inertia, inertia],
      material: smooth,
    }
  }
  // A full stroke is faster at higher rates. Vary the resting mass
  // to keep the opposition near 45 N s for the same travel.
  const pieces = { striker: sphere(16), load: sphere(960 / rate), target: sphere(1.5) }
  const world = new RigidWorld({ rate, pieces, robot: smooth, reactions })
  open.push(world)
  const robot = world.addRobot(fork, origin, 'stow')
  const striker = world.add('striker', {
    position: [0.25, 1, -side * 0.351],
    velocity: [0, 0, side * strike],
  })
  const load = world.add('load', {
    position: [0.25, 1, side * (0.351 + incoming / rate)],
    velocity: [0, 0, -side * incoming],
  })
  world.step()
  world.remove(striker)
  world.step()
  const [hit] = robot.deflections
  const out = side * world.get(load)!.velocity[2]
  expect(out).toBeGreaterThan(0)
  // The chassis and instrumentation still see the full reaction.
  const impulse = robot.pieceLoads.reduce((sum, p) => sum - side * p.impulse[2], 0)
  expect(impulse).toBeCloseTo(reactions ? pieces.load.mass * (out + incoming) : 0, 4)
  // Start the target 3 mm off the far face, including the fork's twist.
  const tip = robot.link(side === 1 ? 'left' : 'right')
  const target = world.add('target', {
    position: add(tip.position, rotate(tip.rotation, [0.25, 0, -side * 0.103])),
  })
  const copy = world.fork()
  open.push(copy)
  world.step()
  copy.step()
  expect(copy.hash()).toBe(world.hash())
  expect(copy.robots[0].deflections).toEqual(robot.deflections)
  // The kinematic rails sweep between poses even if a stop removes
  // all outward speed from the end state.
  const [next] = robot.deflections
  const dx = add(next.displacement, hit.displacement, -1)
  const da = add(next.rotation, hit.rotation, -1)
  const sweep = (rate ** 2 * (mount.mass * dot(dx, dx) + mount.inertia * dot(da, da))) / 2
  let speed = -side * world.get(target)!.velocity[2]
  for (let tick = 1; tick < 0.05 * rate; tick++) {
    world.step()
    speed = Math.max(speed, -side * world.get(target)!.velocity[2])
  }
  return {
    hit,
    mount,
    speed,
    sweep,
    stored: hit.kinetic + hit.elastic,
    transferred: (pieces.target.mass * speed ** 2) / 2,
    incomingWork: (pieces.load.mass * (incoming ** 2 - out ** 2)) / 2,
    nextElastic: next.elastic,
  }
}

test.each([60, 120, 240])(
  'a delayed braking reaction cannot power the opposite jaw at %i Hz',
  (rate: number) => {
    for (const side of [-1, 1]) {
      const { hit, mount, speed, stored, sweep, transferred, nextElastic } = forkImpact(rate, side)
      expect(length(...hit.displacement)).toBeCloseTo(mount.travel, 10)
      expect(length(...hit.rotation)).toBeCloseTo(mount.angularTravel, 10)
      expect(sweep + nextElastic).toBeLessThanOrEqual(stored)
      expect(transferred).toBeLessThanOrEqual(stored)
      expect(speed).toBeGreaterThan(0.5)
    }
  },
)

test('a braking reaction cannot power a return just short of both travel stops', () => {
  const { hit, mount, speed, stored, sweep, transferred, nextElastic } = forkImpact(120, 1, {
    strike: 1,
  })
  expect(length(...hit.displacement)).toBeLessThan(mount.travel)
  expect(length(...hit.rotation)).toBeLessThan(mount.angularTravel)
  expect(sweep + nextElastic).toBeLessThanOrEqual(stored)
  expect(transferred).toBeLessThanOrEqual(stored)
  expect(speed).toBeGreaterThan(0.5)
})

test('a second impact contributes the work that the incoming ball actually loses', () => {
  const passive = forkImpact(120, 1, { reactions: false })
  const outgoing = forkImpact(120, 1, { incoming: 5.5 })
  const partial = forkImpact(120, 1, { incoming: 6.5 })
  const driven = forkImpact(120, 1, { incoming: 10 })
  expect(passive.sweep).toBeLessThanOrEqual(passive.stored)
  // Even an approaching ball can leave faster than it arrived.
  expect(outgoing.incomingWork).toBeLessThan(0)
  expect(outgoing.sweep).toBeCloseTo(passive.sweep, 4)
  expect(partial.incomingWork).toBeGreaterThan(0)
  expect(partial.sweep).toBeGreaterThan(passive.sweep)
  expect(partial.sweep + partial.nextElastic).toBeLessThanOrEqual(
    partial.stored + partial.incomingWork,
  )
  expect(partial.transferred).toBeLessThanOrEqual(partial.stored + partial.incomingWork)
  // There is enough energy for a full stop-to-stop sweep in both coordinates.
  const { mount } = driven
  const full =
    2 * 120 ** 2 * (mount.mass * mount.travel ** 2 + mount.inertia * mount.angularTravel ** 2)
  expect(driven.incomingWork).toBeGreaterThan(full)
  expect(driven.sweep).toBeCloseTo(full, 2)
  expect(driven.speed).toBeGreaterThan(partial.speed)
})

test('a free ball loads the intake once per impulse through either the rail or the tread', () => {
  // At 153 mm the ball fits inside the rails. At 211 mm, remove the
  // rollers so the only reaction comes from the rigid contact manifold.
  for (const tread of [true, false])
    for (const rate of [60, 120, 240]) {
      const field = { ...arena, rate, pieces: { ball }, reactions: true }
      const sim = new Simulation(field)
      open.push(sim)
      const bot = sim.addRobot(tread ? flexible : { ...flexible, rollers: [] }, origin, 'intake')
      const id = sim.world.add('ball', {
        position: [rate === 60 ? 0.905 : 0.96, 0.14, tread ? 0.153 : 0.211],
        velocity: [-2, 0, 0],
      })
      let hits = 0,
        compression = 0,
        turn = 0
      for (let step = 0; step < rate * 0.8; step++) {
        const before = sim.world.get(id)!.velocity[0]
        sim.step([stop])
        const gained = mass * (sim.world.get(id)!.velocity[0] - before)
        const reaction = bot.pieceLoads.reduce((sum, load) => sum + load.impulse[0], 0)
        // Only the carpet adds to it. A cached separating manifold must not
        // apply a second hit on the following tick.
        expect(Math.abs(gained + reaction)).toBeLessThan(0.02)
        if (reaction < -1e-5) {
          expect(
            bot.pieceLoads.every((load) => load.piece === id && load.link === 'hood'),
          ).toBeTrue()
          expect(bot.gripping.length > 0).toBe(tread)
          hits++
          if (hits === 1) {
            // The world solves pieces after it has moved the robots.
            // The queued reaction survives a checkpoint before it is consumed.
            const copy = new Simulation(field, structuredClone(sim.save()))
            open.push(copy)
            copy.step([stop])
            expect(copy.world.robots[0].deflections[0].displacement[0]).toBeLessThan(0)
          }
        }
        const d = bot.deflections[0]
        compression = Math.max(compression, -d.displacement[0])
        turn = Math.max(turn, -d.rotation[1])
      }
      expect(hits).toBeGreaterThan(0)
      if (!tread) expect(hits).toBe(1)
      expect(compression).toBeGreaterThan(0.0003)
      expect(turn).toBeGreaterThan(0.001)
      expect(bot.deflections[0].elastic).toBeLessThan(1e-6)
    }
})

test('a deep squeeze transfers both the tread load and the opposing foam reaction', () => {
  const sim = new Simulation({ ...arena, rate: 60, pieces: { ball }, reactions: true })
  open.push(sim)
  const bot = sim.addRobot(flexible, origin, 'intake')
  const id = sim.world.add('ball', { position: [1.225, 0.14, 0.153], velocity: [-10, 0, 0] })
  let squeeze = false
  // Follow both the first impact and the slower squeeze against the back
  // plate. At 60 Hz the contact patch crosses 2 mm on the fifteenth tick.
  for (let i = 0; i < 0.4 * sim.world.rate; i++) {
    const before = sim.world.get(id)!.velocity[0]
    sim.step([stop])
    const piece = sim.world.get(id)!
    expect(piece.holder).toBeUndefined()
    // These loads can be large even when they nearly cancel. Include
    // the extra nonlinear backing spring in the same momentum balance.
    const loads = bot.pieceLoads.map((load) => load.impulse[0])
    const balance = loads.reduce((sum, x) => sum + x, mass * (piece.velocity[0] - before))
    expect(Math.abs(balance)).toBeLessThan(1e-5)
    if (sim.world.contacts(id).some((c) => c.depth > 0.1 * ball.skin.firm!))
      squeeze ||= Math.min(...loads) < -0.1 && Math.max(...loads) > 0.1
  }
  expect(squeeze).toBeTrue()
})

// Request constant motion long enough for the startup transient to die out.
// From then on there's no drive work. The bench applies only the solver's
// returned impulses to velocity. Pose repairs carry no momentum.
function coast(
  rate: number,
  speed: number,
  { wallHit = false, yaw = 0, z = 0, left = flexible, right = flexible, otherSpeed = -speed } = {},
) {
  const world = new RigidWorld({ rate, pieces: {}, fixtures: wallHit ? [wall] : [] })
  open.push(world)
  const x = (wallHit ? 0.45 : 0) - speed / 2
  const robots = [world.addRobot(left, { ...origin, x, yaw }, 'intake')]
  if (!wallHit)
    robots.push(world.addRobot(right, { z, x: 1.8 - otherSpeed / 2, yaw: Math.PI }, 'intake'))
  const twists = robots.map((_, i) => forward(i ? otherSpeed : speed))
  const energy = (bot: RigidRobot, i: number) => {
    const { mass } = bot.spec
    const { vx, vz, omega } = twists[i]
    const { kinetic, elastic } = bot.deflections[0]
    return (
      kinetic +
      elastic +
      (mass * (vx * vx + vz * vz) + omega ** 2 / inverseYawInertia(bot.spec, 1 / mass)) / 2
    )
  }
  let previous = Infinity,
    worst = 0,
    contactGain = 0,
    contacts = 0,
    impact = 0
  for (let j = 0; j < rate * 1.3; j++) {
    for (const [i, bot] of robots.entries()) {
      const { x, z, yaw } = bot.chassis
      const { vx, vz, omega } = twists[i]
      bot.drive({ x: x + vx / rate, z: z + vz / rate, yaw: yaw + omega / rate })
    }
    world.step()
    for (const [i, { reaction }] of robots.entries())
      if (reaction) {
        twists[i].vx += reaction.x * rate
        twists[i].vz += reaction.z * rate
        twists[i].omega += reaction.yaw * rate
      }
    impact += robots[0].clashes[0]?.impulse ?? 0
    contacts = Math.max(contacts, robots[0].clashes.length)
    if (j < rate / 2) continue
    const total = robots.reduce((sum, r, i) => sum + energy(r, i), 0)
    if (robots[0].reaction) contactGain = Math.max(contactGain, total - previous)
    worst = Math.max(worst, total - previous)
    previous = total
  }
  return { worst, contactGain, contacts, impact, outgoing: twists[0].vx }
}

test('unpowered clashes cannot create energy even when travel runs out and the chassis rebounds', () => {
  for (const wallHit of [true, false])
    for (const rate of [60, 120, 240])
      for (const speed of [0.3, 1, 2, 3.8]) {
        const { impact, worst, outgoing } = coast(rate, speed, { wallHit })
        expect(impact).toBeGreaterThan(0)
        expect(worst).toBeLessThan(1e-8)
        expect(outgoing).toBeLessThan(0)
        expect(Math.abs(outgoing)).toBeLessThan(speed)
      }
})

test('off-centre impacts unload one patch when another has already separated it', () => {
  // The drive continues to turn after release. Check passive contact work
  // separately from the centripetal load imposed by that continuing turn.
  for (const [yaw, z, speed] of [
    [0.26, 0.18, 0.8],
    [0.08, 0, 2],
    [0, 0.065, 2],
  ]) {
    const { contactGain, impact } = coast(120, speed, { yaw, z })
    expect(impact).toBeGreaterThan(0)
    expect(contactGain).toBeLessThan(1e-7)
  }
})

test('overlap repair at one surface cannot do work through another surface on the same robot', () => {
  // At this angle the rails slide past one another and engage the slide
  // and bumper as the bases turn. An overlap correction at any one of
  // these patches must stay out of the approach speeds at the others.
  const { contacts, contactGain } = coast(240, 3.8, {
    yaw: -0.26,
    z: 0.11,
    otherSpeed: 0,
    left: {
      ...swift,
      mass: 35,
      flex: [{ ...hood, mass: 2.1, inertia: 0.1, angularStiffness: 500 }],
    },
    right: {
      ...swift,
      mass: 80,
      flex: [
        { ...hood, mass: 6, inertia: 0.25, stiffness: 90000, damping: 430, angularStiffness: 4400 },
      ],
    },
  })
  expect(contacts).toBeGreaterThanOrEqual(3)
  expect(contactGain).toBeLessThan(1e-7)
})

test('omitting flex or using an empty list gives the same rigid motion and no new state', () => {
  const plain = mechanismOf(rigid)
  const empty = mechanismOf({ ...swift, flex: [] })
  const a = plain.start(origin, swift.poses.intake)
  const b = empty.start(origin, swift.poses.intake)
  for (const s of [a, b]) {
    s.target = { x: 1, z: 0.5, yaw: 0.7, pitch: 0.15 }
    s.due = 12
    s.axes[0].goal = 0.4
  }
  empty.impulse(b, 'hood', [1, 0, 0], [-2, 0, 0])
  for (let i = 0; i < 12; i++) {
    plain.advance(a, dt)
    empty.advance(b, dt)
    expect(b).toEqual(a)
  }
  expect('flex' in a).toBeFalse()
  expect('reaction' in a).toBeFalse()
  expect(plain.deflections(a)).toEqual([])
})
