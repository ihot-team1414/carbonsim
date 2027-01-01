import { busVoltage, defaultDrive, dynoMotor, mini, neo, type SwerveDrive } from './drive'

/** Empirical 12 V endpoints. Free rpm, stall N·m, stall A and free-running A. */
export type MotorCurve = Readonly<typeof neo>

// See docs/kickoff/power.md for the vendor tables and controller modes.
export const motors = Object.freeze({
  neo: Object.freeze({ ...neo }),
  neo550: Object.freeze({ ...mini }),
  neoVortex: Object.freeze({ rpm: 6784, stall: 3.6, amps: 211, idle: 3.6 }),
  // Both Kraken presets use FOC unless the name ends in Standard.
  // Keep CTRE's CSV endpoints to reproduce the team drive fit.
  krakenX60: Object.freeze({
    rpm: 5784.648111182809,
    stall: 9.361526464,
    amps: 476.0982479,
    idle: 3.4958424205207166,
  }),
  krakenX60Standard: Object.freeze({
    rpm: 6065.328680453382,
    stall: 7.157265551,
    amps: 374.3825832,
    idle: 2.8343270852023466,
  }),
  krakenX44: Object.freeze({
    rpm: 7367.553144197232,
    stall: 5.011141122,
    amps: 329.1879392,
    idle: 3.2314624715135096,
  }),
  krakenX44Standard: Object.freeze({
    rpm: 7757.6047386285445,
    stall: 4.113357107,
    amps: 279.0986925,
    idle: 3.156052589044805,
  }),
  falcon500: Object.freeze({ rpm: 6380, stall: 4.69, amps: 257, idle: 1.5 }),
})

/** Identical, equally loaded motors on one output. Limits apply to each controller. */
export type Transmission = {
  motor: keyof typeof motors | MotorCurve
  /** Motor revolutions per output revolution. */
  ratio: number
  efficiency: number
  count?: number
  /** Stator A, supply A, and absolute terminal V. */
  currentLimit?: number
  supplyLimit?: number
  voltageLimit?: number
}
export type MotorLoad = Transmission & {
  /** Signed output rad/s and N·m. Opposite signs mean the load is backdriving the motor. */
  speed: number
  torque: number
}
export type Battery = {
  openVolts: number
  /** Total series resistance in ohms, including the common wiring. */
  resistance: number
  brownoutVolts?: number
  /** Simultaneous electrical demand outside these motor groups, e.g. drivetrain and controls. */
  otherWatts?: number
}

/** Wheel controller readings from the drive solver, grouped by simultaneous substep. */
export type SwerveDemand = {
  drive: SwerveDrive
  steps: readonly (readonly { volts: number; current: number }[])[]
}

export const defaultBattery = Object.freeze({
  openVolts: 12.6,
  resistance: 0.015,
  brownoutVolts: 6.75,
  otherWatts: 0,
})

function fields(value: unknown, path: string, keys: readonly string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  )
    throw new RangeError(`${path} must be an object`)
  for (const key of Object.keys(value))
    if (!keys.includes(key)) throw new RangeError(`Unknown setting ${path}.${key}`)
}

// Keep products and ratios finite on the same broad scale as checkDrive.
function check(value: number, path: string, min = 1e-9, max = 1e6) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new RangeError(`${path} must be between ${min} and ${max}`)
}

// Round off operations such as converting a free speed from rpm to rad/s and back.
function utilization(value: number) {
  return Math.abs(value - 1) < 1e-12 ? 1 : value
}

function curve(motor: Transmission['motor'], path: string): MotorCurve {
  if (typeof motor === 'string') {
    if (!Object.hasOwn(motors, motor)) throw new RangeError(`Unknown ${path} preset ${motor}`)
    return motors[motor]
  }
  fields(motor, path, Object.keys(neo))
  check(motor.rpm, `${path}.rpm`)
  check(motor.stall, `${path}.stall`)
  check(motor.amps, `${path}.amps`)
  check(motor.idle, `${path}.idle`, 0)
  if (motor.idle >= motor.amps) throw new RangeError(`${path}.idle must be below stall amps`)
  return motor
}

const loadKeys = [
  'motor',
  'ratio',
  'efficiency',
  'count',
  'currentLimit',
  'supplyLimit',
  'voltageLimit',
  'speed',
  'torque',
]

