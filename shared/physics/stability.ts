// Quasi-static chassis loads. The drive solver still owns actual movement.
import { gravity } from './gravity'
import { drivenJoints, mounted, solveLinks, type RobotSpec, type Vec3 } from '../robot'
import { driveProfile, local, type DriveSpec } from './drive'
import { vectorOf } from './rigid/inputs'
import { clamp } from './rigid/math'

const tolerance = 1e-12 // m
const { abs, hypot } = Math

export type StabilityBody = {
  mass: number
  /** Chassis X forward, Y up from the contact plane, Z right, metres. */
  center: Vec3
  drivetrain?: DriveSpec
  /** About the combined COM, normal to the carpet, kg m². */
  yawInertia?: number
}

export type StabilityMass = {
  link: string
  mass: number
  /** In the named link's frame, metres. */
  at: Vec3
}

export type StabilityModel = {
  /** COM of fixed hardware. Its mass is spec.mass minus moving masses. */
  base: Vec3
  moving?: readonly StabilityMass[]
  /** Pieces, in addition to spec.mass. */
  payloads?: readonly StabilityMass[]
  /** Override for the whole loaded robot at this pose, as in StabilityBody. */
  yawInertia?: number
}

export type StabilityMotion = {
  /** Same rotations as Chassis, radians. Positive pitch raises the nose.
   * Positive roll lowers the right wheels. */
  yaw?: number
  pitch?: number
  roll?: number
  /** Inertial acceleration of the chassis origin in WORLD X/Y/Z, m/s².
   * Exclude gravity. Omit localVelocity if this already includes the turn. */
  acceleration?: Vec3
  /** Optional [forward, right] m/s for adding steady turn acceleration. */
  localVelocity?: readonly [number, number]
  /** Rotation about the contact plane normal, +X toward +Z. rad/s, rad/s². */
  omega?: number
  alpha?: number
  /** Static friction coefficient. Defaults to drive.power.grip, then 1. */
  grip?: number
}

export type StabilityEdge = {
  edge: 'front' | 'rear' | 'left' | 'right'
  margin: number
  /** Restoring moment in N m and extra acceleration toward the opposite
   * edge in m/s² before balance is lost. Both signed. */
  moment: number
  accelerationMargin: number | null
}

function finite(value: number, name: string) {
  if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value)))
    throw new RangeError(`${name} must be finite`)
  return value
}

function positive(value: number, name: string) {
  if (!(Math.fround(finite(value, name)) > 0)) throw new RangeError(`${name} must be positive`)
  return value
}

// For four equally compliant supports the load is affine in contact
// coordinates until one lifts. Balance fixes the constant and both slopes.
// Choose the smallest diagonal correction that leaves every load nonnegative.
function shares(u: number, v: number) {
  const k = clamp(0, abs(u + v) - 1, 1 - abs(u - v))
  return (sx: number, sz: number) => {
    const share = (1 + sx * u + sz * v + sx * sz * k) / 4
    return share < 1e-14 ? 0 : share
  }
}

type Part = Pick<StabilityBody, 'mass' | 'center'>

