// Arms are solid. They stop at a post, a rail or another robot, and hold the
// chassis back if that was what drove them in. A hand looks before it swings.
import { afterEach, expect, test } from 'bun:test'
import { RigidWorld, type RigidRobot, type Vec3, type WorldSpec } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { GRID } from '../../src/2023/fieldLayout'
import { carbon, chargedUp } from '../../src/2023/pieces'
import { rigged, technique } from '../../src/2023/pieces/technique'
import { names, TeamGame } from '../../src/2023/team/game'
import { clips } from './clips'
import './setup'

const worlds: { free(): void }[] = []
afterEach(() => worlds.splice(0).forEach((w) => w.free()))
const open = (spec: WorldSpec) => {
  const world = new RigidWorld(spec)
  worlds.push(world)
  return world
}
// A stick on a shoulder and a rail, in no game at all.
const stick: RobotSpec = {
  id: 'stick',
  team: 0,
  name: 'Stick',
  credit: { url: '', terms: '' },
  half: 0.4,
  mass: 50,
  joints: [
    {
      id: 'lift',
      type: 'prismatic',
      origin: [0, 0.3, 0],
      axis: [0, 1, 0],
      min: 0,
      max: 1,
      rate: 1,
      acceleration: 6,
    },
    {
      id: 'arm',
      parent: 'lift',
      type: 'revolute',
      origin: [0, 0, 0],
      axis: [0, 0, 1],
      min: -1.5,
      max: 3,
      rate: 3,
      acceleration: 20,
    },
  ],
  colliders: [
    { link: 'arm', at: [0.5, 0, 0], shape: { type: 'box', half: [0.5, 0.02, 0.02] } },
    { link: 'arm', at: [0.95, 0, 0], shape: { type: 'box', half: [0.02, 0.02, 0.25] } },
  ],
  rollers: [],
  pockets: [],
  poses: { up: [0, 1.5], out: [0, 0] },
  handles: {},
}
const post = (x: number, z = 0): WorldSpec => ({
  pieces: {},
  fixtures: [
    { id: 'carpet', parts: [{ shape: { type: 'box', half: [9, 0.5, 9] }, at: [0, -0.5, 0] }] },
    {
      id: 'post',
      parts: [{ shape: { type: 'cylinder', halfHeight: 1, radius: 0.02 }, at: [x, 1, z] }],
    },
  ],
})
const tip = (r: RigidRobot): Vec3 => {
  const { position: p, rotation: q } = r.link('arm')
  return [p[0] + 1 - 2 * q[2] * q[2], p[1] + 2 * q[2] * q[3], p[2]]
}

test('a chassis that drives its arm into a post stops there', () => {
  const world = open(post(2))
  const robot = world.addRobot(stick, { x: 0, z: 0, yaw: 0 }, 'out')
  let x = 0
  for (let i = 0; i < 240; i++) {
    robot.drive({ x: (x += 1.5 / 120), z: 0, yaw: 0 })
    world.step()
    if (robot.shove) x += robot.shove.x
    expect(tip(robot)[0]).toBeLessThan(1.982)
  }
  expect(x).toBeWithin(0.975, 0.985)
  // The joints were not what moved it, so they did not give.
  expect(robot.joints[1]).toBeCloseTo(0, 2)
  expect(robot.clashes[0]).toMatchObject({ link: 'arm', other: { type: 'fixture', id: 'post' } })
  expect(robot.clashes[0].normal[0]).toBeLessThan(-0.9)
})

test('an arm that swings onto something stops, and the chassis stays put', () => {
  const world = open({
    pieces: {},
    fixtures: [
      { id: 'bar', parts: [{ shape: { type: 'box', half: [0.05, 0.05, 1] }, at: [0.7, 0.6, 0] }] },
    ],
  })
  const robot = world.addRobot(stick, { x: 0, z: 0, yaw: 0 }, 'up')
  robot.aim('out')
  world.advance(1.5)
  // Resting on the top edge of the bar.
  expect(robot.joints[1]).toBeWithin(0.4, 0.55)
  expect(robot.arrived).toBeFalse()
  expect(Math.abs(robot.chassis.x)).toBeLessThan(0.01)
  // Nothing holds it when it goes back up.
  robot.aim('up')
  world.advance(1.2)
  expect(robot.joints[1]).toBeCloseTo(1.5, 5)
  expect(robot.clashes).toHaveLength(0)
})

test('a mounted piece stops a swing at its measured pose until released', () => {
  const world = open({
    pieces: {
      block: {
        body: [{ shape: { type: 'box', half: [0.05, 0.05, 0.1] } }],
        mass: 1,
        inertia: [0.01, 0.01, 0.01],
        material: { friction: 0.5, restitution: 0 },
        skin: { stiffness: 10000 },
      },
    },
    feeders: [{ id: 'shelf', piece: 'block', at: [9, 9, 9], gate: true, fixedMount: true }],
  })
  const robot = world.addRobot(stick, { x: 0, z: 0, yaw: 0 }, 'up')
  const id = world.feed('shelf', { position: [0.7, 0.6, 0] })!
  // The physics sees the block even when the planner has no observation of it.
  expect(robot.canSwing('out')).toBeTrue()
  expect(robot.canSwing('out', { avoid: [id] })).toBeFalse()
  const copy = world.fork()
  worlds.push(copy)
  for (const w of [world, copy]) {
    const arm = w.robots[0]
    arm.aim('out')
    w.advance(1.5)
    expect(arm.joints[1]).toBeWithin(0.4, 0.55)
    expect(arm.clashes[0]).toMatchObject({ link: 'arm', other: { type: 'piece', id } })
    expect(() => w.present('shelf', arm.link('arm'))).toThrow('fixed mount')
    expect(w.open('shelf')).toBe(id)
    w.advance(1)
    expect(arm.arrived).toBeTrue()
    expect(arm.clashes).toHaveLength(0)
  }
  expect(copy.hash()).toBe(world.hash())
})

