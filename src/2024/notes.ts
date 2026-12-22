import { draw } from '../../shared/sim'
import type { Body } from '../../shared/physics'
import { robot2024 as cad } from './calibration'
import {
  AMPS,
  LENGTH,
  NOTE_HEIGHT,
  NOTE_RADIUS,
  TRUSS_FEET,
  SUBWOOFER,
  sign,
  X,
  SOURCES,
  SPEAKERS,
  WIDTH,
  type SourceBay,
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
  // Wider practice envelope for low, fast long-range Speaker shots.
  low: (10 * PI) / 180,
  high: (68 * PI) / 180,
  ampHigh: (113 * PI) / 180,
  minSpeed: 2,
  maxSpeed: 32,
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

export function approachingSource(body: Body, side: Alliance, bay: SourceBay) {
  const { mouths, pads } = SOURCES[side]
  const pad = pads[bay],
    mouth = mouths[bay]
  const dx = pad.x - body.x,
    dz = pad.z - body.z
  const d = hypot(dx, dz)
  if (d < 2.05) return true
  // Lead a fast approach so the Note rolls to within one radius of
  // the pickup as the intake arrives. Both times use the floor drag.
  const roll = sqrt((2 * hypot(mouth.x - pad.x, mouth.z - pad.z)) / dragStrength)
  const closing = (dx * body.vx + dz * body.vz) / d
  return closing * (roll - sqrt((2 * NOTE_RADIUS) / dragStrength)) >= d - cad.intakeX
}

// Model the roll out of a Source on the carpet. The normal floor solver
// handles the entire trip, including any early intake or deflection.
export function sourceNote(id: number, mouth: XZ, pad: XZ) {
  const note = floorNote(id, mouth)
  const dx = pad.x - mouth.x,
    dz = pad.z - mouth.z
  const scale = sqrt((2 * dragStrength) / hypot(dx, dz))
  note.vx = dx * scale
  note.vz = dz * scale
  return note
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
    [2.26, 2.33],
    [2.91, 2.98],
  ].map(([x, z]) => ({ x: X(side, x), z }))
export function stagingArea(p: XZ, side: Alliance) {
  return X(side, p.x) < 3.35 && p.z > 0.62 && p.z < 4.4
}

export const ampDock = (side: Alliance) => ({ x: AMPS[side].x, z: 0.605 })

// Project the first playable bounce from two measured centers. The secant
// estimates vertical speed halfway between exposures. Account for gravity
// through the second exposure and carpet skid before the intake can engage.
export function freeLanding(a: Point3, b: Point3, dt: number) {
  const vx = (b.x - a.x) / dt,
    vz = (b.z - a.z) / dt
  return landingFromVelocity(b, vx, (b.y - a.y) / dt - (g * dt) / 2, vz)
}

export function landingFromVelocity(b: Point3, vx: number, vy: number, vz: number) {
  const speed = hypot(vx, vz)
  if (speed < 1.55 || speed > 10) return
  const down = sqrt(vy * vy + 2 * g * max(0, b.y - tube))
  const flight = (vy + down) / g
  if (flight < 0 || flight > 2.25) return
  const bounce = down * rebound >= 0.55 ? (2 * down * rebound) / g : 0
  const roll = bounce ? skid * skid : skid
  const travel = flight + bounce * skid + (speed * roll * roll) / (2 * dragStrength)
  return {
    x: b.x + vx * travel,
    z: b.z + vz * travel,
    seconds: flight + bounce,
  }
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
    // A quicker deposit reduces gravity drop and sensitivity to wheel
    // speed error. Keep the longer arc beyond the close dock so the
    // requested pitch stays within the arm's travel.
    const quick = 0.17
    const projected = hypot(dx + robot.vx * quick, dz + robot.vz * quick)
    // Blend over the final approach to avoid a pitch jump during feeding.
    const time = quick + 0.07 * min(1, max(0, (projected - 0.615) / 0.065))
    const u = dx + robot.vx * time,
      w = dz + robot.vz * time
    const across = hypot(u, w) - pivotX,
      rise = goal.y - pivotY + (g * time * time) / 2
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
  if (target === 'speaker') return speakerShot(robot, side, range)
  const time = pass ? max(0.65, sqrt(0.255 * range)) : min(0.36, range / 5.4)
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

// Resolve the rear-facing exit in the rotating chassis frame. After subtracting
// chassis travel, the horizontal target has a lateral component ω × exit × t.
// The other component and the rise fix the arm angle and flywheel speed.
// Re-evaluate the small angular term as the exit rotates about its sector.
const [pivotX, pivotY] = cad.shooterPivot
const armX = cad.exit[0] - pivotX,
  armY = cad.exit[1] - pivotY
const radial = -armX * cos(cad.pitch) + armY * sin(cad.pitch)
const lateral = armX * sin(cad.pitch) + armY * cos(cad.pitch)

function speakerShot(b: Body, side: Alliance, range: number): ShotSolution {
  const goal = SPEAKERS[side]
  // Limit gravity drop on long shots. A high lob which reaches the centre
  // while descending may miss the shallow, slanted opening altogether.
  let time = min(0.43, range / 13)
  let pitch = cad.pitch,
    yaw = b.yaw,
    speed = 0
  for (let i = 0; i < 5; i++) {
    const dx = b.x - goal.x + b.vx * time
    const dz = b.z - goal.z + b.vz * time
    const tangent = b.omega * exit(pitch)[0] * time
    const along = sqrt(max(0, dx * dx + dz * dz - tangent * tangent))
    const rise = goal.y - pivotY + (g * time * time) / 2
    const arm = sqrt(max(0, (along + pivotX) ** 2 + rise ** 2 - lateral ** 2))
    yaw = atan2(dz, dx) + atan2(tangent, along)
    pitch = atan2(rise, along + pivotX) - atan2(lateral, arm)
    speed = (arm - radial) / time
    if (i < 3 && speed > SHOOTER.maxSpeed) time *= speed / (SHOOTER.maxSpeed - 0.3)
  }
  const { low, high, minSpeed, maxSpeed } = SHOOTER
  const reachable =
    pitch >= low &&
    pitch <= high &&
    speed >= minSpeed &&
    speed <= maxSpeed &&
    clearSpeaker({ ...b, yaw }, side, pitch, speed)
  return {
    yaw,
    pitch: max(low, min(high, pitch)),
    speed: max(minSpeed, min(maxSpeed, speed)),
    time,
    reachable,
  }
}

// Practice estimates, not a fit to robot telemetry. These are standard
// deviations of exit yaw, elevation (radians) and fractional wheel speed.
// Range magnifies even a constant error. Turning, motion and recent bumper
// impulse add variation before the Note ever reaches an aperture.
type Error3 = { yaw: number; pitch: number; speed: number }
function spread(b: Body, target: Aim, impact: number, precision: number): Error3 {
  const motion =
    (1 + 0.15 * hypot(b.vx, b.vz) + 0.26 * abs(b.omega) + min(1.5, impact / 28)) / precision
  const [yaw, pitch, speed] =
    target === 'speaker'
      ? [0.031, 0.022, 0.032]
      : target === 'pass'
        ? [0.018, 0.01, 0.014]
        : [0.022, 0.025, 0.034]
  return { yaw: yaw * motion, pitch: pitch * motion, speed: speed * motion }
}

// Independent deterministic draws per player and release. Aiming, rendering
// and the frame rate cannot inspect or advance this sequence.
export function sampleExit(
  seed: number,
  channel: number,
  b: Body,
  target: Aim,
  impact: number,
  precision = 1,
) {
  const sigma = spread(b, target, impact, precision)
  const normal = (offset: number) => {
    const r = sqrt(-2 * Math.log(1 - draw(seed, channel + offset)))
    return max(-3, min(3, r * cos(2 * PI * draw(seed, channel + offset + 1))))
  }
  return {
    yaw: normal(0) * sigma.yaw,
    pitch: normal(2) * sigma.pitch,
    speed: normal(4) * sigma.speed,
  }
}

// Eight perturbed trajectories give the controller a margin test, never
// access to the release draw. This is a robustness count, not a probability.
export function shotMargin(
  b: Body,
  side: Alliance,
  sol: ShotSolution,
  impact: number,
  precision = 1,
) {
  if (!sol.reachable) return 0
  const sigma = spread(b, 'speaker', impact, precision)
  const aligned = { ...b, yaw: sol.yaw }
  let clear = 0
  for (let i = 0; i < 8; i++) {
    if (
      clearSpeaker(aligned, side, sol.pitch, sol.speed, {
        yaw: (i & 1 ? 1 : -1) * sigma.yaw,
        pitch: (i & 2 ? 1 : -1) * sigma.pitch,
        speed: (i & 4 ? 1 : -1) * sigma.speed,
      })
    )
      clear++
  }
  return clear
}

export function release(note: Note, robot: Body, pitch: number, speed: number, error?: Error3) {
  Object.assign(note, world(robot, exit(pitch)))
  note.state = 'flight'
  note.tilt = undefined
  note.yaw = robot.yaw + PI + (error?.yaw ?? 0)
  note.pitch = pitch + (error?.pitch ?? 0)
  speed *= 1 + (error?.speed ?? 0)
  note.vx += speed * cos(note.pitch) * cos(note.yaw)
  note.vz += speed * cos(note.pitch) * sin(note.yaw)
  note.vy = speed * sin(note.pitch)
  note.progress = 0
}

// Project a tilted torus onto an aperture along the local flight velocity.
// For a small offset d from the centre, its crossing is displaced by
// d - velocity * dot(normal,d) / dot(normal,velocity). The two in-plane
// unit vectors of the ring and the tube radius give the two edge margins.
export function extent(note: Note, x: number, y: number, z: number) {
  const along = x * cos(note.yaw) + z * sin(note.yaw)
  const across = z * cos(note.yaw) - x * sin(note.yaw)
  return (
    radius * hypot(across, along * cos(note.pitch) + y * sin(note.pitch)) + tube * hypot(x, y, z)
  )
}

// Predict the first upward crossing using the same ring footprint as scoring.
// No score is awarded here. The free Note still has to clear the field.
export function clearSpeaker(
  b: Body,
  side: Alliance,
  pitch: number,
  speed: number,
  error?: Error3,
) {
  const shot = floorNote(-1, b)
  release(shot, b, pitch, speed, error)
  const goal = SPEAKERS[side]
  const slope = ((side === 'blue' ? 1 : -1) * goal.height) / goal.depth
  const rise = goal.y + slope * (shot.x - goal.x) - shot.y
  const normal = shot.vy - slope * shot.vx
  const disc = normal * normal - 2 * g * rise
  if (slope * shot.vx >= 0 || rise <= 0 || normal <= 0 || disc <= 0) return false
  const t = (2 * rise) / (normal + sqrt(disc))
  const x = shot.x + t * shot.vx,
    z = shot.z + t * shot.vz
  if (!fitsSpeaker(shot, side, x, z, sqrt(disc), 0.006)) return false
  // Reject the solid Stage posts along the flight, including the ring radius.
  for (const foot of TRUSS_FEET) {
    const u = max(
      0,
      min(
        t,
        (2 * (foot.x - shot.x) * shot.vx + 2 * (foot.z - shot.z) * shot.vz) /
          (2 * (shot.vx ** 2 + shot.vz ** 2)),
      ),
    )
    if (shot.y + shot.vy * u - (g * u * u) / 2 > 1.85 + NOTE_RADIUS) continue
    const px = shot.x + u * shot.vx,
      pz = shot.z + u * shot.vz
    if (footContact(foot, px, pz)) return false
  }
  return true
}

function fitsSpeaker(
  note: Note,
  side: Alliance,
  x: number,
  z: number,
  normalSpeed: number,
  margin = 0,
) {
  const goal = SPEAKERS[side]
  const slope = ((side === 'blue' ? 1 : -1) * goal.height) / goal.depth
  const u = note.vx / normalSpeed,
    v = note.vz / normalSpeed
  return (
    abs(x - goal.x) + extent(note, 1 + slope * u, -u, 0) + margin <= goal.depth / 2 &&
    abs(z - goal.z) + extent(note, slope * v, -v, 1) + margin <= goal.width / 2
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
    if (fitsSpeaker(note, side, x, z, normalSpeed)) return { goal: 'speaker', fraction: f }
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

// Presentation only. The solver bounces the centre of an airborne ring off
// the guardrail and drops its pitch at touchdown. Seeded matches depend on
// both. Draw the foam against the wall and the carpet at its own edge, which
// also meets the floor solver's resting place without a jump.
export function drawnPose(n: Note) {
  const pitch = n.tilt ?? n.pitch
  const pose = { x: n.x, y: n.y, z: n.z, pitch }
  if (n.state !== 'floor' && n.state !== 'flight') return pose
  // Ease in the reach as a ring drops below the rail, clear of the Amp.
  const low = min(1, max(0, (0.6 - n.y) / 0.12))
  const ring = { ...n, pitch }
  const keep = (nx: number, nz: number, distance: number) => {
    const depth = max(0, low * extent(ring, nx, 0, nz) - distance)
    pose.x += nx * depth
    pose.z += nz * depth
  }
  if (low) {
    for (const { a, inward: q } of Object.values(SOURCES))
      keep(q.x, q.z, (pose.x - a.x) * q.x + (pose.z - a.z) * q.z)
    keep(1, 0, pose.x)
    keep(-1, 0, LENGTH - pose.x)
    keep(0, 1, pose.z)
    keep(0, -1, WIDTH - pose.z)
  }
  pose.y = max(n.y, tube + radius * abs(sin(pitch)))
  return pose
}

export function carried(n: Note, body: Body, pitch: number) {
  n.tilt = undefined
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
  if (
    abs(n.x - b.x) > b.half * Math.SQRT2 + NOTE_RADIUS ||
    abs(n.z - b.z) > b.half * Math.SQRT2 + NOTE_RADIUS
  )
    return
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
  return true
}
function wall(n: Note, nx: number, nz: number, depth: number) {
  if (depth <= 0) return
  n.x += nx * depth
  n.z += nz * depth
  const bounce = -min(0, n.vx * nx + n.vz * nz) * 1.32
  n.vx += bounce * nx
  n.vz += bounce * nz
}
export function loose(
  n: Note,
  side: Alliance,
  bodies: Body[],
  dt: number,
  openIntakes = 1,
  onTouch?: (n: Note, b: Body) => void,
) {
  const old = { x: n.x, y: n.y, z: n.z }
  n.x += n.vx * dt
  n.z += n.vz * dt
  n.spin += hypot(n.vx, n.vz) * dt * 4
  if (n.state === 'flight') {
    n.y += n.vy * dt - (g * dt * dt) / 2
    n.vy -= g * dt
    const hit = crosses(n, old, side)
    if (hit) {
      n.scoredFor = side
      n.state = 'scored'
      n.progress = hit.fraction
      return hit.goal
    }
    if (n.y <= tube) {
      n.y = tube
      n.vy = abs(n.vy) * rebound
      n.vx *= skid
      n.vz *= skid
      // The edge that lands first tips the ring flat over a few frames.
      n.tilt ??= n.pitch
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
  if (n.tilt !== undefined) {
    n.tilt *= Math.exp(-dt / 0.055)
    if (abs(n.tilt) < 0.002) n.tilt = undefined
  }
  // The speaker overhang and amp pocket are open to airborne rings.
  const r = n.state === 'flight' ? 0 : NOTE_RADIUS
  wall(n, 1, 0, r - n.x)
  wall(n, -1, 0, n.x - LENGTH + r)
  wall(n, 0, 1, r - n.z)
  wall(n, 0, -1, n.z - WIDTH + r)
  for (const {
    a,
    inward: { x: nx, z: nz },
  } of Object.values(SOURCES)) {
    wall(n, nx, nz, r - (n.x - a.x) * nx - (n.z - a.z) * nz)
  }
  if (n.y < 0.35)
    bodies.forEach((b, i) => {
      if (bumper(n, b, i < openIntakes)) onTouch?.(n, b)
    })
  if (n.y <= 1.85 + NOTE_HEIGHT / 2) {
    for (const foot of TRUSS_FEET) footContact(foot, n.x, n.z, n)
  }
  if (n.y <= SUBWOOFER.top + tube && min(n.x, LENGTH - n.x) < SUBWOOFER.depth + NOTE_RADIUS)
    subwooferContact(n, n.x < LENGTH / 2 ? 'blue' : 'red')
}

// A horizontal section of the three sloped panels shrinks to the dial
// ridge. Resolve against its nearest face even when a miss lands on top.
function subwooferContact(n: Note, side: Alliance) {
  const { depth, top, lip, front, back } = SUBWOOFER
  const x = X(side, n.x),
    z = n.z - SPEAKERS[side].z
  if (abs(z) >= back + NOTE_RADIUS) return
  const scale = min(1, max(0, (top + tube - n.y) / (top - lip)))
  const d = depth * scale,
    w = front * scale + 0.118 * (1 - scale)
  const dx = x - d,
    dz = abs(z) - w
  const slope = (back - front) / depth
  const span = 1 + slope * slope
  const t = max(-d, min(0, (dx - slope * dz) / span))
  const u = dx - t,
    v = dz + slope * t
  const gap = (slope * dx + dz) / sqrt(span)
  const sx = sign(side),
    sz = z < 0 ? -1 : 1
  if (dx <= 0 && gap <= 0) {
    if (dx >= gap) wall(n, sx, 0, NOTE_RADIUS - dx)
    else wall(n, (sx * slope) / sqrt(span), sz / sqrt(span), NOTE_RADIUS - gap)
  } else if (dx >= 0 && dz <= 0) wall(n, sx, 0, NOTE_RADIUS - dx)
  else {
    const dist = hypot(u, v)
    if (dist > 0) wall(n, (sx * u) / dist, (sz * v) / dist, NOTE_RADIUS - dist)
  }
}

function footContact(
  { x, z, c, s, half }: (typeof TRUSS_FEET)[number],
  px: number,
  pz: number,
  n?: Note,
) {
  const u = (px - x) * c + (pz - z) * s,
    v = (pz - z) * c - (px - x) * s
  const dx = u - max(-half, min(half, u)),
    dz = v - max(-half, min(half, v))
  const d = hypot(dx, dz)
  if (d >= NOTE_RADIUS) return false
  if (n && d > 0) wall(n, (dx * c - dz * s) / d, (dx * s + dz * c) / d, NOTE_RADIUS - d)
  return true
}

// A second pass cannot occupy the same patch of carpet. Resolve equal
// masses symmetrically. Only closing motion contributes a bounce.
export function separateNotes(notes: Note[], onPush?: (from: Note, to: Note) => void) {
  const floor = notes.filter((n) => n.state === 'floor')
  for (let i = 1; i < floor.length; i++)
    for (let j = 0; j < i; j++) {
      const a = floor[i],
        b = floor[j]
      if (abs(a.x - b.x) >= 2 * NOTE_RADIUS || abs(a.z - b.z) >= 2 * NOTE_RADIUS) continue
      const d = hypot(a.x - b.x, a.z - b.z)
      if (d >= 2 * NOTE_RADIUS) continue
      const nx = d ? (a.x - b.x) / d : 1,
        nz = d ? (a.z - b.z) / d : 0
      const approachA = -(a.vx * nx + a.vz * nz),
        approachB = b.vx * nx + b.vz * nz
      if (onPush && approachA + approachB > 0) {
        if (approachA > 0) onPush(a, b)
        if (approachB > 0) onPush(b, a)
      }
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
