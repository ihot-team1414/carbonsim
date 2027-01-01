// A soft object caught between two heavier bodies transmits pressure even
// when its centre of mass is stationary. The narrow phase still integrates
// the loose object. This solves the load path between the two plates.
import { inverseYawInertia, yawRadiusSquared } from '../bumpers'
import { spread, type Compiled } from './dents'
import { add, compose, cross, dot, length, relative, rotate, type Vec3 } from './math'
import { chassisPose, type Mechanism, type MechanismState } from './mechanism'
import type { Contact, Party, PieceState } from './types'

export type Plate = {
  other: Exclude<Party, { type: 'piece' }>
  /** Points on the unloaded piece and on the other surface. */
  support: Vec3
  at: Vec3
  normal: Vec3
  collider: number
  friction: number
  gap: number
  curved?: boolean
  /** Displacement of this material point over the planned step. */
  travel: Vec3
  unloading?: boolean
  bearing?: number
}

export type Squeeze = {
  piece: number
  mass: number
  travel: number
  ends: [Plate, ...Plate[]]
  axis: Vec3
  limit: number
  stiffness: number
  relaxation: number
  approaching?: boolean
  covered?: Plate[]
  /** One shared motion for a ball inside several horizontal faces.
   * Keep the original colliders as well as the distinct load paths. */
  enclosure?: { motion: Vec3; mask: Plate[] }
}

const opposite = (n: Vec3): Vec3 => [-n[0], -n[1], -n[2]]

/** Maximum diametral travel before the plate model becomes rigid, m. */
export const plateStroke = (span: number, firm: number) => Math.min(span * 0.55, firm * 3.75)

// Beyond half stroke the restoring curve is L² / (4 (L - d)), d = 2 * depth.
// Its derivative multiplies the linear spring rate.
export const plateGain = (limit: number, depth: number) =>
  Math.max(1, limit / (2 * (limit - 2 * depth))) ** 2

const clearance = (p: Plate) => p.gap + dot(p.travel, p.normal)
type Direction = { normal: Vec3; travel?: Vec3 }
const orient = (a: Direction, b: Direction) => a.normal[0] * b.normal[2] - a.normal[2] * b.normal[0]

// A loaded contact can turn over the lip of a short panel. Follow
// its existing dent around the edge until it unloads.
export function enclosureFace(p: Pick<Plate, 'normal' | 'curved' | 'unloading'>) {
  return !p.curved && (p.unloading || Math.abs(p.normal[1]) <= 0.01)
}

// A possible centre must satisfy n·x <= clearance for every wall.
// Clip the tangent line of each face by every other half-plane. A
// nonempty bounded intersection has at least one surviving segment.
function fits(faces: Plate[]) {
  next: for (const a of faces) {
    const [x, , z] = a.normal
    const r = clearance(a) / (x * x + z * z)
    let lo = -Infinity,
      hi = Infinity
    for (const b of faces) {
      if (a === b) continue
      const t = orient(a, b)
      const gap = clearance(b) - r * (x * b.normal[0] + z * b.normal[2])
      if (t > 0) hi = Math.min(hi, gap / t)
      else if (t < 0) lo = Math.max(lo, gap / t)
      else if (gap < 0) continue next
      if (lo > hi) continue next
    }
    return true
  }
  return false
}

/** Choose the most compressed opposing pair. Multiple collider seams
 * on the same face are one load, not springs working in parallel. */
