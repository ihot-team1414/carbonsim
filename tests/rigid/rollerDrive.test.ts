import { afterEach, expect, test } from 'bun:test'
import {
  checkRobot,
  readRobotSpec,
  type RobotSpec,
  type RollerDrive,
  type Vec3,
} from '../../shared/robot'
import {
  estimatedTolerances,
  gravity,
  loadPhysics,
  mechanismOf,
  RigidWorld,
  softRod,
  varyRobot,
  type PieceSpec,
  type WorldSpec,
} from '../../shared/physics/rigid'
import { compile, pressedBody } from '../../shared/physics/rigid/dents'
import { identity } from '../../shared/physics/rigid/math'
import {
  acceptTread,
  couple,
  transmissions,
  unloaded,
} from '../../shared/physics/rigid/rollerDrive'
import { sweepTreads } from '../../shared/physics/rigid/treadSweep'
import { press, pressBalls, pressTogether, type Shaft } from '../../shared/physics/rigid/wheels'

await loadPhysics()

const home = { x: 0, z: 0, yaw: 0 }
const dt = 1 / 1920
const radius = 0.075
const mass = 0.8
const moment = 0.4 * mass * radius ** 2
const ball: PieceSpec = {
  mass,
  inertia: [moment, moment, moment],
  body: [{ shape: { type: 'ball', radius } }],
  skin: { stiffness: 28000, firm: 0.05, relaxation: 0.004 },
  material: { friction: 0.6, restitution: 0 },
}
const drive: RollerDrive = {
  inertia: 0.0002,
  freeSpeed: 400,
  stall: 2,
  limit: 0.4,
  brake: 0.12,
  shafts: [
    { roller: 'left', ratio: 0.5, inertia: 0.0004 },
    { roller: 'right', ratio: -1, inertia: 0.0001 },
  ],
}
// Independent oracle. I = 0.0002 + 0.5² * 0.0004 + (-1)² * 0.0001.
// The two contact coordinates point up, with lever magnitudes 20 and 30 mm.
const inertia = 0.0004
const arm = [0.02, 0.03]
const height = 0.7
const centers = [-0.4, 0.4]
const point = (i: number, y = height): Vec3 => [centers[i], y, 0]
const zero: Vec3 = [0, 0, 0]
function design(motor = drive, together = false, overlap = 0.01): RobotSpec {
  return {
    id: 'linked',
    name: 'Linked rollers',
    team: 0,
    credit: { url: '', terms: '' },
    half: 0.2,
    mass: 40,
    poses: { stow: [] },
    colliders: [],
    joints: [],
    pockets: [],
    handles: {},
    transport: 'free',
    rollerDrives: [motor],
    rollers: ([1, -1] as const).map((inward, i) => {
      const r = i ? 0.03 : 0.04
      const x = together ? 0 : centers[i]
      return {
        id: i ? 'right' : 'left',
        link: 'base',
        at: [x - inward * (r + radius - overlap), height, 0],
        axis: [0, 0, 1],
        wheels: [0],
        width: 0.01,
        stiffness: 12000,
        friction: 1.1,
        radius: r,
        inward,
        speed: 300 * arm[i],
        strokes: { half: 0.5, reverse: -1 },
      }
    }),
  }
}
function shafts(command: number, omega: number, spec = design()) {
  const mechanism = mechanismOf(spec)
  const state = mechanism.start(home, [])
  state.command.fill(command)
  state.output.fill(omega / 300)
  mechanism.advance(state, dt)
  return mechanism.rollers(state, dt)
}
function body(position: Vec3, vy = 0) {
  return pressedBody(
    compile(ball),
    { position, rotation: identity },
    { velocity: [0, vy, 0], spin: zero },
  )
}
function read(s: readonly Shaft[]) {
  const omega = s[0].speed / arm[0]
  expect(s[1].speed).toBeCloseTo(-arm[1] * omega, 11)
  return omega
}
const worlds: RigidWorld[] = []
afterEach(() => {
  for (const world of worlds.splice(0)) world.free()
})
function mount(spec = design(), options: Partial<WorldSpec> = {}) {
  const world = new RigidWorld({
    rate: 1920,
    pieces: { ball },
    sweptTreads: true,
    reactions: true,
    ...options,
  })
  worlds.push(world)
  return { world, robot: world.addRobot(spec, home, 'stow') }
}

