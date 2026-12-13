import { CHUTE_OVERHANG, createCapture } from './capture'
import { CHUTE_PITCH, coneFeed, frontContact, timeToSeat } from './coneFeed'
export { CHUTE_PITCH, CHUTE_SLIDE } from './coneFeed'
import { throwFor, turnPrintFrame, type DeflectedThrow } from './cubeThrow'
import { core as cubeCore, radius as cubeRadius } from './cubeTumble'
import { intercept } from './intercept'
import { chuteSkew, draw, offset } from './variation'
import { outfeed, releaseMotion } from './pieceMotion'
import { CUBE_ENTRY, CUBE_STOP, FLOOR_CUBE_INTAKE, SHELF_CLEARANCE } from './intake'
import { rollerTravel } from './rollerDraw'
import { joinDrive } from './handoff'
import { clearExit } from './fieldContact'
import { approachPhase, BUMPER_EXIT_SPEED } from './approach'
export { BUMPER_EXIT_SPEED, EXTEND_SPEED } from './approach'
import {
  thrown,
  type Config,
  type Pose,
  type Piece,
  type PrintFrame,
  H,
  HAND,
  BUMPER,
  DRIVE_ACCEL,
  STEP,
  RAD,
  clamp,
  names,
  limits,
  jointTime,
  grip,
  ROLLER_RADIUS,
  CONE_REACH,
  FEED,
  feedLength,
  objectRoll,
  cubeExtent,
  fk,
  ik,
  lerp,
  smooth,
  extent,
  frontViolation,
  folded,
  inside,
} from './kinematics'
export * from './kinematics'
const { hypot, cos, sin, atan2, abs, max, min } = Math
import {
  fieldClear,
  fitField,
  lanePath,
  preferredLane,
  restoreLine,
  type DriveSpline,
  type Parked,
} from './navigation'
import {
  GRID,
  HIGH_X,
  HIGH_Z,
  LOW_X,
  LOW_Z,
  FIELD_CENTER_X,
  FIELD_MAX_Z,
  FIELD_MIN_Z,
} from './fieldLayout'
export { GRID, HIGH_X, HIGH_Z, LOW_X, LOW_Z }
import { retime, dynamics, rollerMotor, swerve, weights } from './physics'
// Leave clearance at the two walls beside the sliding shelves. Both
// reference points stay on the shelf and inside the polycarbonate dividers.
export const STATION_X = HIGH_X + 0.962
export const CONE_Z = HIGH_Z + 0.098,
  CUBE_Z = HIGH_Z + 1.594,
  CHUTE_Z = LOW_Z - 1.105
export const FIELD_HALF_WIDTH = (FIELD_MAX_Z - FIELD_MIN_Z) / 2
// SDS MK5 R2 with a NEO. The table gives a free speed, before load.
export const DRIVE_SPEED = 16.9 * 0.3048
// Keep both loose pieces in open carpet. The reach setting moves the
// chassis around a stationary target, never the target under the intake.
export const FLOOR_X = FIELD_CENTER_X
export const minReach = (p: Piece) => (p === 'cone' ? 0.62 : 0.8)
// Keep the field and shelf fixed. A cube can be drawn in from closer to
// the tray, reducing the distance the wrist has to cover on the way out.
const CONE_STOP_Z = LOW_Z - 0.94
const CUBE_STOP_X = STATION_X - 0.02
const rampAngle = CHUTE_PITCH * RAD
export const tipFirst = (c: Config) => c.source === 'low' && c.piece === 'cone'
export const defaults: Config = {
  piece: 'cone',
  row: 0,
  col: 2,
  section: 0,
  side: -1,
  distance: 0.62,
  limit: 1.96,
  source: 'low',
  passage: 'auto',
  gap: 0,
  lateral: 0,
  ballast: 44,
  massScale: 1,
}
export const laneZ = (section: number, col: number) => (section * 3 + col - 1) * STEP
export const matches = (piece: Piece, row: number, col: number) =>
  row === 2 || (col === 1) === (piece === 'cube')