export function squeeze(
  piece: number,
  stock: Compiled,
  plates: Plate[],
  motion: Vec3,
  wheels?: Direction[],
  heave = false,
): Squeeze | undefined {
  let best: Squeeze | undefined
  let worst = -Infinity
  for (let i = 0; i < plates.length; i++) {
    const a = plates[i]
    for (let j = 0; j < i; j++) {
      const b = plates[j]
      if (
        a.other.type === b.other.type &&
        (a.other.type === 'fixture' || a.other.id === b.other.id)
      )
        continue
      const cosine = -dot(a.normal, b.normal)
      const bumpers =
        a.other.type === 'robot' &&
        b.other.type === 'robot' &&
        a.other.link === 'base' &&
        b.other.link === 'base'
      if (cosine <= 0 || (!bumpers && cosine < 0.94)) continue
      const direction = add(a.normal, b.normal, -1)
      const l = length(...direction)
      // A pressure axis between bumpers must fit inside both friction
      // cones, even as the chassis turn toward parallel. The ratio of
      // these lengths is tan(half the departure from antiparallel).
      const slope = bumpers ? length(...add(a.normal, b.normal)) / l : 0
      // A support under the chassis carries weight vertically, even
      // at a slight tilt. Reserve the shear needed at each sloped face.
      const tangency = ({ normal: [x, y, z] }: Plate) => length(x, 0, z) / Math.abs(y)
      const left = heave ? tangency(a) : slope
      const right = heave ? tangency(b) : slope
      if (left > a.friction || right > b.friction) continue
      const axis: Vec3 = heave
        ? [0, Math.sign(direction[1]), 0]
        : [direction[0] / l, direction[1] / l, direction[2] / l]
      // Vertical crushing against the floor needs heave, not a very
      // large horizontal impulse through a tiny moment arm.
      if (Math.abs(axis[1]) > 0.5 && !heave) continue
      const shape = stock.body[0].shape
      const span =
        heave && shape.type === 'ball' ? 2 * shape.radius : dot(add(a.support, b.support, -1), axis)
      if (span <= 0.004) continue
      const depth = -a.gap - b.gap
      const closing = dot(add(b.travel, a.travel, -1), axis)
      if (depth + closing <= worst) continue
      // Take over closing faces within the rigid solver's 1 mm tolerance.
      // A speculative hard impact can otherwise survive the whole squeeze
      // in the contact manifold and appear again when the plates separate.
      const approaching = depth + closing <= 0
      if (
        approaching &&
        (stock.body[0].shape.type !== 'ball' ||
          closing <= 0 ||
          cosine < 0.99 ||
          Math.min(a.gap, b.gap) < 0 ||
          Math.max(a.gap, b.gap) > 0.001)
      )
        continue
      const { skin } = stock.parts[0]
      // Two equal skins in series unless a measured plate test exists.
      // The final part of the stroke models densification. It is not a
      // fracture threshold or a material failure prediction.
      const limit = plateStroke(span, skin.firm)
      // Leave the largest symmetric shear cone about that axis that
      // fits inside each original cone, tan(atan(mu) - atan(slope)).
      const end = (p: Plate, slope: number) =>
        slope ? { ...p, friction: (p.friction - slope) / (1 + p.friction * slope) } : p
      best = {
        approaching,
        piece,
        mass: stock.mass,
        travel: dot(motion, axis),
        ends: [end(a, left), end(b, right)],
        axis,
        limit,
        stiffness: stock.plateStiffness ?? skin.stiffness * 0.5,
        relaxation: skin.relaxation,
      }
      worst = depth + closing
    }
  }
  const shape = stock.body[0].shape
  if (shape.type !== 'ball' || (plates.length < 3 && (!wheels?.length || best))) return best
  // Keep the paired solve when two complete, nearly orthogonal
  // diameters already account for every contact.
  if (best && plates.length === 4 && dot(best.ends[0].normal, best.ends[1].normal) < -0.99999) {
    const { axis } = best
    const side = plates.filter((p) => Math.abs(dot(axis, p.normal)) < 0.1)
    if (
      side.length === 2 &&
      side.some((p) => p.other.type === 'robot') &&
      side[0].other.id !== side[1].other.id &&
      dot(side[0].normal, side[1].normal) < -0.99999
    )
      return best
  }
  const mask = plates.filter(enclosureFace)
  if (mask.length < (wheels?.length ? 1 : 3)) return best
  // One spring per direction, even at a panel seam. Include both
  // colliders in the mask so no second hard load survives at the seam.
  mask.sort(
    (a, b) =>
      clearance(a) - clearance(b) ||
      a.gap - b.gap ||
      a.normal[0] - b.normal[0] ||
      a.normal[2] - b.normal[2] ||
      (a.other.id < b.other.id ? -1 : a.other.id > b.other.id ? 1 : 0),
  )
  const faces: Plate[] = []
  for (const p of mask) if (!faces.some((q) => dot(p.normal, q.normal) > 1 - 1e-6)) faces.push(p)
  if (faces.length <= 2 && best) return best
  // Geometric, cyclic order. A gap of pi or more leaves an escape
  // direction. An ordinary opposing pair can still carry pressure.
  const half = (p: Plate) => +(p.normal[2] < 0 || (p.normal[2] === 0 && p.normal[0] < 0))
  faces.sort((a, b) => half(a) - half(b) || orient(b, a))
  const open = faces.some((a, i) => orient(a, faces[(i + 1) % faces.length]) <= 1e-6)
  if (open && !faces.some((p) => p.unloading)) {
    if (!wheels?.length) return best
    // A ball can lift off rollers entirely below it. Intersect their
    // positive normal cone with the horizontal plane. Its generators
    // are level normals and up/down pairs weighted to cancel height.
    // One wall needs two actual reaction directions. With two walls,
    // a powered tread may also press along its friction-limited resultant.
    const rollers = faces.length > 1 ? wheels : wheels.filter((w) => !w.travel)
    const sides: Direction[] = [...faces]
    let supported = false
    for (const a of rollers) {
      const y = a.normal[1]
      if (Math.abs(y) <= 0.01) {
        if (!a.travel) supported = true
        sides.push(a)
      } else if (y > 0) {
        for (const b of rollers) {
          const h = -b.normal[1]
          if (h <= 0.01) continue
          if (!a.travel && !b.travel) supported = true
          const x = (h * a.normal[0] + y * b.normal[0]) / (h + y)
          const z = (h * a.normal[2] + y * b.normal[2]) / (h + y)
          if (x * x + z * z > 1e-6) sides.push({ normal: [x, 0, z] })
        }
      }
    }
    if (!supported) return best
    if (
      sides.some(
        (a) => !sides.some((b) => orient(a, b) > 1e-6) || !sides.some((b) => orient(a, b) < -1e-6),
      )
    )
      return best
  }
  const approaching = open || fits(faces)
  // Reserve the rigid solver tolerance at the first closing face.
  // Otherwise the first ram can leave a hard impulse in its manifold
  // until the last ram releases. A loose ball is free to move inside.
  if (
    approaching &&
    !faces.some((p) => {
      let advance = wheels?.length ? dot(motion, p.normal) : 0
      if (wheels)
        for (const w of wheels) if (w.travel) advance = Math.max(advance, dot(w.travel, p.normal))
      const closing = advance - dot(p.travel, p.normal)
      // Wheel supports look ahead by 2 mm, ordinary rigid contacts by 1 mm.
      const ahead = wheels?.length ? 0.002 : 0.001
      return (wheels?.length && p.gap < 0) || (closing > 1e-7 && p.gap - closing <= ahead)
    })
  )
    return best
  const { skin } = stock.parts[0]
  const [a, ...rest] = faces
  return {
    piece,
    mass: stock.mass,
    travel: dot(motion, a.normal),
    ends: [a, ...rest],
    axis: a.normal,
    limit: plateStroke(2 * shape.radius, skin.firm),
    stiffness: stock.plateStiffness ?? skin.stiffness * 0.5,
    relaxation: skin.relaxation,
    enclosure: { motion, mask },
    approaching,
  }
}

