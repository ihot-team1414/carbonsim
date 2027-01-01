import type { Alliance } from '../../shared/game'
import type { Base } from '../../shared/physics/drive'
import { cos, sin, type RigidRobot } from '../../shared/physics/rigid'
import { fromWall, hab, middle } from './layout'
import { half } from './robot'

export const footprint = ({ yaw }: Base) => half * (Math.abs(cos(yaw)) + Math.abs(sin(yaw)))
export const clearedLine = (side: Alliance, p: Base) =>
  fromWall(side, p.x) - footprint(p) > hab.line + 0.0254

/** Full bumper projection and actual height, with the jacks unloaded. */
export function habLevel(side: Alliance, robot: RigidRobot) {
  const p = robot.chassis,
    radius = footprint(p)
  const x = fromWall(side, p.x),
    z = Math.abs(p.z - middle),
    y = p.y ?? 0
  if (
    robot.joints[3] > 0.01 ||
    robot.joints[4] > 0.01 ||
    Math.abs(p.pitch ?? 0) > 0.16 ||
    Math.abs(p.roll ?? 0) > 0.16
  )
    return 0
  if (x + radius <= hab.step && z + radius <= hab.half) {
    if (z + radius <= hab.center && Math.abs(y - hab.high) < 0.012) return 3
    if (z - radius >= hab.center && Math.abs(y - hab.mid) < 0.012) return 2
  }
  if (x + radius <= hab.line && z + radius <= hab.half + (hab.line - hab.deck) && y >= 0.035)
    return 1
  return 0
}
