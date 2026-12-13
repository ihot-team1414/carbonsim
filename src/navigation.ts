import { stations, FIELD_MIN_Z, FIELD_MAX_Z, GRID, HIGH_X, FIELD_CENTER_X } from './fieldLayout'
import { BUMPER, DRIVE_ACCEL, PATH_ACCEL, type Pose, type Config } from './kinematics'
import { draw } from './variation'

type Point = [number, number]
type Box = [number, number, number, number]
// Half-width of an observed bumper projected onto the field axes.
// This affects the proposed route, never the field physics.
export type Parked = { x: number; z: number; radius: number }
export class UnreachableRoute extends Error {}
// Keep the scoring and loading lanes on opposite sides of the 2023 barriers.
// Calibration prefers flat carpet. A seeded drive can also time a ramp crossing.
const mirror = (x: number) => 2 * FIELD_CENTER_X - x
export const otherGrid = mirror(GRID)
const entranceX = mirror(-0.411)
const dividers: Box[] = [
  [-0.411, GRID, 2.739, 2.752],
  [mirror(GRID), entranceX, 2.739, 2.752],
]
const scoringBay: Box = [HIGH_X, otherGrid, -3, 2.74]
const fixed: Box[] = [...dividers, scoringBay]
// A mirrored recording can visit the opposite loading lane above the
// divider. 1414 itself keeps its original scoring-plane limit.
export const oppositeBay: Readonly<Box> = [GRID, mirror(HIGH_X), scoringBay[2], scoringBay[3]]
export function replayClear(x: number, z: number, radius: number) {
  return fieldClear(Math.min(x, mirror(x)), z, radius)
}
const decks: Box[] = stations.map((s) => [
  s.x - s.halfLength,
  s.x + s.halfLength,
  s.z - s.halfWidth,
  s.z + s.halfWidth,
])
// A chassis may climb either ramp, but may not drive sideways through
// the two clear polycarbonate guards. Keep them even for a start on deck.
for (const s of stations)
  for (const side of [-1, 1]) {
    const z = s.z + side * (s.halfWidth - 0.003175)
    fixed.push([s.x - s.guardHalfLength, s.x + s.guardHalfLength, z - 0.003175, z + 0.003175])
  }
