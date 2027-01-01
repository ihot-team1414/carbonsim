// Moves a RobotSpec. Joints run to their targets within their own limits, and
// every link reports where it is at both ends of a step, so its colliders and
// wheels meet a piece at their real speed.
import { drivenJoints, type RobotSpec, type Vec3 } from '../../robot'
import type { Twist } from '../drive'
import { deflect, LinkSprings, type FlexState, type LinkDeflection, type LinkOffset } from './flex'
import {
  add,
  atan2,
  clamp,
  compose,
  conjugate,
  cross,
  dot,
  hypot,
  identity,
  length,
  multiply,
  rotate,
  turn,
  type Pose,
  type Quat,
} from './math'
import type { Shaft } from './wheels'
import { checkLinkedCommands, couple, transmissions } from './rollerDrive'

/** Chassis pose from the drive solver. Yaw turns +X toward +Z. The rest is for
 *  a robot on a ramp: height of its origin, then pitch and roll, in radians. */
export type Chassis = {
  x: number
  z: number
  yaw: number
  y?: number
  pitch?: number
  roll?: number
  /** It goes exactly here, whatever is in the way, as a recording does. */
  firm?: boolean
}

const axisY: Vec3 = [0, 1, 0]
export function chassisPose({ x, y = 0, z, yaw, pitch = 0, roll = 0 }: Chassis): Pose {
  let rotation: Quat = turn(axisY, -yaw)
  if (pitch) rotation = multiply(rotation, turn([0, 0, 1], pitch))
  if (roll) rotation = multiply(rotation, turn([1, 0, 0], roll))
  return { position: [x, y, z], rotation }
}

const near = (angle: number, last: number) =>
  angle + 2 * Math.PI * Math.round((last - angle) / (2 * Math.PI))

/** The planar convention of the drive, in which yaw turns +X toward +Z. A
 * tumbling robot has two sets of angles for each attitude, repeating every
 * turn. Follow the last ones, so that a sweep between them never spins. */
export function chassisAt(
  { position, rotation }: Pose,
  last?: Chassis,
): Required<Omit<Chassis, 'firm'>> {
  const ahead = rotate(rotation, [1, 0, 0])
  const flat = hypot(ahead[0], ahead[2])
  const [x, y, z] = position
  // Nose straight up or down leaves the heading undefined. Keep the last one
  // and let roll take up the turn.
  const yaw = flat > 0.0002 ? atan2(ahead[2], ahead[0]) : (last?.yaw ?? 0)
  const pitch = atan2(ahead[1], flat)
  const level = chassisPose({ x, z, yaw, pitch }).rotation
  const [turned, , , w] = multiply(conjugate(level), rotation)
  const roll = near(2 * atan2(turned, w), 0)
  if (!last) return { x, y, z, yaw, pitch, roll }
  const [a, b] = [
    [yaw, pitch, roll],
    [yaw + Math.PI, Math.PI - pitch, roll + Math.PI],
  ].map((angles) => {
    const was = [last.yaw, last.pitch ?? 0, last.roll ?? 0]
    const now = angles.map((v, i) => near(v, was[i]))
    return { now, way: now.reduce((sum, v, i) => sum + Math.abs(v - was[i]), 0) }
  })
  const { now } = b.way < a.way ? b : a
  return { x, y, z, yaw: now[0], pitch: now[1], roll: now[2] }
}

/** `pace` slows an axis so that it arrives together with the others. `limit` is
 * the most its motor can manage under the present load, m/s or rad/s. */
