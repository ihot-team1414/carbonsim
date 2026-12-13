import {
  clamp,
  CONE_HEIGHT,
  CONE_REACH,
  CUBE_FEED,
  CUBE_GAP,
  CUBE_OFFSET,
  FEED,
  fk,
  grip,
  HAND,
  objectRoll,
  RAD,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
  smooth,
  thrown,
  type Config,
  type Pose,
} from './kinematics'
import { weights } from './physics'
import { coneContact } from './coneContact'
import { cubeContact } from './cubeContact'
import { GRID } from './fieldLayout'

export const MAX_FEED_ERROR = 0.35
// Travel along the chute axis from the unsupported lip to the seated rim.
export const CHUTE_OVERHANG = 0.078
type Body = { cargo: number[]; roll: number; cargoYaw: number; insertion: number }
type Sample = (t: number) => Body & { q: Pose; yaw: number; held: boolean }
const { abs, sin, cos, min, max, sqrt } = Math
const g = 9.80665
// Seven 58 mm tread bands on 63 mm centers, between the two 6 mm side plates.
const tread = 3 * 0.063 + 0.029,
  plate = 0.255 - 0.003

function shift(s: Body, transverse: number, forward = 0, vertical = 0, axis = s.cargoYaw): Body {
  const [x, y, z] = s.cargo,
    { roll, cargoYaw, insertion } = s
  const u = cos(axis),
    v = sin(axis)
  return {
    cargo: [x + forward * u - transverse * v, y + vertical, z + forward * v + transverse * u],
    roll,
    cargoYaw,
    insertion,
  }
}

// Time of first passage through a given feed depth. Stay on the free side
// of grab, where the intended sample still holds the independent source pose.
function crossing(sample: Sample, stop: number, depth: number) {
  let low = 0,
    high = stop
  for (let i = 0; i < 28; i++) {
    const mid = (low + high) / 2
    if (sample(mid).insertion > depth) high = mid
    else low = mid
  }
  return low
}

