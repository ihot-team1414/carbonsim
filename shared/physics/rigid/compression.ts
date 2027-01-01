// Normal compliance of one piece. All contacts share the same six strain
// components. Each also flattens a patch of cover and can depress a soft wheel.
// See docs/kickoff/compression.md for the plate convention and work balance.
import {
  add,
  conjugate,
  cos,
  cross,
  dot,
  identity,
  length,
  normalize,
  rotate,
  type Quat,
  type Vec3,
} from './math'

export type CompressionSpec = {
  /** Moving mass in kg. The host uses the same mass to integrate the force. */
  mass: number
  /** Undeformed radius, or ellipsoid half axes in body coordinates, m. */
  radius: number | Vec3
  /** Settled force per metre of TOTAL shortening between opposed plates. */
  stiffness: number
  /** Optional gauge Pa for a sphere. Supply the unpressurized stiffness above. */
  pressure?: number
  /** Normal loss coefficient in s/m. Zero removes rate damping. */
  damping?: number
  /** Retardation time of the shared strain, s. Zero for immediate recovery. */
  recovery?: number
  /** Lateral expansion per unit axial strain, 0 to 0.5. */
  bulge?: number
  /** Fraction of settled plate travel in the bulk, the remainder in the cover. */
  bulk?: number
}

export type CompressionBody = {
  position: Vec3
  velocity: Vec3
  rotation?: Quat
  spin?: Vec3
}

/** World coordinates. One plane per distinct physical patch. */
export type CompressionPlane = {
  id: string
  /** Any point on the unloaded plane. For a measured load use the contact point. */
  at: Vec3
  /** Out of the piece, toward the plane, as in Contact. */
  normal: Vec3
  /** Surface velocity at the patch, m/s. */
  velocity?: Vec3
  /** Optional radial stiffness of the opposing wheel or pad in N/m. */
  stiffness?: number
  /** Replace the local cover spring for a narrow tool, N/m. */
  skinStiffness?: number
  /** A rest surface point on the piece for a custom shape, in world coordinates. */
  support?: Vec3
  /** Measured footprint in m², e.g. for a rectangular pad. */
  area?: number
  /** Prescribe an existing load in N instead of solving for the reaction. */
  load?: number
}

export type CompressionPatch = {
  id: string
  at: Vec3
  normal: Vec3
  /** Piece shortening at this point, local flattening and wheel travel, m. */
  depth: number
  surfaceDepth: number
  planeDepth: number
  /** Footprint area in m² and radius of an equal-area disk in m. */
  area: number
  radius: number
  /** Compressive normal force in N and the two forces at the same point. */
  force: number
  onBody: Vec3
  reaction: Vec3
}

// Symmetric tensor components in the order xx, xy, xz, yy, yz, zz.
type Tensor = [number, number, number, number, number, number]
type Face = {
  normal: Vec3
  offset: number
  /** Explicit finite footprint, equivalent disk with a rounded shoulder. */
  pad?: { center: Vec3; radius: number; depth: number }
}

export type CompressionShape = {
  /** Positive in compression. Apply (I - strain) in the piece frame. */
  strain: Readonly<Tensor>
  /** Volume ratio of the affine part, before flattening individual patches. */
  bulkVolumeRatio: number
  /** Local clipping planes, optionally limited to a finite pad. */
  faces: readonly Face[]
}

export type CompressionState = {
  /** Net force, N, and moment about body.position, N m, in world coordinates. */
  force: Vec3
  torque: Vec3
  patches: CompressionPatch[]
  shape: CompressionShape
  /** Current stored energy, including any series springs, and loss this step, J. */
  elastic: number
  dissipated: number
}

/** Rigid solvers commonly report normal impulse divided by the tick duration.
 *  Optional ids help associate nearby patches belonging to different surfaces. */
