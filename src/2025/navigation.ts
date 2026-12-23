import { weightedPath } from '../../shared/planning'
import type { Pose } from '../../shared/sim'
import {
  CAGE,
  CAGES,
  LENGTH,
  REEFS,
  REEF_FACE,
  STATIONS,
  WIDTH,
  sides,
  type Alliance,
  type XZ,
} from './field'
import { design, inch } from './design'

const { abs, atan2, cos, hypot, max, min, PI, sin, sqrt, tan } = Math
export const wrap = (a: number) => atan2(sin(a), cos(a))
export type Outline = readonly XZ[]

const ring = (c: XZ, n: number, radius: (angle: number) => number, phase = 0): XZ[] =>
  Array.from({ length: n }, (_, i) => {
    const a = ((i + phase) * 2 * PI) / n
    const r = radius(a)
    return { x: c.x + r * cos(a), z: c.z + r * sin(a) }
  })
const diagonal = design.half * Math.SQRT2

// Any heading clears the hexagon outside this rounded outline. A robot only
// crosses it on a straight docking move with its side parallel to the face.
export const REEF_KEEP = REEF_FACE + diagonal + 0.8 * inch
export const REEF_ROUTE = Object.fromEntries(
  sides.map((side) => [
    side,
    ring(REEFS[side], 24, (a) => {
      const f = ((a % (PI / 3)) + PI / 3) % (PI / 3)
      const flat = REEF_KEEP / cos(min(f, PI / 3 - f))
      return min(flat, REEF_FACE / cos(PI / 6) + diagonal + 0.8 * inch) / cos(PI / 24)
    }),
  ]),
) as Record<Alliance, XZ[]>
const cageKeep = CAGE.half + design.half + 1.5 * inch
const cageRoute = Object.fromEntries(
  sides.map((side) => [
    side,
    CAGES[side].map((c) => ring(c, 8, () => cageKeep / cos(PI / 8), 0.5)),
  ]),
) as Record<Alliance, XZ[][]>
const postRoute = ring({ x: LENGTH / 2, z: WIDTH / 2 }, 8, () => 0.85, 0.5)

// Outlines a robot plans around. The Barge outlines only matter near it.
export function obstacles(side: Alliance, skipCage = -1): Outline[] {
  return [
    REEF_ROUTE[side],
    REEF_ROUTE[side === 'blue' ? 'red' : 'blue'],
    postRoute,
    ...sides.flatMap((s) => cageRoute[s].filter((_, i) => s !== side || i !== skipCage)),
  ]
}
export const around = (p: XZ, radius: number) => ring(p, 8, () => radius / cos(PI / 8), 0.5)

export function inside(p: XZ, shape: Outline, slack = 1e-6) {
  for (let i = 0; i < shape.length; i++) {
    const a = shape[i],
      b = shape[(i + 1) % shape.length]
    if ((b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x) <= slack) return false
  }
  return true
}
// Clip a segment against a convex outline with positive winding.
function cuts(p: XZ, q: XZ, shape: Outline) {
  let lo = 0,
    hi = 1
  for (let i = 0; i < shape.length; i++) {
    const a = shape[i],
      b = shape[(i + 1) % shape.length]
    const ex = b.x - a.x,
      ez = b.z - a.z,
      n = hypot(ex, ez)
    const d0 = (ex * (p.z - a.z) - ez * (p.x - a.x)) / n - 1e-4,
      d1 = (ex * (q.z - a.z) - ez * (q.x - a.x)) / n - 1e-4
    if (d0 <= 0 && d1 <= 0) return false
    if (d0 < 0) lo = max(lo, d0 / (d0 - d1))
    else if (d1 < 0) hi = min(hi, d0 / (d0 - d1))
    if (lo >= hi) return false
  }
  return true
}
// Shortest way out through an edge.
export function leave(p: XZ, shape: Outline, extra = 0.01): XZ {
  let best = Infinity,
    out = p
  for (let i = 0; i < shape.length; i++) {
    const a = shape[i],
      b = shape[(i + 1) % shape.length]
    const ex = b.x - a.x,
      ez = b.z - a.z,
      n = hypot(ex, ez)
    const d = (ex * (p.z - a.z) - ez * (p.x - a.x)) / n
    if (d < best) {
      best = d
      out = { x: p.x + (ez / n) * (d + extra), z: p.z - (ex / n) * (d + extra) }
    }
  }
  return out
}
const wall = design.half + 1 * inch
export function legal(p: XZ, margin = wall) {
  if (p.x < margin || p.x > LENGTH - margin || p.z < margin || p.z > WIDTH - margin) return false
  for (const side of sides)
    for (const { center: c, inward: n } of STATIONS[side])
      if ((p.x - c.x) * n.x + (p.z - c.z) * n.z < margin) return false
  return true
}