export function nearest(piece: Piece, row: number, z: number) {
  let best = Infinity,
    section = 0,
    col = 0
  for (let i = -1; i <= 1; i++)
    for (let j = 0; j < 3; j++) {
      const d = abs(laneZ(i, j) - z)
      if (
        matches(piece, row, j) &&
        (d < best || (d === best && laneZ(i, j) > laneZ(section, col)))
      ) {
        best = d
        section = i
        col = j
      }
    }
  return { section, row, col }
}
export function target(c: Config) {
  const cone = c.piece === 'cone',
    z = laneZ(c.section, c.col)
  const x =
    GRID +
    (c.row === 2 ? (cone ? 0.205 : 0.154) : cone ? [1.009, 0.577][c.row] : [0.973, 0.582][c.row])
  const y = c.row === 2 ? 0.004 : cone ? [1.166, 0.861][c.row] : [0.827, 0.523][c.row]
  return { x, y, z, rest: cone && c.row !== 2 ? y - 0.221 : y }
}
function distSq(x: number, y: number, x0: number, y0: number, x1: number, y1: number) {
  const u = x1 - x0,
    v = y1 - y0,
    t = clamp(((x - x0) * u + (y - y0) * v) / (u * u + v * v), 0, 1)
  return (x - x0 - u * t) ** 2 + (y - y0 - v * t) ** 2
}
// Conservative segment samples for a planar arm in a 3-D field. The wrist
// spans 0.54 m. Tall obstacles only matter in lanes touched by that span.
export function blocked(
  q: Pose,
  c: Config,
  loaded = true,
  field = true,
  reserve = c.reserve ?? 0,
): string {
  for (let i = 0; i < 3; i++)
    if (q[i] < limits[i][0] || q[i] > limits[i][1]) return names[i] + ' limit'
  const pose = fk(q, c.piece),
    { ex, ey, wx, wy, mx, my, x, y } = pose,
    base = q[3],
    p = c.piece
  if (frontViolation(q, pose)) return 'Front intake only'
  if (max(ey + 0.061, wy + 0.059, my + 0.067) > c.limit) return 'Height limit'
  if (max(abs(ex - base) + 0.06, abs(wx - base) + 0.06, abs(mx - base) + 0.065) > 1.585)
    return 'Reach limit'
  if (min(wy, my) < 0.071) return 'Carpet'
  const cone = loaded && p === 'cone'
  const halfHeight = cone ? 0.105 * abs(cos((q[0] + q[1] + q[2]) * RAD)) : 0
  const bottom = p === 'cube' ? y - cubeExtent(q[0] + q[1] + q[2]) : y - halfHeight
  if (loaded && bottom < -0.0001) return 'Piece below floor'
  if (loaded && abs(x - base) < 0.584 && bottom < 0.225) return 'Piece near base'
  if (
    loaded &&
    (distSq(x, y, base, H, ex, ey) < 0.17 ** 2 || distSq(x, y, ex, ey, wx, wy) < 0.17 ** 2)
  )
    return 'Piece near link'
  if (distSq(mx, my, base, H, ex, ey) < 0.115 ** 2 || distSq(wx, wy, base, H, ex, ey) < 0.103 ** 2)
    return 'Arm interference'
  for (let i = 0; i <= 8; i++) {
    const r = i / 8,
      u = wx + r * (mx - wx),
      v = wy + r * (my - wy)
    if (abs(u - base) < 0.523 && v < 0.285) return 'Bumper'
    if (distSq(u, v, base, H, ex, ey) < 0.1 ** 2) return 'Arm interference'
    if (abs(wx + r * (ex - wx) - base) < 0.51 && wy + r * (ey - wy) < 0.255) return 'Frame'
  }
  if (!field) return ''
  if (!fieldClear(base, q[4], BUMPER)) return 'Field boundary'
  // Robot-plane coordinates point toward the active station. Project the
  // in-plane reach onto the normal of the actual end wall or side rail.
  // A deflected cube can be beside the chute with the wrist facing back
  // into the field. Only a chute feed projects its reach into that opening.
  const low = c.source === 'low' && !thrown(c) && abs(base - LOW_X) < 0.42 && q[4] > CHUTE_Z - 0.6
  // A dropped piece in front of the double station sits below its shelf.
  // The recovery approach is solved in the floor plane, facing the wall.
  if (((c.loose && c.source === 'floor') || thrown(c)) && base < STATION_X + 0.9 && q[4] > 2.84) {
    if (inside(q, p, loaded)) return ''
    if (base - (max(wx, mx) - base) - 0.068 < HIGH_X - 0.28) return 'Station wall'
    if (base - (max(wx, mx) - base) < HIGH_X + 0.12 && max(wy, my) > 0.86) return 'Shelf edge'
    return ''
  }
  if (low || (base < STATION_X + 0.9 && q[4] > 2.84)) {
    if (inside(q, c.piece, loaded)) return ''
    const offset = low ? CHUTE_Z - q[4] : base - STATION_X
    const project = (u: number) => offset - (u - base)
    const hand = project(mx),
      wrist = project(wx),
      piece = project(x)
    if (low) {
      const mouth =
        p === 'cube' && abs(base - LOW_X) < 0.018 && my > 0.763 && my < 1.08 && hand > -1.15
      if (!mouth && min(hand, wrist) - 0.067 < -1.103) return 'Chute wall'
      if (loaded && piece < -1.026) return 'Chute clearance'
    } else {
      if (min(hand, wrist) - 0.067 < -1.299) return 'Double station wall'
      for (let i = 0; i <= 8; i++) {
        const u = wrist + ((hand - wrist) * i) / 8,
          v = wy + ((my - wy) * i) / 8
        if (u < -0.901 && v < 1.016) return 'Shelf edge'
      }
      if (loaded && (piece < -1.166 || (piece < -0.842 && bottom < 0.9474)))
        return 'Shelf clearance'
    }
    return ''
  }
  if (base + BUMPER > GRID + 1e-6) return 'Chassis near grid'
  if (max(mx + 0.08, wx + 0.08, ex + 0.08, loaded ? x + 0.131 : 0) < GRID) return ''
  function obstacle(u: number, v: number, r: number, span: number) {
    const z = q[4] - clamp(Math.round(q[4] / (3 * STEP)), -1, 1) * 3 * STEP
    const d = u - GRID
    if (d < -r) return false
    if (d + r > 1.36) return true
    if (abs(z) < 0.235 + span) {
      if (d + r > 0.35 && v - r < 0.604) return true
      if (d + r > 0.793 && v - r < 0.91) return true
    }
    if (abs(abs(z) - STEP) < 0.23 + span) {
      if (d + r > 0.41 && v - r < 0.07 + (d + r - 0.41) * 0.7) return true
      if (abs(abs(z) - STEP) < 0.024 + span) {
        if (abs(d - 0.577) < 0.024 + r && v - r < 0.862) return true
        if (abs(d - 1.009) < 0.024 + r && v - r < 1.168) return true
      }
    }
    if (abs(abs(z) - STEP / 2) < span + 0.047 && v - r < 0.138) return true
    return false
  }
  for (let i = 0; i <= 14; i++) {
    const r = i / 14
    if (
      obstacle(wx + r * (mx - wx), wy + r * (my - wy), 0.066, 0.27) ||
      obstacle(wx + r * (ex - wx), wy + r * (ey - wy), 0.055, 0.065)
    )
      return 'Intake near grid'
  }
  if (loaded && obstacle(x, bottom + 0.119, 0.119 + reserve, 0.12)) return 'Piece near grid'
  return ''
}
function distance(a: Pose, b: Pose) {
  return hypot(
    a[0] - b[0],
    (a[1] - b[1]) * 0.76,
    (a[2] - b[2]) * 0.54,
    (a[3] - b[3]) * 95,
    (a[4] - b[4]) * 95,
  )
}
export function clear(a: Pose, b: Pose, c: Config, loaded: boolean, resolution = 1.6) {
  const n = Math.ceil(distance(a, b) / resolution)
  for (let i = 0; i <= n; i++) if (blocked(lerp(a, b, i / (n || 1)), c, loaded)) return false
  return true
}
type State = { q: Pose; g: number; f: number; prev?: State }
// Weighted A* in joint space. Each edge is tested between the lattice points.
// The priority queue is ordered by estimated remaining weighted angular travel.
export function search(a: Pose, b: Pose, c: Config, loaded: boolean) {
  if (clear(a, b, c, loaded)) return [a, b]
  const heap: State[] = [],
    seen = new Map<number, number>()
  const push = (s: State) => {
    let i = heap.length
    while (i > 0) {
      const k = (i - 1) >> 1
      if (heap[k].f <= s.f) break
      heap[i] = heap[k]
      i = k
    }
    heap[i] = s
  }
  const pop = () => {
    const first = heap[0],
      last = heap.pop()!
    if (heap.length) {
      let i = 0
      while (i * 2 + 1 < heap.length) {
        let k = i * 2 + 1
        if (k + 1 < heap.length && heap[k + 1].f < heap[k].f) k++
        if (heap[k].f >= last.f) break
        heap[i] = heap[k]
        i = k
      }
      heap[i] = last
    }
    return first
  }
  push({ q: a, g: 0, f: 0 })
  const step = 9
  let expanded = 0
  while (heap.length && expanded++ < 28000) {
    const s = pop()
    if (distance(s.q, b) < 125 && clear(s.q, b, c, loaded)) {
      const path = [b]
      for (let j: State | undefined = s; j; j = j.prev) path.unshift(j.q)
      const direct = [path[0]]
      for (let i = 0; i < path.length - 1;) {
        let j = path.length - 1
        while (j > i + 1 && !clear(path[i], path[j], c, loaded, 0.75)) j--
        direct.push(path[j])
        i = j
      }
      return direct
    }
    for (let i = -1; i < 2; i++)
      for (let j = -1; j < 2; j++)
        for (let k = -1; k < 2; k++) {
          if (!i && !j && !k) continue
          const q: Pose = [s.q[0] + i * step, s.q[1] + j * step, s.q[2] + k * step, a[3], a[4]]
          const key = Math.round(q[0]) * 1e6 + Math.round(q[1]) * 1e3 + Math.round(q[2])
          const g = s.g + distance(q, s.q)
          if ((seen.get(key) ?? Infinity) <= g + 0.001) continue
          if (blocked(q, c, loaded)) {
            seen.set(key, -1)
            continue
          }
          if (!clear(s.q, q, c, loaded, 1.1)) continue
          seen.set(key, g)
          push({ q, g, f: g + 1.65 * distance(q, b), prev: s })
        }
  }
  throw Error('No clear joint path with these limits.')
}
// An open uniform cubic B-spline has continuous velocity and acceleration.
// Repeated endpoints make it interpolate task goals. Insert controls along
// the collision-checked polyline until the rounded path also clears.
function spline(points: Pose[]) {
  const controls = [points[0], points[0], ...points, points.at(-1)!, points.at(-1)!]
  return (s: number): Pose => {
    const f = clamp(s, 0, 1) * (controls.length - 3)
    const i = min(Math.floor(f), controls.length - 4),
      u = f - i,
      v = 1 - u
    const [a, b, c, d] = [controls[i], controls[i + 1], controls[i + 2], controls[i + 3]]
    return a.map(
      (x, k) =>
        (v ** 3 * x +
          (4 - 6 * u * u + 3 * u ** 3) * b[k] +
          (4 - 6 * v * v + 3 * v ** 3) * c[k] +
          u ** 3 * d[k]) /
        6,
    ) as Pose
  }
}
// Integrate a smooth ramp, cruise, and symmetric brake. The end positions
// still have zero velocity and acceleration, without a long slow approach.
function slew(t: number, ramp: number): number {
  if (t > 1 - ramp) return 1 - slew(1 - t, ramp)
  if (t >= ramp) return (t - ramp / 2) / (1 - ramp)
  const u = t / ramp
  return (ramp / (1 - ramp)) * u * u * u * (1 - 0.5 * u)
}
function fit(points: Pose[], c: Config, loaded: boolean, name: string) {
  const axial =
    name === 'Release' ||
    name === 'Intake' ||
    (name === 'Lift' && c.source === 'floor' && c.piece === 'cone')
  const shelf = name === 'Approach' && c.piece === 'cube' && c.source === 'high'
  let length = 0
  const lengths = points.slice(1).map((p, i) => {
    const len = distance(p, points[i])
    length += len
    return len
  })
  // Sample at sub-degree resolution. Angular rates are estimated in a
  // unit-length interval, then scaled to bound speeds in simulation time.
  const samples = max(100, Math.ceil(length * 3))
  for (const spacing of [22, 15, 9, 5, 2, 1, 0.5]) {
    const controls = [points[0]]
    for (let i = 0; i < lengths.length; i++) {
      const count = max(1, Math.round(lengths[i] / spacing))
      for (let j = 1; j <= count; j++) controls.push(lerp(points[i], points[i + 1], j / count))
    }
    if (length > 100 && spacing >= 9 && points.length > 2) {
      // Distribute sharp turns over adjacent controls without cutting through
      // a clearance boundary. The full spline is checked again below.
      const guard = { ...c, reserve: 0.008, limit: c.limit - 0.008 }
      for (let pass = 0; pass < 12; pass++) {
        for (let j = 1; j < controls.length - 1; j++) {
          const i = pass % 2 ? controls.length - 1 - j : j
          const mid = lerp(controls[i - 1], controls[i + 1], 0.5)
          for (const fraction of [0.65, 0.21, 0.06]) {
            const candidate = lerp(controls[i], mid, fraction)
            if (!blocked(candidate, guard, loaded)) {
              controls[i] = candidate
              break
            }
          }
        }
      }
    }
    const curve = spline(controls)
    const start = fk(points[0], c.piece),
      end = fk(points.at(-1)!, c.piece)
    // When the tip is between the rollers, linear joint interpolation can miss
    // the intake centerline by centimetres. Solve each point along the feed axis.
    const feed = (s: number): Pose => {
      const u = smooth(s)
      const q = ik(
        start.x + u * (end.x - start.x),
        start.y + u * (end.y - start.y),
        start.pitch,
        Math.sign(points[0][1]),
        c.piece,
        points[0][3],
        points[0][4],
      )
      if (!q) throw Error('Roller feed leaves the workspace.')
      return q
    }
    // Each ramp travels half as far as cruising for the same time. Budget
    // one ramp in addition to the slowest joint's travel at full speed.
    const cruise = jointTime(points[0], points.at(-1)!)
    const rise = loaded ? 0.18 : 0.13
    const ramp = clamp(rise / (cruise + rise), 0.15, 0.36)
    // Repeated end controls consume most of a short spline, but very
    // little of a long one. Redistribute time with a monotone cubic,
    // preserving both the checked geometry and rest at the endpoints.
    const bias = controls.length <= 5 ? 0.55 : controls.length >= 7 ? -0.54 : 0
    const raw = axial
      ? feed
      : points.length === 2
        ? (s: number) => lerp(points[0], points[1], slew(s, ramp))
        : (s: number) => curve(s + bias * s * (1 - s) * (1 - 2 * s))
    // At a parked shelf the lower shaft sweeps upward through the
    // waiting cube. Carry the tool over the top before lowering it,
    // retaining its forward position and pitch. Check the resulting
    // path with the same joint, clearance and motor rules as every move.
    const interpolate = !shelf ? raw : (s: number) => {
      const q = raw(s)
      if (s <= 0 || s >= 1) return q
      const f = fk(q, c.piece)
      const lift = grip('cube') * smooth(min(1, 2 * s)) * smooth(min(1, (1 - s) / 0.4))
      const raised = ik(f.x, f.y + lift, f.pitch, -1, c.piece, q[3], q[4])
      if (!raised) throw Error('Shelf reach leaves the workspace.')
      return raised
    }
    let prev = interpolate(0),
      ok = true,
      minTime = 0
    for (let k = 1; k <= samples; k++) {
      const q = interpolate(k / samples)
      if (blocked(q, c, loaded, true, 0.002)) {
        ok = false
        break
      }
      minTime = max(minTime, jointTime(prev, q) * samples)
      prev = q
    }
    // A sampled interval averages the rate on either side of a peak.
    // Leave 0.1% for that difference, including on the axial IK path.
    if (ok) return { interpolate, minTime: minTime * 1.001 }
    if (points.length === 2) break
  }
  throw Error('The smoothed path failed a clearance check.')
}
// Symmetric cubic Hermite lane change. Both tangents point toward the grid.
// Blend into a pure strafe when there is too little forward room to turn.
// X and Z stay monotone so the curve cannot overshoot the measured stop.
function fitDrive(a: Pose, b: Pose, c: Config, loaded: boolean, straight = false) {
  const dx = b[3] - a[3],
    dz = b[4] - a[4]
  const bend = straight ? 0 : min(1, abs(dx) / max(0.08, 0.36 * abs(dz)))
  const k = bend * min(1.25, (0.72 * abs(dz)) / max(abs(dx), 0.001))
  function interpolate(s: number): Pose {
    const u = smooth(s)
    const h = u * (1 - u) * (1 - 2 * u)
    return [a[0], a[1], a[2], a[3] + dx * (u + k * h), a[4] + dz * (u - bend * h)]
  }
  // Derivatives are in normalized time. Scaling by T divides velocity by T
  // and acceleration by T², including the sideways acceleration in a bend.
  function rates(s: number) {
    const u = smooth(s),
      du = 30 * s * s * (1 - s) ** 2,
      ddu = 60 * s * (1 - s) * (1 - 2 * s)
    const dh = 1 - 6 * u * (1 - u)
    const vx = dx * (1 + k * dh),
      vz = dz * (1 - bend * dh)
    const turn = (12 * u - 6) * du ** 2
    return {
      speed: hypot(vx, vz) * du,
      accel: hypot(vx * ddu + dx * k * turn, vz * ddu - dz * bend * turn),
    }
  }
  let minTime = 0.3
  const n = 2 * max(100, Math.ceil(hypot(dx, dz) * 75))
  for (let i = 0; i <= n; i++) {
    const s = i / n
    if (blocked(interpolate(s), c, loaded, true, 0.002))
      throw Error('The drivetrain path failed a clearance check.')
    const { speed, accel } = rates(s)
    minTime = max(minTime, speed / DRIVE_SPEED, Math.sqrt(accel / DRIVE_ACCEL) * 1.001)
  }
  return { interpolate, minTime, speed: (s: number) => rates(s).speed }
}

