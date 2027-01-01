import { expect, test } from 'bun:test'
import { makeSimulation } from '../../shared/game'
import { emptyField, loadPhysics, RigidWorld } from '../../shared/physics/rigid'
import type { RobotSpec, Roller } from '../../shared/robot'
import { field } from '../../src/2026/field'
import { pieces, radius } from '../../src/2026/fuel'
import { center, length } from '../../src/2026/measurements'
import { robot } from '../../src/2026/robot'

await loadPhysics()

test('a rebounding ball has lost its floor support when a stationary roller meets it', () => {
  const ball = pieces.fuel.spec
  const world = new RigidWorld({ ...emptyField, pieces: { ball }, rate: 60 })
  try {
    const id = world.add('ball', { position: [0, radius + 0.005, 0], velocity: [0, -3, 0] })
    world.step()
    world.step()
    const state = world.get(id)!
    expect(state.position[1] - radius).toBeGreaterThan(0.02)
    expect(state.velocity[1]).toBeGreaterThan(1)
    const d = 0.035,
      k = 5500
    // Sample the squeeze at maximum compression. The three undriven wheels
    // cannot return more than their stored energy, even if all were dented
    // as much as the centre wheel.
    const press: RobotSpec = {
      id: 'stop',
      name: 'Stop',
      team: 0,
      mass: 60,
      half: 0.25,
      credit: { url: '', terms: '' },
      colliders: [],
      joints: [],
      poses: { stow: [] },
      pockets: [],
      handles: {},
      rollers: [
        {
          link: 'base',
          id: 'idler',
          at: [0.5, state.position[1] + radius + 0.05 - d, 0],
          radius: 0.05,
          width: 0.04,
          axis: [0, 0, 1],
          wheels: [-0.04, 0, 0.04],
          inward: 1,
          friction: 1.2,
          speed: 1,
          stiffness: k,
        },
      ],
    }
    const r = world.addRobot(press, { x: -0.5, z: 0, yaw: 0 }, 'stow')
    const stored = 3 * (k / 2) * d ** 2 * (0.5 + 0.25 * (d / 0.029) ** 2)
    const before = world.energy()
    world.step()
    expect(r.gripping[0]?.force).toBeGreaterThan(0)
    expect(world.energy() - before).toBeLessThanOrEqual(stored)
  } finally {
    world.free()
  }
})

test('a loose neighbour cannot brace a stopped wheel like a wall', () => {
  const stiffness = 5500,
    firm = 0.029
  const ball = {
    ...pieces.fuel.spec,
    material: { friction: 0, restitution: 0 },
    skin: { stiffness, firm },
  }
  const wheel: Roller = {
    id: 'idler',
    link: 'base',
    at: [0.45, 1, 0],
    axis: [0, 0, 1],
    wheels: [0],
    radius: 0.05,
    width: 0.02,
    stiffness,
    friction: 0,
    inward: 1,
    speed: 3,
  }
  const hand: RobotSpec = {
    id: 'press',
    name: 'Press',
    team: 0,
    half: 0.3,
    mass: 50,
    credit: { url: '', terms: '' },
    joints: [],
    colliders: [],
    rollers: [wheel],
    poses: { stow: [] },
    pockets: [],
    handles: {},
  }
  const world = new RigidWorld({ pieces: { ball }, rate: 60 })
  try {
    const a = world.add('ball', { position: [0, 1, 0] })
    const b = world.add('ball', { position: [2 * radius, 1, 0] })
    const at = (dent: number) => ({ x: dent - wheel.at[0] - wheel.radius - radius, z: 0, yaw: 0 })
    const press = world.addRobot(hand, at(-0.001), 'stow')
    const d = 0.02
    press.drive(at(d))
    world.step()
    // The axle is stationary for the release. The centre sample has the
    // deepest dent, so integrating its spring law bounds the available work.
    const stored = (stiffness / 2) * d ** 2 * (0.5 + 0.25 * (d / firm) ** 2)
    const before = world.energy()
    world.step()
    expect(world.get(b)!.velocity[0]).toBeGreaterThan(0)
    expect(world.get(a)!.velocity[0]).toBeCloseTo(world.get(b)!.velocity[0], 4)
    expect(world.energy() - before).toBeLessThanOrEqual(stored)
  } finally {
    world.free()
  }
})

test('two idle intakes closing on 42 loose balls do not launch them at shooter speed', () => {
  const simulation = makeSimulation(field, pieces)
  try {
    const { world } = simulation
    const x = length / 2
    for (const side of [-1, 1])
      simulation.addRobot(
        robot,
        { x: x + side * 1.36, z: center, yaw: side < 0 ? 0 : Math.PI },
        'pickup',
      )
    expect(simulation.bodies.map((b) => b.mass)).toEqual([57, 57])
    for (let i = -3; i <= 3; i++)
      for (let j = -2.5; j <= 2.5; j++)
        world.add('fuel', { position: [x + i * 0.155, radius, center + j * 0.155] })
    const drive = [1.2, -1.2].map((vx) => ({ vx, vz: 0, omega: 0 }))
    const balls = world.pieces
    let peak = 0,
      pressed = false
    for (let tick = 0; tick < world.rate; tick++) {
      simulation.step(drive)
      pressed ||= world.robots.every((r) => r.gripping.length > 0)
      for (const ball of balls) peak = Math.max(peak, Math.hypot(...ball.velocity))
    }
    expect(pressed).toBeTrue()
    // The pickup bars meet too, and one can be knocked back onto a ball.
    expect(peak).toBeLessThan(10)
  } finally {
    simulation.free()
  }
})

test('an idle tread under two falling balls cannot draw energy from their contact', () => {
  const stand: RobotSpec = {
    id: 'stand',
    name: 'Stand',
    team: 0,
    credit: { url: '', terms: '' },
    mass: 50,
    half: 0.3,
    joints: [],
    pockets: [],
    poses: { stow: [] },
    handles: {},
    colliders: [],
    rollers: [
      {
        id: 'idler',
        link: 'base',
        at: [0.5, 1, 0],
        axis: [0, 0, 1],
        radius: 0.023,
        width: 0.05,
        wheels: [0],
        stiffness: 1800,
        friction: 1.2,
        speed: 3,
        inward: 1,
      },
    ],
  }
  // Both start clear. The vertical pair tests recoil alone, the oblique
  // pair also rolls as the lower sphere compresses the stationary wheel.
  for (const [gap, separation, angle] of [
    [0.002, 0.005, 0],
    [0.015, 0.001, 1],
  ]) {
    for (const rate of [60, 120, 240]) {
      const world = new RigidWorld({ rate, pieces: { ball: pieces.fuel.spec } })
      try {
        const bot = world.addRobot(stand, { x: -0.5, z: 0, yaw: 0 }, 'stow')
        bot.spin({})
        const y = 1 + radius + stand.rollers[0].radius + gap
        const d = 2 * radius + separation
        const a = world.add('ball', { position: [0, y, 0] })
        const b = world.add('ball', { position: [d * Math.sin(angle), y + d * Math.cos(angle), 0] })
        const initial = world.energy()
        let pressed = false
        for (let i = 0; i < rate / 4; i++) {
          world.step()
          pressed ||=
            bot.gripping.some((g) => g.piece === a && g.force > 0) &&
            world.contacts(a).some((c) => c.other.type === 'piece' && c.other.id === b)
          expect(world.energy()).toBeLessThanOrEqual(initial + 0.001)
        }
        expect(pressed).toBeTrue()
      } finally {
        world.free()
      }
    }
  }
})