type Axis = {
  q: number
  speed: number
  goal: number
  pace?: number
  surge?: number
  limit?: number
}
/** Everything that changes while a mechanism runs. Plain data, so it copies. */
export type MechanismState = {
  chassis: Chassis
  /** Where the drive solver will have the chassis when `due` steps are done. */
  target: Chassis
  due: number
  axes: Axis[]
  /** Where the motors really have each joint. The axes above are then only the
   * profile that their controllers follow. */
  measured?: { q: number; speed: number }[]
  /** Positions supplied by the caller, reached on the same clock. */
  follow?: number[]
  /** Tread speed of each roller as a share of full: what the robot asks for,
   *  what the motor is up to this step, and what the wheel really does. */
  command: number[]
  drive: number[]
  output: number[]
  /** World poses by link index at the start and the end of the step. */
  from: Pose[]
  to: Pose[]
  /** Omitted for designs with rigid joints alone. */
  flex?: FlexState[]
  /** Pose change due to resolved elastic contact impulses, including those
   * delivered to the other robot. Already included in the chassis pose. */
  reaction?: { x: number; z: number; yaw: number }
  /** Planar overlap repair without a change in velocity. */
  separation?: { x: number; z: number; yaw: number }
  /** Present when the wheel solver can absorb heave, pitch and roll.
   * Centre and principal moments about it are in the chassis frame. */
  support?: {
    mass: number
    center: Vec3
    inertia: Vec3
    /** Pitch and roll resistance for the pose correction, kg m². */
    contactInertia?: readonly [number, number]
  }
  /** Post-bumper drive velocity. An overlap correction moves the
   * chassis target without adding momentum to the links. */
  velocity?: Twist
  /** Pose correction to return to the wheel solver, in metres and radians.
   * The signed contact samples carry the corresponding change of momentum. */
  rideReaction?: { x?: number; y: number; z?: number; pitch: number; roll: number }
  /** Something solid held a joint or the chassis back in the last step. */
  leaning?: boolean
  /** It has yet to catch up with the positions it follows. */
  late?: boolean
}

/** Part of the drive step that did not come from the outgoing velocity.
 * Wall and bumper projection can move a stationary base, including in the
 * direction opposite to its real velocity. */
export function driveProjection(
  before: Chassis,
  { chassis, velocity, target }: MechanismState,
  dt: number,
) {
  // No wall or bumper projects a hanging robot. All of its motion is real.
  if (!velocity || target.firm) return
  const x = chassis.x - before.x - dt * velocity.vx
  const z = chassis.z - before.z - dt * velocity.vz
  const yaw = chassis.yaw - before.yaw - dt * velocity.omega
  if (Math.abs(x) + Math.abs(z) + Math.abs(yaw) > 1e-12) return { x, z, yaw }
}

function sizeOf(shape: RobotSpec['colliders'][number]['shape']) {
  const length = (v: Vec3) => Math.sqrt(dot(v, v))
  switch (shape.type) {
    case 'box':
      return length(shape.half)
    case 'ball':
      return shape.radius
    case 'cylinder':
      return Math.sqrt(shape.halfHeight ** 2 + shape.radius ** 2)
    case 'hull':
      return Math.max(...shape.points.map(length))
  }
}

const stall = 80 // N at the tread. Estimate for a small brushless motor at 30 A.
// Share of the stall force that a shorted motor and its gearbox still resist
// with. An estimate, and the most a stopped wheel holds along its tread.
const brake = 0.25
export const spinUp = 0.05 // s from rest to full tread speed. Estimate for a small brushless motor.
/** Up to 4 mm of tread can give against a link or fixture. Keep at least
 *  5 mm of solid core on a wheel that large, and treat smaller ones as rigid. */
export const coreRadius = (radius: number) => Math.min(radius, Math.max(0.005, radius - 0.004))