test('drive data round trips and rejects inconsistent mechanical or motor definitions', () => {
  const spec = design()
  expect(checkRobot(spec)).toEqual([])
  const parsed = readRobotSpec(JSON.parse(JSON.stringify(spec)))
  expect(parsed.problems).toEqual([])
  expect(parsed.spec!.rollerDrives).toEqual(spec.rollerDrives)
  for (const patch of [
    { inertia: NaN },
    { freeSpeed: 0 },
    { limit: 3 },
    { brake: 0.45 },
    { stall: Infinity },
    { shafts: [] },
    { shafts: [...drive.shafts, drive.shafts[0]] },
    ...[{ roller: 'missing' }, { inertia: 0 }, { ratio: -0.5 }, { ratio: 0 }, { ratio: 0.51 }].map(
      (m) => ({ shafts: [{ ...drive.shafts[0], ...m }, drive.shafts[1]] }),
    ),
  ])
    expect(checkRobot(design({ ...drive, ...patch }))).not.toHaveLength(0)
  expect(checkRobot({ ...spec, rollerDrives: [drive, drive] }).join()).toContain('Repeated')
  for (const patch of [{ pull: 4 }, { speed: 8 }, { strokes: { half: -0.2 } }]) {
    const changed = design()
    Object.assign(changed.rollers[1], patch)
    expect(readRobotSpec(changed).spec).toBeUndefined()
  }
})

test('spin, manual, intake, eject and stop command one motor, with independent wear and common RPM drift', () => {
  const { world, robot } = mount(design(), { rate: 120 })
  robot.intake('half')
  world.step()
  expect(robot.requestedTreads).toEqual([3, 4.5])
  expect(() => robot.spin({ left: 1 })).toThrow(/linked/)
  expect(() => robot.runRollers({ left: -1, right: 1 })).toThrow(/linked/)
  expect(robot.requestedTreads).toEqual([3, 4.5])
  robot.spin({ left: -1, right: -1 })
  world.step()
  expect(robot.requestedTreads).toEqual([-6, -9])
  robot.runRollers('reverse', -0.25)
  expect(robot.requestedTreads).toEqual([1.5, 2.25])
  robot.eject(0.25, 'half')
  world.step()
  expect(robot.requestedTreads).toEqual([-0.75, -1.125])
  robot.stop()
  world.step()
  expect(robot.requestedTreads).toEqual([0, 0])
  const settings = estimatedTolerances(31)
  const varied = varyRobot(design(), 0, settings)
  expect(checkRobot(varied)).toEqual([])
  const [a, b] = varied.rollers
  expect(a.radius / 0.04).not.toBe(b.radius / 0.03)
  expect(a.speed / a.radius / 0.5).toBeCloseTo(b.speed / b.radius, 10)
  const rig = mount(design(), { rate: 120, tolerances: settings })
  rig.robot.intake()
  rig.world.advance(0.8)
  expect(rig.robot.treads[0] / a.radius / 0.5).toBeCloseTo(rig.robot.treads[1] / b.radius, 10)
})

test('no load accelerates the complete reflected inertia, tracks the torque-speed knee and brakes once', () => {
  for (const rate of [60, 120, 480, 1920]) {
    const { world, robot } = mount(design(), { rate })
    robot.intake()
    world.advance(0.1)
    expect(robot.treads[0] / arm[0]).toBeCloseTo(100, 9)
    expect(robot.treads[1] / arm[1]).toBeCloseTo(100, 9)
    robot.stop()
    world.advance(0.1)
    expect(robot.treads[0] / arm[0]).toBeCloseTo(70, 9)
    world.advance(0.3)
    expect(robot.treads[0]).toBeCloseTo(0, 10)
    const fast = design()
    for (const roller of fast.rollers) roller.speed *= 4 / 3
    const rig = mount(fast, { rate })
    rig.robot.intake()
    rig.world.advance(0.4)
    // Knee at 320 rad/s after 0.32 s, remaining 0.08 s = one electrical time constant.
    expect(rig.robot.treads[0] / arm[0]).toBeCloseTo(400 - 80 / Math.E, 9)
  }
})