function evaluate(
  parts: readonly Part[],
  drivetrain: DriveSpec | undefined,
  inertia: number | undefined,
  {
    yaw = 0,
    pitch = 0,
    roll = 0,
    acceleration = [0, 0, 0],
    localVelocity = [0, 0],
    omega = 0,
    alpha = 0,
    grip,
  }: StabilityMotion,
) {
  const { drive } = driveProfile(drivetrain)
  const { wheelbase: a, trackwidth: b, modules } = drive
  const mu = grip ?? drive.power?.grip ?? 1
  if (finite(mu, 'grip') < 0) throw new RangeError('grip must be nonnegative')
  if (localVelocity.length !== 2) throw new RangeError('Expected two localVelocity components')
  const [forward, right] = localVelocity
  for (const [key, value] of Object.entries({ yaw, pitch, roll, omega, alpha, forward, right }))
    finite(value, key)

  // Same YZX order as rigid/mechanism.ts. Work in the support plane, so a
  // stationary robot needs a tangential tire force to hold itself uphill.
  const [ax, ay, az] = vectorOf('acceleration', acceleration)
  const [along, across] = local(ax, az, yaw)
  const [gx, up] = local(along, ay + gravity, pitch)
  const [gy, gz] = local(up, across, roll)
  const x0 = gx - omega * right,
    z0 = gz + omega * forward
  let mass = 0,
    mx = 0,
    my = 0,
    mz = 0
  let fx = 0,
    fz = 0,
    momentX = 0,
    momentZ = 0
  for (const {
    mass: m,
    center: [x, h, z],
  } of parts) {
    mass += m
    mx += m * x
    my += m * h
    mz += m * z
    // A turning robot accelerates each elevated mass at its own radius.
    const tx = m * (x0 - omega * omega * x - alpha * z)
    const tz = m * (z0 - omega * omega * z + alpha * x)
    fx += tx
    fz += tz
    momentX += x * m * gy - h * tx
    momentZ += z * m * gy - h * tz
  }
  const center: Vec3 = [mx / mass, my / mass, mz / mass]
  if (center[1] < 0) throw new RangeError('Combined COM is below the contact plane')
  // Estimate the fixed chassis as a uniform rectangle and attachments as
  // point masses. A measured whole-robot value replaces the estimate.
  const yawInertia =
    inertia === undefined
      ? parts.reduce(
          (sum, { mass, center: [x, , z] }) =>
            sum + mass * ((x - center[0]) ** 2 + (z - center[2]) ** 2),
          (parts[0].mass * (a * a + b * b)) / 3,
        )
      : positive(inertia, 'yawInertia')
  const yawMoment = center[0] * fz - center[2] * fx + yawInertia * alpha
  const airborne = gy <= 1e-9
  const normal = airborne ? 0 : mass * gy
  const pressure = airborne ? null : { x: momentX / normal, z: momentZ / normal }
  const edges: StabilityEdge[] = []
  function edge(name: StabilityEdge['edge'], distance: number) {
    const margin = abs(distance) <= tolerance ? 0 : distance
    const moment = margin * normal
    edges.push({
      edge: name,
      margin,
      moment,
      accelerationMargin: center[1] > tolerance ? moment / my : null,
    })
  }
  if (pressure) {
    edge('front', a - pressure.x)
    edge('rear', a + pressure.x)
    edge('left', b + pressure.z)
    edge('right', b - pressure.z)
  }
  const nearest = edges.reduce<StabilityEdge | null>(
    (best, e) => (!best || e.margin < best.margin ? e : best),
    null,
  )

  // Outside the support polygon show the last available contact loads.
  // Keep the demanded pressure and signed margins above, even past the edge.
  const fraction = (value: number, half: number) =>
    half - abs(value) <= tolerance ? Math.sign(value) : value / half
  const u = fraction(pressure?.x ?? 0, a)
  const v = fraction(pressure?.z ?? 0, b)
  const px = u * a,
    pz = v * b
  const share = shares(u, v)
  const contacts = modules.map(([x, z]) => ({
    x,
    z,
    fraction: share(Math.sign(x), Math.sign(z)),
  }))
  // Load-proportional traction plus a couple about the center of pressure.
  // This minimizes sum |F_i|²/N_i subject to net force and yaw moment.
  const couple = yawMoment - (px * fz - pz * fx)
  // Sum weighted offsets instead of subtracting nearly equal coordinates.
  // The difference matters when almost all the weight is on one corner.
  const levers = contacts.map(({ x, z, fraction }) => ({
    x,
    z,
    load: normal * fraction,
    dx: contacts.reduce((s, w) => s + (x - w.x) * w.fraction, 0),
    dz: contacts.reduce((s, w) => s + (z - w.z) * w.fraction, 0),
  }))
  const polar = levers.reduce((sum, w) => sum + w.load * (w.dx ** 2 + w.dz ** 2), 0)
  const twist = polar ? couple / polar : 0
  const yawResidual = polar ? 0 : couple
  const wheels = levers.map(({ x, z, load, dx, dz }) => {
    const tx = load ? load * (fx / normal - twist * dz) : 0
    const tz = load ? load * (fz / normal + twist * dx) : 0
    const frictionLimit = mu * load
    return {
      x,
      z,
      normal: load,
      unloaded: load === 0,
      fx: tx,
      fz: tz,
      frictionLimit,
      frictionMargin: frictionLimit - hypot(tx, tz),
    }
  })
  const frictionLimit = mu * normal
  const frictionMargin = frictionLimit - hypot(fx, fz)
  const requiredGrip =
    airborne || abs(yawResidual) > 1e-9
      ? null
      : Math.max(...wheels.map((w) => (w.normal > 0 ? hypot(w.fx, w.fz) / w.normal : 0)))
  const slipping = !airborne && (requiredGrip === null || requiredGrip > mu + 1e-10)
  const tipping = !!nearest && nearest.margin <= 0
  return {
    mass,
    center,
    yawInertia,
    normal,
    pressure,
    fx,
    fz,
    yawMoment,
    yawResidual,
    grip: mu,
    requiredGrip,
    frictionLimit,
    frictionMargin,
    wheels,
    edges,
    margin: nearest?.margin ?? null,
    edge: nearest?.edge ?? null,
    tipping,
    airborne,
    slipping,
    feasible: !(tipping || airborne || slipping),
  }
}