/** Links and joints resolved once per design, shared by every robot using it. */
export class Mechanism {
  readonly links: string[]
  readonly driven: ReturnType<typeof drivenJoints>
  readonly springs?: LinkSprings
  readonly trains: ReturnType<typeof transmissions>
  private readonly joints: {
    parent: number
    axis: Vec3
    origin: Vec3
    slides: boolean
    source: number
    ratio: number
    offset: number
  }[]
  private readonly axles: { link: number; at: Vec3; axis: Vec3 }[]
  /** Farthest anything moves for each radian or metre of a driven joint. */
  private readonly sweep: number[]
  private readonly spans?: number[]
  constructor(readonly spec: RobotSpec) {
    this.trains = transmissions(spec)
    this.links = ['base', ...spec.joints.map((j) => j.id)]
    this.driven = drivenJoints(spec)
    const index = new Map(this.links.map((id, i) => [id, i]))
    this.joints = spec.joints.map((j) => ({
      parent: index.get(j.parent ?? 'base')!,
      axis: j.axis,
      origin: j.origin,
      slides: j.type === 'prismatic',
      // A follower reads the value of an earlier joint, a driven one its own axis.
      source: j.follows ? index.get(j.follows.joint)! - 1 : -1 - this.driven.indexOf(j),
      ratio: j.follows?.ratio ?? 1,
      offset: j.follows?.offset ?? 0,
    }))
    if (spec.flex?.length)
      this.springs = new LinkSprings(
        spec.flex,
        index,
        this.joints.map((j) => j.parent),
      )
    this.axles = spec.rollers.map((r) => ({
      link: index.get(r.link)!,
      at: r.at,
      axis: rotate(r.rotation ?? identity, r.axis),
    }))
    const size = (v: Vec3) => Math.sqrt(dot(v, v))
    // From each link's own frame to the far end of whatever it carries.
    const far = this.links.map(() => 0)
    for (const p of [...spec.colliders, ...(spec.shell ?? [])]) {
      const link = index.get(p.link)!
      far[link] = Math.max(far[link], size(p.at) + sizeOf(p.shape))
    }
    spec.rollers.forEach(({ wheels, width = 0.05, radius }, i) => {
      const { link, axis, at } = this.axles[i]
      // Keep the usual conservative bound. A wide tread can extend past it,
      // especially on a single wheel. Include the furthest corner of the rim.
      const span = size(at) + (Math.max(...wheels.map(Math.abs)) + radius)
      const along = dot(at, axis)
      const end = Math.max(...wheels.map((w) => Math.abs(along + w))) + width / 2
      const side = Math.sqrt(Math.max(0, dot(at, at) - along * along)) + coreRadius(radius)
      far[link] = Math.max(far[link], span, Math.sqrt(end * end + side * side))
    })
    for (let k = spec.joints.length - 1; k >= 0; k--) {
      const j = spec.joints[k],
        parent = index.get(j.parent ?? 'base')!
      const out = j.type === 'prismatic' ? Math.max(Math.abs(j.min), Math.abs(j.max)) : 0
      const travel = this.springs?.specs[this.springs.slots[k + 1]]?.travel ?? 0
      far[k + 1] += travel
      far[parent] = Math.max(far[parent], size(j.origin) + out + far[k + 1])
    }
    if (this.springs) this.spans = this.springs.specs.map(({ link }) => far[index.get(link)!])
    this.sweep = this.driven.map(() => 0)
    const share: [number, number][] = []
    this.joints.forEach((j, k) => {
      const [i, ratio] = j.source < 0 ? [-1 - j.source, 1] : share[j.source]
      share.push([i, ratio * (j.source < 0 ? 1 : j.ratio)])
      this.sweep[i] += Math.abs(share[k][1]) * (j.slides ? 1 : far[k + 1])
    })
    this.shares = share
  }
  private readonly shares: [number, number][]
  /** A common joint or a pair of followers can transmit a stop between
   * branches even on a fixed base. */
  shareAxis(a: number, b: number) {
    for (let i = a - 1; i >= 0; i = this.joints[i].parent - 1)
      for (let j = b - 1; j >= 0; j = this.joints[j].parent - 1)
        if (this.shares[i][0] === this.shares[j][0]) return true
    return false
  }
  /** Metres a point on a link moves along a direction for each unit of every
   *  driven joint, from the link poses. */
  leverage(links: readonly Pose[], link: number, at: Vec3, along: Vec3) {
    const found = this.driven.map(() => 0)
    for (let k = link - 1; k >= 0; k = this.joints[k].parent - 1) {
      const { slides, parent } = this.joints[k]
      const axis = rotate(links[parent].rotation, this.joints[k].axis)
      const [i, ratio] = this.shares[k]
      // Flex may have translated this frame away from its driven pivot.
      const pivot =
        !slides && this.springs && this.springs.slots[k + 1] >= 0
          ? add(links[parent].position, rotate(links[parent].rotation, this.joints[k].origin))
          : links[k + 1].position
      const way = slides ? axis : cross(axis, add(at, pivot, -1))
      found[i] += ratio * dot(way, along)
    }
    return found
  }
  /** The most any part can travel between two sets of joints, metres. */
  swing(a: readonly number[], b: readonly number[]) {
    return this.sweep.reduce((s, r, i) => s + r * Math.abs(b[i] - a[i]), 0)
  }

