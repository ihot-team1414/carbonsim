// Inverse dynamics for prescribed RobotSpec motion. This never drives the
// mechanism or clips its trace to the available motor torque.
import { driveProfile } from '../physics/drive'
import {
  defaultBattery,
  powertrain,
  type Battery,
  type MotorLoad,
  type SwerveDemand,
  type Transmission,
} from '../physics/powertrain'
import {
  add,
  conjugate,
  cross,
  dot,
  length,
  multiply,
  normalize,
  rotate,
  type Pose,
} from '../physics/rigid/math'
import { gravity, mechanismOf, type RigidRobot } from '../physics/rigid/world'
import type { Quat, RobotSpec, Vec3 } from './index'

/** kg and link-local centre of mass in m. Optional principal moments at
 *  that centre in kg m² and orientation of the principal axes in the link. */
export type LinkMass = {
  link: string
  mass: number
  at: Vec3
  inertia?: Vec3
  rotation?: Quat
}

export type JointDrive = Transmission & {
  /** Required for a slide. Effective drum or sprocket radius, m. */
  drumRadius?: number
  /** Cable travel per unit of driven joint travel. Defaults to 1. */
  reeving?: number
}

export type JointLoadModel = {
  /** Include every moving link, including followers. Use mass 0 explicitly
   *  for a massless frame. Each kg here is already in RobotSpec.mass. */
  moving: readonly LinkMass[]
  /** Extra bodies rigidly carried throughout the interval. */
  payloads?: readonly LinkMass[]
  /** Keyed by independent joint ID. Unspecified drives remain unassessed. */
  drives?: Readonly<Record<string, JointDrive>>
  /** Local assist = preload + stiffness * (rest - q) in N or N·m. */
  springs?: Readonly<Record<string, { stiffness: number; rest: number; preload?: number }>>
  battery?: Battery
  /** Gravity in m/s². World axes for recorded link poses, robot axes otherwise. */
  gravity?: Vec3
}

/** The part of a Track.robot sample needed for inverse dynamics. Link poses
 * are in world axes, including the base and any local mount deflections. */
export type JointLoadFrame = {
  joints: readonly number[]
  links: Readonly<Record<string, Pose>>
  /** Optional drive substeps ending at this frame. Use [] at a parked start. */
  swerve?: SwerveDemand['steps']
  /** Mean external forces on the links in the tick ending at this frame. */
  contacts?: readonly LinkLoad[]
}

/** Force on a link in N at a point in m, plus an optional free couple
 * in N·m there. All vectors use the same frame as the supplied poses. */
export type LinkLoad = { link: string; at: Vec3; force: Vec3; torque?: Vec3 }

/** Convert a single solver tick into world-space mean loads. Contact
 * patches have distinct moment arms even when they share the same link.
 * Gripped rigid pieces already contribute their weight through the grip. */
export function contactLoads(robot: RigidRobot, dt: number): LinkLoad[] {
  if (!Number.isFinite(dt) || dt <= 0) throw new RangeError('dt must be positive seconds')
  const loads: LinkLoad[] = []
  const mean = (v: Vec3): Vec3 => [v[0] / dt, v[1] / dt, v[2] / dt]
  for (const { link, loads: points } of robot.clashes) {
    for (const { at, impulse } of points ?? []) loads.push({ link, at, force: mean(impulse) })
  }
  for (const { link, at, impulse } of robot.pieceLoads)
    loads.push({ link, at, force: mean(impulse) })
  for (const { link, at, impulse, angularImpulse } of robot.gripLoads)
    loads.push({ link, at, force: mean(impulse), torque: mean(angularImpulse) })
  return loads
}