export type Phase = {
  // Only an already measured brake or a checked, folded departure may
  // start inside the planner's envelope at a finite corner.
  measuredExit?: boolean
  approach?: {
    distance: number
    stop: number
    duration: number
    span: number
    retryRate: number
    pause?: { lead: number; descent: number }
  }
  name: string
  start: number
  end: number
  at: (t: number) => Pose
  yaw: (t: number) => number
  peak: number
  speed: (t: number) => number
  loaded: boolean
}
export function plannedBumperClear(q: Pose, yaw: number, phase: Phase, margin = 0) {
  const x = q[3],
    z = q[4]
  return (
    fieldClear(x, z, extent(yaw) + margin) ||
    (phase.measuredExit === true && clearExit({ x, z, yaw }, x, z, BUMPER))
  )
}
type Throw = ReturnType<typeof throwFor>
function playerThrow(c: Config, seed = c.seed) {
  return throwFor(seed, c.pickupVariant === 'railPass')
}

// Only the original, unseeded overhead exercise cues off the robot's
// approach. A real low-station player keeps time while 1414 is yielding.
export function timedThrow(p: Plan) {
  return !!p.incoming && thrown(p.c) && (!!p.c.seed || !!p.req.throwSeed || p.req.signal !== undefined)
}
export function sourcePoint(c: Config, incoming?: Throw) {
  if (incoming || thrown(c)) {
    const { x, z } = (incoming ?? playerThrow(c)).landing
    return [x, 0, z]
  }
  if (c.source === 'floor' && c.loose) return [c.loose.x, c.loose.y, c.loose.z]
  if (c.source === 'high') {
    const inner = (c.piece === 'cone') !== (c.pickupVariant === 'otherShelf')
    return [STATION_X - 1.095, 0.948, inner ? CONE_Z : CUBE_Z]
  }
  if (tipFirst(c)) {
    // The 106.4 mm beveled rim clears the rounded blue trim by 1.4 mm.
    // The square base of a skewed cone needs up to another 12 mm of run
    // past the polycarbonate panel before the rollers take its weight.
    const rim = 0.096 + 0.012 * (sin(chuteSkew(c)) / sin(0.39)) ** 2
    const inset = rim + CHUTE_OVERHANG * cos(rampAngle)
    return [LOW_X, 0.85 - inset * Math.tan(rampAngle), LOW_Z - inset]
  }
  return [FLOOR_X + c.side * 1.203, 0, 0]
}
function chutePoint(c: Config, distance: number) {
  const [x, y, z] = sourcePoint(c)
  return [x, y + distance * sin(rampAngle), z + distance * cos(rampAngle)]
}
export function feedPoint(c: Config, remaining: number) {
  if (thrown(c)) {
    const flight = playerThrow(c)
    return flight.at(flight.duration - remaining).cargo
  }
  if (tipFirst(c)) return chutePoint(c, coneFeed(c.seed).left(remaining))
  return sourcePoint(c)
}
export const waitingRoll = (c: Config) =>
  c.loose?.roll ?? (tipFirst(c) ? objectRoll('cone', CHUTE_PITCH) : 0)
export const startingYaw = (c: Config) =>
  c.loose?.yaw ??
  (thrown(c)
    ? Math.PI
    : c.source === 'low'
      ? Math.PI / 2
      : c.source === 'floor' && c.side === 1
        ? 0
        : Math.PI)
export function startingBase(c: Config) {
  if (thrown(c)) {
    const { x, z, yaw } = intercept(
      c.seed,
      { x: FLOOR_X, z: 0, yaw: Math.PI },
      offset(c),
      playerThrow(c),
    )
    return { x, z, yaw }
  }
  if (c.source === 'floor') return { x: FLOOR_X, z: 0, yaw: startingYaw(c) }
  return c.source === 'low'
    ? { x: LOW_X, z: CONE_STOP_Z, yaw: Math.PI / 2 }
    : { x: c.piece === 'cube' ? CUBE_STOP_X : STATION_X, z: sourcePoint(c)[2], yaw: Math.PI }
}
// Project the current center onto the circle of valid pickup poses. This is
// the minimum-distance approach in open space. Its normal is the tool heading.
export function floorApproach(c: Config, x: number, z: number, yaw: number) {
  const [px, , pz] = sourcePoint(c)
  const radial = hypot(px - x, pz - z) < 1e-8 ? yaw : atan2(pz - z, px - x)
  // Line up with the tip of a tipped cone. Approach station drops from
  // inside the field, so the lateral correction won't drive into the rail.
  const angle = c.loose && (c.loose.origin !== 'floor' || tipped(c)) ? c.loose.yaw : radial
  const r = max(minReach(c.piece), c.distance)
  // The landing may be closer to a divider than the robot's half width.
  // Search adjacent approaches, charging translation and steering time.
  if (c.loose && !tipped(c)) {
    let cost = Infinity,
      choice
    for (let i = 0; i < 180; i++) {
      const yawAt = angle + (2 * Math.PI * i) / 180
      const bx = px - r * cos(yawAt),
        bz = pz - r * sin(yawAt)
      if (!fieldClear(bx, bz, extent(yawAt) + 0.005)) continue
      const rotation = abs(atan2(sin(yawAt - yaw), cos(yawAt - yaw)))
      const effort = hypot(bx - x, bz - z) + 0.36 * rotation
      if (effort < cost) {
        cost = effort
        choice = { x: bx, z: bz, yaw: yawAt }
      }
    }
    if (choice) return choice
  }
  return { x: px - r * cos(angle), z: pz - r * sin(angle), yaw: angle }
}
export function floorClear(c: Config, x: number, z: number, yaw: number, incoming?: Throw) {
  const [px, , pz] = sourcePoint(c, incoming)
  const u = (px - x) * cos(yaw) + (pz - z) * sin(yaw)
  const v = (pz - z) * cos(yaw) - (px - x) * sin(yaw)
  // Normally we can reserve a disk for any possible orientation. A knocked
  // cube can come to rest closer than that. Test the actual rounded square
  // so we can still drive away without cutting a corner through it.
  const gap = (x: number, z: number, r: number) => hypot(max(0, abs(x) - r), max(0, abs(z) - r))
  const d = gap(u, v, BUMPER)
  if (d >= (c.piece === 'cone' ? 0.148 : 0.172) - 1e-7) return true
  const heading =
    incoming && 'hits' in incoming
      ? incoming.at(incoming.duration).cargoYaw
      : c.piece === 'cube'
        ? c.loose?.yaw
        : undefined
  if (heading === undefined || d < cubeCore + cubeRadius - 1e-7) return false
  const a = heading - yaw
  const s = sin(a),
    co = cos(a)
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      const x = u + cubeCore * (i * co - j * s),
        z = v + cubeCore * (j * co + i * s)
      const dx = BUMPER * i - u,
        dz = BUMPER * j - v
      if (
        gap(x, z, BUMPER) < cubeRadius - 1e-7 ||
        gap(dx * co + dz * s, dz * co - dx * s, cubeCore) < cubeRadius - 1e-7
      )
        return false
    }
  return true
}
const tipped = (c: Config) =>
  c.piece === 'cone' && c.source === 'floor' && !!c.loose && Math.abs(c.loose.roll) > 0.6