// The planner reserves an envelope. Static contacts use these same boxes
// with the measured orientation of each bumper.
export const fieldBarriers: readonly Readonly<Box>[] = fixed
function boxClear(x0: number, x1: number, z0: number, z1: number) {
  if (x0 < HIGH_X || x1 > GRID || z0 < FIELD_MIN_Z || z1 > FIELD_MAX_Z) return false
  return !fixed.some(([a, b, c, d]) => x1 > a && x0 < b && z1 > c && z0 < d)
}
export function fieldClear(x: number, z: number, r: number) {
  const e = r - 1e-6
  return boxClear(x - e, x + e, z - e, z + e)
}
// Intersect the four moving sides of the bumper envelope with each
// divider. The centre and projection both change through a swerve turn.
export function clearSegment(x: number, z: number, r: number, u: number, v: number, s: number) {
  for (const [a, b, c, d] of fixed) {
    if (
      (x + r <= a && u + s <= a) ||
      (x - r >= b && u - s >= b) ||
      (z + r <= c && v + s <= c) ||
      (z - r >= d && v - s >= d)
    )
      continue
    let lo = 0,
      hi = 1
    for (let i = 0; i < 4; i++) {
      const p = i === 0 ? x + r - a : i === 1 ? b - x + r : i === 2 ? z + r - c : d - z + r
      const q = i === 0 ? u + s - a : i === 1 ? b - u + s : i === 2 ? v + s - c : d - v + s
      if (p <= 0) lo = Math.max(lo, p / (p - q))
      else if (q <= 0) hi = Math.min(hi, p / (p - q))
    }
    if (lo < hi) return false
  }
  return true
}
// Nearest valid centre for a swerve chassis beside a wall or rail.
export function fitField(p: { x: number; z: number }, r: number) {
  p.x = Math.max(HIGH_X + r, Math.min(GRID - r, p.x))
  p.z = Math.max(FIELD_MIN_Z + r, Math.min(FIELD_MAX_Z - r, p.z))
  const { x, z } = p
  let moved = false
  for (const [a, b, c, d] of fixed) {
    if (p.x <= a - r || p.x >= b + r || p.z <= c - r || p.z >= d + r) continue
    moved = true
    // Round an outside corner by distributing corrections across both
    // faces. A hard nearest-face switch can jump across the corner.
    const u = Math.min(p.x - a + r, b + r - p.x),
      v = Math.min(p.z - c + r, d + r - p.z)
    const wx = Math.min(1, Math.exp((v - u) * 22)),
      wz = Math.min(1, Math.exp((u - v) * 22))
    const dist = Math.min(u, v)
    p.x += (p.x < (a + b) / 2 ? -1 : 1) * dist * wx
    p.z += (p.z < (c + d) / 2 ? -1 : 1) * dist * wz
  }
  // A corner correction can push us through an adjacent wall. This
  // also happens to camera predictions that coast into the loading
  // station. In that case find the nearest jointly feasible face or corner.
  if (!moved || fieldClear(p.x, p.z, r)) return
  const xs = [x, HIGH_X + r, GRID - r]
  const zs = [z, FIELD_MIN_Z + r, FIELD_MAX_Z - r]
  for (const [a, b, c, d] of fixed) {
    xs.push(a - r, b + r)
    zs.push(c - r, d + r)
  }
  let best = Infinity
  for (const u of xs)
    for (const v of zs) {
      const distance = (x - u) ** 2 + (z - v) ** 2
      if (distance >= best || !fieldClear(u, v, r)) continue
      best = distance
      p.x = u
      p.z = v
    }
}
const length = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
function intersects(p: Point, q: Point, box: Box) {
  let lo = 0,
    hi = 1
  for (let k = 0; k < 2; k++) {
    const diff = q[k] - p[k],
      a = box[2 * k] + 1e-7,
      b = box[2 * k + 1] - 1e-7
    if (Math.abs(diff) < 1e-8) {
      if (p[k] <= a || p[k] >= b) return false
    } else {
      const u = (a - p[k]) / diff,
        v = (b - p[k]) / diff
      lo = Math.max(lo, Math.min(u, v))
      hi = Math.min(hi, Math.max(u, v))
    }
  }
  return lo < hi
}
// Only commit to a side of the station while both approaches are still open.
// A robot already alongside a guard must finish that passage before it can turn.
function canChooseLane(fromX: number, toX: number) {
  const { x, halfLength } = stations[0]
  return (
    Math.min(fromX, toX) < x - halfLength - 0.65 && Math.max(fromX, toX) > x + halfLength + 0.65
  )
}
export function preferredLane(fromX: number, toX: number, passage: Config['passage']) {
  if (!canChooseLane(fromX, toX)) return 0
  return passage === 'bump' ? 2 : passage === 'clear' ? 3 : passage === 'station' ? 4 : 0
}

