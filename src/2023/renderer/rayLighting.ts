import { bindLocalLighting } from '../../../shared/view/rayLighting'
import * as T from 'three'
import {
  BUMPER,
  HAND,
  REAR_RADIUS,
  REAR_ROLLER,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
} from '../kinematics'
import { REAR_HALF_SPACING } from '../intake'

export type RobotLights = {
  base: T.Group
  upper: T.Group
  lower: T.Group
  hand: T.Group
  cargo: { cone: T.Group; cube: T.Group }
}

// Cast in metres, using the same rigid transforms as the visible STEP parts.
// Each pair is (centre, radius) and (unit axis, half-length between caps).
function capsules({ upper, lower, hand }: RobotLights) {
  const parts = [
    { body: upper, x: 0.6, y: 0, z: 0.09015, radius: 0.0285, half: 0.44 },
    { body: lower, x: 0.4, y: 0, z: 0.0012, radius: 0.027, half: 0.35 },
    { body: hand, x: 0, y: 0, z: 0.001, radius: 0.047, half: 0.025 },
  ]
  for (const side of [-1, 1]) {
    parts.push(
      {
        body: hand,
        x: HAND,
        y: side * ROLLER_HALF_SPACING,
        z: 0.001,
        radius: ROLLER_RADIUS,
        half: 0.23,
      },
      {
        body: hand,
        x: REAR_ROLLER,
        y: side * REAR_HALF_SPACING,
        z: 0.001,
        radius: REAR_RADIUS,
        half: 0.23,
      },
    )
  }
  return parts
}

export function bindRayLighting(
  robot: RobotLights,
  carpet: T.MeshStandardMaterial,
  stableShadows: string,
) {
  const { cube, cone } = robot.cargo
  const parts = capsules(robot).map((p) => ({ ...p, axis: p.body === robot.hand ? 2 : 0 }))
  return bindLocalLighting(robot.base, [cone, cube], parts, BUMPER, carpet, stableShadows, () => {
    if (cube.visible) return { kind: 1, object: cube.children[0] ?? cube }
    if (cone.visible) return { kind: 2, object: cone }
  })
}
