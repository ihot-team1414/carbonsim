// Arms are solid. A link that runs into the field or another robot gives way at
// its own joints if they were moving it, and holds the chassis back if that was.
// Sprung links and both chassis share contact impulses. Rapier and the tread
// solver supply piece reactions separately.
import { materials } from '../../materials'
import type { LinkCollider, RobotSpec } from '../../robot'
import { treadBounds } from '../../robot/treadGeometry'
import { sameParty } from './contacts'
import type { FieldContacts } from '../field'
import { inverseYawInertia, yawRadiusSquared, type PlanarPair } from '../bumpers'
import { brace, type Shove } from '../drive'
import type { Response } from './flex'
import {
  coreRadius,
  driveProjection,
  type Chassis,
  type Mechanism,
  type MechanismState,
} from './mechanism'
import {
  hypot,
  add,
  blend,
  clamp,
  compose,
  cos,
  cross,
  dot,
  identity,
  length,
  mix,
  relative,
  rotate,
  sin,
  turnBetween,
  type Pose,
  type Quat,
  type Vec3,
} from './math'
import { gap, placed, type Placed } from './rapier'
import type { Solid } from './shapes'
import type { Fixture, Party } from './types'

/** Lower and upper corner, two points on a diagonal of an upright box. */
type Bounds = [number, number, number, number, number, number]
export type Part = Placed & {
  link: number
  /** The bounding box is also its exact contact shape. */
  box?: boolean
  /** Local Y is the axle. Half X/Z are the hard core radius. */
  cylinder?: boolean
  /** Inner stop of a compliant roller. */
  roller?: boolean
  /** A single solid covering the whole bumper footprint. */
  bumper?: boolean
  /** Sliding friction of its material on carpet. */
  grip?: number
  /** Name of the field surface it is made of. */
  surface?: string
  wheel?: LinkCollider['wheel']
  /** Middle and half size of a box around it, in its own frame. */
  middle: Vec3
  half: Vec3
}
/** A transient contact constraint for this step only. The robot and field
 * share one impulse. A patch moves the fixture along its actual joint.
 * A later patch may unload an earlier one, including at a travel stop. */
export type JointSurface = {
  pose: (fraction: number) => Pose
  response: (at: Vec3, normal: Vec3) => Response
  changed: () => boolean
  /** Mass-weighted Jacobian for splitting isolated piece impacts.
   * Omit for controllers that integrate their own piece reactions. */
  leverage?: (at: Vec3, normal: Vec3) => number
}

export type Wall = Part & {
  party: Party
  now: Pose
  stance: Stance
  bounds: Bounds
  /** The starting pose when sweeping a moving fixture. */
  from?: Pose
  travel?: number
  joint?: JointSurface
}
/** Where a link has just run into something. */
export type Clash = {
  link: string
  other: Party
  at: Vec3
  /** Out of the other surface, toward the link. */
  normal: Vec3
  /** Closing speed, m/s. Near zero while it only leans there. */
  speed: number
  /** Normal impulse summed over a coupled or sprung contact, N s. */
  impulse?: number
  /** Individual world-space impulses on this link, at their actual points. */
  loads?: { at: Vec3; impulse: Vec3 }[]
}
type Meeting = {
  a: number
  part: Part
  b?: number
  other: Part
  at: Vec3
  normal: Vec3
  depth: number
  impulse?: number
  /** Size of the normal correction on this pass, m. */
  correction?: number
  /** A moving fixture or an actuated joint is imposing motion at a field contact. */
  driven: boolean
  /** These free chassis can exchange momentum only through the shared impulse. */
  coupled?: boolean
  /** A chassis contact that the planar drive left to the solid sweep. */
  chassisPair?: boolean
  /** This loaded face needs a positional stop on the remaining stroke. */
  stalled?: boolean
  /** A hard stop here can change the stroke of a supported grip. */
  grip?: boolean
}
type LoadedContact = {
  /** On the first row in each full group. A field response or repeated
   * body keeps that group on the individual contact path. */
  bounds?: JacobianBounds | false
  sample: number
  hit: Meeting
  speed: number
  responses: Response[]
  inverseMass: number
  limit: number
}
/** Two robots, or two explicitly selected links of the same robot. */
type Pair = [
  a: number,
  b: number,
  self?: { left: number; right: number; way: number },
  bases?: boolean,
]
type Sweep = { robots: readonly { whole: Bounds }[]; moving: readonly Wall[] }
/** One robot while its step is being worked out. */
type Mover = ClashRobot & {
  gripChanged?: boolean
  /** A field or robot contact could also have changed the chassis pose. */
  external?: boolean
  /** Face that slid this base out of overlap in the current substep. */
  separating?: { x: number; z: number; at: Vec3; stop?: Meeting }
  projection?: ReturnType<typeof driveProjection>
  prescribed?: boolean
  parts: readonly Part[]
  chassis: Chassis
  q: number[]
  links: Pose[]
  stances: Stance[]
  bounds: Bounds[]
  /** What this step, or this part of it, asks for. */
  dx: number
  dz: number
  dyaw: number
  dq: number[]
  /** Start of this substep. The solver can only undo the motion still left. */
  start: { chassis: Chassis; q: readonly number[] }
  /** The furthest any of its parts goes in the step, metres. */
  way: number
  walls: readonly Wall[]
  swept?: readonly Wall[]
}

const slop = 0.0005 // m that surfaces may overlap at rest, so contact is steady
const settled = 0.05 * slop // m. Smaller changes count as convergence.
const stride = 0.02 // m a part may travel before looking again. A post is 42 mm.
// Links can be thinner than field posts and move in opposite directions.
// Bound work for a single command spanning an exceptionally long path.
const selfSteps = (way: number) => Math.min(1024, Math.max(1, Math.ceil(way / 0.005)))
const recover = 0.5 // m/s, at which a robot set down inside something comes out
const spinRadius = 0.135 // m², yaw inertia over mass of a square chassis
const quiet = 1e-9
// Stop a drive when the constrained motion offers less than a tenth of
// the free normal response. Dividing by almost zero would amplify a shove.
const minMobility = 0.1
// The base can only translate on the carpet. A slight tilt under a crossbar
// doesn't give a lift a useful way to separate by sliding the chassis.
const canSlide = ([x, , z]: Vec3) => x * x + z * z > minMobility

function repairBase(m: Mover, x: number, z: number, yaw = 0, track = true) {
  m.chassis.x += x
  m.chassis.z += z
  m.chassis.yaw += yaw
  if (!track) return
  const repair = (m.repair ??= { x: 0, z: 0, yaw: 0 })
  repair.x += x
  repair.z += z
  repair.yaw += yaw
}

function separateBase(m: Mover, x: number, z: number, yaw = 0) {
  repairBase(m, x, z, yaw, false)
  const separation = (m.motion.separation ??= { x: 0, z: 0, yaw: 0 })
  separation.x += x
  separation.z += z
  separation.yaw += yaw
}

// A rigid stop can turn a robot into another contact. As in the drive
// solver, only the part that arrests incoming motion changes velocity.
// Exclude the rest from the next impact and the next acceleration sample.
function repairOnly(m: Mover, dt: number) {
  const {
    repair,
    motion: { velocity },
  } = m
  const separation = m.motion.separation
  if (!repair || !velocity) {
    if (!separation) return repair
    return {
      x: (repair?.x ?? 0) + separation.x,
      z: (repair?.z ?? 0) + separation.z,
      yaw: (repair?.yaw ?? 0) + separation.yaw,
    }
  }
  const body = { x: 0, z: 0, yaw: 0, ...velocity }
  const { support } = m.motion
  brace(
    body,
    repair,
    dt,
    support ? yawRadiusSquared(support) : 1 / inverseYawInertia(m.mechanism.spec, 1),
  )
  return {
    x: repair.x - (body.vx - velocity.vx) * dt + (separation?.x ?? 0),
    z: repair.z - (body.vz - velocity.vz) * dt + (separation?.z ?? 0),
    yaw: repair.yaw - (body.omega - velocity.omega) * dt + (separation?.yaw ?? 0),
  }
}

// A force on another link can consume the travel of a common spring.
// Only count motion through that spring, never the shared chassis.
function opposingMount(left: Response[], right: Response[]) {
  for (const p of right) {
    if (p.free === undefined) continue
    for (const r of left)
      if (r.body === p.body && dot(r.linear, p.linear) + dot(r.angular, p.angular) < 0) return true
  }
  return false
}

// Off-diagonal entry of the contact mobility matrix.
function coupling(left: Response[], right: Response[]) {
  let value = 0
  for (let i = 0; i < left.length; i++) {
    const r = left[i]
    for (let j = 0; j < right.length; j++) {
      const p = right[j]
      if (p.body === r.body) value += dot(r.linear, p.linear) + dot(r.angular, p.angular)
    }
  }
  return value
}

// Each new contact can unload any earlier one in the sweep. Visit the
// responses in their original order without constructing a closure per row.
function position(responses: Response[]) {
  let value = 0
  // A supported chassis usually contributes tilt and drive together.
  // Keep those calls paired without changing the order of the sum.
  let i = 0
  if (responses.length % 2) value += responses[i++].position()
  for (; i < responses.length; i += 2) {
    value += responses[i].position()
    value += responses[i + 1].position()
  }
  return value
}

function release(row: LoadedContact, dt: number, u: number) {
  const { hit, responses, inverseMass, limit } = row
  if (!hit.impulse) return 0
  const excess = position(responses) - limit
  if (excess < quiet) return 0
  const unload = Math.min(hit.impulse, excess / (dt * inverseMass))
  hit.impulse -= unload
  for (const response of responses) response.apply(-unload, u)
  return unload * dt * inverseMass * u
}

// A sweep may collect hundreds of impulses on the same links. Test a
// group of completed rows together before trying to pinch against each.
const groupSize = 32
type JacobianBounds = {
  inverseMass: number
  bodies: Map<object, { row: number; low: number[]; high: number[] }>
}
function jacobianBounds(loaded: LoadedContact[], start: number, end: number) {
  const bodies: JacobianBounds['bodies'] = new Map()
  let inverseMass = Infinity
  for (let k = start; k < end; k++) {
    const { hit, responses, inverseMass: mass } = loaded[k]
    // Only internal responses have fixed Jacobians for the whole sweep.
    if (hit.b === undefined && (hit.other as Wall).joint) return false
    inverseMass = Math.min(inverseMass, mass)
    for (const { body, linear, angular } of responses) {
      const entry = bodies.get(body)
      if (!entry) {
        bodies.set(body, { row: k, low: [...linear, ...angular], high: [...linear, ...angular] })
        continue
      }
      if (entry.row === k) return false // Repeated body. Use the full sum.
      entry.row = k
      for (let j = 0; j < 6; j++) {
        const value = j < 3 ? linear[j] : angular[j - 3]
        entry.low[j] = Math.min(entry.low[j], value)
        entry.high[j] = Math.max(entry.high[j], value)
      }
    }
  }
  return { inverseMass, bodies }
}

// Choose the lower product on each axis in the same order as dot().
function lowerDot(v: Vec3, low: number[], high: number[], i: number) {
  const [x, y, z] = v
  return (
    x * (x < 0 ? high : low)[i] + y * (y < 0 ? high : low)[i + 1] + z * (z < 0 ? high : low)[i + 2]
  )
}

// A missing body contributes zero. The smallest inverse mass gives
// the least negative threshold, so clearing it clears every row.
function clearOfPinch(left: Response[], inverseMass: number, bounds: JacobianBounds) {
  let lower = 0
  for (const r of left) {
    const entry = bounds.bodies.get(r.body)
    if (!entry) continue
    const { low, high } = entry
    const shift = lowerDot(r.linear, low, high, 0)
    const turn = lowerDot(r.angular, low, high, 3)
    lower += Math.min(0, shift + turn)
  }
  return lower >= -(1 - minMobility) * Math.sqrt(inverseMass * bounds.inverseMass)
}

/** A driven jaw can trap a sprung link against a second surface. Once both
 * have taken their first impact, solving either against the other repeatedly
 * can build an unbounded internal force. The common squeeze mode of the two
 * normalized Jacobians has mobility 1 + their dot product. Opposite forces
 * with different lever arms can still turn the link out of the pinch. */
function pinched(
  hit: Meeting,
  responses: Response[],
  inverseMass: number,
  loaded: LoadedContact[],
) {
  if (
    loaded.length < 2 ||
    !loaded.some(
      ({ hit: h }) =>
        h.impulse &&
        h.a === hit.a &&
        h.b === hit.b &&
        h.part === hit.part &&
        h.other === hit.other &&
        dot(h.normal, hit.normal) > 0,
    )
  )
    return
  for (let i = 0; i < loaded.length; i += groupSize) {
    const end = Math.min(i + groupSize, loaded.length)
    if (end - i === groupSize) {
      const bounds = (loaded[i].bounds ??= jacobianBounds(loaded, i, end))
      if (bounds && clearOfPinch(responses, inverseMass, bounds)) continue
    }
    for (let k = i; k < end; k++) {
      const prior = loaded[k]
      if (!prior.hit.impulse) continue
      const cross = coupling(responses, prior.responses)
      if (cross < -(1 - minMobility) * Math.sqrt(inverseMass * prior.inverseMass)) return prior.hit
    }
  }
}