// Visibility graph on the corners of the inflated obstacles. Endpoints
// already aboard a station may drive off it. Walls are never optional.
function corridor(a: Point, b: Point, blocks: Box[], choice: number, guardRadius = 0.68) {
  const narrow = blocks.length > 0
  const barriers = choice === 1 || choice === 4 ? [...fixed] : [...fixed, ...decks]
  if (choice === 4) {
    // The side guards leave a straight channel between the two ramps.
    // Close the lateral passages only in the search graph, never in Live.
    const s = stations[0]
    for (const sign of [-1, 1]) {
      const edge = s.z + sign * s.halfWidth
      barriers.push([
        s.x - 0.62,
        s.x + 0.62,
        sign < 0 ? FIELD_MIN_Z : edge,
        sign < 0 ? edge : FIELD_MAX_Z,
      ])
    }
  }
  if (choice === 2 || choice === 3) {
    const s = stations[0]
    // Close one passage in the visibility graph to expose a different
    // homotopy around the blue charge station. Leave pickup unchanged.
    barriers.push([s.x - 0.1, s.x + 0.1, choice === 2 ? 0 : -3, choice === 2 ? 5.3 : 0])
  }
  for (const box of barriers) {
    const [x, y, z, w] = box
    const deck = decks.includes(box)
    // An occupied chute can leave just enough room alongside the
    // divider for a squared-up swerve. The motion solve checks the
    // actual turning envelope on both the approach and departure.
    const r = deck
      ? 0.65
      : w - z < 0.008
        ? guardRadius
        : narrow && dividers.includes(box)
          ? BUMPER + 0.04
          : 0.61
    const expanded: Box = [x - r, y + r, z - r, w + r]
    if (intersects(a, a, expanded) || intersects(b, b, expanded)) {
      if (deck) continue
      // A shove can leave a legal bumper pose inside the extra turning
      // allowance at either end of a guard. Open only the face that
      // separates the measured chassis from the actual obstacle.
      const limits: Box = [x - 0.78, y + 0.78, z - r, w + r]
      for (const p of [a, b]) {
        if (!intersects(p, p, expanded)) continue
        const [u, v] = p
        if (Math.max(x - u, u - y) > Math.max(z - v, v - w)) {
          if (u < x) limits[0] = Math.max(limits[0], u)
          else limits[1] = Math.min(limits[1], u)
        } else {
          if (v < z) limits[2] = Math.max(limits[2], v)
          else limits[3] = Math.min(limits[3], v)
        }
      }
      blocks.push(limits)
    } else blocks.push(expanded)
  }
  const result = shortest(a, b, blocks, BUMPER)
  if (!result) return
  // Ease away from the divider before turning into a tight outside lane.
  for (const p of result.slice(1, -1)) {
    if (p[1] > 2.21 && p[1] < 2.3) p[1] = 2.16
    if (!narrow && p[1] > 3.2 && p[1] < 3.32) p[1] = 3.4
  }
  return result
}

function shortest(a: Point, b: Point, blocks: Box[], radius: number) {
  const visible = (u: Point, v: Point) => blocks.every((o) => !intersects(u, v, o))
  if (visible(a, b)) return [a, b]
  const pts: Point[] = [a, b]
  for (const [x, y, z, w] of blocks)
    for (const i of [x, y])
      for (const j of [z, w]) {
        const p: Point = [i, j]
        if (fieldClear(i, j, radius) && visible(p, p)) pts.push(p)
      }
  const dist = pts.map(() => Infinity),
    prev = pts.map(() => -1),
    todo = new Set(pts.keys())
  dist[0] = 0
  while (todo.size) {
    let i = -1
    for (const k of todo) if (i < 0 || dist[k] < dist[i]) i = k
    if (i === 1 || dist[i] === Infinity) break
    todo.delete(i)
    for (const j of todo) {
      const d = dist[i] + length(pts[i], pts[j])
      if (d < dist[j] && visible(pts[i], pts[j])) {
        dist[j] = d
        prev[j] = i
      }
    }
  }
  if (prev[1] === -1) return
  const result: Point[] = []
  for (let j = 1; j >= 0; j = prev[j]) result.unshift(pts[j])
  return result
}

