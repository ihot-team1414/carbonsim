import { expect, test } from 'bun:test'
import { checkRobot, readRobotSpec, type RobotSpec, type Vec3 } from '../../shared/robot'
import { mechanismOf, varyRobot } from '../../shared/physics/rigid'
import { press, treadMass, type Pressed, type Shaft } from '../../shared/physics/rigid/wheels'

const zero: Vec3 = [0, 0, 0]
const step = 1 / 480
// The patch is on the +X side of a shaft pointing along +Z. Its tread
// travels in +Y. No rotation of the unit-mass test block.
function block(gap = 0.018, velocity: Vec3 = zero, joined = false): Pressed {
  return {
    center: [gap, 0, 0],
    velocity,
    spin: zero,
    inverseMass: 1,
    inverseInertia: [0, 0, 0, 0, 0, 0],
    parts: [
      {
        surface: (x, y, z, out) => {
          out.x = -1
          out.y = 0
          out.z = 0
          out.d = Math.abs(z) < 0.01 ? gap - x : 1
        },
        skin: { stiffness: 40000, firm: 0.05, relaxation: 0.003 },
      },
    ],
    ...(joined && { joined: [{ at: [gap, 0, 0] as Vec3, reach: 0.02 }] }),
  }
}
function rig(angle?: number): Shaft {
  return {
    center: zero,
    velocity: zero,
    axisVelocity: zero,
    axis: [0, 0, 1],
    radius: 0.04,
    width: 0.03,
    wheels: [0, 0.1],
    treads: [
      { radius: 0.02, width: 0.005, ...(angle !== undefined && { tractionAngle: angle }) },
      { radius: 0.04, width: 0.03 },
    ],
    stiffness: 18000,
    friction: 1,
    speed: 2,
    target: 2,
    pull: 0,
  }
}
for (const joined of [false, true]) {
  test('one wheel can be softer and less grippy than its neighbour, joined ' + joined, () => {
    const shaft = rig()
    const hard = press([shaft], [], [], block(0.018, zero, joined), step, 0)!
    const treads = [{ ...shaft.treads![0], stiffness: 1800, friction: 0 }, shaft.treads![1]]
    const soft = press([{ ...shaft, treads }], [], [], block(0.018, zero, joined), step, 0)!
    const equivalent = press(
      [{ ...shaft, stiffness: 1800, friction: 0 }],
      [],
      [],
      block(0.018, zero, joined),
      step,
      0,
    )!
    expect(soft.force).toBeGreaterThan(0)
    expect(soft.force).toBeLessThan(hard.force / 4)
    expect(soft.impulse[1]).toBe(0)
    expect(soft).toEqual(equivalent)
  })
  test('one shaft has different wheel radii and mirrored passive rollers, joined ' + joined, () => {
    const solve = (angle?: number, gap = 0.018, v: Vec3 = zero) =>
      press([rig(angle)], [], [], block(gap, v, joined), step, 0)
    expect(solve(Math.PI / 4, 0.021)).toBeUndefined()
    const left = solve(Math.PI / 4)!,
      right = solve(-Math.PI / 4)!
    expect(left.impulse[1]).toBeGreaterThan(0.001)
    expect(left.impulse[2]).toBeCloseTo(left.impulse[1], 10)
    expect(right.impulse[1]).toBeCloseTo(left.impulse[1], 10)
    expect(right.impulse[2]).toBeCloseTo(-left.impulse[2], 10)
    // The smaller wheel moves at 1 m/s. Pure rolling in the free
    // direction and exact rolling at the tread each apply no drag.
    for (const v of [
      [0, 1, 0],
      [0, 0, 1],
      [0, 0.3, 0.7],
    ] as const) {
      const match = solve(Math.PI / 4, 0.018, v)!
      expect(match.impulse[1]).toBeCloseTo(0, 10)
      expect(match.impulse[2]).toBeCloseTo(0, 10)
      expect(match.speeds[0]).toBeCloseTo(2, 10)
    }
    expect(solve(0)!.impulse[1]).toBeCloseTo(0, 10)
    expect(solve()!.impulse[1]).toBeGreaterThan(0.001)
    expect(solve()!.impulse[2]).toBeCloseTo(0, 10)
    expect((2 - left.speeds[0]) * treadMass).toBeCloseTo(0.5 * left.impulse[1], 10)
    const before = treadMass * 2 ** 2
    const after = treadMass * left.speeds[0] ** 2 + left.impulse[1] ** 2 + left.impulse[2] ** 2
    expect(after).toBeLessThan(before)
  })
}

const roller = rig(Math.PI / 4)
roller.treads = [{ ...roller.treads![0], stiffness: 2500, friction: 0.75 }, roller.treads![1]]
const unit: RobotSpec = {
  id: 'mixed',
  name: 'Mixture',
  half: 0.25,
  mass: 48,
  poses: { stow: [] },
  joints: [],
  colliders: [],
  handles: {},
  rollers: [
    {
      id: 'one',
      link: 'base',
      at: zero,
      axis: roller.axis,
      inward: 1,
      speed: 2,
      radius: 0.04,
      width: 0.03,
      wheels: roller.wheels,
      treads: roller.treads,
      stiffness: 18000,
      friction: 1.2,
    },
  ],
  pockets: [],
  credit: { url: '', terms: '' },
  team: 0,
}
test('a mixed roller survives import, sampling and both static and moving contact geometry', () => {
  expect(checkRobot(unit)).toEqual([])
  const read = readRobotSpec(JSON.parse(JSON.stringify(unit)))
  expect(read.problems).toEqual([])
  expect(read.spec!.rollers[0].treads).toEqual(roller.treads)
  const sampled = varyRobot(unit, 0, {
    seed: 10,
    rollerRadius: [0.95, 0.95],
    rollerGrip: [0.9, 0.9],
    rollerStiffness: [0.8, 0.8],
  })
  expect(sampled.rollers[0].treads![0].stiffness).toBeCloseTo(2000, 10)
  expect(sampled.rollers[0].treads![0].friction).toBeCloseTo(0.675, 10)
  expect(sampled.rollers[0].stiffness).toBeCloseTo(14400, 10)
  expect(sampled.rollers[0].treads![1].stiffness).toBeUndefined()
  expect(sampled.rollers[0].treads![0].radius).toBeCloseTo(0.019, 10)
  expect(sampled.rollers[0].treads![1].radius).toBeCloseTo(0.038, 10)
  const m = mechanismOf(sampled)
  expect(m.shafts([{ position: zero, rotation: [0, 0, 0, 1] }])[0].treads).toEqual(
    sampled.rollers[0].treads,
  )
  const bad = [
    [],
    [{}],
    [
      { width: 0.001, radius: 0.041 },
      { width: 0.01, radius: 0.01 },
    ],
    [
      { width: 0.031, radius: 0.01 },
      { width: 0.01, radius: 0.01 },
    ],
    [
      { width: 0.01, radius: 0.01, stiffness: 0 },
      { width: 0.01, radius: 0.01 },
    ],
    [
      { width: 0.01, radius: 0.01, tractionAngle: Math.PI },
      { width: 0.01, radius: 0.01 },
    ],
  ]
  for (const treads of bad)
    expect(
      readRobotSpec({ ...unit, rollers: [{ ...unit.rollers[0], treads }] }).problems.length,
    ).toBeGreaterThan(0)
})