type Robot = { mechanism: Mechanism; motion: MechanismState }
type Response = { x: number; y: number; z: number; yaw: number }
type Face = {
  plate: Plate
  n: Vec3
  torque: number
  response?: Response
  inverse: number
  yaw: number
  mobility: number
  impulse: number
  depth: number
}

function face(plate: Plate, n: Vec3, robots: Robot[], responses: Map<number, Response>): Face {
  const { other, at } = plate
  if (other.type === 'fixture')
    return { plate, n, torque: 0, inverse: 0, yaw: 0, mobility: 0, impulse: 0, depth: 0 }
  const {
    mechanism: { spec },
    motion: { chassis, support },
  } = robots[other.id]
  const torque = (at[0] - chassis.x) * n[2] - (at[2] - chassis.z) * n[0]
  const inverse = 1 / (support?.mass ?? spec.mass)
  const yaw = support ? inverse / yawRadiusSquared(support) : inverseYawInertia(spec, inverse)
  const mobility =
    inverse * (n[0] ** 2 + n[2] ** 2 + (Math.abs(n[1]) > 0.5 ? n[1] ** 2 : 0)) + torque ** 2 * yaw
  let response = responses.get(other.id)
  if (!response) responses.set(other.id, (response = { x: 0, y: 0, z: 0, yaw: 0 }))
  return { plate, n, torque, response, inverse, yaw, mobility, impulse: 0, depth: 0 }
}

