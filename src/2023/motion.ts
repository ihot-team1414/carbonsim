import {
  cubicSpline,
  segmentDistanceSquared as distSq,
  slew,
  weightedPath,
} from '../../shared/planning'
import {
  byHand,
  exitOf,
  release,
  releaseHold,
  retreat,
  taskOf,
  throwFor,
  type Flight,
  type Release,
} from './rollouts'
import {
  carrying,
  pieceAt,
  practise,
  supply,
  tipsIn,
  traySpot,
  turned,
  type Practice,
} from './practice'
import { carbon as published, pickup as stroke, placing, tray } from './pieces'
import { rigged, technique, type Row } from './pieces/technique'
import { teamLimits } from './team/drivetrain'
import { intercept } from './intercept'
import { draw, offset } from './variation'
import { joinDrive } from './handoff'
import { clearExit } from './fieldContact'
import { approachPhase, BUMPER_EXIT_SPEED } from './approach'
export { BUMPER_EXIT_SPEED, EXTEND_SPEED } from './approach'
import {
  thrown,
  type Config,
  type Pose,
  type Body,
  type Piece,
  cubeCore,
  cubeRadius,
  H,
  BUMPER,
  DRIVE_ACCEL,
  STEP,
  RAD,
  clamp,
  names,
  limits,
  jointTime,
  CONE_REACH,
  ROLLER_HALF_WIDTH,
  ROLLER_RADIUS,
  HAND,
  CUBE_REACH,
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
  chuteStance,
  FIELD_CENTER_X,
  FIELD_CENTER_Z,
  FIELD_MAX_Z,
  FIELD_MIN_Z,
} from './fieldLayout'
export { GRID, HIGH_X, HIGH_Z, LOW_X, LOW_Z }
import { retime, dynamics, rollerMotor, swerve, weights, type Twist } from './physics'
import { onStation } from './terrain'
import { mechanismOf } from '../../shared/physics/rigid'
const carbon = rigged(published)
export const STATION_X = HIGH_X + 0.962
/** Stops with the bumper on the wall, but for what a route along it has to keep. */
const against = BUMPER + 0.006
const TRAY_STOP_X = HIGH_X + against,
  CHUTE_STOP_Z = FIELD_MAX_Z - against
/** Middle of the lane to each tray of the double substation, where its player
 *  sets a piece so that a bumper clears the divider and the rail. */
export const CONE_Z = traySpot(1, 'cone').at[2],
  CUBE_Z = traySpot(2, 'cube').at[2],
  CHUTE_Z = LOW_Z - 1.105
export const FIELD_HALF_WIDTH = (FIELD_MAX_Z - FIELD_MIN_Z) / 2
/** What the drive software allows, and the motors can keep up. */
export const DRIVE_SPEED = teamLimits.maxSpeed
// Keep both loose pieces in open carpet. The reach setting moves the
// chassis around a stationary target, never the target under the intake.
export const FLOOR_X = FIELD_CENTER_X
export const minReach = (p: Piece) => (p === 'cone' ? 0.62 : 0.84)
// Keep the field and shelf fixed. A cube can be drawn in from closer to
// the tray, reducing the distance the wrist has to cover on the way out.
/** Slope of the chute, degrees. */
export const CHUTE_PITCH = 35
/** Where a cone from the chute meets the hand. */
const lip = { height: 0.7, z: LOW_Z - 0.09 }
/** The arm at a substation, as multiplayer uses it: in place, waiting in front of the
 *  piece until the robot has rolled up, and on the way there and back. */
function atWall(job: 'shelf' | 'single', p: Piece, bx: number, z: number) {
  const { pose, ready, via = pose } = technique(carbon, job, p)!
  const at = ([a, b, w]: readonly number[]): Pose => [a / RAD, b / RAD, w / RAD, bx, z]
  return { pick: at(pose), above: at(ready ?? pose), back: (ready ? [ready, via] : [via]).map(at) }
}
/** A move the way the real-time arm makes it, through its waypoints at speed. It
 *  matters: the wrist is round before the shoulder sweeps the hand onto a cone. */
function swing(from: Pose, legs: Pose[]) {
  const joints = (q: Pose) => q.slice(0, 3).map((v) => v * RAD)
  const step = 1 / 120
  const all = mechanismOf(carbon).trace(joints(from), legs.map(joints), step)
  // A spline through every step, so that it starts and ends quite still.
  const at = cubicSpline(
    all.map((q): Pose => {
      // A joint at its stop must not end up past it by the last digit.
      const [a, b, c] = q.map((v, i) => clamp(v / RAD, limits[i][0] + 1e-6, limits[i][1] - 1e-6))
      return [a, b, c, from[3], from[4]]
    }),
  )
  // As in `fit`, leave 0.1% so that no sample comes out above a joint's rate.
  return { at, seconds: 1.001 * (all.length + 1) * step }
}
export { tipsIn as tipFirst }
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
  return { x, y, z, rest: cone && c.row !== 2 ? y - 0.306 : y }
}
/** How far out on the hand a piece from a substation sits, metres. */
const held = { cone: 0.46, cube: 0.28 }
/** What a round part runs into at the double substation, `u` metres past the front
 *  of the shelf and `v` up. The tray sticks out of an opening, with a panel behind. */