// A shove may pin us between a stationary robot and a divider. Use the
// field visibility graph again, this time including the observed blockers.
// Leave room to round each corner, narrowing the envelope at a close start.
export function recoveryPath(
  a: Point,
  b: Point,
  r: number,
  obstacles: Parked[],
  aroundGuard = false,
) {
  const blocks: Box[] = []
  for (const [x, y, z, w] of fixed) {
    const d = r + 0.13
    const box: Box = [x - d, y + d, z - d, w + d]
    const limit = r - 1e-6
    if (intersects(a, a, box) || intersects(b, b, box))
      blocks.push([x - limit, y + limit, z - limit, w + limit])
    else blocks.push(box)
  }
  let blocked = false
  for (const { x, z, radius } of obstacles) {
    const d = radius + r + 0.14
    const box: Box = [x - d, x + d, z - d, z + d]
    if (intersects(a, a, box)) {
      // The estimated face can be a few cm inside the physical bumper.
      // Permit tangential and separating movement from the measured pose.
      if (Math.abs(a[0] - x) > Math.abs(a[1] - z)) box[a[0] < x ? 0 : 1] = a[0]
      else box[a[1] < z ? 2 : 3] = a[1]
    }
    if (intersects(a, b, box)) blocked = true
    blocks.push(box)
  }
  if (!blocked && !aroundGuard) return
  const path = shortest(a, b, blocks, r)
  if (!path || path.length < 3) return
  let i = 1
  while (
    i + 1 < path.length &&
    length(a, path[i]) < 0.16 &&
    clearSegment(...a, r, ...path[i + 1], r)
  )
    i++
  const [x, z] = path[i]
  return { x, z }
}

// A cubic lateral guide sets the departure and approach angles together.
// Its bow chooses a side of the open carpet. Skew moves the apex earlier
// or later. Limit the bow on short runs, where the same angle costs more
// lateral acceleration. Neither end moves, and no interior point is fixed.
function racingLine(controls: Point[], seed: number, scale: number) {
  const n = controls.length - 1
  const dx = controls[n][0] - controls[0][0],
    dz = controls[n][1] - controls[0][1]
  const bow = (2 * draw(seed, 82) - 1) * Math.min(0.087, 0.012 * Math.hypot(dx, dz))
  const skew = (2 * draw(seed, 83) - 1) * 0.05
  for (let i = 1; i < n; i++) {
    const u = i / n
    const offset = 4 * u * (1 - u) * (bow + skew * (2 * u - 1)) * scale
    controls[i][0] -= offset * dz
    controls[i][1] += offset * dx
  }
}

