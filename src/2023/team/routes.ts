import {
  createField,
  expandBox,
  shortestPath,
  type Box,
  type Point,
} from '../../../shared/planning'
import type { Body } from '../../../shared/physics'
import { FIELD_MIN_Z, FIELD_MAX_Z, stations } from '../fieldLayout'
import { BUMPER } from '../kinematics'
import { field, side } from './alignment'

const { abs, hypot, max, min } = Math
// Every robot plans with its own bumpers.
function clearance(half: number) {
  return {
    routes: field.obstacles.map((b) => expandBox(b, half + 0.039)),
    tight: field.obstacles.map((b) => expandBox(b, half - 0.0001)),
    inside: (x: number, z: number) =>
      z >= FIELD_MIN_Z + half &&
      z <= FIELD_MAX_Z - half &&
      x >= field.bounds[0] + half &&
      x <= field.bounds[1] - half,
  }
}
const sizes = new Map<number, ReturnType<typeof clearance>>()
function room(half = BUMPER) {
  let found = sizes.get(half)
  if (!found) sizes.set(half, (found = clearance(half)))
  return found
}

/** Whether a robot can turn on the spot somewhere without its corners catching on
 *  the field. */
export function roomToTurn({ half }: Body, x: number, z: number) {
  const r = half * Math.SQRT2 + 0.03
  const [west, east, north, south] = field.bounds
  if (x - r < west || x + r > east || z - r < north || z + r > south) return false
  return field.obstacles.every(
    ([x0, x1, z0, z1]) => hypot(max(x0 - x, 0, x - x1), max(z0 - z, 0, z - z1)) > r,
  )
}
/** Whether nothing of the field is in the way of going straight somewhere. */
export function straight({ x, z, yaw, half }: Body, to: { x: number; z: number }) {
  const r = half * (abs(Math.cos(yaw)) + abs(Math.sin(yaw))) - 0.01
  return clearSegment(x, z, r, to.x, to.z, half)
}
const { clearSegment } = createField(field.bounds, field.obstacles)

// Both charge stations have the cable on the same field edge. Red's
// numbered driver stations run in the opposite order to Blue's.
export const homeLane = (i: number) => (1 - (i % 3)) * side(i)
function passage(i: number, from: Point, to: Point, aroundDeck = false): Box[] {
  const s = stations[i < 3 ? 0 : 1]
  const full = s.guardHalfLength + 0.53
  // Only constrain a crossing of our own community. A robot entering
  // the station to balance, or working inside one bay, can turn freely.
  if ((from[0] - s.x) * (to[0] - s.x) >= 0 || abs(to[0] - s.x) <= full) return []
  // One that cuts the corner is still on its way to its lane, so begin just past
  // it. Between the guards the choice is made.
  const span = min(full, abs(from[0] - s.x) - 0.01)
  if (span < s.guardHalfLength) return []
  const left = s.x - span,
    right = s.x + span
  // The ramp shakes a cone out of the hand. Take the nearer side instead.
  const lane = aroundDeck && !homeLane(i) ? (from[1] + to[1] > 2 * s.z ? 1 : -1) : homeLane(i)
  if (lane === 1) return [[left, right, FIELD_MIN_Z, s.z + s.halfWidth + 0.62]]
  if (lane === -1) return [[left, right, s.z - s.halfWidth - 0.62, FIELD_MAX_Z]]
  return [
    [left, right, FIELD_MIN_Z, s.z - 0.42],
    [left, right, s.z + 0.42, FIELD_MAX_Z],
  ]
}

export function route(
  i: number,
  robots: readonly Body[],
  goal: { x: number; z: number },
  /** Carrying something that would not survive the charge station. */
  aroundDeck = false,
  /** Pieces on the carpet that it should not push along. */
  loose: readonly { x: number; z: number }[] = [],
) {
  const b = robots[i]
  const { routes, tight, inside } = room(b.half)
  const from: Point = [b.x, b.z],
    to: Point = [goal.x, goal.z]
  const preferred = passage(i, from, to, aroundDeck)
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
  const pieces = loose.flatMap(({ x, z }) => {
    const r = min(b.half + 0.17, max(abs(b.x - x), abs(b.z - z)) - 0.005)
    return hypot(goal.x - x, goal.z - z) < r ? [] : [expandBox([x, x, z, z], r)]
  })
  // A closed lane loses to an open detour. The extra boxes are only
  // planning constraints, never contact geometry or a driver override.
  const path = (extra: Box[]) =>
    shortestPath(from, to, [...routes, ...extra], inside) ??
    shortestPath(from, to, [...tight, ...extra], inside)
  const way =
    (pieces.length && path([...slow, ...preferred, ...pieces])) ||
    (preferred.length && path([...slow, ...preferred])) ||
    (slow.length && path(slow)) ||
    path([])
  return way?.slice(1).find(([x, z]) => hypot(x - b.x, z - b.z) > 0.055) ?? to
}

// Advice uses the same inflated obstacles as the pilot, but never moves a
// human driver. Test actual robots in the way before suggesting a detour.
export function bypass(i: number, robots: readonly Body[], goal: { x: number; z: number }) {
  const b = robots[i],
    dx = goal.x - b.x,
    dz = goal.z - b.z
  const distance = hypot(dx, dz)
  const { tight, inside } = room(b.half)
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
