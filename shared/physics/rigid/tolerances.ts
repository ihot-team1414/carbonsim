// Assembly differences are sampled once. The small running variations below
// depend only on simulation time, so a checkpoint needs no random stream.
import type { LinkCollider, RobotSpec, Roller, Vec3 } from '../../robot'
import { checkRobot } from '../../robot/validate'
import { draw } from '../../sim/random'
import { defaultBattery } from '../powertrain'
import { add, dot, length, rotate } from './math'
import type { Field, Material } from './types'

// Guardrails for sensitivity studies, not manufacturing specifications.
const limits = {
  mass: [0.5, 1.5],
  driveGrip: [0.25, 2],
  battery: [0.75, 1.1],
  resistance: [0.25, 3],
  rollerRpm: [0.5, 1.5],
  rollerGrip: [0, 2],
  rollerStiffness: [0.25, 3],
  rollerRadius: [0.8, 1.2],
  railOffset: [-0.01, 0.01],
  jointRate: [0.5, 1.5],
  fieldFriction: [0, 2],
  fieldRebound: [0, 1.25],
} as const
type Parameter = keyof typeof limits
type Span = readonly [low: number, high: number]

/** Static spans are factors except for railOffset, metres per bearing rail
 * outward from its opposing rail. Running drift is a peak fractional change. */
export type Tolerances = Partial<Record<Parameter, Span>> & {
  seed: number
  motorDrift?: number
  gripDrift?: number
}

function unsigned(n: unknown, name: string): number {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 0xffffffff)
    throw new RangeError(`${name} must be an unsigned 32-bit integer`)
  return n >>> 0
}

// Inspect descriptors so even an accessor on a span endpoint cannot run.
function data(value: unknown, path: string, pair = false): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw new TypeError(`${path} needs plain data`)
  const proto = Object.getPrototypeOf(value)
  if (pair) {
    if (!Array.isArray(value) || proto !== Array.prototype || value.length !== 2)
      throw new TypeError(`${path} needs [low, high]`)
  } else if (Array.isArray(value) || (proto !== Object.prototype && proto !== null))
    throw new TypeError(`${path} needs a plain object`)
  const result: Record<string, unknown> = Object.create(null)
  for (const key of Reflect.ownKeys(value)) {
    if (pair && key === 'length') continue
    const item = Object.getOwnPropertyDescriptor(value, key)!
    if (typeof key !== 'string' || !item.enumerable || !('value' in item))
      throw new TypeError(`${path} needs plain data properties`)
    if (pair && key !== '0' && key !== '1') throw new RangeError(`Unknown setting ${path}.${key}`)
    result[key] = item.value
  }
  return result
}

function amplitude(name: 'motorDrift' | 'gripDrift', value: unknown) {
  const max = name === 'motorDrift' ? 0.1 : 0.25
  if (typeof value !== 'number' || !(value >= 0 && value <= max))
    throw new RangeError(`tolerances.${name} must be a fraction between 0 and ${max}`)
  return value
}

/** Detach from caller data, with a stable key order for saved worlds. */
export function readTolerances(value: unknown): Tolerances {
  const input = data(value, 'tolerances')
  const result: Tolerances = { seed: unsigned(input.seed, 'tolerances.seed') }
  for (const key of Object.keys(input).sort()) {
    if (key === 'seed') continue
    if (key === 'motorDrift' || key === 'gripDrift') {
      result[key] = amplitude(key, input[key])
      continue
    }
    const path = `tolerances.${key}`
    if (!Object.hasOwn(limits, key)) throw new RangeError(`Unknown setting ${path}`)
    const name = key as Parameter
    const [min, max] = limits[name]
    const { 0: low, 1: high } = data(input[key], path, true)
    if (
      typeof low !== 'number' ||
      typeof high !== 'number' ||
      !(min <= low && low <= high && high <= max)
    )
      throw new RangeError(`${path} needs ordered values between ${min} and ${max}`)
    result[name] = [low, high]
  }
  return result
}

