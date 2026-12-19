import { expandBox, shortestPath, type Box, type Point } from '../../../shared/planning'
import type { Body } from '../../../shared/physics'
import { FIELD_MIN_Z, FIELD_MAX_Z, stations } from '../fieldLayout'
import { BUMPER } from '../kinematics'
import { field, side } from './alignment'

const { abs, hypot, max, min } = Math
const routes = field.obstacles.map((b) => expandBox(b, 0.49))
const tight = field.obstacles.map((b) => expandBox(b, BUMPER - 0.0001))
const inside = (x: number, z: number) =>
  z >= FIELD_MIN_Z + BUMPER &&
  z <= FIELD_MAX_Z - BUMPER &&
  x >= field.bounds[0] + BUMPER &&
  x <= field.bounds[1] - BUMPER

// Both charge stations have the cable on the same field edge. Red's
// numbered driver stations run in the opposite order to Blue's.
export const homeLane = (i: number) => (1 - (i % 3)) * side(i)
function passage(i: number, from: Point, to: Point): Box[] {
  const s = stations[i < 3 ? 0 : 1]
  const span = s.guardHalfLength + 0.53
  const left = s.x - span,
    right = s.x + span
  // Only constrain a crossing of our own community. A robot entering
  // the station to balance, or working inside one bay, can turn freely.
  if ((from[0] - s.x) * (to[0] - s.x) >= 0 || abs(to[0] - s.x) <= span) return []
  const lane = homeLane(i)
  if (lane === 1) return [[left, right, FIELD_MIN_Z, s.z + s.halfWidth + 0.62]]
  if (lane === -1) return [[left, right, s.z - s.halfWidth - 0.62, FIELD_MAX_Z]]
  return [
    [left, right, FIELD_MIN_Z, s.z - 0.42],
    [left, right, s.z + 0.42, FIELD_MAX_Z],
  ]
}

export function route(i: number, robots: readonly Body[], goal: { x: number; z: number }) {
  const b = robots[i]
  const from: Point = [b.x, b.z],
    to: Point = [goal.x, goal.z]
  const preferred = passage(i, from, to)
  const slow = robots.flatMap((other) => {
    if (b === other || hypot(other.vx, other.vz) > 0.65) return []
    const { x, z } = other
    const gap = max(abs(b.x - x), abs(b.z - z))
    const r = min(1, gap - 0.005)
    // Account for a robot parked at the grid before choosing an approach.
    // Discovering it only after entering the guards forces a long reversal.
    if ((gap > 3.2 && abs(goal.x - x) > 0.95) || max(abs(goal.x - x), abs(goal.z - z)) <= r)
      return []
    return [expandBox([x, x, z, z], r)]
  })
  // A closed lane loses to an open detour. The extra boxes are only
  // planning constraints, never contact geometry or a driver override.
  const path = (extra: Box[]) =>
    shortestPath(from, to, [...routes, ...extra], inside) ??
    shortestPath(from, to, [...tight, ...extra], inside)
  const way =
    (preferred.length && path([...slow, ...preferred])) || (slow.length && path(slow)) || path([])
  return way?.slice(1).find(([x, z]) => hypot(x - b.x, z - b.z) > 0.055) ?? to
}

// Advice uses the same inflated obstacles as the pilot, but never moves a
// human driver. Test actual robots in the way before suggesting a detour.
export function bypass(i: number, robots: readonly Body[], goal: { x: number; z: number }) {
  const b = robots[i],
    dx = goal.x - b.x,
    dz = goal.z - b.z
  const distance = hypot(dx, dz)
  if (distance < 1.1 || !inside(goal.x, goal.z)) return
  const traffic: Box[] = []
  let stopped = false
  for (const p of robots) {
    if (p === b) continue
    const x = p.x - b.x,
      z = p.z - b.z
    const along = (x * dx + z * dz) / distance
    const across = abs(x * dz - z * dx) / distance
    if (hypot(p.vx, p.vz) > 0.55) {
      // Intersect velocities for crossing robots, not the infinite lines.
      const vx = p.vx - b.vx,
        vz = p.vz - b.vz
      const t = -(x * vx + z * vz) / Math.max(0.01, vx * vx + vz * vz)
      if (
        along > 0 &&
        along < distance + 0.4 &&
        t > 0 &&
        t < 1.3 &&
        hypot(x + t * vx, z + t * vz) < 1.07
      )
        return 'waitCross'
      continue
    }
    if (along > 0 && along < Math.min(distance + 0.4, 3.9) && across < 0.94) stopped = true
    const radius = min(1.02, max(abs(x), abs(z)) - 0.005)
    traffic.push(expandBox([p.x, p.x, p.z, p.z], Math.max(0.82, radius)))
  }
  if (!stopped) return
  const path = shortestPath([b.x, b.z], [goal.x, goal.z], [...tight, ...traffic], inside)
  if (!path) return 'boxed'
  for (const s of stations) {
    if ((b.x - s.x) * (goal.x - s.x) >= 0 || abs(b.x - s.x) < 1.1) continue
    for (let j = 1; j < path.length; j++) {
      const [x, z] = path[j - 1],
        [u, v] = path[j]
      if ((x - s.x) * (u - s.x) > 0 || x === u) continue
      const at = z + ((s.x - x) * (v - z)) / (u - x)
      return at > s.z + s.halfWidth
        ? 'clearLane'
        : at < s.z - s.halfWidth
          ? 'cableLane'
          : 'deckLane'
    }
  }
  const turn = path.slice(1, -1).find(([, z]) => abs(z - b.z) > 0.35)
  if (!turn) return path.length === 2 ? undefined : 'boxed'
  return (turn[1] - b.z) * side(i) > 0 ? 'aroundLeft' : 'aroundRight'
}
