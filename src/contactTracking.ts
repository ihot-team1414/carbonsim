import { clearance } from './avoidance'
import type { Body } from './bumperContact'
import { BUMPER, extent, folded } from './kinematics'
import { fieldClear, fitField, lanePath, recoveryPath } from './navigation'

const { abs, cos, hypot, sin } = Math
export type Point = Pick<Body, 'x' | 'z'>

// Only at the first frame of a new recording there is no previous peer
// pose to integrate. Choose the nearest valid separating face of the two
// squares. Velocities and the impact still go through the impulse solve.
export function startAtContact(own: Body, peer: Body) {
  let best = Infinity,
    point: Point | undefined
  const r = (peer.half * extent(peer.yaw)) / BUMPER
  for (const yaw of [own.yaw, peer.yaw]) {
    const width = extent(own.yaw - yaw) + (peer.half * extent(peer.yaw - yaw)) / BUMPER
    for (let i = 0; i < 4; i++) {
      const a = yaw + (i * Math.PI) / 2,
        nx = cos(a),
        nz = sin(a)
      const distance = width - (peer.x - own.x) * nx - (peer.z - own.z) * nz
      if (distance >= best) continue
      const x = peer.x + nx * distance,
        z = peer.z + nz * distance
      if (fieldClear(x, z, r)) {
        best = distance
        point = { x, z }
      }
    }
  }
  if (point) Object.assign(peer, point)
}

// A shove can leave the chassis on the opposite side of a divider or
// station guard. Follow the first metre of the field planner's route,
// then check again from the measured position, including any new impacts.
function aroundRail(own: Body, goal: Body) {
  const dx = goal.x - own.x,
    dz = goal.z - own.z
  const count = Math.ceil(hypot(dx, dz) / 0.15)
  for (let i = 1; i < count; i++) {
    if (fieldClear(own.x + (dx * i) / count, own.z + (dz * i) / count, BUMPER)) continue
    try {
      const route = lanePath(folded(own.x, own.z), folded(goal.x, goal.z), true)
      if (!route) return
      for (let u = 0.04; u < 1; u += 0.04) {
        const [, , , x, z] = route.interpolate(u)
        if (hypot(x - own.x, z - own.z) >= 0.9) return { x, z }
      }
    } catch {
      // A fresh collision can pinch off the corridor. Retry after separation.
    }
    return
  }
}

// If a bumper blocks our approach, steer around one edge. Keep that side
// until we have passed the other robot. Flipping at the nearest corner
// while under pressure just rocks the two bodies against each other.
function sidestep(own: Body, peers: Body[], goal: Point, previous?: Point) {
  const dx = goal.x - own.x,
    dz = goal.z - own.z
  if (hypot(dx, dz) < 0.12) return
  for (const b of peers) {
    if (clearance(own, b) > 0.06) continue
    const x = b.x - own.x,
      z = b.z - own.z
    if (x * dx + z * dz < 0.08) continue
    const c = cos(b.yaw),
      s = sin(b.yaw)
    const side = abs(c * x + s * z) > abs(c * z - s * x)
    const tx = side ? -s : c,
      tz = side ? c : s
    const aim = previous ?? goal
    const sliding = b.vx * tx + b.vz * tz
    const nearest =
      abs(sliding) > 0.55
        ? -Math.sign(sliding)
        : (aim.x - b.x) * tx + (aim.z - b.z) * tz > 0
          ? 1
          : -1
    const width = b.half + extent(own.yaw - b.yaw)
    for (const sign of [nearest, -nearest]) {
      const d = x * tx + z * tz + sign * (width + 0.28)
      const to = { x: own.x + tx * d - 0.15 * x, z: own.z + tz * d - 0.15 * z }
      fitField(to, extent(own.yaw))
      if (((to.x - b.x) * tx + (to.z - b.z) * tz) * sign < width + 0.12) continue
      if (
        fieldClear(to.x, to.z, extent(own.yaw)) &&
        peers.every((p) => clearance({ ...to, yaw: own.yaw }, p) > 0)
      )
        return to
    }
  }
}

export class DockTracker {
  private target?: Point
  private next = 0
  steer(t: number, own: Body, peers: Body[], goal: Body, stalled = false) {
    if (t < this.next) return this.target
    if (stalled && hypot(goal.x - own.x, goal.z - own.z) > 0.9) {
      const stationary = peers
        .filter((b) => hypot(b.vx, b.vz) < 0.8)
        .map((b) => ({
          x: b.x,
          z: b.z,
          radius: (b.half * extent(b.yaw)) / BUMPER,
        }))
      const via = recoveryPath([own.x, own.z], [goal.x, goal.z], extent(own.yaw), stationary)
      if (via) {
        this.next = t + 0.2
        return (this.target = via)
      }
    }
    const rail = aroundRail(own, goal)
    this.target = sidestep(own, peers, rail ?? goal, this.target) ?? rail
    this.next = t + (this.target ? 0.35 : 0.22)
    return this.target
  }
}