export type JointMotion = {
  /** Independent joints in pose order. Metres, radians and seconds. */
  q: readonly number[]
  speed?: readonly number[]
  acceleration?: readonly number[]
  /** Optional inertial kinematics of the chassis origin, expressed in the
   *  robot frame. Right-hand angular vectors (positive sim yaw is -Y). */
  baseAcceleration?: Vec3
  baseOmega?: Vec3
  baseAlpha?: Vec3
  /** Contacts in the robot frame, or world frame for a recorded trace. */
  contacts?: readonly LinkLoad[]
}

export type JointLoad = {
  id: string
  unit: 'N' | 'N·m'
  q: number
  speed: number
  acceleration: number
  gravity: number
  inertia: number
  spring: number
  /** Signed effort required to oppose the external loads. */
  contact: number
  /** Signed drive effort = gravity + inertia + contact - spring. */
  effort: number
  watts: number
  /** Gearbox output and per-motor electrical demand at this instant. */
  motor?: ReturnType<typeof powertrain>['loads'][number]
}

const zero: Vec3 = [0, 0, 0]
const base = { x: 0, z: 0, yaw: 0 }

function fields(value: unknown, path: string, keys?: string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  )
    throw new RangeError(`${path} must be an object`)
  if (keys)
    for (const key of Object.keys(value))
      if (!keys.includes(key)) throw new RangeError(`Unknown setting ${path}.${key}`)
}

function tuple(v: readonly number[], size: number, name: string) {
  if (!Array.isArray(v) || v.length !== size) throw new RangeError(`${name} needs ${size} numbers`)
  for (let i = 0; i < size; i++)
    if (!Number.isFinite(v[i])) throw new RangeError(`${name}[${i}] must be finite`)
}

function quaternion(q: Quat, path: string) {
  tuple(q, 4, path)
  if (Math.abs(Math.hypot(...q) - 1) > 1e-6)
    throw new RangeError(`${path} must be a unit quaternion`)
}

function masses(spec: RobotSpec, model: JointLoadModel) {
  const byLink = new Map(spec.joints.map((j) => [j.id, [] as LinkMass[]]))
  let moving = 0
  for (const key of ['moving', 'payloads'] as const) {
    const entries = model[key]
    if (entries === undefined && key === 'payloads') continue
    if (!Array.isArray(entries)) throw new RangeError(`${key} must be a list`)
    for (const [i, body] of entries.entries()) {
      const path = `${key}[${i}]`
      fields(body, path, ['link', 'at', 'mass', 'inertia', 'rotation'])
      const group = byLink.get(body.link)
      if (!group) throw new RangeError(`Unknown moving link ${body.link} in ${path}`)
      if (!Number.isFinite(body.mass) || body.mass < 0 || (!body.mass && key === 'payloads'))
        throw new RangeError(`Invalid mass in ${path}`)
      if (key === 'moving') moving += body.mass
      tuple(body.at, 3, `${path}.at`)
      if (body.inertia !== undefined) {
        tuple(body.inertia, 3, `${path}.inertia`)
        const [a, b, c] = [...body.inertia].sort((x, y) => x - y)
        if (a < 0 || c > (a + b) * (1 + 1e-12) || (!body.mass && c > 0))
          throw new RangeError(`Impossible principal inertia in ${path}`)
      }
      if (body.rotation !== undefined) quaternion(body.rotation, `${path}.rotation`)
      group.push(body)
    }
    if (key === 'moving') {
      if (moving > spec.mass + 1e-9) throw new RangeError('Moving mass exceeds RobotSpec.mass')
      for (const [id, bodies] of byLink)
        if (!bodies.length) throw new RangeError(`Missing moving mass for ${id}`)
    }
  }
  return byLink
}

type Angular = { omega: Vec3; alpha: Vec3 }
type Motion = Angular & { a: Vec3 }
type Wrench = { force: Vec3; torque: Vec3 }
const unloaded = (): Wrench => ({ force: zero, torque: zero })

// In one common frame, shift the moment to the receiving origin.
function carry(to: Wrench, r: Vec3, { force, torque }: Wrench) {
  to.force = add(to.force, force)
  to.torque = add(add(to.torque, torque), cross(r, force))
}

