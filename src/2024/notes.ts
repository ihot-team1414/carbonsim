import type { Body } from '../../shared/physics'
import { robot2024 as cad } from './calibration'
import {
  AMPS,
  LENGTH,
  NOTE_HEIGHT,
  NOTE_RADIUS,
  SOLIDS,
  X,
  SOURCES,
  SPEAKERS,
  WIDTH,
  type Alliance,
  type XZ,
} from './field'
import type { Goal, Aim, Note, ShotSolution } from './types'

const { abs, atan2, cos, hypot, max, min, PI, sin, sqrt } = Math
const g = 9.80665
// Empirical foam-on-carpet assumptions. Both flight prediction and the
// floor solver use these losses. No scoring region catches a missed pass.
const rebound = 0.14,
  skid = 0.23,
  dragStrength = 3
const tube = NOTE_HEIGHT / 2
const radius = NOTE_RADIUS - tube // centreline of the foam ring
type Point3 = XZ & { y: number }
type Local = readonly [number, number, number]

// Estimates for practice. The STEP fixes the pivots and wheel positions,
// but does not specify software stops, motor settings or transport rates.
export const SHOOTER = {
  low: (18 * PI) / 180,
  high: (68 * PI) / 180,
  ampHigh: (113 * PI) / 180,
  minSpeed: 2,
  maxSpeed: 17,
  slew: (110 * PI) / 180,
  spinUp: 30,
  feedSeconds: 0.13,
  intakeSeconds: 0.32,
}

export function floorNote(id: number, p: XZ): Note {
  return {
    id,
    state: 'floor',
    x: p.x,
    y: tube,
    z: p.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: 0,
    pitch: 0,
    spin: 0,
    progress: 0,
  }
}

// The shooter faces the rear. Rotate the measured wheel gap about its
// CAD pivot before applying the chassis transform, just as in the scene.
function exit(pitch: number): Local {
  return rotate(cad.exit, pitch)
}
function pocket(pitch: number): Local {
  return rotate(cad.held, pitch)
}
function rotate(point: Local, pitch: number): Local {
  const [x, y] = cad.shooterPivot
  const dx = point[0] - x,
    dy = point[1] - y,
    a = pitch - cad.pitch
  return [x + dx * cos(a) + dy * sin(a), y - dx * sin(a) + dy * cos(a), point[2]]
}

function world(body: Body, [x, y, z]: Local, yaw = body.yaw) {
  const dx = x * cos(yaw) - z * sin(yaw),
    dz = x * sin(yaw) + z * cos(yaw)
  return {
    x: body.x + dx,
    y,
    z: body.z + dz,
    vx: body.vx - body.omega * dz,
    vy: 0,
    vz: body.vz + body.omega * dx,
  }
}

// Leave room between successive pickups. Remember previous launches
// while the landing spots are outside the robot's camera range.
export const stagingSpots = (side: Alliance) =>
  [
    [2.66, 1.3],
    [2.87, 2.56],
    [2.27, 3.7],
  ].map(([x, z]) => ({ x: X(side, x), z }))
export function stagingArea(p: XZ, side: Alliance) {
  return X(side, p.x) < 3.35 && p.z > 0.62 && p.z < 4.4
}

// A pass targets carpet, accounting for two short bounces and rolling
// distance. The same inverse ballistics and pivot apply to all three aims.
export function solveShot(
  robot: Body,
  side: Alliance,
  target: Aim = 'speaker',
  passTarget?: XZ,
): ShotSolution {
  const pass = target === 'pass'
  const goal = pass
    ? { ...(passTarget ?? stagingSpots(side)[0]), y: tube }
    : target === 'speaker'
      ? SPEAKERS[side]
      : AMPS[side]
  const dx = robot.x - goal.x,
    dz = robot.z - goal.z
  // In the Johnson playoff footage 1414 docks close to the Amp and
  // swings the arm upright. For this deposit, face the intake toward
  // the wall, tip the exit past vertical and slow the flywheels down.
  // Resolve the radial and tangential shaft-to-exit offsets analytically.
  if (target === 'amp' && hypot(dx, dz) < 0.82) {
    const time = 0.24
    const [px, py] = cad.shooterPivot
    const x = cad.exit[0] - px,
      y = cad.exit[1] - py
    const radial = -x * cos(cad.pitch) + y * sin(cad.pitch)
    const lateral = x * sin(cad.pitch) + y * cos(cad.pitch)
    const u = dx + robot.vx * time,
      w = dz + robot.vz * time
    const across = hypot(u, w) - px,
      rise = goal.y - py + (g * time * time) / 2
    const arm = sqrt(max(0, across ** 2 + rise ** 2 - lateral ** 2))
    const pitch = atan2(rise, -across) - atan2(lateral, arm)
    const speed = (arm - radial) / time
    const reachable =
      pitch <= SHOOTER.ampHigh &&
      pitch > PI / 2 &&
      speed >= SHOOTER.minSpeed &&
      speed <= SHOOTER.maxSpeed
    return {
      yaw: atan2(-w, -u),
      pitch: min(SHOOTER.ampHigh, pitch),
      speed: max(SHOOTER.minSpeed, speed),
      time,
      reachable,
    }
  }
  const range = hypot(dx, goal.y - cad.exit[1], dz)
  const time = pass
    ? max(0.65, sqrt(0.32 * range))
    : target === 'speaker'
      ? min(0.54, range / 13)
      : min(0.36, range / 5.4)
  let extra = 0
  let yaw = atan2(dz, dx),
    pitch = cad.pitch,
    speed = 0
  for (let i = 0; i < 5; i++) {
    const p = world(robot, exit(pitch), yaw)
    const vx = (goal.x - p.x) / (time + extra) - p.vx,
      vz = (goal.z - p.z) / (time + extra) - p.vz
    const vy = (goal.y - p.y) / time + (g * time) / 2
    if (pass) {
      const vertical = (g * time - vy) * rebound
      const after = vertical >= 0.55 ? skid * skid : skid
      extra =
        (vertical >= 0.55 ? ((2 * vertical) / g) * skid : 0) +
        (hypot(vx + p.vx, vz + p.vz) * after * after) / (2 * dragStrength)
    }
    yaw = atan2(-vz, -vx)
    pitch = atan2(vy, hypot(vx, vz))
    speed = hypot(vx, vy, vz)
  }
  const { low, high, minSpeed, maxSpeed } = SHOOTER
  const reachable = pitch >= low && pitch <= high && speed >= minSpeed && speed <= maxSpeed
  return {
    yaw,
    pitch: max(low, min(high, pitch)),
    speed: max(minSpeed, min(maxSpeed, speed)),
    time,
    reachable,
  }
}

