import type { Section, StructuralMaterial } from '../../materials/structure'
import { add, cross, dot, type Vec3 } from '../rigid/math'
import { Beam, check, Joint, nodeIndex, unit, vector, zero } from './beam'
import { FrameMatrix } from './solve'

/** Rest position (m) and optional extra hardware mass (kg) and principal
 * inertia (kg m²) at the joint, aligned with the frame axes. */
export type FrameNode = {
  at: Vec3
  fixed?: boolean
  mass?: number
  inertia?: Vec3
}

export type BeamSpec = {
  /** Node indices. Local +X runs from a to b. */
  a: number
  b: number
  /** Project onto the cross-section to obtain local +Y. */
  up?: Vec3
  section: Section
  material: StructuralMaterial
  /** Ratio of the post-yield tangent to the original stiffness, (0, 1]. */
  hardening?: number
}

export type FrameSpec = {
  nodes: readonly FrameNode[]
  beams: readonly BeamSpec[]
  /** Rayleigh coefficients, s⁻¹ and s. Defaults are 3 and 0.0004. */
  massDamping?: number
  stiffnessDamping?: number
}

export type FrameLoad = {
  node: number
  force?: Vec3
  /** Metres from the node to the force application point, in frame axes. */
  offset?: Vec3
  /** Additional couple in N m, independent of the offset. */
  moment?: Vec3
}

/** Loads held over one tick. All components in the moving support frame.
 * Positive simulator yaw corresponds to rotation about -Y. */
export type FrameInput = {
  loads?: readonly FrameLoad[]
  /** m/s². Omitted vectors, including gravity, are zero. */
  gravity?: Vec3
  baseAcceleration?: Vec3
  /** Right-handed angular velocity and acceleration, rad/s and rad/s². */
  baseOmega?: Vec3
  baseAlpha?: Vec3
}

export type FrameState = {
  time: number
  nodes: {
    position: Vec3
    displacement: Vec3
    rotation: Vec3
    velocity: Vec3
    spin: Vec3
    /** At least one path to a fixed joint remains. */
    attached: boolean
  }[]
  beams: {
    /** Section stress estimate and historical maximum in Pa. */
    stress: number
    peakStress: number
    yielded: boolean
    broken: boolean
  }[]
  /** Energy relative to the supports in joules. */
  kinetic: number
  elastic: number
}

export type FrameSave = {
  definition: string
  time: number
  displacement: number[]
  velocity: number[]
  beams: { peakStress: number; set: number[] }[]
}

function triple(values: Float64Array, start: number): Vec3 {
  return [values[start], values[start + 1], values[start + 2]]
}

function pointSpeed(v: Float64Array, i: number, offset: Vec3) {
  return add(triple(v, i), cross(triple(v, i + 3), offset))
}

function apply(rhs: Float64Array, i: number, force: Vec3, moment: Vec3, scale: number) {
  for (let j = 0; j < 3; j++) {
    rhs[i + j] += scale * force[j]
    rhs[i + 3 + j] += scale * moment[j]
  }
}

/**
 * Small-displacement, rigid-jointed 3D beam frame. Six DOFs per node.
 * Keep forces, gravity and base kinematics in one coordinate system.
 * See docs/kickoff/frame.md for accuracy limits and contact coupling.
 */
export class FlexFrame {
  private readonly joints: Joint[]
  private readonly beams: Beam[]
  private readonly q: Float64Array
  private readonly v: Float64Array
  private readonly midpoint: Float64Array
  private readonly massDamping: number
  private readonly stiffnessDamping: number
  private readonly definition: string
  private matrix?: FrameMatrix
  private timestep = 0
  private time = 0

  constructor(spec: FrameSpec) {
    if (!spec.nodes.length || !spec.beams.length)
      throw new RangeError('Frame needs nodes and beams')
    this.massDamping = check(spec.massDamping ?? 3, 'massDamping', true)
    this.stiffnessDamping = check(spec.stiffnessDamping ?? 0.0004, 'stiffnessDamping', true)
    this.joints = spec.nodes.map((node) => new Joint(node))
    this.beams = spec.beams.map((b) => new Beam(b, this.joints))
    for (const j of this.joints) {
      if (j.fixed) continue
      check(j.mass, 'moving node mass')
      for (let k = 0; k < 3; k++) check(j.inertia[4 * k], 'moving node inertia')
    }
    this.q = new Float64Array(this.joints.length * 6)
    this.v = new Float64Array(this.q.length)
    this.midpoint = new Float64Array(this.q.length)
    this.definition = JSON.stringify([
      this.massDamping,
      this.stiffnessDamping,
      this.joints.map((j) => [j.at, j.fixed, j.mass, ...j.inertia]),
      spec.beams.map(({ a, b, up, material: m, section: s, hardening }) => [
        a,
        b,
        up,
        m.young,
        m.shear,
        m.density,
        m.yieldStress,
        m.ultimateStress,
        s.area,
        s.iy,
        s.iz,
        s.torsion,
        s.y,
        s.z,
        s.shape,
        s.torsionModulus,
        hardening ?? 0.05,
      ]),
    ])
    this.reconnect()
  }

