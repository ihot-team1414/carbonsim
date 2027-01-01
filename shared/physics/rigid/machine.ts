// A whole robot as one mechanical system: a free chassis carrying real link
// masses on joints that only their motors can move. Nothing here sets a height,
// a speed or an angle. Forces and torques go in and accelerations come out, so
// an arm that swings pushes the chassis back and a heavy load slows its motor.
import { drivenJoints, type Axes, type LinkFlex, type RobotSpec } from '../../robot'
import type { Transmission } from '../powertrain'
import { motors } from '../powertrain'
import {
  add,
  clamp,
  conjugate,
  cross,
  dot,
  identity,
  multiply,
  normalize,
  rotate,
  turn,
  type Pose,
  type Quat,
  type Vec3,
} from './math'

const zero: Vec3 = [0, 0, 0]
const unit: readonly Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

/** Gearbox and drum between a motor and the joint it moves. */
export type JointMotor = Transmission & {
  /** Required for a slide. Effective drum or sprocket radius, m. */
  drumRadius?: number
  /** Cable travel per unit of joint travel. Defaults to 1. */
  reeving?: number
  /** Rotor inertia of one motor, kg m². It is felt through the ratio squared. */
  rotor?: number
}

/** Electrical limits of one joint, referred to its own travel. */
export type Actuator = {
  /** N or N m per ampere, over all of its motors and before gearbox losses. */
  gain: number
  /** Volts of back EMF per m/s or rad/s. */
  back: number
  ohms: number
  /** Current that one motor spends on turning itself. */
  idle: number
  amps: number
  volts: number
  efficiency: number
  /** Rotor inertia at the joint, kg or kg m². */
  inertia: number
  /** Motors sharing the load, each drawing the same current. */
  count: number
}

// Estimated rotor inertia of a brushless FRC motor. Vendors rarely publish it,
// but through a deep reduction it can outweigh the part it moves.
const rotorInertia = 5e-5 // kg m²

export function actuator(motor: JointMotor, slides: boolean): Actuator {
  const { ratio, efficiency, count = 1, currentLimit, voltageLimit = 12 } = motor
  const { drumRadius, reeving = 1, rotor = rotorInertia } = motor
  const curve = typeof motor.motor === 'string' ? motors[motor.motor] : motor.motor
  if (slides && !(drumRadius && drumRadius > 0)) throw new RangeError('A slide needs a drumRadius')
  const turns = slides ? (ratio * reeving) / drumRadius! : ratio
  const ohms = 12 / curve.amps
  const free = (curve.rpm * Math.PI) / 30
  return {
    gain: (curve.stall / (curve.amps - curve.idle)) * turns * count,
    back: ((12 - curve.idle * ohms) / free) * turns,
    ohms,
    idle: curve.idle,
    amps: currentLimit ?? curve.amps,
    volts: voltageLimit,
    efficiency,
    inertia: rotor * count * turns * turns,
    count,
  }
}

/** Winding current when its controller asks for `wanted` at this speed.
 * The current limit, the voltage left to it and back EMF all hold it back. */
export function windingAmps(a: Actuator, speed: number, wanted: number, bus = 12) {
  const volts = Math.min(a.volts, bus)
  const emf = a.back * speed
  const amps = clamp(wanted / (a.gain * a.efficiency) + idling(a, speed), -a.amps, a.amps)
  return (clamp(amps * a.ohms + emf, -volts, volts) - emf) / a.ohms
}
/** What that current does at the joint. The gearbox takes its share of driving
 * power and helps to hold a load that drives it backwards. */
export function shaftEffort(a: Actuator, speed: number, amps: number) {
  const shaft = (amps - idling(a, speed)) * a.gain
  // Blend across standstill, where the friction can act either way.
  const forward = clamp((shaft < 0 ? -speed : speed) / 0.01, -1, 1)
  return shaft * (1 - (1 - a.efficiency) * forward)
}
const idling = (a: Actuator, speed: number) => a.idle * clamp(speed / 0.01, -1, 1)
export function deliver(a: Actuator, speed: number, wanted: number, bus = 12) {
  const amps = windingAmps(a, speed, wanted, bus)
  return { effort: shaftEffort(a, speed, amps), amps, volts: amps * a.ohms + a.back * speed }
}