function contactArms(m: Mover, link: number, { a, b, other, at, normal }: Meeting) {
  const arms = m.mechanism.leverage(m.links, link, at, normal)
  if (a === b) {
    // Only relative motion can separate two links of the same robot.
    const opposite = m.mechanism.leverage(m.links, other.link, at, normal)
    for (let k = 0; k < arms.length; k++) arms[k] -= opposite[k]
  }
  return arms
}

function motorClosing(movers: readonly Mover[], hit: Meeting) {
  const { a, b, part, other } = hit
  const incoming = (m: Mover, link: number, sign: number) => {
    const arms = contactArms(m, link, hit)
    return arms.reduce((sum, arm, k) => sum + Math.max(0, -sign * arm * m.dq[k]), 0)
  }
  return (
    incoming(movers[a], part.link, 1) +
    (b === undefined || a === b ? 0 : incoming(movers[b], other.link, -1))
  )
}

// Heave, pitch and roll are integrated by the wheel solver. Charge their
// change of velocity here as well, or a falling arm keeps supplying its
// original approach speed even after the first patch has stopped the fall.
function rideResponse(
  m: Mover,
  support: NonNullable<MechanismState['support']>,
  at: Vec3,
  normal: Vec3,
  sign: number,
  dt: number,
  share: number,
  contact?: 'rigid' | 'sprung',
): Response {
  const {
    mass,
    center,
    inertia: [ix, iy, iz],
  } = support
  const base = m.links[0]
  const offset = rotate(base.rotation, center)
  const arm = add(at, base.position, -1)
  // The chassis rotates about yaw, then pitch, then roll. The angular
  // velocities are about yaw-local Z and the final chassis X respectively.
  const { yaw, roll = 0 } = m.chassis
  const pitchAxis: Vec3 = [-sin(yaw), 0, cos(yaw)]
  const rollAxis = rotate(base.rotation, [1, 0, 0])
  const ip = iy * sin(roll) ** 2 + iz * cos(roll) ** 2
  const torque = cross(add(arm, offset, -1), normal)
  const p = dot(torque, pitchAxis)
  const r = dot(torque, rollAxis)
  // The wheel solver advances the actual momentum next tick. An
  // unconstrained pose correction here would also charge the tyres for
  // rotating freely through the whole tick before that impulse arrives.
  const tyres = contact && support.contactInertia
  const pitchPose = tyres ? ip + tyres[0] : ip
  const rollPose = tyres ? ix + tyres[1] : ix
  const dp = p / pitchPose
  const dr = r / rollPose
  // A tilt about the mass centre moves the wheel-plane origin. Only the
  // normal impulse itself changes the drive's horizontal momentum.
  const rotation = add(add([0, 0, 0], pitchAxis, dp), rollAxis, dr)
  let shift = add([0, normal[1] / mass, 0], cross(rotation, offset), -1)
  // A rigid tip has no mount stroke. Preserve its impact mobility and
  // project any remaining separation in the carpet plane without feeding
  // that positional correction back to the drive as an extra impulse.
  if (tyres && contact === 'rigid') {
    const missing = p * (p / ip - dp) + r * (r / ix - dr)
    const horizontal: Vec3 = [normal[0], 0, normal[2]]
    shift = add(shift, horizontal, missing / dot(horizontal, horizontal))
  }
  // A compliant mount shares the correction with the supported chassis.
  const pitchMass = contact === 'sprung' ? pitchPose : ip
  const rollMass = contact === 'sprung' ? rollPose : ix
  const moment = cross(arm, normal)
  const pitchLever = dot(moment, pitchAxis)
  const rollLever = dot(moment, rollAxis)
  return {
    body: m.motion,
    inverseMass: normal[1] ** 2 / mass + p * (p / pitchMass) + r * (r / rollMass),
    linear: [0, (sign * normal[1]) / Math.sqrt(mass), 0],
    angular: [(sign * r) / Math.sqrt(rollMass), 0, (sign * p) / Math.sqrt(pitchMass)],
    position() {
      const ride = m.motion.rideReaction
      if (!ride) return 0
      return (
        sign *
        ((ride.x ?? 0) * normal[0] +
          ride.y * normal[1] +
          (ride.z ?? 0) * normal[2] +
          ride.pitch * pitchLever +
          ride.roll * rollLever)
      )
    },
    apply(j, u) {
      const k = sign * j * dt
      const ride = (m.motion.rideReaction ??= { x: 0, y: 0, z: 0, pitch: 0, roll: 0 })
      ride.x = (ride.x ?? 0) + k * shift[0]
      ride.y += k * shift[1]
      ride.z = (ride.z ?? 0) + k * shift[2]
      ride.pitch += k * dp
      ride.roll += k * dr
      m.chassis.x += k * u * shift[0]
      m.chassis.y = (m.chassis.y ?? 0) + k * u * shift[1]
      m.chassis.z += k * u * shift[2]
      m.chassis.pitch = (m.chassis.pitch ?? 0) + k * u * dp
      m.chassis.roll = (m.chassis.roll ?? 0) + k * u * dr
      m.dx += k * share * shift[0]
      m.dz += k * share * shift[2]
    },
  }
}
// Ordinary near-field search margin, in metres.
const reachLimit = 0.2
const roomFor = (way: number) => slop + Math.min(way, reachLimit)
// A long commanded stroke can pass through a joint and end far beyond
// it. Keep the full sweep even when no other robot needs the extra room.
function nearWall(box: Bounds, w: Wall, way: number) {
  return w.joint && way > reachLimit
    ? distance(box, w.bounds) <= way - reachLimit
    : !apart(box, w.bounds)
}
function wallRoom(w: Wall, way: number) {
  return (w.joint ? way + slop : roomFor(way)) + slop + (w.travel ?? 0)
}
const floor = 0.01 // m. Whatever is no higher than this cannot catch an arm.

const boxOf = (points: readonly Vec3[]): Pick<Part, 'middle' | 'half'> => {
  const low = [0, 1, 2].map((k) => Math.min(...points.map((p) => p[k])))
  const high = [0, 1, 2].map((k) => Math.max(...points.map((p) => p[k])))
  return {
    middle: low.map((v, k) => (v + high[k]) / 2) as unknown as Vec3,
    half: low.map((v, k) => (high[k] - v) / 2) as unknown as Vec3,
  }
}
function boxAround({ shape }: Solid): Pick<Part, 'middle' | 'half'> {
  switch (shape.type) {
    case 'box':
      return { middle: [0, 0, 0], half: shape.half }
    case 'ball':
      return { middle: [0, 0, 0], half: [shape.radius, shape.radius, shape.radius] }
    case 'cylinder':
      return { middle: [0, 0, 0], half: [shape.radius, shape.halfHeight, shape.radius] }
    case 'capsule':
      return {
        middle: [0, 0, 0],
        half: [shape.radius, shape.halfHeight + shape.radius, shape.radius],
      }
    case 'taper': {
      const r = Math.max(shape.bottom, shape.top)
      return { middle: [0, 0, 0], half: [r, shape.halfHeight, r] }
    }
    case 'torus': {
      // It comes back as short capsules, each turned its own way.
      const r = shape.radius + shape.tube
      return { middle: [0, 0, 0], half: [r, r, r] }
    }
    case 'hull':
      return boxOf(shape.points)
  }
}
const known = new WeakMap<Solid, Omit<Part, 'link'>[]>()
function partOf(solid: Solid, link: number): Part[] {
  let found = known.get(solid)
  if (!found) {
    const box = solid.shape.type === 'box' && !solid.shape.round
    const cylinder = solid.shape.type === 'cylinder'
    found = placed(solid).map((p) => ({ ...p, ...boxAround(solid), box, cylinder }))
    known.set(solid, found)
  }
  return found.map((p) => ({ ...p, link }))
}

/** Where a part's own box is: its middle, its three axes and half its size. This
 *  runs for every link of every robot in every step, so it makes no other arrays. */
type Stance = readonly number[]
function stanceOf(
  { middle, half, pose }: Pick<Part, 'middle' | 'half' | 'pose'>,
  { position: [px, py, pz], rotation: [ax, ay, az, aw] }: Pose,
): Stance {
  const [bx, by, bz, bw] = pose.rotation
  // Middle in the part's frame, then in the link's, then in the world.
  const [u, v, t] = middle
  let i = 2 * (by * t - bz * v),
    j = 2 * (bz * u - bx * t),
    k = 2 * (bx * v - by * u)
  const [ox, oy, oz] = pose.position
  const mx = u + bw * i + by * k - bz * j + ox,
    my = v + bw * j + bz * i - bx * k + oy,
    mz = t + bw * k + bx * j - by * i + oz
  i = 2 * (ay * mz - az * my)
  j = 2 * (az * mx - ax * mz)
  k = 2 * (ax * my - ay * mx)
  const x = aw * bx + ax * bw + ay * bz - az * by,
    y = aw * by - ax * bz + ay * bw + az * bx,
    z = aw * bz + ax * by - ay * bx + az * bw,
    w = aw * bw - ax * bx - ay * by - az * bz
  return [
    mx + aw * i + ay * k - az * j + px,
    my + aw * j + az * i - ax * k + py,
    mz + aw * k + ax * j - ay * i + pz,
    1 - 2 * (y * y + z * z),
    2 * (x * y + w * z),
    2 * (x * z - w * y),
    2 * (x * y - w * z),
    1 - 2 * (x * x + z * z),
    2 * (y * z + w * x),
    2 * (x * z + w * y),
    2 * (y * z - w * x),
    1 - 2 * (x * x + y * y),
    half[0],
    half[1],
    half[2],
  ]
}
/** An upright box around that, with some room to spare. */
function boundsOf(s: Stance, room = 0): Bounds {
  const { abs } = Math
  const [x, y, z] = s
  const a = s[12],
    b = s[13],
    c = s[14]
  const u = abs(s[3]) * a + abs(s[6]) * b + abs(s[9]) * c + room,
    v = abs(s[4]) * a + abs(s[7]) * b + abs(s[10]) * c + room,
    w = abs(s[5]) * a + abs(s[8]) * b + abs(s[11]) * c + room
  return [x - u, y - v, z - w, x + u, y + v, z + w]
}
const apart = (a: Bounds, b: Bounds) =>
  a[0] > b[3] || a[3] < b[0] || a[1] > b[4] || a[4] < b[1] || a[2] > b[5] || a[5] < b[2]
/** Whether some direction shows more than `room` between two boxes. The upright box
 *  around a slanted tube is mostly air, and asking Rapier costs far more than this. */
function misses(a: Stance, b: Stance, room: number) {
  const { abs } = Math
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2]
  // The other box in the frame of this one.
  for (let i = 0; i < 3; i++) {
    const n = 3 + 3 * i
    const t = (between[i] = x * a[n] + y * a[n + 1] + z * a[n + 2])
    let reach = a[12 + i] + room
    for (let j = 0; j < 3; j++) {
      const m = 3 + 3 * j
      const c = a[n] * b[m] + a[n + 1] * b[m + 1] + a[n + 2] * b[m + 2]
      cosines[3 * i + j] = c
      reach += b[12 + j] * abs(c)
    }
    if (abs(t) > reach) return true
  }
  const [p, q, r] = between
  for (let j = 0; j < 3; j++) {
    const c = cosines[j],
      d = cosines[3 + j],
      e = cosines[6 + j]
    const reach = b[12 + j] + room + a[12] * abs(c) + a[13] * abs(d) + a[14] * abs(e)
    if (abs(p * c + q * d + r * e) > reach) return true
  }
  // Two edges that pass each other. These directions are no longer than one, so
  // `room` counts for at least enough.
  for (let i = 0; i < 3; i++) {
    const i1 = (i + 1) % 3,
      i2 = (i + 2) % 3
    for (let j = 0; j < 3; j++) {
      const c1 = cosines[3 * i1 + j],
        c2 = cosines[3 * i2 + j]
      const reach =
        a[12 + i1] * abs(c2) +
        a[12 + i2] * abs(c1) +
        b[12 + ((j + 1) % 3)] * abs(cosines[3 * i + ((j + 2) % 3)]) +
        b[12 + ((j + 2) % 3)] * abs(cosines[3 * i + ((j + 1) % 3)])
      if (abs(between[i2] * c1 - between[i1] * c2) > reach + room + 1e-9) return true
    }
  }
  return false
}
const between = [0, 0, 0]
const cosines = [0, 0, 0, 0, 0, 0, 0, 0, 0]

