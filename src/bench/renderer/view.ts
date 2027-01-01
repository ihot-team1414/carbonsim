import * as T from 'three'
import type { Pose } from '../../../shared/physics/rigid'

export type FieldView = {
  root: T.Group
  /** Parts that never move, whose shadows can be kept between frames. */
  fixed?: T.Object3D
  /** Absolute field poses. An omitted fixture returns to its authored pose. */
  setFixtures?: (poses: Readonly<Record<string, Pose>>) => void
  /** Bind this field's textures only when its selection commits. */
  layCarpet?: () => void
  /** Locally constructed views own buffers. Season kits stay cached. */
  dispose?: () => void
  /** Call before each frame with the camera and the robot, in field axes. */
  update?: (eye: T.Vector3, robot: { x: number; z: number; yaw: number; mass: number }) => void
}

/** Everything a season left in its spare scene, under one parent. */
export function adopt(from: T.Scene, name: string) {
  const root = new T.Group()
  root.name = name
  root.add(...from.children)
  return root
}