function pickup(
  c: Config,
  from: Pose = folded(FLOOR_X),
  yaw = startingYaw(c),
  incoming?: Throw,
  parked?: Parked[],
) {
  const p = c.piece,
    floor = c.source === 'floor' || thrown(c)
  const [fieldX, y, fieldZ] = sourcePoint(c, incoming)
  const catchSite =
    incoming || thrown(c)
      ? intercept(
          c.seed,
          { x: from[3], z: from[4], yaw },
          c.source === 'floor' ? 0 : offset(c),
          incoming ?? playerThrow(c),
          parked,
        )
      : undefined
  const site = catchSite ?? (floor ? floorApproach(c, from[3], from[4], yaw) : startingBase(c))
  const { x: bx, z } = site
  const x = bx + (catchSite?.reach ?? hypot(fieldX - bx, fieldZ - z)),
    h = y + grip(p)
  const initial = folded(bx, z)
  if (tipFirst(c)) {
    const pick = ik(x, y, CHUTE_PITCH, -1, p, bx, z)
    if (!pick || blocked(pick, c, true)) throw Error('Chute grip is obstructed.')
    // Let the ramp and rollers do all of the feed. Tuck directly once seated.
    return {
      pick,
      above: pick,
      lift: pick,
      tests: 1,
      feasible: 1,
      initial,
      yaw: site.yaw,
    }
  }
  if (tipped(c)) {
    // The bottom roller brushes the tip just above the carpet. The pair
    // lifts the tip while rolling toward the rim, then lifts the whole cone.
    const pitch = -8
    const lip = 0.074
    const above = ik(
      x - 0.326 - HAND * cos(pitch * RAD) + CONE_REACH * cos(pitch * RAD),
      lip + (CONE_REACH - HAND) * sin(pitch * RAD),
      pitch,
      -1,
      p,
      bx,
      z,
    )
    const pick = ik(x, 0.112, pitch, -1, p, bx, z)
    const lift = ik(x, 0.31, pitch, -1, p, bx, z)
    if (!above || !pick || !lift || !clear(above, pick, c, false) || !clear(pick, lift, c, true))
      throw Error('No clear pickup along the fallen cone axis.')
    return { pick, above, lift, initial, yaw: site.yaw, tests: 1, feasible: 1 }
  }
  if (p === 'cone') {
    // Engage the taper. The rollers lift the remaining 96 mm, leaving
    // the foot above its support without a second dip to the carpet.
    const pitch = -90
    const solve = (dy: number, angle = pitch, dx = 0) => ik(x + dx, y + dy, angle, -1, p, bx, z)
    const pick = solve(0.096)
    if (!pick || blocked(pick, c, true)) throw Error('No vertical approach for the cone.')
    const rise = min(floor ? frontContact + 0.005 : FEED, c.limit - 0.062 - y - CONE_REACH)
    const above = solve(rise)
    const lift = solve(floor ? 0.155 : min(0.15, rise), pitch, floor ? 0 : -0.245)
    if (!above || !lift || !clear(above, pick, c, false) || !clear(pick, lift, c, true))
      throw Error('Cone approach is obstructed.')
    return {
      pick,
      above,
      lift,
      tests: 1,
      feasible: 1,
      initial,
      yaw: site.yaw,
    }
  }
  // Stop short of the center of the pocket. Only the spinning tread can
  // raise the cube into it, so a miss leaves it on its original support.
  const solve = (dx: number, dy: number) => ik(x + dx, h + dy, 0, -1, p, bx, z)
  // Reserve another 8 mm on the high shelf so the lower corner can
  // rotate past the edge on a continuous fold.
  const pick = solve(0, CUBE_STOP + (c.source === 'high' ? SHELF_CLEARANCE : 0)),
    above = solve(0, CUBE_ENTRY),
    lift = floor ? solve(0, 0.36) : solve(-0.24, 0.14)
  if (!pick || !above || !lift || !clear(pick, above, c, true) || !clear(above, lift, c, true))
    throw Error('No clear side grip for this cube.')
  return {
    pick,
    above,
    lift,
    tests: 1,
    feasible: 1,
    initial,
    yaw: site.yaw,
  }
}
function contactMoves(c: Config) {
  return {
    grip: 0.025,
    intake: c.piece === 'cone' ? 0.3 : c.source === 'high' ? 0.26 : FLOOR_CUBE_INTAKE,
  }
}
function transfer(c: Config, name: string, points: Pose[], loaded: boolean, seconds?: number) {
  const { interpolate, minTime } = fit(points, c, loaded, name)
  // The scheduler checks motor load, traction and stability under this
  // profile. Preserve the contact dwell times and let those checks set pace.
  return { interpolate, seconds: max(minTime, seconds ?? 0.16) }
}
// Compare the mechanism at the pickup stop. Drive distance depends on
// where the operator starts, so it is kept out of this arm-only search.
function pickupCost(c: Config) {
  const poses = pickup(c)
  const { initial, above, pick, yaw } = poses
  const moves = contactMoves(c)
  function cost(name: string, points: Pose[], loaded: boolean, seconds?: number) {
    const path = transfer(c, name, points, loaded, seconds)
    const { duration, peak } = retime(c, loaded, path.interpolate, path.seconds, () => yaw)
    if (peak > 1) return Infinity
    let travel = 0
    for (let i = 1; i < points.length; i++)
      for (let k = 0; k < 3; k++) travel += abs(points[i][k] - points[i - 1][k])
    return duration + travel * 0.0008
  }
  return (
    cost('Approach', [initial, above], false) +
    cost('Intake', [above, pick], false, moves.intake) +
    moves.grip +
    cost('Tuck', search(pick, initial, c, true), true)
  )
}
// A caller can yield to the renderer between groups of candidates.
export function* pickupSearch(c: Config) {
  if (c.source !== 'floor') return c.distance
  let best = Infinity,
    chosen = c.distance
  for (let cm = minReach(c.piece) * 100; cm <= 134; cm++) {
    if (cm % 5 === 0) yield cm
    const option = { ...c, distance: cm / 100 }
    try {
      const cost = pickupCost(option)
      if (cost < best) {
        best = cost
        chosen = option.distance
      }
    } catch {
      continue
    }
  }
  return Number.isFinite(best) ? chosen : null
}
export function optimizePickup(c: Config) {
  const search = pickupSearch(c)
  let state = search.next()
  while (!state.done) state = search.next()
  return state.value ?? c.distance
}
// Predict the slowest simultaneous joint and add a smaller penalty for
// angular travel. Evaluate the *whole* move, including the empty return.
function jointCost(a: Pose, b: Pose) {
  const travel = abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2])
  return 1.41 * jointTime(a, b) + 0.0008 * travel
}
function score(
  c: Config,
  bx: number,
  aimBack = 0,
): {
  place: Pose
  withdraw: Pose
  flight: ReturnType<typeof releaseMotion>
  tests: number
  feasible: number
} {
  const g = target(c),
    p = c.piece
  let place: Pose | undefined, withdraw: Pose | undefined
  let feasible = 0,
    tests = 0,
    best = Infinity
  const cone = p === 'cone'
  // Aiming along a shallower diagonal shortens both directions of wrist
  // travel. Keep enough projected cone opening for the cap, wall and
  // slip allowance. The low node needs a steeper feed to limit rebound.
  const ideal = cone ? [34, 38, 64][c.row] : [-20, -22, 0][c.row]
  for (let tilt = cone ? 18 : -36; tilt <= (cone ? 90 : 36); tilt += 2) {
    tests++
    const dx = cos(tilt * RAD),
      dy = -sin(tilt * RAD)
    const height =
      g.y +
      (cone
        ? (c.row === 2 ? 0.125 : 0.045) + 0.108 * dx
        : cubeExtent(-tilt) + [0.135, 0.16, 0.215][c.row])
    // Aim at separation. The piece still has a powered stroke to go
    // when the arm reaches its final pose. Allow horizontal drift on
    // the short flight to the cap or shelf.
    const outX = cone ? dx : dy,
      outY = cone ? dy : -dx
    // The cube continues sliding through the first shelf rebound.
    // Its travel scales with the horizontal component of the outfeed.
    const lead =
      (cone ? (c.row === 2 ? 0.15 : 0.072) : [0.255, 0.268, 0.117][c.row]) * outX + aimBack
    const solve = (out: number) =>
      ik(g.x - lead - out * outX, height - out * outY, -tilt, -1, p, bx, g.z)
    const q = solve(outfeed(p)),
      v = solve(feedLength(p))
    if (!q || !v || blocked(q, c, true, true, 0.003) || !clear(q, v, c, false, 0.7)) continue
    feasible++
    const stow = folded(bx, g.z)
    const cost =
      jointCost(stow, q) +
      jointCost(q, v) +
      jointCost(v, stow) +
      (cone ? 0.0014 : 0.001) * (tilt - ideal) ** 2 +
      0.28 * cos(q[1] * RAD) ** 4 +
      (clear(stow, q, c, true, 3) ? 0 : 0.12) +
      (clear(v, stow, c, false, 3) ? 0 : 0.12)
    if (cost < best) {
      best = cost
      place = q
      withdraw = v
    }
  }
  if (!place || !withdraw)
    throw Error('No scoring solution at this gap. Drive closer or raise the height limit.')
  // Test the launch, not just the arm pose. For shallow high-node shots the
  // leading edge can sail across the cap. Pull the aim back in 15 mm steps
  // and solve IK again before asking the driver to change position.
  const flight = releaseMotion(p, c.row, g, fk(place, p))
  if (!flight.scored) {
    if (cone && c.row === 0 && aimBack < 0.045) return score(c, bx, aimBack + 0.015)
    throw Error('This release misses the selected node.')
  }
  return { place, withdraw, flight, tests, feasible }
}
// A slow manual drive can hand its measured velocity directly to the
// motion planner. Integrate a cubic speed ramp to predict the stopping pose.
export function brakeTail(
  c: Config,
  x: number,
  z: number,
  yaw: number,
  vx: number,
  vz: number,
  loaded: boolean,
) {
  const speed = hypot(vx, vz)
  if (!speed || speed > BUMPER_EXIT_SPEED) return
  const edge = extent(yaw)
  const duration = min(
    0.4,
    vx > 0 ? (2 * (GRID - edge - x)) / vx : vx < 0 ? (2 * (HIGH_X + edge - x)) / vx : Infinity,
    vz ? (2 * (vz > 0 ? FIELD_MAX_Z - edge - z : z - FIELD_MIN_Z - edge)) / abs(vz) : Infinity,
  )
  if (duration < max(0.1, (1.5 * speed) / DRIVE_ACCEL)) return
  const at = (t: number) => {
    const u = clamp(t / duration, 0, 1)
    const d = duration * (u - u ** 3 + 0.5 * u ** 4)
    return folded(x + d * vx, z + d * vz)
  }
  const final = at(duration)
  const measured = !fieldClear(x, z, edge)
  if (!clearExit({ x, z, yaw }, final[3], final[4], BUMPER)) return
  let peak = 0
  for (let i = 1; i <= 40; i++) {
    const dt = duration / 40,
      q = at(i * dt)
    if (!loaded && c.source === 'floor' && !floorClear(c, q[3], q[4], yaw)) return
    if (measured ? !inside(q, c.piece, loaded) : !fieldClear(q[3], q[4], edge)) return
    if (blocked(q, c, loaded, !measured)) return
    peak = max(peak, dynamics(c, loaded, at((i - 1) * dt), q, at((i + 1) * dt), dt, yaw).usage)
  }
  if (peak > 0.986) return
  return {
    final,
    vx,
    vz,
    omega: 0,
    phase: {
      name: 'Brake',
      measuredExit: measured,
      start: 0,
      end: duration,
      at,
      loaded,
      peak,
      speed: (t: number) => {
        const u = clamp(t / duration, 0, 1)
        return speed * (1 - 3 * u * u + 2 * u ** 3)
      },
      yaw: () => yaw,
    } as Phase,
  }
}
export type Request = {
  printFrame?: PrintFrame
  predict?: (t: number) => import('./physics').Base[]
  lanes?: Record<string, number>
  parked?: Parked[]
  brake?: ReturnType<typeof brakeTail>
  mode: 'cycle' | 'pickup' | 'score'
  x?: number
  z?: number
  roundTrip?: boolean
  throwSeed?: number
  throwElapsed?: number
  // Earliest release relative to this command, including player reload.
  signal?: number
  // A struck cube belongs to this delivery and its particular replay clock.
  // Keep it out of Config so a later score cannot inherit the deflection.
  deflection?: DeflectedThrow
  // Dynamics lab only. Change the launch without changing the IK solution.
  exitSpeed?: number
  yaw?: number
}

