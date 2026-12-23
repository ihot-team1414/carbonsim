import { expect, test } from 'bun:test'
import { RigidWorld } from '../../shared/physics/rigid'
import { checkRobot } from '../../shared/robot'
import { encoreFloor, forklift, spool, underBumper, yard } from './otherGames'
import { play, speed } from './setup'

test('a 2024 Note goes under the bumper, up the ramp and back out', () => {
  expect(checkRobot(underBumper)).toEqual([])
  for (const side of [0, 0.06, -0.09]) {
    const world = new RigidWorld(encoreFloor)
    const id = world.add('note', { position: [1, 0.0254, side] })
    const robot = world.addRobot(underBumper, { x: 0, z: 0, yaw: 0 }, 'stow')
    robot.intake('note')
    let x = 0
    play(world, 1.6, (i) => {
      if (i < 70) x += 2 / 120
      robot.drive({ x, z: 0, yaw: 0 })
    })
    expect(robot.held[0]?.id, `${side} m off centre`).toBe(id)
    // It rode in over the pan, inside the bumpers.
    const [px, py, pz] = world.get(id)!.position
    expect(Math.abs(px - x)).toBeLessThan(0.1)
    expect(py).toBeGreaterThan(0.09)
    expect(Math.abs(pz)).toBeLessThan(0.14)
    robot.eject()
    play(world, 1)
    expect(robot.held).toEqual([])
    expect(world.get(id)!.position[0] - x).toBeGreaterThan(0.6)
    world.free()
  }
})

test('without its wheels the same robot only pushes the Note away', () => {
  const world = new RigidWorld(encoreFloor)
  const id = world.add('note', { position: [1, 0.0254, 0] })
  const robot = world.addRobot(underBumper, { x: 0, z: 0, yaw: 0 }, 'stow')
  robot.eject()
  let x = 0
  play(world, 1.6, (i) => {
    if (i < 120) x += 1 / 120
    robot.drive({ x, z: 0, yaw: 0 })
  })
  expect(robot.held).toEqual([])
  expect(world.get(id)!.position[0] - x).toBeGreaterThan(0.4)
  world.free()
})

test('a Note lands flat, slides, and comes to rest', () => {
  const world = new RigidWorld(encoreFloor)
  const id = world.add('note', {
    position: [-2, 0.6, 0],
    velocity: [5, 1, 0],
    spin: [2, 8, 1],
  })
  play(world, 6)
  const note = world.get(id)!
  expect(note.asleep).toBeTrue()
  expect(note.position[1]).toBeCloseTo(0.0254, 2)
  expect(note.position[0]).toBeLessThan(4)
  world.free()
})

test('an invented piece is lifted by upright wheels and dropped in a bucket', () => {
  expect(checkRobot(forklift)).toEqual([])
  const world = new RigidWorld(yard)
  const id = world.add('spool', { position: [1, 0, 0.02] })
  const robot = world.addRobot(forklift, { x: 0, z: 0, yaw: 0 }, 'low')
  robot.intake('spool')
  let x = 0
  const go = (seconds: number, to: number) =>
    play(world, seconds, () => {
      x = Math.min(to, x + 0.8 / 120)
      robot.drive({ x, z: 0, yaw: 0 })
    })
  go(1.2, 0.4)
  expect(robot.held[0]?.id).toBe(id)
  robot.aim('high')
  go(1.2, 0.4)
  expect(world.get(id)!.position[1]).toBeGreaterThan(0.7)
  go(1.5, 1.22)
  robot.eject(0.3)
  go(2, 1.22)
  expect(robot.held).toEqual([])
  expect(world.settled('bucket')).toEqual([id])
  expect(speed(world.get(id)!.velocity)).toBeLessThan(0.02)
  world.free()
})

test('a hollow piece threads a pin and a solid one of the same size sits on it', () => {
  // A sleeve, open at both ends, over a horizontal pipe.
  const wall = 0.01,
    bore = 0.05
  const sides = [0, 1, 2, 3].map((i) => {
    const flat = i % 2 === 0,
      out = (i < 2 ? 1 : -1) * (bore + wall / 2)
    return {
      shape: {
        type: 'box',
        half: flat ? [bore + wall, 0.1, wall / 2] : [wall / 2, 0.1, bore + wall],
      },
      at: flat ? [0, 0, out] : [out, 0, 0],
    } as const
  })
  const solid = { shape: { type: 'box', half: [bore + wall, 0.1, bore + wall] } } as const
  const shared = {
    body: [solid],
    mass: 0.3,
    inertia: [0.0014, 0.0008, 0.0014],
    material: { friction: 0.3, restitution: 0.1 },
    skin: { stiffness: 5000 },
  } as const
  const world = new RigidWorld({
    pieces: { sleeve: { ...shared, cavity: sides }, block: shared },
    fixtures: [
      {
        id: 'ground',
        parts: [{ shape: { type: 'box', half: [3, 0.5, 3] }, at: [0, -0.5, 0] }],
      },
      {
        id: 'pins',
        parts: [-1, 1].map((x) => ({
          shape: { type: 'cylinder', halfHeight: 0.15, radius: 0.03 },
          at: [x, 0.15, 0] as const,
          pin: true,
        })),
      },
    ],
  })
  const sleeve = world.add('sleeve', { position: [-1, 0.45, 0.005] }),
    block = world.add('block', { position: [1, 0.45, 0] })
  play(world, 2)
  expect(world.get(sleeve)!.position[1]).toBeCloseTo(0.1, 2)
  expect(world.get(block)!.position[1]).toBeCloseTo(0.4, 2)
  expect(spool.cavity).toBeUndefined()
  world.free()
})