// One skin takes half the travel of the full plate test. Compute the
// shortening d after the reaction has moved this plate. The last half of
// the stroke has a smooth extra restoring force k(d-L/2)^2/(L-d).
function pressure(s: Squeeze, face: Face, free: number, dt: number, mobility = face.mobility) {
  if (free <= 0) {
    face.depth = 0
    return 0
  }
  const { limit, stiffness, relaxation } = s
  const ratio = relaxation / dt
  const prior = Math.max(0, -2 * face.plate.gap)
  const c = 2 * dt * dt * stiffness * mobility
  const b = free + c * ratio * prior
  const a = 1 + c * ratio
  let d = b / (a + c)
  if (d > limit * 0.5 && c > 0) {
    // Quadratic in remaining travel, using the well conditioned root.
    const q = b - a * limit
    const root = Math.sqrt(q * q + a * c * limit * limit)
    d = limit - (q < 0 ? (root - q) / (2 * a) : (c * limit * limit) / (2 * (root + q)))
  }
  face.depth = 0.5 * Math.min(free, d)
  if (c > 0) return Math.max(0, (free - d) / (2 * dt * mobility))
  if (d >= limit) return Infinity
  const extra = Math.max(0, d - limit * 0.5)
  return dt * stiffness * Math.max(0, d + (extra * extra) / (limit - d) + ratio * (d - prior))
}

function approach(f: Face, dt: number) {
  const { response: r, n, torque, plate } = f
  const shift = r
    ? r.x * n[0] +
      r.z * n[2] +
      r.yaw * torque +
      (Math.abs(n[1]) > 0.5 ? r.y * n[1] : 0) -
      f.impulse * f.mobility * dt
    : 0
  return -plate.gap - dot(n, plate.travel) - shift
}
function apply(f: Face, impulse: number, dt: number) {
  const { response: r, n, inverse, yaw, torque } = f
  const step = (impulse - f.impulse) * dt
  f.impulse = impulse
  if (!r) return 0
  r.x += step * inverse * n[0]
  r.z += step * inverse * n[2]
  if (Math.abs(n[1]) > 0.5) r.y += step * inverse * n[1]
  r.yaw += step * yaw * torque
  return Math.abs(step) * f.mobility
}

// Light balls with stiff skins make individual pressure iterations
// converge slowly. Solve the two horizontal travel components together
// first. The usual face iterations finish shared chassis and yaw response.
function preload(s: Squeeze, faces: Face[], motion: Vec3, dt: number) {
  let u = motion[0],
    w = motion[2]
  const load = new Float64Array(faces.length)
  for (let pass = 0; pass < 8; pass++) {
    let du = u - motion[0],
      dw = w - motion[2]
    let xx = 1,
      xz = 0,
      zz = 1
    for (let i = 0; i < faces.length; i++) {
      const f = faces[i]
      const [x, y, z] = f.n
      const free = approach(f, dt) + x * u + y * motion[1] + z * w
      const j = pressure(s, f, 2 * free, dt)
      load[i] = j
      if (!j) continue
      if (!Number.isFinite(j)) return
      du += (dt / s.mass) * j * x
      dw += (dt / s.mass) * j * z
      // Jacobian of travel plus the projected reaction. The plate
      // mobility is already included in the implicit pressure above.
      const gain = plateGain(s.limit, f.depth)
      const c = 2 * dt * s.stiffness * (dt * gain + s.relaxation)
      const slope = c / ((1 + c * f.mobility) * s.mass)
      xx += slope * x * x
      xz += slope * x * z
      zz += slope * z * z
    }
    if (du * du + dw * dw < 1e-18) {
      for (let i = 0; i < faces.length; i++) apply(faces[i], load[i], dt)
      return
    }
    const det = xx * zz - xz * xz
    u -= (zz * du - xz * dw) / det
    w -= (xx * dw - xz * du) / det
  }
}

type Press = Pick<Squeeze, 'piece' | 'limit' | 'enclosure' | 'covered'> & { ends: readonly Plate[] }

/** The piece has finite inertia. Solve its travel x along the pressure
 * axis from m(x/dt-v)=Jb(x)-Ja(x). Left increases, right decreases.
 * Then share drive and yaw response between simultaneous squeezes. */