// Estimates for the hard stop at either end of a joint: a rubber bumper on a
// slide, and the same bumper about 10 cm out on an arm.
const slideStop = 400000 // N/m
const turnStop = 4000 // N m/rad
const stopLoss = 0.35 // damping ratio against the mass that the joint carries

// A sprung mount may ring this fast against its travel stop, by substep.
const mountStop = 0.35
const mountLoss = 0.5

type Joint = {
  /** Frames that it joins, as indices into the poses. */
  parent: number
  own: number
  slides: boolean
  axis: Vec3
  origin: Vec3
  source: number
  ratio: number
  offset: number
}
/** `turned` takes the principal axes of its inertia to those of its link. */
export type Mass = { link: number; mass: number; at: Vec3; inertia?: Vec3; turned?: Quat }
/** Three slides and three small turns between a joint and its sprung link. */
type Mount = {
  spec: LinkFlex
  link: number
  first: number
  stiffness: Vec3
  damping: Vec3
  angular: [Vec3, Vec3]
  /** Least mass and inertia that the springs have to move, kg and kg m². */
  light: [number, number]
}
const axial = (a: Axes): Vec3 => (typeof a === 'number' ? [a, a, a] : a)

/** Link poses and velocity Jacobians in chassis axes. */
export type Frame = {
  /** Every link, then the frames within sprung mounts. */
  poses: Pose[]
  /** Axis of each joint. */
  axes: Vec3[]
  /** Motion of each frame's origin, and its turn, per unit of each coordinate
   * beyond the chassis. Three numbers per coordinate, frame by frame. */
  linear: Float64Array
  angular: Float64Array
}

export type MachineState = Pose & {
  /** World velocity of the chassis origin, m/s, and angular velocity, rad/s. */
  velocity: Vec3
  spin: Vec3
  /** Driven joints in pose order, then six per sprung mount. */
  q: number[]
  speed: number[]
}

/** Force in N at a point of a link, both in chassis axes, with an optional couple. */
export type LinkForce = { link: number; at: Vec3; force: Vec3; torque?: Vec3 }