export type CompressionReading = {
  normal: Vec3
  force: number
  id?: string
  /** World point on the undeformed piece, as in a rigid Contact. */
  at?: Vec3
  /** Measured footprint, m², if this reading represents a finite pad. */
  area?: number
}
type ReadingFrame = { age: number; dt: number; readings: CompressionReading[] }
export type SavedCompression = {
  memory: Readonly<Tensor>
  shape: CompressionShape
  history: readonly ReadingFrame[]
}

const zero: Vec3 = [0, 0, 0]
const empty = (): Tensor => [0, 0, 0, 0, 0, 0]
const scale = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s]
const product = (v: Vec3, u: Vec3): Vec3 => [v[0] * u[0], v[1] * u[1], v[2] * u[2]]

function positive(value: number, name: string, allowZero = false) {
  if (!Number.isFinite(value) || (allowZero ? value < 0 : value <= 0))
    throw new RangeError(`Invalid ${name}`)
  return value
}
function check(v: readonly number[], size: number, name: string) {
  if (v.length !== size) throw new RangeError(`Invalid ${name}`)
  for (const x of v) if (!Number.isFinite(x)) throw new RangeError(`Invalid ${name}`)
}
function unit(n: Vec3) {
  check(n, 3, 'normal')
  return scale(n, 1 / positive(length(...n), 'normal'))
}
function orientation(q: Quat = identity) {
  check(q, 4, 'rotation')
  if (Math.abs(q[0] ** 2 + q[1] ** 2 + q[2] ** 2 + q[3] ** 2 - 1) > 1e-4)
    throw new RangeError('Expected a unit rotation')
  return normalize(q)
}
function compareVector(a: Vec3, b: Vec3) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}
function compareReadings(a: CompressionReading, b: CompressionReading) {
  const first = a.id ?? '',
    second = b.id ?? ''
  if (first !== second) return first < second ? -1 : 1
  return (
    compareVector(a.normal, b.normal) ||
    compareVector(a.at ?? zero, b.at ?? zero) ||
    a.force - b.force ||
    (a.area ?? 0) - (b.area ?? 0)
  )
}

function accumulate(a: Tensor, b: Readonly<Tensor>, scale: number) {
  for (let i = 0; i < 6; i++) a[i] += scale * b[i]
  return a
}
function inner(a: Tensor, b: Tensor) {
  return a[0] * b[0] + a[3] * b[3] + a[5] * b[5] + 2 * (a[1] * b[1] + a[2] * b[2] + a[4] * b[4])
}
// n · E r = E : sym(n ⊗ r). This duality makes cross-patch compliance reciprocal.
function mode([a, b, c]: Vec3, [x, y, z]: Vec3): Tensor {
  return [a * x, (a * y + b * x) / 2, (a * z + c * x) / 2, b * y, (b * z + c * y) / 2, c * z]
}
// Isotropic compliance. The deviatoric and spherical eigenvalues are
// 1 + nu and 1 - 2 nu, both nonnegative even at the incompressible limit.
function response(m: Tensor, nu: number): Tensor {
  const trace = nu * (m[0] + m[3] + m[5])
  const out = accumulate(empty(), m, 1 + nu)
  out[0] -= trace
  out[3] -= trace
  out[5] -= trace
  return out
}
function affine([a, b, c, d, e, f]: Readonly<Tensor>, [x, y, z]: Vec3): Vec3 {
  return [(1 - a) * x - b * y - c * z, (1 - d) * y - b * x - e * z, (1 - f) * z - c * x - e * y]
}
function volume([a, b, c, d, e, f]: Tensor) {
  return (1 - a) * ((1 - d) * (1 - f) - e * e) - b * b * (1 - f) - c * c * (1 - d) - 2 * b * c * e
}

/** Deform a rest vertex. Depress finite pads along their own normals, then
 *  clip radially against all broad planes at once, including oblique corners. */