  /** Additional sweep during recovery, even with stationary joint encoders. */
  flexSweep(s: MechanismState) {
    let way = 0
    if (s.flex)
      for (let i = 0; i < s.flex.length; i++) {
        const { from, displacement, rotation } = s.flex[i]
        way +=
          length(...add(displacement, from.displacement, -1)) +
          this.spans![i] * length(...add(rotation, from.rotation, -1))
      }
    return way
  }

  indexOf(link: string) {
    return this.links.indexOf(link)
  }

  /** Signed motor commands in shaft order. A named stroke inherits full power
   *  on unspecified shafts. When driving by id, omitted shafts brake instead. */
  rollerCommands(program: string | Readonly<Record<string, number>>, output = 1): number[] {
    const { rollers } = this.spec
    const share = (value: number, name: string) => {
      if (!Number.isFinite(value) || Math.abs(value) > 1)
        throw new RangeError(`${name} must be a roller output between -1 and 1`)
      return value
    }
    share(output, 'output')
    if (typeof program === 'string') {
      let known = false
      const command = rollers.map(({ strokes, id }) => {
        if (!strokes || !Object.hasOwn(strokes, program)) return output
        known = true
        return share(strokes[program], id) * output
      })
      if (!known) throw new Error(`${this.spec.id} has no roller program ${program}`)
      return command
    }
    if (!program || typeof program !== 'object' || Array.isArray(program))
      throw new TypeError('Expected a roller program or outputs by roller id')
    const command = rollers.map(() => 0)
    for (const [id, value] of Object.entries(program)) {
      const i = rollers.findIndex((r) => r.id === id)
      if (i < 0) throw new Error(`${this.spec.id} has no roller ${id}`)
      command[i] = share(value, id) * output
    }
    return checkLinkedCommands(this.trains, command)
  }

  start(chassis: Chassis, q: readonly number[]): MechanismState {
    const axes = q.map((v) => ({ q: v, speed: 0, goal: v }))
    const to = this.solve(chassis, q)
    const still = this.spec.rollers.map(() => 0)
    return {
      chassis,
      target: chassis,
      due: 0,
      axes,
      command: still,
      drive: [...still],
      output: [...still],
      from: to,
      to,
      ...(this.springs && { flex: this.springs.start(to) }),
    }
  }

  /** World pose of every link, in the order of `links`. Replay can supply
   * just the local offsets. The solver sweeps them over a fraction of a step. */
  solve(chassis: Chassis, q: readonly number[], offsets?: readonly LinkOffset[], u = 1) {
    const poses = [chassisPose(chassis)]
    const values: number[] = []
    for (const j of this.joints) {
      const value = j.source < 0 ? q[-1 - j.source] : values[j.source] * j.ratio + j.offset
      values.push(value)
      const local: Pose = j.slides
        ? { position: add(j.origin, j.axis, value), rotation: identity }
        : { position: j.origin, rotation: turn(j.axis, value) }
      const pose = compose(poses[j.parent], local)
      if (offsets && this.springs) {
        const slot = this.springs.slots[poses.length]
        if (slot >= 0) {
          const id = this.links[poses.length]
          const offset =
            offsets[slot]?.link === id ? offsets[slot] : offsets.find((o) => o.link === id)
          if (offset) {
            poses.push(deflect(pose, offset, u))
            continue
          }
        }
      }
      poses.push(pose)
    }
    return poses
  }

  deflections(s: MechanismState): LinkDeflection[] {
    return s.flex ? this.springs!.readings(s.flex) : []
  }

  /** Reaction ON this robot at a world-space contact point, N s. An
   * optional free couple is in world N m s. Consumed once on advance. */
  impulse(s: MechanismState, link: string | number, at: Vec3, impulse: Vec3, twist?: Vec3) {
    if (!s.flex) return
    const i = typeof link === 'number' ? link : this.indexOf(link)
    if (!this.links[i]) throw new Error(`${this.spec.id} has no link ${link}`)
    this.springs!.impulse(s.flex, s.to, i, at, impulse, twist)
  }

