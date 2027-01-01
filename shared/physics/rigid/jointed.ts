// A field part with one way to move: a balance arm, a tilting deck, a drop
// floor, a sprung plate. Robots, pieces, springs and its own weight move it,
// and it pushes back on whatever moves it.
import { gravity } from '../gravity'
import type { FieldJointSpec } from './articulation'
import {
  add,
  atan2,
  clamp,
  compose,
  decayFraction,
  dot,
  identity,
  relative,
  rotate,
  turn,
} from './math'
import type { Pose, Vec3 } from './math'

/** Several fixtures that move together along one coordinate, such as a deck on
 * two hinge pins with ramps that slide under its edges. */
export type Linkage = {
  id: string
  /** Pose of every fixture at a value of the coordinate. */
  parts: Readonly<Record<string, (position: number) => Pose>>
  /** What gravity pulls on, in the frame of one part. */
  masses: readonly { part: string; mass: number; at: Vec3 }[]
  /** Inertia about the coordinate, kg m² or kg. */
  inertia: number
  damping?: number
  friction?: number
  min: number
  max: number
  restitution?: number
  latched?: boolean
}
export type JointedState = { position: number; velocity: number; latched: boolean }
type Mover = Omit<Linkage, 'id'> & { spring?: { stiffness: number; rest: number } }

/** One fixture of a jointed part, as a contact on it needs it. */
export type JointFace = {
  joint: Jointed
  /** Where a point of its material has gone since the start of this tick. */
  carry(point: Vec3): Vec3
  /** Travel at a point, along a direction, per unit of the coordinate. */
  lever(point: Vec3, along: Vec3): number
  /** The same over the root of its inertia, or zero when held by a stop. */
  leverage(point: Vec3, along: Vec3): number
}

// The stops yield like stiff rubber, slowly enough for the shortest substep.
const stopRate = 110 // rad/s
const longest = 1 / 1200 // s, for a part that no robot steps
// Dry friction takes full effect past this speed, m/s or rad/s.
const creeping = 0.002
const nudge = 1e-4 // m or rad, for the slope of a pose
const settle = 2e-3 // m or rad over which a double hinge changes pins

/** The same description for a plain hinge or slide. */
export function moverOf(id: string, spec: FieldJointSpec, rest: Pose): Mover {
  const { axis, mass, min, max, stiffness = 0, damping, friction, restitution, latched } = spec
  const hinged = spec.type === 'hinge'
  const pivot = hinged ? (spec.pivot ?? rest.position) : rest.position
  const about: Pose = { position: pivot, rotation: identity }
  const local = relative(about, rest)
  const pose = (q: number): Pose =>
    hinged
      ? compose({ position: pivot, rotation: turn(axis, q) }, local)
      : { position: add(rest.position, axis, q), rotation: rest.rotation }
  return {
    parts: { [id]: pose },
    masses: [{ part: id, mass, at: hinged ? (spec.center ?? [0, 0, 0]) : [0, 0, 0] }],
    inertia: hinged ? spec.inertia : mass,
    ...{ min, max, damping, friction, restitution, latched },
    spring: stiffness ? { stiffness, rest: spec.rest ?? 0 } : undefined,
  }
}

export class Jointed {
  /** Speed and summed effort, in the form that contacts read and push. */
  readonly motion = new Float64Array(1)
  readonly load = new Float64Array(1)
  readonly faces: ReadonlyMap<string, JointFace>
  /** From pieces over this tick, N or N m. */
  private steady = 0
  private extra = 0
  private position: number
  private start: number
  private latched: boolean
  private readonly stopLoss: number
  constructor(
    readonly id: string,
    private readonly spec: Mover,
    saved?: JointedState,
  ) {
    this.position = this.start = saved?.position ?? 0
    this.motion[0] = saved?.velocity ?? 0
    this.latched = saved?.latched ?? spec.latched ?? false
    this.stopLoss = loss(spec.restitution ?? 0)
    this.faces = new Map(
      Object.entries(spec.parts).map(([part, pose]) => [part, this.face(pose)] as const),
    )
  }
  private face(pose: (q: number) => Pose): JointFace {
    const follow = (point: Vec3, from: number, to: number) =>
      compose(pose(to), relative(pose(from), { position: point, rotation: identity })).position
    const lever = (point: Vec3, along: Vec3) => {
      const q = this.position
      const moved = add(follow(point, q, q + nudge), follow(point, q, q - nudge), -1)
      return dot(moved, along) / (2 * nudge)
    }
    return {
      joint: this,
      lever,
      carry: (point) =>
        this.position === this.start ? point : follow(point, this.start, this.position),
      leverage: (point, along) => {
        const { min, max, inertia } = this.spec
        const arm = lever(point, along)
        const held = arm > 0 ? this.position >= max : this.position <= min
        return held || this.latched ? 0 : arm / Math.sqrt(inertia)
      },
    }
  }
  get state(): JointedState {
    return { position: this.position, velocity: this.motion[0], latched: this.latched }
  }
  /** Where its fixtures are now, or would be. */
  poses(position = this.position) {
    return Object.entries(this.spec.parts).map(([id, pose]) => [id, pose(position)] as const)
  }
  release() {
    this.latched = false
  }
  /** Add a motor's or a hand's effort over the next tick, N or N m. */
  push(effort: number) {
    if (!Number.isFinite(effort)) throw new RangeError('Joint effort must be finite')
    this.extra += effort
  }
  /** What a push with this lever finds in the way, 1/kg. */
  give(lever: number) {
    return this.latched ? 0 : (lever * lever) / this.spec.inertia
  }

