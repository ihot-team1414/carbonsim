import type { MotionMath } from './rigid/math'
import type { Base, Twist } from './drive'

// SI units. A positive yaw rotates +x toward +z. Dimensions reach the
// outside of the cloth, with mass centered on the chassis.
export type BumperShape = {
  /** Lateral half-width along chassis Z. */
  half: number
  /** Fore-aft half-length along chassis X. Omit for a square. */
  halfLength?: number
}
export type Body = Base &
  Twist &
  BumperShape & {
    mass: number
    /** Loaded yaw moment about the drive origin divided by mass, m². */
    yawRadiusSquared?: number
  }
type BumperPose = Base & Pick<BumperShape, 'halfLength'>

/** A moving load shifts the yaw axis from the COM to the drive origin. */
export function yawRadiusSquared({
  center,
  inertia,
  mass,
}: {
  center: readonly number[]
  inertia: readonly number[]
  mass: number
}) {
  return inertia[1] / mass + center[0] ** 2 + center[2] ** 2
}

/** Uniform rectangular chassis unless a loaded radius of gyration is known. */
export function inverseYawInertia(
  { half, halfLength = half, yawRadiusSquared }: BumperShape & Pick<Body, 'yawRadiusSquared'>,
  inverseMass: number,
) {
  if (yawRadiusSquared !== undefined) return inverseMass / yawRadiusSquared
  return halfLength === half
    ? (1.5 * inverseMass) / half ** 2
    : (3 * inverseMass) / (halfLength ** 2 + half ** 2)
}
// Normal points from the first body to the second, even if the solver
// used the second body's face. It is independent of the patch location.
export type Hit = { impulse: number; closing: number; x: number; z: number; nx: number; nz: number }
/** Select the robot pairs handled in the drive plane for one step. */
export type PlanarPair = (i: number, j: number) => boolean
export type Rebound = (closing: number) => number
export type ContactMaterial = {
  give: number // depth of cloth/foam sharing the impact, m
  resetGap: number // separation before a new strike, m
  wallFriction: number
}

// The first compression can return stored energy. A drive pressing back
// into the same face must settle, even across solver passes and substeps.
export class ContactPatches<T> {
  private active = new WeakMap<object, Set<T>>()
  constructor(readonly material: ContactMaterial) {}
  release(body: object, gap: (other: T) => number) {
    const set = this.active.get(body)
    if (set) for (const other of set) if (gap(other) > this.material.resetGap) set.delete(other)
  }
  begin(body: object, other: T) {
    let set = this.active.get(body)
    if (!set) this.active.set(body, (set = new Set()))
    if (set.has(other)) return false
    set.add(other)
    return true
  }
  beginPair(a: T & object, b: T & object) {
    return !this.active.get(b)?.has(a) && this.begin(a, b)
  }
}

// Bind all three queries to the same arithmetic once per field, including
// the separation passes that run on stationary copies after a collision.
export function bumperContacts(math: MotionMath, planar?: PlanarPair) {
  return {
    bumperClearance: clearance.bind(null, math),
    collide: collision.bind(null, math),
    resolveContacts: solve.bind(null, math, planar),
  }
}

export const { bumperClearance, collide, resolveContacts } = bumperContacts(Math)

const { abs, max, min } = Math
// Signed distance on the most separated bumper axis (negative for overlap).
function clearance(
  math: MotionMath,
  a: BumperPose,
  b: BumperPose,
  half: number,
  otherHalf: number,
) {
  const { cos, sin } = math
  if (a.halfLength !== undefined || b.halfLength !== undefined) {
    const c = abs(cos(a.yaw - b.yaw)),
      s = abs(sin(a.yaw - b.yaw))
    return -min(
      face(a, b, half, otherHalf, c, s, math).depth,
      face(b, a, otherHalf, half, c, s, math).depth,
    )
  }
  const dx = b.x - a.x,
    dz = b.z - a.z
  const overlap = abs(cos(a.yaw - b.yaw)) + abs(sin(a.yaw - b.yaw))
  const axis = (yaw: number) =>
    max(abs(dx * cos(yaw) + dz * sin(yaw)), abs(dx * sin(yaw) - dz * cos(yaw)))
  return max(axis(a.yaw) - half - otherHalf * overlap, axis(b.yaw) - otherHalf - half * overlap)
}

// Estimates for cloth over foam FRC bumpers. Suppress bounce in slow pushes
// and let 2 mm of give spread the load on nearly parallel faces.
const restitution = 0.15,
  reboundSpeed = 0.3,
  friction = 0.4,
  give = 0.002