  /** Link poses in chassis axes now and after the motors' next step, before
   * anything solid can stop them. */
  forecast(s: MechanismState, dt: number) {
    const here = { x: 0, z: 0, yaw: 0 }
    const next: MechanismState = {
      ...s,
      axes: s.axes.map((axis) => ({ ...axis })),
      due: s.due && 1,
    }
    this.advanceMotion(next, dt)
    const at = (axes: readonly Axis[]) =>
      this.solve(
        here,
        axes.map((a) => a.q),
        s.flex,
      )
    return { from: at(s.axes), to: at(next.axes) }
  }

  /** Move to the end of the next step. */
  advance(s: MechanismState, dt: number) {
    const before = s.chassis
    this.advanceMotion(s, dt)
    this.advanceLinks(s, dt, before)
  }

  /** Predict the motor stroke. The world can shorten it at a hard stop
   * before the springs sample the motion of their supports. */
  advanceMotion(s: MechanismState, dt: number) {
    if (s.reaction) s.reaction = undefined
    if (s.separation) s.separation = undefined
    if (s.rideReaction) s.rideReaction = undefined
    if (!s.due && s.velocity) s.velocity = undefined
    if (s.due > 0) {
      const a = s.chassis,
        b = s.target,
        t = 1 / s.due
      const toward = (u = 0, v = 0) => (s.due === 1 ? v : u + (v - u) * t)
      s.chassis = {
        x: toward(a.x, b.x),
        z: toward(a.z, b.z),
        yaw: toward(a.yaw, b.yaw),
        y: toward(a.y, b.y),
        pitch: toward(a.pitch, b.pitch),
        roll: toward(a.roll, b.roll),
      }
    }
    let behind = false
    s.axes.forEach((axis, i) => {
      const { min, max } = this.driven[i]
      const { pace = 1, surge = pace * pace, limit = Infinity } = axis
      const rate = Math.min(this.driven[i].rate * pace, limit),
        acceleration = this.driven[i].acceleration * surge
      if (s.follow) {
        let next = s.due > 1 ? axis.q + (s.follow[i] - axis.q) / s.due : s.follow[i]
        // An arm that was held back catches up as fast as its motors can.
        if (s.late) next = axis.q + clamp(next - axis.q, -rate * dt, rate * dt)
        behind ||= Math.abs(s.follow[i] - next) > rate * dt
        axis.speed = (next - axis.q) / dt
        axis.q = axis.goal = next
        return
      }
      // The load itself holds back an overrunning motor.
      axis.speed = clamp(axis.speed, -limit, limit)
      // Fastest speed that can still stop on the goal.
      const left = axis.goal - axis.q
      const brake = acceleration * dt
      const free = Math.sqrt(brake * brake * 0.25 + 2 * acceleration * Math.abs(left)) - brake / 2
      const wanted = Math.sign(left) * Math.min(rate, free, Math.abs(left) / dt)
      axis.speed += clamp(wanted - axis.speed, -brake, brake)
      const next = clamp(axis.q + axis.speed * dt, min, max)
      if (Math.abs(axis.goal - next) < 1e-7 && Math.abs(axis.speed) <= brake) {
        axis.q = axis.goal
        axis.speed = 0
      } else axis.q = next
    })
    if (s.leaning || !behind) s.late = s.leaning
    if (s.due > 0) s.due--
    if (!s.due) s.follow = undefined
    s.drive = s.output.map((v, i) => v + clamp(s.command[i] - v, -dt / spinUp, dt / spinUp))
    s.from = s.to
  }

  /** Integrate the mounts once using the accepted joint positions. */
  advanceLinks(s: MechanismState, dt: number, before: Chassis) {
    const q = s.axes.map((a) => a.q)
    s.to = this.solve(s.chassis, q)
    if (s.flex) {
      this.springs!.advance(s.flex, s.to, dt, s.from[0].position, driveProjection(before, s, dt))
      s.to = this.solve(s.chassis, q, s.flex)
    }
  }