  /** Start a tick under the impulses that pieces left on each fixture. */
  begin(
    dt: number,
    impulses: (id: string) => readonly { at: Vec3; impulse: Vec3; angularImpulse: Vec3 }[],
  ) {
    this.start = this.position
    let sum = 0
    for (const [id, pose] of Object.entries(this.spec.parts)) {
      const found = impulses(id)
      if (!found.length) continue
      const face = this.faces.get(id)!
      const q = this.position
      const spun = relative(pose(q - nudge), pose(q + nudge)).rotation
      const turning = rotate(pose(q).rotation, [spun[0], spun[1], spun[2]])
      for (const { at, impulse, angularImpulse } of found)
        sum += face.lever(at, impulse) + dot(turning, angularImpulse) / nudge
    }
    this.steady = sum / dt + this.extra
    this.extra = 0
    this.load[0] = 0
  }
  private weight(q: number) {
    let height = 0
    for (const { part, mass, at } of this.spec.masses) {
      const pose = this.spec.parts[part]
      const y = (v: number) => compose(pose(v), { position: at, rotation: identity }).position[1]
      height += (mass * (y(q + settle) - y(q - settle))) / (2 * settle)
    }
    return gravity * height
  }
  /** Move under everything that pushed on it in this substep. */
  close(h: number) {
    const { spec, position, motion, load } = this
    const { inertia, min, max, spring, damping = 0, friction = 0 } = spec
    let push = this.steady + load[0]
    load[0] = 0
    if (this.latched) {
      motion[0] = 0
      return
    }
    push -= this.weight(position)
    if (spring) push -= spring.stiffness * (position - spring.rest)
    const past = position < min ? position - min : position > max ? position - max : 0
    if (past) {
      const firm = inertia * stopRate ** 2
      const stop = -firm * past - 2 * this.stopLoss * inertia * stopRate * motion[0]
      // A stop can only push it back into its travel.
      push += past < 0 ? Math.max(0, stop) : Math.min(0, stop)
    }
    // Damping and dry friction slow it. Neither can turn it around.
    const free = motion[0] + (push / inertia) * h
    const slowed = free / (1 + (damping / inertia) * h)
    const most = (friction / inertia) * h * clamp(Math.abs(slowed) / creeping, 0.05, 1)
    motion[0] = slowed - clamp(slowed, -most, most)
    this.position += motion[0] * h
  }
  /** One whole tick with no robot on it. */
  run(dt: number) {
    const count = Math.max(1, Math.ceil(dt / longest))
    for (let i = 0; i < count; i++) this.close(dt / count)
  }
}

/** Damping ratio of a bumper that returns this share of the closing speed. A
 * bumper can only push, so it lets go before its spring has fully opened again:
 * e = exp(−ζ (π − 2 asin ζ) / √(1 − ζ²)). */
function loss(restitution: number) {
  let low = 0,
    high = 0.999
  for (let i = 0; i < 40; i++) {
    const z = (low + high) / 2
    const root = Math.sqrt(1 - z * z)
    const returned = 1 - decayFraction((z * (Math.PI - 2 * atan2(z, root))) / root)
    if (returned > restitution) low = z
    else high = z
  }
  return low
}