export class Machine {
  readonly links: string[]
  readonly driven: ReturnType<typeof drivenJoints>
  /** Driven joints, and six more for each sprung mount. */
  readonly count: number
  /** Six for the chassis, then the rest. */
  readonly size: number
  readonly mounts: readonly Mount[]
  /** Whether each link hangs from a sprung mount. */
  readonly sprung: readonly boolean[]
  private readonly joints: Joint[]
  private readonly frames: number
  private readonly masses: Mass[]
  /** Mass or inertia that each driven joint moves near the middle of its travel. */
  readonly heft: number[]
  constructor(
    readonly spec: RobotSpec,
    /** Rotor inertia at each driven joint. */
    private readonly rotors: readonly number[] = [],
  ) {
    this.links = ['base', ...spec.joints.map((j) => j.id)]
    this.driven = drivenJoints(spec)
    const sprung = (spec.flex ?? []).map((flex, i): Mount => ({
      spec: flex,
      link: this.links.indexOf(flex.link),
      first: this.driven.length + 6 * i,
      stiffness: axial(flex.stiffness),
      damping: axial(flex.damping),
      angular: [axial(flex.angularStiffness), axial(flex.angularDamping)],
      light: [flex.mass, Math.min(...axial(flex.inertia))],
    }))
    this.mounts = sprung
    this.count = this.driven.length + 6 * sprung.length
    this.size = 6 + this.count
    const cells = 3 * this.size
    this.scratch = { v: new Float64Array(cells), w: new Float64Array(cells) }
    const index = new Map(this.links.map((id, i) => [id, i]))
    const sources = new Map<string, { source: number; ratio: number; offset: number }>()
    let spare = this.links.length
    this.joints = spec.joints.flatMap((j, n) => {
      const { joint, ratio = 1, offset = 0 } = j.follows ?? {}
      const lead = joint === undefined ? undefined : sources.get(joint)!
      const own = lead
        ? { source: lead.source, ratio: lead.ratio * ratio, offset: lead.offset * ratio + offset }
        : { source: this.driven.findIndex((d) => d.id === j.id), ratio: 1, offset: 0 }
      sources.set(j.id, own)
      const hung = {
        parent: index.get(j.parent ?? 'base')!,
        own: n + 1,
        slides: j.type === 'prismatic',
        axis: j.axis,
        origin: j.origin,
        ...own,
      }
      const mount = sprung.find((m) => m.link === n + 1)
      if (!mount) return [hung]
      // The link hangs from its joint on three springs and three torsion springs.
      const chain: Joint[] = [{ ...hung, own: spare }]
      for (let k = 0; k < 6; k++) {
        const parent = spare++
        chain.push({
          parent,
          own: k < 5 ? spare : n + 1,
          slides: k < 3,
          axis: unit[k % 3],
          origin: zero,
          source: mount.first + k,
          ratio: 1,
          offset: 0,
        })
      }
      return chain
    })
    this.frames = spare
    const hung: boolean[] = [false]
    spec.joints.forEach((j, n) =>
      hung.push(hung[index.get(j.parent ?? 'base')!] || sprung.some((m) => m.link === n + 1)),
    )
    this.sprung = hung
    const { balance, mass, half, halfLength = half } = spec
    const moving = (balance?.moving ?? []).map(({ link, mass, at }) => ({
      link: index.get(link)!,
      mass,
      at,
    }))
    const fixed = mass - moving.reduce((sum, m) => sum + m.mass, 0)
    if (!(fixed > 0)) throw new RangeError('Moving links outweigh the robot')
    // The frame, battery and electronics as a box, as in the balance model.
    const tall = (balance?.height ?? 0.6) / 2
    const k = fixed / 3
    this.masses = [
      {
        link: 0,
        mass: fixed,
        at: balance?.base ?? [0, 0.26, 0],
        inertia: [
          k * (half ** 2 + tall ** 2),
          k * (halfLength ** 2 + half ** 2),
          k * (halfLength ** 2 + tall ** 2),
        ],
      },
      ...moving.flatMap((m) => this.sprungMass(m, moving)),
    ]
    const middle = this.frame(this.driven.map((j) => (j.min + j.max) / 2))
    this.heft = this.driven.map((_, i) =>
      this.masses.reduce((sum, { link, mass, at }) => {
        const { position, rotation } = middle.poses[link]
        const lever = this.leverage(middle, link, add(position, rotate(rotation, at)))[i]
        return sum + mass * dot(lever, lever)
      }, this.rotors[i] ?? 0),
    )
  }

  /** A sprung link rides on its mount. A tenth of it, for the bracket that holds
   * the mount, stays on the joint. What the link carries is listed on its own. */
  private sprungMass(m: Mass, all: readonly Mass[]): Mass[] {
    const mount = this.mounts.find(({ link }) => link === m.link)
    if (!mount) return [m]
    const { spec, link } = mount
    const above = this.joints.find((j) => j.source === mount.first)!.parent
    const bracket = { link: above, mass: 0.1 * m.mass, at: m.at }
    const part = { link, mass: 0.9 * m.mass, at: m.at }
    const same = all.filter((other) => other.link === link)
    if (m !== same[0]) return [bracket, part]
    // The listed inertia is about the mount and counts all that it carries. A
    // plain bar hung by its end has a quarter of that about its own middle.
    const own = same.reduce((sum, other) => sum + 0.9 * other.mass, 0)
    const share = Math.min(1, own / spec.mass)
    const [x, y, z] = spec.center
    const offset = [y * y + z * z, x * x + z * z, x * x + y * y]
    const [a, b, c] = axial(spec.inertia).map(
      (i, k) => share * Math.max(i / 4, i - spec.mass * offset[k]),
    )
    const inertia: Vec3 = [a, b, c]
    const least = Math.min(...inertia)
    const lever = Math.max(...same.map(({ at }) => dot(at, at)))
    mount.light = [1 / (1 / own + lever / least), least]
    return [bracket, { ...part, inertia }]
  }