test('an arm glances off at an angle instead of sticking', () => {
  const world = open(post(1.5, 0.24))
  const robot = world.addRobot(stick, { x: 0, z: 0, yaw: 0 }, 'out')
  let [x, z] = [0, 0]
  for (let i = 0; i < 240; i++) {
    robot.drive({ x: (x += 1 / 120), z: (z -= 0.5 / 120), yaw: 0 })
    world.step()
    x += robot.shove?.x ?? 0
    z += robot.shove?.z ?? 0
  }
  expect(z).toBeLessThan(-0.9)
  expect(x).toBeGreaterThan(1)
})

test('two arms do not pass through each other', () => {
  const world = open(post(9))
  const a = world.addRobot(stick, { x: 0, z: 0, yaw: 0 }, 'out')
  const b = world.addRobot(stick, { x: 2.6, z: 0, yaw: Math.PI }, 'out')
  let x = 0
  for (let i = 0; i < 240; i++) {
    a.drive({ x: (x += 1.5 / 120), z: 0, yaw: 0 })
    world.step()
    x += a.shove?.x ?? 0
  }
  // Tip to tip, give or take what the second robot was pushed back.
  const gap = b.link('arm').position[0] - 1 - tip(a)[0]
  expect(gap).toBeGreaterThan(-0.003)
  expect(b.clashes[0].other).toMatchObject({ type: 'robot', id: 0, link: 'arm' })
})

test('it can tell whether a swing is clear, from here or from further back', () => {
  const world = open(post(0.9))
  const robot = world.addRobot(stick, { x: 0, z: 0, yaw: 0 }, 'up')
  expect(robot.canSwing('out')).toBeFalse()
  expect(robot.canSwing('out', { chassis: { x: -0.5, z: 0, yaw: 0 } })).toBeTrue()
  expect(robot.canSwing([0, 2.9])).toBeTrue()
  // Asking moves nothing.
  expect(robot.joints).toEqual([0, 1.5])
})

test('Carbon cannot drive a raised hand through the grid', () => {
  const world = open(chargedUp)
  const spec = rigged(carbon)
  const { pose } = technique(spec, 'mid', 'cube')!
  // Between two lanes and lower than the posts, flat out.
  const robot = world.addRobot(spec, { x: GRID - 1.6, z: 0.5588, yaw: 0 }, pose)
  let x = GRID - 1.6
  let deepest = 0
  for (let i = 0; i < 90; i++) {
    robot.drive({ x: (x += 3 / 60), z: 0.5588, yaw: 0 })
    world.advance(1 / 60)
    x += robot.shove?.x ?? 0
    deepest = Math.max(deepest, ...clips(world, 0).map((c) => c.depth))
  }
  expect(deepest).toBeLessThan(0.006)
  expect(x).toBeLessThan(GRID - 0.3)
})

test('nobody sinks an arm into the field during a match', () => {
  for (const design of [carbon, undefined]) {
    const game = new TeamGame(design && names.map(() => design))
    worlds.push({ free: () => game.dispose() })
    const deep: string[] = []
    for (let k = 0; k < 45 * 60; k++) {
      game.step(
        1 / 60,
        names.map(() => ({})),
      )
      if (k % 6) continue
      for (const c of clips(game.world)) {
        // A hand driven into steel squeezes its rubber treads by a centimetre.
        if (c.depth > 0.016 && !['cone', 'cone cavity', 'cube'].includes(c.part))
          deep.push(`${game.robots[c.robot].design} ${c.part} ${c.field} ${c.depth.toFixed(3)}`)
      }
    }
    expect(game.plays.length).toBeGreaterThan(5)
    expect(deep.slice(0, 5)).toEqual([])
  }
})

test('a lowered jack can rest on the floor but cannot pass through a riser under the bumpers', () => {
  const world = open({
    pieces: {},
    fixtures: [
      { id: 'floor', parts: [{ at: [0, -0.05, 0], shape: { type: 'box', half: [2, 0.05, 2] } }] },
      { id: 'step', parts: [{ at: [1, 0.12, 0], shape: { type: 'box', half: [0.5, 0.12, 1] } }] },
    ],
  })
  const jack: RobotSpec = {
    ...stick,
    id: 'jack',
    name: 'Jack',
    joints: [stick.joints[0]],
    colliders: [{ link: 'lift', at: [0.14, -0.66, 0], shape: { type: 'ball', radius: 0.04 } }],
    poses: { down: [0] },
  }
  const robot = world.addRobot(jack, { x: 0, y: 0.4, z: 0, yaw: 0 }, 'down')
  for (let i = 0; i < 100; i++) {
    robot.drive({ ...robot.chassis, x: robot.chassis.x + 0.01, y: 0.4 })
    world.step()
  }
  expect(robot.chassis.x).toBeCloseTo(0.5 - 0.14 - 0.04, 2)
  expect(robot.clashes.some((c) => c.other.type === 'fixture' && c.other.id === 'step')).toBe(true)
  expect(robot.clashes.some((c) => c.other.type === 'fixture' && c.other.id === 'floor')).toBe(
    false,
  )
})
