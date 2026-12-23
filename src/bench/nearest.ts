// How close the wheels are to a piece they do not touch, and on which side.
import type { BentPose, PieceSpec, Pose, Vec3 } from '../../shared/physics/rigid'
import { compile, pressedBody } from '../../shared/physics/rigid/dents'
import { add, conjugate, rotate } from '../../shared/physics/rigid/math'
import type { RobotSpec } from '../../shared/robot'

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
    for (const wheel of roller.wheels) {
      const hub = add(link.position, rotate(link.rotation, add(roller.at, axis, wheel)))
      for (const { surface } of parts) {
        surface(...hub, out)
        const distance = out.d - roller.radius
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
