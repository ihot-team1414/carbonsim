// SI units, with degrees at the arm UI boundary. Motor data from WPILib
// DCMotor.getNEO / getNeo550. Gear trains and mass distribution are estimates.
import type { Config, Pose } from './kinematics'
import { RAD, H, L1, L2, fk, ROLLER_RADIUS, clamp } from './kinematics'
const { sin, cos, hypot, abs, max, min, atan2, PI } = Math
export const neo = { rpm: 5676, stall: 2.6, amps: 105, idle: 1.8 }
export const mini = { rpm: 11000, stall: 0.97, amps: 100, idle: 1.4 }
export const gearing = [(64 / 10) * (64 / 16) ** 2 * 4, (56 / 12) * (56 / 24) ** 2 * 4, 90]
// SDS MK5 R2: 14T pinion, 54:14 × 25:32 × 30:15, nominal 4-inch wheel.
// SDS uses 5820 rpm for its NEO free-speed table. Arm motor data is unchanged.
export const driveMotor = { ...neo, rpm: 5820 }
const voltageLimit = 11.5,
  neoCurrentLimit = 50
export const wheelbase = 0.32385,
  wheelRadius = 0.0508,
  driveRatio = (54 / 14) * (25 / 32) * (30 / 15)
export const modules = [
  [-1, -1],
  [-1, 1],
  [1, -1],
  [1, 1],
].map(([x, z]) => [x * wheelbase, z * wheelbase])
const g = 9.80665
export function motor(
  type: typeof neo,
  ratio: number,
  count: number,
  speed: number,
  torque: number,
  efficiency = 0.78,
) {
  const rpm = (speed * ratio * 30) / PI
  const current = (torque * type.amps) / (count * ratio * efficiency * type.stall)
  const volts = ((12 - (12 * type.idle) / type.amps) * rpm) / type.rpm + (12 * current) / type.amps
  return {
    rpm,
    current,
    volts,
    torque,
    usage: max(
      abs(volts) / voltageLimit,
      abs(current) / (type === mini ? 32 : neoCurrentLimit),
      abs(rpm) / type.rpm,
    ),
  }
}
export type Base = { x: number; z: number; yaw: number }
export type Twist = { vx: number; vz: number; omega: number }
export const stop: Twist = { vx: 0, vz: 0, omega: 0 }
export const origin: Base = { x: 0, z: 0, yaw: 0 }
export function local(vx: number, vz: number, yaw: number) {
  return [cos(yaw) * vx + sin(yaw) * vz, -sin(yaw) * vx + cos(yaw) * vz]
}
export function swerve(t: Twist, yaw: number, ax = 0, az = 0, mass = 52, alpha = 0) {
  const [vx, vz] = local(t.vx, t.vz, yaw)
  const [u, v] = local(ax, az, yaw)
  const wheels = modules.map(([x, z]) => {
    const dx = vx - t.omega * z,
      dz = vz + t.omega * x
    const fx = (mass * (u - alpha * z)) / 4,
      fz = (mass * (v + alpha * x)) / 4
    const speed = hypot(dx, dz)
    const angle = speed > 0.00001 ? atan2(dz, dx) : atan2(fz, fx)
    const torque = wheelRadius * (fx * cos(angle) + fz * sin(angle))
    return { angle, speed, ...motor(driveMotor, driveRatio, 1, speed / wheelRadius, torque, 0.88) }
  })
  return wheels
}
// Both the pilot and the Live joystick command the same physical modules.
// Limit changes of twist so voltage saturation does not erase momentum.
export function driveDemand(
  old: Twist,
  goal: Twist,
  yaw: number,
  dt: number,
  mass: number,
  accel: number,
) {
  const dx = goal.vx - old.vx,
    dz = goal.vz - old.vz
  const s = min(1, (accel * dt) / max(1e-8, hypot(dx, dz)))
  // Solve for a feasible acceleration. Scaling the entire velocity when
  // voltage saturates would also undo speed the robot already built up.
  const dw = clamp(goal.omega - old.omega, -8 * dt, 8 * dt)
  const demand = (fraction: number) => {
    const dvx = dx * s * fraction,
      dvz = dz * s * fraction,
      domega = dw * fraction
    return swerve(
      { vx: old.vx + dvx, vz: old.vz + dvz, omega: old.omega + domega },
      yaw,
      dvx / dt,
      dvz / dt,
      mass,
      domega / dt,
    )
  }
  let motors = demand(1),
    fraction = 1
  if (motors.some((w) => w.usage > 1)) {
    let lo = 0,
      hi = 1
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2
      if (demand(mid).some((w) => w.usage > 1)) hi = mid
      else lo = mid
    }
    motors = demand(lo)
    fraction = lo
    // External momentum can spin a module above free speed. In that
    // case even zero acceleration is over the normal operating limit.
    // Brake toward rest until a voltage-limited command is feasible.
    if (!lo && motors.some((w) => w.usage > 1)) {
      const linear = min(1, (accel * dt) / max(1e-8, hypot(old.vx, old.vz)))
      const angular = min(1, (8 * dt) / max(1e-8, abs(old.omega)))
      function brake(gain: number) {
        const v = min(linear, gain),
          w = min(angular, gain)
        const twist = {
          vx: old.vx * (1 - v),
          vz: old.vz * (1 - v),
          omega: old.omega * (1 - w),
        }
        return {
          twist,
          motors: swerve(
            twist,
            yaw,
            (-v * old.vx) / dt,
            (-v * old.vz) / dt,
            mass,
            (-w * old.omega) / dt,
          ),
        }
      }
      // With a common gain, wheel angles stay fixed and braking current
      // scales with the gain. Combined translation and spin can exceed 50 A.
      const amps = (b: ReturnType<typeof brake>) => max(...b.motors.map((m) => abs(m.current)))
      const volts = (b: ReturnType<typeof brake>) => max(...b.motors.map((m) => abs(m.volts)))
      let low = min(linear, angular),
        high = max(linear, angular)
      let best = brake(low)
      const current = amps(best)
      if (current > neoCurrentLimit) return brake((low * neoCurrentLimit) / current)
      if (volts(best) <= voltageLimit) return best

      // Back EMF may require stronger braking on the axis with room left.
      // Try its limit, then find the least extra braking that suffices.
      // Keep the actual voltage visible if even maximum braking falls short.
      for (let i = 0; i <= 10 && low < high; i++) {
        const gain = i ? (low + high) / 2 : high
        const next = brake(gain)
        if (amps(next) > neoCurrentLimit) {
          high = gain
          continue
        }
        const voltage = volts(next)
        if (voltage <= voltageLimit || voltage < volts(best)) best = next
        if (voltage > voltageLimit) low = gain
        else high = gain
      }
      return best
    }
  }

  const limited = fraction < 1 || s < 1 || dw !== goal.omega - old.omega
  const twist = limited
    ? {
        vx: old.vx + dx * s * fraction,
        vz: old.vz + dz * s * fraction,
        omega: old.omega + dw * fraction,
      }
    : goal
  return { motors, twist }
}
export function chassis(wheels: ReturnType<typeof swerve>, yaw: number): Twist {
  let vx = 0,
    vz = 0,
    omega = 0
  wheels.forEach(({ speed, angle }, i) => {
    const u = cos(angle) * speed,
      v = sin(angle) * speed,
      [x, z] = modules[i]
    vx += u / 4
    vz += v / 4
    omega += (x * v - z * u) / (8 * wheelbase ** 2)
  })
  return { vx: vx * cos(yaw) - vz * sin(yaw), vz: vx * sin(yaw) + vz * cos(yaw), omega }
}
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