function accelerationAt({ a, omega, alpha }: Motion, r: Vec3) {
  return add(add(a, cross(alpha, r)), cross(omega, cross(omega, r)))
}

function spin(body: LinkMass, rotation: Quat, { alpha, omega }: Angular) {
  const moments = body.inertia
  if (!moments) return zero
  const axes = body.rotation ? multiply(rotation, body.rotation) : rotation
  // I v = R diag(I) R^T v. The lever arm to the COM is handled by carry.
  const timesInertia = (v: Vec3): Vec3 => {
    const [x, y, z] = rotate(conjugate(axes), v)
    return rotate(axes, [x * moments[0], y * moments[1], z * moments[2]])
  }
  return add(timesInertia(alpha), cross(omega, timesInertia(omega)))
}

type Recording = { poses: Pose[][]; index: number; mid: number; dt: number; swerve?: SwerveDemand }

// Quaternion logarithm in world axes. Take the short arc even when the
// recorder switches signs. Each link must turn less than π per sample.
function angularStep(from: Quat, to: Quat): Vec3 {
  const [x, y, z, w] = multiply(to, conjugate(from))
  const n = length(x, y, z)
  if (!n) return zero
  const k = ((w < 0 ? -2 : 2) * Math.atan2(n, Math.abs(w))) / n
  return [x * k, y * k, z * k]
}

function measuredMotion({ poses, index, mid, dt }: Recording, link: number) {
  const center = poses[mid][link]
  if (poses.length === 1) return { omega: zero, alpha: zero, acceleration: () => zero }
  const before = poses[mid - 1][link]
  const after = poses[mid + 1][link]
  const secondDifference = (left: Vec3, right: Vec3) =>
    add(zero, add(right, left, -1), 1 / (dt * dt))
  const left = angularStep(before.rotation, center.rotation)
  const right = angularStep(center.rotation, after.rotation)
  const alpha = secondDifference(left, right)
  const omega = add(add(zero, add(left, right), 0.5 / dt), alpha, (index - mid) * dt)
  // Differentiate the point itself. This includes the moving chassis,
  // elastic motion of all ancestors and the link's own translation and turn.
  function acceleration(local: Vec3) {
    const point = (p: Pose) => add(p.position, rotate(p.rotation, local))
    const here = point(center)
    return secondDifference(add(here, point(before), -1), add(point(after), here, -1))
  }
  return { omega, alpha, acceleration }
}