  /** How a point on a link moves per unit of each coordinate. */
  private leverage(frame: Frame, link: number, at: Vec3) {
    const rows = unit.map((along) => {
      const out = new Float64Array(this.size)
      this.row(frame, link, at, along, out)
      return out
    })
    return Array.from({ length: this.count }, (_, i): Vec3 => [
      rows[0][6 + i],
      rows[1][6 + i],
      rows[2][6 + i],
    ])
  }

  /** What the end stops push back with. Only a joint past its travel feels them. */
  stop(i: number, q: number, speed: number) {
    const { min, max, type } = this.driven[i]
    const past = q < min ? q - min : q > max ? q - max : 0
    if (!past) return 0
    const stiffness = type === 'prismatic' ? slideStop : turnStop
    const push = -stiffness * past - 2 * stopLoss * Math.sqrt(stiffness * this.heft[i]) * speed
    // A stop can only push the joint back into its travel.
    return past < 0 ? Math.max(0, push) : Math.min(0, push)
  }

  /** Loads from the springs, dampers and travel stops of every mount, N and N m.
   * `h` is the substep that has to follow them. */
  spring(q: readonly number[], motion: Float64Array, load: Float64Array, h: number) {
    for (const mount of this.mounts) {
      const { spec, first, stiffness, damping, angular, light } = mount
      const { hinge } = spec
      for (const turns of [false, true]) {
        const start = first + (turns ? 3 : 0)
        const [k, c] = turns ? angular : [stiffness, damping]
        const travel = turns ? spec.angularTravel : spec.travel
        const heft = light[+turns]
        const stop = Math.min(turns ? turnStop * 10 : slideStop, heft * (mountStop / h) ** 2)
        const loss = 2 * mountLoss * Math.sqrt(stop * heft)
        let size = 0
        for (let i = 0; i < 3; i++) size += q[start + i] ** 2
        size = Math.sqrt(size)
        let out = 0
        if (size > travel)
          for (let i = 0; i < 3; i++) out += (q[start + i] / size) * motion[6 + start + i]
        const push = size > travel ? Math.max(0, stop * (size - travel) + loss * out) : 0
        for (let i = 0; i < 3; i++) {
          const x = q[start + i],
            v = motion[6 + start + i]
          let force = -k[i] * (x + h * v) - c[i] * v
          if (push) force -= (push * x) / size
          if (turns && hinge?.axis === i) {
            force -= hinge.opens * hinge.preload
            // It closes against its home stop.
            const shut = -hinge.opens * x
            if (shut > 0) force += hinge.opens * Math.max(0, stop * shut - loss * hinge.opens * v)
          }
          load[6 + start + i] += force
        }
      }
    }
  }

  frame(q: readonly number[]): Frame {
    const { joints } = this
    const width = 3 * this.count
    const poses: Pose[] = Array(this.frames)
    poses[0] = { position: zero, rotation: identity }
    const axes: Vec3[] = []
    const linear = new Float64Array(width * this.frames)
    const angular = new Float64Array(width * this.frames)
    for (let n = 0; n < joints.length; n++) {
      const j = joints[n]
      const base = poses[j.parent]
      const value = (q[j.source] ?? 0) * j.ratio + j.offset
      const position = add(
        base.position,
        rotate(base.rotation, j.slides ? add(j.origin, j.axis, value) : j.origin),
      )
      poses[j.own] = {
        position,
        rotation: j.slides ? base.rotation : multiply(base.rotation, turn(j.axis, value)),
      }
      const axis = rotate(base.rotation, j.axis)
      axes.push(axis)
      const x = position[0] - base.position[0],
        y = position[1] - base.position[1],
        z = position[2] - base.position[2]
      const from = j.parent * width,
        to = j.own * width
      for (let i = 0; i < width; i += 3) {
        const a = angular[from + i],
          b = angular[from + i + 1],
          c = angular[from + i + 2]
        angular[to + i] = a
        angular[to + i + 1] = b
        angular[to + i + 2] = c
        linear[to + i] = linear[from + i] + b * z - c * y
        linear[to + i + 1] = linear[from + i + 1] + c * x - a * z
        linear[to + i + 2] = linear[from + i + 2] + a * y - b * x
      }
      const own = j.slides ? linear : angular
      for (let k = 0; k < 3; k++) own[to + 3 * j.source + k] += axis[k] * j.ratio
    }
    return { poses, axes, linear, angular }
  }