export function solveSqueezes(
  robots: Robot[],
  pairs: Squeeze[],
  dt: number,
  report: (s: Press, contacts: Contact[], impulse: Vec3) => void,
) {
  const responses = new Map<number, Response>()
  const rows = pairs.map((s) => {
    const faces = s.enclosure && s.ends.map((p) => face(p, p.normal, robots, responses))
    const a = faces ? faces[0] : face(s.ends[0], s.axis, robots, responses)
    const b = faces ? faces[1] : face(s.ends[1], opposite(s.axis), robots, responses)
    // The free chassis motion includes the previous step's load.
    // React only to the change of bearing pressure at this point.
    if (!faces)
      for (const f of [a, b])
        if (f.plate.bearing && f.response)
          f.response.y -= dt * dt * f.plate.bearing * f.n[1] * f.inverse
    if (faces && s.enclosure) preload(s, faces, s.enclosure.motion, dt)
    return { s, a, b, faces }
  })
  const passes = rows.some((r) => r.faces) ? 32 : rows.length === 1 ? 1 : 12
  for (let pass = 0; pass < passes; pass++) {
    let largest = 0
    for (let index = 0; index < rows.length; index++) {
      const { s, a, b, faces } = rows[index]
      if (faces && s.enclosure) {
        // Include the ball's inverse mass once, projecting all other
        // reactions into its travel along the current face normal.
        for (const f of faces) {
          let free = approach(f, dt) + dot(s.enclosure.motion, f.n)
          for (const g of faces) if (g !== f) free -= (dt / s.mass) * g.impulse * dot(f.n, g.n)
          const load = pressure(s, f, 2 * free, dt, f.mobility + 1 / s.mass)
          largest = Math.max(
            largest,
            (dt / s.mass) * Math.abs(load - f.impulse),
            apply(f, load, dt),
          )
        }
        continue
      }
      // A second axis sees the same ball. Include its projected impulse
      // in free travel, excluding this row's own previous reaction.
      const other = rows[index + 1]?.s.piece === s.piece ? rows[index + 1] : rows[index - 1]
      const paired = other?.s.piece === s.piece
      const travel = paired
        ? s.travel + (dt / s.mass) * dot(s.axis, other.s.axis) * (other.b.impulse - other.a.impulse)
        : s.travel
      const da = approach(a, dt),
        db = approach(b, dt)
      let low = Math.min(travel, -da, db),
        high = Math.max(travel, -da, db)
      let ja = 0,
        jb = 0
      for (let i = 0; i < 38; i++) {
        const x = (low + high) * 0.5
        ja = pressure(s, a, 2 * (da + x), dt)
        jb = pressure(s, b, 2 * (db - x), dt)
        if ((x - travel) * s.mass > (jb - ja) * dt) high = x
        else low = x
      }
      if (paired)
        largest = Math.max(largest, (dt / s.mass) * Math.abs(jb - ja - b.impulse + a.impulse))
      largest = Math.max(largest, apply(a, ja, dt), apply(b, jb, dt))
    }
    if (largest < 1e-7) break
  }
  for (const [id, delta] of responses) {
    if (!delta.x && !delta.z && !delta.yaw && !delta.y) continue
    const { motion } = robots[id]
    const reaction = (motion.reaction ??= { x: 0, z: 0, yaw: 0 })
    const pose = { ...motion.chassis }
    if (delta.y) {
      const ride = (motion.rideReaction ??= { y: 0, pitch: 0, roll: 0 })
      ride.y += delta.y
      pose.y = (pose.y ?? 0) + delta.y
    }
    for (const key of ['x', 'z', 'yaw'] as const) {
      pose[key] += delta[key]
      reaction[key] += delta[key]
    }
    // The blow moves the whole robot. Its arm stays as it is.
    const before = chassisPose(motion.chassis),
      after = chassisPose(pose)
    motion.chassis = pose
    motion.leaning = true
    motion.to = motion.to.map((link) => compose(after, relative(before, link)))
  }
  // One report per piece. Apply gravity, shear and the collision filter
  // once, including all its loaded patches in the same friction solve.
  for (let i = 0; i < rows.length; i++) {
    const { s, a, b, faces: enclosed } = rows[i]
    const faces = enclosed ?? [a, b]
    if (!s.approaching && !faces.some((f) => f.impulse)) continue
    let press: Press = s
    let normal = enclosed
      ? faces.reduce<Vec3>((j, f) => add(j, f.n, -f.impulse), [0, 0, 0])
      : add([0, 0, 0], s.axis, b.impulse - a.impulse)
    const next = rows[i + 1]
    if (next?.s.piece === s.piece && (next.a.impulse || next.b.impulse || next.s.approaching)) {
      faces.push(next.a, next.b)
      press = { piece: s.piece, limit: s.limit, ends: [...s.ends, ...next.s.ends] }
      normal = add(normal, next.s.axis, next.b.impulse - next.a.impulse)
      i++
    }
    const contacts: Contact[] = faces.map(({ plate: { other, at }, n, depth, impulse }) => ({
      other,
      at,
      normal: n,
      depth,
      force: impulse / dt,
      plate: true,
    }))
    report(press, contacts, normal)
  }
}