// A new traffic recording can introduce contact while the wrist is already
// out. Withdraw from the measured joint angles before asking for a new lane.
export function withdrawFrom(q: Pose, yaw: number, c: Config, loaded: boolean): Request['brake'] {
  const final = folded(q[3], q[4])
  if (distance(q, final) < 1e-5) return
  const measuredExit = !fieldClear(q[3], q[4], extent(yaw))
  function retract() {
    if (!measuredExit) return transfer(c, 'Retract', search(q, final, c, loaded), loaded)
    // A nearly stowed wrist can still be moving at a handoff. Inside a
    // reserved corner allow only a direct fold entirely within the bumper.
    const x = q[3],
      z = q[4]
    if (!clearExit({ x, z, yaw }, x, z, BUMPER)) throw Error('Blocked measured bumper.')
    const interpolate = (s: number) => lerp(q, final, smooth(s))
    const samples = max(100, Math.ceil(4 * distance(q, final)))
    for (let i = 0; i <= samples; i++) {
      const p = interpolate(i / samples)
      if (!inside(p, c.piece, loaded) || blocked(p, c, loaded, false))
        throw Error('No protected withdrawal at the measured pose.')
    }
    return { interpolate, seconds: max(0.16, 1.875 * jointTime(q, final)) }
  }
  const path = retract()
  const { duration, peak } = retime(c, loaded, path.interpolate, path.seconds, () => yaw)
  if (measuredExit && peak > 1) throw Error('Retraction exceeds motor limits.')
  const phase: Phase = {
    name: 'Retract',
    measuredExit,
    loaded,
    peak,
    start: 0,
    end: duration,
    at: (t) => path.interpolate(clamp(t / duration, 0, 1)),
    yaw: () => yaw,
    speed: () => 0,
  }
  return { phase, final, vx: 0, vz: 0, omega: 0 }
}

