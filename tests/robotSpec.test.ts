import { expect, test } from 'bun:test'
import { checkRobot, mounted, solveLinks, type RobotSpec } from '../shared/robot'

// Two-stage elevator with a cascaded second stage, carrying a wrist.
const lift = {
  type: 'prismatic',
  axis: [0, 1, 0],
  min: 0,
  max: 0.6,
  rate: 2,
  acceleration: 8,
} as const
const robot: RobotSpec = {
  id: 'example',
  team: 0,
  name: 'Example',
  credit: { url: '', terms: '' },
  half: 0.45,
  mass: 52,
  joints: [
    { id: 'stage', origin: [-0.2, 0.1, 0], ...lift },
    {
      id: 'carriage',
      parent: 'stage',
      origin: [0, 0.05, 0],
      ...lift,
      follows: { joint: 'stage', ratio: 1 },
    },
    {
      id: 'wrist',
      parent: 'carriage',
      type: 'revolute',
      origin: [0.1, 0, 0],
      axis: [0, 0, 1],
      min: -2,
      max: 2,
      rate: 6,
      acceleration: 30,
    },
  ],
  colliders: [],
  rollers: [],
  pockets: [{ piece: 'ball', link: 'wrist', at: [0.3, 0, 0] }],
  poses: { stow: [0, 0], high: [0.5, Math.PI / 2] },
  handles: { ball: ['high'] },
}

test('a follower moves with its driver and the pocket follows the whole chain', () => {
  expect(checkRobot(robot)).toEqual([])
  const links = solveLinks(robot, robot.poses.high)
  expect(links.get('carriage')!.position.toArray()).toEqual([-0.2, expect.closeTo(1.15, 12), 0])
  const { position } = mounted(links, robot.pockets[0])
  expect(position.x).toBeCloseTo(-0.1, 12)
  expect(position.y).toBeCloseTo(1.45, 12)
})

test('a description that would detach or freeze a mechanism is reported', () => {
  const [stage, carriage, wrist] = robot.joints
  const issues = (change: Partial<RobotSpec>) => checkRobot({ ...robot, ...change }).join('\n')
  expect(issues({ joints: [carriage, stage, wrist] })).toContain('before its parent')
  expect(issues({ poses: { ...robot.poses, high: [0.9, 0] } })).toContain('outside its travel')
  expect(issues({ poses: { stow: [0, 0] } })).toContain('Missing pose high')
  // Pockets are tuning. A robot can hold a piece nobody described to it.
  expect(issues({ pockets: [] })).toBe('')
})
