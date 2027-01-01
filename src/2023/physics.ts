// SI units, with degrees at the arm UI boundary. Motor data from WPILib
// DCMotor.getNEO / getNeo550. Gear trains and mass distribution are estimates.
import type { Config, Pose } from './kinematics'
import { RAD, H, L1, L2, fk, ROLLER_RADIUS } from './kinematics'
import { local, mini, motor, neo, swerve, wheelbase } from '../../shared/physics/drive'
export {
  type Base,
  type Twist,
  chassis,
  driveDemand,
  driveMotor,
  driveRatio,
  local,
  mini,
  modules,
  motor,
  neo,
  origin,
  stop,
  swerve,
  wheelbase,
  wheelRadius,
} from '../../shared/physics/drive'

const { sin, cos, hypot, abs, max, min } = Math
/** Seconds between two rounds of orders to the robots and readings back, as in
 *  multiplayer. The engine ticks twice in between. */
export const slice = 1 / 60
/** The nearest round to a time. A solved run can only be taken over between two. */
export const onSlice = (t: number) => Math.round(t / slice) * slice
const g = 9.80665
export const gearing = [(64 / 10) * (64 / 16) ** 2 * 4, (56 / 12) * (56 / 24) ** 2 * 4, 90]
export function weights(c: Config, held: boolean) {
  return [
    c.ballast,
    3.4 * c.massScale,
    2.45 * c.massScale,
    2.1 * c.massScale,
    held ? (c.piece === 'cone' ? 0.653 : 0.071) : 0,
  ]
}
function centers(q: Pose, c: Config) {
  const p = fk(q, c.piece)
  return [
    [q[3], 0.103],
    [(q[3] + p.ex) * 0.5, (H + p.ey) * 0.5],
    [(p.ex + p.wx) * 0.5, (p.ey + p.wy) * 0.5],
    [p.wx * 0.45 + p.mx * 0.55, p.wy * 0.45 + p.my * 0.55],
    [
      p.x - (c.piece === 'cone' ? 0.09 * cos(p.pitch * RAD) : 0),
      p.y - (c.piece === 'cone' ? 0.09 * sin(p.pitch * RAD) : 0),
    ],
  ]
}
// Share the same link centres and inertial forces between motor sizing and
// elastic motion. Only the latter samples height and tilt under the tires.
export function linkLoads(
  c: Config,
  held: boolean,
  before: Pose,
  q: Pose,
  after: Pose,
  dt: number,
  yaw = 0,
  omega = 0,
  alpha = 0,
  ground?: { heave: number; roll: number; rollAcceleration: number; pivotAcceleration: number },
) {
  const m = weights(c, held),
    mass = m.reduce((a, b) => a + b, 0)
  const f = fk(q, c.piece),
    pivot = [
      [q[3], H],
      [f.ex, f.ey],
      [f.wx, f.wy],
    ]
  const pts = centers(q, c),
    prev = centers(before, c),
    next = centers(after, c)
  const torque = [0, 0, 0],
    gravity = [0, 0, 0],
    I = [0, (L1 * L1) / 12, (L2 * L2) / 12, 0.385 ** 2 / 12, 0]
  let cx = 0,
    cy = 0,
    moment = 0,
    norm = 0,
    angular = 0,
    roll = 0,
    fx = 0,
    fz = 0,
    sway = 0,
    twist = 0
  const payloadInertia = [0, 0, 0]
  const acc = (a: number, b: number, d: number) => (a - 2 * b + d) / (dt * dt)
  const az = acc(before[4], q[4], after[4]),
    ax = acc(before[3], q[3], after[3])
  const [forward, lateral] = local(ax, az, yaw)
  for (let j = 0; j < 5; j++) {
    if (!m[j]) continue
    const [x, y] = pts[j],
      r = x - q[3]
    const vx = (next[j][0] - prev[j][0] - after[3] + before[3]) / (2 * dt)
    const horizontal =
      acc(prev[j][0], x, next[j][0]) -
      ax +
      forward -
      omega ** 2 * r +
      (ground?.pivotAcceleration ?? 0)
    const vertical = acc(prev[j][1], y, next[j][1]) + g + (ground?.heave ?? 0)
    const side = lateral + alpha * r + 2 * omega * vx
    if (ground && j > 0) {
      // Positive roll moves the top of the mast toward local +Z. The
      // reaction at the shoulder opposes acceleration, including a turn
      // during extension and angular acceleration of the support plane.
      const transverse = m[j] * (side + y * ground.rollAcceleration - g * Math.sin(ground.roll))
      sway -= (y - H) * transverse
      twist -= r * transverse
    }
    if (j > 0 && j < 4) angular += acc(before[j - 1], q[j - 1], after[j - 1]) * RAD
    const spin = I[j] * angular
    for (let k = 0; k < min(3, j); k++) {
      const dx = x - pivot[k][0],
        dy = y - pivot[k][1]
      torque[k] += m[j] * (dx * vertical - dy * horizontal + spin)
      gravity[k] += m[j] * dx * g
      if (ground && j === 4) payloadInertia[k] = m[j] * (dx * dx + dy * dy)
    }
    cx += m[j] * r
    cy += m[j] * y
    norm += m[j] * vertical
    moment += m[j] * (r * vertical - y * horizontal + spin)
    roll -= m[j] * y * side
    fx += m[j] * horizontal
    fz += m[j] * side
  }
  return {
    torque,
    gravity,
    sway,
    twist,
    payloadInertia,
    mass,
    ax,
    az,
    cx,
    cy,
    norm,
    moment,
    roll,
    fx,
    fz,
  }
}
export function dynamics(
  c: Config,
  held: boolean,
  before: Pose,
  q: Pose,
  after: Pose,
  dt: number,
  yaw = 0,
  omega = 0,
  alpha = 0,
) {
  const { torque, gravity, mass, ax, az, cx, cy, norm, moment, roll, fx, fz } = linkLoads(
    c,
    held,
    before,
    q,
    after,
    dt,
    yaw,
    omega,
    alpha,
  )
  const arm = torque.map((value, i) => ({
    ...motor(
      i === 2 ? mini : neo,
      gearing[i],
      i === 2 ? 1 : 2,
      ((after[i] - before[i]) * RAD) / (2 * dt),
      value,
    ),
    gravity: gravity[i],
  }))
  const twist = {
    vx: (after[3] - before[3]) / (2 * dt),
    vz: (after[4] - before[4]) / (2 * dt),
    omega,
  }
  const wheels = swerve(twist, yaw, ax, az, mass, alpha)
  const tip = norm > 0 ? wheelbase - max(abs(moment), abs(roll)) / norm : -1
  const traction = hypot(fx, fz) / max(1, norm)
  const usage = max(
    ...arm.map((a) => a.usage),
    ...wheels.map((w) => w.usage),
    traction / 0.92,
    (wheelbase - tip) / (wheelbase - 0.028),
  )
  return {
    arm,
    wheels,
    mass,
    pressure: moment / norm,
    roll: roll / norm,
    cx: cx / mass,
    cy: cy / mass,
    tip,
    omega,
    usage,
    traction,
    speed: hypot(twist.vx, twist.vz),
  }
}
// Stretch time when a nominal move requests too much motor voltage,
// peak current, traction, or support moment. Slowing cannot fix a static overload.
export function retime(
  c: Config,
  held: boolean,
  at: (s: number) => Pose,
  seconds: number,
  yawAt: (s: number) => number,
) {
  let peak = 0,
    scale = 1
  for (let iter = 0; iter < 9; iter++) {
    peak = 0
    // Resolve brief spline accelerations at least as finely as the live
    // 10 ms load estimator, including on long cross-body transfers.
    const count = max(56, Math.ceil((seconds * scale) / 0.008))
    let a = at(0),
      b = a
    for (let i = 0; i <= count; i++) {
      const d = at(min(1, (i + 1) / count))
      const dt = (seconds * scale) / count
      const y0 = yawAt(max(0, (i - 1) / count)),
        y1 = yawAt(i / count),
        y2 = yawAt(min(1, (i + 1) / count))
      peak = max(
        peak,
        dynamics(c, held, a, b, d, dt, y1, (y2 - y0) / (2 * dt), (y2 - 2 * y1 + y0) / dt ** 2)
          .usage,
      )
      a = b
      b = d
    }
    if (peak <= 0.986 || scale >= 4) break
    scale = min(4, scale * max(1.05, min(1.65, peak ** 0.7 * 1.03)))
  }
  return { duration: seconds * scale, peak }
}

// Roller torque includes the inertia of both pairs and a nominal squeeze force.
// The 6 tooth pinion drives a 40 tooth gear through an idler.
export function rollerMotor(
  a: number,
  b: number,
  c: number,
  dt: number,
  piece: Config['piece'],
  load = piece === 'cone' ? 18 : 10,
) {
  const speed = (c - a) / (2 * dt),
    accel = (a - 2 * b + c) / (dt * dt)
  const torque = 0.00023 * accel + load * ROLLER_RADIUS * Math.tanh(speed / 2)
  return motor(mini, 40 / 6, 1, speed, torque)
}