// Test the two face axes of A. On squares the projected widths match,
// so the axis with greater center separation gives the shallower overlap.
function face(
  a: BumperPose,
  b: BumperPose,
  half: number,
  otherHalf: number,
  ca: number,
  sa: number,
  { cos, sin }: MotionMath,
) {
  const c = cos(a.yaw),
    s = sin(a.yaw)
  const dx = b.x - a.x,
    dz = b.z - a.z
  const u = dx * c + dz * s,
    v = dz * c - dx * s
  const length = a.halfLength ?? half,
    otherLength = b.halfLength ?? otherHalf
  const forward =
    otherLength === otherHalf ? otherHalf * (ca + sa) : otherLength * ca + otherHalf * sa
  const side = otherLength === otherHalf ? forward : otherLength * sa + otherHalf * ca
  const along =
    length === half && otherLength === otherHalf
      ? abs(u) >= abs(v)
      : length + forward - abs(u) <= half + side - abs(v)
  const sign = (along ? u : v) < 0 ? -1 : 1
  const radius = along ? length : half,
    reach = along ? forward : side
  return {
    nx: sign * (along ? c : -s),
    nz: sign * (along ? s : c),
    depth: radius + reach - abs(along ? u : v),
    radius,
    span: along ? half : length,
    reach,
  }
}

// Report the normal impulse (N s), pre-impact closing speed (m/s) and
// center of pressure. Touching or separating pairs can have zero impulse.
function collision(
  math: MotionMath,
  a: Body,
  b: Body,
  rebound?: Rebound,
  compression = give,
): Hit | undefined {
  const dx = b.x - a.x,
    dz = b.z - a.z
  const ra = a.halfLength === undefined ? a.half : max(a.half, a.halfLength),
    rb = b.halfLength === undefined ? b.half : max(b.half, b.halfLength)
  if (dx * dx + dz * dz > 2 * (ra + rb) ** 2 + 1e-10) return
  const { cos, sin } = math
  const angle = b.yaw - a.yaw
  const c = abs(cos(angle)),
    s = abs(sin(angle))
  const first = face(a, b, a.half, b.half, c, s, math)
  if (first.depth < -1e-10) return
  const second = face(b, a, b.half, a.half, c, s, math)
  if (second.depth < -1e-10) return
  if (first.depth <= second.depth) return resolve(a, b, first, rebound, compression, math)
  const hit = resolve(b, a, second, rebound, compression, math)
  hit.nx = -hit.nx
  hit.nz = -hit.nz
  return hit
}

function resolve(
  a: Body,
  b: Body,
  { nx, nz, depth, radius, span, reach }: ReturnType<typeof face>,
  rebound: Rebound | undefined,
  give: number,
  { cos, sin }: MotionMath,
) {
  const ma = 1 / a.mass,
    mb = 1 / b.mass
  // Split position correction by inverse mass separately from the impulse
  // so overlap cannot launch a robot.
  const ia = inverseYawInertia(a, ma),
    ib = inverseYawInertia(b, mb)
  const shift = max(0, depth) / (ma + mb)
  a.x -= nx * shift * ma
  a.z -= nz * shift * ma
  b.x += nx * shift * mb
  b.z += nz * shift * mb

  // Measure offsets along the tangent (-nz, nx) from A's center. Clip B's
  // incident edge to A's face and the strip within the cloth's give. Using
  // step penetration here would make the lever arm depend on the timestep.
  const offset = (b.z - a.z) * nx - (b.x - a.x) * nz
  const c = cos(b.yaw),
    s = sin(b.yaw)
  // Rotate B's local basis by quarter turns to align its first axis with
  // the normal as closely as possible. Its components are (p, q).
  let p = c * nx + s * nz,
    q = s * nx - c * nz
  const across = abs(q) > abs(p)
  if (across) [p, q] = [q, -p]
  if (p < 0) [p, q] = [-p, -q]
  const otherLength = b.halfLength ?? b.half
  const center = offset - (across ? b.half : otherLength) * q
  const extent = (across ? otherLength : b.half) * p
  let lo = center - extent,
    hi = center + extent
  if (q > 0) lo = max(lo, hi - (give * p) / q)
  if (q < 0) hi = min(hi, lo - (give * p) / q)
  lo = max(-span, lo)
  hi = min(span, hi)

  // Solve the whole patch at once. A normal impulse through 'neutral'
  // changes both yaw rates equally. Moving it along the face also cancels
  // relative spin, up to the point where one end would have to pull.
  const neutral = (offset * ib) / (ia + ib)
  const spin = a.omega - b.omega
  const speed = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz - b.omega * offset
  const inverseMass = (t: number) => ma + mb + ia * t * t + ib * (offset - t) ** 2
  const load = (speed - spin * neutral) / inverseMass(neutral)
  let t = load > 0 ? neutral - spin / ((ia + ib) * load) : spin > 0 ? lo : hi
  t = max(lo, min(hi, t))
  const closing = max(0, speed - spin * t)
  if (!closing) t = (lo + hi) / 2
  const x = a.x + nx * radius - nz * t,
    z = a.z + nz * radius + nx * t
  if (!closing) return { impulse: 0, closing, x, z, nx, nz }

  const bounce = rebound
    ? min(1, max(0, rebound(closing)))
    : closing > reboundSpeed
      ? restitution
      : 0
  const impulse = ((1 + bounce) * closing) / inverseMass(t)
  a.omega += ia * t * impulse
  b.omega += ib * (offset - t) * impulse

  // Solve slip after the normal impulse, including the new yaw rates.
  // Cap friction by both Coulomb's limit and the impulse that stops slip.
  const slip = (a.vz - b.vz) * nx - (a.vx - b.vx) * nz + a.omega * radius + b.omega * reach
  const stop = slip / (ma + mb + ia * radius ** 2 + ib * reach ** 2)
  const limit = friction * impulse
  const drag = max(-limit, min(limit, stop))
  a.omega -= ia * radius * drag
  b.omega -= ib * reach * drag
  const jx = nx * impulse - nz * drag,
    jz = nz * impulse + nx * drag
  a.vx -= ma * jx
  a.vz -= ma * jz
  b.vx += mb * jx
  b.vz += mb * jz
  return { impulse, closing, x, z, nx, nz }
}