function prepare(spec: RobotSpec, model: JointLoadModel) {
  const mechanism = mechanismOf(spec)
  const { driven } = mechanism
  if (!driven.length) throw new RangeError('Expected a robot with moving joints')
  fields(model, 'model', ['moving', 'payloads', 'drives', 'springs', 'gravity', 'battery'])
  const { drives = {}, springs = {}, gravity: g = [0, -gravity, 0] } = model
  tuple(g, 3, 'gravity')
  const bodies = masses(spec, model)
  fields(
    drives,
    'drives',
    driven.map((j) => j.id),
  )
  fields(
    springs,
    'springs',
    spec.joints.map((j) => j.id),
  )
  for (const [id, s] of Object.entries(springs)) {
    fields(s, `springs.${id}`, ['stiffness', 'rest', 'preload'])
    if (
      !Number.isFinite(s.rest) ||
      !Number.isFinite(s.stiffness) ||
      s.stiffness < 0 ||
      (s.preload !== undefined && !Number.isFinite(s.preload))
    )
      throw new RangeError(`Invalid spring on ${id}`)
  }
  const transmissions = driven.map(({ id, type }) => {
    if (!Object.hasOwn(drives, id)) return
    const drive = drives[id]
    fields(drive, `drives.${id}`)
    if ('speed' in drive || 'torque' in drive)
      throw new RangeError(`Speed and torque for ${id} come from the motion`)
    const { drumRadius, reeving, ...gearbox } = drive
    if (type === 'revolute') {
      if (drumRadius !== undefined || reeving !== undefined)
        throw new RangeError(`${id} is revolute and cannot have a drum or reeving`)
      return { gearbox, travel: 1 }
    }
    if (drumRadius === undefined || !Number.isFinite(drumRadius) || drumRadius <= 0)
      throw new RangeError(`${id} needs a positive drumRadius`)
    if (reeving !== undefined && (!Number.isFinite(reeving) || reeving <= 0))
      throw new RangeError(`${id} needs positive reeving`)
    return { gearbox, travel: drumRadius / (reeving ?? 1) }
  })

  // A link's physical parent and the source of its motion need not coincide.
  // Collapse chained followers to q_link = ratio * q_driver + offset.
  const sources = new Map<string, { driver: number; ratio: number; offset: number }>()
  const links = spec.joints.map((joint) => {
    const coordinate = { driver: driven.indexOf(joint), ratio: 1, offset: 0 }
    if (joint.follows) {
      const { joint: id, ratio, offset = 0 } = joint.follows
      const source = sources.get(id)!
      coordinate.driver = source.driver
      coordinate.ratio = source.ratio * ratio
      coordinate.offset = source.offset * ratio + offset
    }
    sources.set(joint.id, coordinate)
    return {
      joint,
      ...coordinate,
      parent: mechanism.indexOf(joint.parent ?? 'base'),
      bodies: bodies.get(joint.id)!,
    }
  })

  return (state: JointMotion, recording?: Recording) => {
    fields(state, 'state', [
      'q',
      'speed',
      'acceleration',
      'baseAcceleration',
      'baseOmega',
      'baseAlpha',
      'contacts',
    ])
    const {
      q,
      speed,
      acceleration,
      baseAcceleration: a = zero,
      baseOmega: omega = zero,
      baseAlpha: alpha = zero,
    } = state
    tuple(q, driven.length, 'q')
    if (speed !== undefined) tuple(speed, driven.length, 'speed')
    if (acceleration !== undefined) tuple(acceleration, driven.length, 'acceleration')
    tuple(a, 3, 'baseAcceleration')
    tuple(omega, 3, 'baseOmega')
    tuple(alpha, 3, 'baseAlpha')
    const joints: JointLoad[] = driven.map((j, i) => {
      // A real joint sinks a little into the bumper at either end.
      const give = j.type === 'prismatic' ? 0.01 : 0.06
      if (q[i] < j.min - give || q[i] > j.max + give)
        throw new RangeError(`${j.id} outside its travel`)
      return {
        id: j.id,
        unit: j.type === 'prismatic' ? 'N' : 'N·m',
        q: q[i],
        speed: speed?.[i] ?? 0,
        acceleration: acceleration?.[i] ?? 0,
        gravity: 0,
        inertia: 0,
        spring: 0,
        contact: 0,
        effort: 0,
        watts: 0,
      }
    })
    const poses = recording ? recording.poses[recording.index] : mechanism.solve(base, q)
    const motion: Motion[] = [{ a, omega, alpha }]
    // Forward Newton–Euler pass. Recorded poses are already in world axes.
    const frames = links.map(({ joint, driver, ratio, parent, bodies }, k) => {
      const pose = poses[k + 1]
      const r = add(pose.position, poses[parent].position, -1)
      const axis = rotate(poses[parent].rotation, joint.axis)
      const slides = joint.type === 'prismatic'
      const measured = recording && measuredMotion(recording, k + 1)
      if (!measured) {
        const p = motion[parent]
        const v = ratio * joints[driver].speed
        const dv = ratio * joints[driver].acceleration
        const m: Motion = { a: accelerationAt(p, r), omega: p.omega, alpha: p.alpha }
        if (slides) {
          m.a = add(add(m.a, axis, dv), cross(p.omega, axis), 2 * v)
        } else {
          m.omega = add(p.omega, axis, v)
          m.alpha = add(add(p.alpha, axis, dv), cross(p.omega, axis), v)
        }
        motion.push(m)
      }
      const weight = unloaded(),
        dynamic = unloaded()
      for (const body of bodies) {
        const at = rotate(pose.rotation, body.at)
        const acceleration = measured
          ? measured.acceleration(body.at)
          : accelerationAt(motion[k + 1], at)
        carry(weight, at, { force: add(zero, g, -body.mass), torque: zero })
        carry(dynamic, at, {
          force: add(zero, acceleration, body.mass),
          torque: spin(body, pose.rotation, measured ?? motion[k + 1]),
        })
      }
      // A mount translates *after* the joint. Project at the driven pivot in
      // its actual parent, but keep carrying wrenches between link origins.
      const offset =
        recording && !slides ? add(r, rotate(poses[parent].rotation, joint.origin), -1) : undefined
      const project = ({ force, torque }: Wrench) => {
        if (slides) return dot(axis, force)
        return dot(axis, offset ? add(torque, cross(offset, force)) : torque)
      }
      return { r, project, weight, dynamic, applied: unloaded() }
    })

    if (state.contacts !== undefined) {
      if (!Array.isArray(state.contacts)) throw new RangeError('contacts must be a list')
      for (const [i, contact] of state.contacts.entries()) {
        const path = 'contacts[' + i + ']'
        fields(contact, path, ['link', 'at', 'force', 'torque'])
        const index = mechanism.indexOf(contact.link)
        if (index < 0) throw new RangeError('Unknown contact link at ' + path)
        tuple(contact.at, 3, path + '.at')
        tuple(contact.force, 3, path + '.force')
        if (contact.torque !== undefined) tuple(contact.torque, 3, path + '.torque')
        // The base has no joint upstream. Its acceleration is already in the motion.
        if (index === 0) continue
        carry(frames[index - 1].applied, add(contact.at, poses[index].position, -1), {
          force: contact.force,
          torque: contact.torque ?? zero,
        })
      }
    }

    // Return forces and moments through physical parents. Project each local
    // effort once onto its independent coordinate by virtual work.
    for (let k = links.length - 1; k >= 0; k--) {
      const { joint, driver, ratio, offset, parent } = links[k]
      const { project, r, weight, dynamic, applied } = frames[k]
      const load = joints[driver]
      load.gravity += ratio * project(weight)
      load.inertia += ratio * project(dynamic)
      load.contact -= ratio * project(applied)
      const spring = springs[joint.id]
      if (spring) {
        const value = ratio * load.q + offset
        load.spring += ratio * ((spring.preload ?? 0) + spring.stiffness * (spring.rest - value))
      }
      if (parent) {
        carry(frames[parent - 1].weight, r, weight)
        carry(frames[parent - 1].dynamic, r, dynamic)
        if (state.contacts?.length) carry(frames[parent - 1].applied, r, applied)
      }
    }

    const requests: MotorLoad[] = []
    for (const [i, load] of joints.entries()) {
      load.effort = load.gravity + load.inertia + load.contact - load.spring
      load.watts = load.effort * load.speed
      if (!Number.isFinite(load.watts)) throw new RangeError(`Nonfinite load on ${load.id}`)
      const t = transmissions[i]
      if (t)
        requests.push({
          ...t.gearbox,
          torque: load.effort * t.travel,
          speed: load.speed / t.travel,
        })
    }
    const { loads, ...power } = powertrain(requests, model.battery, recording?.swerve)
    let next = 0
    joints.forEach((joint, i) => {
      if (transmissions[i]) joint.motor = loads[next++]
    })
    // A failed drive is conclusive. A partial set of passing drives isn't.
    const complete = loads.length === joints.length
    const feasible = complete || !power.feasible ? power.feasible : null
    return { joints, power: loads.length || model.battery ? power : undefined, feasible }
  }
}