// Fair the whole visibility route before timing it. Only the two contact
// poses are interpolated. Other vertices specify which side of an obstacle
// to pass on, never a waypoint velocity.
function fairRoute(
  pts: Point[],
  blocks: Box[],
  seed: number,
  scale: number,
  passes: number,
  spacing: number,
) {
  const controls: Point[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1],
      b = pts[i],
      n = Math.ceil(length(a, b) / spacing)
    for (let j = 1; j <= n; j++)
      controls.push([a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n])
  }
  // Give each control a convex set on the chosen side of each block.
  // A diagonal separating plane lets it move outward around a corner.
  const n = controls.length - 1
  const corner = BUMPER * (Math.SQRT2 - 1)
  // Pick a line 1–9 cm inside the cable-side wall even at maximum yaw.
  // Hugging that wall more closely can force the robot to turn in place.
  const cableMargin = seed ? corner + 0.01 + 0.08 * draw(seed, 84) : 0
  const planes = controls.map(([x, z], i) => {
    const bounds: Array<[number, number, number]> = []
    for (const [x0, x1, z0, z1] of blocks) {
      const px = Math.max(x0, Math.min(x, x1)),
        pz = Math.max(z0, Math.min(z, z1))
      let dx = x - px,
        dz = z - pz
      const norm = Math.hypot(dx, dz)
      if (norm > 1e-6) {
        dx /= norm
        dz /= norm
      } else {
        const min = Math.min(x - x0, x1 - x, z - z0, z1 - z)
        if (min === x - x0) dx = -1
        else if (min === x1 - x) dx = 1
        else dz = min === z - z0 ? -1 : 1
      }
      bounds.push([dx, dz, dx * px + dz * pz])
    }
    // Leave room to rotate on the run. Release this margin over the
    // last six controls at either end for docking flush with the wall.
    const turn = seed ? Math.min(1, i / 6, (n - i) / 6) : 0
    return { bounds, radius: BUMPER + corner * turn, cable: BUMPER + cableMargin * turn }
  })
  // Choose separating planes from the visible route before varying the
  // line, so even a wide entry stays on the requested side of each rail.
  if (seed) racingLine(controls, seed, scale)
  // Projected Gauss-Seidel on sum ||P[i-1]-2P[i]+P[i+1]||².
  // Less tension favors a wider radius over taking the shortest corner.
  const tension = seed ? 0.012 + 0.086 * draw(seed, 81) : 0.08
  for (let k = 0; k < passes && (pts.length > 2 || seed); k++) {
    for (let j = 1; j < n; j++) {
      const i = k % 2 ? j : n - j
      const a = controls[i - 1],
        b = controls[i + 1],
        p = controls[i]
      const left = i > 1 ? 1 : 0,
        right = i < n - 1 ? 1 : 0
      for (let d = 0; d < 2; d++)
        p[d] =
          ((2 + tension + 2 * left) * a[d] +
            (2 + tension + 2 * right) * b[d] -
            (left ? controls[i - 2][d] : 0) -
            (right ? controls[i + 2][d] : 0)) /
          (4 + 2 * tension + left + right)
      const { radius: r, cable, bounds } = planes[i]
      p[0] = Math.max(HIGH_X + Math.max(0.451, r), Math.min(GRID - r, p[0]))
      p[1] = Math.max(FIELD_MIN_Z + cable, Math.min(FIELD_MAX_Z - r, p[1]))
      for (const [x, z, c] of bounds) {
        const miss = c - p[0] * x - p[1] * z
        if (miss > 0) {
          p[0] += miss * x
          p[1] += miss * z
        }
      }
    }
  }
  // Uniform cubic B-spline with a linear extension at both boundaries.
  const ghost = (p: Point, q: Point): Point => [2 * p[0] - q[0], 2 * p[1] - q[1]]
  controls.unshift(ghost(controls[0], controls[1]))
  controls.push(ghost(controls[n + 1], controls[n]))
  const nodes: { x: number; z: number; v: number; d: number; time: number; curvature: number }[] =
    []
  for (let i = 0; i < n; i++) {
    const [[a, b], [c, d], [e, f], [g, h]] = controls.slice(i, i + 4)
    const steps = Math.max(5, Math.ceil(Math.hypot(e - c, f - d) / 0.035))
    for (let j = i ? 1 : 0; j <= steps; j++) {
      const u = j / steps,
        v = 1 - u
      const x =
        c + ((a - c) * v ** 3 + (e - c) * (4 - 6 * v * v + 3 * v ** 3) + (g - c) * u ** 3) / 6
      const z =
        d + ((b - d) * v ** 3 + (f - d) * (4 - 6 * v * v + 3 * v ** 3) + (h - d) * u ** 3) / 6
      const dx = 0.5 * ((c - a) * v * v + (e - c) * (1 + 2 * u * v) + (g - e) * u * u)
      const dz = 0.5 * ((d - b) * v * v + (f - d) * (1 + 2 * u * v) + (h - f) * u * u)
      const ddx = (a - 2 * c + e) * v + (c - 2 * e + g) * u
      const ddz = (b - 2 * d + f) * v + (d - 2 * f + h) * u
      const curvature = Math.abs(dx * ddz - dz * ddx) / Math.max(1e-9, Math.hypot(dx, dz) ** 3)
      const prev = nodes.at(-1)
      const dist = prev ? Math.hypot(x - prev.x, z - prev.z) : 0
      if (prev && dist < 1e-8) continue
      nodes.push({ x, z, v: 0, d: dist, time: 0, curvature })
    }
  }
  return nodes
}