/** Illustrative estimates for an uncalibrated practice robot and field. */
export function estimatedTolerances(seed: number): Tolerances {
  return readTolerances({
    seed,
    mass: [0.985, 1.015],
    driveGrip: [0.94, 1.06],
    battery: [0.975, 1.015],
    resistance: [0.85, 1.25],
    rollerRpm: [0.98, 1.02],
    rollerGrip: [0.92, 1.08],
    rollerStiffness: [0.9, 1.1],
    rollerRadius: [0.98, 1],
    railOffset: [-0.0008, 0.0008],
    jointRate: [0.97, 1.03],
    fieldFriction: [0.94, 1.06],
    fieldRebound: [0.97, 1.03],
    motorDrift: 0.012,
    gripDrift: 0.025,
  })
}

// Stable names isolate every component from unrelated edits and draw order.
function channel(name: string) {
  let hash = 2166136261
  for (let i = 0; i < name.length; i++) hash = Math.imul(hash ^ name.charCodeAt(i), 16777619)
  return hash
}

function changes(span?: Span, nominal = 1) {
  return span && (span[0] !== nominal || span[1] !== nominal)
}

// Average two independent uniforms for a triangular distribution. Sharing
// one draw couples related quantities without forcing them to move in lockstep.
function sample(t: Tolerances, name: Parameter, part: string, shared?: number) {
  const span = t[name]
  if (!span) return name === 'railOffset' ? 0 : 1
  const [low, high] = span
  if (low === high) return low
  const key = channel(`${name}:${part}`)
  const a = shared ?? draw(t.seed, ~key)
  return low + (high - low) * ((a + draw(t.seed, key)) / 2)
}

const mainBreaker = 120 // A, far above what one drive motor's controller allows

function driveOf(robot: RobotSpec, part: string, t: Tolerances) {
  const { drivetrain } = robot
  const hardware = drivetrain?.hardware
  const power = hardware?.power
  const charge = draw(t.seed, channel(`charge:${part}`))
  const battery = sample(t, 'battery', part, charge)
  const resistance = sample(t, 'resistance', part, 1 - charge)
  const grip = sample(t, 'driveGrip', part)
  if (battery === 1 && grip === 1 && resistance === 1) return drivetrain
  const { openVolts, resistance: ohms } = defaultBattery
  const own = power ?? { grip: 1, openVolts, resistance: ohms, supplyLimit: mainBreaker }
  return {
    ...drivetrain,
    hardware: {
      ...hardware,
      power: {
        ...own,
        grip: own.grip * grip,
        openVolts: own.openVolts * battery,
        resistance: own.resistance * resistance,
      },
    },
  }
}

const axisOf = (r: Roller) => (r.rotation ? rotate(r.rotation, r.axis) : r.axis)

// Infer a gap only for parallel counter-rotating shafts on one rigid link.
// All wheels along a shaft keep their spacing. Successive shafts on one
// rail share its placement error, including on a tilted shooter.
function onRail(roller: Roller, rollers: readonly Roller[], offset: number): Vec3 {
  if (!offset) return roller.at
  const axis = axisOf(roller)
  let best = Infinity
  let nearest = ''
  let at = roller.at
  for (const other of rollers) {
    if (
      other.link !== roller.link ||
      dot(axis, axisOf(other)) * roller.inward * other.inward > -0.999
    )
      continue
    const delta = add(roller.at, other.at, -1)
    const radial = add(delta, axis, -dot(delta, axis))
    const distance = length(...radial)
    if (distance > 1e-6 && (distance < best || (distance === best && other.id < nearest))) {
      best = distance
      nearest = other.id
      at = add(roller.at, radial, offset / distance)
    }
  }
  return at
}