  private reconnect() {
    this.matrix = undefined
    const links = this.joints.map((): number[] => [])
    for (const { a, b, broken } of this.beams) {
      if (broken) continue
      links[a].push(b)
      links[b].push(a)
    }
    const queue: number[] = []
    this.joints.forEach((joint, i) => {
      joint.attached = joint.fixed
      if (joint.fixed) queue.push(i)
    })
    for (const index of queue) {
      for (const other of links[index]) {
        if (this.joints[other].attached) continue
        this.joints[other].attached = true
        queue.push(other)
      }
    }
  }

  // A = M + h/2 C + h²/4 K. Constrained DOFs get an identity row with
  // zero right hand side. Detached pieces retain their mass and momentum.
  private factor(dt: number) {
    if (this.matrix && this.timestep === dt) return this.matrix
    let width = 6
    for (const { a, b, broken } of this.beams)
      if (!broken) width = Math.max(width, 6 * (1 + Math.abs(a - b)))
    const matrix = new FrameMatrix(this.q.length, width)
    this.joints.forEach(({ fixed, attached, mass, inertia }, n) => {
      const i = n * 6
      if (fixed) {
        for (let k = 0; k < 6; k++) matrix.add(i + k, i + k, 1)
        return
      }
      const scale = attached ? 1 + 0.5 * dt * this.massDamping : 1
      for (let j = 0; j < 3; j++) {
        matrix.add(i + j, i + j, mass * scale)
        for (let k = 0; k <= j; k++) matrix.add(i + 3 + j, i + 3 + k, inertia[j * 3 + k] * scale)
      }
    })
    const scale = dt * (0.5 * this.stiffnessDamping + 0.25 * dt)
    for (const beam of this.beams)
      if (!beam.broken) for (const mode of beam.modes) mode.assemble(matrix, scale)
    matrix.factor()
    this.matrix = matrix
    this.timestep = dt
    return matrix
  }

  // Solve A v_mid = M v + h/2 (F - f_elastic). Base-induced loads use
  // undeformed lever arms and the cross-section inertia at each joint.
  private predict(dt: number, input: FrameInput) {
    check(dt, 'dt')
    const g = vector(input.gravity ?? zero, 'gravity')
    const acceleration = vector(input.baseAcceleration ?? zero, 'baseAcceleration')
    const omega = vector(input.baseOmega ?? zero, 'baseOmega')
    const alpha = vector(input.baseAlpha ?? zero, 'baseAlpha')
    const body = add(g, acceleration, -1)
    const rhs = this.midpoint
    rhs.fill(0)
    const half = 0.5 * dt
    this.joints.forEach((joint, n) => {
      if (joint.fixed) return
      const i = 6 * n
      const { at, mass } = joint
      let force = add(body, cross(alpha, at), -1)
      force = add(force, cross(omega, cross(omega, at)), -1)
      const torque = add(joint.timesInertia(alpha), cross(omega, joint.timesInertia(omega)))
      const angular = joint.timesInertia(triple(this.v, i + 3))
      for (let k = 0; k < 3; k++) {
        rhs[i + k] = mass * (this.v[i + k] + half * force[k])
        rhs[i + 3 + k] = angular[k] - half * torque[k]
      }
    })
    for (const load of input.loads ?? []) {
      const n = nodeIndex(load.node, this.joints.length)
      const f = vector(load.force ?? zero, 'load.force')
      const r = vector(load.offset ?? zero, 'load.offset')
      const m = vector(load.moment ?? zero, 'load.moment')
      if (!this.joints[n].fixed) apply(rhs, 6 * n, f, add(m, cross(r, f)), half)
    }
    for (const beam of this.beams)
      if (!beam.broken) for (const mode of beam.modes) mode.subtract(rhs, half)
    const matrix = this.factor(dt)
    matrix.solve(rhs)
    return matrix
  }