/** One operating point. Omit speed and acceleration for a static hold. */
export function jointLoads(spec: RobotSpec, model: JointLoadModel, state: JointMotion) {
  return prepare(spec, model)(state)
}

/** Fixed-step commanded or recorded independent joint positions on a fixed
 *  chassis. A single row is a static hold. Otherwise fit a quadratic through
 *  the nearest three rows, including one-sided estimates at both ends. */
export function jointLoadTrace(
  spec: RobotSpec,
  model: JointLoadModel,
  positions: readonly (readonly number[])[],
  dt: number,
) {
  return trace(spec, model, positions, dt)
}

/** Uniformly sampled actual motion, including the chassis and flexible mounts.
 * Encoders still set the drive speeds, limits and spring extensions. Gravity
 * is world-relative. Pass contacts explicitly, for example with contactLoads. */
export function recordedJointLoadTrace(
  spec: RobotSpec,
  model: JointLoadModel,
  frames: readonly JointLoadFrame[],
  dt: number,
) {
  if (!Array.isArray(frames)) throw new RangeError('Expected an array of recorded frames')
  const { links } = mechanismOf(spec)
  const poses = frames.map((frame: JointLoadFrame, i) => {
    fields(frame, `frames[${i}]`)
    fields(frame.links, `frames[${i}].links`)
    return links.map((link) => {
      const path = `frames[${i}].links.${link}`
      const pose = frame.links[link]
      fields(pose, path)
      tuple(pose.position, 3, `${path}.position`)
      quaternion(pose.rotation, `${path}.rotation`)
      return { position: pose.position, rotation: normalize(pose.rotation) }
    })
  })
  const positions = frames.map((frame) => frame.joints)
  const contacts = frames.some((f) => f.contacts !== undefined)
    ? frames.map((f) => f.contacts)
    : undefined
  if (!frames.some((frame) => frame.swerve !== undefined))
    return trace(spec, model, positions, dt, poses, undefined, contacts)
  const { drive } = driveProfile(spec.drivetrain)
  const swerve = frames.map((frame, i) => {
    const steps = frame.swerve
    if (!Array.isArray(steps) || (i > 0 && !steps.length))
      throw new RangeError(`Missing swerve readings at frames[${i}]`)
    return { drive, steps }
  })
  // Use the same sampled hardware as the replay. Fixed-bus recordings lack
  // a battery model, so use the usual sizing default unless overridden.
  fields(model, 'model')
  const { openVolts, resistance } = drive.power ?? defaultBattery
  const { battery = { openVolts, resistance } } = model
  return trace(spec, { ...model, battery }, positions, dt, poses, swerve, contacts)
}

