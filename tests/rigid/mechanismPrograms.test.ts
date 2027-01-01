import { afterEach, expect, test } from 'bun:test'
import { compile, pressedBody } from '../../shared/physics/rigid/dents'
import { press } from '../../shared/physics/rigid/wheels'
import {
  RigidWorld,
  loadPhysics,
  emptyField,
  turn,
  mechanismOf,
  dents,
  type WorldSpec,
  type Vec3,
  type PieceSpec,
} from '../../shared/physics/rigid'
import { checkRobot, type RobotSpec, type Roller } from '../../shared/robot'
import { expectPose } from '../posed'

await loadPhysics()

const home = { x: 0, z: 0, yaw: 0 }
const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.09 } }],
  mass: 0.2,
  inertia: [0.000648, 0.000648, 0.000648],
  material: { friction: 0.7, restitution: 0.35 },
  skin: { stiffness: 1500, firm: 0.03 },
}
const slides = {
  type: 'prismatic',
  axis: [0, 1, 0],
  min: 0,
  max: 0.4,
  rate: 0.6,
  acceleration: 3,
} as const
const pivot = {
  type: 'revolute',
  axis: [0, 0, 1],
  min: 0,
  max: 1.6,
  rate: 2,
  acceleration: 8,
} as const
// Two vertical shafts face each other. The mounts turn local Z onto ±Y.
const pair = (link: string): Roller[] =>
  ([-1, 1] as const).map((side) => ({
    id: link + (side > 0 ? 'R' : 'L'),
    link,
    at: [0.2, 0, side * 0.105],
    axis: [0, 0, 1],
    rotation: turn([1, 0, 0], (-side * Math.PI) / 2),
    inward: 1,
    radius: 0.03,
    wheels: [-0.03, 0.03],
    stiffness: 3000,
    friction: 0.9,
    speed: 2,
    strokes: link === 'hand' ? { collect: 0, toss: -1 } : { collect: 1, toss: 0 },
  }))
// A folding intake and a separate wrist. A follower of a follower moves
// along a reversed rail. Together the three stages rise 2.25 m per metre.
const design: RobotSpec = {
  id: 'twins',
  team: 0,
  name: 'Twins',
  credit: { url: '', terms: '' },
  half: 0.35,
  halfLength: 0.37,
  mass: 50,
  joints: [
    { ...pivot, id: 'intake', origin: [0.4, 0.09, 0.18] },
    { ...slides, id: 'lift', origin: [0.4, 0.07, -0.18] },
    {
      ...slides,
      id: 'stage',
      parent: 'lift',
      origin: [0, 0, 0],
      follows: { joint: 'lift', ratio: 0.75, offset: 0.02 },
    },
    {
      ...slides,
      id: 'tool',
      parent: 'stage',
      origin: [0, 0, 0],
      axis: [0, -1, 0],
      min: -0.2,
      max: 0,
      follows: { joint: 'stage', ratio: -2 / 3, offset: (0.02 * 2) / 3 },
    },
    { ...pivot, id: 'hand', parent: 'tool', origin: [0, 0, 0] },
  ],
  colliders: ['intake', 'hand'].map((link) => ({
    link,
    at: [0.09, 0, 0],
    shape: { type: 'box', half: [0.01, 0.06, 0.15] },
  })),
  rollers: [...pair('intake'), ...pair('hand')],
  pockets: [],
  poses: { floor: [0, 0, 0], high: [0, 0.36, 0.55], fold: [1.5, 0, 0] },
  handles: { ball: ['floor', 'high'] },
}

const worlds: RigidWorld[] = []
afterEach(() => worlds.splice(0).forEach((world) => world.free()))
function open(spec: WorldSpec = { pieces: {} }) {
  const world = new RigidWorld(spec)
  worlds.push(world)
  return world
}

function approach() {
  const world = open({ ...emptyField, pieces: { ball } })
  const robot = world.addRobot(design, home, 'floor')
  const [floor, hand] = [0.18, -0.18].map((z) => world.add('ball', { position: [1.4, 0.09, z] }))
  robot.intake()
  robot.drive({ ...home, x: 0.8 })
  world.advance(0.8)
  return { world, robot, floor, hand }
}

