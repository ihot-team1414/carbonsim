import { afterEach, expect, test } from 'bun:test'
import {
  gravity,
  loadPhysics,
  readFieldJoints,
  RigidWorld,
  Simulation,
  type FieldJoint,
  type FieldJointSpec,
  type Fixture,
  type PieceSpec,
} from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { linkages, field as chargedUp } from '../../src/2023/pieces'
import { maxTilt, stations } from '../../src/2023/terrain'
import { pieces } from '../../src/2025/pieces'

await loadPhysics()
const rates = [60, 120, 240]
const hosts: (RigidWorld | Simulation)[] = []
afterEach(() => hosts.splice(0).forEach((host) => host.free()))
const walls = { bounds: [-6, 6, -4, 4] as const }

const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.1 } }],
  mass: 0.5,
  inertia: [0.002, 0.002, 0.002],
  material: { friction: 0.6, restitution: 0 },
  skin: { stiffness: 1200, firm: 0.04 },
}
const deck: Fixture = {
  id: 'deck',
  moving: true,
  at: [0, 0.8, 0],
  parts: [{ shape: { type: 'box', half: [1, 0.03, 0.5] } }],
}
const rail: FieldJointSpec = { type: 'slide', axis: [1, 0, 0], mass: 2, min: -2, max: 2 }
const seesaw: FieldJointSpec = {
  type: 'hinge',
  axis: [0, 0, 1],
  mass: 6,
  inertia: 2,
  min: -0.18,
  max: 0.18,
  stiffness: 6,
  damping: 4,
  friction: 0.05,
}

function open(joint: FieldJointSpec, rate = 120, fixture = deck) {
  const world = new RigidWorld({ rate, fixtures: [{ ...fixture, joint }], pieces: { ball } })
  hosts.push(world)
  const part = world.joints.get(fixture.id)!
  const push = (effort: number, seconds: number) => {
    for (let i = 0; i < Math.round(seconds * rate); i++) {
      part.push(effort)
      world.step()
    }
  }
  return { world, part, push }
}

test('field JSON is copied, strictly typed and checked against the moving fixtures before play', () => {
  const fixtures = [deck, { ...deck, id: 'slider' }]
  const [hinge, slide] = [
    { id: 'deck', ...seesaw },
    { id: 'slider', ...rail },
  ] as FieldJoint[]
  const file = JSON.parse(JSON.stringify([hinge, slide]))
  const parsed = readFieldJoints(file, fixtures)
  expect(parsed).toEqual(file)
  file[0].axis[2] = 0
  expect(parsed[0].axis).toEqual([0, 0, 1])
  for (const bad of [
    '[]',
    [null],
    [hinge, hinge],
    [{ ...hinge, type: 'revolute' }],
    [{ ...hinge, mass: '6' }],
    [{ ...hinge, damping: null }],
    [{ ...hinge, axis: [0, 0, 1, 0] }],
    [{ ...hinge, axis: [0, 0.5, 0] }],
    [{ ...hinge, pivot: [0, 101, 0] }],
    [{ ...hinge, center: [2, 0, 0] }],
    [{ ...hinge, max: 45 }],
    [{ ...hinge, dampning: 1 }],
    [{ ...hinge, latched: 'yes' }],
    [{ ...slide, inertia: 1 }],
    [{ ...slide, max: 101 }],
    [{ ...slide, min: 0, max: 0 }],
    [{ ...slide, stiffness: 2e6 }],
    Array(257),
  ])
    expect(() => readFieldJoints(bad, fixtures)).toThrow()
  expect(() => readFieldJoints([slide], [{ ...deck, id: 'slider', moving: false }])).toThrow(
    /moving/,
  )
  // A world refuses to swing something that is bolted down.
  expect(() => open(rail, 120, { ...deck, moving: false })).toThrow(/moving/)
})

