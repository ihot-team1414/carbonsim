// Moves a RobotSpec. Joints run to their targets within their own limits, and
// every link reports where it is at both ends of a step, so its colliders and
// wheels meet a piece at their real speed.
import { drivenJoints, type RobotSpec, type Vec3 } from '../../robot'
import {
  add,
  clamp,
  compose,
  cross,
  dot,
  identity,
  multiply,
  rotate,
  turn,
  type Pose,
  type Quat,
} from './math'
import type { Shaft } from './wheels'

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
function chassisPose({ x, y = 0, z, yaw, pitch = 0, roll = 0 }: Chassis): Pose {
  let rotation: Quat = turn(axisY, -yaw)
  if (pitch) rotation = multiply(rotation, turn([0, 0, 1], pitch))
  if (roll) rotation = multiply(rotation, turn([1, 0, 0], roll))
  return { position: [x, y, z], rotation }
}

/** `pace` slows an axis so that it arrives together with the others. */
type Axis = { q: number; speed: number; goal: number; pace?: number }
/** Everything that changes while a mechanism runs. Plain data, so it copies. */
export type MechanismState = {
  chassis: Chassis
  /** Where the drive solver will have the chassis when `due` steps are done. */
  target: Chassis
  due: number
  axes: Axis[]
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
  /** Something solid held a joint or the chassis back in the last step. */
  leaning?: boolean
  /** It has yet to catch up with the positions it follows. */
  late?: boolean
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
const spinUp = 0.05 // s from rest to full tread speed. Estimate for a small brushless motor.

/** Links and joints resolved once per design, shared by every robot using it. */
export class Mechanism {
  readonly links: string[]
  readonly driven: ReturnType<typeof drivenJoints>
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
  constructor(readonly spec: RobotSpec) {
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
    this.axles = spec.rollers.map((r) => ({
      link: index.get(r.link)!,
      at: r.at,
      axis: rotate(r.rotation ?? identity, r.axis),
    }))
    const size = (v: Vec3) => Math.sqrt(dot(v, v))
    // From each link's own frame to the far end of whatever it carries.
    const far = this.links.map(() => 0)
    const parts = [
      ...[...spec.colliders, ...(spec.shell ?? [])].map((c) => ({ ...c, size: sizeOf(c.shape) })),
      ...spec.rollers.map((r) => ({ ...r, size: Math.max(...r.wheels.map(Math.abs)) + r.radius })),
    ]
    for (const p of parts)
      far[index.get(p.link)!] = Math.max(far[index.get(p.link)!], size(p.at) + p.size)
    for (let k = spec.joints.length - 1; k >= 0; k--) {
      const j = spec.joints[k],
        parent = index.get(j.parent ?? 'base')!
      const out = j.type === 'prismatic' ? Math.max(Math.abs(j.min), Math.abs(j.max)) : 0
      far[parent] = Math.max(far[parent], size(j.origin) + out + far[k + 1])
    }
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
  /** Metres a point on a link moves along a direction for each unit of every
   *  driven joint, from the link poses. */
  leverage(links: readonly Pose[], link: number, at: Vec3, along: Vec3) {
    const found = this.driven.map(() => 0)
    for (let k = link - 1; k >= 0; k = this.joints[k].parent - 1) {
      const { slides, parent } = this.joints[k]
      const axis = rotate(links[parent].rotation, this.joints[k].axis)
      const [i, ratio] = this.shares[k]
      const way = slides ? axis : cross(axis, add(at, links[k + 1].position, -1))
      found[i] += ratio * dot(way, along)
    }
    return found
  }
  /** The most any part can travel between two sets of joints, metres. */
  swing(a: readonly number[], b: readonly number[]) {
    return this.sweep.reduce((s, r, i) => s + r * Math.abs(b[i] - a[i]), 0)
  }

  indexOf(link: string) {
    return this.links.indexOf(link)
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
    }
  }

  /** World pose of every link, in the order of `links`. */
  solve(chassis: Chassis, q: readonly number[]) {
    const poses = [chassisPose(chassis)]
    const values: number[] = []
    for (const j of this.joints) {
      const value = j.source < 0 ? q[-1 - j.source] : values[j.source] * j.ratio + j.offset
      values.push(value)
      const local: Pose = j.slides
        ? { position: add(j.origin, j.axis, value), rotation: identity }
        : { position: j.origin, rotation: turn(j.axis, value) }
      poses.push(compose(poses[j.parent], local))
    }
    return poses
  }

  /** Move to the end of the next step. */
  advance(s: MechanismState, dt: number) {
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
      const { pace = 1 } = axis
      const rate = this.driven[i].rate * pace,
        acceleration = this.driven[i].acceleration * pace * pace
      if (s.follow) {
        let next = s.due > 1 ? axis.q + (s.follow[i] - axis.q) / s.due : s.follow[i]
        // An arm that was held back catches up as fast as its motors can.
        if (s.late) next = axis.q + clamp(next - axis.q, -rate * dt, rate * dt)
        behind ||= Math.abs(s.follow[i] - next) > rate * dt
        axis.speed = (next - axis.q) / dt
        axis.q = axis.goal = next
        return
      }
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
    s.to = this.solve(
      s.chassis,
      s.axes.map((a) => a.q),
    )
  }

  /** Slow the shorter moves down so that every joint arrives with the last one.
   *  The arm then sweeps one path, whichever joint is the slow one. `pace` slows
   *  the whole move, for a hand that would lose its piece at full speed. */
  together(axes: Axis[], pace = 1) {
    const seconds = axes.map((axis, i) => {
      const { rate, acceleration } = this.driven[i]
      const way = Math.abs(axis.goal - axis.q)
      return way < (rate * rate) / acceleration
        ? 2 * Math.sqrt(way / acceleration)
        : way / rate + rate / acceleration
    })
    const last = Math.max(...seconds)
    axes.forEach((axis, i) => {
      // A joint already under way keeps enough authority to stop or turn back.
      const least = 0.05 + (0.95 * Math.abs(axis.speed)) / this.driven[i].rate
      axis.pace = last > 0 ? clamp((pace * seconds[i]) / last, Math.min(1, least * pace), 1) : 1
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
    return this.spec.rollers.map((r, i) => {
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
  }

  /** The rollers over this step, in world coordinates. */
  rollers(s: MechanismState, dt: number): Shaft[] {
    return this.spec.rollers.map((r, i) => {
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
        width: r.width ?? 0.05,
        stiffness: r.stiffness,
        friction: r.friction,
        center,
        axis: along,
        velocity: rate(place(s.to[link]), center),
        axisVelocity: rate(rotate(s.to[link].rotation, axis), along),
        speed: r.inward * r.speed * s.output[i],
        target: r.inward * r.speed * s.drive[i],
        // Stall torque goes with voltage. Without power there is only the brake.
        pull: (r.pull ?? stall) * Math.min(1, Math.abs(s.command[i]) || brake),
      }
    })
  }
}