// Visibility search over the outlines. Endpoints inside an outline first take
// the shortest way out, which is the docking move in reverse.
export function route(from: XZ, to: XZ, shapes: readonly Outline[]): XZ[] {
  const path: XZ[] = [{ x: from.x, z: from.z }]
  let start: XZ = from,
    end: XZ = to
  for (const s of shapes) {
    if (inside(start, s)) start = leave(start, s)
    if (inside(end, s)) end = leave(end, s)
  }
  if (start !== from) path.push(start)
  const near = shapes.filter((s) => shapes.length < 4 || cutsAny(start, end, s))
  const active = near.length ? shapes : []
  if (active.length) {
    const clear = (a: XZ, b: XZ) => !active.some((s) => cuts(a, b, s))
    const nodes: XZ[] = []
    for (const s of active)
      for (const p of s) if (legal(p) && !active.some((o) => o !== s && inside(p, o))) nodes.push(p)
    const found = weightedPath<XZ, XZ>(start, end, {
      key: (q) => q,
      *neighbors(q) {
        for (const n of nodes) if (n !== q && clear(q, n)) yield n
      },
      distance: (a, b) => hypot(a.x - b.x, a.z - b.z),
      blocked: () => false,
      clear,
      maxExpansions: 400,
    })
    if (found) path.push(...found.slice(1, -1))
  }
  if (end !== to) path.push(end)
  path.push({ x: to.x, z: to.z })
  return path.filter((p, i) => !i || hypot(p.x - path[i - 1].x, p.z - path[i - 1].z) > 1e-4)
}
const cutsAny = (a: XZ, b: XZ, s: Outline) => cuts(a, b, s)
export const pathLength = (path: readonly XZ[]) =>
  path.reduce((d, p, i) => d + (i ? hypot(p.x - path[i - 1].x, p.z - path[i - 1].z) : 0), 0)

// Quick length around one Reef for ranking many candidates. Two tangents and
// an arc replace the outline.
export function roughLength(a: XZ, b: XZ, side: Alliance) {
  const c = REEFS[side],
    r = 1.5
  const ax = a.x - c.x,
    az = a.z - c.z,
    bx = b.x - c.x,
    bz = b.z - c.z
  const direct = hypot(ax - bx, az - bz)
  const da = max(r, hypot(ax, az)),
    db = max(r, hypot(bx, bz))
  const t = max(0, min(1, (ax * (ax - bx) + az * (az - bz)) / max(1e-9, direct * direct)))
  if (hypot(ax + (bx - ax) * t, az + (bz - az) * t) >= r) return direct
  const angle = abs(wrap(atan2(bz, bx) - atan2(az, ax)))
  const arc = angle - Math.acos(r / da) - Math.acos(r / db)
  if (arc <= 0) return direct
  return sqrt(da * da - r * r) + sqrt(db * db - r * r) + arc * r
}