test('a sprung platform carries its own weight and sags another m g / k under a ball', () => {
  const stiffness = 400
  const { world, part } = open({
    ...rail,
    axis: [0, 1, 0],
    mass: 4,
    stiffness,
    damping: 45,
    rest: (4 * gravity) / stiffness,
  })
  const id = world.add('ball', { position: [0, 1.3, 0] })
  for (let i = 0; i < 480; i++) world.step()
  const sag = (ball.mass * gravity) / stiffness
  expect(part.state.position).toBeCloseTo(-sag, 4)
  expect(world.get(id)!.position[1]).toBeCloseTo(0.93 - sag, 2)
  world.remove(id)
  for (let i = 0; i < 360; i++) world.step()
  expect(part.state.position).toBeCloseTo(0, 5)
})

test('effort, gravity along the axis and a spring give the textbook motion at every rate', () => {
  for (const rate of rates) {
    const ramp = open({ ...rail, axis: [0, 0.6, 0.8] }, rate)
    ramp.push(8, 0.25)
    const a = 8 / 2 - 0.6 * gravity
    expect(ramp.part.state.velocity).toBeCloseTo(a * 0.25, 5)
    expect(ramp.part.state.position).toBeCloseTo((a * 0.25 ** 2) / 2, 2)
    expect(ramp.world.fixturePose('deck').position[1]).toBeCloseTo(
      0.8 + 0.6 * ramp.part.state.position,
      6,
    )
    // 10 N on 4 kg and 100 N/m swings to 0.1 (1 - cos 5t).
    const spring = open({ ...rail, mass: 4, stiffness: 100 }, rate)
    spring.push(10, 0.5)
    expect(spring.part.state.position).toBeCloseTo(0.1 * (1 - Math.cos(2.5)), 3)
  }
})

test('a hanging flap settles where spring preload balances the rotated gravity moment', () => {
  const [stiffness, angle, mass, radius] = [6, -0.3, 2, 0.25]
  const { world, part } = open({
    ...seesaw,
    min: -1,
    max: 1,
    mass,
    inertia: 0.5,
    center: [radius, 0, 0],
    stiffness,
    damping: 2,
    friction: 0,
    rest: angle + (mass * gravity * radius * Math.cos(angle)) / stiffness,
  } as FieldJointSpec)
  for (let i = 0; i < 900; i++) world.step()
  expect(part.state.position).toBeCloseTo(angle, 4)
  expect(part.state.velocity).toBeCloseTo(0, 5)
})

test('a dry bearing holds below breakaway and coasts to a stop without reversing', () => {
  const { part, push } = open({ ...rail, friction: 2, damping: 20 })
  push(-1.8, 1)
  expect(Math.abs(part.state.position)).toBeLessThan(0.002)
  push(7, 2)
  expect(part.state.velocity).toBeCloseTo((7 - 2) / 20, 2)
  for (let i = 0; i < 60; i++) {
    push(0, 1 / 120)
    expect(part.state.velocity).toBeGreaterThanOrEqual(0)
  }
  expect(part.state.velocity).toBeLessThan(1e-3)
})

test('a stop returns its share of the speed, then holds a steady press', () => {
  for (const restitution of [0.2, 0.5, 0.8]) {
    const { part, push, world } = open({ ...rail, min: 0, max: 0.2, restitution })
    push(20, 0.1)
    const speed = part.state.velocity
    while (part.state.velocity > 0 && world.time < 2) world.step()
    for (let i = 0; i < 6; i++) world.step()
    expect(-part.state.velocity / speed).toBeWithin(restitution - 0.08, restitution + 0.08)
  }
  const { part, push } = open({ ...rail, max: 0.2, stiffness: 400, damping: 45, restitution: 0.1 })
  push(300, 3)
  expect(part.state.position).toBeWithin(0.2, 0.2 + 300 / (2 * 110 ** 2) + 1e-4)
})