export function deformPoint(shape: CompressionShape, local: Vec3): Vec3 {
  let point = affine(shape.strain, local)
  for (const { normal, pad } of shape.faces) {
    if (!pad) continue
    const delta = add(point, pad.center, -1)
    const depth = dot(delta, normal)
    if (depth <= 0) continue
    const radial = Math.sqrt(Math.max(0, dot(delta, delta) - depth * depth))
    // Blend the cover back into its free surface over one indentation depth.
    const u = Math.max(0, radial - pad.radius) / pad.depth
    if (u < 1) point = add(point, normal, -depth * (1 - u * u * (3 - 2 * u)))
  }
  let fraction = 1
  for (const { normal, offset, pad } of shape.faces) {
    if (pad) continue
    const distance = dot(normal, point)
    if (distance > offset && distance > 0) fraction = Math.min(fraction, offset / distance)
  }
  return fraction === 1 ? point : scale(point, fraction)
}

type Row = {
  plane: CompressionPlane
  normal: Vec3
  local: Vec3
  arm: Vec3
  mode: Tensor
  response: Tensor
  overlap: number
  cover: number
  wheel: number
  load: number
}

// Only patches in compression enter this positive definite system. The cover
// adds a strictly positive diagonal, even for opposed or coincident normals.
function loaded(active: Row[], compliance: number) {
  const lower: number[][] = []
  const loads: number[] = []
  for (let i = 0; i < active.length; i++) {
    const row = active[i]
    let rhs = row.overlap
    const l: number[] = []
    for (let j = 0; j < i; j++) {
      let entry = compliance * inner(row.mode, active[j].response)
      for (let k = 0; k < j; k++) entry -= l[k] * lower[j][k]
      l[j] = entry / lower[j][j]
      rhs -= l[j] * loads[j]
    }
    let diagonal = row.cover + row.wheel + compliance * inner(row.mode, row.response)
    for (const value of l) diagonal -= value * value
    l[i] = Math.sqrt(positive(diagonal, 'contact compliance'))
    lower.push(l)
    loads.push(rhs / l[i])
  }
  for (let i = active.length - 1; i >= 0; i--) {
    for (let j = i + 1; j < active.length; j++) loads[i] -= lower[j][i] * loads[j]
    loads[i] /= lower[i][i]
  }
  return loads
}

// Active-set solve in force space. Add the most penetrated plane and, if a
// reaction would turn tensile, move only until the first such patch lets go.
function solve(rows: Row[], compliance: number) {
  const fixed = empty()
  for (const r of rows) if (r.load) accumulate(fixed, r.mode, r.load)
  for (const r of rows) r.overlap -= compliance * inner(fixed, r.response)
  const active: Row[] = []
  for (let pass = 0; pass <= 8 * rows.length * rows.length; pass++) {
    const stress = empty()
    for (const r of active) accumulate(stress, r.mode, r.load)
    let next: Row | undefined
    let worst = 1e-12 // m
    for (const r of rows) {
      if (r.plane.load !== undefined || r.load > 0) continue
      const gap = r.overlap - compliance * inner(stress, r.response)
      if (gap > worst) {
        worst = gap
        next = r
      }
    }
    if (!next) return accumulate(stress, fixed, 1)
    active.push(next)
    while (active.length) {
      const target = loaded(active, compliance)
      let fraction = 1,
        leave = -1
      for (let i = 0; i < active.length; i++) {
        if (target[i] > 0) continue
        const from = active[i].load
        const hit = from === 0 ? 0 : from / (from - target[i])
        if (hit <= fraction) {
          fraction = hit
          leave = i
        }
      }
      if (leave < 0) {
        for (let i = 0; i < active.length; i++) active[i].load = target[i]
        break
      }
      for (let i = 0; i < active.length; i++) {
        const r = active[i]
        r.load = Math.max(0, r.load + fraction * (target[i] - r.load))
      }
      active[leave].load = 0
      active.splice(leave, 1)
    }
  }
  throw new RangeError('Contact set failed to converge')
}