// A worker can transfer the actual cubic controls rather than a sampled
// polyline. Use the same basis for both playback and the acceleration check.
export type DriveSpline = { controls: Point[]; minTime: number }
function spline(controls: Point[]) {
  const count = controls.length - 3
  function at(s: number, derivative = false): Point {
    // The end controls are repeated. Averaging an identical coordinate
    // can still move it by one ulp and break exact replay at a handoff.
    if (!derivative && (s === 0 || s === 1)) return controls[s === 0 ? 0 : count + 2]
    const i = Math.min(count - 1, Math.floor(count * s)),
      u = count * s - i,
      v = 1 - u
    const h = derivative
      ? [-3 * v * v, -12 * u + 9 * u * u, 12 * v - 9 * v * v, 3 * u * u]
      : [v ** 3, 4 - 6 * u * u + 3 * u ** 3, 4 - 6 * v * v + 3 * v ** 3, u ** 3]
    let x = 0,
      z = 0
    for (let k = 0; k < 4; k++) {
      x += h[k] * controls[i + k][0]
      z += h[k] * controls[i + k][1]
    }
    return [x / 6, z / 6]
  }
  const speed = (s: number) => Math.hypot(...at(s, true)) * count
  return { at, speed }
}
export function restoreLine(a: Pose, data: DriveSpline) {
  const { at, speed } = spline(data.controls)
  const interpolate = (s: number): Pose => [a[0], a[1], a[2], ...at(s)]
  return { interpolate, speed, minTime: data.minTime, data }
}

// A traffic search can time the same drive repeatedly with different
// forecasts and arm moves. Reuse only the static field spline. The caller
// still solves the heading, avoidance and motor loads on every attempt.
const recentLines = new Map<string, ReturnType<typeof timedPath>>()
export function lanePath(
  a: Pose,
  b: Pose,
  straight = false,
  choice = 0,
  seed = 0,
  parked?: Parked[],
) {
  const from: Point = [a[3], a[4]],
    to: Point = [b[3], b[4]]
  const key = seed && !parked ? [...from, ...to, straight, choice, seed].join('/') : ''
  let line = key ? recentLines.get(key) : undefined
  if (!line) {
    line = selectLine(from, to, straight, choice, seed, parked)
    if (!line) return
    if (key) {
      if (recentLines.size >= 32) recentLines.delete(recentLines.keys().next().value!)
      recentLines.set(key, line)
    }
  }
  const { at, speed, minTime, controls } = line
  const interpolate = (s: number): Pose => [a[0], a[1], a[2], ...at(s)]
  return { interpolate, speed, minTime, data: { controls, minTime } }
}