test('two pickups, a selective release, and a throw from the elevated wrist', () => {
  expect(checkRobot(design)).toEqual([])
  const { world, robot, floor, hand } = approach()
  expect(robot.gripping.map((g) => g.piece)).toEqual([floor, hand])
  robot.drive({ ...home, x: 0.85 })
  world.advance(0.05)
  world.advance(0.4)
  expect(robot.held.map((p) => p.id)).toEqual([floor, hand])
  expect(robot.grips.every((g) => g.limit > ball.mass * 9.81)).toBeTrue()
  // A rejected motor command must not release either piece.
  expect(() => robot.runRollers({ handL: NaN })).toThrow()
  expect(robot.held).toHaveLength(2)
  robot.runRollers('toss', 0)
  expect(robot.held).toHaveLength(2)
  robot.runRollers({ intakeL: -1, intakeR: -1 })
  expect(robot.held.map((p) => p.id)).toEqual([hand])
  robot.aim('high', true)
  world.advance(1.2)
  expect(robot.arrived).toBeTrue()
  expect(robot.link('hand').position[1]).toBeCloseTo(0.09 + 2.25 * 0.36, 8)
  expect(world.get(floor)!.position[0]).toBeGreaterThan(2)
  expect(world.get(hand)!.holder).toBe(robot.id)
  expect(world.get(hand)!.position[1]).toBeGreaterThan(0.95)
  const links = Object.fromEntries(
    mechanismOf(design).links.map((link) => [link, robot.link(link)]),
  )
  const touches = dents(ball, world.get(hand)!, design, links)
  expect(new Set(touches.flatMap((d) => (d.roller === undefined ? [] : [d.roller])))).toEqual(
    new Set([2, 3]),
  )
  robot.runRollers('toss')
  world.advance(0.1)
  const thrown = world.get(hand)!
  expect(thrown.holder).toBeUndefined()
  expect(thrown.velocity[0]).toBeGreaterThan(1)
  expect(thrown.velocity[1]).toBeGreaterThan(0.1)
  expect(Math.abs(thrown.velocity[2])).toBeLessThan(0.05)
})

test('an idle hand can grip while another program runs and still eject normally', () => {
  const { world, robot, floor, hand } = approach()
  expect(robot.held).toHaveLength(0)
  robot.runRollers('collect')
  robot.drive({ ...home, x: 0.85 })
  world.advance(0.05)
  const copy = world.fork()
  worlds.push(copy)
  world.advance(0.45)
  copy.advance(0.45)
  expect(copy.robots[robot.id].treads).toEqual(robot.treads)
  expect(copy.hash()).toBe(world.hash())
  expect(robot.held.map((p) => p.id)).toEqual([hand])
  expect(robot.gripping.map((p) => p.piece)).toEqual([floor])
  expect(robot.treads[0]).toBeGreaterThan(1.5)
  expect(robot.treads[2]).toBe(0)
  robot.eject()
  world.advance(0.35)
  expect(robot.held).toHaveLength(0)
  for (const id of [floor, hand]) expect(world.get(id)!.position[0]).toBeGreaterThan(1.7)
})

test('an open intake passes the same loose ball into a second set of rollers', () => {
  // Align the two lanes and remove the stop behind the intake.
  const feed: RobotSpec = {
    ...design,
    joints: [{ ...design.joints[0], origin: [0.49, 0.09, -0.18] }, ...design.joints.slice(1)],
    colliders: design.colliders.filter((part) => part.link === 'hand'),
  }
  const world = open({ ...emptyField, pieces: { ball } })
  const robot = world.addRobot(feed, home, 'floor')
  const id = world.add('ball', { position: [1.4, 0.09, -0.18] })
  robot.runRollers({ intakeL: 1, intakeR: 1, handL: 1, handR: 1 })
  let entered = false,
    transferred = false
  for (let step = 1; step <= 120; step++) {
    robot.drive({ ...home, x: Math.min(0.8, step * world.dt) })
    world.step()
    const load = robot.gripping.find((g) => g.piece === id)?.rollers
    if (!load) continue
    if (load[0] && load[1] && !load[2] && !load[3]) entered = true
    if (!transferred && !load[0] && !load[1] && load[2] && load[3]) {
      expect(entered).toBeTrue()
      expect(world.get(id)!.holder).toBeUndefined()
      transferred = true
      robot.runRollers('collect')
    }
  }
  expect(transferred).toBeTrue()
  expect(robot.held.map((p) => p.id)).toEqual([id])
  robot.aim('high', true)
  world.advance(1.2)
  expect(world.get(id)!.position[1]).toBeGreaterThan(0.95)
  expect(robot.treads).toEqual([2, 2, 0, 0])
})