// A rigid collision may deliver a whole impact in a single tick. Spread each
// reading over one half-period of the corresponding single-contact spring.
// Integrating the half-sine over the actual time interval preserves a steady
// load and, at fixed dt, the full impulse even if the period spans half a tick.
function spread(history: ReadingFrame[], omega: number): CompressionPlane[] {
  const patches: { reading: CompressionReading; load: number; last: ReadingFrame }[] = []
  for (const frame of history) {
    const start = Math.max(0, frame.age - frame.dt)
    const weight = (cos(omega * start) - cos(Math.min(Math.PI, omega * frame.age))) / 2
    if (weight <= 0) continue
    for (const reading of frame.readings) {
      const load = weight * reading.force
      if (!load) continue
      // Use the newest location of a rolling patch. Never combine adjacent
      // contacts in the same tick, or opposing surfaces across ticks.
      let near: (typeof patches)[number] | undefined
      let best = 0.9
      for (const p of patches) {
        if (p.last === frame || p.reading.id !== reading.id) continue
        const similarity = dot(p.reading.normal, reading.normal)
        if (similarity > best) {
          best = similarity
          near = p
        }
      }
      if (near) {
        near.load += load
        near.last = frame
      } else patches.push({ reading, load, last: frame })
    }
  }
  return patches.map(({ reading, load }, i) => ({
    id: String(i),
    at: zero,
    normal: reading.normal,
    support: reading.at,
    area: reading.area,
    load,
  }))
}

/** A strain history belongs to one physical piece, including while airborne.
 *  The host integrates the returned forces and handles tangential contact. */
export class Compression {
  readonly mass: number
  /** Whole-piece rate after any pressure contribution, N/m. */
  readonly stiffness: number
  /** Suggested maximum free-body integration step for one nominal patch, s. */
  readonly recommendedStep: number
  private readonly axes: Vec3
  private readonly radius: number
  private readonly damping: number
  private readonly recovery: number
  private readonly delayed: number
  private readonly nu: number
  private readonly bulk: number
  private readonly cover: number
  private memory = empty()
  private history: readonly ReadingFrame[] = []
  private shape: CompressionShape = { strain: empty(), bulkVolumeRatio: 1, faces: [] }

  constructor(spec: CompressionSpec) {
    this.mass = positive(spec.mass, 'mass')
    const r = spec.radius
    this.axes = typeof r === 'number' ? [r, r, r] : [...r]
    check(this.axes, 3, 'radius')
    for (const a of this.axes) positive(a, 'radius')
    this.radius = (this.axes[0] + this.axes[1] + this.axes[2]) / 3
    const pressure = positive(spec.pressure ?? 0, 'pressure', true)
    if (pressure && this.axes.some((a) => a !== this.axes[0]))
      throw new RangeError('Gauge pressure requires a spherical piece')
    // A shallow cap of depth d presents area ~2πRd on EACH of two plates.
    const wall = positive(spec.stiffness, 'stiffness', pressure > 0)
    this.stiffness = positive(wall + Math.PI * this.radius * pressure, 'effective stiffness')
    this.damping = positive(spec.damping ?? 0.25, 'damping', true)
    this.recovery = positive(spec.recovery ?? 0.03, 'recovery', true)
    this.delayed = this.recovery ? 0.35 : 0
    this.nu = positive(spec.bulge ?? 0.35, 'bulge', true)
    const share = positive(spec.bulk ?? 0.5, 'bulk', true)
    if (this.nu > 0.5 || share >= 1) throw new RangeError('Expected bulge ≤ 0.5 and bulk < 1')
    this.bulk = share / 4 / this.stiffness
    this.cover = (1 - share) / 2 / this.stiffness
    this.recommendedStep = positive(0.15 * Math.sqrt(this.mass * this.cover), 'contact timescale')
  }

  save(): SavedCompression {
    return structuredClone({ memory: this.memory, shape: this.shape, history: this.history })
  }

