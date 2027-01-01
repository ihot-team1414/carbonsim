// How far a piece reaches in a direction, and so how high it sits on a floor.
import { solidPoses, type BentPose } from './flexible'
import type { PieceSpec } from './types'
import type { Shape } from './shapes'
import type { Quat, Vec3 } from './math'
import { conjugate, dot, rotate } from './math'

// Farthest a shape reaches along a direction in its own frame.
export function support(shape: Shape, [x, y, z]: Vec3): number {
  const flat = Math.sqrt(x * x + z * z)
  switch (shape.type) {
    case 'box': {
      const round = shape.round ?? 0
      const [a, b, c] = shape.half
      return (
        (a - round) * Math.abs(x) + (b - round) * Math.abs(y) + (c - round) * Math.abs(z) + round
      )
    }
    case 'ball':
      return shape.radius
    case 'capsule':
      return shape.halfHeight * Math.abs(y) + shape.radius
    case 'cylinder':
      return shape.halfHeight * Math.abs(y) + shape.radius * flat
    case 'taper':
      return Math.max(
        shape.halfHeight * y + shape.top * flat,
        -shape.halfHeight * y + shape.bottom * flat,
      )
    case 'torus':
      return shape.radius * flat + shape.tube
    case 'hull':
      return Math.max(...shape.points.map((p) => p[0] * x + p[1] * y + p[2] * z))
  }
}
/** How far a piece reaches from its origin along a direction, bent or not. */
export const reach = (
  spec: PieceSpec,
  { rotation, bend }: Omit<BentPose, 'position'>,
  direction: Vec3,
) =>
  Math.max(
    ...solidPoses(spec, { position: [0, 0, 0], rotation, bend }).map(
      ({ position, rotation: own }, i) =>
        support(spec.body[i].shape, rotate(conjugate(own), direction)) + dot(position, direction),
    ),
  )
/** Height of a piece's origin when it rests on a level floor this way round. */
export const restHeight = (spec: PieceSpec, rotation: Quat) => reach(spec, { rotation }, [0, -1, 0])
/** From its origin up to its highest point. */
export const topHeight = (spec: PieceSpec, at: BentPose) => reach(spec, at, [0, 1, 0])