test('programs and individual shares respect the same motor limits', () => {
  const robot = open().addRobot(design, home, 'floor')
  const mechanism = mechanismOf(design)
  expect(mechanism.rollerCommands('collect', 0.5)).toEqual([0.5, 0.5, 0, 0])
  expect(mechanism.rollerCommands({ handL: 0.6, handR: -0.4 }, 0.5)).toEqual([0, 0, 0.3, -0.2])
  // In a named program a missing entry inherits full power, as it does for intake().
  const partial = mechanismOf({
    ...design,
    rollers: design.rollers.map((r, i) => (i ? r : { ...r, strokes: { steer: -0.5 } })),
  })
  expect(partial.rollerCommands('steer', 0.8)).toEqual([-0.4, 0.8, 0.8, 0.8])
  expect(() => robot.runRollers('toString')).toThrow()
  expect(() => robot.runRollers({ missing: 1 })).toThrow()
  expect(() => robot.runRollers({ intakeL: -1.1 })).toThrow()
  expect(() => robot.runRollers('toss', Infinity)).toThrow()
})

test('a rotated shaft carries an offset wheel through chassis and wrist motion', () => {
  const mechanism = mechanismOf(design)
  const state = mechanism.start(home, design.poses.floor)
  state.follow = [...design.poses.high]
  state.target = { x: 1, z: 2, yaw: Math.PI / 2 }
  state.due = 1
  const dt = 1 / 120
  mechanism.advance(state, dt)
  const moving = mechanism.rollers(state, dt)[3]
  const end = mechanism.shafts(state.to)[3]
  expect(end.axis[0]).toBeCloseTo(0, 8)
  expect(end.axis[1]).toBeCloseTo(Math.cos(0.55), 8)
  expect(end.axis[2]).toBeCloseTo(-Math.sin(0.55), 8)
  for (const offset of moving.wheels)
    for (let k = 0; k < 3; k++) {
      const start = moving.center[k] + offset * moving.axis[k]
      const speed = moving.velocity[k] + offset * moving.axisVelocity[k]
      expect(start + dt * speed).toBeCloseTo(end.center[k] + offset * end.axis[k], 8)
    }
})

test('a wrist wheel stops on the folding intake shell only for the listed pair', () => {
  const guarded: RobotSpec = {
    ...design,
    shell: [
      {
        link: 'intake',
        at: [0.2, 0.25, -0.255],
        shape: { type: 'box', half: [0.024, 0.015, 0.018] },
      },
    ],
    selfCollisions: [['hand', 'intake']],
  }
  const world = open()
  const robot = world.addRobot(guarded, home, 'floor')
  const raise = [0, 0.36, 0]
  // The endpoints are clear. The wheel crosses the shell in between.
  expect(robot.canSwing(raise)).toBeFalse()
  robot.aim(raise)
  world.advance(1.2)
  // The top of the wheel starts at 145 mm and meets the guard at 325 mm.
  expect(robot.joints[1]).toBeCloseTo((0.325 - 0.145) / 2.25, 3)
  expect(robot.clashes.find((c) => c.link === 'hand')).toMatchObject({
    other: { type: 'robot', id: robot.id, link: 'intake' },
  })
  expect(robot.shove).toBeUndefined()
  expect(robot.canSwing('fold')).toBeTrue()
  robot.aim('fold')
  world.advance(1.4)
  expect(robot.canSwing([1.5, 0.36, 0])).toBeTrue()
  robot.aim([1.5, 0.36, 0])
  world.advance(1.2)
  expect(robot.joints).toEqual([1.5, 0.36, 0])
  expect(robot.clashes).toHaveLength(0)
  const bare = open()
  const unchecked = bare.addRobot({ ...guarded, selfCollisions: undefined }, home, 'floor')
  expect(unchecked.canSwing(raise)).toBeTrue()
  unchecked.aim(raise)
  bare.advance(1.2)
  expect(unchecked.joints).toEqual(raise)
})