/** Work removed by a constraint. Rotation uses the same inertia as impact. */
export function lostEnergy(b: Body, vx: number, vz: number, omega: number) {
  const linear = b.mass * ((vx - b.vx) * (vx + b.vx) + (vz - b.vz) * (vz + b.vz))
  const spin = ((omega - b.omega) * (omega + b.omega)) / inverseYawInertia(b, 1 / b.mass)
  return (linear + spin) / 2
}

// Keep pair order stable and reapply walls after every round of shoves.
// A replay can spend the extra passes for wedged stacks only on its tracked
// robot. In a fully simulated game every pair gets the same treatment.
function solve(
  math: MotionMath,
  planar: PlanarPair | undefined,
  bodies: Body[],
  constrain: (b: Body, index: number) => void,
  onImpact?: (i: number, j: number, hit: Hit, vx: number, vz: number) => void,
  tracked?: number,
  rebound?: Rebound,
  patches?: ContactPatches<Body>,
  onLoss?: (index: number, joules: number) => void,
) {
  function gap(i: number, j: number) {
    if (planar && !planar(i, j)) return Infinity
    const a = bodies[i],
      b = bodies[j]
    return clearance(math, a, b, a.half, b.half)
  }
  function wedged() {
    if (tracked !== undefined)
      return bodies.some((_, i) => i !== tracked && gap(tracked, i) < -0.001)
    for (let i = 0; i < bodies.length; i++)
      for (let j = i + 1; j < bodies.length; j++) if (gap(i, j) < -0.001) return true
    return false
  }
  if (patches)
    bodies.forEach((a, i) =>
      patches.release(a, (b) => {
        const j = planar ? bodies.indexOf(b) : -1
        return j >= 0 ? gap(i, j) : clearance(math, a, b, a.half, b.half)
      }),
    )
  for (let pass = 0; pass < 36; pass++) {
    let touched = false
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]
      const { x, z, yaw } = a
      constrain(a, i)
      // Earlier pairs were checked before this chassis met the wall.
      // A divider can push it back into them, even on a split tick.
      if (!touched && i && (x !== a.x || z !== a.z || yaw !== a.yaw))
        for (let j = 0; j < i; j++) if (gap(j, i) < 0) touched = true
      for (let j = i + 1; j < bodies.length; j++) {
        if (planar && !planar(i, j)) continue
        const { vx, vz, omega } = a
        const b = bodies[j]
        const bx = b.vx,
          bz = b.vz,
          bw = b.omega
        let fresh = true
        const response =
          patches && rebound
            ? (speed: number) => {
                fresh = patches.beginPair(a, b)
                return fresh ? rebound(speed) : 0
              }
            : rebound
        const hit = collision(math, a, b, response, patches?.material.give)
        if (!hit) continue
        touched = true
        if (onLoss && hit.impulse > 0) {
          // One body may gain speed. Split only the pair's net loss in
          // proportion to translational mobility, including any yaw loss.
          const loss = lostEnergy(a, vx, vz, omega) + lostEnergy(b, bx, bz, bw)
          if (loss > 0) {
            const share = loss * (b.mass / (a.mass + b.mass))
            onLoss(i, share)
            onLoss(j, loss - share)
          }
        }
        if (fresh && hit.impulse > 0) onImpact?.(i, j, hit, vx, vz)
      }
    }
    if (!touched) break
    for (let i = 0; i < bodies.length; i++) constrain(bodies[i], i)
    if (pass >= 5 && !wedged()) break
  }
}
