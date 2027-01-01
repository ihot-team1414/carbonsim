import { stations, FIELD_MIN_Z, FIELD_MAX_Z, GRID, HIGH_X, FIELD_CENTER_X } from './fieldLayout'
import { BUMPER, DRIVE_ACCEL, PATH_ACCEL, type Pose, type Config } from './kinematics'
import { cable } from './terrain'
import { draw } from './variation'
import {
  createField,
  distanceXZ,
  driveSpline,
  expandBox,
  intersects,
  shortestPath,
  timedPath,
  type Point,
  type Box,
  type DriveSpline,
} from '../../shared/planning'
export type { DriveSpline } from '../../shared/planning'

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
const { boxClear, fieldClear, clearSegment, fitField } = createField(
  [HIGH_X, GRID, FIELD_MIN_Z, FIELD_MAX_Z],
  fixed,
)
export { fieldClear, clearSegment, fitField }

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
    const expanded = expandBox(box, r)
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
  const result = shortestPath(a, b, blocks, (x, z) => fieldClear(x, z, BUMPER))
  if (!result) return
  // Ease away from the divider before turning into a tight outside lane.
  for (const p of result.slice(1, -1)) {
    if (p[1] > 2.21 && p[1] < 2.3) p[1] = 2.16
    if (!narrow && p[1] > 3.2 && p[1] < 3.32) p[1] = 3.4
  }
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
  for (const obstacle of fixed) {
    const box = expandBox(obstacle, r + 0.13)
    if (intersects(a, a, box) || intersects(b, b, box)) blocks.push(expandBox(obstacle, r - 1e-6))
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
  const path = shortestPath(a, b, blocks, (x, z) => fieldClear(x, z, r))
  if (!path || path.length < 3) return
  let i = 1
  while (
    i + 1 < path.length &&
    distanceXZ(a, path[i]) < 0.16 &&
    clearSegment(...a, r, ...path[i + 1], r)
  )
    i++
  const [x, z] = path[i]
  return { x, z }
}

export function restoreLine(a: Pose, data: DriveSpline) {
  const { at, speed } = driveSpline(data.controls)
  const interpolate = (s: number): Pose => [a[0], a[1], a[2], ...at(s)]
  return { interpolate, speed, minTime: data.minTime, data }
}

// Coming off the deck any faster shakes a cone out of the wheels. At 1.3 m/s all of them
// stay in, at 1.45 m/s one in four. The cable bump is over too soon to matter.
export const rampSpeed = 1.2
/** Any faster, and the ramp throws the front of the robot up and it comes down on the
 *  guards or on somebody else. Multiplayer crosses at the same speed. */