// Tangential Coulomb impulses on the compressed patches. Angular
// motion matters even in a stationary squeeze: one moving belt can roll
// a ball up a wall. Limit the total impulse at each face, not each pass.
export function plateFriction(
  s: Press,
  contacts: Contact[],
  piece: Compiled,
  state: PieceState,
  normal: Vec3,
  dt: number,
  gravity: number,
) {
  const center = add(state.position, rotate(state.rotation, piece.center))
  const tensor = spread(state.rotation, piece.inertia)
  const inertia = ([x, y, z]: Vec3): Vec3 => [
    tensor[0] * x + tensor[1] * y + tensor[2] * z,
    tensor[1] * x + tensor[3] * y + tensor[4] * z,
    tensor[2] * x + tensor[4] * y + tensor[5] * z,
  ]
  const zero: Vec3 = [0, 0, 0]
  let impulse = normal,
    twist = zero,
    spin = state.spin
  let velocity = add(add(state.velocity, [0, -gravity * dt, 0]), impulse, 1 / piece.mass)
  const rows = contacts.map(({ normal: n, force, depth }, i) => {
    const plate = s.ends[i]
    const arm = add(zero, n, Math.max(0, dot(n, add(plate.support, center, -1)) - depth))
    return {
      arm,
      n,
      limit: force * dt * plate.friction,
      velocity: add(zero, plate.travel, 1 / dt),
      load: zero,
    }
  })
  // A box rolling across a narrow gap can turn a wider diagonal into
  // the plates. Their common pressure can resist yaw at opposed corners.
  // A sphere has no such lever and remains free to roll.
  const [a, b] = contacts
  const lever = (i: number) => cross(add(s.ends[i].support, center, -1), contacts[i].normal)[1]
  const left = piece.body[0].shape.type === 'box' ? lever(0) : 0
  const right = left ? lever(1) : 0
  const arm = left * right > 0 ? left + right : 0
  const capacity = arm ? Math.abs(arm) * Math.min(a.force, b.force) * dt : 0
  const room = arm ? Math.max(0, s.limit - a.depth - b.depth) : 0
  let braking = 0
  for (let pass = 0; pass < 8; pass++) {
    let largest = 0
    for (const r of rows) {
      if (!r.limit) continue
      const rel = add(add(r.velocity, velocity, -1), cross(spin, r.arm), -1)
      const slip = add(rel, r.n, -dot(rel, r.n))
      const speed = length(...slip)
      if (speed < 1e-8) continue
      const torque = cross(r.arm, slip)
      const mobility = 1 / piece.mass + dot(torque, inertia(torque)) / (speed * speed)
      const trial = add(r.load, slip, 1 / mobility)
      const magnitude = length(...trial)
      const next = magnitude > r.limit ? add(zero, trial, r.limit / magnitude) : trial
      const delta = add(next, r.load, -1)
      const couple = cross(r.arm, delta)
      impulse = add(impulse, delta)
      twist = add(twist, couple)
      spin = add(spin, inertia(couple))
      velocity = add(velocity, delta, 1 / piece.mass)
      largest = Math.max(largest, dot(delta, delta))
      r.load = next
    }
    // The end spin may include shear from either face. If the resulting
    // turn exceeds the remaining stroke, solve a unilateral angular stop
    // with at most the moment of the pressure already on the two faces.
    if (capacity && (braking || spin[1] * arm * dt > room)) {
      const sign = Math.sign(arm)
      const next = Math.min(capacity, Math.max(0, braking + (sign * spin[1]) / tensor[3]))
      const delta = sign * (braking - next)
      braking = next
      const change: Vec3 = [0, delta, 0]
      spin = add(spin, inertia(change))
      twist = add(twist, change)
      largest = Math.max(largest, (delta * delta) / (arm * arm))
    }
    if (largest < 1e-18) break
  }
  return { impulse, twist, yawStop: braking > 0, reactions: rows.map((r) => opposite(r.load)) }
}