function demand(load: MotorLoad, index: number) {
  const path = `loads[${index}]`
  fields(load, path, loadKeys)
  const { speed, torque, ratio, efficiency, count = 1, voltageLimit = 12 } = load
  const motor = curve(load.motor, `${path}.motor`)
  check(speed, `${path}.speed`, -1e6)
  check(torque, `${path}.torque`, -1e18, 1e18) // stall × count × ratio
  check(ratio, `${path}.ratio`)
  check(efficiency, `${path}.efficiency`, 1e-9, 1)
  check(count, `${path}.count`, 1)
  if (!Number.isInteger(count)) throw new RangeError(`${path}.count must be an integer`)
  check(voltageLimit, `${path}.voltageLimit`, 1e-9, 12)
  for (const key of ['currentLimit', 'supplyLimit'] as const)
    if (load[key] !== undefined) check(load[key], `${path}.${key}`)

  // Resolve the gearbox once. On descent only a fraction of the incoming
  // mechanical power reaches the shaft. At rest size for lifting the load.
  const outputWatts = speed * torque
  const shaftTorque = (torque * (outputWatts < 0 ? efficiency : 1 / efficiency)) / (count * ratio)
  const shaftWatts = shaftTorque * speed * ratio
  // dynoMotor takes speed magnitude and signed torque along that direction.
  // A unit radius, direct drive represents a single bare motor shaft.
  const direction = Math.sign(speed || torque) || 1
  const point = dynoMotor(
    {
      ...defaultDrive,
      wheelRadius: 1,
      driveRatio: 1,
      efficiency: 1,
      driveMotor: motor,
      voltageLimit,
      currentLimit: load.currentLimit ?? Infinity,
    },
    Math.abs(speed) * ratio,
    direction * shaftTorque,
  )
  const current = direction * point.current
  const volts = direction * point.volts
  const copperWatts = current * current * (12 / motor.amps)
  // Independent empirical torque and current fits need not conserve energy.
  // Budget at least shaft work plus estimated resistive loss. Never credit regen.
  const terminalWatts = volts * current
  const supplyWatts = Math.max(0, terminalWatts, shaftWatts + copperWatts)
  return {
    count,
    speed,
    torque,
    rpm: direction * point.rpm,
    shaftTorque,
    shaftWatts,
    outputWatts,
    gearboxWatts: Math.max(0, count * shaftWatts - outputWatts),
    current,
    volts,
    terminalWatts,
    copperWatts,
    supplyWatts,
  }
}

function controller(
  { current, volts, supplyWatts }: { current: number; volts: number; supplyWatts: number },
  {
    currentLimit = Infinity,
    supplyLimit = Infinity,
    voltageLimit = 12,
  }: Pick<Transmission, 'currentLimit' | 'supplyLimit' | 'voltageLimit'>,
  busVolts: number,
) {
  const supplyAmps = supplyWatts / busVolts
  const voltage = utilization(Math.abs(volts) / Math.min(busVolts, voltageLimit))
  const stator = utilization(Math.abs(current) / currentLimit)
  const supply = utilization(supplyAmps / supplyLimit)
  const exceeded: string[] = []
  if (voltage > 1) exceeded.push('voltage')
  if (stator > 1) exceeded.push('stator current')
  if (supply > 1) exceeded.push('supply current')
  return { supplyAmps, usage: Math.max(voltage, stator, supply), exceeded }
}

// A wheel can require peak volts on a different substep than peak bus draw.
// Use the solver's own signed V and A, including its braking convention.
function checkSwerve(
  { drive, steps }: SwerveDemand,
  voltageAt: (additionalWatts: number) => number,
) {
  if (!Array.isArray(steps)) throw new RangeError('Expected swerve substeps')
  if (drive?.modules?.length !== defaultDrive.modules.length)
    throw new RangeError('Expected a resolved four-module swerve drive')
  const { currentLimit, voltageLimit, power } = drive
  const limits = { currentLimit, voltageLimit, supplyLimit: power?.supplyLimit }
  check(currentLimit, 'swerve.currentLimit')
  check(voltageLimit, 'swerve.voltageLimit')
  if (power) check(power.supplyLimit, 'swerve.supplyLimit')
  let watts = 0,
    usage = 0
  const exceeded = new Set<string>()
  for (const [step, wheels] of steps.entries()) {
    if (!Array.isArray(wheels) || wheels.length !== drive.modules.length)
      throw new RangeError(`Expected one reading per swerve module at step ${step}`)
    let draw = 0
    for (const wheel of wheels) {
      check(wheel?.volts, 'swerve.volts', -1e6)
      check(wheel?.current, 'swerve.current', -1e6)
      draw += Math.max(0, wheel.volts * wheel.current)
    }
    watts = Math.max(watts, draw)
    const busVolts = voltageAt(draw)
    for (const { volts, current } of wheels) {
      const load = controller(
        { volts, current, supplyWatts: Math.max(0, volts * current) },
        limits,
        busVolts,
      )
      usage = Math.max(usage, load.usage)
      for (const reason of load.exceeded) exceeded.add(reason)
    }
  }
  return { watts, usage, exceeded: [...exceeded] }
}

/** Check simultaneous, unclipped demands. Each row has group output torque, speed and
 *  output/gearbox watts. Shaft and electrical quantities in that row are per motor.
 *  With swerve samples, hold the other loads fixed and report the worst bus.
 *  Above peak source power, busVolts is the collapse boundary. */
