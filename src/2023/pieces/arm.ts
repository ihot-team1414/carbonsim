// Takes an arm from one pose to the next without touching anything on the way. It
// looks before it swings, goes round by a pose it knows if the straight way is
// shut, and otherwise waits for the chassis to make room. Hands in a match and
// the drills in tools/robots/practice.ts share it, so a robot practises what it
// will do. If it is wrong, the arm runs into something solid and stops there.
import type { Chassis, RigidRobot } from '../../../shared/physics/rigid'
import { drivenJoints } from '../../../shared/robot'
import { FIELD_CENTER_X, FIELD_MAX_Z, FIELD_MIN_Z, GRID, HIGH_X } from '../fieldLayout'
import { clamp } from '../kinematics'
import { trayStop } from './field'

export type Trip = {
  /** Share of its speed the arm may use. */
  pace?: number
  /** Joints to pass on the way, because the straight way would take the arm or its
   *  piece through the robot's own chassis. */
  via?: readonly number[]
  /** The waypoint is only for getting round the field, so the straight way will do
   *  as well where that is clear. Says when to try the waypoint. */
  detour?: 'first' | 'last'
  /** Where it started down from. If nothing else is open it goes back up there first,
   *  and then round by the waypoint. */
  start?: readonly number[]
  /** Other poses it knows, for going round. */
  known?: readonly (readonly number[])[]
  /** Pieces to leave alone. */
  avoid?: readonly number[]
}
/** Letting go of a piece, and what comes after. */
export type Leaving = {
  /** When the wheels turned, and how long to keep still. */
  began: number
  wait: number
  /** Joints that draw the hand off the piece, and any to pass while folding. */
  lift?: readonly number[]
  via?: readonly number[]
  /** The piece it let go of. */
  item?: number
  /** When it last looked whether it can fold without taking the piece along. */
  looked?: number
}
/** A guess of where a chassis will be, short of the walls that would stop it. */
function indoors(at: Chassis, half: number): Chassis {
  const r = half * (Math.abs(Math.cos(at.yaw)) + Math.abs(Math.sin(at.yaw)))
  // Each end has a grid, and beside it the other alliance's substation further back.
  const end = Math.abs((at.z < bay ? GRID : HIGH_X - trayStop) - FIELD_CENTER_X) - r
  return {
    ...at,
    x: clamp(at.x, FIELD_CENTER_X - end, FIELD_CENTER_X + end),
    z: clamp(at.z, FIELD_MIN_Z + r, FIELD_MAX_Z - r),
  }
}
const bay = 2.74 // z of the divider between a grid and the substation next to it
const same = (a: readonly number[], b: readonly number[]) => a.every((v, i) => v === b[i])
const glance = 0.05 // m the chassis may move before the way ahead is checked again
const pause = 0.15 // s between looks while waiting
const blink = 0.08 // s between looks while moving
const tries = 1 // detours to think through in one look. The next look tries another.
const patience = 2.5 // s without room before it goes regardless, slowly
const draw = 0.6 // s to draw the hand off a placed piece
const reluctance = 3 // s before a crew that does not get away folds up anyway
const foresight = 0.2 // s of chassis motion to allow for
// A real arm never stands quite still, least of all on a moving robot.
const close = 0.012 // rad from the goal at which it has arrived
const slow = 0.12 // rad/s by then
const shaken = 0.05 // rad it may be knocked off again and still count

export class Arm {
  /** Where it was last sent. */
  goal?: readonly number[]
  /** Something is in the way, and it waits for the chassis to make room. */
  waiting = false
  private legs: (readonly number[])[] = []
  /** The leg it is on. */
  private aimed?: readonly number[]
  private began = 0
  private looked = -Infinity
  private checked = -Infinity
  private stood?: Readonly<Chassis>
  private via?: readonly number[]
  private next = 0
  /** The chassis and the joints a tick ago, for telling how they move. */
  private last?: { time: number; chassis: Readonly<Chassis>; joints: readonly number[] }
  /** It came to rest at the goal. The chassis still shakes it a little. */
  private settled?: readonly number[]

  constructor(private readonly rigid: RigidRobot) {}

  /** It is where it was sent. */
  get there() {
    return !!this.goal && this.settled === this.goal && this.off(this.goal) < shaken
  }
  /** The joint furthest from a pose, radians. */
  private off(pose: readonly number[]) {
    return this.rigid.joints.reduce((most, q, i) => Math.max(most, Math.abs(q - pose[i])), 0)
  }
  /** Notice when it gets where it was sent. */
  private look(time: number) {
    const { goal, last, rigid } = this
    const { chassis, joints } = rigid
    this.last = { time, chassis, joints }
    const final = !this.waiting && this.legs.length === 1 && this.legs[0] === this.aimed
    if (!goal || !final) this.settled = undefined
    else if (this.settled !== goal && last && time > last.time && this.off(goal) < close) {
      const fastest = joints.reduce((v, q, i) => Math.max(v, Math.abs(q - last.joints[i])), 0)
      if (fastest < slow * (time - last.time)) this.settled = goal
    }
  }