  /** Probe one contact without advancing time. Add a normal force F to the
   * same inputs and the end point advances dt * freeSpeed + compliance * F
   * along the unit normal. inverseMass is the end speed change per N s. */
  contact(
    dt: number,
    point: { node: number; normal: Vec3; offset?: Vec3 },
    input: FrameInput = {},
  ) {
    const n = nodeIndex(point.node, this.joints.length)
    const i = 6 * n
    const joint = this.joints[n]
    const offset = vector(point.offset ?? zero, 'contact.offset')
    const normal = unit(vector(point.normal, 'contact.normal'), 'contact.normal')
    const matrix = this.predict(dt, input)
    const freeSpeed = dot(pointSpeed(this.midpoint, i, offset), normal)
    this.midpoint.fill(0)
    if (!joint.fixed) apply(this.midpoint, i, normal, cross(offset, normal), 1)
    matrix.solve(this.midpoint)
    const inverseMass = dot(pointSpeed(this.midpoint, i, offset), normal)
    return {
      position: add(add(joint.at, offset), pointSpeed(this.q, i, offset)),
      velocity: pointSpeed(this.v, i, offset),
      freeSpeed,
      inverseMass,
      compliance: 0.5 * dt * dt * inverseMass,
      attached: joint.attached,
    }
  }

  step(dt: number, input: FrameInput = {}): FrameState {
    this.predict(dt, input)
    for (let i = 0; i < this.q.length; i++) {
      this.q[i] += dt * this.midpoint[i]
      this.v[i] = 2 * this.midpoint[i] - this.v[i]
    }
    let fracture = false
    for (const beam of this.beams) if (beam.advance(this.q)) fracture = true
    if (fracture) this.reconnect()
    this.time += dt
    return this.state()
  }

  state(): FrameState {
    let kinetic = 0,
      elastic = 0
    const nodes = this.joints.map((joint, n) => {
      const i = 6 * n
      const displacement = triple(this.q, i),
        velocity = triple(this.v, i)
      const rotation = triple(this.q, i + 3),
        spin = triple(this.v, i + 3)
      kinetic += 0.5 * (joint.mass * dot(velocity, velocity) + dot(spin, joint.timesInertia(spin)))
      return {
        position: add(joint.at, displacement),
        displacement,
        rotation,
        velocity,
        spin,
        attached: joint.attached,
      }
    })
    const beams = this.beams.map((beam) => {
      elastic += beam.elastic
      const { stress, peakStress, broken, yielded } = beam
      return { stress, peakStress, yielded, broken }
    })
    return { time: this.time, nodes, beams, kinetic, elastic }
  }

  save(): FrameSave {
    return {
      definition: this.definition,
      time: this.time,
      displacement: [...this.q],
      velocity: [...this.v],
      beams: this.beams.map((b) => ({ peakStress: b.peakStress, set: b.modes.map((m) => m.set) })),
    }
  }

  restore(saved: FrameSave) {
    if (saved.definition !== this.definition)
      throw new RangeError('Checkpoint belongs to a different frame')
    check(saved.time, 'checkpoint.time', true)
    const valid = (v: number[], count: number) =>
      Array.isArray(v) && v.length === count && Array.from(v).every(Number.isFinite)
    if (
      !valid(saved.displacement, this.q.length) ||
      !valid(saved.velocity, this.v.length) ||
      !Array.isArray(saved.beams) ||
      saved.beams.length !== this.beams.length
    )
      throw new RangeError('Invalid frame checkpoint')
    for (let i = 0; i < this.q.length; i++)
      if (this.joints[Math.floor(i / 6)].fixed && (saved.displacement[i] || saved.velocity[i]))
        throw new RangeError('Fixed node moved in checkpoint')
    for (const beam of saved.beams) {
      check(beam.peakStress, 'checkpoint.peakStress', true)
      if (!valid(beam.set, 6)) throw new RangeError('Invalid checkpoint plastic deformation')
    }
    this.time = saved.time
    this.q.set(saved.displacement)
    this.v.set(saved.velocity)
    this.beams.forEach((beam, n) => {
      const data = saved.beams[n]
      beam.peakStress = data.peakStress
      beam.modes.forEach((mode, i) => (mode.set = data.set[i]))
      beam.measure(this.q)
    })
    this.reconnect()
  }
}
