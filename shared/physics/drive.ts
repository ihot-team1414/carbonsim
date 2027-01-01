// SI field coordinates. Positive yaw turns +X toward +Z.
// Wheel positions and steering angles are in the chassis frame.
import type { MotionMath } from './rigid/math'

const { abs, max, min, floor, PI } = Math
export const neo = { rpm: 5676, stall: 2.6, amps: 105, idle: 1.8 }
export const mini = { rpm: 11000, stall: 0.97, amps: 100, idle: 1.4 }
// Default SDS MK5 R2, 14T pinion, nominal 4-inch wheel. SDS quotes 5820 rpm
// for the NEO in its free-speed table. Motor data from WPILib otherwise.
const hardware = {
  wheelbase: 0.32385,
  wheelRadius: 0.0508,
  driveRatio: (54 / 14) * (25 / 32) * (30 / 15),
  driveMotor: { ...neo, rpm: 5820 },
  efficiency: 0.88,
  voltageLimit: 11.5,
  currentLimit: 50,
}
// Optional for live driving. The planner's original fixed bus and ideal
// traction stay in effect until a season supplies a measured motor curve.
export type DrivePower = {
  grip: number
  openVolts: number
  resistance: number
  supplyLimit: number
}
/** Four modules at (±wheelbase, ±trackwidth) in chassis X/Z metres.
 *  Both distances are half spacings. Omit trackwidth for a square layout. */
export type SwerveOptions = Partial<typeof hardware> & {
  trackwidth?: number
  power?: DrivePower
}
export function swerveDrive(options: SwerveOptions = {}) {
  const drive = { ...hardware, ...options }
  const { wheelbase, trackwidth = wheelbase } = drive
  const modules = [
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ].map(([x, z]) => [x * wheelbase, z * trackwidth])
  return { ...drive, trackwidth, modules }
}
export type SwerveDrive = ReturnType<typeof swerveDrive>
export const defaultDrive = swerveDrive()
export const { wheelbase, wheelRadius, driveRatio, driveMotor, modules } = defaultDrive
export const defaultLimits = {
  maxSpeed: 5.12, // m/s
  maxOmega: 3.6, // rad/s
  acceleration: 6.15, // m/s²
  angularAcceleration: 8, // rad/s²
  maxForce: 324, // N
}
export type DriveLimits = typeof defaultLimits
/** Serializable overrides on a robot, separate from the derived module layout. */
export type DriveSpec = { hardware?: SwerveOptions; limits?: Partial<DriveLimits> }
export type DriveProfile = { drive: SwerveDrive; limits: DriveLimits }

/** Check the data before a robot file can override any part of the drive. */
export function checkDrive(value: unknown): string[] {
  const problems: string[] = []
  function object(value: unknown, path: string, keys: string[]) {
    if (
      !value ||
      typeof value !== 'object' ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    ) {
      problems.push(`${path} should be an object`)
      return
    }
    for (const key of Object.keys(value))
      if (!keys.includes(key)) problems.push(`Unknown setting ${path}.${key}`)
    return value as Record<string, unknown>
  }
  function number(value: unknown, path: string, zero = false) {
    // Leave ample room for different hardware while keeping products, ratios
    // and their squares away from overflow and underflow in the motor solver.
    if (zero && value === 0) return
    if (typeof value !== 'number' || !(value >= 1e-9 && value <= 1e6))
      problems.push(`${path} should be ${zero ? 'zero or ' : ''}between 1e-9 and 1e6`)
  }
  const spec = object(value, 'drivetrain', ['hardware', 'limits'])
  if (!spec) return problems
  if ('limits' in spec) {
    const limits = object(spec.limits, 'drivetrain.limits', Object.keys(defaultLimits))
    for (const key of Object.keys(defaultLimits))
      if (limits && key in limits) number(limits[key], `drivetrain.limits.${key}`, true)
  }
  if (!('hardware' in spec)) return problems
  const path = 'drivetrain.hardware'
  const keys = [...Object.keys(hardware), 'trackwidth']
  const drive = object(spec.hardware, path, [...keys, 'power'])
  if (!drive) return problems
  for (const key of keys)
    if (key !== 'driveMotor' && key in drive) number(drive[key], `${path}.${key}`)
  if (typeof drive.efficiency === 'number' && drive.efficiency > 1)
    problems.push(`${path}.efficiency cannot exceed 1`)
  if ('driveMotor' in drive) {
    const keys = Object.keys(neo)
    const motor = object(drive.driveMotor, `${path}.driveMotor`, keys)
    if (motor) {
      for (const key of keys) number(motor[key], `${path}.driveMotor.${key}`, key === 'idle')
      if (
        typeof motor.idle === 'number' &&
        typeof motor.amps === 'number' &&
        motor.idle >= motor.amps
      )
        problems.push(`${path}.driveMotor.idle must be below stall amps`)
    }
  }
  if ('power' in drive) {
    const keys = ['grip', 'openVolts', 'resistance', 'supplyLimit']
    const power = object(drive.power, `${path}.power`, keys)
    if (power)
      for (const key of keys) number(power[key], `${path}.power.${key}`, key === 'resistance')
  }
  return problems
}

