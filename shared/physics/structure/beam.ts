import { add, cross, dot, type Vec3 } from '../rigid/math'
import type { BeamSpec, FrameNode } from './frame'
import type { FrameMatrix } from './solve'

export const zero: Vec3 = [0, 0, 0]

export function check(value: number, field: string, allowZero = false) {
  if (!Number.isFinite(value) || value < 0 || (!allowZero && value === 0))
    throw new RangeError(`${field} must be finite and ${allowZero ? 'nonnegative' : 'positive'}`)
  return value
}

export function vector(v: Vec3, field: string): Vec3 {
  if (
    !Array.isArray(v) ||
    v.length !== 3 ||
    !Number.isFinite(v[0]) ||
    !Number.isFinite(v[1]) ||
    !Number.isFinite(v[2])
  )
    throw new RangeError(`${field} must have three finite components`)
  return v
}

export function unit(v: Vec3, field: string): Vec3 {
  const n = check(Math.sqrt(dot(v, v)), field)
  return [v[0] / n, v[1] / n, v[2] / n]
}

export function nodeIndex(i: number, count: number) {
  if (!Number.isInteger(i) || i < 0 || i >= count) throw new RangeError('Unknown frame node')
  return i
}

/** Half of each incident beam plus any hardware attached at this joint. */
export class Joint {
  readonly at: Vec3
  readonly fixed: boolean
  readonly inertia = new Float64Array(9)
  mass: number
  attached = false

  constructor(node: FrameNode) {
    this.at = [...vector(node.at, 'node.at')]
    this.fixed = node.fixed ?? false
    if (typeof this.fixed !== 'boolean') throw new RangeError('node.fixed must be a boolean')
    this.mass = check(node.mass ?? 0, 'node.mass', true)
    const inertia = vector(node.inertia ?? zero, 'node.inertia')
    for (let i = 0; i < 3; i++) this.inertia[4 * i] = check(inertia[i], 'node.inertia', true)
  }

  // Add a principal moment in a possibly oblique direction, I = I0 e eᵀ.
  addInertia(axis: Vec3, moment: number) {
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) this.inertia[i * 3 + j] += moment * axis[i] * axis[j]
  }

  timesInertia(v: Vec3): Vec3 {
    const a = this.inertia
    return [
      a[0] * v[0] + a[1] * v[1] + a[2] * v[2],
      a[3] * v[0] + a[4] * v[1] + a[5] * v[2],
      a[6] * v[0] + a[7] * v[1] + a[8] * v[2],
    ]
  }
}

/** One independent deformation s = Bq. Its energy is k(s - set)²/2.
 * Keep just the nonzero free coefficients of B, in frame coordinates. */
class Mode {
  readonly indices: number[] = []
  readonly weights: number[] = []
  set = 0
  force = 0

  constructor(readonly stiffness: number) {
    check(stiffness, 'beam stiffness')
  }

  addVector(start: number, v: Vec3, scale: number) {
    for (let k = 0; k < 3; k++) {
      if (!v[k]) continue
      this.indices.push(start + k)
      this.weights.push(v[k] * scale)
    }
  }

  assemble(matrix: FrameMatrix, scale: number) {
    const { indices, weights } = this
    for (let i = 0; i < indices.length; i++)
      for (let j = 0; j <= i; j++) {
        const a = indices[i],
          b = indices[j]
        matrix.add(Math.max(a, b), Math.min(a, b), scale * this.stiffness * weights[i] * weights[j])
      }
  }

  subtract(rhs: Float64Array, scale: number) {
    const { indices, weights } = this
    for (let i = 0; i < indices.length; i++) rhs[indices[i]] -= scale * this.force * weights[i]
  }

  measure(q: Float64Array) {
    const { indices, weights } = this
    let strain = -this.set
    for (let i = 0; i < indices.length; i++) strain += weights[i] * q[indices[i]]
    this.force = strain * this.stiffness
    return 0.5 * strain * this.force
  }
}

export class Beam {
  readonly a: number
  readonly b: number
  readonly modes: Mode[]
  private readonly section
  private readonly yieldStress: number
  private readonly ultimateStress: number
  private readonly hardening: number
  peakStress = 0
  stress = 0
  elastic = 0

