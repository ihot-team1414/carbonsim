import { clearance } from './avoidance'
import { DRIVE_ACCEL, DRIVE_SPEED, plannedBumperClear, type Plan } from './motion'
import { horizon, type Estimate } from './perception'

const { hypot, max, min } = Math

// Approximate only the remaining drive. A pickup estimate would rank
// nodes from the loading station even after being pushed across the field.
export function travel(x: number, z: number) {
  const d = hypot(x, z)
  const v = min(DRIVE_SPEED, Math.sqrt(d * DRIVE_ACCEL))
  return v ? d / v + v / DRIVE_ACCEL : 0
}

export function occupancy(
  view: Estimate,
  x: number,
  z: number,
  eta: number,
  yaw = 0,
  seenSince = -Infinity,
) {
  const goal = { x, z, yaw }
  let gap = Infinity
  // Include the last half metre in front of a bay. A bumper parked just
  // outside the dock can leave the exact grid coordinate looking open.
  for (const offset of [0, -0.5]) {
    const t = max(0, eta + offset * 0.65)
    const peers = view.predict(view.time + min(horizon, t))
    goal.x = x + offset * Math.cos(yaw)
    goal.z = z + offset * Math.sin(yaw)
    for (const [i, b] of peers.entries()) {
      const track = view.tracks[i]
      if (track.seen < seenSince) continue
      // Beyond our prediction window only retain evidence of a parked
      // robot. A fast cross-field pass may be over before we arrive.
      if (t > horizon && hypot(track.vx, track.vz) > 0.65) continue
      const margin = min(0.17, b.uncertainty ?? 0)
      gap = min(gap, clearance(goal, b) - margin)
    }
  }
  return gap
}

export function pathCost(next: Plan, view: Estimate, until = next.drop, retry?: Plan) {
  // Validate the new moving join before committing. Do not trade a
  // blocked dock for an immediate bumper contact or a rail crossing.
  let penalty = 0
  const parked = view.tracks.filter((b) => hypot(b.vx, b.vz) < 0.55)
  for (let i = 0; i <= Math.ceil(until / 0.05); i++) {
    const t = 0.05 * i
    const { q, yaw, phase } = next.sample(t)
    const own = { x: q[3], z: q[4], yaw }
    if (!plannedBumperClear(q, yaw, phase, -1e-7)) return Infinity
    const peers = t > horizon ? parked : view.predict(view.time + t)
    for (const [j, b] of peers.entries()) {
      // A stationary blocker still closes the route halfway through the
      // forecast. A moving crossing farther out is less certain.
      const fixed = t > horizon || parked.includes(view.tracks[j])
      let gap = clearance(own, b)
      if (fixed && t <= horizon && next.req.parked) gap = min(gap, clearance(own, view.tracks[j]))
      if (fixed && gap < 0.045) return Infinity
      if (!fixed && t < 0.85 && gap < -0.025) {
        // On a retry, the measured brake may already carry us into a
        // crossing common to every feed. Reject any worse approach.
        if (!retry) return Infinity
        const prior = retry.sample(t)
        const oldGap = clearance({ x: prior.q[3], z: prior.q[4], yaw: prior.yaw }, b)
        if (gap < oldGap - 0.02) return Infinity
      }
      penalty = max(penalty, max(0, 0.16 - gap) * (t > horizon ? 1 : 1 - (0.58 * t) / horizon))
    }
  }
  return 3 * penalty
}
