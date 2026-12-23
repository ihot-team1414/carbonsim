import {
  armAcceleration,
  armSpeed,
  degree,
  design,
  inch,
  poses,
  type JointSpec,
  type Pose,
} from './design'

const { abs, max, min, sign, sqrt } = Math

// A joint under a trapezoidal profile. Each step picks the fastest speed that
// can still stop at the goal, so a goal may change at any time without a jump.
export class Joint {
  q: number
  v = 0
  constructor(readonly spec: JointSpec) {
    this.q = spec.home
  }
  step(dt: number, goal: number, { a, v: top }: { a: number; v: number } = this.spec) {
    const { min: lo, max: hi } = this.spec
    const target = max(lo, min(hi, goal))
    const error = target - this.q
    const s = sign(error) || 1
    const e = abs(error),
      v = this.v * s
    const half = (a * dt) / 2
    // The last step ends on the goal instead of a few microns past it.
    if (v >= 0 && v <= a * dt && e <= (v * dt) / 2 + 1e-7) {
      this.q = target
      this.v = 0
      return
    }
    const reach = e - (v * dt) / 2
    const stopping = reach > 0 ? -half + sqrt(half * half + 2 * a * reach) : 0
    const u = max(v - a * dt, min(v + a * dt, min(top, stopping)))
    this.q += ((v + u) / 2) * dt * s
    this.v = u * s
  }
  near(goal: number, tolerance: number) {
    return abs(this.q - goal) <= tolerance
  }
  // Seconds to rest at the goal on an unobstructed profile.
  eta(goal: number, { a, v }: { a: number; v: number } = this.spec) {
    const d = abs(goal - this.q)
    return d > (v * v) / a ? d / v + v / a : 2 * sqrt(d / a)
  }
}

// With the pivot below `clear`, the hanging tool and a Coral in it would sweep
// through the folded intake. The arm may only hang straight over the pocket or
// point above the bumper there.
export const clear = poses.hover.lift - 0.4 * inch
const hanging = -106.5 * degree,
  raised = 9 * degree
/** The intake swings through the space under the carriage. */
export const foldClear = 23.5 * inch
export const swept = (q: Pose) => q.lift < clear - 1e-6 && q.arm > hanging && q.arm < raised

export class Lift {
  readonly elevator = new Joint(design.elevator)
  readonly arm = new Joint(design.arm)
  constructor(start: Pose) {
    this.elevator.q = start.lift
    this.arm.q = start.arm
  }
  get pose(): Pose {
    return { lift: this.elevator.q, arm: this.arm.q }
  }
  step(dt: number, goal: Pose) {
    const { elevator, arm } = this
    const from = arm.q
    const inside = from > hanging && from < raised
    const crosses =
      inside ||
      (from <= hanging && goal.arm > hanging) ||
      (from >= raised && goal.arm < raised) ||
      // Momentum still carries the arm toward the swept region.
      (from <= hanging && arm.v > 0) ||
      (from >= raised && arm.v < 0 && goal.arm < raised)
    const height = crosses ? max(goal.lift, clear + 0.2 * inch) : goal.lift
    let angle = goal.arm
    // Hold the arm at the edge until the carriage will be high enough by the
    // time the arm gets there.
    if (elevator.q < clear && !inside) {
      if (from <= hanging && goal.arm > hanging) angle = hanging - 1 * degree
      if (from >= raised && goal.arm < raised) angle = raised + 1 * degree
      if (from <= hanging && from > hanging - 1.5 * degree) angle = min(angle, from)
    }
    elevator.step(dt, height)
    arm.step(dt, angle, this.pace(elevator.q, height))
  }
  // The arm may move as fast as the present height allows, and always plans a
  // stop that is gentle enough for the highest point of the move.
  private pace(now: number, next: number) {
    return { v: armSpeed(now), a: armAcceleration(max(now, next)) }
  }
  at(goal: Pose, lift = 0.35 * inch, angle = 0.9 * degree) {
    return this.elevator.near(goal.lift, lift) && this.arm.near(goal.arm, angle)
  }
  eta(goal: Pose) {
    return max(
      this.elevator.eta(goal.lift),
      this.arm.eta(goal.arm, this.pace((this.elevator.q + goal.lift) / 2, goal.lift)),
    )
  }
}