  /** Run every joint on one profile, each over its own distance, so that the arm
   *  goes straight from pose to pose and all of it arrives at once. The joints
   *  that are slowest over their distance set the speed and the acceleration.
   *  `pace` slows the whole move, for a hand that would lose its piece. */
  together(axes: Axis[], pace = 1) {
    const ways = axes.map((axis) => Math.abs(axis.goal - axis.q))
    const slowest = (most: (joint: Mechanism['driven'][number]) => number) =>
      ways.reduce((u, way, i) => (way > 0 ? Math.min(u, most(this.driven[i]) / way) : u), Infinity)
    const rate = pace * slowest((j) => j.rate)
    const acceleration = pace * pace * slowest((j) => j.acceleration)
    axes.forEach((axis, i) => {
      const joint = this.driven[i]
      // A joint already under way keeps enough authority to stop or turn back.
      const least = Math.min(1, pace * (0.05 + (0.95 * Math.abs(axis.speed)) / joint.rate))
      axis.pace = ways[i] ? clamp((rate * ways[i]) / joint.rate, least, 1) : 1
      // And it never brakes more gently than it must to stop at its goal.
      const ahead = axis.speed * (axis.goal - axis.q) > 0
      const stop = ahead ? axis.speed ** 2 / (1.9 * ways[i] * joint.acceleration) : +!!axis.speed
      axis.surge = ways[i]
        ? clamp((acceleration * ways[i]) / joint.acceleration, clamp(stop, least * least, 1), 1)
        : 1
    })
  }

  /** Every joint position on the way through some waypoints, one per step, as the
   *  arm makes the move at full speed. It cuts each corner a little rather than
   *  stop there. */
  trace(from: readonly number[], legs: readonly (readonly number[])[], dt: number) {
    const state = this.start({ x: 0, z: 0, yaw: 0 }, from)
    const { axes } = state
    const all = [[...from]]
    for (const [n, goals] of legs.entries()) {
      axes.forEach((axis, i) => (axis.goal = goals[i]))
      this.together(axes)
      const last = n === legs.length - 1
      const there = () =>
        last
          ? axes.every((a) => a.q === a.goal && !a.speed)
          : axes.every(
              (a, i) => Math.abs(a.q - a.goal) < Math.min(0.12 * this.driven[i].rate, 0.25),
            )
      while (!there() && all.length < 1200) {
        this.advance(state, dt)
        all.push(axes.map((a) => a.q))
      }
    }
    return all
  }

  /** The rollers standing still at some link poses. */
  shafts(links: readonly Pose[]): Shaft[] {
    const shafts = this.spec.rollers.map((r, i): Shaft => {
      const { link, at, axis } = this.axles[i]
      const { position, rotation } = links[link]
      return {
        ...r,
        width: r.width ?? 0.05,
        pull: (r.pull ?? stall) * brake,
        center: add(position, rotate(rotation, at)),
        axis: rotate(rotation, axis),
        velocity: [0, 0, 0],
        axisVelocity: [0, 0, 0],
        speed: 0,
        target: 0,
      }
    })
    return couple(this.trains, shafts)
  }

  /** The rollers over this step, in world coordinates. */
  rollers(s: MechanismState, dt: number): Shaft[] {
    const bearings = s.flex && this.springs?.bearings(s.flex, s.to, dt)
    const shafts = this.spec.rollers.map((r, i): Shaft => {
      const { link, at, axis } = this.axles[i]
      const place = (pose: Pose) => add(pose.position, rotate(pose.rotation, at))
      const center = place(s.from[link])
      const along = rotate(s.from[link].rotation, axis)
      const rate = (end: Vec3, start: Vec3): Vec3 => [
        (end[0] - start[0]) / dt,
        (end[1] - start[1]) / dt,
        (end[2] - start[2]) / dt,
      ]
      return {
        radius: r.radius,
        wheels: r.wheels,
        treads: r.treads,
        width: r.width ?? 0.05,
        stiffness: r.stiffness,
        friction: r.friction,
        center,
        axis: along,
        velocity: rate(place(s.to[link]), center),
        ...(bearings && { bearings: bearings(link) }),
        axisVelocity: rate(rotate(s.to[link].rotation, axis), along),
        speed: r.inward * r.speed * s.output[i],
        target: r.inward * r.speed * s.drive[i],
        // Stall torque goes with voltage. Without power there is only the brake.
        pull: (r.pull ?? stall) * Math.min(1, Math.abs(s.command[i]) || brake),
      }
    })
    return couple(this.trains, shafts, s.command)
  }
}