// Keep the real mass, size and rebound, and leave out what the air takes.
const algae = { ...pieces.algae.spec, drag: 0, magnus: 0, spinDecay: 0 }
test('a dropped ball shares its impulse with a light plate and never gains energy', () => {
  const plate: Fixture = {
    id: 'plate',
    moving: true,
    at: [0, 0.6, 0],
    parts: [{ shape: { type: 'box', half: [0.52, 0.02, 0.55] } }],
  }
  const surface = 0.62 + algae.body[0].shape.radius
  const slide = {
    ...rail,
    axis: [0, 1, 0],
    mass: 1,
    min: -0.35,
    max: 0.35,
    stiffness: 400,
    damping: 45,
    rest: gravity / 400,
  } as const
  for (const rate of rates) {
    const drop = (joint?: FieldJointSpec) => {
      const fixtures = [joint ? { ...plate, joint } : { ...plate, moving: false }]
      const world = new RigidWorld({ rate, pieces: { algae }, fixtures })
      hosts.push(world)
      const id = world.add('algae', { position: [0, surface + 1, 0] })
      let before = 0
      while (!world.contacts(id).length && world.time < 0.65) {
        before = world.get(id)!.velocity[1]
        world.step()
      }
      const impulse = algae.mass * (world.get(id)!.velocity[1] - before + gravity / rate)
      return { world, id, impulse }
    }
    const fixed = drop()
    const { world, impulse } = drop(slide)
    expect(impulse).toBeCloseTo(fixed.impulse / (1 + algae.mass / slide.mass), 2)
    const part = world.joints.get('plate')!
    let peak = 0
    for (let i = 0; i < 0.4 * rate; i++) {
      world.step()
      const { position: q, velocity: v } = part.state
      const stored = (slide.mass * v ** 2 + slide.stiffness * q ** 2) / 2
      const piece = world.energy() - algae.mass * gravity * surface
      expect(stored + piece).toBeLessThanOrEqual(1.01 * algae.mass * gravity)
      peak = Math.max(peak, -q)
    }
    expect(peak).toBeWithin(0.05, 0.1)
  }
})

// Nothing on these wheels grips, so only the gate can change its momentum.
const cart = (grip: number): RobotSpec => ({
  id: 'cart' + grip,
  team: 0,
  name: 'Cart',
  credit: { url: '', terms: '' },
  half: 0.4,
  mass: 50,
  drivetrain: {
    hardware: { power: { grip, supplyLimit: 70, openVolts: 12.6, resistance: 0.015 } },
  },
  joints: [],
  colliders: [],
  pockets: [],
  rollers: [],
  handles: {},
  poses: { stow: [] },
})
const gate: Fixture = {
  id: 'gate',
  moving: true,
  at: [1.8, 0.15, 0],
  parts: [{ shape: { type: 'box', half: [0.025, 0.12, 0.65] } }],
}

test('a coasting robot and a free gate trade momentum, and resume from a save mid-contact', () => {
  for (const rate of rates) {
    const spec = {
      rate,
      walls,
      pieces: {},
      fixtures: [{ ...gate, joint: { ...rail, mass: 4 } }],
    }
    const seed = new Simulation(spec)
    hosts.push(seed)
    seed.addRobot(cart(0.0001), { x: 1.2, z: 0, yaw: 0 })
    for (let i = 0; i < rate; i++) seed.step([{ vx: 0, vz: 0, omega: 0 }])
    const saved = seed.save()
    saved.rigs[0].velocity = [2, 0, 0]
    const sim = new Simulation(spec, saved)
    hosts.push(sim)
    const robot = () => sim.rig(0).machine.measure(sim.rig(0).state, gravity)
    const plate = () => sim.world.joints.get('gate')!.state.velocity
    const total = () => robot().momentum[0] + 4 * plate()
    const energy = () => robot().energy + 2 * plate() ** 2
    const [started, stored] = [total(), energy()]
    let copy: Simulation | undefined
    const still = [{ vx: 0, vz: 0, omega: 0 }]
    for (let i = 0; i < 0.5 * rate; i++) {
      sim.step(still)
      copy?.step(still)
      if (!copy && sim.world.robots[0].clashes.some((c) => c.other.id === 'gate')) {
        copy = new Simulation(spec, structuredClone(sim.save()))
        hosts.push(copy)
      }
      // These tyres still drag with a ten-thousandth of the weight.
      expect(total()).toBeWithin(started - 0.06, started + 0.03)
      expect(energy()).toBeLessThan(stored + 0.1)
    }
    // Restitution lies between sticking together and a perfect bounce.
    expect(sim.world.joints.get('gate')!.state.velocity).toBeWithin(1.85, 3.71)
    expect(sim.bodies[0].vx).toBeWithin(1.69, 1.86)
    expect(copy!.save().rigs).toEqual(sim.save().rigs)
    expect(copy!.world.fixturePose('gate')).toEqual(sim.world.fixturePose('gate'))
  }
})

