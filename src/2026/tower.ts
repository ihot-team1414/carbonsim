import type { Alliance } from '../../shared/game'
import type { Body } from '../../shared/physics'
import { cos, gravity, mechanismOf, type RigidRobot } from '../../shared/physics/rigid'
import { hypot, identity, relative, rotate } from '../../shared/physics/rigid/math'
import { across, along, barRadius, barX, homeYaw, inch, rungs, tower } from './measurements'
import {
  folded,
  half,
  hookExtension,
  hookHome,
  hookRadius,
  hookReach,
  hookTravel,
  shoe,
} from './robot'

export const dockingX = barX + hookRadius
const idle = [...folded]
const clear = 0.029 // m the shoe rises above its seat to pass the toe over a pipe
// The rear bumper overlaps both uprights. Drawing the loaded hooks in to here
// rests the frame against them, so the robot climbs level instead of tipping.
const uprightFace = barX + (3.51 / 2) * inch
const snug = barX - uprightFace + hookRadius - half
const loadedFork = hookExtension - snug - 0.0005
// Chassis height that brings the next pipe within reach, then the final stop.
const lifts = [0.27, 0.73, 1.17]
const autoLift = 0.16

export function linedUp(side: Alliance, b: Readonly<Body>) {
  return (
    Math.abs(along(side, b.x) - dockingX) < 0.011 &&
    // The feet have to meet both uprights, or the robot turns about one.
    Math.abs(across(side, b.z) - tower) < 0.02 &&
    cos(b.yaw - homeYaw(side)) > 0.9998 &&
    hypot(b.vx, b.vz) < 0.07 &&
    Math.abs(b.omega) < 0.1
  )
}

// Alternating pairs of hooks. The controller moves the slides and reads the
// hook loads. The suspension solver carries the robot, swings it and drops it.
export class Climber {
  /** The rung now carrying the robot, and the one its other pair just left. */
  private rung = -1
  private returning = false
  private probing = false
  private descending = false
  private lastRise = 0
  private stalled = 0
  private clearing = 0
  private retreats = 0
  private missing = 0
  constructor(readonly side: Alliance) {}

  get engaged() {
    return this.rung >= 0 || this.probing
  }

  // A loose ball can lodge between the parked shoe and the back of the
  // launcher. Watch the unloaded slide encoder. Back off and move the
  // shoe partway out to give the ball room to roll under the hood. If that
  // jams as well, fold right down before the next try.
  private clearPawl(q: readonly number[], goal: number, dt: number) {
    if (this.clearing <= 0) {
      if (q[0] > 0.1 || q[1] >= goal - 0.005 || q[1] > this.lastRise + 0.003) {
        this.lastRise = q[1]
        this.stalled = 0
        return false
      }
      this.stalled += dt
      if (this.stalled < 0.2) return false
      this.clearing = 0.5
      this.retreats++
      this.lastRise = this.stalled = 0
    }
    this.clearing -= dt
    return true
  }

  private pipe(rung: number) {
    return this.side + '-rung-' + rung
  }
  private load({ hanging }: RigidRobot, rung: number) {
    let force = 0
    for (const l of hanging?.loads ?? [])
      if (l.fixture === this.pipe(rung) && l.link === 'lift' + (rung % 2)) force += l.force
    return force
  }
  /** Joint values that rest a shoe on a pipe, in the tilted chassis frame. */
  private seat(robot: RigidRobot, rung: number) {
    const base = robot.link('base')
    const { position } = relative(base, {
      position: [along(this.side, barX), rungs[rung], across(this.side, tower)],
      rotation: identity,
    })
    return { fork: -position[0] - hookHome, lift: position[1] + barRadius + shoe }
  }

  /** Levels follow the lowest corner of the bumper, once only hooks and the
   * tower itself carry the robot. */
  level(robot: RigidRobot) {
    // A hook can unload for an instant in a swing without leaving its pipe.
    const { hanging } = robot
    if (this.rung < 0 || !hanging || hanging.floor > 0) return 0
    if (!hanging.bars.includes(this.pipe(this.rung))) return 0
    const { position, rotation } = robot.link('base')
    let bottom = Infinity
    for (const x of [-half, half])
      for (const z of [-half, half])
        bottom = Math.min(bottom, position[1] + rotate(rotation, [x, 0.0635, z])[1])
    return bottom > rungs[1] + barRadius ? 3 : bottom > rungs[0] + barRadius ? 2 : 1
  }