test('a descending gate and rising ground each press back the same idle hand', () => {
  for (const moving of [true, false]) {
    const world = open({
      pieces: {},
      fixtures: [
        {
          id: 'gate',
          moving,
          at: [0.6, 0.67, -0.18],
          parts: [{ shape: { type: 'box', half: [0.06, 0.02, 0.2] } }],
        },
      ],
    })
    const robot = world.addRobot(design, home, [0, 0.2, 0])
    if (moving) world.move('gate', { position: [0.6, 0.53, -0.18], rotation: [0, 0, 0, 1] })
    else robot.drive({ ...home, y: 0.14 })
    world.advance(0.5)
    expect(robot.clashes[0]).toMatchObject({ link: 'hand', other: { type: 'fixture', id: 'gate' } })
    expect(robot.link('hand').position[1] + 0.055).toBeCloseTo(moving ? 0.51 : 0.65, 3)
    expect(robot.joints[1]).toBeLessThan(0.17)
    if (moving) world.move('gate', { position: [0.6, 0.67, -0.18], rotation: [0, 0, 0, 1] })
    else robot.drive(home)
    world.advance(0.5)
    expect(robot.joints).toEqual([0, 0.2, 0])
  }
})

test('opposing jaws stop relative motion without stalling their shared carriage', () => {
  const jaws: RobotSpec = {
    ...design,
    joints: [
      { ...slides, id: 'lift', origin: [0.4, 0.25, 0] },
      { ...slides, id: 'lower', parent: 'lift', origin: [0, -0.14, 0] },
      {
        ...slides,
        id: 'upper',
        parent: 'lift',
        origin: [0, 0.14, 0],
        min: -0.4,
        max: 0,
        follows: { joint: 'lower', ratio: -1 },
      },
    ],
    colliders: ['lower', 'upper'].map((link) => ({
      link,
      at: [0.2, 0, 0],
      shape: { type: 'box', half: [0.05, 0.02, 0.05] },
    })),
    rollers: [],
    poses: { open: [0, 0], closed: [0.4, 0.32] },
    handles: {},
    selfCollisions: [['lower', 'upper']],
  }
  for (const jump of [false, true]) {
    const world = open()
    const robot = world.addRobot(jaws, home, 'open')
    expect(robot.canSwing('closed')).toBeFalse()
    const destination = { x: 0.3, z: 2, yaw: 1.1 }
    robot.drive(destination)
    if (jump) {
      robot.follow(jaws.poses.closed)
      world.step()
    } else {
      robot.aim('closed')
      world.advance(1.2)
    }
    expect(robot.chassis).toMatchObject(destination)
    expect(robot.joints[0]).toBe(0.4)
    expect(robot.joints[1]).toBeCloseTo(0.12, 3)
    expect(robot.shove).toBeUndefined()
    expect(robot.clashes).toHaveLength(2)
    expect(robot.canSwing('open')).toBeTrue()
    robot.aim('open')
    world.step()
    expect(robot.clashes).toHaveLength(0)
  }
})

test('the low intake meets a long implicit bumper in either registration order', () => {
  const parked: RobotSpec = {
    ...design,
    id: 'parked',
    joints: [],
    colliders: [],
    rollers: [],
    poses: { home: [] },
    handles: {},
    halfLength: 0.5,
  }
  for (const first of [true, false]) {
    const world = open()
    const park = () => world.addRobot(parked, { ...home, x: 1.6 }, 'home')
    if (first) park()
    const robot = world.addRobot(design, home, 'floor')
    if (!first) park()
    for (let i = 0; i < 85 && !robot.clashes.length; i++) {
      robot.drive({ ...home, x: robot.chassis.x + world.dt })
      world.step()
    }
    // The 1.1 m bumper face meets the 0.6 m shaft and 26 mm wheel core.
    expect(robot.chassis.x).toBeCloseTo(1.1 - 0.6 - 0.026, 2)
    expect(robot.clashes[0].other).toMatchObject({ type: 'robot', link: 'base' })
  }
})