export function createCapture(
  c: Config,
  sample: Sample,
  grab: number,
  offset: number,
  tossed = thrown(c),
) {
  offset = clamp(offset, -MAX_FEED_ERROR, MAX_FEED_ERROR)
  const stop = max(0, grab - 1e-7),
    end = sample(stop),
    start = crossing(sample, stop, 0)
  const cone = c.piece === 'cone',
    mass = weights(c, true)[4],
    h = grip(c.piece)
  const { q, yaw, cargo, roll, cargoYaw } = end,
    wrist = fk(q, c.piece)
  const x = cargo[0] - q[3],
    z = cargo[2] - q[4],
    pitch = wrist.pitch * RAD
  const forward = x * cos(yaw) + z * sin(yaw) - (wrist.x - q[3])
  const vertical = cargo[1] + h - wrist.y
  const along = forward * cos(pitch) + vertical * sin(pitch)
  const normal = vertical * cos(pitch) - forward * sin(pitch)
  const across = z * cos(yaw) - x * sin(yaw)
  const radius = cone ? 0.104 : h
  const allowance = cone ? ROLLER_HALF_SPACING - ROLLER_RADIUS : h - CUBE_GAP / 2
  // A tip has to clear both leading wheels. For a cube both shoulders
  // must overlap the two sides of the pocket, even at the far edge.
  const angle = roll - objectRoll(c.piece, wrist.pitch)
  const skew = (cone ? CONE_HEIGHT : h) * abs(sin(angle)) + radius * abs(sin(cargoYaw - yaw))
  const aligned =
    cos(angle) > 0 &&
    abs(cone ? normal : along) + skew <= allowance &&
    abs(cone ? along : normal) < ROLLER_RADIUS &&
    abs(across + offset) + radius <= plate + allowance

  // Integrate the guided lateral slip during the driven feed. Limit the
  // centering impulse by rubber traction, reserving force to lift the load.
  const n = Math.max(1, Math.ceil((stop - start) * 500)),
    dt = (stop - start) / n
  const initialSlip = offset + (tossed ? across : 0)
  const path = [abs(initialSlip)]
  let error = path[0],
    speed = 0,
    load = 0
  if (aligned)
    for (let i = 1; i <= n; i++) {
      const s = sample(start + i * dt)
      // Resolve the incoming body in the moving tool frame. The planned
      // insertion alone cannot load a roller that never reached the piece.
      const f = fk(s.q, c.piece),
        theta = f.pitch * RAD
      const dx =
        (s.cargo[0] - s.q[3]) * cos(s.yaw) + (s.cargo[2] - s.q[4]) * sin(s.yaw) - (f.x - s.q[3])
      const dy = s.cargo[1] + h - f.y
      const gap = cone ? dx * cos(theta) + dy * sin(theta) : dx * sin(theta) - dy * cos(theta)
      const depth = min(s.insertion, clamp(1 - gap / (cone ? FEED : CUBE_FEED), 0, 1))
      const ring = CONE_REACH + FEED * (1 - depth) - HAND
      const taper = clamp(0.078 - ((ring - 0.036) * 0.058) / 0.27, 0.019, 0.078)
      const shoulder = CUBE_OFFSET + (1 - depth) * CUBE_FEED - ROLLER_HALF_SPACING
      const corner = 0.039 + ROLLER_RADIUS
      const dent = cone
        ? ring > CONE_HEIGHT
          ? 0
          : taper - ROLLER_HALF_SPACING + ROLLER_RADIUS
        : 0.082 +
          sqrt(max(0, corner ** 2 - max(0, shoulder - 0.082) ** 2)) -
          CUBE_GAP / 2 -
          ROLLER_RADIUS
      const overlap = clamp((tread + radius - error) / (2 * radius), 0, 1)
      load = max(0, dent) * (cone ? 1500 : 300) * overlap
      const acceleration = max(0, load / mass - g)
      const target = min(1.3, sqrt(2 * acceleration * error))
      speed += clamp(target - speed, -acceleration * dt, acceleration * dt)
      error = max(0, error - speed * dt)
      path.push(error)
    }
  if (aligned && load > mass * g && error < 0.0001) {
    function at(t: number) {
      const u = dt ? clamp((t - start) / dt, 0, n) : 0,
        i = min(n - 1, Math.floor(u))
      const remaining = path[i] + (u - i) * (path[i + 1] - path[i])
      const state = sample(clamp(t, 0, grab))
      if (!tossed) return shift(state, Math.sign(offset) * remaining)
      if (t >= grab) return shift(state, 0)
      const body = shift(state, Math.sign(initialSlip) * remaining - across, 0, 0, yaw)
      // A free cube retains its spin and final heading. Only the roller
      // squeeze can center the last few degrees of skew during insertion.
      const seated = smooth(clamp((body.insertion - 0.23) / 0.77, 0, 1))
      body.cargoYaw += Math.atan2(sin(yaw - cargoYaw), cos(yaw - cargoYaw)) * seated
      if (seated && abs(forward) > 1e-7) {
        body.cargo[0] -= forward * cos(yaw) * seated
        body.cargo[2] -= forward * sin(yaw) * seated
      }
      return body
    }
    return { caught: true, drop: Infinity, impact: Infinity, settled: grab, at }
  }

  // An ungripped cube never receives the nominal roller lift. It remains
  // supported until its center passes the edge of the shelf or chute.
  const tipFirst = c.source === 'low' && cone
  const leave = tipFirst ? crossing(sample, stop, 1 - CHUTE_OVERHANG / FEED) : start
  const source = (t: number) => ({
    ...shift(sample(clamp(t, 0, leave)), offset, 0, 0, yaw),
    insertion: 0,
  })
  const initial = source(leave)
  if (c.source === 'floor' || thrown(c))
    return { caught: false, drop: grab, impact: grab, settled: grab, at: source }

  // The double station's sliding tray continues to the 0.901 m lip.
  // A loose cube rolls down the last section of the chute. A tip-first
  // cone already has the speed of the ramp at loss of support.
  const high = c.source === 'high'
  const run = high ? 1.095 - 0.901 : tipFirst ? 0 : 0.063
  const slope = high ? 0 : 0.195 / 0.29
  const acceleration = high ? 0.75 : (g * slope) / (1 + slope * slope)
  const duration = sqrt((2 * run) / acceleration),
    drop = leave + duration
  const edge = shift(initial, 0, -run, -run * slope)
  const prev = source(leave - 0.0001).cargo
  const vx = tipFirst
    ? ((edge.cargo[0] - prev[0]) * cos(cargoYaw) + (edge.cargo[2] - prev[2]) * sin(cargoYaw)) *
      10000
    : -acceleration * duration
  const vy = tipFirst ? (edge.cargo[1] - prev[1]) * 10000 : vx * slope
  // In the local vertical plane, travel is toward negative x. The row-2
  // solver supplies bare carpet behind the grid and the same restitution,
  // rounded corners, inertia and Coulomb impulses as a missed score.
  const flight = (cone ? coneContact : cubeContact)({
    row: 2,
    goalX: GRID + 0.154,
    goalY: 0.004,
    rest: 0,
    x: 0,
    y: edge.cargo[1] + h,
    vx,
    vy,
    omega: 0,
    roll: edge.roll,
  })
  const clearance =
    edge.cargo[1] +
    (cone
      ? min(
          -0.104 * abs(sin(edge.roll)),
          CONE_HEIGHT * cos(edge.roll) - 0.019 * abs(sin(edge.roll)),
        )
      : 0)
  const impact = drop + (vy + sqrt(vy * vy + 2 * g * max(0, clearance))) / g
  const settled = drop + flight.duration
  function at(t: number): Body {
    if (t <= leave) return source(t)
    if (t < drop) {
      const distance = 0.5 * acceleration * (t - leave) ** 2
      return shift(initial, 0, -distance, -distance * slope)
    }
    const body = flight.at(t >= settled ? flight.duration : t - drop)
    const result = shift(edge, 0, body.x)
    result.roll = body.roll
    result.cargo[1] = body.y - h
    // Remove sub-millimetre contact slop from a sleeping flat face.
    if (t >= settled && abs(body.roll) < 0.001 && abs(body.y - h) < 0.001) {
      result.roll = 0
      result.cargo[1] = 0
    }
    return result
  }
  return { caught: false, drop, impact, settled, at }
}