function shelfHit(u: number, v: number, r: number) {
  if (u + r > 0 && v - r < 0.945 && v + r > 0.565) return 'Shelf edge'
  if (u + r > 0.355 && v > 0.9) return 'Double station wall'
  return ''
}
/** The same at the single substation, past the guardrail, in line with the opening. */
function chuteHit(u: number, v: number, r: number) {
  const lip = 0.0804 // m from the rail's face to the opening
  if (u + r < -0.037) return ''
  // The apron slopes from the rail up to the lip.
  if (v - r < 0.467 + 1.73 * clamp(u + r + 0.037, 0, 0.104)) return 'Chute wall'
  const deep = u + r - lip
  if (deep <= 0) return ''
  const open = v - r > 0.655 + 0.7 * deep && v + r < 1.145 + 0.69 * deep
  return open ? '' : 'Chute wall'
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
  // A held cube is drawn 5 cm deeper into the hand than `tool` puts it.
  const tilt = q[0] + q[1] + q[2]
  const bottom = p === 'cube' ? y + 0.05 * abs(cos(tilt * RAD)) - cubeExtent(tilt) : y - halfHeight
  // The flange of a cone on its side stays on the carpet as the hand closes.
  const sag = cone && tipped(c) ? 0.03 : 0
  if (loaded && bottom < -0.0001 - sag) return 'Piece below floor'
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
  if (c.facing !== undefined && overRail(q, c.facing, pose, cone)) return 'Rail'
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
    // How far past the bumper's wall, and how high, a round part of the hand is.
    const wall = low ? FIELD_MAX_Z - q[4] : base - HIGH_X
    const hits = low ? chuteHit : shelfHit
    const cos1 = cos(tilt * RAD),
      sin1 = sin(tilt * RAD)
    for (let i = 0; i <= 8; i++) {
      const r = i / 8
      const u = wx + r * (mx - wx) - base - wall,
        v = wy + r * (my - wy)
      const why = hits(u, v, 0.05)
      if (why) return why
    }
    if (!loaded) return ''
    if (cone) {
      // Its base stands across the hand. The rest of it is between the wheels.
      const [bx, by] = [wx + held.cone * cos1 - base - wall, wy + held.cone * sin1]
      // On the slide it lies on its own edge, so only the shelf minds that.
      if (low) return bx > 0.2 ? 'Chute clearance' : ''
      for (const off of [-0.1, 0, 0.1])
        if (shelfHit(bx - off * sin1, by + off * cos1, 0.01)) return 'Shelf clearance'
      return ''
    }
    const u = wx + held.cube * cos1 - base - wall,
      v = wy + held.cube * sin1
    return hits(u, v, cubeExtent(tilt) - 0.02) ? 'Shelf clearance' : ''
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
const railTop = 0.508
const substation = 5.6 // m from the middle of the field to where its wall begins
/** Whether the hand, or a cone in it, would go through the rail on either side of
 *  the field when the robot faces `yaw`. It may go over the top. */
function overRail(q: Pose, yaw: number, f: ReturnType<typeof fk>, cone: boolean) {
  const n = sin(yaw),
    side = ROLLER_HALF_WIDTH * abs(cos(yaw))
  const through = (u: number, v: number, wide: number) => {
    const z = q[4] + (u - q[3]) * n,
      x = q[3] + (u - q[3]) * cos(yaw)
    // The substations stand on the far side, and their wall goes all the way up.
    const wall = abs(x - FIELD_CENTER_X) + wide > substation
    if (v > railTop && !wall) return false
    return z + wide > FIELD_MAX_Z || (v < railTop && z - wide < FIELD_MIN_Z)
  }
  if (abs(n) * (max(f.wx, f.mx, f.x) - q[3] + 0.15) + side + abs(q[4] - 1.26) < 4) return false
  const pitch = f.pitch * RAD,
    dx = cos(pitch),
    dy = sin(pitch)
  for (let i = 0; i <= 6; i++) {
    const along = (i / 6) * (HAND + ROLLER_RADIUS)
    for (const off of [-0.062, 0.062])
      if (through(f.wx + along * dx - off * dy, f.wy + along * dy + off * dx, side)) return true
  }
  for (let i = 0; i <= 4; i++) {
    const r = i / 4
    if (through(f.wx + r * (f.ex - f.wx), f.wy + r * (f.ey - f.wy) - 0.035, 0.04)) return true
  }
  // The flange of a cone reaches past the wheels, and is as wide as it is tall.
  return (
    cone &&
    [-0.107, 0.107].some((off) => through(f.x - off * dy, f.y + off * dx, 0.107 * abs(cos(yaw))))
  )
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
// Only the three relative angles move on the 9° lattice. The two base
// coordinates remain fixed until the direct connection to the goal.
export function search(a: Pose, b: Pose, c: Config, loaded: boolean) {
  const step = 9
  const path = weightedPath(a, b, {
    distance,
    weight: 1.65,
    tolerance: 0.001,
    maxExpansions: 28000,
    connectWithin: 125,
    key: (q) => Math.round(q[0]) * 1e6 + Math.round(q[1]) * 1e3 + Math.round(q[2]),
    *neighbors(q): Iterable<Pose> {
      for (let i = -1; i < 2; i++)
        for (let j = -1; j < 2; j++)
          for (let k = -1; k < 2; k++) {
            if (!i && !j && !k) continue
            yield [q[0] + i * step, q[1] + j * step, q[2] + k * step, a[3], a[4]]
          }
    },
    blocked: (q) => !!blocked(q, c, loaded),
    clear: (p, q, edge) =>
      clear(p, q, c, loaded, edge === 'step' ? 1.1 : edge === 'shortcut' ? 0.75 : 1.6),
  })
  if (!path) throw Error('No clear joint path with these limits.')
  return path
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
    const curve = cubicSpline(controls)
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
    const interpolate = !shelf
      ? raw
      : (s: number) => {
          const q = raw(s)
          if (s <= 0 || s >= 1) return q
          const f = fk(q, c.piece)
          const lift = 0.121 * smooth(min(1, 2 * s)) * smooth(min(1, (1 - s) / 0.4))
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
  }
  name: string
  start: number
  end: number
  at: (t: number) => Pose
  /** The same movement by the seconds left in it, whatever clock it is on. */
  tail?: (left: number) => Pose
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
type Throw = Flight
function playerThrow(c: Config, seed = c.seed) {
  return throwFor(seed, c.pickupVariant === 'railPass')
}

/** A player keeps to the time of the call, while the robot may lose some. */
export const timedThrow = (p: Plan) => !!p.incoming && thrown(p.c)
export function sourcePoint(c: Config, incoming?: Throw) {
  if (incoming || thrown(c)) {
    const { x, z } = (incoming ?? playerThrow(c)).landing
    return [x, 0, z]
  }
  if (c.source === 'floor' && c.loose) return [c.loose.x, c.loose.y, c.loose.z]
  if (c.source === 'high') {
    const inner = (c.piece === 'cone') !== (c.pickupVariant === 'otherShelf')
    return [STATION_X - 1.095, tray.top, inner ? CONE_Z : CUBE_Z]
  }
  if (tipsIn(c)) return [LOW_X, lip.height, lip.z]
  return [FLOOR_X + c.side * 1.203, 0, 0]
}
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
    ? { x: LOW_X + chuteStance, z: CHUTE_STOP_Z, yaw: Math.PI / 2 }
    : { x: TRAY_STOP_X, z: sourcePoint(c)[2], yaw: Math.PI }
}
/** Room that a cone standing on the carpet needs around it to be folded in. */
const coneSwing = 0.31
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
    // The hand comes down beyond the piece and to both sides of it, so next to a
    // rail it only fits square to it. Against the rail it stops a little short, and
    // the wheels draw the piece the rest of the way.
    let front = c.piece === 'cone' ? 0.085 : HAND + ROLLER_RADIUS - CUBE_REACH + 0.004
    // It also unfolds further out than that. A rail is low enough to do it over the
    // top, the wall beside a chute is not.
    if (pz > FIELD_CENTER_Z && abs(px - FIELD_CENTER_X) > substation - 0.3) front += 0.22
    for (let i = 0; i < 180; i++) {
      const yawAt = angle + (2 * Math.PI * i) / 180
      const u = cos(yawAt),
        v = sin(yawAt)
      const side = (ROLLER_HALF_WIDTH + (c.piece === 'cone' ? 0.03 : 0.004)) * abs(u)
      const over = max(
        pz + front * v + side - FIELD_MAX_Z,
        FIELD_MIN_Z - (pz + front * v - side),
        0,
      )
      const short = over ? over / max(abs(v), 0.01) : 0
      const fits = short < (c.piece === 'cone' ? 0.001 : 0.04)
      const back = r + (fits ? short : 0)
      const bx = px - back * u,
        bz = pz - back * v
      if (!fieldClear(bx, bz, extent(yawAt) + 0.005) || onStation(bx, bz, yawAt)) continue
      const rotation = abs(atan2(sin(yawAt - yaw), cos(yawAt - yaw)))
      const effort = hypot(bx - x, bz - z) + 0.36 * rotation + (fits ? 4 * short : 50)
      if (effort < cost) {
        cost = effort
        choice = { x: bx, z: bz, yaw: yawAt, reach: r }
      }
    }
    if (choice) return choice
  }
  return { x: px - r * cos(angle), z: pz - r * sin(angle), yaw: angle, reach: r }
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
  const heading = incoming?.seen ? incoming.yaw : c.piece === 'cube' ? c.loose?.yaw : undefined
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
  const site: { x: number; z: number; yaw: number; reach?: number } =
    catchSite ?? (floor ? floorApproach(c, from[3], from[4], yaw) : startingBase(c))
  const reach = site.reach ?? hypot(fieldX - site.x, fieldZ - site.z)
  // A driver stops a little to one side. Thrown cubes allow for that above.
  const { x: bx, z } = catchSite ?? aside(c, site)
  if (floor && onStation(bx, z, site.yaw)) throw Error('No clear route to the piece.')
  if (c.loose && !fieldClear(c.loose.x, c.loose.z, 0)) throw Error('The piece is off the field.')
  const x = bx + reach
  // How far to the side of the hand's middle the piece will be held.
  const spot = supply(c)?.position ?? (tipsIn(c) ? [LOW_X, 0, 0] : [fieldX, 0, fieldZ])
  const across = catchSite ? 0 : (spot[2] - z) * cos(site.yaw) - (spot[0] - bx) * sin(site.yaw)
  const initial = folded(bx, z)
  const at = (height: number, { dx = 0, pitch = stroke[p].pitch as number } = {}) =>
    ik(x + dx, y + height, pitch, -1, p, bx, z)
  const poses = { initial, yaw: site.yaw, across, tests: 1, feasible: 1 }
  if (!floor) {
    // With the bumper on the wall the hand is where it has to be. The wheels, and at
    // the chute the slide, do the rest. It folds by the way it came.
    const { pick, above, back } = atWall(c.source === 'low' ? 'single' : 'shelf', p, bx, z)
    if (blocked(pick, c, true)) throw Error('The station is obstructed.')
    return { ...poses, pick, above, lift: back.at(-1)!, back }
  }
  if (tipped(c)) {
    // Just above the carpet, the hand reaches forward over the tip until the wheels
    // have the cone. Then straight up, or its base would drag on the carpet.
    const { pitch, height, start } = fallenStroke
    const level = (h: number, dx = 0) => at(h - y, { dx, pitch })
    const above = level(height, start - reach),
      pick = level(height),
      lift = level(0.5)
    if (!above || !pick || !lift || !clear(above, pick, c, false) || !clear(pick, lift, c, true))
      throw Error('No clear pickup along the fallen cone axis.')
    return { ...poses, pick, above, lift }
  }
  // Straight down onto the piece with the wheels running. They draw it in from
  // there, so a miss leaves it standing on its own support.
  const { height, ahead: dx } = stroke[p]
  const rise = min(hover[p], c.limit - 0.062 - y - height - (p === 'cone' ? CONE_REACH : 0.15))
  const pick = at(height, { dx }),
    above = at(height + rise, { dx }),
    lift = at(p === 'cone' ? 0.3 : 0.45, { dx })
  if (!pick || blocked(pick, c, false)) throw Error('No vertical approach for the ' + p + '.')
  if (!above || !lift || !clear(above, pick, c, false)) throw Error('Pickup is obstructed.')
  return { ...poses, pick, above, lift }
}
/** Under a cone that lies on its side. `height` is above the carpet, and `start`
 *  is how far out the hand comes down, which is just clear of the bumper. */