  constructor(spec: BeamSpec, joints: Joint[]) {
    const { material, section } = spec
    this.a = nodeIndex(spec.a, joints.length)
    this.b = nodeIndex(spec.b, joints.length)
    const a = joints[this.a],
      b = joints[this.b]
    const span = add(b.at, a.at, -1)
    const length = check(Math.sqrt(dot(span, span)), 'beam length')
    const x = unit(span, 'beam direction')
    const up = vector(spec.up ?? (Math.abs(x[1]) > 0.9999 ? [0, 0, 1] : [0, 1, 0]), 'beam.up')
    const transverse = cross(x, unit(up, 'beam.up'))
    // Exact collinearity can leave a tiny nonzero cross product after
    // normalization. Do not build a section basis from round-off.
    if (dot(transverse, transverse) < 1e-20)
      throw new RangeError('beam.up must not be parallel to the beam')
    const z = unit(transverse, 'beam.up transverse component')
    const y = cross(z, x)

    const e = check(material.young, 'material.young')
    const g = check(material.shear, 'material.shear')
    const rho = check(material.density, 'material.density')
    this.yieldStress = check(material.yieldStress, 'material.yieldStress')
    this.ultimateStress = check(material.ultimateStress, 'material.ultimateStress')
    if (this.ultimateStress < this.yieldStress)
      throw new RangeError('material.ultimateStress must be at least yieldStress')
    this.hardening = check(spec.hardening ?? 0.05, 'beam.hardening')
    if (this.hardening > 1) throw new RangeError('beam.hardening cannot exceed one')
    this.section = { ...section }
    for (const key of ['area', 'iy', 'iz', 'torsion', 'y', 'z'] as const)
      check(section[key], 'section.' + key)
    if (section.torsionModulus !== undefined)
      check(section.torsionModulus, 'section.torsionModulus')

    // Translational masses already account for the span. Only cross-section
    // inertia is left to add, including the polar moment for twist.
    const half = (rho * length) / 2
    for (const joint of [a, b]) {
      joint.mass += half * section.area
      joint.addInertia(x, half * (section.iy + section.iz))
      joint.addInertia(y, half * section.iy)
      joint.addInertia(z, half * section.iz)
    }

    // Euler–Bernoulli, diagonalized into six scalar modes. In each bending
    // plane use the end rotation difference and average relative to the chord.
    const mode = (
      k: number,
      translation: Vec3,
      scale: number,
      rotation: Vec3,
      ra: number,
      rb: number,
    ) => {
      const m = new Mode(k)
      if (!a.fixed) {
        m.addVector(6 * this.a, translation, -scale)
        m.addVector(6 * this.a + 3, rotation, ra)
      }
      if (!b.fixed) {
        m.addVector(6 * this.b, translation, scale)
        m.addVector(6 * this.b + 3, rotation, rb)
      }
      return m
    }
    const ky = (e * section.iy) / length,
      kz = (e * section.iz) / length
    this.modes = [
      mode((e * section.area) / length, x, 1, zero, 0, 0),
      mode((g * section.torsion) / length, zero, 0, x, -1, 1),
      mode(ky, zero, 0, y, -1, 1),
      mode(12 * ky, z, 1 / length, y, 0.5, 0.5),
      mode(kz, zero, 0, z, -1, 1),
      mode(12 * kz, y, -1 / length, z, 0.5, 0.5),
    ]
  }

  get broken() {
    return this.peakStress >= this.ultimateStress
  }

  get yielded() {
    return this.peakStress >= this.yieldStress
  }

  /** End moments are the derivatives of energy with respect to end angles.
   * For rectangular sections allow either sign at the four outer corners. */
  measure(q: Float64Array) {
    this.elastic = this.stress = 0
    if (this.broken) return
    for (const m of this.modes) this.elastic += m.measure(q)
    const [axial, twist, dy, ay, dz, az] = this.modes
    const s = this.section
    let bending = 0
    for (let sign = -1; sign <= 1; sign += 2) {
      const my = ((0.5 * ay.force + sign * dy.force) * s.z) / s.iy
      const mz = ((0.5 * az.force + sign * dz.force) * s.y) / s.iz
      bending = Math.max(
        bending,
        s.shape === 'round' ? Math.sqrt(my * my + mz * mz) : Math.abs(my) + Math.abs(mz),
      )
    }
    const sigma = Math.abs(axial.force) / s.area + bending
    const tau = twist.force / (s.torsionModulus ?? s.torsion / Math.max(s.y, s.z))
    this.stress = Math.sqrt(sigma * sigma + 3 * tau * tau)
  }

  /** Radial return in deformation space with isotropic hardening. The peak
   * carries the expanded elastic limit, so unloading cannot heal a bend. */
  advance(q: Float64Array) {
    if (this.broken) return false
    this.measure(q)
    const limit = Math.max(this.yieldStress, this.peakStress)
    if (this.stress > limit) {
      this.peakStress = limit + this.hardening * (this.stress - limit)
      const fraction = 1 - this.peakStress / this.stress
      for (const m of this.modes) m.set += (fraction * m.force) / m.stiffness
      this.measure(q)
    }
    this.peakStress = Math.max(this.peakStress, this.stress)
    if (this.broken) this.elastic = this.stress = 0
    return this.broken
  }
}
