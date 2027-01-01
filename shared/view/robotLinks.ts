import * as T from 'three'
import type { Pose } from '../physics/rigid'
import { drivenJoints, type RobotSpec } from '../robot'

export type WorldLinks = Readonly<Record<string, Pose>>

/** A season can call its starting pose anything, or have no presets at all. */
export const initialJoints = (spec: RobotSpec) =>
  spec.poses.stow ??
  Object.values(spec.poses)[0] ??
  drivenJoints(spec).map(({ min, max }) => Math.min(max, Math.max(min, 0)))

const inverse = new T.Quaternion()

/** All links are direct children of the robot. The solver has already applied
 * parents and followers. Remove only the chassis transform, which lives on root. */
export function placeLinks(root: T.Object3D, links: readonly T.Object3D[], world: WorldLinks) {
  root.position.set(...world.base.position)
  root.quaternion.set(...world.base.rotation)
  inverse.copy(root.quaternion).invert()
  for (const link of links) {
    const { position, rotation } = world[link.name]
    link.position
      .set(...position)
      .sub(root.position)
      .applyQuaternion(inverse)
    link.quaternion.set(...rotation).premultiply(inverse)
    if (!link.matrixAutoUpdate) link.updateMatrix()
  }
}
