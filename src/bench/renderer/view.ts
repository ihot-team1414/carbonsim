import * as T from 'three'

export type FieldView = {
  root: T.Group
  /** Parts that never move, whose shadows can be kept between frames. */
  fixed?: T.Object3D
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