test('running, tight and externally backdriven contacts balance angular impulse and share grip capacity', () => {
  for (const [overlap, vy, direction] of [
    [0.003, 0, 1],
    [0.02, 0, 1],
    [0.012, 20, -1],
  ]) {
    const s = shafts(1, 300, design(drive, false, overlap))
    const results = pressBalls(
      s,
      [0, 1].map((i) => ({ body: body(point(i), vy) })),
      dt,
      0,
    )
    const [a, b] = results.map((r) => r.press!)
    expect(a.shafts[0]).toBeGreaterThan(0)
    expect(a.shafts[1]).toBe(0)
    expect(b.shafts[1]).toBeGreaterThan(0)
    expect(b.shafts[0]).toBe(0)
    const momentum = arm[0] * a.impulse[1] + arm[1] * b.impulse[1]
    expect(direction * momentum).toBeGreaterThan(drive.limit * dt)
    expect(inertia * (read(s) - 300) + momentum).toBeCloseTo(direction * drive.limit * dt, 11)
    expect(a.traction * arm[0] + b.traction * arm[1]).toBeCloseTo(drive.limit, 10)
    for (const p of [a, b])
      expect(Math.abs(p.impulse[1])).toBeLessThanOrEqual(1.1 * p.force * dt + 1e-12)
  }
})

test('two backed loads share one motor grip budget at their respective gear ratios', () => {
  const bank = shafts(1, 300)
  const loads = [0, 1].map((i) => ({
    body: body(point(i)),
    braces: [],
    supports: [{ at: point(i), normal: [0, 1, 0] as Vec3, velocity: zero, friction: 0 }],
  }))
  const [a, b] = pressTogether(bank, loads, dt, 0)
  expect(a!.force).toBeGreaterThan(10)
  expect(b!.force).toBeGreaterThan(10)
  expect(a!.traction * arm[0] + b!.traction * arm[1]).toBeCloseTo(drive.limit, 10)
  expect(a!.traction / a!.force).toBeCloseTo(b!.traction / b!.force, 10)
})

test('one unlinked shaft divides available pull between its treads in either solve', () => {
  for (const swept of [false, true]) {
    const s = { ...shafts(1, 300)[0], coupling: undefined, pull: 10, wheels: [-0.15, 0.15] }
    const loads = s.wheels.map((z) => ({
      body: body([centers[0], height, z]),
      braces: [],
      supports: [],
    }))
    const [a, b] = swept
      ? pressBalls([s], loads, dt, 0).map((r) => r.press)
      : pressTogether([s], loads, dt, 0)
    expect(a!.traction).toBeCloseTo(5, 5)
    expect(b!.traction).toBeCloseTo(5, 5)
  }
})

test('joined surfaces of a second piece keep their own range in a shared solve', () => {
  const bank = shafts(1, 300)
  const loads = [0, 1].map((i) => {
    const at = point(i)
    return { body: { ...body(at), joined: [{ at, reach: radius }] }, braces: [], supports: [] }
  })
  const [a, b] = pressTogether(bank, loads, dt, 0)
  expect(a!.shafts[0]).toBeGreaterThan(10)
  expect(a!.shafts[1]).toBe(0)
  expect(b!.shafts[1]).toBeGreaterThan(10)
  expect(b!.shafts[0]).toBe(0)
  expect(a!.traction * arm[0] + b!.traction * arm[1]).toBeCloseTo(drive.limit, 10)
})

test('opposed tight rollers cannot double the stall budget or the static hold limit', () => {
  const spec = design(drive, true, 0.018)
  const up: Vec3 = [0, 1, 0]
  const at: Vec3 = [0, height, 0]
  const stop = { at, normal: up, velocity: zero, friction: 0 }
  for (const command of [0, 1]) {
    const s = shafts(command, 0, spec)
    const p = press(s, [], [stop], body(at), dt, command ? 0 : gravity)!
    expect(Math.min(...p.shafts)).toBeGreaterThan(100)
    const max = command ? drive.limit : drive.brake
    const lever = (p.shafts[0] * arm[0] + p.shafts[1] * arm[1]) / (p.shafts[0] + p.shafts[1])
    expect(p.traction * lever).toBeCloseTo(max, 10)
    expect(p.speeds[0] / arm[0]).toBeCloseTo(-p.speeds[1] / arm[1], 10)
    expect(Math.abs(p.speeds[0])).toBeLessThan(0.02)
  }
})

test('a coasted drive transmits external work through a reversing gear without motor impulse', () => {
  const s = shafts(0, 0, design({ ...drive, brake: 0 }))
  const [a, b] = pressBalls(s, [{ body: body(point(0), 6) }, { body: body(point(1)) }], dt, 0)
  const impulse = arm[0] * a.press!.impulse[1] + arm[1] * b.press!.impulse[1]
  expect(a.velocity[1]).toBeLessThan(6)
  expect(b.velocity[1]).toBeGreaterThan(0)
  expect(read(s)).toBeGreaterThan(0)
  expect(impulse + inertia * read(s)).toBeCloseTo(0, 12)
  expect(a.press!.traction + b.press!.traction).toBe(0)
  const energy = (v: Vec3, w: Vec3) =>
    (mass * Math.hypot(...v) ** 2 + moment * Math.hypot(...w) ** 2) / 2
  const final =
    energy(a.velocity, a.spin) + energy(b.velocity, b.spin) + 0.5 * inertia * read(s) ** 2
  expect(final).toBeLessThan(0.5 * mass * 6 ** 2)
})