function selectLine(
  from: Point,
  to: Point,
  straight: boolean,
  choice: number,
  seed: number,
  parked?: Parked[],
) {
  const blocks: Box[] = []
  // The measured start can lie inside the extra turning allowance.
  // Leave an exit face there and check the actual rotated bumpers
  // along the resulting spline before accepting the change of bay.
  for (const { x, z, radius } of parked ?? []) {
    const distance = (p: Point) => Math.max(Math.abs(x - p[0]), Math.abs(z - p[1]))
    const r = Math.min(radius + BUMPER + 0.08, distance(from), distance(to))
    blocks.push([x - r, x + r, z - r, z + r])
  }
  const pts = corridor(from, to, blocks, choice)
  if (!pts) throw new UnreachableRoute('The divider blocks this route.')
  const distance = length(from, to)
  if (pts.length === 2 && (straight || distance < 5)) return
  // A blocker in front of the loading-zone entrance can require a
  // tight bend around two bumper corners. Dense controls keep the
  // rounded spline on its side of both corners. Time it at full load.
  const tight = parked?.some((b) => b.x > entranceX)
  const reference = timedPath(pts, blocks, 0, 1, 100, tight ? 0.08 : 0.32)
  if (parked || !seed || distance < 3) return reference

  // Compare the actual curvature-limited times. The shortest polyline can
  // lose a race when it needs a tight turn to reach the scoring column.
  const candidates: (typeof reference)[] = []
  const budget = reference.minTime * 1.045
  const atPace = (p: typeof reference) => p.crossing >= 2.8
  function consider(guide: Point[], obstacles: Box[], scale = 1) {
    let path = timedPath(guide, obstacles, seed, scale)
    // Give a close alternative a second pass if every crossing so far
    // requires heavy braking. Admit it only if it then meets both targets.
    const over = path.minTime > budget
    if (over && (choice || path.minTime > budget * 1.05 || candidates.some(atPace))) return
    if (over || !atPace(path)) {
      const wider = timedPath(guide, obstacles, seed, scale, 500)
      if (wider.minTime <= path.minTime && wider.crossing > path.crossing) path = wider
    }
    if (path.minTime <= budget && (!over || atPace(path))) candidates.push(path)
  }
  const lanes = !choice && canChooseLane(from[0], to[0]) ? [2, 3, 4] : [choice]
  for (const lane of lanes) {
    // When cutting diagonally onto a ramp, allow for the rotating corner
    // of the bumper as the time spline rounds the end of a guard.
    const ramp = lane === 4 || lane === 1
    if (lane === choice && !ramp) {
      consider(pts, blocks)
      continue
    }
    const obstacles: Box[] = []
    const guide = corridor(from, to, obstacles, lane, ramp ? 0.78 : 0.68)
    if (guide) consider(guide, obstacles)
  }
  // Tighten an expensive entry before falling back to the calibrated line.
  if (!candidates.length) consider(pts, blocks, 0.45)
  if (!candidates.length) return reference
  const fastest = Math.min(...candidates.map((p) => p.minTime))
  const close = candidates.filter((p) => p.minTime <= 1.11 * fastest)
  const quick = close.filter(atPace)
  const options = quick.length ? quick : close
  return options[Math.floor(draw(seed, 85) * options.length)]
}