  /** Motion of a point on a link, along a direction, per unit of every
   * coordinate. The same numbers spread a force in that direction over them. */
  row(frame: Frame, link: number, at: Vec3, along: Vec3, out: Float64Array, start = 0) {
    const [dx, dy, dz] = along
    out[start] = dx
    out[start + 1] = dy
    out[start + 2] = dz
    out[start + 3] = at[1] * dz - at[2] * dy
    out[start + 4] = at[2] * dx - at[0] * dz
    out[start + 5] = at[0] * dy - at[1] * dx
    const { count } = this
    if (!link) {
      // The chassis itself moves no joint.
      for (let i = 0; i < count; i++) out[start + 6 + i] = 0
      return
    }
    const { position } = frame.poses[link]
    const { linear, angular } = frame
    const x = at[0] - position[0],
      y = at[1] - position[1],
      z = at[2] - position[2]
    const mx = y * dz - z * dy,
      my = z * dx - x * dz,
      mz = x * dy - y * dx
    for (let i = 0, k = 3 * link * count; i < count; i++, k += 3)
      out[start + 6 + i] =
        linear[k] * dx +
        linear[k + 1] * dy +
        linear[k + 2] * dz +
        angular[k] * mx +
        angular[k + 1] * my +
        angular[k + 2] * mz
  }