// Two matching rails with nearly parallel faces can give a zero-depth
// convex query well into contact. For elastic box pairs, the 15 axes of
// their exact boxes give a stable depth and lever arm as the faces tilt.
function boxContact(a: Stance, b: Stance, tolerance = slop, start?: [Stance, Stance]) {
  const axis = (s: Stance, i: number): Vec3 => [s[3 * i], s[3 * i + 1], s[3 * i + 2]]
  const frame = (s: Stance) => ({
    center: axis(s, 0),
    axes: [axis(s, 1), axis(s, 2), axis(s, 3)],
    half: [s[12], s[13], s[14]],
  })
  const left = frame(a),
    right = frame(b)
  const span = (box: typeof left, n: Vec3) =>
    box.axes.reduce((sum, v, k) => sum + box.half[k] * Math.abs(dot(n, v)), 0)
  const delta = add(left.center, right.center, -1)
  const first = start && frame(start[0]),
    second = start && frame(start[1])
  type ContactAxis = { normal: Vec3; depth: number; face: number }
  let entering: ContactAxis | undefined
  let depth = Infinity,
    entry = 0,
    normal: Vec3 = [0, 0, 0],
    face = 0
  const check = (v: Vec3, side: number) => {
    const d = dot(v, delta)
    const overlap = span(left, v) + span(right, v) - Math.abs(d)
    // If a grazing hit is shallower vertically than the distance
    // travelled in one sample, look for the last axis to close.
    if (first && second && overlap > tolerance) {
      const gap =
        (d < 0 ? -1 : 1) * (dot(v, first.center) - dot(v, second.center)) -
        span(first, v) -
        span(second, v)
      if (gap > -tolerance) {
        const t = (gap + tolerance) / (gap + overlap)
        if (t > entry) {
          entry = t
          entering = { face: side, depth: overlap, normal: d < 0 ? [-v[0], -v[1], -v[2]] : v }
        }
      }
    }
    if (overlap >= depth - 1e-9) return
    depth = overlap
    face = side
    normal = d < 0 ? [-v[0], -v[1], -v[2]] : v
  }
  for (const v of left.axes) check(v, 1)
  for (const v of right.axes) check(v, 2)
  for (const v of left.axes)
    for (const w of right.axes) {
      const e = cross(v, w)
      const l = length(...e)
      if (l > 1e-7) check([e[0] / l, e[1] / l, e[2] / l], 0)
    }
  if (depth <= tolerance) return
  if (start) {
    const witness = ({ face, normal, depth }: ContactAxis) => {
      const box = face === 2 ? left : right,
        other = face === 2 ? right : left,
        sign = face === 2 ? -1 : 1
      // A rolled face may overlap only near one end. Clip the incident
      // support point, edge or face against the other box at first touch.
      let patch = [box.center]
      for (const [k, v] of box.axes.entries()) {
        const along = sign * dot(v, normal)
        const edge = (side: number) => patch.map((p) => add(p, v, side * box.half[k]))
        patch = Math.abs(along) > 1e-7 ? edge(Math.sign(along)) : edge(-1).concat(edge(1).reverse())
      }
      const origin = add(other.center, normal, sign * depth)
      for (const [k, v] of other.axes.entries())
        for (const side of [-1, 1]) {
          const gap = (p: Vec3) => side * dot(v, add(p, origin, -1)) - other.half[k]
          const kept: Vec3[] = []
          for (let j = 0; j < patch.length; j++) {
            const p = patch[j],
              q = patch[(j + 1) % patch.length]
            const a = gap(p),
              b = gap(q)
            const inside = a <= quiet
            if (inside) kept.push(p)
            // A two-point feature is a single segment, not a closed loop.
            const crosses = inside ? b > quiet : b <= quiet
            if (crosses && (patch.length > 2 || j === 0))
              kept.push(mix(p, q, clamp(a / (a - b), 0, 1)))
          }
          patch = kept
        }
      if (!patch.length) return
      const point = patch.reduce<Vec3>((sum, p) => add(sum, p, 1 / patch.length), [0, 0, 0])
      return { at: face === 2 ? add(point, normal, depth) : point, normal, distance: -depth }
    }
    // Rotation can move the entering edge off the other face. Use the
    // current least-penetrating axis when it has the actual contact.
    const hit = (entering && witness(entering)) ?? witness({ face, normal, depth })
    if (hit) return hit
  }
  // Take the support feature opposite the separating face. On free axes
  // use the centre of the overlap, so a flat hit doesn't pick a corner.
  const support = (box: typeof left, other: typeof left, sign: number) => {
    let at = box.center
    for (let i = 0; i < 3; i++) {
      const v = box.axes[i],
        h = box.half[i]
      const along = sign * dot(v, normal)
      if (Math.abs(along) > 1e-7) at = add(at, v, Math.sign(along) * h)
      else {
        const offset = sign * dot(v, delta),
          reach = span(other, v)
        const mid = (Math.max(-h, offset - reach) + Math.min(h, offset + reach)) / 2
        at = add(at, v, mid)
      }
    }
    return at
  }
  const at = face === 2 ? add(support(left, right, -1), normal, depth) : support(right, left, 1)
  return { at, normal, distance: -depth }
}

// A long roller nearly parallel to a broad wall can return a positive
// convex-query gap several mm inside the wall. Use its exact support when
// the whole cylinder projects inside a single face. Leave edges to Rapier.
function cylinderFace(cylinder: Stance, box: Stance) {
  const vector = (s: Stance, i: number): Vec3 => [s[3 * i], s[3 * i + 1], s[3 * i + 2]]
  const center = vector(cylinder, 0)
  const delta = add(center, vector(box, 0), -1)
  const axis = vector(cylinder, 2)
  const radius = cylinder[12],
    half = cylinder[13]
  const reach = hypot(radius, half)
  let normal: Vec3 | undefined,
    gap = 0
  for (let i = 1; i <= 3; i++) {
    const v = vector(box, i)
    const offset = dot(delta, v)
    const d = Math.abs(offset) - box[11 + i]
    if (d <= -reach) continue
    if (normal || d < 0) return
    normal = offset < 0 ? [-v[0], -v[1], -v[2]] : v
    gap = d
  }
  if (!normal) return
  const axial = dot(axis, normal)
  const radial = add(normal, axis, -axial)
  const r = length(...radial)
  const distance = gap - Math.abs(axial) * half - r * radius
  let point = center
  if (Math.abs(axial) > 1e-7) point = add(point, axis, -Math.sign(axial) * half)
  if (r > 1e-7) point = add(point, radial, -radius / r)
  return { at: add(point, normal, -distance), distance, normal }
}

/** Between two boxes, along the axis on which they are furthest apart. */
function distance(a: Bounds, b: Bounds) {
  return Math.max(a[0] - b[3], b[0] - a[3], a[1] - b[4], b[1] - a[4], a[2] - b[5], b[2] - a[5])
}
function join(list: readonly Bounds[]): Bounds {
  const all: Bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (const b of list)
    for (let k = 0; k < 3; k++) {
      if (b[k] < all[k]) all[k] = b[k]
      if (b[k + 3] > all[k + 3]) all[k + 3] = b[k + 3]
    }
  return all
}

const here = { position: [0, 0, 0], rotation: identity } as const
/** One box around several parts, in the frame they share. */
function around(parts: readonly Part[]): Hull {
  const [a, b, c, d, e, f] = join(parts.map((p) => boundsOf(stanceOf(p, here))))
  const box = boxOf([
    [a, b, c],
    [d, e, f],
  ])
  return { ...box, pose: here, span: length(...box.half) + length(...box.middle) }
}

/** `span` is how far from the link's origin it can reach. */
type Hull = Pick<Part, 'middle' | 'half' | 'pose'> & { span: number }
type Design = {
  all: Part[]
  arm: Part[]
  self?: [Group, Group][]
  /** One box around everything on each link, for a first look. */
  hulls: (Hull | undefined)[]
}
const designs = new WeakMap<RobotSpec, Design>()
/** The drive solver handles ordinary bumper pairs. The sweep also needs
 *  the chassis when another arm can hit it or the bumpers pass at height. */
function partsOf({ spec, links }: Mechanism) {
  let found = designs.get(spec)
  if (!found) {
    const all = [...spec.colliders, ...(spec.shell ?? [])].flatMap((c) => {
      const parts = partOf(c, links.indexOf(c.link))
      // A robot may supply the bumper box itself. Keep the same contact
      // convention as the fallback without treating inboard rails as bumpers.
      if (
        c.link === 'base' &&
        c.shape.type === 'box' &&
        (!c.rotation || Math.abs(c.rotation[3]) === 1) &&
        c.shape.half[0] >= (spec.halfLength ?? spec.half) + Math.abs(c.at[0]) &&
        c.shape.half[2] >= spec.half + Math.abs(c.at[2])
      )
        parts[0].bumper = true
      if (c.surface) for (const p of parts) p.grip = materials[c.surface].material.friction
      if (c.wheel) for (const p of parts) p.wheel = c.wheel
      return parts
    })
    if (!spec.colliders.some((c) => c.link === 'base')) {
      const [bumper] = partOf(
        {
          shape: { type: 'box', half: [spec.halfLength ?? spec.half, 0.0635, spec.half] },
          at: [0, 0.127, 0],
        },
        0,
      )
      all.push({ ...bumper, bumper: true, grip: materials.bumper.material.friction })
    }
    for (const r of spec.rollers) {
      const [x, y, z] = rotate(r.rotation ?? identity, r.axis)
      // Cylinders run along Y. Turn that onto the shaft.
      const n = Math.sqrt(z * z + x * x + (1 + y) * (1 + y))
      const rotation: Quat = n < 1e-6 ? [1, 0, 0, 0] : [z / n, 0, -x / n, (1 + y) / n]
      const cylinder = (middle: number, halfHeight: number, radius: number) => {
        const shape = { type: 'cylinder', halfHeight, radius } as const
        const [core] = partOf(
          { shape, at: add(r.at, [x, y, z], middle), rotation },
          links.indexOf(r.link),
        )
        all.push({ ...core, roller: true })
      }
      if (!r.treads) {
        const low = Math.min(...r.wheels),
          high = Math.max(...r.wheels)
        cylinder((low + high) / 2, (high - low + (r.width ?? 0.05)) / 2, coreRadius(r.radius))
        continue
      }
      // Keep the continuous shaft no thicker than its smallest core.
      // Only wider wheels put hard material beyond that cylinder.
      const { low, high } = treadBounds(r)
      const common = Math.min(...r.treads.map((t) => coreRadius(t.radius)))
      cylinder((high + low) / 2, (high - low) / 2, common)
      for (const [index, tread] of r.treads.entries()) {
        const core = coreRadius(tread.radius)
        if (core > common) cylinder(r.wheels[index], tread.width / 2, core)
      }
    }
    const hulls = links.map((_, i) => {
      const own = all.filter((p) => p.link === i)
      return own.length ? around(own) : undefined
    })
    const group = (id: string) => {
      const link = links.indexOf(id),
        hull = hulls[link]
      return hull && { link, hull, parts: all.filter((p) => p.link === link) }
    }
    const self = spec.selfCollisions?.flatMap(([a, b]): [Group, Group][] => {
      const left = group(a),
        right = group(b)
      return left && right ? [[left, right]] : []
    })
    designs.set(spec, (found = { all, arm: all.filter((p) => p.link > 0), hulls, self }))
  }
  return found
}

// A horizontal slice must meet every upright edge for a single planar
// patch to represent the whole belt. Min/max Y of the entire box would
// falsely admit the high end of a sloping bumper over a low neighbour.
export function bumperBand(mechanism: Mechanism, base: Pose) {
  const { all, hulls } = partsOf(mechanism)
  const bumper = all.find((part) => part.bumper)
  const box = hulls[0]
  const { half, halfLength = half } = mechanism.spec
  if (
    !bumper?.box ||
    !box ||
    box.half[0] + Math.abs(box.middle[0]) > halfLength + quiet ||
    box.half[2] + Math.abs(box.middle[2]) > half + quiet
  )
    return
  const s = stanceOf(bumper, base)
  const rise = Math.abs(s[4]) * s[12] + Math.abs(s[10]) * s[14]
  // Reserve half a sweep stride per belt at the top and bottom. Near
  // the edge, a small lift can clear the cloth part-way through the tick.
  const band = s[7] * s[13] - Math.max(rise, stride / 2)
  if (band <= 0) return
  return { low: s[1] - band, high: s[1] + band, y: s[1], dx: s[4], dz: s[10], height: s[7] * s[13] }
}

function wallOf(part: Part, party: Party, now: Pose): Wall {
  const stance = stanceOf(part, now)
  return { ...part, party, now, stance, bounds: boundsOf(stance, slop) }
}

function sweepWall(w: Wall, old: Wall): Wall {
  if (old === w) return w
  const from = old.now
  const span = length(...w.pose.position) + length(...w.middle) + length(...w.half)
  const travel =
    length(...add(w.now.position, from.position, -1)) +
    span * length(...turnBetween(from.rotation, w.now.rotation))
  return { ...w, from, travel, bounds: boundsOf(w.stance, slop + travel) }
}

function wallAt(w: Wall, u: number): Wall {
  if (w.joint) return wallOf(w, w.party, w.joint.pose(u))
  if (!w.from || u === 1) return w
  const now = {
    position: mix(w.from.position, w.now.position, u),
    rotation: blend(w.from.rotation, w.now.rotation, u),
  }
  return wallOf(w, w.party, now)
}
/** A piece as something to steer an arm around. */
export const obstacle = (solids: readonly Solid[], id: number, now: Pose): Wall[] =>
  solids.flatMap((solid) => partOf(solid, 0).map((p) => wallOf(p, { type: 'piece', id }, now)))

const alike = (a: Pose, b: Pose) =>
  a.position.every((v, i) => v === b.position[i]) && a.rotation.every((v, i) => v === b.rotation[i])