const fallenStroke = { pitch: -3, height: 0.08, start: 1.1 }
/** Height of the hand above the bottom of its stroke. It clears a waiting piece
 *  while the robot is still rolling up to it. */
const hover = { cone: 0.27, cube: 0.128 }
/** Where a robot really stops, given how well its driver lined up. */
function aside(c: Config, { x, z, yaw }: { x: number; z: number; yaw: number }) {
  const error = offset(c)
  for (const side of [error, -error]) {
    const at = { x: x + side * sin(yaw), z: z - side * cos(yaw) }
    if (!error || fieldClear(at.x, at.z, extent(yaw))) return at
  }
  return { x, z }
}
function contactMoves(c: Config) {
  // Time for the stroke, then for the wheels to take hold at the bottom of it. They turn
  // slowly for a cube on a tray, and draw it in against the rail first.
  const tray = c.source === 'high' && c.piece === 'cube'
  return {
    grip: 0.025,
    intake: tipped(c) ? 0.34 : 0.2,
    seat: tipped(c) ? 0.2 : tray ? 0.35 : 0.07,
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
    moves.seat +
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
export { score as scoringMotion }
/** Where multiplayer lets go of a cube: metres past the grid's front edge, height and
 *  pitch, as in `placing`. */
function taught(row: number) {
  const { pose, reach } = technique(carbon, taskOf(row) as Row, 'cube')!
  const [a, b, w] = pose
  return fk([a / RAD, b / RAD, w / RAD, -reach, 0], 'cube')
}
const drawnBack = { cone: 0, cube: 0.1 } // m the hand draws back to be clear
function score(
  c: Config,
  bx: number,
  z = target(c).z,
  speed?: number,
): { place: Pose; withdraw: Pose; flight: Release; tests: number; feasible: number } {
  const { piece: p, row } = c
  const { x, y, pitch } = byHand(c) ? taught(row) : placing[p][row]
  // Where the piece should go from the hand, seen at the measured pitch. A cone
  // aims its tip at the post. A cube leaves through the underside of the hand.
  const toward = p === 'cone' ? 0.3 : 0.25
  const heading = (tilt: number) => (p === 'cone' ? tilt : tilt - 90) * RAD
  const aim = { x: x + toward * cos(heading(pitch)), y: y + toward * sin(heading(pitch)) }
  let tests = 0,
    feasible = 0,
    miss = false
  // The measured pose always scores. A low ceiling or a long gap can put it out
  // of reach, so then try the nearest pitch that lets go over the same spot.
  for (const change of [0, -4, 4, -8, 8, -12, 12, -16, 16, -22, 22, -28, 28]) {
    tests++
    const tilt = pitch + change,
      way = heading(tilt)
    const at = (back: number) =>
      ik(
        GRID + aim.x - (toward + back) * cos(way),
        aim.y - (toward + back) * sin(way),
        tilt,
        -1,
        p,
        bx,
        z,
      )
    const place = at(0),
      withdraw = at(drawnBack[p])
    if (!place || !withdraw || blocked(place, c, true, true, 0.003)) continue
    if (!clear(place, withdraw, c, false, 0.7)) continue
    feasible++
    // Try the launch, not just the arm pose. A tilt can reach and still miss.
    const flight = release(p, row, place, withdraw, speed ?? exitOf(c), c.source)
    if (!flight.scored && speed === undefined) {
      miss = true
      continue
    }
    return { place, withdraw, flight, tests, feasible }
  }
  throw Error(
    miss
      ? 'This release misses the selected node.'
      : 'No scoring solution at this gap. Drive closer or raise the height limit.',
  )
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
  /** Where the piece already in the hand sits, metres to its right. */
  across?: number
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
  /** The player has answered this call and is winding up. */
  winding?: boolean
  // Where a struck cube was last seen to be going. It belongs to this delivery
  // and its replay clock. A later score must not inherit it from Config.
  deflection?: Flight
  // Dynamics lab only. Change the launch without changing the IK solution.
  exitSpeed?: number
  yaw?: number
}

// A new traffic recording can introduce contact while the wrist is already
// out. Withdraw from the measured joint angles before asking for a new lane.
export function withdrawFrom(
  q: Pose,
  yaw: number,
  c: Config,
  loaded: boolean,
  // Fold straight in even with the hand out over a bumper that touches the wall.
  force = false,
): Request['brake'] {
  const final = folded(q[3], q[4])
  if (distance(q, final) < 1e-5) return
  const measuredExit = !fieldClear(q[3], q[4], extent(yaw))
  function retract() {
    // Something solid can press the arm to where no plan would put it, such as
    // against its own bumper. Fold up from there, and stay clear once it is.
    if (force && blocked(q, c, loaded, false)) {
      const interpolate = (s: number) => lerp(q, final, smooth(s))
      let free = false
      for (let i = 1; i <= 100; i++) {
        const clear = !blocked(interpolate(i / 100), c, loaded, false)
        if (free && !clear) throw Error('No way to fold from the measured pose.')
        free ||= clear
      }
      return { interpolate, seconds: max(0.16, 1.875 * jointTime(q, final)) }
    }
    if (!measuredExit) return transfer(c, 'Retract', search(q, final, c, loaded), loaded)
    // A nearly stowed wrist can still be moving at a handoff. Inside a
    // reserved corner allow only a direct fold entirely within the bumper.
    const x = q[3],
      z = q[4]
    if (!force && !clearExit({ x, z, yaw }, x, z, BUMPER)) throw Error('Blocked measured bumper.')
    const interpolate = (s: number) => lerp(q, final, smooth(s))
    const samples = max(100, Math.ceil(4 * distance(q, final)))
    for (let i = 0; i <= samples; i++) {
      const p = interpolate(i / samples)
      if ((!force && !inside(p, c.piece, loaded)) || blocked(p, c, loaded, false))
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
    req.winding,
    req.deflection?.landing,
    req.deflection?.duration,
    req.deflection?.yaw,
    req.exitSpeed,
    req.across,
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
    goal = target(c)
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
  // A piece held off centre has to be let go off centre.
  // Further off than the hand is wide, there will be no piece.
  const { across } = approach
  const seat =
    req.mode === 'score' ? (req.across ?? 0) : abs(across) < ROLLER_HALF_WIDTH ? across : 0
  const lane = square(goal.z - seat)
  let bearing = auto ? pickupYaw : (req.yaw ?? 0)
  // As in multiplayer, the bumper is on the grid then.
  const standoff = byHand(c)
    ? max(c.gap, [0.004, 0.004, 0.08][c.row])
    : c.gap + (placing[p][c.row].stand ?? 0)
  let bx = saved?.score.bx ?? GRID - BUMPER - standoff
  let result: ReturnType<typeof score> | PreparedMotion['score'] | undefined = saved?.score
  // Close excessive standoff in 1 cm steps only if the arm cannot solve at the actual stop.
  while (!result) {
    try {
      result = score(c, bx, lane, req.exitSpeed)
    } catch (e) {
      if (bx >= GRID - BUMPER) throw e
      bx = min(GRID - BUMPER, bx + 0.01)
    }
  }
  const dock = folded(bx, lane)
  const { place, withdraw, tests, feasible } = result
  const flight =
    'flight' in result
      ? result.flight
      : release(p, c.row, place, withdraw, req.exitSpeed ?? exitOf(c), c.source)
  const phases: Phase[] = []
  // On the carpet, the hand has to unfold and fold clear of the rail.
  const carpet = c.source === 'floor' || thrown(c) ? { ...c, facing: pickupYaw } : c
  const back = 'back' in approach ? approach.back : undefined
  const over = back?.at(-1)
  let arena = carpet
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
    const end = total
    const fraction = (t: number) => clamp((t - start) / duration, 0, 1)
    // The next drive takes over in the middle of this one, and the worker rebuilds
    // it on another clock. Both have to get the same bits.
    const tail =
      name === 'Stow' ? (left: number) => interpolate(clamp(1 - left / duration, 0, 1)) : undefined
    phases.push({
      name,
      start,
      end: total,
      loaded,
      peak,
      speed: (t) => (velocity ? velocity(fraction(t)) / duration : 0),
      at: (t) => (tail && t > start ? tail(end - t) : interpolate(fraction(t))),
      tail,
      yaw: (t) => yawAt(fraction(t)),
    })
  }
  function append(name: string, points: Pose[], loaded: boolean, seconds?: number) {
    const path = transfer(arena, name, points, loaded, seconds)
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
    // The hand is out before the bumper gets to a station, and must not arrive sideways.
    const runIn: [number, number] | undefined =
      over && !loaded && to === approach.initial && hypot(to[3] - from[3], to[4] - from[4]) > 0.8
        ? [to[3] - 0.4 * cos(pickupYaw), to[4] - 0.4 * sin(pickupYaw)]
        : undefined
    const known = saved?.drives[drives.length]
    const laneCurve = known
      ? known.line && restoreLine(from, known.line)
      : lanePath(from, to, avoidPiece, lane, line, req.parked, loaded && p === 'cone', runIn)
    const path = laneCurve ?? fitDrive(from, to, c, loaded, avoidPiece)
    // With the bumper flat on a wall, the start of a curve can dip into it by a hair.
    // Let it, if there is no other way off that wall.
    let hair = 0
    const inField = (q: Pose, radius: number, angle: number) => {
      const near = max(0, 1 - hypot(q[3] - from[3], q[4] - from[4]) / 0.05)
      return fieldClear(q[3], q[4], radius - (angle === bearing ? near * hair : 0))
    }
    // A fast bumper can straddle a divider corner between two detour
    // samples even at constant heading. Reserve the travel to the nearest
    // sample, tapering only within the last 30 cm of a precise stop.
    function driveClear(q: Pose, angle: number, guard = 0.01) {
      const radius = extent(angle)
      if (!inField(q, radius + (line ? guard : 0), angle)) {
        if (!line) return false
        const distance = min(
          hypot(q[3] - from[3], q[4] - from[4]),
          hypot(q[3] - to[3], q[4] - to[4]),
        )
        if (distance >= 0.3 || !inField(q, radius + (guard * distance) / 0.3, angle)) return false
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
            if (!inField(q, extent(angle), angle)) {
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
    let turn = known ? known.turn : chooseTurn()
    if (!known && !turn) {
      hair = 1e-3
      turn = chooseTurn()
    }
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
      (q) => !blocked(q, arena, reach.loaded, true, 0.002) && !(over && sweeps(q)),
      req.predict,
      max(active?.cursor ?? 0, ready > drive.end ? ready - (reach.end - reach.start) : 0),
    )
    if (!combined) return
    phases.splice(-2, 2, { ...drive, end: combined.start }, combined)
    total = combined.end
  }
  function arm(name: string, to: Pose, loaded: boolean) {
    const from = last()
    // If there is no way that keeps clear of the rail, brush along it.
    for (const field of arena === c ? [c] : [arena, c]) {
      arena = field
      for (const margin of [0.025, 0.07, 0.135, 0.24, 0.002, 0]) {
        try {
          const guard = {
            ...field,
            limit: c.limit - margin,
            reserve: margin === 0 ? 0.003 : 0.009,
          }
          if (blocked(from, guard, loaded) || blocked(to, guard, loaded)) continue
          const path = search(from, to, guard, loaded)
          append(name, path, loaded)
          if (name === 'Deploy' || name === 'Approach') blend()
          return path
        } catch {
          continue
        }
      }
    }
    throw Error(
      'No clear path for ' + name.toLowerCase() + '. Adjust the approach or height limit.',
    )
  }
  /** Whether the hand is already inside a station while the robot still slides over to
   *  its place. It would hit the panel beside the chute, or push the piece along. */
  function sweeps(q: Pose) {
    const { initial } = approach
    const { mx, wx } = fk(q, p)
    const reach = max(mx, wx) - q[3] + 0.05
    if (c.source === 'high') return reach > q[3] - HIGH_X && abs(q[4] - initial[4]) > 0.1
    // The opening is hardly wider than the hand, and past its panel is only a rail.
    const off = (x: number) => abs(x - LOW_X - chuteStance)
    const room = max(0.02, off(initial[3]) + 0.005)
    return reach > FIELD_MAX_Z + 0.08 - q[4] && off(q[3]) > room && off(q[3]) < 0.65
  }
  /** The share of its reach that the hand spends waiting in front of the piece. */
  let poised = 0
  /** Get the hand ready for the piece. At a wall it goes the way it was taught. */
  function reachOut() {
    if (!over) return arm('Approach', above, false)
    const out = swing(last(), [over, above])
    // A hand that waits in front of the piece goes on to it as the robot rolls up, so it
    // has to be there a little earlier.
    const wait = distance(above, pick) > 1e-6 ? 0.15 : 0
    const whole = out.seconds + wait
    schedule('Approach', false, (u) => out.at(min(1, (u * whole) / out.seconds)), whole)
    blend()
    poised = wait / whole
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
    if (tipped(c)) goAround(name)
    face(pickupYaw, false)
    if (!travel(name, approach.initial, false, pickupYaw, floor))
      throw Error('No clear route to the piece.')
  }
  // A cone on its side can only be taken by its point. When the robot is behind
  // it, drive past on the side that is nearer and has the room.
  function goAround(name: string) {
    const from = last()
    const [x, , z] = sourcePoint(c)
    const { initial } = approach
    const r = hypot(initial[3] - x, initial[4] - z)
    const sides = [-1, 1]
      .map((side) => folded(x - side * r * sin(pickupYaw), z + side * r * cos(pickupYaw)))
      .filter((q) => fieldClear(q[3], q[4], BUMPER * Math.SQRT2) && !onStation(q[3], q[4], bearing))
      .sort((a, b) => distance(from, a) - distance(from, b))
    for (const q of sides) if (travel(name, q, false, bearing, true)) return
  }
  // The base of a cone swings outward as the wrist folds, and a rail or divider
  // beside it would knock it out of the wheels. Slide away with it first.
  function clearRail() {
    const from = last()
    const [x, , z] = sourcePoint(c)
    const room = { x, z }
    if (fieldClear(x, z, coneSwing)) return
    fitField(room, coneSwing)
    const dx = room.x - x,
      dz = room.z - z
    const at = (s: number): Pose => {
      const u = smooth(s)
      return [from[0], from[1], from[2], from[3] + dx * u, from[4] + dz * u]
    }
    const radius = extent(bearing)
    for (let i = 1; i <= 24; i++) {
      const q = at(i / 24)
      if (!fieldClear(q[3], q[4], radius) || onStation(q[3], q[4], bearing)) return
      if (req.parked?.some((b) => max(abs(q[3] - b.x), abs(q[4] - b.z)) < b.radius + radius + 0.02))
        return
    }
    const distance = hypot(dx, dz)
    schedule(
      'Back off',
      true,
      at,
      max(0.18, (1.875 * distance) / DRIVE_SPEED, Math.sqrt((5.78 * distance) / DRIVE_ACCEL)),
      (u) => 30 * distance * u * u * (1 - u) ** 2,
    )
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
      // The foam may lean on a wall already, or a corner stand between two dividers of the
      // grid. On the way straight out nothing else may get in the way.
      ![0, 0.05, 0.1, 0.2].some((lean) => clearExit(start, room.x, room.z, BUMPER - lean))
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
  let throwStart = 0
  let grab = 0,
    intakeStart = 0,
    drop = Infinity,
    free = Infinity
  let reachStart = Infinity
  // From here the hand is as low as it goes, and only the wheels are at work.
  let bottom = Infinity
  if (req.mode !== 'score') {
    if (!roundTrip) goToPickup('To pickup')
    if (incoming) {
      // The player can throw as soon as the assignment is known. A later
      // cue must move the intake window too, even on a very short drive.
      // Keep the fixed overhead experiment on its original release clock.
      const lead = incoming.duration + (c.seed ? 0.05 + 0.075 * draw(c.seed, 3) : 0.12)
      const calibration = !c.seed && !req.throwSeed ? total - lead : 0
      const soonest = req.winding ? 0 : windUp
      throwStart =
        req.throwElapsed === undefined ? max(soonest, req.signal ?? calibration) : -req.throwElapsed
      if (c.seed && !roundTrip) pickupReady = throwStart + lead
      else if (total < throwStart + lead) {
        const stop = last()
        schedule('Tracking', false, () => stop, throwStart + lead - total)
      }
    }
    if (!roundTrip) reachOut()
    // The wheels are up to speed long before the hand gets there.
    reachStart = phases.at(-1)?.name === 'Approach' ? phases.at(-1)!.start : 0
    const moves = contactMoves(c)
    intakeStart = total
    if (tipsIn(c)) {
      // The cone is let go early enough to meet the hand as it comes to rest.
      // Even a slow one is in by the end of this. The wrist feels it sooner.
      bottom = total
      schedule('Intake', false, () => pick, chuteSeat)
    } else {
      if (back && distance(above, pick) > 1e-6) {
        const stroke = swing(last(), [pick])
        schedule('Intake', false, stroke.at, max(stroke.seconds, moves.intake))
      } else append('Intake', [above, pick], false, moves.intake)
      bottom = total -= overlapStroke(phases, poised)
      phases.at(-1)!.end = total += moves.seat
      intakeStart = phases.at(-1)!.start
    }
    grab = total
    append('Grip', [pick, pick], true, moves.grip)
    if (p === 'cone' && c.source === 'floor') clearRail()
    const [, , , x, z] = last()
    const home = folded(x, z)
    if (back) {
      // Fold right there, inside the bumper. Nobody has to back out first.
      const fold = swing(last(), [...back, home])
      schedule('Tuck', true, fold.at, fold.seconds)
    } else {
      try {
        // Swinging the arm at once would drag the base over the carpet.
        if (tipped(c)) throw Error('Lift first.')
        arm('Tuck', home, true)
      } catch {
        // Keep a verified clearance route when a low height ceiling prevents
        // folding in one pass.
        arm('Lift', [approach.lift[0], approach.lift[1], approach.lift[2], x, z], true)
        arm('Tuck', home, true)
      }
    }
  }
  // When the player lets go. A piece on the floor or a tray is simply there.
  const feedStart = incoming
    ? throwStart
    : c.source === 'floor' && p === 'cube' && req.throwElapsed !== undefined
      ? -req.throwElapsed
      : max(0, tipsIn(c) ? intakeStart - chuteLead : intakeStart)
  const driveStart = total
  arena = c
  let route: Pose[] = [dock, place],
    deploy = Infinity
  if (req.mode !== 'pickup') {
    const liveNear = req.mode === 'score' && abs(last()[3] - bx) < 0.005
    const landing = folded(bx, liveNear ? last()[4] : lane + c.lateral)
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
    // Let the wheels do it. Pulling away while the piece is still between them
    // would drag it sideways. A cone is gone after that. A cube leaves through
    // the underside, so lift the hand off it before the arm swings home.
    const hold = releaseHold[p]
    if (p === 'cone') schedule('Release', false, () => place, hold)
    else {
      const back = transfer(c, 'Release', [place, withdraw], false, retreat.cube)
      const whole = hold + back.seconds
      schedule(
        'Release',
        false,
        (u) => back.interpolate(clamp((u * whole - hold) / back.seconds, 0, 1)),
        whole,
      )
    }
    free = total
    // Once the rollers clear, stow while the piece settles. On the low row it can
    // come to rest against the bumper, and counts once that has backed away.
    arm('Stow', c.row === 2 ? folded(dock[3] - 0.08, dock[4]) : dock, false)
  }
  const stowed = total
  const settled = free + flight.duration
  if (Number.isFinite(settled) && settled > total) {
    // A dock can face the grid at ±2π. Preserve that continuous heading
    // through the stationary interval for the angular acceleration solve.
    const stoppedYaw = bearing,
      stopped = last()
    phases.push({
      name: 'Settle',
      start: total,
      end: settled,
      loaded: false,
      at: () => [...stopped],
      yaw: () => stoppedYaw,
      peak: 0,
      speed: () => 0,
    })
    total = settled
  }
  if (roundTrip) {
    goToPickup('Return')
    arena = carpet
    reachOut()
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
  /** The robot alone, and whether it ought to have the piece. */
  function robot(t: number) {
    t = clamp(t, 0, total)
    const phase = phases.find((s) => t < s.end) ?? phases.at(-1)!
    const q = phase.at(t)
    return {
      q,
      f: fk(q, p),
      phase,
      speed: phase.speed(t),
      yaw: phase.yaw(t),
      held: t >= grab && t < drop,
    }
  }
  let practice: Practice | undefined
  /** The robot as planned, and where its piece is when Carbon carries the command out
   *  with nobody else on the field. */
  function sample(t: number) {
    const { origin, tape, id, until } = (practice ??= practise(made))
    const falling = t < until && t < grab ? flying(t) : undefined
    const time = origin + clamp(t, 0, total)
    const piece = pieceAt(tape, p, id, time, carrying({ req, drop, driveStart }, t))
    const here = falling ?? piece ?? standing()
    return {
      ...robot(t),
      ...here,
      held: !!piece?.held,
      insertion: piece?.insertion ?? 0,
      grasp: piece?.grasp,
      rollerAngle: turned(tape, time),
      /** Nobody has brought the piece out yet. */
      absent: !falling && !piece,
    }
  }
  const flying = (t: number) => incoming?.at(t - feedStart)
  // Before a piece is there to be seen, it is in the player's hands.
  const standing = (): Body => ({
    cargo: sourcePoint(c, incoming),
    roll: 0,
    bank: 0,
    cargoYaw: pickupYaw,
    rotation: [0, -sin(pickupYaw / 2), 0, cos(pickupYaw / 2)],
  })
  /** What the plan asks of the motors. */
  function forces(t: number) {
    const { origin, tape } = (practice ??= practise(made))
    return inverseLoads(c, {
      // A finite-difference acceleration at the Live → plan seam needs
      // the incoming velocity, otherwise the first frame looks impulsive.
      robot(at) {
        if (at >= 0 || !req.brake) return robot(at)
        const start = robot(0),
          probe = robot(0.001)
        const q = lerp(start.q, probe.q, at / 0.001)
        return { ...start, q, yaw: start.yaw + at * req.brake.omega }
      },
      // The wheels may already be turning as the command begins.
      roller: (at) => turned(tape, origin + at),
      idle: t >= free || t < intakeStart,
      dt: 0.01,
      t,
    })
  }
  const made = {
    c,
    prepared: {
      key,
      score: { bx, place, withdraw, tests, feasible },
      drives,
      timings,
    } satisfies PreparedMotion,
    incoming,
    /** The run ended with nothing in the wheels. Only a solved run can say so. */
    missed: false,
    phases,
    total,
    driveStart,
    stowed,
    deploy,
    reachStart,
    grab,
    drop,
    free,
    settled,
    flight,
    bottom,
    expected: (t: number) => flying(t) ?? standing(),
    intakeStart,
    feedStart,
    robot,
    sample,
    /** The tape that shows this command at some time, and the time on it. */
    recorded(t: number) {
      const { origin, tape } = (practice ??= practise(made))
      return { tape, time: origin + clamp(t, 0, total) }
    },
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
  return made
}
/** The robot at some moment, for planning on from there: what it holds as it feels it,
 *  and its arm where it was sent. Software plans from setpoints. */
export function standing(p: Plan, at = p.total) {
  const { q, f } = p.robot(at)
  return { ...p.sample(at), q, f }
}
/** What the motors must be doing for a robot to move the way it was seen to. */
export function inverseLoads(
  c: Config,
  {
    robot,
    roller: angle,
    twist,
    idle,
    dt,
    t,
  }: {
    robot(t: number): { q: Pose; yaw: number; held?: boolean }
    /** Turn of the upper front roller, radians. */
    roller(t: number): number
    /** Chassis motion, where it was measured. Otherwise it comes from the poses. */
    twist?(t: number): Twist | undefined
    /** The wheels have nothing between them. */
    idle: boolean
    /** Time between readings. Shorter than a slice or two there is only noise. */
    dt: number
    t: number
  },
) {
  const before = robot(t - dt),
    { q, held = false, yaw } = robot(t),
    after = robot(t + dt)
  const [a, b] = [twist?.(t - dt), twist?.(t + dt)]
  // Put the chassis on the path that its speedometer describes.
  const shifted = (pose: Pose, v: Twist | undefined, sign: number): Pose =>
    v && a && b
      ? [
          pose[0],
          pose[1],
          pose[2],
          q[3] + (sign * dt * (a.vx + b.vx)) / 2 + (dt * (b.vx - a.vx)) / 4,
          q[4] + (sign * dt * (a.vz + b.vz)) / 2 + (dt * (b.vz - a.vz)) / 4,
        ]
      : pose
  const turning = (from: number, to: number) => atan2(sin(to - from), cos(to - from))
  const left = turning(before.yaw, yaw),
    right = turning(yaw, after.yaw)
  const roller = rollerMotor(
    angle(t - dt),
    angle(t),
    angle(t + dt),
    dt,
    c.piece,
    idle ? 0 : undefined,
  )
  const forces = dynamics(
    c,
    held,
    shifted(before.q, a, -1),
    q,
    shifted(after.q, b, 1),
    dt,
    yaw,
    (left + right) / (2 * dt),
    (right - left) / dt ** 2,
  )
  return { ...forces, roller, usage: max(forces.usage, roller.usage) }
}
// The arm reaches its last pose above the piece a moment before the robot stops.
// Start down then, over the last few centimetres of braking.
function overlapStroke(phases: Phase[], poised = 0) {
  const stroke = phases.at(-1)!,
    reach = phases.at(-2)
  if (!reach?.approach || reach.name !== 'Approach') return 0
  // A poised hand strokes over the last 5 cm, as its drill does.
  const ready = reach.start + reach.approach.span * (1 - poised)
  const lead = clamp(reach.end - ready, 0, poised ? 0.25 : 0.15)
  if (lead < 0.02) return 0
  const { start, end, at } = stroke
  const roll = reach.at,
    turn = reach.yaw,
    pace = reach.speed,
    stop = reach.end
  Object.assign(stroke, {
    start: start - lead,
    end: end - lead,
    at: (t: number): Pose => {
      const [a, b, w] = at(t + lead),
        base = roll(Math.min(t, stop))
      return [a, b, w, base[3], base[4]]
    },
    yaw: (t: number) => turn(Math.min(t, stop)),
    speed: (t: number) => (t < stop ? pace(t) : 0),
  })
  phases[phases.length - 2] = { ...reach, end: stop - lead }
  return lead
}
/** As near to a lane as the bumper can get beside the walls at either end. */
const square = (z: number) => clamp(z, FIELD_MIN_Z + BUMPER + 0.004, 2.739 - BUMPER - 0.004)
/** From asking for a cube until it leaves the player's hands. */
export const windUp = 27 / 60
/** The hand is ready this long before the wheels should have the cone. */
const chuteSeat = 0.52
/** How early the player lets go, so that the cone and the hand arrive together. */
const chuteLead = 0.24
export type Plan = ReturnType<typeof plan> & {
  agreement?: import('./agreement').GridAgreement
  teammateScores?: import('./match').TeammateScore[]
  alliesAt?: (t: number) => import('./alliance').AllyState[] | undefined
  estimateAt?: (t: number, smooth?: boolean) => import('./perception').Estimate | undefined
  historyAt?: (t: number) => import('./contacts').Continuation | undefined
  observedAt?: (
    t: number,
    readTwist?: boolean,
    playback?: { start: number; time: number },
  ) => {
    twist?: import('./physics').Twist
    wheelRequest?: Pick<import('./physics').Twist, 'vx' | 'vz'>
    trackingError?: number
    plan: Plan
    elapsed: number
    drive?: number
    arm?: number
    intent?: import('./passing').Intent
    since?: number
  }
  /** A called cube cannot be collected any more. The player owes another. */
  lostThrow?: boolean
  follow?: number
  /** When a solved run asked for its cube, and first saw it. */
  cue?: number
  sightedAt?: number
  /** Node that a solved run's piece came to rest in, wanted or not. */
  landed?: number
  /** It was let go at the grid and came to rest somewhere else. */
  fell?: boolean
  /** The recorded world of a solved run, and this stage's part in it. */
  pieces?: {
    tape: import('./pieceField').Tape
    piece: import('./handling').PieceRecord
  }
}