  /** It has waited for long enough that the driver should hear about it. */
  get stuck() {
    return this.waiting && (this.last?.time ?? 0) - this.began > 0.4
  }

  /** Call every tick with where the arm should end up. */
  to(goal: readonly number[], time: number, trip: Trip = {}) {
    const { rigid, last } = this
    const { chassis } = rigid
    this.look(time)
    const fresh = !this.goal || !same(goal, this.goal)
    if (fresh) {
      this.goal = goal
      this.legs = []
      this.waiting = false
      this.began = time
      this.via = trip.via && !this.passed(trip.via) ? trip.via : undefined
    }
    // Cut the corner at a waypoint only if that is clear as well.
    if (this.legs.length > 1 && this.passed(this.legs[0]) && time - this.checked > blink) {
      this.checked = time
      if (this.off(this.legs[0]) < close || rigid.canSwing(this.legs[1], { avoid: trip.avoid })) {
        if (same(this.legs[0], this.via ?? [])) this.via = undefined
        this.legs.shift()
      }
    }
    if (!fresh && !this.waiting && this.there) return
    const { x, z, yaw } = chassis
    const moved = this.stood
      ? Math.hypot(x - this.stood.x, z - this.stood.z) + 0.8 * Math.abs(yaw - this.stood.yaw)
      : Infinity
    const idle = time - this.looked
    if (fresh || (this.waiting ? idle > pause : moved > glance && idle > blink)) {
      this.looked = time
      this.stood = { x, z, yaw }
      // Where the chassis is going counts as much as where it is.
      const spots: Chassis[] = [chassis]
      if (last && time > last.time) {
        const ahead = foresight / (time - last.time)
        const on = (key: 'x' | 'z' | 'yaw') =>
          chassis[key] + ahead * (chassis[key] - last.chassis[key])
        const next = indoors(
          { ...chassis, x: on('x'), z: on('z'), yaw: on('yaw') },
          rigid.spec.half,
        )
        if (Math.hypot(next.x - x, next.z - z) + Math.abs(next.yaw - yaw) > 0.03) spots.push(next)
      }
      const legs = this.way(goal, trip, spots)
      if (legs) {
        this.legs = legs
        this.waiting = false
      } else if (!this.waiting) {
        this.waiting = true
        this.began = time
        rigid.hold()
      }
    }
    if (!this.waiting) {
      this.aimed = this.legs[0]
      return rigid.aim(this.aimed, true, trip.pace)
    }
    if (time - this.began > patience) rigid.aim(this.via ?? goal, true, 0.4 * (trip.pace ?? 1))
  }
  /** A single stroke, down onto a piece for example. Contact stops it. */
  stroke(goal: readonly number[], time: number) {
    this.look(time)
    if (!this.goal || !same(goal, this.goal)) this.goal = goal
    this.legs = [this.goal]
    this.waiting = false
    this.stood = this.via = undefined
    this.aimed = this.goal
    this.rigid.aim(this.goal, true)
  }

  /** Leave a piece where it was put: let it go, draw the hand off it, and fold only
   *  once that does not drag it along. True when it is time to fold. */
  leave(now: Leaving, time: number, avoid: readonly number[] = []) {
    const { rigid } = this
    const { lift, via, item } = now
    const t = time - now.began - now.wait
    if (t < 0) return false
    if (lift) this.stroke(lift, time)
    if (lift ? t < draw && !this.there : t < 0.3) return false
    if (t > reluctance) return true
    if (time - (now.looked ?? -1) < blink) return false
    now.looked = time
    return rigid.canSwing(via ?? rigid.spec.poses.stow, {
      avoid: item === undefined ? avoid : [item, ...avoid],
    })
  }

  /** Whether it has come by a waypoint. It may cut the corner a little rather than
   *  stop there. */
  private passed(via: readonly number[]) {
    const { joints, spec } = this.rigid
    return drivenJoints(spec).every(
      (j, i) => Math.abs(joints[i] - via[i]) < Math.min(0.12 * j.rate, 0.25),
    )
  }
  private way(goal: readonly number[], trip: Trip, spots: readonly Chassis[]) {
    const { known = [], avoid, detour, start } = trip
    const { rigid, via } = this
    const open = (to: readonly number[], from?: readonly number[]) =>
      spots.every((chassis) => rigid.canSwing(to, { chassis, from, avoid }))
    if (via && detour !== 'last' && open(via)) return [via, goal]
    if (via && !detour) return
    if (open(goal)) return [goal]
    if (via && detour === 'last' && open(via)) return [via, goal]
    if (via && start && open(start) && open(via, start)) return [start, via, goal]
    const others = known.filter((pose) => !same(pose, goal))
    for (let i = 0; i < Math.min(tries, others.length); i++) {
      const pose = others[this.next++ % others.length]
      if (open(pose) && open(goal, pose)) return [pose, goal]
    }
  }
}
