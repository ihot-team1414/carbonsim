import { afterEach, expect, test } from 'bun:test'
import { emptyField, gravity, loadPhysics, RigidWorld } from '../../shared/physics/rigid'
import type { Joint, RobotSpec } from '../../shared/robot'

await loadPhysics()

// Two unpowered rollers press a ball into a vertical plate. Nothing below
// the ball can hold it up. Move the plate and jaws independently.
const y = 0.65
const ball = {
  body: [{ shape: { type: 'ball', radius: 0.1 } }],
  mass: 0.8,
  inertia: [0.0032, 0.0032, 0.0032],
  material: { friction: 0.8, restitution: 0.1 },
  skin: { stiffness: 3000 },
} as const
const slide: Joint = {
  id: 'right',
  type: 'prismatic',
  origin: [0, 0, 0],
  axis: [1, 0, 0],
  min: 0,
  max: 0.2,
  rate: 0.3,
  acceleration: 4,
}
const rig: RobotSpec = {
  id: 'clamp',
  name: 'Clamp',
  team: 0,
  mass: 50,
  half: 0.3,
  credit: { url: '', terms: '' },
  joints: [
    slide,
    { ...slide, id: 'left', axis: [-1, 0, 0], follows: { joint: 'right', ratio: 1 } },
    { ...slide, id: 'back', axis: [0, 0, -1] },
  ],
  colliders: [{ link: 'back', at: [0, y, -0.11], shape: { type: 'box', half: [0.2, 0.3, 0.01] } }],
  rollers: ([-1, 1] as const).map((side) => ({
    id: side < 0 ? 'a' : 'b',
    link: side < 0 ? 'left' : 'right',
    axis: [0, 1, 0],
    at: [side * 0.105, y, 0.043],
    radius: 0.03,
    width: 0.02,
    friction: 1,
    wheels: [0],
    inward: side,
    speed: 3,
    stiffness: 3000,
  })),
  poses: { stow: [0, 0], open: [0.12, 0], retreat: [0, 0.15] },
  pockets: [],
  handles: { ball: ['stow'] },
}

const worlds: RigidWorld[] = []
afterEach(() => {
  for (const world of worlds.splice(0)) world.free()
})

function loaded(rate: number, spec = rig, reactions = true) {
  const world = new RigidWorld({
    ...emptyField,
    reactions,
    pieces: { ball },
    robot: { friction: 0.8, restitution: 0.3 },
    rate,
  })
  worlds.push(world)
  const robot = world.addRobot(spec, { x: 0, z: 0, yaw: 0 }, 'stow')
  const piece = world.add('ball', { position: [0, y, 0] })
  return { world, robot, piece }
}

for (const rate of [60, 120, 240, 480, 1920]) {
  test(`a plate backs a held ball only while it is in reach at ${rate} Hz`, () => {
    const { world, robot, piece } = loaded(rate)
    let grips = 0
    for (let i = 0; i < 1.2 * rate; i++) {
      const held = robot.held.length
      world.step()
      if (!held && robot.held.length) grips++
    }
    expect(grips).toBe(1)
    expect(robot.held[0]?.id).toBe(piece)
    const weight = ball.mass * gravity
    expect(robot.grasp(piece)!.limit).toBeGreaterThan(weight)
    expect(-robot.gripLoads[0].impulse[1] * rate).toBeCloseTo(weight, 3)
    const saved = world.fork()
    worlds.push(saved)
    for (const run of [world, saved]) {
      run.robots[0].aim('retreat')
      run.advance(0.1)
      expect(run.robots[0].held).toHaveLength(0)
    }
    expect(saved.hash()).toBe(world.hash())
  })

  test(`split rollers keep a braced grip without chassis reactions at ${rate} Hz`, () => {
    const { world, robot, piece } = loaded(rate, rig, false)
    let slips = 0
    for (let i = 0; i < rate; i++) {
      const held = robot.held.length
      world.step()
      if (held && !robot.held.length) slips++
    }
    expect(slips).toBe(0)
    expect(robot.held[0]?.id).toBe(piece)
    expect(robot.grasp(piece)!.limit).toBeGreaterThan(ball.mass * gravity)
    robot.aim('retreat')
    world.advance(0.2)
    expect(robot.held).toHaveLength(0)
  })
}

for (const reactions of [true, false]) {
  const mode = reactions ? 'with' : 'without'
  test(`a backing plate can withdraw from rollers on one link ${mode} chassis reactions`, () => {
    const rollers = rig.rollers.map((r) => ({ ...r, link: 'right' }))
    const { world, robot } = loaded(120, { ...rig, rollers }, reactions)
    world.advance(0.5)
    expect(robot.held).toHaveLength(1)
    robot.aim('retreat')
    world.advance(0.1)
    expect(robot.held).toHaveLength(0)
  })
}

test('the plate alone cannot hold a ball with open jaws or slippery treads', () => {
  const { world, robot } = loaded(120)
  world.advance(0.5)
  expect(robot.held).toHaveLength(1)
  robot.aim('open')
  world.advance(0.5)
  expect(robot.held).toHaveLength(0)
  const rollers = rig.rollers.map((r) => ({ ...r, friction: 0.08 }))
  const slick = loaded(120, { ...rig, rollers })
  for (let i = 0; i < 120; i++) {
    slick.world.step()
    expect(slick.robot.held).toHaveLength(0)
  }
})

test('a partly open jaw carries weight but sheds a load beyond its remaining friction', () => {
  const rate = 120
  const { world, robot, piece } = loaded(rate)
  world.advance(1.2)
  const initial = robot.grips[0].limit
  robot.aim([0.007, 0])
  world.advance(0.25)
  expect(robot.grips[0].limit).toBeGreaterThan(ball.mass * gravity)
  expect(robot.grips[0].limit).toBeLessThan(initial)
  expect(robot.grips[0].limit).toBeCloseTo(robot.grasp(piece)!.limit, 3)
  const saved = world.fork()
  worlds.push(saved)
  for (const run of [world, saved]) {
    const arm = run.robots[0]
    for (let i = 1; i <= 0.15 * rate && arm.held.length; i++) {
      const available = arm.grips[0]
      arm.drive({ x: 0.5 * 50 * (i / rate) ** 2, z: 0, yaw: 0 })
      run.step()
      const load = arm.gripLoads[0]
      expect(Math.hypot(...load.impulse) * rate).toBeLessThanOrEqual(available.limit + 1e-8)
      expect(Math.hypot(...load.angularImpulse) * rate).toBeLessThanOrEqual(
        available.torsion + 1e-8,
      )
    }
    expect(arm.held).toHaveLength(0)
  }
  expect(saved.hash()).toBe(world.hash())
})