  /** Factor the mass matrix at this pose and rate, once for several substeps. */
  prepare(
    frame: Frame,
    spin: Vec3,
    speed: readonly number[],
    /** Pieces held firmly enough to move with their links. */
    carried: readonly Mass[] = [],
    /** Substep for which the mounts take their springs into account ahead. */
    h = 0,
  ): Prepared {
    const n = this.size
    const m = new Float64Array(n * n)
    const bias = new Float64Array(n)
    const weight = new Float64Array(3 * n)
    const { poses, axes, angular } = frame
    // Accelerations the links already have at this rate of turn and travel.
    const turning: Vec3[] = [spin]
    const twist: Vec3[] = [zero]
    const pull: Vec3[] = [zero]
    this.joints.forEach((j, i) => {
      const w = turning[j.parent]
      const arm = add(poses[j.own].position, poses[j.parent].position, -1)
      const rate = add(zero, axes[i], (speed[j.source] ?? 0) * j.ratio)
      let a = add(add(pull[j.parent], cross(twist[j.parent], arm)), cross(w, cross(w, arm)))
      if (j.slides) a = add(a, cross(w, rate), 2)
      pull[j.own] = a
      turning[j.own] = j.slides ? w : add(w, rate)
      twist[j.own] = j.slides ? twist[j.parent] : add(twist[j.parent], cross(w, rate))
    })
    const width = 3 * this.count
    // Motion of one mass along X, Y and Z, and its turn about each, by coordinate.
    const { v, w } = this.scratch
    for (const { link, mass, at, inertia, turned } of carried.length
      ? [...this.masses, ...carried]
      : this.masses) {
      const { position, rotation } = poses[link]
      const arm = rotate(rotation, at)
      const point = add(position, arm)
      for (let k = 0; k < 3; k++) this.row(frame, link, point, unit[k], v, k * n)
      const o = turning[link]
      const a = add(add(pull[link], cross(twist[link], arm)), cross(o, cross(o, arm)))
      for (let i = 0; i < n; i++) {
        const x = mass * v[i],
          y = mass * v[n + i],
          z = mass * v[2 * n + i]
        weight[3 * i] += x
        weight[3 * i + 1] += y
        weight[3 * i + 2] += z
        bias[i] -= x * a[0] + y * a[1] + z * a[2]
        for (let j = 0; j <= i; j++) m[i * n + j] += x * v[j] + y * v[n + j] + z * v[2 * n + j]
      }
      if (!inertia) continue
      const axes = turned ? multiply(rotation, turned) : rotation
      const back = conjugate(axes)
      const heavy = (x: Vec3): Vec3 => {
        const [p, q, r] = rotate(back, x)
        return rotate(axes, [p * inertia[0], q * inertia[1], r * inertia[2]])
      }
      const moment = add(heavy(twist[link]), cross(o, heavy(o)))
      for (let i = 0; i < n; i++) {
        const k = link * width + 3 * (i - 6)
        for (let axis = 0; axis < 3; axis++)
          w[3 * i + axis] = i < 3 ? 0 : i < 6 ? +(i - 3 === axis) : angular[k + axis]
        const own: Vec3 = [w[3 * i], w[3 * i + 1], w[3 * i + 2]]
        if (!own[0] && !own[1] && !own[2]) continue
        const [x, y, z] = heavy(own)
        bias[i] -= dot(own, moment)
        for (let j = 0; j <= i; j++)
          m[i * n + j] += x * w[3 * j] + y * w[3 * j + 1] + z * w[3 * j + 2]
      }
    }
    for (let i = 6; i < n; i++) m[i * n + i] += this.rotors[i - 6] ?? 0
    // The springs are stiff for what hangs on them. Solving for the force at the
    // end of each substep keeps them from ringing faster than it can follow.
    for (const { first, stiffness, damping, angular } of this.mounts)
      for (let i = 0; i < 6; i++) {
        const [k, c] = i < 3 ? [stiffness[i], damping[i]] : [angular[0][i - 3], angular[1][i - 3]]
        const at = 6 + first + i
        m[at * n + at] += h * (c + h * k)
      }
    factor(m, n)
    return { m, bias, weight, n }
  }
  private readonly scratch: { v: Float64Array; w: Float64Array }

  /** Accelerations of the chassis origin and frame, then of each joint, all in
   * chassis axes. `gravity` and `spin` use those axes too. */
  accelerate(
    frame: Frame,
    { gravity, spin, speed }: { gravity: Vec3; spin: Vec3; speed: readonly number[] },
    effort: readonly number[],
    forces: readonly LinkForce[] = [],
  ) {
    const load = new Float64Array(this.size)
    effort.forEach((e, i) => (load[6 + i] = e))
    for (const f of forces) this.press(frame, load, f)
    return respond(this.prepare(frame, spin, speed), gravity, load)
  }

  /** Add one force to the generalized loads. */
  press(frame: Frame, load: Float64Array, { link, at, force, torque }: LinkForce) {
    const row = new Float64Array(this.size)
    this.row(frame, link, at, force, row)
    for (let i = 0; i < this.size; i++) load[i] += row[i]
    if (!torque) return
    for (let k = 0; k < 3; k++) load[3 + k] += torque[k]
    const { angular } = frame
    const { count } = this
    for (let i = 0, k = 3 * link * count; i < count; i++, k += 3)
      load[6 + i] +=
        angular[k] * torque[0] + angular[k + 1] * torque[1] + angular[k + 2] * torque[2]
  }

  /** Speed gained along a unit push on this row of motion, 1/kg. */
  give(prepared: Prepared, row: Float64Array) {
    const gain = settle(prepared, row.slice())
    let sum = 0
    for (let i = 0; i < this.size; i++) sum += row[i] * gain[i]
    return sum
  }