type Turn = { span: number; offset: number; seconds: number }
type Timing = { name: string; seconds: number; duration: number; peak: number }
type PreparedDrive = { line?: DriveSpline; turn?: Turn }
// A trusted worker already checked this exact request. Transfer the selected
// spline, turn window, joint poses and motor timings, never samples or code.
// This is separate from Request so a redirect cannot inherit stale timings.
export type PreparedMotion = {
  key: string
  score: Omit<ReturnType<typeof score>, 'flight'> & { bx: number }
  drives: PreparedDrive[]
  timings: Timing[]
}
type InProgress = { cursor: number; phases: Phase[] }
export function plan(
  c: Config,
  req: Request = { mode: 'cycle' },
  prior?: PreparedMotion | InProgress,
) {
  const key = JSON.stringify([
    c,
    req.mode,
    req.x,
    req.z,
    req.yaw,
    req.roundTrip,
    req.throwSeed,
    req.throwElapsed,
    req.signal,
    req.deflection?.landing,
    req.deflection?.duration,
    req.deflection?.at(req.deflection.duration).cargoYaw,
    req.exitSpeed,
    req.lanes,
    req.parked,
    req.brake?.phase.name,
    req.brake?.phase.end,
    req.brake?.final,
  ])
  const saved = prior && 'key' in prior && prior.key === key ? prior : undefined
  const active = prior && 'cursor' in prior ? prior : undefined
  const drives: PreparedDrive[] = [],
    timings: Timing[] = []
  const p = c.piece,
    goal = target(c),
    h = grip(p)
  const auto = req.mode === 'cycle' && req.x === undefined
  const roundTrip = auto && req.roundTrip
  const start = folded(req.x ?? FLOOR_X, req.z ?? 0)
  const from = roundTrip ? folded(GRID - BUMPER, goal.z) : (req.brake?.final ?? start)
  // A floor cube can be struck en route to the pickup. Only the measured
  // rebound belongs to this request. The next delivery keeps its source.
  const incoming =
    req.mode === 'score'
      ? undefined
      : thrown(c)
        ? (req.deflection ?? playerThrow(c, req.throwSeed))
        : c.source === 'floor' && p === 'cube'
          ? req.deflection
          : undefined
  const approach = pickup(c, req.mode === 'score' ? undefined : from, req.yaw, incoming, req.parked)
  const { pick, above } = approach
  const pickupYaw = approach.yaw
  const initial = auto
    ? roundTrip
      ? above
      : c.source === 'floor'
        ? start
        : approach.initial
    : folded(req.x ?? 0, req.z ?? 0)
  let bearing = auto ? pickupYaw : (req.yaw ?? 0)
  let bx = saved?.score.bx ?? GRID - BUMPER - c.gap
  let result: ReturnType<typeof score> | PreparedMotion['score'] | undefined = saved?.score
  // Close excessive standoff in 1 cm steps only if the arm cannot solve at the actual stop.
  while (!result) {
    try {
      result = score(c, bx)
    } catch (e) {
      if (bx >= GRID - BUMPER) throw e
      bx = min(GRID - BUMPER, bx + 0.01)
    }
  }
  const dock = folded(bx, goal.z)
  const { place, withdraw, tests, feasible } = result
  // Select the wrist pose at nominal roller speed. Only the physical
  // release sees this particular pair of tread contacts. An explicit
  // Dynamics experiment controls the speed and disables slip variation.
  const flight =
    !c.seed && req.exitSpeed === undefined && 'flight' in result
      ? result.flight
      : releaseMotion(p, c.row, goal, fk(place, p), req.exitSpeed, c.seed)
  const phases: Phase[] = []
  let total = 0
  if (req.brake) {
    phases.push({ ...req.brake.phase })
    total = req.brake.phase.end
    bearing = req.brake.phase.yaw(total)
  }
  const last = () => phases.at(-1)?.at(total) ?? initial
  function schedule(
    name: string,
    loaded: boolean,
    interpolate: (s: number) => Pose,
    seconds: number,
    velocity?: (s: number) => number,
    turn = 0,
    turnAt = smooth,
  ) {
    const start = total
    const startYaw = bearing
    const yawAt = (s: number) => startYaw + turn * turnAt(s)
    const timed = saved?.timings[timings.length]
    const { duration, peak } =
      timed?.name === name && timed.seconds === seconds
        ? timed
        : retime(c, loaded, interpolate, seconds, yawAt)
    timings.push({ name, seconds, duration, peak })
    bearing += turn
    total += duration
    const fraction = (t: number) => clamp((t - start) / duration, 0, 1)
    phases.push({
      name,
      start,
      end: total,
      loaded,
      peak,
      speed: (t) => (velocity ? velocity(fraction(t)) / duration : 0),
      at: (t) => interpolate(fraction(t)),
      yaw: (t) => yawAt(fraction(t)),
    })
  }
  function append(name: string, points: Pose[], loaded: boolean, seconds?: number) {
    const path = transfer(c, name, points, loaded, seconds)
    schedule(name, loaded, path.interpolate, path.seconds)
  }
  // Swerve may turn on the way to the pickup. Check the actual corners
  // through the turn, including during a field-relative diagonal drive.
  function travel(name: string, to: Pose, loaded: boolean, heading = bearing, avoidPiece = false) {
    const from = last()
    if (!inside(from, p, loaded)) throw Error('Fold the intake before driving.')
    const delta = atan2(sin(heading - bearing), cos(heading - bearing))
    if (distance(from, to) < 1e-5 && abs(delta) < 1e-7) return true
    const lane = req.lanes?.[name] ?? preferredLane(from[3], to[3], c.passage)
    const line =
      c.seed && (name === 'Drive' || name === 'To pickup' || name === 'Return')
        ? (c.seed ^ (loaded ? 0x381ac747 : 0xc3d82359)) >>> 0 || 1
        : 0
    const known = saved?.drives[drives.length]
    const laneCurve = known
      ? known.line && restoreLine(from, known.line)
      : lanePath(from, to, avoidPiece, lane, line, req.parked)
    const path = laneCurve ?? fitDrive(from, to, c, loaded, avoidPiece)
    // A fast bumper can straddle a divider corner between two detour
    // samples even at constant heading. Reserve the travel to the nearest
    // sample, tapering only within the last 30 cm of a precise stop.
    function driveClear(q: Pose, angle: number, guard = 0.01) {
      const radius = extent(angle)
      if (!fieldClear(q[3], q[4], radius + (line ? guard : 0))) {
        if (!line) return false
        const distance = min(
          hypot(q[3] - from[3], q[4] - from[4]),
          hypot(q[3] - to[3], q[4] - to[4]),
        )
        if (distance >= 0.3 || !fieldClear(q[3], q[4], radius + (guard * distance) / 0.3))
          return false
      }
      // Finish a turn before squeezing past a parked robot, or wait
      // until all four corners have passed it on the way back out.
      if (req.parked?.some((b) => max(abs(q[3] - b.x), abs(q[4] - b.z)) < b.radius + radius + 0.02))
        return false
      return !avoidPiece || floorClear(c, q[3], q[4], angle, incoming)
    }
    const turnAt = (span: number, offset: number) => (s: number) =>
      smooth(clamp((s - offset) / span, 0, 1))
    function chooseTurn(): Turn | undefined {
      const duration = max(0.32, (1.875 * abs(delta)) / 4.3, Math.sqrt((5.774 * abs(delta)) / 8))
      // Leave time to clear walls before rotating and to brake after squaring up.
      const window = abs(delta) > 1e-7 ? min(1, max(0.22, (1.04 * duration) / path.minTime)) : 1
      const options: (Turn & { turn: (s: number) => number; cost: number })[] = []
      const checks = Math.max(180, Math.ceil(path.minTime * 320))
      const mass = weights(c, loaded).reduce((a, b) => a + b)
      // Choose the independent swerve heading profile while the chassis
      // translates. A brief early rotation can use spare wheel speed during
      // launch. Delay or widen it where the divider crowds the bumper.
      for (const span of new Set(
        abs(delta) < 1e-7 ? [1] : [window, 0.5, 0.73, 0.86, 0.38, 0.28, 1],
      )) {
        for (const offset of [0, 0.045, 0.12, 0.22, 0.32, 0.42, 0.52, 0.62, 0.7]) {
          if (span + offset > 1.001) continue
          const turn = turnAt(span, offset)
          const seconds = max(path.minTime, duration / span)
          // Finishing the turn early lets deployment overlap final braking.
          const retracting = ['Tuck', 'Retract'].includes(phases.at(-1)?.name ?? '')
          const cost =
            seconds * (1 + 0.013 * (span + offset)) +
            max(0, 0.78 - seconds * (1 - span - offset)) +
            (retracting ? max(0, 0.42 - seconds * offset) : 0)
          options.push({ turn, seconds, cost, span, offset })
        }
      }
      if (abs(delta) > 1e-7 && path.minTime > 1.5) {
        // Screen candidates with the same voltage and torque model used
        // for the final high-resolution time scaling pass.
        const count = 44
        const samples = Array.from({ length: count + 1 }, (_, i) => path.interpolate(i / count))
        for (const option of options) {
          const dt = option.seconds / count
          let peak = 0
          for (let i = 1; i < count; i++) {
            const q = samples[i],
              a = samples[i - 1],
              b = samples[i + 1]
            const angle = bearing + delta * option.turn(i / count)
            if (!fieldClear(q[3], q[4], extent(angle))) {
              peak = Infinity
              break
            }
            const u = bearing + delta * option.turn((i - 1) / count),
              v = bearing + delta * option.turn((i + 1) / count)
            const twist = {
              vx: (b[3] - a[3]) / (2 * dt),
              vz: (b[4] - a[4]) / (2 * dt),
              omega: (v - u) / (2 * dt),
            }
            const wheels = swerve(
              twist,
              angle,
              (a[3] + b[3] - 2 * q[3]) / dt ** 2,
              (a[4] + b[4] - 2 * q[4]) / dt ** 2,
              mass,
              (u + v - 2 * angle) / dt ** 2,
            )
            for (const w of wheels) peak = max(peak, w.usage)
          }
          option.cost *= max(1, peak / 0.975)
        }
        options.sort((a, b) => a.cost - b.cost)
      }
      const positions =
        options.length > 1
          ? Array.from({ length: checks + 1 }, (_, i) => path.interpolate(i / checks))
          : null
      for (const { turn, seconds, cost, span, offset } of options) {
        if (!Number.isFinite(cost)) continue
        let valid = true
        for (let i = 0; i <= checks; i++) {
          const u = i / checks,
            q = positions?.[i] ?? path.interpolate(u),
            a = bearing + delta * turn(u)
          if (!driveClear(q, a, 0.004)) {
            valid = false
            break
          }
        }
        if (valid) return { span, offset, seconds }
      }
    }
    const turn = known ? known.turn : chooseTurn()
    drives.push({ line: laneCurve?.data, turn })
    if (!turn) return false
    schedule(
      name,
      loaded,
      path.interpolate,
      turn.seconds,
      path.speed,
      delta,
      turnAt(turn.span, turn.offset),
    )
    const prior = phases.at(-2)
    if (prior && !(c.moveArmWhileDriving === false && ['Tuck', 'Retract'].includes(prior.name))) {
      const joined = joinDrive(
        c,
        prior,
        phases.at(-1)!,
        (q, yaw) =>
          !blocked(q, c, loaded, true, 0.002) &&
          (!avoidPiece || floorClear(c, q[3], q[4], yaw, incoming)),
        DRIVE_SPEED,
        DRIVE_ACCEL,
        BUMPER_EXIT_SPEED,
      )
      if (joined) {
        phases.splice(-2, 2, joined.first, joined.second)
        total -= joined.overlap
      }
    }
    return true
  }
  // Move the wrist into position during the last bounce. The wheels can
  // still arrive first, but the intake may not start on an airborne cube.
  let pickupReady = 0
  function blend() {
    const drive = phases.at(-2),
      reach = phases.at(-1)!
    const ready = reach.name === 'Approach' ? pickupReady : 0
    if (ready > reach.end) {
      const delay = ready - reach.end
      const hold = reach.at(reach.start)
      const yaw = reach.yaw(reach.start)
      phases.splice(
        -1,
        1,
        {
          name: 'Tracking',
          start: reach.start,
          end: reach.start + delay,
          loaded: false,
          at: () => hold,
          yaw: () => yaw,
          speed: () => 0,
          peak: 0,
        },
        {
          ...reach,
          start: reach.start + delay,
          end: ready,
          at: (t) => reach.at(t - delay),
          yaw: (t) => reach.yaw(t - delay),
        },
      )
      total = ready
      return
    }
    if (
      c.moveArmWhileDriving === false ||
      !drive ||
      !['Drive', 'Strafe', 'To pickup', 'Return', 'Brake'].includes(drive.name)
    )
      return
    // A recording change can open or close the reach window. Preserve a
    // reach already underway, and never start a new one in the played past.
    if (active) {
      const i = active.phases.findIndex((ph) => ph.name === reach.name)
      const previous = active.phases[i]
      if (i > 0 && previous.start < active.cursor && active.phases[i - 1].name === drive.name) {
        phases.splice(-2, 2, active.phases[i - 1], previous)
        total = previous.end
        return
      }
    }
    const combined = approachPhase(
      c,
      drive,
      reach,
      (q) => !blocked(q, c, reach.loaded, true, 0.002),
      req.predict,
      max(active?.cursor ?? 0, ready > drive.end ? ready - (reach.end - reach.start) : 0),
    )
    if (!combined) return
    phases.splice(-2, 2, { ...drive, end: combined.start }, combined)
    total = combined.end
  }
  function arm(name: string, to: Pose, loaded: boolean) {
    const from = last()
    for (const margin of [0.025, 0.07, 0.135, 0.24, 0.002, 0]) {
      try {
        const guard = { ...c, limit: c.limit - margin, reserve: margin === 0 ? 0.003 : 0.009 }
        if (blocked(from, guard, loaded) || blocked(to, guard, loaded)) continue
        const path = search(from, to, guard, loaded)
        append(name, path, loaded)
        if (name === 'Deploy' || name === 'Approach') blend()
        return path
      } catch {
        continue
      }
    }
    throw Error(
      'No clear path for ' + name.toLowerCase() + '. Adjust the approach or height limit.',
    )
  }
  function face(target: number, loaded: boolean) {
    const delta = Math.atan2(sin(target - bearing), cos(target - bearing))
    if (abs(delta) < 1e-7) return
    const from = last()
    if (!inside(from, p, loaded)) throw Error('Tuck the arm before turning.')
    // Reserve the largest bumper projection swept through this turn. Small
    // yaw corrections near a wall should retain the measured setback.
    const lo = min(bearing, bearing + delta),
      hi = max(bearing, bearing + delta)
    const corner = Math.PI / 4 + (Math.ceil((lo - Math.PI / 4) / (Math.PI / 2)) * Math.PI) / 2
    const wide = corner <= hi ? BUMPER * Math.SQRT2 : max(extent(lo), extent(hi))
    const room = { x: from[3], z: from[4] }
    if (!fieldClear(room.x, room.z, wide)) fitField(room, wide + 0.01)
    if (!travel('Turn space', folded(room.x, room.z), loaded))
      throw Error('Insufficient turn clearance.')
    const q = last()
    const seconds = max(0.32, (1.875 * abs(delta)) / 4.3, Math.sqrt((5.774 * abs(delta)) / 8))
    schedule(
      abs(delta) > Math.PI / 2 ? 'Turn' : 'Square',
      loaded,
      () => q,
      seconds,
      undefined,
      delta,
    )
  }
  function goToPickup(name: string) {
    const floor = c.source === 'floor' || thrown(c)
    if (travel(name, approach.initial, false, pickupYaw, floor)) return
    if (floor) {
      // A robot already next to the piece can clip it with a corner if it
      // spins in place. Back out on the same radius just enough to turn.
      const from = last(),
        [px, , pz] = sourcePoint(c, incoming)
      const range = hypot(px - from[3], pz - from[4])
      if (req.deflection && range > 0 && range < 0.85) {
        // Back out along the measured radius before changing yaw. Moving
        // straight to the chosen grip radius can sweep across the cube.
        const away = 0.91 / range
        const retreat = folded(px + (from[3] - px) * away, pz + (from[4] - pz) * away)
        if (travel('Turn space', retreat, false, bearing, true)) {
          face(pickupYaw, false)
          if (!travel(name, approach.initial, false, pickupYaw, true))
            throw Error('No clear route to the piece.')
          return
        }
      }
      const delta = atan2(sin(pickupYaw - bearing), cos(pickupYaw - bearing))
      let r = range
      for (let i = 0; i <= 160; i++) {
        const a = bearing + (delta * i) / 160
        while (
          r < 0.82 &&
          !floorClear(c, px - r * cos(pickupYaw), pz - r * sin(pickupYaw), a, incoming)
        )
          r += 0.002
      }
      if (
        r > range &&
        !travel(
          'Turn space',
          folded(px - r * cos(pickupYaw), pz - r * sin(pickupYaw)),
          false,
          bearing,
          true,
        )
      )
        throw Error('The bumper needs room to turn.')
    }
    face(pickupYaw, false)
    if (!travel(name, approach.initial, false, pickupYaw, floor))
      throw Error('No clear route to the piece.')
  }
  // Keep measured coordinates through a shove or a Live handoff. If the
  // bumper is clear but inside a reserved corner, leave it at fixed yaw
  // with the arm tucked, then use the usual inflated route and turn checks.
  const measured = last()
  const radius = extent(bearing)
  if (!auto && !fieldClear(measured[3], measured[4], radius)) {
    const loaded = req.mode === 'score'
    const start = { x: measured[3], z: measured[4], yaw: bearing }
    const room = { x: start.x, z: start.z }
    fitField(room, radius + 0.01)
    if (
      !inside(measured, p, loaded) ||
      blocked(measured, c, loaded, false) ||
      !clearExit(start, room.x, room.z, BUMPER)
    )
      throw Error('No clear departure from the measured pose.')
    const dx = room.x - start.x,
      dz = room.z - start.z
    const distance = hypot(dx, dz)
    const at = (s: number): Pose => {
      const u = smooth(s)
      return [measured[0], measured[1], measured[2], start.x + dx * u, start.z + dz * u]
    }
    for (let i = 0; i <= 180; i++) {
      const q = at(i / 180)
      if (
        (!loaded &&
          (c.source === 'floor' || thrown(c)) &&
          !floorClear(c, q[3], q[4], bearing, incoming)) ||
        req.parked?.some((b) => max(abs(q[3] - b.x), abs(q[4] - b.z)) < b.radius + radius + 0.02)
      )
        throw Error('The measured departure is obstructed.')
    }
    schedule(
      'Turn space',
      loaded,
      at,
      max(0.18, (1.875 * distance) / DRIVE_SPEED, Math.sqrt((5.78 * distance) / DRIVE_ACCEL)),
      (u) => 30 * distance * u * u * (1 - u) ** 2,
    )
    phases.at(-1)!.measuredExit = true
  }
  const error = incoming ? 0 : offset(c)
  // Square up the nearest flat face, including a cube pushed in Live.
  // The matching print rotation keeps its world orientation unchanged.
  const quarter = Math.PI / 2
  const faceOffset = incoming
    ? Math.round((pickupYaw - incoming.at(incoming.duration).cargoYaw) / quarter) * quarter
    : req.mode !== 'score' && p === 'cube' && c.loose && !c.loose.roll
      ? (Math.round((pickupYaw - c.loose.yaw) / quarter) % 4) * quarter
      : 0
  const printFrame =
    incoming?.printFrame(faceOffset) ??
    req.printFrame ??
    (faceOffset ? turnPrintFrame(faceOffset, c.loose?.printFrame) : c.loose?.printFrame)
  let throwStart = 0
  let grab = 0,
    intakeStart = 0,
    drop = Infinity,
    free = Infinity
  let capture: ReturnType<typeof createCapture> | undefined
  const chute = tipFirst(c) ? coneFeed(c.seed) : undefined
  const feedYaw = pickupYaw + chuteSkew(c)
  if (req.mode !== 'score') {
    if (!roundTrip) goToPickup('To pickup')
    if (incoming) {
      // The player can throw as soon as the assignment is known. A later
      // cue must move the intake window too, even on a very short drive.
      // Keep the fixed overhead experiment on its original release clock.
      const lead = incoming.duration + (c.seed ? 0.05 + 0.075 * draw(c.seed, 3) : 0.12)
      const calibration = !c.seed && !req.throwSeed ? total - lead : 0
      throwStart = req.throwElapsed === undefined ? max(0, req.signal ?? calibration) : -req.throwElapsed
      if (c.seed && !roundTrip) pickupReady = throwStart + lead
      else if (total < throwStart + lead) {
        const stop = last()
        schedule('Tracking', false, () => stop, throwStart + lead - total)
      }
    }
    if (!roundTrip) arm('Approach', above, false)
    const moves = contactMoves(c)
    intakeStart = total
    // A prepositioned wrist still receives the entire feed from rest.
    if (chute)
      schedule(
        'Intake',
        false,
        () => pick,
        max(timeToSeat(chute, c.seed), chute.duration - intakeStart),
      )
    else append('Intake', [above, pick], false, moves.intake)
    grab = total
    capture = createCapture(
      c,
      commanded,
      grab,
      error,
      incoming
        ? {
            settled: throwStart + incoming.duration,
            at(t) {
              const free = incoming.at(t - throwStart)
              return { ...free, cargoYaw: free.cargoYaw + faceOffset, face: faceOffset }
            },
          }
        : false,
    )
    if (capture.caught) {
      append('Grip', [pick, pick], true, moves.grip)
      try {
        arm('Tuck', approach.initial, true)
      } catch (e) {
        if (tipFirst(c)) throw e
        // Keep a verified clearance route when a shelf edge or a low
        // height ceiling prevents folding in one pass.
        arm('Lift', approach.lift, true)
        arm('Tuck', approach.initial, true)
      }
    } else {
      // The intake sensor never closed. Retract empty, with the original
      // chassis pose, while the independent body finishes its fall.
      arm('Tuck', approach.initial, false)
      if (total < capture.settled) {
        const pose = last(),
          yaw = bearing
        phases.push({
          name: 'Locate',
          start: total,
          end: capture.settled,
          loaded: false,
          peak: 0,
          at: () => pose,
          yaw: () => yaw,
          speed: () => 0,
        })
        total = capture.settled
      }
    }
  }
  // The chute is already in motion before the hand has finished aiming.
  const feedStart = incoming
    ? throwStart
    : c.source === 'floor' && p === 'cube' && req.throwElapsed !== undefined
      ? -req.throwElapsed
      : max(0, chute ? grab - chute.duration : intakeStart)
  const driveStart = total
  // Construct the free fall only if an actual shove takes the rollers
  // away. Its clock starts with the player's push, even on a field switch.
  const unclaimed =
    chute && capture?.caught
      ? (release: number) => {
          const body = createCapture(c, commanded, grab, error, false, false)
          const shift = release - feedStart
          return {
            ...body,
            drop: body.drop + shift,
            impact: body.impact + shift,
            settled: body.settled + shift,
            at: (t: number) => body.at(t - shift),
          }
        }
      : undefined
  let route: Pose[] = [dock, place],
    deploy = Infinity
  const missed = capture?.caught === false
  if (!missed && req.mode !== 'pickup') {
    const liveNear = req.mode === 'score' && abs(last()[3] - bx) < 0.005
    const landing = folded(bx, liveNear ? last()[4] : goal.z + c.lateral)
    if (!travel('Drive', landing, true, 0)) {
      face(0, true)
      if (!travel('Drive', landing, true)) throw Error('No clear lane to the grid.')
    }
    if (!travel('Strafe', dock, true)) throw Error('No clear drive to this lane.')
    route = arm('Deploy', place, true)
    deploy = phases.at(-1)!.start
    // Verify the dock for two controller frames. The arm planner has
    // already delivered the scoring pose on its checked approach.
    schedule('Place', true, () => place, 0.04)
    drop = total
    append('Release', [place, withdraw], false, p === 'cone' ? 0.165 : 0.1)
    free = total
    // Once the rollers clear, stow while the piece settles.
    arm('Stow', dock, false)
  }
  const stowed = total
  const settled = free + flight.duration
  if (Number.isFinite(settled) && settled > total) {
    // A dock can face the grid at ±2π. Preserve that continuous heading
    // through the stationary interval for the angular acceleration solve.
    const stoppedYaw = bearing
    phases.push({
      name: 'Settle',
      start: total,
      end: settled,
      loaded: false,
      at: () => dock,
      yaw: () => stoppedYaw,
      peak: 0,
      speed: () => 0,
    })
    total = settled
  }
  if (roundTrip && !missed) {
    goToPickup('Return')
    arm('Approach', above, false)
  }
  if (p === 'cube' && (incoming || c.source === 'floor')) {
    // Plan the drive against the entire continuous fold. Only then mark
    // the point where the secured cube rises above the bumper, so the
    // passing controller can protect that first part of the departure.
    const i = phases.findIndex((phase) => phase.name === 'Tuck' && phase.loaded)
    if (i > 0 && phases[i - 1].name === 'Grip') {
      const fold = phases[i]
      let a = fold.start,
        b = fold.end
      for (let j = 0; j < 16; j++) {
        const t = (a + b) / 2
        const f = fk(fold.at(t), p)
        if (f.y - cubeExtent(f.pitch) < 0.225) a = t
        else b = t
      }
      if (b < fold.end)
        phases.splice(i, 1, { ...fold, name: 'Lift', end: b }, { ...fold, start: b })
    }
  }
  const comparison = Array.from({ length: 181 }, (_, i) => {
    const q = lerp(dock, place, i / 180)
    return { q, f: fk(q, p), reason: blocked(q, c, true) }
  })
  function commanded(t: number) {
    t = clamp(t, 0, total)
    const phase = phases.find((s) => t < s.end) ?? phases.at(-1)!
    const q = phase.at(t),
      f = fk(q, p),
      yaw = phase.yaw(t)
    const held = t >= grab && t < drop
    let cargo: number[], roll: number, insertion: number
    const vertical = !chute && !tipped(c)
    let rollerAngle =
      (vertical ? rollerTravel(p, grab - intakeStart, t - intakeStart) : FEED) / ROLLER_RADIUS
    const flightIn = t < grab ? incoming?.at(t - throwStart) : undefined
    if (t < grab) {
      const slide = chute?.left(grab - t)
      cargo = flightIn
        ? [...flightIn.cargo]
        : slide !== undefined
          ? chutePoint(c, slide)
          : feedPoint(c, intakeStart - t)
      roll = flightIn ? flightIn.roll : waitingRoll(c)
      const remaining = slide ?? f.y - cargo[1] - h
      insertion = phase.name === 'Intake' ? clamp(1 - remaining / feedLength(p), 0, 1) : 0
      if (tipped(c) && phase.name === 'Intake')
        insertion = smooth(clamp((t - intakeStart) / (grab - intakeStart), 0, 1))
      if (!vertical) {
        if (tipFirst(c) && remaining > frontContact) {
          // Spin up from rest. The tread advances the lead distance and
          // matches the incoming tip speed at the front roller plane.
          const lead = FEED - frontContact
          const u = clamp(1 - (remaining - frontContact) / (2 * lead), 0, 1)
          rollerAngle = (lead * u * u) / ROLLER_RADIUS
        } else rollerAngle = (FEED * insertion) / ROLLER_RADIUS
      }
    } else if (held) {
      cargo = [q[3] + cos(yaw) * (f.x - q[3]), f.y - h, q[4] + sin(yaw) * (f.x - q[3])]
      roll = objectRoll(p, f.pitch)
      insertion = 1
    } else {
      const body = flight.eject(t - drop, free - drop)
      cargo = [body.x, body.y - h, goal.z]
      roll = body.roll
      insertion = body.insertion
      rollerAngle -= body.angle
    }
    let cargoYaw = t < grab ? feedYaw : t < drop ? yaw : 0
    // Rotate the local cube frame by whole faces for the entire flight.
    // The renderer composes this *after* spin so the tilt axis is unchanged.
    if (flightIn) cargoYaw = flightIn.cargoYaw + faceOffset
    if (t < grab && c.loose && !flightIn) cargoYaw = c.loose.yaw + faceOffset
    const speed = phase.speed(t)
    return {
      q,
      f,
      cargo,
      cargoYaw,
      bank: flightIn?.bank ?? (t < grab ? (c.loose?.bank ?? 0) : 0),
      face: flightIn ? faceOffset : 0,
      phase,
      speed,
      yaw,
      roll,
      insertion,
      rollerAngle,
      held,
      drawForce: 0,
    }
  }
  function sample(t: number) {
    const command = commanded(t)
    if (!capture || (capture.caught && (t >= grab || (t < capture.contact && !error))))
      return command
    return { ...command, ...capture.at(t), held: false }
  }
  function forces(t: number) {
    const { q, held, yaw, rollerAngle, drawForce } = sample(t),
      dt = 0.01
    const before = sample(t - dt),
      after = sample(t + dt)
    // A finite-difference acceleration at the Live → plan seam needs
    // the incoming velocity, otherwise the first frame looks impulsive.
    if (req.brake && t < dt) {
      const start = sample(0),
        probe = sample(0.001)
      before.q = lerp(start.q, probe.q, (t - dt) / 0.001)
      before.yaw = start.yaw + (t - dt) * req.brake.omega
    }
    const roller = rollerMotor(
      before.rollerAngle,
      rollerAngle,
      after.rollerAngle,
      dt,
      c.piece,
      t >= free ? 0 : !chute && !tipped(c) && t < grab ? drawForce : undefined,
    )
    const forces = dynamics(
      c,
      held,
      before.q,
      q,
      after.q,
      dt,
      yaw,
      (after.yaw - before.yaw) / (2 * dt),
      (after.yaw - 2 * yaw + before.yaw) / dt ** 2,
    )
    return { ...forces, roller, usage: max(forces.usage, roller.usage) }
  }
  return {
    c,
    prepared: {
      key,
      score: { bx, place, withdraw, tests, feasible },
      drives,
      timings,
    } satisfies PreparedMotion,
    incoming,
    printFrame,
    capture,
    unclaimed,
    missed,
    phases,
    total,
    driveStart,
    stowed,
    deploy,
    grab,
    drop,
    free,
    settled,
    flight: missed ? { ...flight, scored: false } : flight,
    intakeStart,
    feedStart,
    sample,
    goal,
    tests: tests + approach.tests,
    feasible: feasible + approach.feasible,
    comparison,
    route,
    pick,
    place,
    initial,
    dock,
    forces,
    req,
  }
}
export type Plan = ReturnType<typeof plan> & {
  agreement?: import('./agreement').GridAgreement
  teammateScores?: import('./match').TeammateScore[]
  alliesAt?: (t: number) => import('./alliance').AllyState[] | undefined
  // A cut can put the measured wrist behind the already released cone.
  // This is the nominal release on the remaining joint trajectory.
  slideStart?: number
  estimateAt?: (t: number, smooth?: boolean) => import('./perception').Estimate | undefined
  historyAt?: (t: number) => import('./contacts').Continuation | undefined
  observedAt?: (t: number, readTwist?: boolean, playback?: { start: number; time: number }) => {
    twist?: import('./physics').Twist
    wheelRequest?: Pick<import('./physics').Twist, 'vx' | 'vz'>
    trackingError?: number
    plan: Plan
    elapsed: number
    drive?: number
    arm?: number
    printed?: PrintFrame
    intent?: import('./passing').Intent
    since?: number
  }
  lostThrow?: boolean
  // Last delivered pass image. Empty means absence at the expected spot.
  passNotice?: { time: number; flight?: Request['deflection'] }
  sightedAt?: number
  // Physical replay state. Steering only sees the issued cue.
  queuedAt?: number
  withheld?: { cue: number; time: number }
}