const fields = new WeakMap<readonly Fixture[], Wall[]>()
/** Everything a robot could run into, in one list. */
function wallsOf(fixtures: readonly Fixture[]) {
  let found = fields.get(fixtures)
  if (!found) {
    found = fixtures.flatMap(({ id, parts, at = [0, 0, 0], rotation = identity }) => {
      const now = { position: at, rotation }
      return parts.flatMap((part) =>
        partOf(part, 0).map((p) =>
          wallOf({ ...p, surface: part.surface }, { type: 'fixture', id }, now),
        ),
      )
    })
    fields.set(fixtures, found)
  }
  return found
}

/** The drive solver handles support under the bumper footprint, including
 * ramps. A jack extended below the drive plane can still hit a vertical
 * riser. Keep 5 mm of tolerance at the drive plane for the tread and seams. */
function under({ mechanism: { spec }, links }: Mover, at: Vec3, normal: Vec3) {
  const [x, y, z] = relative(links[0], { position: at, rotation: identity }).position
  if (y < -0.005 && Math.abs(normal[1]) <= 0.4) return false
  return y < 0.25 && Math.abs(x) < (spec.halfLength ?? spec.half) && Math.abs(z) < spec.half
}

export type ClashRobot = {
  mechanism: Mechanism
  motion: MechanismState
  /** Overlap repair moves both samples, without changing the approach speed. */
  repair?: Shove
  /** Replace the spring load from rigid holds for the corrected stroke. */
  regrip?: {
    affected: (link: number) => boolean
    replace: (chassis: Chassis, q: readonly number[], repair?: Shove) => void
  }
}
/** Every solid of a design, by link. */
export const solidsOf = (mechanism: Mechanism): readonly Part[] => partsOf(mechanism).all

export class Clashes {
  /** Fixed solids whose bounds come within `room` of a point, or the moving
   * ones where they were at the last sync. */
  around([x, y, z]: Vec3, room: number, moving = false): Wall[] {
    return (moving ? this.moving : this.fixed).filter(
      ({ bounds: b }) =>
        x + room > b[0] &&
        y + room > b[1] &&
        z + room > b[2] &&
        x - room < b[3] &&
        y - room < b[4] &&
        z - room < b[5],
    )
  }
  private readonly scenery: readonly Wall[]
  private fixed: readonly Wall[] = []
  /** Bounds of all of those in a row. */
  private corners = new Float64Array()
  private moving: readonly Wall[]
  constructor(
    fixtures: readonly Fixture[] = [],
    private readonly backing?: FieldContacts,
  ) {
    const walls = wallsOf(fixtures)
    const swings = new Set(fixtures.filter((f) => f.moving).map((f) => f.id))
    const loose = (w: Wall) => swings.has((w.party as { id: string }).id)
    this.scenery = walls.filter((w) => !loose(w))
    this.moving = walls.filter(loose)
    this.setMounted([])
  }
  /** Attached pieces join the fixed surfaces for the contact solve only.
   * A planner must still explicitly supply the pieces it knows about. */
  setMounted(parts: readonly Wall[]) {
    this.fixed = parts.length ? this.scenery.concat(parts) : this.scenery
    this.corners = Float64Array.from(this.fixed.flatMap((w) => w.bounds))
  }
  /** Fixtures that swing, where they are now. */
  private swinging(poses: (id: string) => Pose | undefined): readonly Wall[] {
    const now = this.moving.map((w) => poses((w.party as { id: string }).id) ?? w.now)
    if (now.some((pose, i) => !alike(pose, this.moving[i].now)))
      this.moving = this.moving.map((w, i) =>
        alike(w.now, now[i]) ? w : wallOf(w, w.party, now[i]),
      )
    return this.moving
  }

  /** On resume, fixture velocities start at the pose in the checkpoint. */
  syncFixtures(poses: (id: string) => Pose | undefined) {
    this.swinging(poses)
  }

