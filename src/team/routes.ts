import { expandBox, shortestPath, type Box, type Point } from '../../shared/planning'
import type { Body } from '../../shared/physics'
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