export type Pace = {
  speed: number
  /** Braking and cornering budget, m/s². */
  accel: number
  /** Position gain near the goal, 1/s. */
  gain?: number
  /** Speed carried through the goal. */
  exit?: number
}
// Velocity request along a polyline. The speed honours every bend ahead and
// the braking distance to the end. A point slightly ahead sets the direction.
export function follow(own: XZ & { vx: number; vz: number }, path: readonly XZ[], pace: Pace) {
  const { speed, accel, gain = 8, exit = 0 } = pace
  const goal = path[path.length - 1]
  if (path.length < 2) return approach(own, goal, pace)
  // Project onto the polyline.
  let seg = 0,
    along = 0,
    best = Infinity
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i],
      b = path[i + 1]
    const ex = b.x - a.x,
      ez = b.z - a.z,
      n = ex * ex + ez * ez
    const t = max(0, min(1, ((own.x - a.x) * ex + (own.z - a.z) * ez) / n))
    const d = hypot(own.x - a.x - t * ex, own.z - a.z - t * ez)
    if (d < best - 1e-3) {
      best = d
      seg = i
      along = t * sqrt(n)
    }
  }
  const lengths = path.slice(1).map((p, i) => hypot(p.x - path[i].x, p.z - path[i].z))
  let left = lengths[seg] - along
  let limit = speed
  for (let i = seg + 1; i < path.length - 1; i++) {
    const a = path[i - 1],
      b = path[i],
      c = path[i + 1]
    const bend = abs(wrap(atan2(c.z - b.z, c.x - b.x) - atan2(b.z - a.z, b.x - a.x)))
    // Successive small bends act like an arc. Isolated ones are cut slightly.
    const radius = max(
      min(lengths[i - 1], lengths[i], 0.9) / max(1e-3, 2 * tan(min(1.4, bend) / 2)),
      0.08 / max(1e-4, 1 / cos(min(1.4, bend) / 2) - 1),
    )
    limit = min(limit, sqrt(accel * radius + 2 * accel * left))
    left += lengths[i]
  }
  const stop = min(gain * left, sqrt(exit * exit + 1.7 * accel * left))
  const v = min(limit, max(stop, exit))
  if (left < 0.3 && !exit) return approach(own, goal, pace)
  // Aim at a point ahead on the path.
  let ahead = 0.1 + 0.11 * hypot(own.vx, own.vz)
  let i = seg,
    s = along + ahead
  while (i < lengths.length - 1 && s > lengths[i]) s -= lengths[i++]
  s = min(s, lengths[i])
  ahead = s / lengths[i]
  const tx = path[i].x + (path[i + 1].x - path[i].x) * ahead,
    tz = path[i].z + (path[i + 1].z - path[i].z) * ahead
  const d = hypot(tx - own.x, tz - own.z) || 1
  return { vx: ((tx - own.x) / d) * v, vz: ((tz - own.z) / d) * v }
}
export function approach(own: XZ, goal: XZ, { speed, accel, gain = 8 }: Pace) {
  const dx = goal.x - own.x,
    dz = goal.z - own.z,
    d = hypot(dx, dz)
  if (d < 1e-6) return { vx: 0, vz: 0 }
  const v = min(speed, gain * d, sqrt(1.7 * accel * d))
  return { vx: (dx / d) * v, vz: (dz / d) * v }
}
export function spin(error: number, top: number, accel: number, gain = 9) {
  const e = wrap(error)
  return Math.sign(e) * min(top, gain * abs(e), sqrt(1.6 * accel * abs(e)))
}

// Rest-to-rest estimate used only to rank options.
export function driveTime(distance: number, turn: number, speed = 4.6, accel = 5.5) {
  const line =
    distance > (speed * speed) / accel
      ? distance / speed + speed / accel
      : 2 * sqrt(distance / accel)
  const rotate = abs(turn) / 6.5 + 0.25
  return max(line, rotate)
}

// Where a robot sits flush against each fixture.
export function reefDock(
  side: Alliance,
  face: { n: XZ; t: XZ; angle: number },
  lat: number,
  gap = 0,
): Pose {
  const c = REEFS[side]
  const r = REEF_FACE + design.half + gap
  const s = lat - design.planeX
  return {
    x: c.x + face.n.x * r + face.t.x * s,
    z: c.z + face.n.z * r + face.t.z * s,
    // The left side faces the Reef.
    yaw: wrap(face.angle - PI / 2),
  }
}
export function stationDock(side: Alliance, bay: 0 | 1, along: number, gap = 0): Pose {
  const s = STATIONS[side][bay]
  const r = design.nose + gap
  return {
    x: s.center.x + s.inward.x * r + s.along.x * along,
    z: s.center.z + s.inward.z * r + s.along.z * along,
    yaw: s.yaw,
  }
}