export function powertrain(
  loads: readonly MotorLoad[],
  battery: Battery = defaultBattery,
  swerve?: SwerveDemand,
) {
  if (!Array.isArray(loads)) throw new RangeError('loads must be an array')
  fields(battery, 'battery', Object.keys(defaultBattery))
  const {
    openVolts,
    resistance,
    brownoutVolts = defaultBattery.brownoutVolts,
    otherWatts = 0,
  } = battery
  check(openVolts, 'battery.openVolts')
  check(resistance, 'battery.resistance', 0)
  check(brownoutVolts, 'battery.brownoutVolts', 0)
  check(otherWatts, 'battery.otherWatts', 0)

  const requested = Array.from(loads, demand)
  const fixed = requested.reduce((sum, m) => sum + m.count * m.supplyWatts, otherWatts)
  const voltageAt = (draw: number) =>
    busVoltage({ openVolts, resistance, grip: 1, supplyLimit: Infinity }, fixed + draw)
  if (swerve !== undefined) fields(swerve, 'swerve', ['drive', 'steps'])
  const wheels = swerve && checkSwerve(swerve, voltageAt)
  const watts = fixed + (wheels?.watts ?? 0)
  const busVolts = voltageAt(wheels?.watts ?? 0)
  const transfer = utilization((4 * resistance * watts) / (openVolts * openVolts))
  const overloaded = transfer > 1
  const busUsage = Math.max(transfer, utilization(brownoutVolts / busVolts))
  const brownout = busUsage > 1
  let usage = Math.max(busUsage, wheels?.usage ?? 0)
  const results = requested.map((m, i) => {
    const { supplyAmps, usage: local, exceeded } = controller(m, loads[i], busVolts)
    const used = Math.max(busUsage, local)
    if (brownout) exceeded.unshift(overloaded ? 'source power' : 'brownout')
    usage = Math.max(usage, used)
    return { ...m, supplyAmps, usage: used, feasible: used <= 1, exceeded }
  })
  const supplyAmps = watts / busVolts
  return {
    feasible: usage <= 1,
    usage,
    busVolts,
    overloaded,
    brownout,
    watts,
    supplyAmps,
    batteryLossWatts: overloaded ? null : resistance * supplyAmps ** 2,
    ...(wheels && { swerve: wheels }),
    loads: results,
  }
}

/** Maximum motoring N·m (magnitude) with all other loads unchanged.
 *  Null means even the unloaded shaft and simultaneous loads cannot run together. */
export function availableTorque(
  transmission: Transmission,
  speed: number,
  battery: Battery = defaultBattery,
  simultaneous: readonly MotorLoad[] = [],
): number | null {
  if (!Array.isArray(simultaneous)) throw new RangeError('simultaneous must be an array')
  const candidate = { ...transmission, speed, torque: 0 }
  const loads = [candidate, ...simultaneous]
  if (!powertrain(loads, battery).feasible) return null
  const { motor, count = 1, ratio, efficiency } = transmission
  const rated = curve(motor, 'motor')
  const stall = rated.stall * count * ratio * efficiency
  let high = stall
  let low = 0
  // Only the motoring quadrant is monotone. Each trial uses the common bus,
  // so a fixed second axis can run out of voltage before this axis does.
  const direction = speed < 0 ? -1 : 1
  for (let i = 0; i < 48; i++) {
    const mid = (low + high) / 2
    candidate.torque = direction * mid
    if (powertrain(loads, battery).feasible) low = mid
    else high = mid
  }
  // Do not report round-off at the free speed as usable shaft torque.
  return low <= stall * 1e-11 ? 0 : low
}

export type ThermalModel = {
  ambientC: number
  /** Effective thermal mass in J/K and resistance to ambient in K/W. */
  joulesPerDegree: number
  degreesPerWatt: number
}

/** Exact one-node thermal step at constant loss. Fit both parameters to this installation. */
export function motorTemperature(
  initialC: number,
  lossWatts: number,
  seconds: number,
  model: ThermalModel,
) {
  fields(model, 'thermal', ['ambientC', 'joulesPerDegree', 'degreesPerWatt'])
  const { ambientC, joulesPerDegree, degreesPerWatt } = model
  check(initialC, 'initialC', -273.15)
  check(ambientC, 'thermal.ambientC', -273.15)
  check(lossWatts, 'lossWatts', 0)
  check(seconds, 'seconds', 0)
  check(joulesPerDegree, 'thermal.joulesPerDegree')
  check(degreesPerWatt, 'thermal.degreesPerWatt')
  const timeConstant = joulesPerDegree * degreesPerWatt
  const equilibrium = ambientC + lossWatts * degreesPerWatt
  return initialC + (initialC - equilibrium) * Math.expm1(-seconds / timeConstant)
}