  /**
   * Work out where robots really get to in a step. Their motions already hold
   * where they were told to go, and are corrected in place.
   */
  settle(
    robots: readonly ClashRobot[],
    before: readonly { chassis: Chassis; q: readonly number[]; prescribed?: boolean }[],
    dt: number,
    poses: (id: string) => Pose | undefined,
    joints?: ReadonlyMap<string, JointSurface>,
    planar?: PlanarPair,
  ): Clash[][] {
    const found: Clash[][] = robots.map(() => [])
    // First a rough look, at one box around each link over the whole step. Most of
    // the time nothing is near an arm, and that is all there is to do.
    const previous = this.moving
    const swinging = this.swinging(poses)
    // A robot can push a joint into another robot that did not move.
    // Include the same near-field margin as a fast link in this pass.
    const jointRoom = robots.length > 1 && joints?.size ? roomFor(reachLimit) : 0
    const swept =
      joints?.size ||
      (previous !== swinging && robots.some((r) => r.motion.flex || r.motion.support))
        ? swinging.map((w, i) => {
            const joint = w.party.type === 'fixture' && joints?.get(w.party.id)
            if (!joint) return sweepWall(w, previous[i])
            const swept = sweepWall(wallOf(w, w.party, joint.pose(1)), previous[i])
            const bounds = boundsOf(swept.stance, slop + (swept.travel ?? 0) + jointRoom)
            return { ...swept, bounds, joint }
          })
        : swinging
    // Keep the extra margin for robots a joint could be pushed into.
    // Track the possible striker, or null if several robots can reach it.
    const pushers = jointRoom ? new Map<JointSurface, number | null>() : undefined
    const pairs: Pair[] = []
    const views = robots.map(({ mechanism, motion }, i) => {
      const { hulls, self, all } = partsOf(mechanism)
      const { chassis, q } = before[i]
      const now = motion.chassis
      const dx = now.x - chassis.x,
        dz = now.z - chassis.z,
        dyaw = now.yaw - chassis.yaw
      const dq = motion.axes.map((a, k) => a.q - q[k])
      const flex = motion.flex ? mechanism.flexSweep(motion) : 0
      const still =
        flex < quiet &&
        Math.abs(dx) + Math.abs(dz) + Math.abs(dyaw) < quiet &&
        (now.y ?? 0) === (chassis.y ?? 0) &&
        (now.pitch ?? 0) === (chassis.pitch ?? 0) &&
        (now.roll ?? 0) === (chassis.roll ?? 0) &&
        dq.every((v) => Math.abs(v) < quiet)
      // How far anything on each link goes in this step. Its box has to be wide
      // enough for where it came from.
      const ways = hulls.map((h, k) => {
        if (!h || still) return 0
        const a = motion.from[k],
          b = motion.to[k]
        const [x, y, z] = b.position,
          [u, v, w] = a.position
        return length(x - u, y - v, z - w) + length(...turnBetween(a.rotation, b.rotation)) * h.span
      })
      const stances = hulls.map((h, k) => h && stanceOf(h, motion.to[k]))
      const boxes = stances.map((s, k) => s && boundsOf(s, roomFor(ways[k])))
      const arm = boxes.filter((b, k): b is Bounds => k > 0 && !!b)
      // Links that may meet something, and the walls among that.
      const busy = hulls.map(() => false)
      if (self?.length) {
        // End poses can miss an entire crossing during a fast follow command.
        // The joint sweep bounds relative travel, independent of chassis motion.
        const way =
          flex +
          mechanism.swing(
            q,
            motion.axes.map((a) => a.q),
          )
        for (const [{ link: left }, { link: right }] of self) {
          if (misses(stances[left]!, stances[right]!, way + slop)) continue
          busy[left] = busy[right] = true
          pairs.push([i, i, { left, right, way }])
        }
      }
      const whole = join(boxes.filter((b) => !!b))
      const candidates = motion.flex || motion.support || joints?.size ? swept : swinging
      const near: Wall[] = []
      const look = (w: Wall) => {
        let hit = false
        for (let k = w.joint ? 0 : 1; k < boxes.length; k++) {
          const box = boxes[k]
          if (!box || !nearWall(box, w, ways[k])) continue
          const room = wallRoom(w, ways[k])
          if (misses(stances[k]!, w.stance, room + (w.joint ? jointRoom : 0))) continue
          hit = busy[k] = true
          if (!w.joint || !pushers) continue
          const first = pushers.get(w.joint)
          if (first === null || first === i) continue
          // A sweep that touches has to cover the clearances at both
          // ends of the step. A link hull can include a lot of empty air.
          if (misses(stances[k]!, w.stance, room)) continue
          for (const p of all) {
            if (p.link !== k) continue
            const start = gap(p, motion.from[k], w, w.from ?? w.now, room)
            if (!start) continue
            const left = room - clamp(start.distance, 0, room)
            if (!gap(p, motion.to[k], w, w.now, left)) continue
            pushers.set(w.joint, first === undefined ? i : null)
            break
          }
        }
        if (hit) near.push(w)
      }
      if (!still || motion.leaning) {
        const reach = join(arm)
        const [a, b, c, d, e, f] = reach
        const { fixed, corners: k } = this
        // The whole field for every robot in every step, so keep this one plain.
        for (let n = 0, i = 0; n < fixed.length; n++, i += 6) {
          if (a > k[i + 3] || d < k[i] || b > k[i + 4] || e < k[i + 1]) continue
          if (c > k[i + 5] || f < k[i + 2]) continue
          look(fixed[n])
        }
        const longest = joints?.size ? Math.max(...ways) : 0
        for (const w of candidates) if (nearWall(w.joint ? whole : reach, w, longest)) look(w)
      } else if (previous !== swinging || joints?.size) {
        // A moving fixture can reach an arm that was completely still.
        for (let k = 0; k < swinging.length; k++)
          if (previous[k] !== swinging[k] || candidates[k].joint) look(candidates[k])
      }
      return { dx, dz, dyaw, dq, ways, still, stances, boxes, busy, near, whole }
    })
    views.forEach((a, i) => {
      for (let j = i + 1; j < views.length; j++) {
        const b = views[j]
        if ((a.still && b.still) || apart(a.whole, b.whole)) continue
        const bases = planar && !planar(i, j)
        let hit = false
        a.boxes.forEach((p, k) =>
          b.boxes.forEach((q, l) => {
            // If there is no common drive plane, sweep the real solids.
            if (!(k || l || bases) || !p || !q || apart(p, q)) return
            const room = roomFor(a.ways[k]) + roomFor(b.ways[l])
            if (!misses(a.stances[k]!, b.stances[l]!, room)) hit = a.busy[k] = b.busy[l] = true
          }),
        )
        if (hit) pairs.push([i, j, undefined, bases])
      }
    })
    // Then a closer look, part by part, at whatever that left. A slanted tube has a
    // box around it that is mostly air.
    const close = robots.map(({ mechanism, motion }, i) => {
      const { near, ways, busy } = views[i]
      if (!busy.includes(true)) return
      const all = partsOf(mechanism).all.filter((p) => busy[p.link])
      const rooms = all.map((p) => roomFor(ways[p.link]))
      const stances = all.map((p) => stanceOf(p, motion.to[p.link]))
      const boxes = stances.map((s, k) => boundsOf(s, rooms[k]))
      const wanted = all.map(() => false)
      const walls = near.filter((w) => {
        const first = w.joint && pushers?.get(w.joint)
        const extra = first !== undefined && first !== i ? jointRoom : 0
        let hit = false
        for (let k = 0; k < all.length; k++)
          if (
            (all[k].link || w.joint) &&
            nearWall(boxes[k], w, ways[all[k].link]) &&
            !misses(stances[k], w.stance, wallRoom(w, ways[all[k].link]) + extra)
          )
            hit = wanted[k] = true
        return hit
      })
      return { all, rooms, stances, boxes, wanted, walls }
    })
    const touching = pairs.filter(([i, j, self, bases]) => {
      const a = close[i]!,
        b = close[j]!
      let hit = false
      for (let k = 0; k < a.all.length; k++) {
        if (self && a.all[k].link !== self.left) continue
        if (apart(a.boxes[k], views[j].whole)) continue
        for (let l = 0; l < b.all.length; l++) {
          if (self && b.all[l].link !== self.right) continue
          if (!bases && !a.all[k].link && !b.all[l].link) continue
          if (!self && apart(a.boxes[k], b.boxes[l])) continue
          const room = self ? self.way + slop : a.rooms[k] + b.rooms[l]
          if (!misses(a.stances[k], b.stances[l], room)) hit = a.wanted[k] = b.wanted[l] = true
        }
      }
      return hit
    })
    const movers = robots.map(({ mechanism, motion }, i): Mover | undefined => {
      const seen = close[i]
      const parts = seen?.all.filter((_, k) => seen.wanted[k])
      if (!seen || !parts?.length) return
      const { chassis, q } = before[i]
      const { dx, dz, dyaw, dq, ways } = views[i]
      const way = Math.max(...parts.map((p) => ways[p.link]))
      const m = {
        mechanism,
        motion,
        parts,
        chassis,
        q: [...q],
        links: motion.from,
        start: before[i],
        projection: driveProjection(chassis, motion, dt),
        prescribed: before[i].prescribed,
        regrip: robots[i].regrip,
      }
      return { ...m, stances: [], bounds: [], dx, dz, dyaw, dq, way, walls: seen.walls }
    })
    const sweep = { robots: views, moving: swept }
    const done = robots.map(() => false)
    movers.forEach((m, i) => {
      if (done[i]) return
      done[i] = true
      if (!m) return void (robots[i].motion.leaning = undefined)
      // Robots that may touch each other are worked out together.
      const group = [i]
      for (const k of group) {
        if (jointRoom) {
          for (const { joint } of movers[k]!.walls) {
            if (!joint) continue
            movers.forEach((other, n) => {
              if (!done[n] && other?.walls.some((w) => w.joint === joint)) {
                done[n] = true
                group.push(n)
              }
            })
          }
        }
        for (const [a, b] of touching)
          for (const [mine, theirs] of [
            [a, b],
            [b, a],
          ])
            if (mine === k && movers[theirs] && !done[theirs]) {
              done[theirs] = true
              group.push(theirs)
            }
      }
      const own = touching.filter(([a, b]) => group.includes(a) && group.includes(b))
      this.solve(movers, group, own, before, dt, found, sweep)
      for (const seat of group) {
        const m = movers[seat]!
        if (m.external) robots[seat].repair = repairOnly(m, dt)
      }
    })
    if (robots.length > 1) {
      const free = (j: number) => !movers[j]?.external && !before[j].prescribed && !robots[j].repair
      for (const [i, m] of movers.entries()) {
        if (!m?.external || !m.motion.support || !m.motion.velocity || !m.walls.length) continue
        if (!found[i].some((c) => c.other.type !== 'robot')) continue
        for (let j = 0; j < robots.length; j++)
          if (free(j) && (!planar || planar(i, j)))
            this.clearBumper(i, j, robots, free, swept, planar)
      }
    }
    return found
  }
  // A wall can stop an extended intake after the drive has separated the
  // bumpers. Carry the resulting overlap onto free neighbours as a pose
  // repair only. Never spend the incoming bumper speed twice.
  private clearBumper(
    fixed: number,
    next: number,
    robots: readonly ClashRobot[],
    free: (i: number) => boolean,
    moving: readonly Wall[],
    planar?: PlanarPair,
  ) {
    if (!this.backing) return
    const body = (i: number) => {
      const {
        motion,
        mechanism: { spec },
      } = robots[i]
      return {
        ...motion.chassis,
        half: spec.half,
        halfLength: spec.halfLength,
        mass: spec.mass,
        vx: 0,
        vz: 0,
        omega: 0,
      }
    }
    const a = body(fixed),
      b = body(next)
    const { bumperClearance, collide } = this.backing.bumpers
    const gap = bumperClearance(a, b, a.half, b.half)
    const prior = { ...a, ...robots[fixed].motion.target }
    if (gap >= -slop || bumperClearance(prior, b, a.half, b.half) < -slop) return
    // Use the drive solver's separating axis on stationary copies.
    const hit = collide(a, b)
    if (!hit) return
    const dx = -gap * hit.nx,
      dz = -gap * hit.nz
    // A third bumper can be touching in the drive plane even when the
    // tilted boxes have a gap. Keep a free stack together, or leave a
    // genuinely wedged stack to the drive solver.
    const shift = new Set([next])
    for (const i of shift) {
      const { motion } = robots[i]
      if (!motion.support || !motion.velocity || motion.target.firm) return
      const probe = body(i)
      probe.x += dx
      probe.z += dz
      this.backing.constrain(probe, motion.chassis)
      const { x, z } = motion.chassis
      if (Math.abs(probe.x - x - dx) + Math.abs(probe.z - z - dz) > quiet) return
      for (let j = 0; j < robots.length; j++) {
        if (shift.has(j) || (planar && !planar(i, j))) continue
        const other = body(j)
        if (bumperClearance(probe, other, probe.half, other.half) >= -slop) continue
        if (!free(j)) return
        shift.add(j)
      }
    }
    // The original sweep did not include this displacement. Only accept
    // it when the part boxes have a clear path past every other solid.
    for (const seat of shift) {
      const { motion, mechanism } = robots[seat]
      for (const p of partsOf(mechanism).all) {
        const here = [...stanceOf(p, motion.to[p.link])]
        here[0] += dx / 2
        here[2] += dz / 2
        for (let axis = 0; axis < 3; axis++)
          here[12 + axis] += Math.abs(dx * here[3 + 3 * axis] + dz * here[5 + 3 * axis]) / 2
        const blocked = (w: Wall) =>
          (p.link || w.joint) && w.bounds[4] > floor && !misses(here, w.stance, w.travel ?? 0)
        if ((p.link && this.fixed.some(blocked)) || moving.some(blocked)) return
        for (const [j, other] of robots.entries()) {
          if (shift.has(j)) continue
          for (const part of partsOf(other.mechanism).all) {
            if (!p.link && !part.link && (!planar || planar(seat, j))) continue
            if (!misses(here, stanceOf(part, other.motion.to[part.link]), 0)) return
          }
        }
      }
    }
    for (const i of shift) {
      const robot = robots[i]
      const { motion, mechanism } = robot
      motion.chassis.x += dx
      motion.chassis.z += dz
      const repair = { x: dx, z: dz, yaw: 0 }
      motion.separation = robot.repair = repair
      const q = motion.axes.map((a) => a.q)
      if (motion.flex)
        mechanism.springs!.settle(motion.flex, mechanism.solve(motion.chassis, q), repair)
      motion.to = mechanism.solve(motion.chassis, q, motion.flex)
    }
  }
  /** Walk some robots through a step together, and stop whatever meets. */
  private solve(
    all: readonly (Mover | undefined)[],
    group: readonly number[],
    pairs: readonly Pair[],
    before: readonly { chassis: Chassis; q: readonly number[]; prescribed?: boolean }[],
    dt: number,
    found: Clash[][],
    sweep: Sweep,
  ) {
    const movers = all as readonly Mover[]
    let steps = 1
    for (const i of group) steps = Math.max(steps, movers[i].way / stride)
    let count = Math.min(6, Math.ceil(steps))
    // A lift can clear the last few millimetres while an advancing cart
    // reaches it. Sample relative vertical travel at the contact tolerance.
    const rise = (i: number) => (movers[i].motion.chassis.y ?? 0) - (before[i].chassis.y ?? 0)
    for (const [i, j, self, bases] of pairs) {
      if (self) count = Math.max(count, selfSteps(self.way))
      if (bases)
        count = Math.max(count, Math.min(64, Math.ceil(Math.abs(rise(i) - rise(j)) / slop)))
    }
    const thin = (r: Mover) => Math.min(stride, ...r.parts.map((p) => Math.min(...p.half)))
    // A narrow rail can be moving toward another one at twice the speed
    // of either robot. Don't let penetration exceed the rail width and
    // select its thin side as the separating face on the next sample.
    for (const i of group) {
      const m = movers[i]
      if (
        !m.motion.flex &&
        !m.motion.support &&
        !m.walls.some((w) => w.joint) &&
        !pairs.some(([a, b, , bases]) => bases && (i === a || i === b))
      )
        continue
      const width = thin(m)
      let way = m.way,
        opposing = Infinity
      for (const wall of m.walls) {
        opposing = Math.min(opposing, ...wall.half)
        if (wall.travel || wall.joint) {
          m.swept = m.walls
          way = Math.max(way, m.way + (wall.travel ?? 0))
        }
      }
      for (const [a, b] of pairs) {
        if (a === b || (i !== a && i !== b)) continue
        const other = movers[i === a ? b : a]
        opposing = Math.min(opposing, thin(other))
        way = Math.max(way, m.way + other.way)
      }
      const usual = Math.min(64, Math.ceil(way / Math.max(0.001, width)))
      // Between reaching slop and crossing centres the separating normal
      // still faces the approach. Reserve one sample inside that interval.
      const interval = Math.max(slop - settled, width + opposing - slop - settled)
      count = Math.max(count, usual, Math.min(512, Math.ceil(way / interval)))
    }
    const share = 1 / count
    const turned = new Set<number>()
    const touch = (i: number, link: number, hit: Meeting) => {
      turned.add(i)
      const m = movers[i]
      if (m.regrip?.affected(link)) {
        m.gripChanged = true
        hit.grip = true
      }
    }
    const loaded: LoadedContact[] = []
    // At a travel stop two separated pads can rock from side to side before
    // the remaining correction passes through the much heavier chassis.
    const sharedField = group.length > 1 && group.some((i) => movers[i].swept?.some((w) => w.joint))
    const passes = sharedField
      ? 64
      : group.some((i) => movers[i].motion.flex || movers[i].swept)
        ? 24
        : 5
    for (const i of group) {
      const m = movers[i]
      m.dx *= share
      m.dz *= share
      m.dyaw *= share
      m.dq = m.dq.map((v) => v * share)
    }
    const refresh = (u: number) => {
      for (const i of sharedField ? group : turned) {
        const m = movers[i]
        // Every joint correction can move all faces of its fixture.
        if (m.swept) for (const w of m.walls) if (w.joint) Object.assign(w, wallAt(w, u))
        this.place(m, u)
      }
    }
    for (let step = 1; step <= count; step++) {
      const u = step / count
      for (const i of group) {
        const m = movers[i]
        const { chassis } = m
        m.start = { chassis, q: m.q }
        m.separating = undefined
        if (m.regrip) m.gripChanged = false
        const start = before[i].chassis,
          end = m.motion.chassis
        const ride = m.motion.rideReaction
        const toward = (a = 0, b = 0, correction = 0) => a + (b - a + correction) * u
        m.chassis = {
          x: chassis.x + m.dx,
          z: chassis.z + m.dz,
          yaw: chassis.yaw + m.dyaw,
          y: toward(start.y, end.y, ride?.y),
          pitch: toward(start.pitch, end.pitch, ride?.pitch),
          roll: toward(start.roll, end.roll, ride?.roll),
        }
        m.q = m.q.map((v, k) => v + m.dq[k])
        if (m.swept) m.walls = m.swept.map((w) => wallAt(w, u))
        this.place(m, u)
      }
      let unresolved = false
      // Alternate the rigid holds with the hard constraints. Let a mount
      // reach its travel stop before changing the grip again. Even at the
      // iteration limit the last pass belongs to the hard contacts.
      let changed = false,
        cleared = false
      for (let attempt = 0; ; attempt++) {
        for (let round = 0; round < passes; round++) {
          const meetings = this.meetings(movers, group, pairs)
          unresolved = meetings.length > 0
          if (!unresolved) break
          changed = true
          let correction = 0
          for (const meeting of meetings) {
            const flexible =
              movers[meeting.a].motion.flex ||
              (meeting.b !== undefined
                ? movers[meeting.b].motion.flex
                : (meeting.other as Wall).joint)
            if ((!meeting.driven || flexible) && meeting !== meetings[0]) {
              // Adjacent pads can all meet the same plate. Earlier stops may
              // have moved either surface, or already opened the gap.
              const { a, b, part, other } = meeting
              const left = movers[a],
                right = b === undefined ? undefined : movers[b]
              left.links = left.mechanism.solve(left.chassis, left.q, left.motion.flex, u)
              if (right && a !== b)
                right.links = right.mechanism.solve(right.chassis, right.q, right.motion.flex, u)
              const wall = other as Wall
              if (!right && wall.joint) Object.assign(wall, wallAt(wall, u))
              const hit = this.contact(left, part, right, other, meeting.chassisPair)
              if (!hit || hit.distance >= -slop) continue
              meeting.at = hit.at
              meeting.normal = hit.normal
              meeting.depth = -hit.distance
            }
            touch(meeting.a, meeting.part.link, meeting)
            if (meeting.b !== undefined) touch(meeting.b, meeting.other.link, meeting)
            // A moving gate can hit a stationary rigid link. The wall
            // supplies the motion and the free chassis takes the impulse.
            const coupled =
              (movers[meeting.a].motion.support || meeting.chassisPair) &&
              (!meeting.driven || (meeting.b === undefined && (meeting.other as Wall).from))
            const speed =
              (flexible || coupled
                ? this.react(movers, meeting, dt, u, share, loaded)
                : undefined) ?? this.part(movers, meeting, dt * share)
            correction = Math.max(correction, meeting.correction ?? Infinity)
            if (!round && !meeting.impulse) this.note(found, movers, meeting, speed)
          }
          // A second patch may have opened the first one. Remove the excess
          // impulse before the next pass so an unloading face cannot do work.
          for (let k = loaded.length - 2; k >= 0; k--)
            correction = Math.max(correction, release(loaded[k], dt, u))
          refresh(u)
          // A link pinched between two pads can retain some overlap at zero
          // approach speed. Stop once all changes are well below the slop.
          if (correction < settled) break
        }
        // A wall repair changes both ends of the grip's sweep. Give
        // that correction its usual single chance before reloading.
        if (unresolved && !cleared) {
          for (const i of group) this.clearWall(movers, i, pairs, share, u, sweep)
          cleared = true
        }
        if (!changed || attempt === 12) break
        let moved = false
        for (const i of turned) if (this.regrip(movers[i], count - step, dt, u)) moved = true
        if (!moved) break

        // A grip can also unload the last contact. Return only excess
        // impulse so each surface still reports its net reaction once.
        changed = false
        for (let k = loaded.length - 1; k >= 0; k--) {
          if (!loaded[k].hit.grip) continue
          if (release(loaded[k], dt, u) > 0) changed = true
        }
        if (changed) refresh(u)
      }
    }
    for (const { hit, speed } of loaded) if (hit.impulse) this.note(found, movers, hit, speed)
    for (const i of group) {
      const { motion, chassis, links, q, external, mechanism } = movers[i]
      // Wall cleanup can also move a second base without an impulse.
      motion.leaning = turned.has(i) || external || undefined
      if (!motion.leaning) continue
      if (!external) {
        // An internal stop cannot shove the chassis. Keep its exact end pose
        // and the untouched joint targets instead of accumulating roundoff
        // over the substeps. Stalled joints have no closing speed left.
        motion.axes.forEach((axis, k) => {
          if (Math.abs(axis.q - q[k]) < quiet) q[k] = axis.q
          else {
            axis.q = q[k]
            axis.speed = 0
          }
        })
        motion.to = mechanism.solve(motion.chassis, q, motion.flex)
      } else {
        motion.chassis = chassis
        let snapped = false
        motion.axes.forEach((axis, k) => {
          // Subdividing a spring's sweep can put an untouched motor an
          // ulp short of its goal and leave the encoder reporting "busy".
          if (motion.flex && q[k] !== axis.q && Math.abs(axis.q - q[k]) < quiet) {
            q[k] = axis.q
            snapped = true
          }
          const most = Math.abs(axis.speed)
          const speed = (q[k] - before[i].q[k]) / dt
          // A bottomed mount may push the encoder back past the start
          // of this stroke. Position repair cannot reverse the motor and
          // make the next sweep treat the same pressure as a fresh impact.
          axis.speed = motion.flex && speed * axis.speed < 0 ? 0 : clamp(speed, -most, most)
          axis.q = q[k]
        })
        motion.to = snapped ? mechanism.solve(chassis, q, motion.flex) : links
      }
      if (motion.flex)
        mechanism.springs!.settle(
          motion.flex,
          mechanism.solve(motion.chassis, q),
          repairOnly(movers[i], dt),
        )
    }
  }
  // A sampled contact updates the entire sweep. The grip controller uses
  // velocity over dt, so include all remaining base and joint increments.
  private regrip(m: Mover, remaining: number, dt: number, u: number) {
    if (!m.gripChanged || !m.regrip) return false
    const { links, motion } = m
    const { chassis: end, rideReaction: ride } = motion
    const chassis = remaining
      ? {
          x: m.chassis.x + remaining * m.dx,
          z: m.chassis.z + remaining * m.dz,
          yaw: m.chassis.yaw + remaining * m.dyaw,
          y: (end.y ?? 0) + (ride?.y ?? 0),
          pitch: (end.pitch ?? 0) + (ride?.pitch ?? 0),
          roll: (end.roll ?? 0) + (ride?.roll ?? 0),
        }
      : m.chassis
    const q = remaining ? m.q.map((v, k) => v + remaining * m.dq[k]) : m.q
    m.regrip.replace(chassis, q, repairOnly(m, dt))
    this.place(m, u)
    return m.links.some(
      (pose, k) =>
        length(...add(pose.position, links[k].position, -1)) > quiet ||
        length(...turnBetween(links[k].rotation, pose.rotation)) > quiet,
    )
  }
  // When a bumper stops, the base can move farther than its final
  // velocity predicts. Its impulse can converge with an arm still inside
  // the wall. Remove at most this sample's travel without a second load.
  private clearWall(
    movers: readonly Mover[],
    seat: number,
    pairs: readonly Pair[],
    share: number,
    u: number,
    sweep: Sweep,
  ) {
    const m = movers[seat]
    if (
      !m.external ||
      (!m.motion.support && !m.regrip) ||
      !m.motion.velocity ||
      m.motion.target.firm ||
      m.prescribed ||
      !m.walls.length
    )
      return
    const remaining = this.meetings(movers, [seat], [])
    let deepest: Meeting | undefined
    for (const hit of remaining) {
      // Leave moving walls, powered strokes and pinches to the solver.
      // A motor easing back within the convergence tolerance can still
      // be marked driven after a passive crash pushed its encoder back.
      if (
        Math.abs(hit.normal[1]) > 1e-5 ||
        this.backed(m, hit.normal, 1) ||
        !this.fixed.includes(hit.other as Wall) ||
        (hit.driven && motorClosing(movers, hit) > (slop + settled) * share)
      )
        continue
      if (!deepest || hit.depth > deepest.depth) deepest = hit
    }
    if (!deepest) return
    const { normal, depth } = deepest
    if (remaining.some((h) => dot(h.normal, normal) < -quiet)) return
    const way = Math.min(m.way * share, depth - 0.6 * slop)
    const dx = way * normal[0],
      dz = way * normal[2]
    // Sharing the broad-phase group need not mean the arm is backed.
    // Check whether another contact would oppose this correction.
    if (pairs.some(([i, j]) => i !== j && (i === seat || j === seat))) {
      const trial = movers.slice()
      const { chassis } = m
      trial[seat] = {
        ...m,
        repair: undefined,
        chassis: { ...chassis, x: chassis.x + dx, z: chassis.z + dz },
      }
      this.place(trial[seat], u)
      let neighbour: number | undefined
      for (const h of this.meetings(trial, [], pairs)) {
        if (h.a === h.b || h.b === undefined) continue
        const sign = h.a === seat ? 1 : h.b === seat ? -1 : 0
        if (sign * dot(h.normal, normal) >= -quiet) continue
        const next = h.a === seat ? h.b : h.a
        if (neighbour !== undefined && neighbour !== next) return
        if (!(h.a === seat ? h.other : h.part).bumper) return
        neighbour = next
      }
      // A touching bumper may itself be free to move. Keep the pair
      // together. Without a load, allow at most the contact tolerance.
      if (neighbour !== undefined) {
        const other = movers[neighbour]
        const reach = sweep.robots[neighbour].whole
        if (
          trial[seat].repair ||
          (!other.external && way > slop) ||
          !other.motion.support ||
          !other.motion.velocity ||
          other.motion.target.firm ||
          other.prescribed ||
          other.walls.length ||
          other.dq.some(Boolean) ||
          this.backed(other, normal, 1) ||
          sweep.robots.some(
            ({ whole }, i) =>
              i !== seat && i !== neighbour && distance(reach, whole) <= roomFor(0.2),
          )
        )
          return
        // The original sweep did not reserve this additional travel.
        // Check the entire arm and any moving field joint as well.
        for (const p of partsOf(other.mechanism).all) {
          const here = stanceOf(p, other.links[p.link])
          const blocked = (w: Wall) =>
            (p.link || w.joint) &&
            w.bounds[4] > floor &&
            !misses(here, w.stance, way + (w.travel ?? 0))
          if ((p.link && this.fixed.some(blocked)) || sweep.moving.some(blocked)) return
        }
        const { chassis } = other
        trial[neighbour] = {
          ...other,
          external: true,
          repair: undefined,
          chassis: { ...chassis, x: chassis.x + dx, z: chassis.z + dz },
        }
        this.place(trial[neighbour], u)
        if (trial[neighbour].repair) return
        other.external = true
        separateBase(other, dx, dz)
        this.place(other, u)
      }
    }
    separateBase(m, dx, dz)
    this.place(m, u)
  }
  // A link can hook the far side of a wall that already stops the
  // bumper. Do not spend the same blocked motion on every solver pass.
  private backed(m: Mover, normal: Vec3, sign: number) {
    const v = m.motion.velocity
    if (!this.backing || !v || !canSlide(normal)) return false
    const { half, halfLength } = m.mechanism.spec
    return this.backing.backed(
      { ...m.chassis, ...v, half, halfLength },
      sign * normal[0],
      sign * normal[2],
      slop,
      Math.sqrt(1 - minMobility),
    )
  }
  private place(m: Mover, u: number) {
    // First contact or a change in yaw can still consume the last
    // clearance. Repair here, before another link or a piece sees it.
    const v = m.motion.velocity
    if (m.external && this.backing && v && !m.motion.target.firm) {
      const { half, halfLength } = m.mechanism.spec
      const { x, z, yaw } = m.chassis
      const pose = { x, z, yaw, half, halfLength, ...v }
      this.backing.constrain(pose)
      if (pose.x !== x || pose.z !== z) repairBase(m, pose.x - x, pose.z - z)
    }
    m.links = m.mechanism.solve(m.chassis, m.q, m.motion.flex, u)
    m.stances = m.parts.map((p) => stanceOf(p, m.links[p.link]))
    m.bounds = m.stances.map((s) => boundsOf(s))
  }
  // Use the same contact feature when refreshing a patch after another
  // pad moved it. The cached stances are valid only on the initial query.
  private contact(
    left: Mover,
    part: Part,
    right: Mover | undefined,
    other: Part,
    chassisPair?: boolean,
    a?: Stance,
    b?: Stance,
  ) {
    const l = left.links[part.link]
    const r = right ? right.links[other.link] : (other as Wall).now
    // The tread solver can leave a roller compressed against a piece when
    // it locks. Let the opening joint unload that patch. A closing drive
    // can still hit the mount, even with the joint moving away.
    if (part.roller && !right && (other as Wall).party.type === 'piece' && left.dq.some(Boolean)) {
      const from = left.motion.from[part.link]
      const old = gap(part, from, other, r)
      if (old && old.distance < -slop) {
        const opening = left.mechanism
          .leverage(left.motion.from, part.link, old.at, old.normal)
          .reduce((sum, arm, k) => sum + arm * left.dq[k], 0)
        const point = relative(from, { position: old.at, rotation: identity })
        const travel = add(compose(l, point).position, old.at, -1)
        if (opening > quiet && dot(travel, old.normal) > quiet) return
      }
    }
    const joint = !right && (other as Wall).joint
    if (right && chassisPair && part.box && other.box) {
      return boxContact(a ?? stanceOf(part, l), b ?? stanceOf(other, r), slop, [
        stanceOf(part, left.motion.from[part.link]),
        stanceOf(other, right.motion.from[other.link]),
      ])
    }
    if (other.box && (left.motion.flex || right?.motion.flex || left.motion.support || joint)) {
      if (part.box) return boxContact(a ?? stanceOf(part, l), b ?? stanceOf(other, r))
      // A loaded roller can lean on the wall as the grip bends its
      // mount. Keep its contact point on the actual cylinder face.
      if (
        part.cylinder &&
        !right &&
        (left.motion.support || left.regrip?.affected(part.link)) &&
        this.fixed.includes(other as Wall)
      ) {
        const hit = cylinderFace(a ?? stanceOf(part, l), b ?? stanceOf(other, r))
        if (hit) return hit
      }
    }
    return gap(part, l, other, r)
  }
  private meetings(movers: readonly Mover[], group: readonly number[], pairs: readonly Pair[]) {
    const found: Meeting[] = []
    const look = (
      a: number,
      k: number,
      other: Part,
      stance: Stance,
      b?: number,
      bases?: boolean,
    ) => {
      const m = movers[a],
        part = m.parts[k]
      if (misses(m.stances[k], stance, 0)) return
      const right = b === undefined ? undefined : movers[b]
      const chassisPair = bases && ((!part.link && !other.link) || part.bumper || other.bumper)
      const hit = this.contact(m, part, right, other, chassisPair, m.stances[k], stance)
      if (!hit || hit.distance >= -slop) return
      // A shared drive plane shields links inside their own footprint.
      // A raised bumper can reach a low slide there from above.
      const arm = part.bumper && b !== undefined ? movers[b] : m
      // Floor support stays with the wheel solver. Only a jointed field
      // face can load the base directly, including within its footprint.
      if (b === undefined && !part.link) {
        if (!canSlide(hit.normal)) return
      } else if (!bases && a !== b && under(arm, hit.at, hit.normal)) return
      // Recorded chassis (firm), recorded arms and moving platforms can keep
      // loading a contact independently of the passive chassis response.
      // A self collision is internal even on a recorded robot.
      const driven =
        b !== undefined
          ? a !== b && !!(m.motion.target.firm || movers[b].motion.target.firm)
          : !!(other as Wall).from ||
            this.moving.includes(other as Wall) ||
            m.prescribed ||
            m.mechanism
              .leverage(m.links, part.link, hit.at, hit.normal)
              .some((arm, k) => Math.abs(arm * m.dq[k]) > quiet)
      found.push({
        a,
        part,
        b,
        other,
        at: hit.at,
        normal: hit.normal,
        depth: -hit.distance,
        chassisPair,
        driven,
      })
    }
    for (const i of group) {
      const { parts, bounds, walls } = movers[i]
      if (!walls.length) continue
      for (let k = 0; k < parts.length; k++) {
        for (const w of walls)
          if ((parts[k].link || w.joint) && !apart(bounds[k], w.bounds)) look(i, k, w, w.stance)
      }
    }
    for (const [i, j, self, bases] of pairs) {
      const { parts, bounds } = movers[i]
      const other = movers[j]
      for (let k = 0; k < parts.length; k++) {
        const part = parts[k]
        if (self && part.link !== self.left) continue
        for (let l = 0; l < other.parts.length; l++) {
          const theirs = other.parts[l]
          if (self && theirs.link !== self.right) continue
          if ((part.link || theirs.link || bases) && !apart(bounds[k], other.bounds[l]))
            look(i, k, theirs, other.stances[l], j, bases)
        }
      }
    }
    return found
  }
  /** Solve the relative normal constraint in the coordinates that can give.
   * Only actual closing motion can create momentum. Existing overlap and
   * contact at an immovable stop fall back to the position solver. */
  private react(
    movers: readonly Mover[],
    hit: Meeting,
    dt: number,
    u: number,
    share: number,
    loaded: LoadedContact[],
  ) {
    const { a, part, b, other, at, normal, depth } = hit
    const left = movers[a]
    const right = b === undefined ? undefined : movers[b]
    const responses: Response[] = []
    if (left.motion.flex)
      left.mechanism.springs!.contact(
        responses,
        left.motion.flex,
        left.links,
        part.link,
        a === b ? other.link : undefined,
        at,
        normal,
        dt,
        u,
        slop * 0.1,
      )
    if (right?.motion.flex && a !== b)
      right.mechanism.springs!.contact(
        responses,
        right.motion.flex,
        right.links,
        other.link,
        undefined,
        at,
        [-normal[0], -normal[1], -normal[2]],
        dt,
        u,
        slop * 0.1,
      )
    // A passive, rigid link can transfer momentum directly through the
    // chassis. An actuator, internal stop or replay still stalls as before.
    const joint = b === undefined ? (other as Wall).joint : undefined
    const bases = hit.chassisPair && canSlide(normal)
    if (
      !responses.length &&
      !joint &&
      ((!left.motion.support && !bases) ||
        !left.motion.velocity ||
        a === b ||
        (hit.driven &&
          (right || !(other as Wall).from || left.prescribed || left.motion.target.firm)) ||
        (right && ((!right.motion.support && !bases) || !right.motion.velocity)) ||
        motorClosing(movers, hit) > quiet)
    )
      return

    if (
      right &&
      a !== b &&
      !hit.driven &&
      !left.prescribed &&
      !right.prescribed &&
      (bases || (left.motion.support && right.motion.support))
    )
      hit.coupled = true

    // Trace the material point back through *all* the motion, including a
    // returning spring, pitch or roll and a moving fixture at the far side.
    const initial = (from: Pose, to: Pose) =>
      compose(from, relative(to, { position: at, rotation: identity })).position
    const wall = other as Wall
    const here = initial(left.motion.from[part.link], left.links[part.link])
    const there = right
      ? initial(right.motion.from[other.link], right.links[other.link])
      : wall.from
        ? initial(wall.from, joint?.pose(u) ?? wall.now)
        : at
    const approach = (p: Vec3) => dot(add(p, at, -1), normal)
    // A repair at one patch can move a different patch deeper into
    // contact. Include the shift when measuring overlap, but never turn
    // it into velocity or a spring impulse at the second patch.
    const swept = approach(here) - approach(there)
    const correction = (m: Mover, point: Vec3) => {
      const repair = repairOnly(m, u * dt)
      let d = 0
      if (m.projection || repair) {
        const x = u * (m.projection?.x ?? 0) + (repair?.x ?? 0)
        const z = u * (m.projection?.z ?? 0) + (repair?.z ?? 0)
        const yaw = u * (m.projection?.yaw ?? 0) + (repair?.yaw ?? 0)
        d += normal[0] * x + normal[2] * z
        if (yaw) {
          // Turn the actual material point. A linearized lever would
          // still generate an impulse for a pure yaw correction.
          const origin = m.motion.from[0].position
          const rx = point[0] - origin[0],
            rz = point[2] - origin[2]
          const c = cos(yaw) - 1,
            s = sin(yaw)
          d += normal[0] * (c * rx - s * rz) + normal[2] * (s * rx + c * rz)
        }
      }
      return d
    }
    let closing = swept + correction(left, here) - (right ? correction(right, there) : 0)
    // A prescribed base cannot slide away when the supporting corner
    // changes. The boxes can close even as the old material point
    // separates. Count only this step's increase in penetration.
    const prescribedGrip =
      hit.grip && left.motion.target.firm && (right ? a !== b && right.motion.target.firm : !joint)
    const fixedBoxes = prescribedGrip && part.box && other.box
    const clearance = 0.6 * slop
    if (fixedBoxes && closing < depth - clearance) {
      const start = boxContact(
        stanceOf(part, left.motion.from[part.link]),
        stanceOf(other, right ? right.motion.from[other.link] : (wall.from ?? wall.now)),
        clearance,
      )
      closing = Math.max(closing, depth + (start?.distance ?? -clearance))
    }
    if (closing <= quiet) {
      if (a === b) return
      // A residual intersection at separating velocity is a position error.
      // Slide the bases apart without winding springs or displacing encoders
      // (which would make idle joint motors drive back into the contact).
      const xz = normal[0] ** 2 + normal[2] ** 2
      const weight = (m?: Mover) =>
        m && !m.motion.target.firm && !this.backed(m, normal, m === left ? 1 : -1)
          ? 1 / m.mechanism.spec.mass
          : 0
      const total = xz * (weight(left) + weight(right))
      if (!canSlide(normal) || !total) return
      const way = Math.min(depth - 0.6 * slop, Math.max(0, swept + recover * dt))
      hit.correction = way
      const separate = (m: Mover, sign: number) => {
        const shift = (sign * way * weight(m)) / total
        if (!shift) return
        m.external = true
        // This patch is separating. Project its position only, even if
        // one chassis is still moving toward the other in field axes.
        separateBase(m, shift * normal[0], shift * normal[2])
        m.separating = { x: sign * normal[0], z: sign * normal[2], at }
      }
      separate(left, 1)
      if (right) separate(right, -1)
      return 0
    }

    // The wheels integrate a sustained actuator load from the signed
    // impulses. Treating that load as free fall on every sweep would
    // repeatedly tip and translate the chassis under a stalled motor.
    // A chassis actually arriving faster than the motor still has to
    // lose its incoming momentum, including a fall from a raised arm.
    const drive = motorClosing(movers, hit)
    const baseClosing = (m: Mover) => {
      const point = initial(m.motion.from[0], m.links[0])
      return approach(point) + correction(m, point)
    }
    const powered =
      drive > quiet &&
      (a === b ||
        baseClosing(left) - (right ? baseClosing(right) : 0) <= u * (drive / share + slop))
    const chassis = (m: Mover, sign: number) => {
      m.external = true
      if (m.motion.target.firm) return
      const { support } = m.motion
      // In a pinch the motor and backing plate must see the same wheel
      // mobility. Otherwise one can undo the other's reaction on each pass.
      const backed = this.backed(m, normal, sign)
      if (support && (right || !powered)) {
        // A motor stroke, backing plate or moving fixture has its own
        // constraints. Only free, coasting links can project in the plane.
        const passive =
          !joint &&
          !hit.driven &&
          !backed &&
          canSlide(normal) &&
          !left.dq.some(Boolean) &&
          !right?.dq.some(Boolean)
        const contact = passive ? (mounts ? 'sprung' : 'rigid') : undefined
        const ride = rideResponse(m, support, at, normal, sign, dt, share, contact)
        // With the bumper stopped, a near-zero pitch lever is no substitute
        // for forward travel. A sufficiently high contact can still tip it.
        if (!backed || ride.inverseMass * support.mass > minMobility) responses.push(ride)
      } else if (!canSlide(normal)) return
      const [nx, , nz] = normal
      const lever = nz * (at[0] - m.chassis.x) - nx * (at[2] - m.chassis.z)
      const spec = m.mechanism.spec
      const mass = 1 / (support?.mass ?? spec.mass)
      const yaw = support ? mass / yawRadiusSquared(support) : inverseYawInertia(spec, mass)
      const {
        x: mx,
        z: mz,
        turn: mt,
      } = backed && this.backing
        ? this.backing.wallResponse(
            { ...m.chassis, half: spec.half, halfLength: spec.halfLength },
            sign * nx,
            sign * nz,
            sign * lever,
            yaw / mass,
            slop,
          )
        : { x: sign * nx, z: sign * nz, turn: sign * lever }
      const mobility = (mx * mx + mz * mz) * mass + mt * mt * yaw
      if (backed && mobility < minMobility * mass) return
      const v = Math.sqrt(mass)
      responses.push({
        inverseMass: mobility,
        body: m,
        linear: [mx * v, 0, mz * v],
        angular: [0, mt * Math.sqrt(yaw), 0],
        position: () => {
          const r = m.motion.reaction
          return r ? sign * (r.x * nx + r.z * nz + r.yaw * lever) : 0
        },
        apply(j, u) {
          // The sweep samples a single corrected endpoint. Change its
          // interpolated pose here, and carry the remainder through later samples.
          const x = j * mx * mass * dt
          const z = j * mz * mass * dt
          const turn = j * mt * yaw * dt
          m.chassis.x += x * u
          m.chassis.z += z * u
          m.chassis.yaw += turn * u
          m.dx += x * share
          m.dz += z * share
          m.dyaw += turn * share
          const reaction = (m.motion.reaction ??= { x: 0, z: 0, yaw: 0 })
          reaction.x += x
          reaction.z += z
          reaction.yaw += turn
        },
      })
    }
    let inverseMass = 0,
      free = 0,
      travel = 0
    for (const r of responses) {
      inverseMass += r.inverseMass
      free += r.free ?? 0
      travel += r.travel ?? 0
    }
    const springMobility = inverseMass
    // A driven slide can keep pushing two separated pads against a wall
    // after the linear stops bottom out. Twisting one pad away would drive
    // the other through the wall. Let the actuator stall instead.
    const blocked =
      responses.length > 0 &&
      responses.every((r) => r.blockedBy) &&
      loaded.some(
        ({ hit: h }) =>
          h.impulse &&
          h.a === a &&
          h.b === b &&
          h.part.link === part.link &&
          h.other.link === other.link &&
          responses.every((r) => r.blockedBy!(h.at, h.normal)),
      )
    const mounts = responses.length
    if (joint) {
      const surface = joint.response(at, normal)
      responses.push(surface)
      if (surface.inverseMass) travel += surface.travel ?? 0
    }
    if (a !== b) {
      chassis(left, 1)
      if (right) chassis(right, -1)
    }
    for (let i = mounts; i < responses.length; i++) inverseMass += responses[i].inverseMass
    const limited = powered || responses.length === mounts
    // A small lever at a bottomed-out spring cannot carry the whole
    // normal load. Stall a motor before it can launch a tilted chassis
    // through that lever. Freely coasting bases still exchange momentum.
    if (inverseMass < 1e-12 || (limited && (blocked || springMobility < minMobility * free))) return
    const opposed = joint && !powered ? undefined : pinched(hit, responses, inverseMass, loaded)
    // A fixed backing plate may need to finish its reaction first. The
    // actuator on the opposite side is the one that can give back travel.
    if (opposed && (canSlide(normal) || drive > quiet || motorClosing(movers, opposed) <= quiet))
      return
    const distance = Math.min(depth - clearance, closing, limited ? u * travel : Infinity)
    // If the load has converged but a motor still presses past the allowed
    // overlap, undo that residual motion at the joint before ending the pass.
    // If the grip alone drives a prescribed link there is no motor
    // to stop. Keep the small impulse that arrests that motion.
    if (
      distance <= quiet ||
      (distance < settled && limited && (powered || (hit.driven && !prescribedGrip)))
    )
      return
    // A hooked link can rock between two patches as its mount bottoms out.
    // When a loaded face has gained less than the contact tolerance, stall
    // the remaining stroke instead of charging that same impulse again.
    if (
      !right &&
      (!joint || powered) &&
      this.backing &&
      left.motion.velocity &&
      !left.motion.target.firm &&
      loaded.some(
        ({ hit: h }) =>
          h.impulse &&
          h.a === a &&
          h.b === b &&
          h.part.link === part.link &&
          h.other === other &&
          dot(h.normal, normal) > 1 - minMobility &&
          depth > h.depth - slop,
      ) &&
      (this.backed(left, normal, 1) ||
        loaded.some(
          ({ hit: h, responses: prior, sample }) =>
            h.a === a &&
            (h.other !== other || dot(h.normal, normal) < 1 - minMobility) &&
            // A perpendicular carpet load or an internal stop cannot
            // brace a coasting intake against a wall. Stalling it here
            // would remove momentum without applying the load to the arm.
            ((h.part.link === part.link &&
              (!left.motion.support ||
                powered ||
                !canSlide(normal) ||
                !this.fixed.includes(other as Wall) ||
                (h.a !== h.b && Math.abs(dot(h.normal, normal)) > 1e-5))) ||
              (powered && sample === u && h.impulse && opposingMount(responses, prior))),
        ))
    ) {
      hit.stalled = true
      return
    }
    hit.correction = distance
    // A second corner can take over the pressure. Do not unload the
    // first back through the contact tolerance on a fixed base.
    const limit = position(responses) + (fixedBoxes ? Math.max(closing, depth - slop) : closing) / u
    hit.impulse = distance / (u * dt * inverseMass)
    // For two corners on the same face, the springs share almost all
    // their translation. Solve both rows together when the new one
    // unloads the old one, up to the impulse actually available there.
    if (fixedBoxes && !powered) {
      for (let i = loaded.length - 1; i >= 0; i--) {
        const prior = loaded[i]
        if (prior.sample !== u) break
        const p = prior.hit
        if (!p.impulse || p.a !== a || p.b !== b || p.part !== part || p.other !== other) continue
        const cross = coupling(responses, prior.responses)
        if (cross <= 0) continue
        const excess = cross * hit.impulse - (prior.limit - position(prior.responses)) / dt
        if (excess <= 0) continue
        // Eliminate the new impulse from the two equations. Coincident
        // rows offer no independent motion and stay on the scalar path.
        const mobility = prior.inverseMass - (cross * cross) / inverseMass
        if (mobility < prior.inverseMass * 1e-9) continue
        const give = Math.min(p.impulse, excess / mobility)
        p.impulse -= give
        for (const r of prior.responses) r.apply(-give, u)
        hit.impulse += (give * cross) / inverseMass
        break
      }
    }
    for (const response of responses) response.apply(hit.impulse, u)
    // A preloaded spring would accelerate into the stop if it vanished.
    // Report the incoming speed, excluding this unrestrained prediction.
    const speed = Math.max(
      0,
      responses.reduce((v, r) => v + (r.speedChange ?? 0), closing / (u * dt)),
    )
    loaded.push({ sample: u, hit, speed, responses, inverseMass, limit })
    return speed
  }
  // Undo what drove two surfaces into each other. Each mechanism and each chassis
  // gives back its share of the closing motion, and slides along otherwise.
  // Returns the closing speed.
  private part(movers: readonly Mover[], hit: Meeting, dt: number) {
    const { a, part, b, other, at, normal, depth, driven } = hit
    type Block = { closing: number; approach?: number; ease: number; give: (way: number) => void }
    const blocks: Block[] = []
    // A stalled motor cannot give back its whole command on every pass.
    const passive = a !== b && (!driven || hit.stalled)
    const add2 = (i: number, link: number, sign: number) => {
      const m = movers[i]
      const start = m.start.chassis
      const dx = passive ? m.chassis.x - start.x : m.dx
      const dz = passive ? m.chassis.z - start.z : m.dz
      const dyaw = passive ? m.chassis.yaw - start.yaw : m.dyaw
      const [nx, , nz] = normal
      const rx = at[0] - m.chassis.x,
        rz = at[2] - m.chassis.z
      const t = nz * rx - nx * rz
      if (a !== b) {
        m.external = true
        const velocity = !m.motion.target.firm && m.motion.velocity
        let mx = sign * nx,
          mz = sign * nz,
          turn = sign * t
        let ease = nx * nx + nz * nz + (t * t) / spinRadius
        let pivot = false
        const prior = m.separating
        const stop = prior?.stop
        // Keep the pivot only while this same stop is making progress.
        // A third contact can carry the chassis away from the first face.
        if (
          prior &&
          (!stop || (stop.part === part && stop.other === other && depth < stop.depth))
        ) {
          // A translation out of one face can push a shorter lever into
          // the opposite face. Turning back through the first face would
          // amplify the overlap on every pass. Project this stop tangent
          // to the first in the same inertia metric as the free response.
          const arm = prior.z * (prior.at[0] - m.chassis.x) - prior.x * (prior.at[2] - m.chassis.z)
          const slide = prior.x * mx + prior.z * mz
          const coupling = slide + (turn * arm) / spinRadius
          if (slide < -quiet && coupling < -quiet) {
            pivot = true
            const cancel = -coupling / (prior.x ** 2 + prior.z ** 2 + arm ** 2 / spinRadius)
            mx += cancel * prior.x
            mz += cancel * prior.z
            turn += cancel * arm
            // Nearly coincident levers may have no useful pivot left.
            ease = Math.max(minMobility, mx * mx + mz * mz + (turn * turn) / spinRadius)
          }
        }
        blocks.push({
          closing: -sign * (nx * dx + nz * dz + t * dyaw),
          // Stop the whole sweep, but report only the incoming momentum.
          approach: velocity
            ? -sign * dt * (nx * velocity.vx + nz * velocity.vz + t * velocity.omega)
            : undefined,
          // Nothing pushes a chassis sideways by pressing on it from above.
          ease:
            !m.motion.target.firm && canSlide(normal) && !this.backed(m, normal, sign) ? ease : 0,
          give(way) {
            if (prior && way > quiet) {
              if (pivot) prior.stop = hit
              else m.separating = undefined
            }
            const x = mx * way,
              z = mz * way,
              yaw = (turn * way) / spinRadius
            // A jammed pair can still stall a joint. Do not brake
            // either chassis independently for the remaining overlap.
            if (hit.coupled) separateBase(m, x, z, yaw)
            else repairBase(m, x, z, yaw, !!velocity)
          },
        })
      }
      if (!link && a !== b) return
      const { driven } = m.mechanism
      const arms = contactArms(m, link, hit)
      const dq = passive ? m.q.map((v, k) => v - m.start.q[k]) : m.dq
      const into = arms.map((v, k) => Math.max(0, -sign * v * dq[k]))
      const closing = arms.reduce((s, v, k) => s - sign * v * dq[k], 0)
      const total = into.reduce((s, v) => s + v, 0)
      // Fast joints are geared low and give more easily. The ones that were on
      // their way in give the most.
      const weight = arms.map((v, k) => {
        const way = sign * v
        const { min, max, rate } = driven[k]
        if (way > 0 ? m.q[k] >= max : m.q[k] <= min) return 0
        return (rate / 2) ** 2 * ((a === b ? 0 : 0.05) + (total > quiet ? into[k] / total : 1))
      })
      blocks.push({
        closing,
        ease: arms.reduce((s, v, k) => s + weight[k] * v * v, 0),
        give(way) {
          m.q = m.q.map((v, k) => {
            const { min, max } = driven[k]
            return clamp(v + clamp(sign * weight[k] * arms[k] * way, -0.15, 0.15), min, max)
          })
        },
      })
    }
    add2(a, part.link, 1)
    if (b !== undefined && a !== b) add2(b, other.link, -1)
    const able = blocks.filter((k) => k.ease > (a === b ? 1e-12 : 1e-3))
    if (!able.length) {
      // With no motion to undo, give the grip its turn immediately.
      if (hit.grip) hit.correction = 0
      return 0
    }
    const closing = able.reduce((s, k) => s + Math.max(0, k.closing), 0)
    // Count separation already achieved, including recovery on earlier passes.
    const remaining = passive ? able.reduce((s, k) => s + k.closing, 0) : closing
    const way = Math.min(depth - 0.6 * slop, Math.max(0, remaining + recover * dt))
    for (const block of able) {
      const share = closing > quiet ? Math.max(0, block.closing) / closing : 1 / able.length
      if (share) block.give((way * share) / block.ease)
    }
    return able.reduce((s, k) => s + Math.max(0, k.approach ?? k.closing), 0) / dt
  }
  private note(found: Clash[][], movers: readonly Mover[], m: Meeting, speed: number) {
    const name = (i: number, link: number) => movers[i].mechanism.links[link]
    const add1 = (i: number, link: number, other: Party, normal: Vec3) => {
      const old = found[i].find((c) => c.link === name(i, link) && sameParty(c.other, other))
      const clash: Clash = old ?? { link: name(i, link), other, at: m.at, normal, speed }
      if (!old) found[i].push(clash)
      if (m.impulse) {
        const j = m.impulse
        clash.impulse = (clash.impulse ?? 0) + j
        const loads = (clash.loads ??= [])
        loads.push({ at: m.at, impulse: [normal[0] * j, normal[1] * j, normal[2] * j] })
      }
      if (speed > clash.speed) Object.assign(clash, { at: m.at, normal, speed })
    }
    if (m.b === undefined) return add1(m.a, m.part.link, (m.other as Wall).party, m.normal)
    const { a, b, part, other, normal } = m
    add1(a, part.link, { type: 'robot', id: b, link: name(b, other.link) }, normal)
    const [x, y, z] = normal
    add1(b, other.link, { type: 'robot', id: a, link: name(a, part.link) }, [-x, -y, -z])
  }

