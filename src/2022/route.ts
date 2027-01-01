import type { Body, Twist } from '../../shared/physics'
import { atan2, cos, hypot, sin } from '../../shared/physics/rigid/math'
import { expandBox, intersects, shortestPath, type Box, type Point } from '../../shared/planning'
import type { Center } from '../../shared/sim'
import { field } from './field'
import { along, bearing, distance, hub, length, radial, width } from './layout'

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export const wrap = (yaw: number) => atan2(sin(yaw), cos(yaw))
export function turnTo(body: Readonly<Body>, yaw: number) {
  const e = wrap(yaw - body.yaw)
  return Math.sign(e) * Math.min(3.45, Math.sqrt(12 * Math.abs(e)), 6 * Math.abs(e))
}

const posts = (field.walls.obstacles ?? []).map((b) => expandBox(b, 0.607))
const aroundHub: Box = [hub.x - 1.89, hub.x + 1.89, hub.z - 1.89, hub.z + 1.89]
const blocks = [aroundHub, ...posts]
const usable = (x: number, z: number) =>
  x >= 0.53 && x <= length - 0.53 && z >= 0.53 && z <= width - 0.53
const point = (p: Center): Point => [p.x, p.z]

function nextTurn(body: Center, goal: Center) {
  const a = point(body),
    b = point(goal)
  const boxes = blocks.filter((box) => !intersects(a, a, box) && !intersects(b, b, box))
  const path = shortestPath(a, b, boxes, usable)
  if (path && path.length > 2) {
    // Never ask the speed controller to settle at a corner. A proportional
    // stop would approach it forever without seeing past the inflated face.
    for (const [x, z] of path.slice(1, -1))
      if (hypot(x - body.x, z - body.z) > 0.14) return { x, z }
    return goal
  }
  // Near a diagonal fender a safe centre can be inside the large planning
  // rectangle. Steer along the edge of the Hub before crossing its centre.
  const here = distance(body, hub)
  const there = distance(goal, hub)
  const delta = wrap(bearing(hub, goal) - bearing(hub, body))
  if (here < 3.1 && there > 1.6 && Math.abs(delta) > 1.63)
    return radial(bearing(hub, body) + Math.sign(delta) * 0.81, 2.35)
  return goal
}

export class Route {
  private refresh = 0
  private via?: Center
  private destination?: Center
  steer(
    body: Readonly<Body>,
    goal: Center,
    yaw: number,
    limit: number,
    time: number,
    peers: readonly Center[],
    direct = false,
  ): Twist {
    if (
      !direct &&
      (!this.destination || time >= this.refresh || distance(goal, this.destination) > 0.35)
    ) {
      this.destination = goal
      this.refresh = time + 0.12
      const via = nextTurn(body, goal)
      this.via = via === goal ? undefined : via
    }
    const target = direct ? goal : (this.via ?? goal)
    const d = distance(body, target)
    const speed = Math.min(limit, 4 * d, Math.sqrt(7.4 * d))
    const gain = speed / Math.max(0.001, d)
    let vx = (target.x - body.x) * gain,
      vz = (target.z - body.z) * gain
    if (!direct && d > 0.22) {
      for (const p of peers) {
        const dx = p.x - body.x,
          dz = p.z - body.z
        const gap = hypot(dx, dz)
        if (gap > 1.75 || gap < 0.01) continue
        const normal = (vx * dx + vz * dz) / gap
        if (normal <= 0) continue
        const closing = normal * clamp((1.7 - gap) * 1.54, 0, 1)
        const side = clamp((1.7 - gap) * 1.5, 0, 1.05) * (vx * dz - vz * dx < 0 ? 1 : -1)
        vx += (-dx * closing - dz * side) / gap
        vz += (-dz * closing + dx * side) / gap
      }
    }
    return { vx, vz, omega: turnTo(body, yaw) }
  }
}

// Align normal to a rail for a clean bite. Else approach from the current
// side, except at a return where the robot has to be outside the ball.
export function biteAngle(body: Center, p: Center) {
  if (p.z < 0.4) return -Math.PI / 2
  if (p.z > width - 0.4) return Math.PI / 2
  if (p.x < 0.4) return Math.PI
  if (p.x > length - 0.4) return 0
  if (distance(p, hub) < 2.26) return bearing(p, hub)
  const a = bearing(body, p)
  const back = along(p, a, -0.96)
  if (!usable(back.x, back.z)) return bearing(hub, p)
  return a
}
