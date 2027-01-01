import { expect } from 'bun:test'
import type { RigidRobot } from '../shared/physics/rigid'

/** Motors hold a joint to a fraction of a millimetre, never to the last bit. */
export function expectPose(
  robot: Pick<RigidRobot, 'joints'>,
  pose: readonly number[],
  tolerance = 0.006,
) {
  expect(robot.joints).toHaveLength(pose.length)
  for (const [i, q] of robot.joints.entries())
    expect(Math.abs(q - pose[i]), `joint ${i} at ${q}, asked for ${pose[i]}`).toBeLessThan(
      tolerance,
    )
}