  /** Joint targets for both pairs, or undefined to leave them parked. */
  step(
    robot: RigidRobot,
    body: Readonly<Body>,
    dt: number,
    request: boolean,
    auto: boolean,
    disabled: boolean,
  ) {
    const q = robot.joints.slice(2)
    const joints = mechanismOf(robot.spec).driven.slice(2)
    const { hanging } = robot
    joints.forEach(({ id }) => robot.limit(id))
    if (this.rung >= 0) {
      this.missing = hanging?.bars.includes(this.pipe(this.rung)) ? 0 : this.missing + dt
      // Knocked off. Fold up on the way down and start again from the carpet.
      if (this.missing > 0.2 && !this.descending) {
        this.rung = -1
        this.returning = this.probing = false
        this.missing = 0
      }
    }
    // Brakes hold the slides when disabled. They cannot hold a hook on a pipe.
    if (disabled) {
      return this.engaged || hanging ? q : undefined
    }
    if (this.descending) return this.release(robot, q)
    if (this.rung < 0 && hanging && !hanging.bars.length) return idle

    // An Auto Level 1 may be released again at the beginning of Teleop.
    if (this.rung === 0 && !request && !auto && !this.probing) {
      this.descending = true
      return this.release(robot, q)
    }
    const move: number[] = [...idle]
    const loaded = (this.rung % 2) * 2
    if (this.rung >= 0) {
      move[loaded] = loadedFork
      const free = 2 - loaded
      if (this.returning) {
        // Pay out the old pair until the new one has all the weight. Then
        // lift its toes over the pipe before sliding it home.
        const old = this.rung - 1
        const seat = this.seat(robot, old)
        move[loaded + 1] = q[loaded + 1]
        move[free] = q[free]
        if (this.load(robot, old) > 0) {
          move[free + 1] = hookTravel
          robot.limit(joints[free + 1].id, 0.2)
        } else {
          move[free + 1] = Math.min(hookTravel, seat.lift + clear)
          if (q[free + 1] > seat.lift + clear - 0.004 || q[free] < hookExtension - 0.045)
            move[free] = 0
          if (q[free] < 0.004) this.returning = false
        }
        return move
      }
      const target = auto ? autoLift : lifts[this.rung]
      const height = robot.link('base').position[1]
      const left = target - height
      if (!request) {
        move[loaded + 1] = q[loaded + 1]
        return move
      }
      // Keep closing on that height, or a slide still moving coasts past it.
      move[loaded + 1] = q[loaded + 1] - left
      robot.limit(joints[loaded + 1].id, 0.275)
      if (left > 0.002 || this.rung === 2 || auto) return move
    }

    if (!request || (!this.engaged && !linedUp(this.side, body))) {
      this.probing = false
      this.lastRise = this.stalled = this.clearing = this.retreats = 0
      return this.rung >= 0 ? move : undefined
    }
    this.probing = true
    const next = this.rung + 1,
      i = (next % 2) * 2
    const seat = this.seat(robot, next)
    const over = Math.min(hookTravel, seat.lift + clear)
    if (this.rung < 0 && this.clearPawl(q, over, dt))
      return this.retreats % 2 ? [0.058, 0.405, 0, folded[3]] : idle
    const reach = Math.max(0, Math.min(hookReach, seat.fork))
    if (this.load(robot, next) > 0) {
      this.returning = next > 0
      this.rung = next
      this.probing = false
      move[i] = q[i]
      move[i + 1] = q[i + 1]
      return move
    }
    const above = q[i + 1] > over - 0.004
    const extended = Math.abs(q[i] - reach) < 0.004
    move[i + 1] = over
    // Hold the toe short of the pipe until it is high enough to pass over.
    move[i] = above || q[i] > 0.1 ? reach : Math.min(q[i], 0.06)
    if (extended) {
      move[i + 1] = seat.lift - 0.02
      robot.limit(joints[i + 1].id, 0.3)
    }
    return move
  }

  /** Let the robot down on its wheels, then unhook and fold. */
  private release(robot: RigidRobot, q: readonly number[]) {
    const joints = mechanismOf(robot.spec).driven.slice(2)
    const { hanging } = robot
    const seat = this.seat(robot, 0)
    const over = Math.min(hookTravel, seat.lift + clear)
    if (hanging && this.load(robot, 0) > 0) {
      robot.limit(joints[1].id, 0.3)
      // Stay against the uprights until the tyres take the weight.
      return [hanging.floor > 0 ? hookExtension : loadedFork, hookTravel, 0, folded[3]]
    }
    if (q[0] > 0.004) {
      const past = q[1] > over - 0.004 || q[0] < hookExtension - 0.045
      return [past ? 0 : q[0], over, 0, folded[3]]
    }
    this.descending = this.probing = false
    this.rung = -1
    return idle
  }
}