/** Resolve a file's settings once, before stepping the world. */
export function driveProfile(spec: DriveSpec = {}): DriveProfile {
  const problems = checkDrive(spec)
  if (problems.length) throw new RangeError(problems.join('\n'))
  const drive = swerveDrive(spec.hardware)
  // Tuning one instance must not edit a robot file or a second robot's motor.
  drive.driveMotor = { ...drive.driveMotor }
  if (drive.power) drive.power = { ...drive.power }
  return { drive, limits: { ...defaultLimits, ...spec.limits } }
}

// Fit the two straight lines in CTR's 12 V dynamometer data, including
// the measured current at zero shaft torque. Current is signed under braking.
export function dynoMotor(drive: SwerveDrive, speed: number, torque: number) {
  const { driveMotor: m, wheelRadius, driveRatio, efficiency, currentLimit, voltageLimit } = drive
  const rpm = (speed * driveRatio * 30) / (PI * wheelRadius)
  const shaft = torque / (driveRatio * efficiency)
  const current = (shaft / m.stall) * (m.amps - m.idle) + (speed > 0 || shaft > 0 ? m.idle : 0)
  const volts = 12 * (current / m.amps + ((1 - m.idle / m.amps) * rpm) / m.rpm)
  return {
    rpm,
    current,
    volts,
    torque,
    usage: max(abs(volts) / voltageLimit, abs(current) / currentLimit),
  }
}

// One battery feeds all four modules. At a given electrical load P, solve
// V = Voc - R P/V on the high-voltage branch. Ignore regenerative credit.
export function busVoltage(power: DrivePower, watts: number) {
  const half = power.openVolts / 2
  return half + Math.sqrt(max(0, half * half - power.resistance * watts))
}

export function motor(
  type: typeof neo,
  ratio: number,
  count: number,
  speed: number,
  torque: number,
  efficiency = 0.78,
  currentLimit = type === mini ? 32 : hardware.currentLimit,
  voltageLimit = hardware.voltageLimit,
) {
  const rpm = (speed * ratio * 30) / PI
  const current = (torque * type.amps) / (count * ratio * efficiency * type.stall)
  const volts = ((12 - (12 * type.idle) / type.amps) * rpm) / type.rpm + (12 * current) / type.amps
  return {
    rpm,
    current,
    volts,
    torque,
    usage: max(abs(volts) / voltageLimit, abs(current) / currentLimit, abs(rpm) / type.rpm),
  }
}
export type Base = { x: number; z: number; yaw: number }
export type Twist = { vx: number; vz: number; omega: number }
export const stop: Twist = { vx: 0, vz: 0, omega: 0 }
/** How far something held a chassis back from where it was driven. */
export type Shove = Base
/** Apply the full pose correction. For a passive stop, supply yaw inertia
 *  divided by mass (m²). A prescribed displacement can also do work, e.g.
 *  when a moving platform pushes a robot. */