  restore(saved: SavedCompression) {
    check(saved.memory, 6, 'memory')
    check(saved.shape.strain, 6, 'strain')
    positive(saved.shape.bulkVolumeRatio, 'bulk volume', true)
    for (const face of saved.shape.faces) {
      unit(face.normal)
      positive(face.offset, 'offset', true)
      if (face.pad) {
        check(face.pad.center, 3, 'pad center')
        positive(face.pad.radius, 'pad radius')
        positive(face.pad.depth, 'pad depth')
      }
    }
    for (const { age, dt, readings } of saved.history) {
      positive(dt, 'reading interval')
      if (!Number.isFinite(age) || age < dt) throw new RangeError('Invalid reading age')
      for (const r of readings) {
        unit(r.normal)
        if (r.at) check(r.at, 3, 'reading position')
        if (r.area !== undefined) positive(r.area, 'area')
        positive(r.force, 'reading', true)
      }
    }
    this.memory = [...saved.memory]
    this.shape = structuredClone(saved.shape)
    this.history = structuredClone(saved.history)
  }

  /** View an existing rigid solution, for instance world.contacts(id).
   *  Once per simulation step, instead of step(). No force to apply again. */
  observe(
    dt: number,
    body: CompressionBody,
    contacts: readonly CompressionReading[],
  ): CompressionShape {
    positive(dt, 'dt')
    check(body.position, 3, 'position')
    const inverse = conjugate(orientation(body.rotation))
    const omega = 1 / Math.sqrt(this.mass * (this.cover + (1 - this.delayed) * this.bulk))
    const history: ReadingFrame[] = []
    if (contacts.length) {
      const readings = contacts.map(({ id, normal, force, at, area }) => {
        if (at) check(at, 3, 'reading position')
        if (area !== undefined) positive(area, 'area')
        return {
          id,
          normal: rotate(inverse, unit(normal)),
          force: positive(force, 'reading', true),
          at: at && rotate(inverse, add(at, body.position, -1)),
          area,
        }
      })
      history.push({ age: dt, dt, readings: readings.sort(compareReadings) })
    }
    for (const frame of this.history) {
      const age = frame.age + dt
      if (age - frame.dt < Math.PI / omega) history.push({ ...frame, age })
    }
    const local = { position: zero, velocity: zero }
    const { shape } = this.step(dt, local, spread(history, omega))
    this.history = history
    return shape
  }