export const crossingSpeed = 2.1
/** With a cone, over the covered cable. All of them stay in at 3.2 m/s, one in four at 3.8. */
export const bumpSpeed = 2.8
const rampLimit = (gentle: boolean) => (x: number, z: number) => {
  const beside = (half: number) => stations.some((s) => Math.abs(x - s.x) < half + 0.5)
  if (beside(stations[0].halfLength) && Math.abs(z - stations[0].z) < stations[0].halfWidth)
    return gentle ? rampSpeed : crossingSpeed
  if (gentle && beside(cable.halfWidth) && z > cable.minZ && z < cable.maxZ) return bumpSpeed
  return Infinity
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
  /** Carrying something that a ramp taken at speed would throw out. */
  gentle = false,
  /** Come in to the end from here, straight at a wall instead of along it. */
  runIn?: Point,
) {
  const from: Point = [a[3], a[4]],
    to: Point = [b[3], b[4]]
  const key =
    seed && !parked
      ? [...from, ...to, straight, choice, seed, gentle, ...(runIn ?? [])].join('/')
      : ''
  let line = key ? recentLines.get(key) : undefined
  if (!line) {
    line = selectLine(from, to, straight, choice, seed, parked, gentle, runIn)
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
  gentle = false,
  runIn?: Point,
) {
  const limit = rampLimit(gentle)
  const blocks: Box[] = []
  // The measured start can lie inside the extra turning allowance.
  // Leave an exit face there and check the actual rotated bumpers
  // along the resulting spline before accepting the change of bay.
  for (const { x, z, radius } of parked ?? []) {
    const distance = (p: Point) => Math.max(Math.abs(x - p[0]), Math.abs(z - p[1]))
    const r = Math.min(radius + BUMPER + 0.08, distance(from), distance(to))
    blocks.push([x - r, x + r, z - r, z + r])
  }
  function guideFor(...rest: [Box[], number, number?]) {
    const path = corridor(from, runIn ?? to, ...rest)
    if (path && runIn) path.push(to)
    return path
  }
  const pts = guideFor(blocks, choice)
  if (!pts) throw new UnreachableRoute('The divider blocks this route.')
  const distance = distanceXZ(from, to)
  // A short straight drive needs no spline, unless it has to slow down for a ramp.
  const ramp = Array.from({ length: 21 }, (_, i) => i / 20).some((u) =>
    Number.isFinite(limit(from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u)),
  )
  if (pts.length === 2 && !ramp && (straight || distance < 5)) return
  // A blocker in front of the loading-zone entrance can require a
  // tight bend around two bumper corners. Dense controls keep the
  // rounded spline on its side of both corners. Time it at full load.
  const tight = parked?.some((b) => b.x > entranceX)
  const reference = timeLine(pts, blocks, 0, 1, 100, tight ? 0.08 : 0.32, limit)
  if (parked || !seed || distance < 3) return reference

  // Compare the actual curvature-limited times. The shortest polyline can
  // lose a race when it needs a tight turn to reach the scoring column.
  const candidates: (typeof reference)[] = []
  const budget = reference.minTime * 1.045
  const atPace = (p: typeof reference) => p.crossing >= 2.8
  function consider(guide: Point[], obstacles: Box[], scale = 1) {
    let path = timeLine(guide, obstacles, seed, scale, 100, 0.32, limit)
    // Give a close alternative a second pass if every crossing so far
    // requires heavy braking. Admit it only if it then meets both targets.
    const over = path.minTime > budget
    if (over && (choice || path.minTime > budget * 1.05 || candidates.some(atPace))) return
    if (over || !atPace(path)) {
      const wider = timeLine(guide, obstacles, seed, scale, 500, 0.32, limit)
      if (wider.minTime <= path.minTime && wider.crossing > path.crossing) path = wider
    }
    if (path.minTime <= budget && (!over || atPace(path))) candidates.push(path)
  }
  const open = gentle ? [2, 3] : [2, 3, 4]
  const lanes = !choice && canChooseLane(from[0], to[0]) ? open : [choice]
  for (const lane of lanes) {
    // When cutting diagonally onto a ramp, allow for the rotating corner
    // of the bumper as the time spline rounds the end of a guard.
    const ramp = lane === 4 || lane === 1
    if (lane === choice && !ramp) {
      consider(pts, blocks)
      continue
    }
    const obstacles: Box[] = []
    const guide = guideFor(obstacles, lane, ramp ? 0.78 : 0.68)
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
function timeLine(
  pts: Point[],
  blocks: Box[],
  seed: number,
  scale = 1,
  passes = 100,
  spacing = 0.32,
  speedLimit?: (x: number, z: number) => number,
) {
  const corner = BUMPER * (Math.SQRT2 - 1)
  // Leave 1–9 cm inside the cable-side wall even at maximum yaw.
  const cableMargin = seed ? corner + 0.01 + 0.08 * draw(seed, 84) : 0
  const bow = seed ? 2 * draw(seed, 82) - 1 : 0
  const skew = seed ? (2 * draw(seed, 83) - 1) * 0.05 : 0
  const radius = BUMPER - 1e-6
  return timedPath(pts, blocks, {
    maxSpeed: 4.62,
    speedLimit,
    acceleration: PATH_ACCEL,
    forwardAcceleration: (speed) => (4.86 - speed) * 3.85,
    splineAcceleration: DRIVE_ACCEL - 0.02,
    accelerationCheck: seed ? 'knot' : 'interval',
    spacing,
    passes,
    tension: seed ? 0.012 + 0.086 * draw(seed, 81) : 0.08,
    // Release the turning margin over six controls for a flush dock.
    bounds(i, n) {
      const turn = seed ? Math.min(1, i / 6, (n - i) / 6) : 0
      const r = BUMPER + corner * turn
      const cable = BUMPER + cableMargin * turn
      return [HIGH_X + Math.max(0.451, r), GRID - r, FIELD_MIN_Z + cable, FIELD_MAX_Z - r]
    },
    // A cubic bow varies the departure and approach angles together.
    offset: seed
      ? (u, distance) => {
          const bend = bow * Math.min(0.087, 0.012 * distance)
          return 4 * u * (1 - u) * (bend + skew * (2 * u - 1)) * scale
        }
      : undefined,
    // Compare pace over the same seven metres as the crossing benchmark.
    measureSpeed: seed
      ? (x, _z, time, finish) => time > 0.8 && time < finish - 0.8 && x >= -9.5 && x <= -2.5
      : undefined,
    // Motion checks the larger projected bumper at the selected yaw.
    spanClear: seed
      ? (x0, x1, z0, z1) => boxClear(x0 - radius, x1 + radius, z0 - radius, z1 + radius)
      : undefined,
  })
}