function trace(
  spec: RobotSpec,
  model: JointLoadModel,
  positions: readonly (readonly number[])[],
  dt: number,
  poses?: Pose[][],
  swerve?: SwerveDemand[],
  contacts?: (readonly LinkLoad[] | undefined)[],
) {
  if (!Number.isFinite(dt) || dt <= 0) throw new RangeError('dt must be positive seconds')
  if (!Array.isArray(positions) || !positions.length || positions.length === 2)
    throw new RangeError('Provide one static position or at least three motion samples')
  const duration = (positions.length - 1) * dt
  if (!Number.isFinite(duration)) throw new RangeError('Nonfinite trace duration')
  const evaluate = prepare(spec, model)
  const { driven } = mechanismOf(spec)
  for (const [i, q] of positions.entries()) tuple(q, driven.length, `positions[${i}]`)
  const samples = positions.map((q: readonly number[], i) => {
    const mid = positions.length === 1 ? 0 : Math.max(1, Math.min(i, positions.length - 2))
    const recording = poses && { poses, index: i, mid, dt, swerve: swerve?.[i] }
    const state = { q, contacts: contacts?.[i] }
    if (positions.length === 1) return { time: 0, ...evaluate(state, recording) }
    const before = positions[mid - 1],
      center: readonly number[] = positions[mid],
      after = positions[mid + 1]
    const acceleration = center.map((x, k) => (after[k] - x - (x - before[k])) / dt / dt)
    const speed = acceleration.map(
      (dv, k) => (after[k] - before[k]) / (2 * dt) + (i - mid) * dv * dt,
    )
    return { time: i * dt, ...evaluate({ ...state, speed, acceleration }, recording) }
  })
  const failure = samples.find((s) => s.feasible === false)
  const first = samples[0]
  const joints = first.joints.map((joint, k) => {
    let effortPeak = first,
      contactPeak = first,
      speedPeak = first,
      accelerationPeak = first,
      usagePeak = first
    let peakMotorAmps = 0
    const exceeded = new Set<string>()
    for (const sample of samples) {
      const load = sample.joints[k]
      if (Math.abs(load.effort) > Math.abs(effortPeak.joints[k].effort)) effortPeak = sample
      if (Math.abs(load.contact) > Math.abs(contactPeak.joints[k].contact)) contactPeak = sample
      if (Math.abs(load.speed) > Math.abs(speedPeak.joints[k].speed)) speedPeak = sample
      if (Math.abs(load.acceleration) > Math.abs(accelerationPeak.joints[k].acceleration))
        accelerationPeak = sample
      if (load.motor) {
        for (const limit of load.motor.exceeded) exceeded.add(limit)
        peakMotorAmps = Math.max(peakMotorAmps, Math.abs(load.motor.current))
        if (load.motor.usage > usagePeak.joints[k].motor!.usage) usagePeak = sample
      }
    }
    const peakSpeed = Math.abs(speedPeak.joints[k].speed)
    const peakAcceleration = Math.abs(accelerationPeak.joints[k].acceleration)
    const { rate, acceleration } = driven[k]
    return {
      id: joint.id,
      unit: joint.unit,
      peakEffort: Math.abs(effortPeak.joints[k].effort),
      peakTime: effortPeak.time,
      ...(contacts && {
        peakContact: Math.abs(contactPeak.joints[k].contact),
        contactTime: contactPeak.time,
      }),
      peakSpeed,
      speedTime: speedPeak.time,
      peakAcceleration,
      accelerationTime: accelerationPeak.time,
      speedLimit: rate,
      accelerationLimit: acceleration,
      speedExceeded: peakSpeed > rate * (1 + 1e-6),
      accelerationExceeded: peakAcceleration > acceleration * (1 + 1e-6),
      ...(joint.motor && {
        peakMotorAmps,
        peakUsage: usagePeak.joints[k].motor!.usage,
        worstTime: usagePeak.time,
        exceeded: [...exceeded],
      }),
    }
  })
  const peakDraw = samples.reduce((peak, s) =>
    s.power && s.power.watts > peak.power!.watts ? s : peak,
  )
  const peakDrive =
    swerve &&
    samples.reduce((peak, s) => (s.power!.swerve!.watts > peak.power!.swerve!.watts ? s : peak))
  const summary = {
    duration,
    frames: samples.length,
    feasible: failure ? false : first.feasible,
    firstFailure: failure?.time,
    ...(peakDraw.power && {
      minBusVolts: peakDraw.power.busVolts,
      peakSupplyAmps: peakDraw.power.supplyAmps,
      peakSupplyTime: peakDraw.time,
      brownout: samples.some((s) => s.power!.brownout),
      overloaded: samples.some((s) => s.power!.overloaded),
    }),
    ...(peakDrive && {
      swerve: {
        battery: model.battery,
        peakWatts: peakDrive.power!.swerve!.watts,
        peakTime: peakDrive.time,
        exceeded: [...new Set(samples.flatMap((s) => s.power!.swerve!.exceeded))],
      },
    }),
    joints,
  }
  return { samples, summary }
}
