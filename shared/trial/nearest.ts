// How close the wheels are to a piece they do not touch, and on which side.
import type { BentPose, PieceSpec, Pose, Vec3 } from '../physics/rigid'
import { compile, pressedBody } from '../physics/rigid/dents'
import { add, conjugate, rotate } from '../physics/rigid/math'
import type { RobotSpec } from '../robot'
import { onTread, treadShape } from '../robot/treadGeometry'

export type Gap = { roller: string; index: number; distance: number; direction: string }

/** Distance and direction from a piece to the nearest wheel, seen by the robot. */
export function nearestWheel(
  spec: PieceSpec,
  at: BentPose,
  robot: RobotSpec,
  links: Readonly<Record<string, Pose>>,
): Gap | undefined {
  const { parts } = pressedBody(compile(spec), at)
  const out = { d: 0, x: 0, y: 0, z: 0, part: 0 }
  let best: { index: number; distance: number; toward: Vec3 } | undefined
  robot.rollers.forEach((roller, index) => {
    const link = links[roller.link]
    const axis = rotate(roller.rotation ?? [0, 0, 0, 1], roller.axis)
    const world = roller.treads && rotate(link.rotation, axis)
    for (let i = 0; i < roller.wheels.length; i++) {
      const hub = add(link.position, rotate(link.rotation, add(roller.at, axis, roller.wheels[i])))
      const tread = world && treadShape(roller, i)
      const bound = tread ? Math.hypot(tread.radius, tread.halfHeight) : 0
      for (let k = 0; k < parts.length; k++) {
        const { surface } = parts[k]
        surface(...hub, out)
        let distance = out.d - roller.radius
        if (world && tread) {
          if (best && out.d - bound >= best.distance) continue
          // A ball needs one projection of its centre onto the finite cylinder.
          // On other solids descend the surface distance, projecting each step
          // back onto the wheel. Shorten an overshoot near an edge or corner.
          const { shape } = spec.body[k]
          let point = hub
          let stride = Math.max(tread.radius, tread.halfHeight)
          for (let j = 0; j < 24 && out.d > 0; j++) {
            const before = out.d
            const step = shape.type === 'ball' ? before + shape.radius : Math.max(before, stride)
            const next = onTread(hub, world, tread, add(point, [out.x, out.y, out.z], -step))
            surface(...next, out)
            if (out.d > before + 1e-9) {
              stride /= 4
              surface(...point, out)
              continue
            }
            if (shape.type === 'ball' || before - out.d < 1e-6) break
            point = next
          }
          distance = out.d
        }
        if (best && distance >= best.distance) continue
        best = { index, distance, toward: [out.x, out.y, out.z] }
      }
    }
  })
  if (!best) return
  const [x, y, z] = rotate(conjugate(links.base.rotation), best.toward)
  const most = Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
  const direction =
    most === Math.abs(y)
      ? y > 0
        ? 'above it'
        : 'below it'
      : most === Math.abs(x)
        ? x > 0
          ? 'past it'
          : 'short of it'
        : z > 0
          ? 'to the right of it'
          : 'to the left of it'
  return {
    roller: robot.rollers[best.index].id,
    index: best.index,
    distance: Math.max(0, best.distance),
    direction,
  }
}