test('a 32-slice sweep commits only the accepted motor budget, including the untouched inertia', () => {
  const start = 240
  const s = shafts(1, start)
  const period = 1 / 60
  let torque = 0,
    count = 0
  const feed = (id: number) => ({
    stock: compile(ball),
    state: {
      id,
      kind: 'ball',
      position: point(id),
      rotation: identity,
      velocity: zero,
      spin: zero,
      asleep: false,
    },
    react: (index: number, _: Vec3, j: Vec3, [x, y]: Vec3) => {
      // Reaction on the shaft projected onto axis cross (-normal).
      const tangent = (j[0] * y - j[1] * x) / Math.hypot(x, y)
      torque += tangent * (index ? -arm[1] : arm[0])
      count++
    },
  })
  const frames = sweepTreads([feed(0), feed(1)], s, period, 0, 0.5)
  expect(read(s)).toBeCloseTo(start, 10)
  expect(count).toBe(0)
  for (const f of frames) f.report()
  expect(count).toBeGreaterThan(20)
  const [left, right] = frames[0].found.speeds
  expect(left / arm[0]).toBeCloseTo(-right / arm[1], 10)
  const motor = inertia * (left / arm[0] - start) - torque
  expect(motor).toBeCloseTo(drive.limit * period, 10)
  expect(frames[0].found.traction * arm[0] + frames[1].found.traction * arm[1]).toBeLessThanOrEqual(
    drive.limit + 1e-10,
  )
})

test('one tick of motor torque across two pieces, including an ordinary hit and a blocked sweep retry', () => {
  for (const path of ['batch', 'mixed', 'ordinary', 'retry']) {
    const { robot, world } = mount(design(), {
      sweptTreads: path !== 'ordinary',
      pieces: { ball, backed: { ...ball, supportContact: 'shaft' } },
      fixtures:
        path === 'retry'
          ? [
              {
                id: 'stop',
                moving: true,
                at: point(0, height + radius + 0.012),
                parts: [{ shape: { type: 'box', half: [0.12, 0.01, 0.12] } }],
              },
            ]
          : [],
    })
    robot.intake()
    world.advance(0.35)
    const before = robot.treads[0] / arm[0]
    const a = world.add(path === 'mixed' ? 'backed' : 'ball', { position: point(0) })
    const b = world.add('ball', { position: point(1) })
    if (path === 'retry')
      world.move('stop', { position: point(0, height + radius + 0.0099), rotation: identity })
    world.step()
    expect(robot.gripping).toHaveLength(2)
    expect(robot.pieceLoads).toHaveLength(2)
    const omega = robot.treads[0] / arm[0]
    expect(robot.treads[1] / arm[1]).toBeCloseTo(omega, 10)
    // At this one-slice nip, both normals are horizontal. The measured
    // vertical reactions are the negatives of the delivered tread impulses.
    const spent = robot.pieceLoads.reduce(
      (sum, p) => {
        expect([a, b]).toContain(p.piece)
        return sum - p.impulse[1] * arm[p.piece === a ? 0 : 1]
      },
      inertia * (omega - before),
    )
    expect(spent).toBeCloseTo(drive.limit * world.dt, 9)
    const load = robot.gripping.find((p) => p.piece === a)!.force
    const expected = press([shafts(1, before)[0]], [], [], body(point(0)), dt, gravity)!.force
    // A falling stop invalidates the free midpoint solve for just this piece.
    if (path === 'batch') expect(Math.abs(load - expected)).toBeGreaterThan(0.1)
    else expect(load).toBeCloseTo(expected, 3)
  }
})