  /** One semi-implicit step under constant loads. World gravity in m/s². */
  step(
    s: MachineState,
    h: number,
    effort: readonly number[],
    gravity: Vec3,
    forces: readonly LinkForce[] = [],
  ): MachineState {
    const back = conjugate(s.rotation)
    const a = this.accelerate(
      this.frame(s.q),
      { gravity: rotate(back, gravity), spin: rotate(back, s.spin), speed: s.speed },
      effort,
      forces,
    )
    const velocity = add(s.velocity, rotate(s.rotation, [a[0], a[1], a[2]]), h)
    const spin = add(s.spin, rotate(s.rotation, [a[3], a[4], a[5]]), h)
    const speed = s.speed.map((x, i) => x + a[6 + i] * h)
    const dq = multiply([spin[0], spin[1], spin[2], 0], s.rotation)
    return {
      position: add(s.position, velocity, h),
      rotation: normalize(s.rotation.map((x, i) => x + (dq[i] * h) / 2) as unknown as Quat),
      velocity,
      spin,
      q: s.q.map((x, i) => x + speed[i] * h),
      speed,
    }
  }

  /** Kinetic plus height energy, J, and linear momentum in the world, N s. */
  measure({ position, rotation, velocity, spin, q, speed }: MachineState, gravity: number) {
    const frame = this.frame(q)
    const back = conjugate(rotation)
    const v0 = rotate(back, velocity)
    const w0 = rotate(back, spin)
    let energy = speed.reduce((sum, v, i) => sum + ((this.rotors[i] ?? 0) * v * v) / 2, 0)
    let momentum = zero
    for (const { link, mass, at, inertia } of this.masses) {
      const pose = frame.poses[link]
      const point = add(pose.position, rotate(pose.rotation, at))
      let v = add(v0, cross(w0, point))
      let w = w0
      this.leverage(frame, link, point).forEach((lever, i) => {
        v = add(v, lever, speed[i] ?? 0)
        const k = 3 * (link * this.count + i)
        w = add(w, frame.angular.subarray(k, k + 3) as unknown as Vec3, speed[i] ?? 0)
      })
      const [x, y, z] = rotate(conjugate(pose.rotation), w)
      energy += (mass * dot(v, v)) / 2 + mass * gravity * add(position, rotate(rotation, point))[1]
      if (inertia) energy += (inertia[0] * x * x + inertia[1] * y * y + inertia[2] * z * z) / 2
      momentum = add(momentum, rotate(rotation, v), mass)
    }
    return { energy, momentum }
  }
}

export type Prepared = { m: Float64Array; bias: Float64Array; weight: Float64Array; n: number }

/** Cholesky on the lower triangle. The mass matrix of a real robot is positive
 * definite, so a failure means a joint that moves no mass at all. */
function factor(m: Float64Array, n: number) {
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let sum = m[i * n + j]
      for (let k = 0; k < j; k++) sum -= m[i * n + k] * m[j * n + k]
      if (i === j) {
        if (!(sum > 0)) throw new RangeError('A driven joint has no mass to move')
        m[i * n + i] = Math.sqrt(sum)
      } else m[i * n + j] = sum / m[j * n + j]
    }
}

/** Turn generalized loads into accelerations. Overwrites and returns `load`. */
export function respond({ m, bias, weight, n }: Prepared, gravity: Vec3, load: Float64Array) {
  const b = load
  for (let i = 0; i < n; i++)
    b[i] +=
      bias[i] +
      weight[3 * i] * gravity[0] +
      weight[3 * i + 1] * gravity[1] +
      weight[3 * i + 2] * gravity[2]
  return settle({ m, n }, b)
}

/** Solve against the factored mass matrix. Overwrites and returns `b`. */
export function settle({ m, n }: Pick<Prepared, 'm' | 'n'>, b: Float64Array) {
  for (let i = 0; i < n; i++) {
    let sum = b[i]
    for (let k = 0; k < i; k++) sum -= m[i * n + k] * b[k]
    b[i] = sum / m[i * n + i]
  }
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i]
    for (let k = i + 1; k < n; k++) sum -= m[k * n + i] * b[k]
    b[i] = sum / m[i * n + i]
  }
  return b
}