export function brace(
  b: Base & Twist,
  { x, z, yaw }: Shove,
  seconds: number,
  inertiaPerMass?: number,
) {
  b.x += x
  b.z += z
  b.yaw += yaw
  let share = 1
  if (inertiaPerMass !== undefined) {
    // Project velocity onto the correction in the kinetic energy metric.
    // An inelastic reaction stops the incoming component at most. Any
    // remaining displacement repairs overlap without storing momentum.
    const norm = x * x + z * z + inertiaPerMass * yaw * yaw
    const incoming = -(b.vx * x + b.vz * z + inertiaPerMass * b.omega * yaw)
    share = norm > 0 ? min(1, max(0, (incoming * seconds) / norm)) : 0
  }
  b.vx += (x * share) / seconds
  b.vz += (z * share) / seconds
  b.omega += (yaw * share) / seconds
}
export const origin: Base = { x: 0, z: 0, yaw: 0 }
export function local(vx: number, vz: number, yaw: number, { cos, sin }: MotionMath = Math) {
  const c = cos(yaw),
    s = sin(yaw)
  return [c * vx + s * vz, -s * vx + c * vz]
}
export function swerve(
  t: Twist,
  yaw: number,
  ax = 0,
  az = 0,
  mass = 52,
  alpha = 0,
  drive = defaultDrive,
  math: MotionMath = Math,
) {
  const { sin, cos, hypot, atan2 } = math
  const { modules, wheelRadius, driveMotor, driveRatio, efficiency, currentLimit, voltageLimit } =
    drive
  const [vx, vz] = local(t.vx, t.vz, yaw, math)
  const [u, v] = local(ax, az, yaw, math)
  const wheels = modules.map(([x, z]) => {
    const dx = vx - t.omega * z,
      dz = vz + t.omega * x
    const fx = (mass * (u - alpha * z)) / 4,
      fz = (mass * (v + alpha * x)) / 4
    const speed = hypot(dx, dz)
    const angle = speed > 0.00001 ? atan2(dz, dx) : atan2(fz, fx)
    const torque = wheelRadius * (fx * cos(angle) + fz * sin(angle))
    if (drive.power) {
      const wheel = dynoMotor(drive, speed, torque)
      // Lateral grip and yaw share each tire's force budget with acceleration.
      wheel.usage = max(wheel.usage, (4 * hypot(fx, fz)) / (mass * 9.80665 * drive.power.grip))
      return { angle, speed, ...wheel }
    }
    return {
      angle,
      speed,
      ...motor(
        driveMotor,
        driveRatio,
        1,
        speed / wheelRadius,
        torque,
        efficiency,
        currentLimit,
        voltageLimit,
      ),
    }
  })
  if (drive.power) {
    const p = drive.power
    const watts = wheels.reduce((sum, w) => sum + max(0, w.volts * w.current), 0)
    const bus = busVoltage(p, watts)
    for (const w of wheels)
      w.usage = max(
        w.usage,
        abs(w.volts) / bus,
        (w.volts * w.current) / (bus * p.supplyLimit),
        (4 * p.resistance * watts) / (p.openVolts * p.openVolts),
      )
  }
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
  angularAcceleration = defaultLimits.angularAcceleration,
  drive = defaultDrive,
  math: MotionMath = Math,
) {
  const { hypot } = math
  const { currentLimit, voltageLimit } = drive
  const dx = goal.vx - old.vx,
    dz = goal.vz - old.vz
  const s = min(1, (accel * dt) / max(1e-8, hypot(dx, dz)))
  // Solve for a feasible acceleration. Scaling the entire velocity when
  // voltage saturates would also undo speed the robot already built up.
  const turn = angularAcceleration * dt
  const dw = max(-turn, min(turn, goal.omega - old.omega))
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
      drive,
      math,
    )
  }
  const worst = (motors: ReturnType<typeof swerve>) => {
    let most = 0
    for (const w of motors) most = max(most, w.usage)
    return most
  }
  let motors = demand(1),
    fraction = 1
  const usage = worst(motors)
  if (usage > 1) {
    // The most that is feasible, in steps of 1/1024. Usage is close to straight in
    // the fraction, so a line through the last two tries lands next to the answer.
    // Every robot does this in every step.
    const steps = 1024
    let lo = 0,
      hi = steps,
      last = { at: steps, usage },
      next = steps / usage
    for (let i = 0; hi - lo > 1; i++) {
      const near = max(lo + 1, min(hi - 1, floor(next)))
      const at = i < 6 && !Number.isNaN(near) ? near : (lo + hi) >> 1
      const tried = demand(at / steps),
        used = worst(tried)
      if (used > 1) hi = at
      else {
        lo = at
        motors = tried
      }
      next = at + ((1 - used) * (last.at - at)) / (last.usage - used)
      last = { at, usage: used }
    }
    if (!lo) motors = demand(0)
    fraction = lo / steps
    // External momentum can spin a module above free speed. In that
    // case even zero acceleration is over the normal operating limit.
    // Brake toward rest until a voltage-limited command is feasible.
    if (!lo && worst(motors) > 1) {
      const linear = min(1, (accel * dt) / max(1e-8, hypot(old.vx, old.vz)))
      const angular = min(1, turn / max(1e-8, abs(old.omega)))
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
            drive,
            math,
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
      if (current > currentLimit) return brake((low * currentLimit) / current)
      if (volts(best) <= voltageLimit) return best

      // Back EMF may require stronger braking on the axis with room left.
      // Try its limit, then find the least extra braking that suffices.
      // Keep the actual voltage visible if even maximum braking falls short.
      for (let i = 0; i <= 10 && low < high; i++) {
        const gain = i ? (low + high) / 2 : high
        const next = brake(gain)
        if (amps(next) > currentLimit) {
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
export function chassis(
  wheels: ReturnType<typeof swerve>,
  yaw: number,
  drive = defaultDrive,
  { cos, sin }: MotionMath = Math,
): Twist {
  const { modules, wheelbase, trackwidth = wheelbase } = drive
  // Sum of squared distances to the four module centres.
  const radiusSum = 4 * (wheelbase ** 2 + trackwidth ** 2)
  let vx = 0,
    vz = 0,
    omega = 0
  wheels.forEach(({ speed, angle }, i) => {
    const u = cos(angle) * speed,
      v = sin(angle) * speed,
      [x, z] = modules[i]
    vx += u / 4
    vz += v / 4
    omega += (x * v - z * u) / radiusSum
  })
  return { vx: vx * cos(yaw) - vz * sin(yaw), vz: vx * sin(yaw) + vz * cos(yaw), omega }
}

// Trapezoidal integration in field coordinates. out may alias prior.
export function integrate(out: Base & Twist, prior: Base & Twist, next: Twist, dt: number) {
  out.x = prior.x + (prior.vx + next.vx) * dt * 0.5
  out.z = prior.z + (prior.vz + next.vz) * dt * 0.5
  out.yaw = prior.yaw + (prior.omega + next.omega) * dt * 0.5
  out.vx = next.vx
  out.vz = next.vz
  out.omega = next.omega
}