export function release(note: Note, robot: Body, pitch: number, speed: number) {
  Object.assign(note, world(robot, exit(pitch)))
  note.state = 'flight'
  note.yaw = robot.yaw + PI
  note.pitch = pitch
  note.vx += speed * cos(pitch) * cos(note.yaw)
  note.vz += speed * cos(pitch) * sin(note.yaw)
  note.vy = speed * sin(pitch)
  note.progress = 0
}

// Project a tilted torus onto an aperture along the local flight velocity.
// For a small offset d from the centre, its crossing is displaced by
// d - velocity * dot(normal,d) / dot(normal,velocity). The two in-plane
// unit vectors of the ring and the tube radius give the two edge margins.
function extent(note: Note, x: number, y: number, z: number) {
  const along = x * cos(note.yaw) + z * sin(note.yaw)
  const across = z * cos(note.yaw) - x * sin(note.yaw)
  return (
    radius * hypot(across, along * cos(note.pitch) + y * sin(note.pitch)) + tube * hypot(x, y, z)
  )
}

function crosses(
  note: Note,
  before: Point3,
  side: Alliance,
): { goal: Goal; fraction: number } | undefined {
  const goal = SPEAKERS[side]
  const slope = ((side === 'blue' ? 1 : -1) * goal.height) / goal.depth
  const below = goal.y + slope * (before.x - goal.x) - before.y
  const above = note.y - goal.y - slope * (note.x - goal.x)
  const normalSpeed = note.vy - slope * note.vx
  if (below > 0 && above >= 0 && normalSpeed > 0 && slope * note.vx < 0) {
    const f = below / (below + above)
    const x = before.x + (note.x - before.x) * f,
      z = before.z + (note.z - before.z) * f
    const u = note.vx / normalSpeed,
      v = note.vz / normalSpeed
    if (
      abs(x - goal.x) + extent(note, 1 + slope * u, -u, 0) <= goal.depth / 2 &&
      abs(z - goal.z) + extent(note, slope * v, -v, 1) <= goal.width / 2
    )
      return { goal: 'speaker', fraction: f }
  }
  const amp = AMPS[side]
  if (before.z > amp.z && note.z <= amp.z && note.vz < 0) {
    const f = (before.z - amp.z) / (before.z - note.z)
    const x = before.x + (note.x - before.x) * f,
      y = before.y + (note.y - before.y) * f
    if (
      abs(x - amp.x) + extent(note, 1, 0, -note.vx / note.vz) <= amp.width / 2 &&
      abs(y - amp.y) + extent(note, 0, 1, -note.vy / note.vz) <= amp.height / 2
    )
      return { goal: 'amp', fraction: f }
  }
}