  /** Evaluate one simultaneous set of normal loads and advance the material
   *  history by dt seconds. The caller owns the rigid pose and velocities. */
  step(dt: number, body: CompressionBody, planes: readonly CompressionPlane[]): CompressionState {
    positive(dt, 'dt')
    check(body.position, 3, 'position')
    check(body.velocity, 3, 'velocity')
    const spin = body.spin ?? zero
    check(spin, 3, 'spin')
    const rotation = orientation(body.rotation)
    const inverse = conjugate(rotation)

    // A retarded spring in series with the instantaneous bulk response.
    // Backward Euler on the internal variable is unconditionally dissipative.
    const { delayed } = this
    const keep = this.recovery / (this.recovery + dt)
    const carried = delayed * keep
    const rows: Row[] = []
    const sorted = [...planes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    for (const plane of sorted) {
      if (!plane.id || rows.at(-1)?.plane.id === plane.id)
        throw new RangeError('Expected unique patch ids')
      check(plane.at, 3, 'at')
      if (plane.velocity) check(plane.velocity, 3, 'velocity')
      if (plane.support) check(plane.support, 3, 'support')
      if (plane.area !== undefined) positive(plane.area, 'area')
      const normal = unit(plane.normal)
      const local = rotate(inverse, normal)
      const radial = product(this.axes, local)
      const arm = plane.support
        ? rotate(inverse, add(plane.support, body.position, -1))
        : scale(product(this.axes, radial), 1 / length(...radial))
      const m = mode(local, scale(arm, 1 / this.radius))
      const compliance = response(m, this.nu)
      const distance = dot(add(plane.at, body.position, -1), normal)
      rows.push({
        plane,
        normal,
        local,
        arm,
        mode: m,
        response: compliance,
        overlap: dot(local, arm) - distance - this.bulk * carried * inner(this.memory, compliance),
        cover:
          plane.skinStiffness === undefined
            ? this.cover
            : 1 / positive(plane.skinStiffness, 'skinStiffness'),
        wheel: plane.stiffness === undefined ? 0 : 1 / positive(plane.stiffness, 'stiffness'),
        load: plane.load === undefined ? 0 : positive(plane.load, 'load', true),
      })
    }

    const stress = solve(rows, this.bulk * (1 - carried))
    const memory = accumulate(accumulate(empty(), this.memory, keep), stress, 1 - keep)
    const effective = accumulate(accumulate(empty(), stress, 1 - delayed), memory, delayed)
    const strain = accumulate(empty(), response(effective, this.nu), this.bulk / this.radius)
    const bulkVolumeRatio = Math.max(0, volume(strain))
    const energy = (m: Tensor) => this.bulk * Math.max(0, inner(m, response(m, this.nu)))
    let elastic = 0.5 * ((1 - delayed) * energy(stress) + delayed * energy(memory))
    const change = accumulate([...memory], this.memory, -1)
    let dissipated = ((delayed * this.recovery) / dt) * energy(change)
    const faces: Face[] = []
    const patches: CompressionPatch[] = []
    let force = zero,
      torque = zero
    for (const { plane, load, cover, wheel, local, normal, arm } of rows) {
      if (!load) continue
      const surfaceDepth = load * cover
      const planeDepth = load * wheel
      const pressed = affine(strain, arm)
      const offset = dot(pressed, local) - surfaceDepth
      // For a smooth ellipsoid the rest support moves as the normal turns.
      // Its derivative supplies the extra moment arm for work under rotation.
      let center = add(pressed, local, -surfaceDepth)
      const projected = product(this.axes, affine(strain, local))
      if (!plane.support) {
        const tangent = add(product(this.axes, projected), arm, -dot(local, pressed))
        center = add(center, tangent, 1 / dot(local, arm))
      }
      const at = plane.load === undefined ? add(body.position, rotate(rotation, center)) : plane.at
      const lever = add(at, body.position, -1)
      const velocity = add(body.velocity, cross(spin, lever))
      const speed = dot(add(velocity, plane.velocity ?? zero, -1), normal)
      // Bounded Hunt-Crossley damping, opposing relative motion at any speed.
      const rate = this.damping * speed
      const loss = plane.load === undefined ? load * (rate / (1 + Math.abs(rate))) : 0
      const magnitude = load + loss
      elastic += 0.5 * load * (surfaceDepth + planeDepth)
      dissipated += loss * speed * dt
      const onBody = scale(normal, -magnitude)
      force = add(force, onBody)
      torque = add(torque, cross(lever, onBody))

      // Slice the affine ellipsoid by the loaded plane. The map from a unit
      // ball changes cross-sectional area by det(A) / |Aᵀ n|.
      const h = length(...projected)
      const [x, y, z] = this.axes
      const area =
        plane.area ??
        (h > 0
          ? ((Math.PI * x * y * z * bulkVolumeRatio) / h) *
            Math.max(0, 1 - (Math.max(0, offset) / h) ** 2)
          : 0)
      const radius = Math.sqrt(area / Math.PI)
      const face: Face = { normal: local, offset: Math.max(0, offset) }
      if (plane.area !== undefined) face.pad = { center, radius, depth: surfaceDepth }
      faces.push(face)
      patches.push({
        id: plane.id,
        at,
        normal,
        depth: Math.max(0, dot(arm, local) - offset),
        surfaceDepth,
        planeDepth,
        area,
        radius,
        force: magnitude,
        onBody,
        reaction: scale(normal, magnitude),
      })
    }
    if (!Number.isFinite(elastic + dissipated)) throw new RangeError('Nonfinite compression energy')
    this.memory = memory
    this.history = []
    this.shape = { strain, bulkVolumeRatio, faces }
    return { force, torque, patches, shape: this.shape, elastic, dissipated }
  }
}