test('one remote shaft spins down the entire train and a second robot using the same spec stays independent', () => {
  const spec = design()
  const { robot, world } = mount(spec, { rate: 120 })
  const peer = world.addRobot(spec, { ...home, z: 1 }, 'stow')
  robot.intake()
  peer.intake()
  world.advance(0.4)
  world.add('ball', { position: point(1) })
  world.step()
  expect(robot.gripping[0].rollers[0]).toBe(0)
  expect(robot.treads[0]).toBeLessThan(5.9)
  expect(robot.treads[0] / arm[0]).toBeCloseTo(robot.treads[1] / arm[1], 10)
  expect(peer.treads[0]).toBeCloseTo(6, 10)
  const fork = world.fork()
  worlds.push(fork)
  for (let i = 0; i < 12; i++) {
    world.step()
    fork.step()
    expect(fork.hash()).toBe(world.hash())
  }
})

test('a full transit with no electrical input cannot increase piece plus train energy', () => {
  for (const brake of [0, drive.brake])
    for (const rate of [60, 120, 240, 480]) {
      const { robot, world } = mount(design({ ...drive, brake }, true), { rate })
      world.add('ball', { position: [0, height - 0.06, 0], velocity: [0, 6, 0] })
      const energy = () => world.energy() + 0.5 * inertia * (robot.treads[0] / arm[0]) ** 2
      const start = energy()
      let peak = 0
      for (let i = 0; i < rate / 12; i++) {
        world.step()
        expect(robot.requestedTreads).toEqual([0, 0])
        expect(robot.treads[1] / arm[1]).toBeCloseTo(robot.treads[0] / arm[0], 10)
        peak = Math.max(peak, robot.treads[0])
        expect(energy()).toBeLessThanOrEqual(start + 0.0001)
      }
      expect(peak).toBeGreaterThan(0.1)
      expect(energy()).toBeLessThan(start - 0.01)
      expect(world.pieces[0].position[1]).toBeGreaterThan(height + 0.06)
    }
})

test('flexible contacts warm start without overwriting an unloaded linked shaft', () => {
  const rod: PieceSpec = {
    ...ball,
    ...softRod(0.3, 0.025, { young: 4e5 }, 5),
    mass: 0.2,
    inertia: [0.0016, 0.00007, 0.0016],
  }
  const { robot, world } = mount(design(), { rate: 1920, pieces: { rod } })
  robot.intake()
  world.advance(0.4)
  world.add('rod', { position: [centers[0] - 0.05, height, 0] })
  for (let i = 0; i < 2; i++) {
    world.step()
    expect(robot.gripping[0].rollers[0]).toBeGreaterThan(1)
    expect(robot.gripping[0].rollers[1]).toBe(0)
    expect(robot.treads[0] / arm[0]).toBeCloseTo(robot.treads[1] / arm[1], 10)
    expect(robot.treads[0]).toBeLessThan(6)
  }
})

test('a fixture row needs no robot, shares one angular state, and never couples to its twin', () => {
  const layout = transmissions({
    rollers: [
      { id: 'left', radius: 0.04, speed: 6 },
      { id: 'right', radius: 0.03, speed: 9 },
    ],
    rollerDrives: [drive],
  })
  const bare = (i: number): Shaft => ({
    radius: i ? 0.03 : 0.04,
    center: [centers[i] + (i ? 0.095 : -0.105), height, 0],
    axis: [0, 0, 1],
    width: 0.01,
    wheels: [0],
    stiffness: 12000,
    friction: 1.1,
    velocity: zero,
    axisVelocity: zero,
    speed: i ? -9 : 6,
    target: 0,
    pull: 0,
  })
  const row = () => couple(layout, [bare(0), bare(1)], [1, 1])
  const first = row(),
    second = row()
  const all = [[], first, second]
  const loaded = new Set<Shaft>()
  // Solve only the second shaft of row 1. Neither this trial nor an identical
  // layout in row 2 may alter the state until the first hit is accepted.
  const hit = press([first[1]], [], [], body(point(1)), dt, 0)!
  expect(read(first)).toBeCloseTo(300, 12)
  acceptTread(all[1], first[1].coupling!, hit.speeds[0], loaded)
  expect(read(first)).toBeLessThan(300)
  expect(loaded.size).toBe(2)
  expect(first.map((s) => s.pull)).toEqual([0, 0])
  expect(read(second)).toBeCloseTo(300, 12)
  expect(second[0].pull).toBeCloseTo(20, 10)
  expect(unloaded(first[0], dt)).toBeCloseTo(first[0].speed, 12)
  const next = press([first[0]], [], [], body(point(0)), dt, 0)!
  const sum = arm[1] * hit.impulse[1] + arm[0] * next.impulse[1]
  expect(sum + inertia * (next.speeds[0] / arm[0] - 300)).toBeCloseTo(drive.limit * dt, 11)
})