// A rigid cylinder at the exact shaft centre, with the same axis, is its
// axle. Keep that collision surface concentric with the compliant treads.
function moveAxle(part: LinkCollider, before: readonly Roller[], after: readonly Roller[]) {
  if (part.shape.type !== 'cylinder') return part
  const up: Vec3 = [0, 1, 0]
  const axis = part.rotation ? rotate(part.rotation, up) : up
  const i = before.findIndex(
    (r) =>
      r.link === part.link &&
      r.at.every((v, j) => v === part.at[j]) &&
      Math.abs(dot(axisOf(r), axis)) > 0.999,
  )
  return i < 0 || after[i].at === before[i].at ? part : { ...part, at: after[i].at }
}

/** Call once per new seat or replacement, always from the nominal design. */
export function varyRobot(robot: RobotSpec, seat: number, settings?: Tolerances): RobotSpec {
  if (settings === undefined) return robot
  const t = readTolerances(settings)
  const part = `seat:${unsigned(seat, 'seat')}`
  const mass = robot.mass * sample(t, 'mass', part)
  const drivetrain = driveOf(robot, part, t)
  const result = { ...robot, mass }
  if (mass !== robot.mass && robot.balance?.moving)
    result.balance = {
      ...robot.balance,
      moving: robot.balance.moving.map((part) => ({
        ...part,
        mass: (part.mass * mass) / robot.mass,
      })),
    }
  if (drivetrain) result.drivetrain = drivetrain
  if (changes(t.jointRate)) {
    const pace = new Map<string, number>()
    result.joints = robot.joints.map((joint) => {
      const factor = joint.follows
        ? pace.get(joint.follows.joint)!
        : sample(t, 'jointRate', `${part}:${joint.id}`)
      pace.set(joint.id, factor)
      // Same stopping distance and travel at a different pace.
      return {
        ...joint,
        rate: joint.rate * factor,
        acceleration: joint.acceleration * factor * factor,
      }
    })
  }
  if (
    changes(t.rollerRadius) ||
    changes(t.rollerStiffness) ||
    changes(t.rollerRpm) ||
    changes(t.rollerGrip) ||
    changes(t.railOffset, 0)
  ) {
    const motor = new Map<string, string>()
    for (const { shafts } of robot.rollerDrives ?? [])
      for (const { roller } of shafts) motor.set(roller, shafts[0].roller)
    result.rollers = robot.rollers.map((roller) => {
      const shaft = `${part}:${roller.id}`
      const input = motor.get(roller.id)
      const tread = draw(t.seed, channel(`tread:${shaft}`))
      const radius = sample(t, 'rollerRadius', shaft, tread)
      const grip = sample(t, 'rollerGrip', shaft, tread)
      const stiffness = sample(t, 'rollerStiffness', shaft)
      const offset = sample(t, 'railOffset', `${part}:${roller.link}:${roller.inward}`)
      return {
        ...roller,
        at: onRail(roller, robot.rollers, offset),
        radius: roller.radius * radius,
        speed: roller.speed * sample(t, 'rollerRpm', input ? `${part}:${input}` : shaft) * radius,
        // Hold shaft stall torque fixed. The default is 80 N at nominal radius.
        ...(radius !== 1 && !input && { pull: (roller.pull ?? 80) / radius }),
        friction: roller.friction * grip,
        ...(roller.treads && {
          treads: roller.treads.map((w) => ({
            ...w,
            radius: w.radius * radius,
            ...(w.stiffness !== undefined && { stiffness: w.stiffness * stiffness }),
            ...(w.friction !== undefined && { friction: w.friction * grip }),
          })),
        }),
        stiffness: roller.stiffness * stiffness,
      }
    })
    if (changes(t.railOffset, 0)) {
      const axle = (p: LinkCollider) => moveAxle(p, robot.rollers, result.rollers)
      result.colliders = robot.colliders.map(axle)
      if (robot.shell) result.shell = robot.shell.map(axle)
    }
  }
  if (
    mass === robot.mass &&
    drivetrain === robot.drivetrain &&
    result.joints === robot.joints &&
    result.rollers === robot.rollers
  )
    return robot
  const problems = checkRobot(result)
  if (problems.length) throw new RangeError(`Invalid sample for ${part}. ${problems.join(', ')}`)
  return result
}