// The 2023 Einstein uninterrupted crossings peak at 4.33 m/s (median)
// and 4.78 m/s (90th percentile). Leave module speed for steering.
// Budget acceleration as a vector. v² k is the normal component, leaving
// sqrt(a² - (v² k)²) to speed up or slow down. A turn carries full speed
// whenever its radius permits it. A tight bend uses the available traction.
function timedPath(pts: Point[], blocks: Box[], seed = 0, scale = 1, passes = 100, spacing = 0.32) {
  const dt = 0.02,
    acc = PATH_ACCEL,
    splineLimit = DRIVE_ACCEL - 0.02
  const nodes = fairRoute(pts, blocks, seed, scale, passes, spacing)
  for (const k of nodes) k.v = Math.min(4.62, Math.sqrt((0.94 * acc) / Math.max(1e-7, k.curvature)))
  nodes[0].v = nodes.at(-1)!.v = 0
  function advance(i: number, j: number) {
    const p = nodes[i],
      q = nodes[j],
      ds = nodes[Math.max(i, j)].d
    const normal = Math.min(acc, p.curvature * p.v * p.v)
    // The loaded drive loses motor torque as back EMF increases.
    // Taper the last part of acceleration instead of stretching the whole leg.
    const tangent = Math.min(
      Math.sqrt(Math.max(0, acc * acc - normal * normal)),
      j > i ? Math.max(0, (4.86 - p.v) * 3.85) : Infinity,
    )
    q.v = Math.min(q.v, Math.sqrt(p.v * p.v + 2 * tangent * ds))
  }
  for (let i = 1; i < nodes.length; i++) advance(i - 1, i)
  for (let i = nodes.length - 2; i >= 0; i--) advance(i + 1, i)
  for (let i = 1; i < nodes.length; i++)
    nodes[i].time =
      nodes[i - 1].time + (2 * nodes[i].d) / Math.max(0.01, nodes[i].v + nodes[i - 1].v)
  // Use the same seven-metre band as the pace benchmark. A nearby thrown
  // cube can put either launch or braking inside that band.
  let crossing = Infinity
  const finish = nodes.at(-1)!.time
  if (seed)
    for (const q of nodes)
      if (q.time > 0.8 && q.time < finish - 0.8 && q.x >= -9.5 && q.x <= -2.5)
        crossing = Math.min(crossing, q.v)
  const samples: Point[] = []
  let j = 1
  const ticks = Math.ceil(finish / dt)
  for (let i = 0; i <= ticks; i++) {
    const t = i * dt
    while (j < nodes.length - 1 && nodes[j].time < t) j++
    const p = nodes[j - 1],
      q = nodes[j],
      s = Math.min(1, (t - p.time) / Math.max(1e-9, q.time - p.time))
    const u = (s * (2 * p.v + (q.v - p.v) * s)) / Math.max(0.01, p.v + q.v)
    samples.push(i === ticks ? pts.at(-1)! : [p.x + (q.x - p.x) * u, p.z + (q.z - p.z) * u])
  }
  // Average 140 ms of motion at each knot. Longer windows also pad
  // both ends with rest, postponing launch and starting braking early.
  // The constrained acceleration pass below smooths the remaining jerk.
  const radius = 3
  const controls: Point[] = []
  for (let i = -radius - 2; i <= ticks + radius + 2; i++) {
    if (i <= -radius || i >= ticks + radius) {
      controls.push(i < 0 ? pts[0] : pts.at(-1)!)
      continue
    }
    let x = 0,
      z = 0
    for (let k = -radius; k <= radius; k++) {
      const q = samples[Math.max(0, Math.min(ticks, i + k))]
      x += q[0]
      z += q[1]
    }
    controls.push([x / (2 * radius + 1), z / (2 * radius + 1)])
  }
  // Minimize squared acceleration on the *time* spline as well as
  // bending in space. At a uniform cubic knot a = (P- - 2P + P+)/dt².
  // Alternating coordinate minimization of sum |a|² with a tracking
  // penalty keeps the optimized positions within 2 mm of the timed path.
  // Fix both ends, including the zero-speed and zero-acceleration controls.
  const tracking = controls.map(([x, z]): Point => [x, z])
  for (let iter = 0; iter < 24; iter++)
    for (let j = 5; j < controls.length - 5; j++) {
      const i = iter % 2 ? controls.length - 1 - j : j
      for (let d = 0; d < 2; d++) {
        const target = tracking[i][d]
        const x =
          (4 * (controls[i - 1][d] + controls[i + 1][d]) -
            controls[i - 2][d] -
            controls[i + 2][d] +
            0.04 * target) /
          6.04
        controls[i][d] = Math.max(target - 0.0014, Math.min(target + 0.0014, x))
      }
    }
  const count = controls.length - 3
  const { at, speed } = spline(controls)
  let minTime = count * dt
  for (let i = 0; i < count; i++) {
    // Every point on a cubic span lies inside its four controls' convex
    // hull. Check the enclosing box after the final smoothing pass, too.
    // Motion checks the larger projected bumper at the selected yaw.
    if (seed) {
      const a = controls[i],
        b = controls[i + 1],
        c = controls[i + 2],
        d = controls[i + 3]
      const r = BUMPER - 1e-6
      if (
        !boxClear(
          Math.min(a[0], b[0], c[0], d[0]) - r,
          Math.max(a[0], b[0], c[0], d[0]) + r,
          Math.min(a[1], b[1], c[1], d[1]) - r,
          Math.max(a[1], b[1], c[1], d[1]) + r,
        )
      ) {
        minTime = Infinity
        break
      }
      // Acceleration is linear on each cubic span, so the maximum
      // magnitude occurs at a knot. The final knot is fixed at rest.
      const accel = Math.hypot(a[0] - 2 * b[0] + c[0], a[1] - 2 * b[1] + c[1])
      minTime = Math.max(minTime, count * Math.sqrt(accel / splineLimit))
      continue
    }
    const [x, z] = at(i / count, true),
      [u, v] = at((i + 1) / count, true)
    minTime = Math.max(minTime, count * Math.sqrt(Math.hypot(x - u, z - v) / splineLimit))
  }
  return { at, speed, minTime, crossing, controls }
}