  /**
   * Whether an arm could swing straight from one set of joints to another where
   * its chassis stands, staying `room` from the field and selected links. What is closer
   * than that already may only get further away. `held` rides on a link.
   */
  clear(
    { mechanism, motion }: ClashRobot,
    to: readonly number[],
    { room = 0.012, chassis = motion.chassis, held = [], from, beside = [] }: Swing = {},
    poses: (id: string) => Pose | undefined = () => undefined,
  ) {
    const start = from ?? (motion.measured ?? motion.axes).map((a) => a.q)
    const { arm, hulls, self } = partsOf(mechanism)
    // Everything that moves, link by link, with one box around each lot.
    const groups: Group[] = []
    hulls.forEach((hull, link) => {
      if (link && hull) groups.push({ link, hull, parts: arm.filter((p) => p.link === link) })
    })
    for (const { link, rest, solids, pin } of held) {
      const parts = solids
        .flatMap((solid) => partOf(solid, link))
        .map((p) => ({ ...p, pose: compose(rest, p.pose) }))
      groups.push({ link, hull: around(parts), parts, pin })
    }
    // No point of the arm moves further than this on the way.
    const far = mechanism.swing(start, to)
    const at = (u: number) => start.map((v, k) => v + (to[k] - v) * u)
    const stops = [0, 0.25, 0.5, 0.75, 1]
    const all = join(
      stops.flatMap((u) => {
        const links = mechanism.solve(chassis, at(u), motion.flex)
        return groups.map((g) => boundsOf(stanceOf(g.hull, links[g.link]), room + far / 8))
      }),
    )
    // The floor is under everything, and lifting off it is no reason to wait.
    const near = [...this.scenery, ...this.swinging(poses), ...beside].filter(
      (w) => w.bounds[4] > floor && !apart(all, w.bounds),
    )
    if (!near.length && !self?.length) return true
    const pins = near.filter((w) => w.pin),
      solid = near.filter((w) => !w.pin)
    const least = 1 / (self?.length ? selfSteps(far) : Math.max(1, Math.ceil(far / 0.045)))
    // How close each part is to each wall to begin with, where that matters.
    const first = new Map<Part, Map<Part, number>>()
    const closer = (part: Part, other: Part, gap: number, u: number, internal = false) => {
      if (u) {
        const initial = first.get(part)?.get(other) ?? room
        // Allow a little variation in clearance, but never plan through a
        // joint's hard stop. A link already inside another may still back out.
        return gap <= initial - 0.002 || (internal && gap < Math.min(-slop, initial - 1e-6))
      }
      const known = first.get(part) ?? new Map<Part, number>()
      first.set(part, known)
      known.set(other, gap)
      return false
    }
    for (let u = 0; ;) {
      const links = mechanism.solve(chassis, at(u), motion.flex)
      let free = Infinity
      if (self)
        for (const [a, b] of self) {
          const left = links[a.link],
            right = links[b.link]
          const off = distance(
            boundsOf(stanceOf(a.hull, left), room),
            boundsOf(stanceOf(b.hull, right)),
          )
          free = Math.min(free, Math.max(0, off))
          if (off > 0) continue
          for (const p of a.parts) {
            const stance = stanceOf(p, left)
            for (const q of b.parts) {
              if (misses(stance, stanceOf(q, right), room)) continue
              const hit = gap(p, left, q, right, room)
              if (hit && hit.distance < room && closer(p, q, hit.distance, u, true)) return false
            }
          }
        }
      for (const { link, hull, parts, pin } of groups) {
        const box = boundsOf(stanceOf(hull, links[link]), room)
        let stances: Stance[] | undefined
        const some = pin === undefined ? near : pin ? pins : solid
        for (let n = 0; n < some.length; n++) {
          const wall = some[n]
          const off = distance(box, wall.bounds)
          if (off > 0) {
            if (off < free) free = off
            continue
          }
          free = 0
          stances ??= parts.map((p) => stanceOf(p, links[link]))
          for (let k = 0; k < parts.length; k++) {
            const part = parts[k]
            if (misses(stances[k], wall.stance, room)) continue
            const hit = gap(part, links[link], wall, wall.now, room)
            if (hit && hit.distance < room && closer(part, wall, hit.distance, u)) return false
          }
        }
      }
      if (u >= 1 || !far) return true
      // With nothing close, skip as far ahead as the arm can safely go.
      u = Math.min(1, u + Math.max(least, free / far))
    }
  }
}
type Group = {
  link: number
  hull: Hull
  parts: readonly Part[]
  /** Meets only posts, or everything but posts. All of it when left out. */
  pin?: boolean
}
export type Swing = {
  /** Metres to stay away from everything. */
  room?: number
  /** Where the robot will stand, if not here. */
  chassis?: Chassis
  /** Joints to start from, if not the present ones. */
  from?: readonly number[]
  /** Pieces that come along. `pin` limits some solids to posts, or to the rest. */
  held?: readonly { link: number; rest: Pose; solids: readonly Solid[]; pin?: boolean }[]
  /** Pieces that ought to stay where they are, from `obstacle`. */
  beside?: readonly Wall[]
}