export type StabilityReport = ReturnType<typeof evaluate>

/** Single measured COM, e.g. from corner scales or CAD. */
export function stability(body: StabilityBody, motion: StabilityMotion = {}): StabilityReport {
  const mass = positive(body.mass, 'mass')
  const center = vectorOf('center', body.center)
  return evaluate([{ mass, center }], body.drivetrain, body.yawInertia, motion)
}

/** Snapshot of a validated design. Driven values in joint order, or a named
 * pose. Link coordinates are resolved by the same solver used for CAD. */
export function robotStability(
  spec: RobotSpec,
  pose: string | readonly number[],
  model: StabilityModel,
  motion: StabilityMotion = {},
): StabilityReport {
  if (typeof pose === 'string' && !Object.hasOwn(spec.poses, pose))
    throw new RangeError(`${spec.id} has no pose ${pose}`)
  const q = typeof pose === 'string' ? spec.poses[pose] : pose
  const joints = drivenJoints(spec)
  if (q.length !== joints.length) throw new RangeError(`Expected ${joints.length} joint values`)
  joints.forEach(({ id, min, max }, i) => {
    const value = finite(q[i], id)
    if (value < min - 1e-6 || value > max + 1e-6) throw new RangeError(`${id} outside its travel`)
  })
  const links = solveLinks(spec, q)
  function part({ link, at, mass }: StabilityMass, payload: boolean): Part {
    if (!links.has(link)) throw new RangeError(`Unknown mass link ${link}`)
    const offset = vectorOf(`${link}.at`, at)
    const center = mounted(links, { link, at: offset }).position.toArray()
    // Joint load models can explicitly designate a massless follower.
    if (mass !== 0 || payload) positive(mass, `${link}.mass`)
    return { mass, center }
  }
  const moving = (model.moving ?? []).map((p) => part(p, false))
  const base = {
    mass: positive(spec.mass - moving.reduce((sum, p) => sum + p.mass, 0), 'Remaining base mass'),
    center: vectorOf('base', model.base),
  }
  const payloads = (model.payloads ?? []).map((p) => part(p, true))
  return evaluate([base, ...moving, ...payloads], spec.drivetrain, model.yawInertia, motion)
}