export function carried(n: Note, body: Body, pitch: number) {
  const t = n.state === 'held' ? 0 : n.progress
  const start: Local =
    n.state === 'intake' ? [n.caught?.x ?? cad.intakeX, tube, n.caught?.z ?? 0] : pocket(pitch)
  const end = n.state === 'feed' ? exit(pitch) : pocket(pitch)
  Object.assign(
    n,
    world(body, [
      start[0] * (1 - t) + end[0] * t,
      start[1] * (1 - t) + end[1] * t,
      start[2] * (1 - t),
    ]),
  )
  n.pitch = n.state === 'intake' ? pitch * t : pitch
  n.yaw = body.yaw + PI
}
export function capture(n: Note, b: Body) {
  const [x, z] = local(n, b)
  const captured =
    x > cad.intakeX - 0.1 &&
    x < cad.intakeX + NOTE_RADIUS &&
    abs(z) < cad.intakeHalfWidth - 0.08 &&
    hypot(n.vx - b.vx, n.vz - b.vz) < 4.6
  if (captured) n.caught = { x, z }
  return captured
}
function local(n: Note, b: Body) {
  const x = n.x - b.x,
    z = n.z - b.z
  return [x * cos(b.yaw) + z * sin(b.yaw), -x * sin(b.yaw) + z * cos(b.yaw)]
}
function bumper(n: Note, b: Body, open: boolean) {
  const [x, z] = local(n, b)
  const front = open && abs(z) < cad.intakeHalfWidth - 0.08 ? cad.intakeX - 0.004 : b.half
  const dx = x - max(-b.half, min(front, x)),
    dz = z - max(-b.half, min(b.half, z))
  const d = hypot(dx, dz)
  if (d >= NOTE_RADIUS || d < 1e-6) return
  const nx = (dx * cos(b.yaw) - dz * sin(b.yaw)) / d,
    nz = (dx * sin(b.yaw) + dz * cos(b.yaw)) / d
  n.x += nx * (NOTE_RADIUS - d)
  n.z += nz * (NOTE_RADIUS - d)
  const push = max(0, nx * (b.vx - n.vx) + nz * (b.vz - n.vz)) * 1.12
  n.vx += nx * push
  n.vz += nz * push
}
function wall(n: Note, nx: number, nz: number, depth: number) {
  if (depth <= 0) return
  n.x += nx * depth
  n.z += nz * depth
  const bounce = -min(0, n.vx * nx + n.vz * nz) * 1.32
  n.vx += bounce * nx
  n.vz += bounce * nz
}
export function loose(n: Note, side: Alliance, bodies: Body[], dt: number, openIntakes = 1) {
  const old = { x: n.x, y: n.y, z: n.z }
  n.x += n.vx * dt
  n.z += n.vz * dt
  n.spin += hypot(n.vx, n.vz) * dt * 4
  if (n.state === 'flight') {
    n.y += n.vy * dt - (g * dt * dt) / 2
    n.vy -= g * dt
    const hit = crosses(n, old, side)
    if (hit) {
      n.state = 'scored'
      n.progress = hit.fraction
      return hit.goal
    }
    if (n.y <= tube) {
      n.y = tube
      n.vy = abs(n.vy) * rebound
      n.vx *= skid
      n.vz *= skid
      n.pitch *= 0.4
      if (n.vy < 0.55) {
        n.state = 'floor'
        n.vy = n.pitch = 0
      }
    }
  } else {
    const drag = max(0, 1 - (dragStrength * dt) / max(0.001, hypot(n.vx, n.vz)))
    n.vx *= drag
    n.vz *= drag
  }
  // The speaker overhang and amp pocket are open to airborne rings.
  const r = n.state === 'flight' ? 0 : NOTE_RADIUS
  wall(n, 1, 0, r - n.x)
  wall(n, -1, 0, n.x - LENGTH + r)
  wall(n, 0, 1, r - n.z)
  wall(n, 0, -1, n.z - WIDTH + r)
  for (const { a, b } of Object.values(SOURCES)) {
    const scale = hypot(b.x - a.x, b.z - a.z)
    const nx = (Math.sign(b.x - a.x) * (b.z - a.z)) / scale,
      nz = -abs(b.x - a.x) / scale
    wall(n, nx, nz, r - (n.x - a.x) * nx - (n.z - a.z) * nz)
  }
  if (n.y < 0.35) bodies.forEach((b, i) => bumper(n, b, i < openIntakes))
  for (const [x0, x1, z0, z1] of SOLIDS) {
    if (n.y > (x0 === 0 || x1 === LENGTH ? 0.57 : 1.85)) continue
    const dx = n.x - max(x0, min(x1, n.x)),
      dz = n.z - max(z0, min(z1, n.z)),
      d = hypot(dx, dz)
    if (d > 0) wall(n, dx / d, dz / d, NOTE_RADIUS - d)
  }
}

// A second pass cannot occupy the same patch of carpet. Resolve equal
// masses symmetrically. Only closing motion contributes a bounce.
export function separateNotes(notes: Note[]) {
  const floor = notes.filter((n) => n.state === 'floor')
  for (let i = 1; i < floor.length; i++)
    for (let j = 0; j < i; j++) {
      const a = floor[i],
        b = floor[j]
      const d = hypot(a.x - b.x, a.z - b.z)
      if (d >= 2 * NOTE_RADIUS) continue
      const nx = d ? (a.x - b.x) / d : 1,
        nz = d ? (a.z - b.z) / d : 0
      const depth = NOTE_RADIUS - d / 2
      a.x += nx * depth
      a.z += nz * depth
      b.x -= nx * depth
      b.z -= nz * depth
      const impulse = max(0, ((b.vx - a.vx) * nx + (b.vz - a.vz) * nz) * 0.58)
      a.vx += nx * impulse
      a.vz += nz * impulse
      b.vx -= nx * impulse
      b.vz -= nz * impulse
    }
}