test('two slides stop on the same bumper and report both contacts', () => {
  const slide: RobotSpec = {
    ...design,
    joints: [
      { ...slides, id: 'left', origin: [0.5, 0.127, -0.15], axis: [-1, 0, 0] },
      { ...slides, id: 'right', origin: [0.55, 0.127, 0.15], axis: [-1, 0, 0] },
    ],
    // A pad made of adjacent solids should give back the closing distance only once.
    colliders: ['left', 'right'].flatMap((link) =>
      Array.from({ length: 8 }, (_, i) => ({
        link,
        at: [0, 0, (i - 3.5) * 0.025] as Vec3,
        shape: { type: 'box', half: [0.018, 0.015, 0.0125] } as const,
      })),
    ),
    rollers: [],
    poses: { open: [0, 0], closed: [0.35, 0.35] },
    handles: {},
    selfCollisions: [
      ['base', 'left'],
      ['right', 'base'],
    ],
  }
  const world = open()
  const robot = world.addRobot(slide, home, 'open')
  expect(robot.canSwing('closed')).toBeFalse()
  robot.aim('closed')
  world.advance(0.5)
  expect(robot.clashes.filter((c) => c.link === 'base')).toMatchObject([
    { other: { type: 'robot', link: 'left' } },
    { other: { type: 'robot', link: 'right' } },
  ])
  for (let i = 0; i < 60; i++) {
    world.step()
    expect(robot.joints[0]).toBeCloseTo(0.5 - 0.37 - 0.018, 3)
    expect(robot.joints[1]).toBeCloseTo(0.55 - 0.37 - 0.018, 3)
    expect(robot.clashes).toHaveLength(4)
  }
  // Even a millimetre matters at a hard stop.
  expect(robot.canSwing([robot.joints[0] + 0.001, robot.joints[1]])).toBeFalse()
  expect(robot.canSwing('open')).toBeTrue()
})

test('the sweep includes the ends of a wide roller mounted on a pivot', () => {
  const wide: RobotSpec = {
    ...design,
    joints: [design.joints[0]],
    colliders: [],
    rollers: [{ ...design.rollers[0], at: [0, 0, 0], width: 0.4, wheels: [0] }],
    poses: { floor: [0] },
    handles: {},
  }
  expect(mechanismOf(wide).swing([0], [1])).toBeGreaterThanOrEqual(0.2)
})

test('a narrow idler fits beside a bumper when its full tread clears', () => {
  const idler: RobotSpec = {
    ...design,
    joints: [{ ...slides, id: 'slide', origin: [0.4, 0.127, 0], axis: [-1, 0, 0] }],
    colliders: [],
    rollers: [{ ...design.rollers[0], link: 'slide', at: [0, 0, 0], wheels: [0], radius: 0.003 }],
    poses: { open: [0], near: [0.026] },
    handles: {},
    selfCollisions: [['base', 'slide']],
  }
  const world = open()
  const robot = world.addRobot(idler, home, 'open')
  expect(robot.canSwing('near', { room: 0 })).toBeTrue()
  robot.aim('near')
  world.advance(0.4)
  expectPose(robot, idler.poses.near)
  expect(robot.clashes).toHaveLength(0)
})

test('opposite patches on a hull corner cannot leave a shaft with NaN speed', () => {
  const points = Array.from({ length: 8 }, (_, i): Vec3 => [
    i & 1 ? 0.05 : -0.05,
    i & 2 ? 0.05 : -0.05,
    i & 4 ? 0.05 : -0.05,
  ])
  const block = compile({ ...ball, body: [{ shape: { type: 'hull', points } }] })
  const body = pressedBody(block, {
    position: [0, 0, 0],
    rotation: [0, 0, Math.sqrt(0.2), Math.sqrt(0.8)],
  })
  // One sample on one face and two on the other leave a purely axial normal.
  const shaft = {
    axis: [1, 0, 0],
    center: [0.05 * 0.6 + 0.051 * 0.8, 0.05 * 0.8 - 0.051 * 0.6, 0],
    radius: 0.04,
    wheels: [0],
    width: 0.03,
    stiffness: 1000,
    friction: 1,
    velocity: [0, 0, 0],
    axisVelocity: [0, 0, 0],
    speed: 1,
    target: 1,
    pull: 35,
  } as const
  expect(press([shaft], [], [], body, 1 / 120, 9.81)).toBeUndefined()
})