test('steady thrust of a pushing robot is balanced by the spring of the gate', () => {
  for (const rate of rates) {
    const stiffness = 4000
    const joint = { ...rail, mass: 4, min: 0, max: 0.4, stiffness, damping: 160 }
    const sim = new Simulation({ rate, walls, pieces: {}, fixtures: [{ ...gate, joint }] })
    hosts.push(sim)
    sim.addRobot(cart(1), { x: 1.3, z: 0, yaw: 0 })
    for (let i = 0; i < 4 * rate; i++) sim.step([{ vx: 1, vz: 0, omega: 0 }])
    const { position } = sim.world.joints.get('gate')!.state
    const thrust = sim.rig(0).drives.reduce((sum, d) => sum + d.force, 0)
    // The gate is as slippery as the bumper allows, so some of it goes into the floor.
    expect(position * stiffness).toBeWithin(0.9 * thrust, 1.1 * thrust)
    // One g is all that a tyre with a grip of one can push.
    expect(thrust).toBeLessThan(1.02 * 50 * gravity)
  }
})

test('a latch holds a loaded part still until it is released', () => {
  const { world, part } = open({ ...rail, axis: [0, 1, 0], latched: true })
  for (let i = 0; i < 60; i++) world.step()
  expect(part.state).toEqual({ position: 0, velocity: 0, latched: true })
  const copy = world.fork()
  hosts.push(copy)
  world.release('deck')
  for (let i = 0; i < 30; i++) world.step()
  expect(part.state.velocity).toBeCloseTo(-gravity / 4, 2)
  expect(copy.joints.get('deck')!.state.latched).toBeTrue()
  expect(() => world.move('deck', { position: [0, 0, 0], rotation: [0, 0, 0, 1] })).toThrow(/joint/)
  expect(() => world.release('door')).toThrow(/Unknown/)
})

test('the charge station stays level under a centred robot, tips off centre and snaps back', () => {
  const [{ x, z }] = stations
  const id = linkages[0].id
  const load = (offset: number) => {
    const sim = new Simulation({
      ...chargedUp,
      pieces: {},
      walls: { bounds: [-20, 20, -6, 6] },
    })
    hosts.push(sim)
    sim.addRobot(cart(1.1), { x: x + offset, z, yaw: 0 })
    const settle = (vx = 0, seconds = 2) => {
      for (let i = 0; i < seconds * 120; i++) sim.step([{ vx, vz: 0, omega: 0 }])
      return sim.world.joints.get(id)!.state.position
    }
    return { sim, settle }
  }
  expect(load(0).settle()).toBeCloseTo(0, 3)
  // Inside the hinge pins the deck's own weight keeps it level.
  expect(load(0.05).settle()).toBeCloseTo(0, 2)
  for (const side of [-1, 1]) {
    const { sim, settle } = load(side * 0.4)
    // Positive tilt lifts the +X side.
    expect(settle()).toBeCloseTo(-side * maxTilt, 2)
    const { pitch = 0 } = sim.world.robots[0].chassis
    expect(pitch).toBeCloseTo(-side * maxTilt, 1)
    // Drive back up to the middle.
    for (let i = 0; i < 6 * 120; i++) {
      const vx = Math.max(-0.4, Math.min(0.4, 2 * (x - sim.bodies[0].x)))
      sim.step([{ vx, vz: 0, omega: 0 }])
    }
    expect(settle()).toBeCloseTo(0, 2)
  }
})