/** Change the common surface library once. Even an untagged floor has
 * nominal friction and rebound multipliers of one. */
export function varyField<T extends Field>(field: T, settings?: Tolerances): T {
  if (settings === undefined) return field
  const t = readTolerances(settings)
  if (!changes(t.fieldFriction) && !changes(t.fieldRebound)) return field
  const dirt = draw(t.seed, channel('field:friction'))
  const bounce = draw(t.seed, channel('field:rebound'))
  function vary(name: string, material: Material) {
    const friction = material.friction * sample(t, 'fieldFriction', name, dirt)
    const restitution = material.restitution * sample(t, 'fieldRebound', name, bounce)
    if (!Number.isFinite(Math.fround(friction)) || !Number.isFinite(Math.fround(restitution)))
      throw new RangeError(`Invalid surface sample for ${name}`)
    return { ...material, friction, restitution }
  }
  const surfaces = Object.fromEntries(
    Object.entries(field.surfaces ?? {}).map(([name, m]) => [name, vary(`stock:${name}`, m)]),
  )
  const result = { ...field, surfaces }
  if (field.fixtures?.some((f) => f.parts.some((p) => p.surface === undefined))) {
    const names = new Set(field.fixtures.flatMap((f) => f.parts.map((p) => p.surface)))
    let key = 'untagged'
    while (Object.hasOwn(surfaces, key) || names.has(key)) key += '_'
    surfaces[key] = vary('default', { friction: 1, restitution: 1 })
    result.fixtures = field.fixtures.map((f) => ({
      ...f,
      parts: f.parts.map((p) => (p.surface === undefined ? { ...p, surface: key } : p)),
    }))
  }
  return result
}

// Interpolate bounded samples with a cubic whose slope is zero at the
// knots. No Math.random, wall clock, accumulated phase or per-tick jitter.
function smooth(seed: number, lane: number, phase: number) {
  const index = Math.floor(phase)
  const f = phase - index
  const a = draw(seed, lane + index)
  const b = draw(seed, lane + index + 1)
  return 2 * (a + (b - a) * (f * f * (3 - 2 * f))) - 1
}

function drift(
  t: Tolerances | undefined,
  name: 'motorDrift' | 'gripDrift',
  seat: number,
  shaft: number,
  time: number,
) {
  if (t?.[name] === undefined || t[name] === 0) return 1
  const peak = amplitude(name, t[name])
  const seed = unsigned(t.seed, 'tolerances.seed')
  if (!Number.isFinite(time) || time < 0 || time * 5 > Number.MAX_SAFE_INTEGER)
    throw new RangeError('Expected nonnegative simulation seconds')
  const motor = name === 'motorDrift'
  const bus = Math.imul(unsigned(seat, 'seat'), 0x9e3779b9) ^ (motor ? 0x37291d3b : 0x51d7348d)
  const wheel = bus ^ Math.imul(unsigned(shaft, 'shaft') + 1, 0x85ebca6b)
  const common = smooth(seed, bus, time / (motor ? 0.8 : 2))
  const local = smooth(seed, wheel, time / (motor ? 0.2 : 0.5))
  return 1 + peak * (motor ? 0.6 * common + 0.4 * local : 0.3 * common + 0.7 * local)
}

/** Multiply the motor's target tread speed, leaving its current speed alone. */
export function motorFactor(
  settings: Tolerances | undefined,
  seat: number,
  shaft: number,
  time: number,
) {
  return drift(settings, 'motorDrift', seat, shaft, time)
}

/** Multiply the shaft's fresh friction coefficient before solving contact. */
export function gripFactor(
  settings: Tolerances | undefined,
  seat: number,
  shaft: number,
  time: number,
) {
  return drift(settings, 'gripDrift', seat, shaft, time)
}
