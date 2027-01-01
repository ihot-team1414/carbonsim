import type { Alliance, Input } from '../../shared/game'
import { stop, type Base, type Twist } from '../../shared/physics'
import { cos, hypot, sin } from '../../shared/physics/rigid/math'
import type { RigidRobot, Vec3 } from '../../shared/physics/rigid'
import { draw } from '../../shared/sim'
import { Escape } from '../../shared/planning'
import { dock } from './climb'
import {
  autonomous,
  center,
  cubeWidth,
  duration,
  endgame,
  exchangeZ,
  fenceHalfX,
  forward,
  fromWall,
  mid,
  opposite,
  platformHalf,
  ramp,
  scaleEdge,
  signs,
  switchEdge,
  switchX,
  trayHalfX,
  type Layout,
  type Sign,
} from './dimensions'
import { along, delta, facing, floorPlan, gap, Navigator } from './navigation'
import {
  half,
  halfLength,
  floor,
  hookReach,
  hookTravel,
  jawTravel,
  pocket,
  portalHeight,
  portalDistance,
  preload,
  robot,
  slide,
} from './robot'
import { columns, portal, type Power } from './stations'
import type { Owners } from './scoring'
import type { Frame, Observation } from './vision'

type Goal = 'switch' | 'away' | 'scale' | 'exchange'
type Job = 'scale' | 'switch' | 'exchange'
type Pickup = { cube: Observation; entry: Base; finish: Base; start: number; closing?: number }
type Sweep = { phase: 'back' | 'turn' | 'intake' | 'return'; until: number; yaw: number }
export const roles: Job[] = ['scale', 'switch', 'exchange']
// A staged row sits against the midfield face of each Switch fence.
// Leave space for a floor cube under the fork, plus 5 cm of approach margin.
const midfieldStop = fenceHalfX + cubeWidth + halfLength + 0.05
const heading = (side: Alliance) => (side === 'blue' ? 0 : Math.PI)
export function start(side: Alliance, job: Job, layout: Layout): Base {
  const sign = forward(side)
  const lane = job === 'switch' ? 0.47 : layout.scale * (job === 'scale' ? 2.875 : -2.875)
  return { x: fromWall(side, halfLength), z: center + sign * lane, yaw: heading(side) }
}

const isPower = (pose: string): pose is Power => columns.some((p) => p === pose)
const cocked = [preload, 0, 2.21, hookTravel, 0]
const wind = [preload, 0, 1.56, hookTravel, 0]
const outtake = (goal: Goal) => (goal === 'exchange' ? 0.66 : goal === 'scale' ? 0.36 : 0.44)

const plateTop = 1.87 // m, above the raised end of a tipped plate and its rim
const forkFront = 0.275 // m from the fork's joint to the front of the jaws

// Keep the bottom of a held crate above the bumper until the slider is clear.
export function aim(r: RigidRobot, pose: string) {
  const [lift, extension] = r.joints
  const target = robot.poses[pose]
  const fork = along(r.chassis, pocket + extension)
  const overScale =
    Math.abs(fork.x - mid) < trayHalfX + 0.31 && Math.abs(fork.z - center) < scaleEdge + 0.31
  // Coming down on the scale would lift the robot. Pull the fork out first.
  if (overScale && lift > plateTop && target[0] < plateTop)
    r.aim([robot.poses.scale[0], 0, ...target.slice(2)])
  else if (target[0] < 0.348 && extension < slide - 0.003) r.aim([preload, slide, 1.15, 0, 0])
  else if (target[1] < slide && lift < 0.348) r.aim([preload, slide, 1.15, 0, 0])
  else if (target[1] < extension && Math.abs(fork.z - center) > center - 0.31) {
    // The front and rear rollers can straddle a guardrail. Keep the fork
    // high until the jaws (31 cm around the pocket) are back in the field.
    r.aim([robot.poses.switch[0], ...target.slice(1)])
  } else r.aim(pose)
}

type Delivery = { goal: Goal; until: number }
export type Feedback = {
  body: Base & Twist
  frame: Frame
  time: number
  owners: Owners
  vault: number
  latched: boolean
}

export class Driver {
  readonly nav = new Navigator()
  private readonly escape: Escape
  private pickup?: Pickup
  private avoid = new Map<number, number>()
  private retreat?: { target: Base; until: number }
  private releasing?: Delivery
  private jamSince?: number
  private goal?: Goal
  private ran = false
  private stage = false
  private swapped = false
  private crossing?: { since: number; home: number; detour?: Base }
  private blocked?: { since: number; distance: number }
  private sweep?: Sweep | 'done'
  private lower?: number
  private caught = false
  private shots = 0
  private loading?: { sign: Sign; start: number; at?: number }
  private nextDoor = false
  private collected = 0
  private lastSearch = 0
  private search = 0
  private held = false
  private sideSign: 1 | -1
  private cruise: number
  private manual = false
  selected = 'carry'
  status = 'Seating preload'
  target?: Vec3
  constructor(
    readonly side: Alliance,
    readonly job: Job,
    readonly layout: Layout,
    seed: number,
  ) {
    this.sideSign = forward(side)
    this.escape = new Escape(draw(seed, 31) < 0.5 ? 1 : -1)
    this.cruise = 2.75 + draw(seed, 24) * 0.62
  }
  private local(x: number, z: number, reverse = false): Base {
    return {
      x: fromWall(this.side, x),
      z: center + z * this.sideSign,
      yaw: heading(this.side) + (reverse ? Math.PI : 0),
    }
  }
  private goalPose(goal: Goal, back: boolean) {
    const offset = this.shots % 2 === 0 ? 0.258 : 0.572
    if (goal === 'scale') return this.local(mid - 1.323, this.layout.scale * (scaleEdge - offset))
    if (goal === 'exchange')
      return {
        x: fromWall(this.side, 0.904),
        z: exchangeZ(this.side),
        yaw: heading(this.side) + Math.PI,
      }
    const z = this.layout.switch * (switchEdge - offset)
    return goal === 'away'
      ? this.local(2 * mid - switchX - midfieldStop, z)
      : this.local(switchX + (back ? midfieldStop : -1.374), z, back)
  }
  private objective(f: Feedback): Goal {
    if (this.manual) {
      if (this.selected === 'switch' || this.selected === 'scale') return this.selected
      if (this.selected === 'exchange' || isPower(this.selected)) return 'exchange'
      return f.owners[this.side] !== this.side ? 'switch' : 'scale'
    }
    if (this.job === 'exchange' && f.vault < 9) return 'exchange'
    if (this.job === 'scale') return 'scale'
    if (f.owners[this.side] !== this.side || f.time < autonomous || this.shots < 2) return 'switch'
    return 'away'
  }
  private point(p: Base, y = 0.09) {
    this.target = [p.x, y, p.z]
  }
  private drive(
    f: Feedback,
    to: Base,
    speed = this.cruise,
    avoid = true,
    piles = true,
    deck = this.stage || !!this.retreat,
  ) {
    const traffic = avoid ? f.frame.traffic : []
    const way = this.nav.go(f.time, f.body, to, speed, traffic, piles, deck)
    // Under the rung it watches its own progress and clears whatever is in the way.
    if (this.blocked || (this.sweep && this.sweep !== 'done')) return way
    // Leaning on a partner, or with a wheel off the ramp, it can push for ever.
    return this.escape.drive(f.time, way, f.body)
  }
  /** Another robot stands where the fork comes down. */
  private crowded(f: Feedback) {
    const [c, s] = [cos(f.body.yaw), sin(f.body.yaw)]
    return f.frame.traffic.some((b) => {
      const dx = b.x - f.body.x,
        dz = b.z - f.body.z
      const ahead = dx * c + dz * s
      return ahead > 0 && ahead < halfLength + slide + 0.65 && Math.abs(dz * c - dx * s) < 0.8
    })
  }
  // A diagonal crate can stall both front wheels. After sustained load open
  // the opposing slides. Contact, gravity and tread speed do the rest.
  private discharge(r: RigidRobot, time: number, pose: string, goal: Goal) {
    if (!r.gripping.some((p) => p.force > 155) && r.joints[4] < 0.004) this.jamSince = undefined
    else this.jamSince ??= time
    if (this.jamSince !== undefined && time - this.jamSince >= 0.084) {
      r.aim([...robot.poses[pose].slice(0, 4), jawTravel])
      this.status = 'Opening intake jaws'
    }
    r.eject(outtake(goal))
  }
  private score(r: RigidRobot, f: Feedback) {
    const { body, time } = f
    const goal = (this.goal ??= this.objective(f))
    if (goal === 'exchange' && !this.ran && time < autonomous) {
      const start = this.local(3.182, -this.layout.scale * 3.018)
      r.aim('carry')
      if (gap(start, body) > 0.23) return this.drive(f, start)
      this.ran = true
    }
    const home = fromWall(this.side, body.x)
    const back = goal === 'switch' && home > switchX
    const to = this.goalPose(goal, back)
    const d = gap(body, to)
    const pose = goal === 'away' ? 'switch' : goal
    this.status =
      goal === 'away'
        ? 'Challenge their switch'
        : goal === 'exchange'
          ? 'Feed the exchange'
          : 'Load the ' + goal
    this.point(
      along(to, goal === 'exchange' ? 0.9 : 1.36),
      goal === 'scale' ? 1.72 : goal === 'exchange' ? 0.2 : 0.48,
    )
    const extending =
      d < (goal === 'scale' ? 2.05 : 1.53) &&
      facing(body, to) < 0.43 &&
      // Under the raised end of a plate the fork would lift against it.
      (goal !== 'scale' || r.joints[0] > plateTop || home < mid - trayHalfX - forkFront - slide)
    aim(r, extending ? pose : 'carry')
    // Raise outside the plate footprint, then bring the bumper into our
    // 72 inch null territory for a short delivery over the lip (G09).
    // With the mast up it tips over where it would only lean with the mast down.
    const pace = r.joints[0] > 0.9 ? Math.min(this.cruise, 1.2) : this.cruise
    if (goal === 'scale' && (r.joints[0] < 2.094 || r.joints[1] < slide - 0.014 || !extending)) {
      return this.drive(f, along(to, -0.266), pace, d > 1.3)
    }
    if (
      d < (goal === 'scale' ? 0.041 : 0.063) &&
      facing(body, to) < 0.055 &&
      hypot(body.vx, body.vz) < 0.24 &&
      Math.abs(r.joints[0] - robot.poses[pose][0]) < 0.025 &&
      r.joints[1] > slide - 0.012 &&
      (time >= autonomous || goal !== 'exchange')
    ) {
      this.releasing = { goal, until: time + 0.43 }
      this.shots++
      this.jamSince = undefined
      this.discharge(r, time, pose, goal)
      return stop
    }
    return this.drive(f, to, pace, d > 1.2)
  }
  private choose(f: Feedback) {
    const { body, frame, time } = f
    let best: Pickup | undefined,
      cost = Infinity
    for (const cube of frame.cubes) {
      if ((this.avoid.get(cube.id) ?? 0) > time) continue
      const x = fromWall(this.side, cube.x),
        z = (cube.z - center) * this.sideSign
      // Each specialist's first look is at its own drafting lane. Do not
      // harvest the protected pile on the far side of the opponents' switch.
      if (x > 2 * mid - switchX + 0.59 || x < 0.13 || (time < autonomous && x > mid - 0.28))
        continue
      if (!this.manual) {
        if (this.job === 'exchange' && f.vault < 9 && x > switchX && time < 90) continue
        if (this.job !== 'exchange' && x < switchX && time < 85) continue
        if (this.job === 'scale' && z * this.layout.scale < -0.14 && time < 24) continue
        if (this.job === 'switch' && z * this.layout.scale > 0.14 && time < 24) continue
      }
      for (let i = 0; i < 4; i++) {
        const yaw = cube.yaw + (i * Math.PI) / 2
        const target = { ...cube, yaw }
        const entry = along(target, -1.116),
          finish = along(target, -0.613)
        if (
          !floorPlan.fieldClear(entry.x, entry.z, 0.515) ||
          !floorPlan.fieldClear(finish.x, finish.z, 0.42)
        )
          continue
        const blocking = frame.cubes.some((p) => p.id !== cube.id && gap(p, finish) < 0.449)
        const lateral = Math.abs(sin(yaw))
        const preferred = x < switchX ? 1 : x < mid ? -1 : 1
        const approach = preferred * this.sideSign * cos(yaw)
        const distance =
          gap(body, entry) +
          (blocking ? 2.7 : 0) +
          0.22 * facing(body, entry) +
          0.58 * lateral -
          0.76 * approach +
          (this.job === 'scale' ? Math.max(0, -z * this.layout.scale) : 0)
        if (distance < cost) {
          cost = distance
          best = { cube, entry, finish, start: time }
        }
      }
    }
    return best
  }
  private backOut(f: Feedback, seconds = 0.55) {
    this.retreat = { target: along(f.body, -0.403), until: f.time + seconds }
  }
  private fromPortal(r: RigidRobot, f: Feedback): Twist {
    const { body, time } = f
    const own = this.sideSign * this.layout.scale * (this.job === 'scale' ? 1 : -1)
    const sign: Sign = (this.nextDoor ? -own : own) > 0 ? 1 : -1
    const trip = (this.loading ??= { sign, start: time })
    const door = portal(opposite(this.side), trip.sign)
    const to = { ...along(door, portalDistance), yaw: door.yaw + Math.PI }
    this.point(door, 0.648)
    this.status = 'Meet the portal'
    if (gap(body, to) < 1.48 && facing(body, to) < 0.4 && !this.crowded(f)) {
      r.aim([portalHeight, slide, 1.15, 0, 0])
      r.intake()
    } else {
      aim(r, 'stow')
      r.stop()
    }
    if (gap(body, to) < 0.088) trip.at ??= time
    if (time - trip.start > 10.5 || (trip.at && time - trip.at > 2.9)) {
      this.nextDoor = !this.nextDoor
      this.loading = undefined
      this.backOut(f)
      return stop
    }
    return this.drive(f, to, this.cruise, gap(body, to) > 1.05)
  }
  private collect(r: RigidRobot, f: Feedback): Twist {
    const { time, body, frame } = f
    if (this.loading) return this.fromPortal(r, f)
    const found = (this.pickup ??= this.choose(f))
    if (!found) {
      r.stop()
      aim(r, 'stow')
      const bank = this.job === 'exchange' && f.vault < 9
      if (time >= autonomous && !bank && this.job !== 'exchange' && this.collected < 6)
        return this.fromPortal(r, f)
      const lane = this.layout.scale * (this.job === 'scale' ? 1 : -1)
      if (time - this.lastSearch > 5) {
        this.lastSearch = time
        this.search++
      }
      const sweep = this.search % 4
      const target = bank
        ? this.local(1.63, ((sweep % 3) - 1) * 0.67)
        : time < autonomous || sweep === 0
          ? this.local(6.27, lane * 1.48, true)
          : sweep === 1
            ? this.local(6.28, -lane * 1.42, true)
            : sweep === 2
              ? this.local(9.985, lane * 2.2)
              : this.local(10.18, -lane * 1.4)
      this.point(target)
      this.status = 'Find a loose cube'
      return this.drive(f, target)
    }
    const seen = frame.cubes.find((p) => p.id === found.cube.id)
    if (seen && !found.closing && gap(seen, found.cube) < 0.28) {
      const yaw = found.entry.yaw
      found.cube = seen
      found.entry = along({ ...seen, yaw }, -1.116)
      found.finish = along({ ...seen, yaw }, -0.613)
    }
    this.point({ ...found.cube, yaw: 0 }, 0.15)
    if (
      time - found.start > 7 ||
      (found.closing && time - found.closing > 2.27) ||
      (seen && gap(found.cube, seen) > 0.34 && !r.gripping.length)
    ) {
      this.avoid.set(found.cube.id, time + 4.95)
      this.pickup = undefined
      this.backOut(f)
      r.stop()
      return stop
    }
    const dist = gap(body, found.entry),
      turn = facing(body, found.entry)
    if (!found.closing && dist < 0.109 && turn < 0.09) found.closing = time
    const close = !!found.closing
    // A lowered fork would end up under their bumper.
    if (!r.gripping.length && dist < 0.7 && this.crowded(f)) {
      this.status = 'Wait for the cube'
      aim(r, 'stow')
      r.stop()
      if (found.closing) {
        this.avoid.set(found.cube.id, time + 1.5)
        this.pickup = undefined
        this.backOut(f)
      }
      return stop
    }
    this.status = close ? 'Draw cube into rollers' : 'Line up intake'
    const ready = (dist < 0.503 && turn < 0.33) || close
    aim(r, ready ? 'floor' : 'stow')
    if (ready) r.intake()
    else r.stop()
    if (close && r.joints[0] < 0.173 && r.joints[1] > slide - 0.017) {
      if (r.gripping.length && gap(body, found.finish) < 0.126) return stop
      return this.drive(f, found.finish, 1.18, false, false)
    }
    return this.drive(f, found.entry, this.cruise, dist > 1.09, false)
  }
  private parkingLane(f: Feedback) {
    if (this.job === 'scale') return 0
    const lane = this.job === 'switch' ? this.layout.scale : -this.layout.scale
    if (this.swapped) return -lane
    const assigned = dock(this.side, lane)
    const other = dock(this.side, -lane)
    const occupied = (at: Base) => f.frame.traffic.some((b) => gap(b, at) < halfLength)
    // A partner may already be on the deck in our usual lane. The closer
    // robot keeps the berth and the arriving one takes the open side.
    if (
      gap(f.body, other) < halfLength ||
      (gap(f.body, assigned) > 2 * half && occupied(assigned) && !occupied(other))
    ) {
      this.swapped = true
      this.stage = false
      return -lane
    }
    return lane
  }
  // The scale has two narrow passages. If traffic stops our progress
  // towards home, cross behind the scale and come back the other way.
  private returnRoute(f: Feedback, entry: Base) {
    const { body, time } = f
    const home = fromWall(this.side, body.x)
    const dz = body.z - center
    if (this.crossing?.detour) {
      if (gap(body, this.crossing.detour) > 0.25) return this.crossing.detour
      this.crossing = undefined
    }
    if (home < mid || home > mid + 2.5 || Math.abs(dz) < scaleEdge) {
      this.crossing = undefined
    } else if (!this.crossing || home < this.crossing.home - 0.2) {
      this.crossing = { since: time, home }
    } else if (
      time - this.crossing.since > 1.2 &&
      f.frame.traffic.some((b) => gap(body, b) < 1.6)
    ) {
      this.crossing.detour = {
        x: fromWall(this.side, mid + 2),
        z: center - Math.sign(dz) * 1.3,
        yaw: entry.yaw,
      }
      return this.crossing.detour
    }
    return entry
  }
  // A cube pinned against the tower can stop the rear bumper short. The
  // low camera cannot see over the deck, so try the intake down the known
  // centre lane once, only after a sustained stall with no robot in sight.
  private clearRamp(r: RigidRobot, f: Feedback, entry: Base, to: Base, sweep: Sweep) {
    const drive = (at: Base) => this.drive(f, at, 1.3, false, false)
    const front = { ...entry, yaw: sweep.yaw }
    const clear = gap(f.body, entry) < 0.16
    this.status = 'Clear the ramp'
    if (f.time >= sweep.until && sweep.phase !== 'intake') {
      this.stage = false
      this.sweep = 'done'
      aim(r, 'stow')
      return stop
    }
    if (sweep.phase === 'back' && !clear) {
      r.aim(cocked)
      return drive(entry)
    }
    if (sweep.phase === 'back') sweep.phase = 'turn'
    if (sweep.phase === 'turn' && clear && facing(f.body, front) < 0.09) {
      sweep.phase = 'intake'
      sweep.until = f.time + 2.4
    }
    if (sweep.phase === 'intake' && f.time < sweep.until && !r.held.length) {
      const reach = { ...along(to, 0.14), yaw: front.yaw }
      const d = gap(f.body, reach)
      const extended = r.joints[1] >= slide - 0.01
      r.aim([extended && d < 0.5 ? floor : preload, slide, 1.15, 0, d > 0.12 ? jawTravel : 0])
      r.intake()
      return drive(extended ? reach : front)
    }
    aim(r, 'stow')
    if (sweep.phase === 'intake') {
      sweep.phase = 'return'
      sweep.until = f.time + 1.4
    }
    if (sweep.phase === 'return' && clear) {
      this.stage = false
      this.sweep = 'done'
      return stop
    }
    return drive(front)
  }
  private park(r: RigidRobot, f: Feedback) {
    const lane = this.parkingLane(f)
    const climbing = lane === 0
    const to = dock(this.side, lane)
    const entry = along(to, 0.946)
    const distance = gap(f.body, entry)
    const turning = facing(f.body, entry) >= 0.25
    if (!turning && (distance < 0.185 || (!climbing && gap(f.body, to) < halfLength)))
      this.stage = true
    // A rotating bumper can catch its neighbor in the narrow parking lanes.
    // Leave a full diagonal between centers during the turn, even after a shove.
    if (turning && (this.stage || distance < 2 * halfLength))
      entry.z = to.z = center + lane * 2 * hypot(halfLength, half)
    this.point(to, climbing ? 2.134 : 0.11)
    r.stop()
    if (this.sweep && this.sweep !== 'done') return this.clearRamp(r, f, entry, to, this.sweep)
    if (!this.stage) {
      aim(r, 'stow')
      this.status = climbing ? 'Approach the rung' : 'Approach platform'
      // Change lanes on the carpet between switch and ramp. Cutting across
      // the deck can drive a teammate out from underneath the rung.
      if (lane && (f.body.z - center) * lane < 0) {
        const aisle = switchX + fenceHalfX + 0.86
        // Two robots cannot pass there. Let the climber go up first.
        const held = f.frame.traffic.some((b) => {
          const out = fromWall(this.side, b.x)
          return Math.abs(b.z - center) < 0.9 && out > switchX + fenceHalfX && out < aisle + 1
        })
        if (held && Math.abs(f.body.z - center) > 0.85) {
          this.status = 'Wait for the climber'
          return stop
        }
        entry.x = fromWall(this.side, aisle)
        if (fromWall(this.side, f.body.x) > aisle + 0.35 && Math.abs(f.body.z - center) > half)
          entry.z = center - lane * (platformHalf + ramp + half)
      }
      return this.drive(f, this.returnRoute(f, entry), 2.85, true, false, true)
    }
    if (climbing) {
      // Aim the rear hook using odometry. A small yaw error can put the
      // hook over the bar even if a bumper is held off the centre line.
      const hook = along(f.body, -hookReach)
      const rung = along(to, -hookReach)
      const speed = hypot(f.body.vx, f.body.vz) + hookReach * Math.abs(f.body.omega)
      const aligned =
        Math.abs(hook.x - rung.x) < 0.03 &&
        Math.abs(hook.z - rung.z) < 0.075 &&
        facing(f.body, to) < 0.2 &&
        speed < 0.17
      const [, , winch, extension] = r.joints
      if (!this.lower && aligned && winch > 2.181 && extension > hookTravel - 0.006)
        this.lower = f.time
      if (f.latched) {
        this.caught = true
        this.lower ??= f.time
      } else if (this.lower && (this.caught || f.time - this.lower > 1.3)) {
        // A bump can unload the hook with its tip still behind the rung.
        // Raise it in place before realigning so it cannot snag on retraction.
        this.lower = undefined
        this.caught = false
      }
      r.aim(this.lower ? wind : cocked)
      this.status = f.latched
        ? 'Winch locked'
        : this.lower
          ? 'Engage hook'
          : 'Raise hook above rung'
      if (this.lower || winch < 2.176) return stop
      // The mast takes longer to rise than a bumper impact takes to turn
      // the chassis. Square up outside the parked robots before backing in.
      if (turning) return this.drive(f, entry, 1.19, false, false)
      const remaining = gap(f.body, to)
      if (
        remaining > 0.055 &&
        remaining < halfLength &&
        f.time < duration - 11 &&
        !this.sweep &&
        !r.held.length &&
        !f.frame.traffic.some((b) => gap(b, to) < halfLength)
      ) {
        // A compressed crate can keep the bumper oscillating. Watch for
        // forward progress over the whole interval, even through rebounds.
        if (!this.blocked || remaining < this.blocked.distance - 0.025)
          this.blocked = { since: f.time, distance: remaining }
        if (f.time - this.blocked.since > 0.75) {
          // Bias the fork toward the loaded end of the rear bumper.
          const lean = delta(f.body.yaw - to.yaw)
          const yaw = heading(this.side) + Math.max(-0.2, Math.min(0.2, 6 * lean))
          this.sweep = { phase: 'back', until: f.time + 4, yaw }
          this.blocked = undefined
          return this.clearRamp(r, f, entry, to, this.sweep)
        }
      } else this.blocked = undefined
    } else {
      this.status = 'Park on the platform'
      aim(r, 'stow')
    }
    return this.drive(f, to, 1.19, false, false)
  }
  private hand(r: RigidRobot, f: Feedback, input: Input) {
    const door = signs.map((s) => portal(opposite(this.side), s)).find((p) => gap(f.body, p) < 1.57)
    const collecting = input.intake && !r.held.length
    const pose = this.selected === 'climb' && f.time < endgame ? 'carry' : this.selected
    if (door && collecting) r.aim([portalHeight, slide, 1.15, 0, 0])
    else aim(r, collecting ? 'floor' : pose)
    if (input.eject)
      this.discharge(
        r,
        f.time,
        pose,
        pose === 'scale' ? 'scale' : pose === 'switch' ? 'switch' : 'exchange',
      )
    else if (collecting) r.intake()
    else r.stop()
    this.status =
      door && collecting
        ? 'Face portal · Assist to align'
        : r.held.length
          ? 'Cube secured · ' + pose
          : collecting
            ? 'Intake running'
            : pose === 'floor'
              ? 'Rollers ready'
              : 'Intake · select a height'
    this.target = undefined
    if (r.held.length) {
      const goal = this.objective(f)
      const to = this.goalPose(goal, fromWall(this.side, f.body.x) > switchX)
      this.point(along(to, goal === 'exchange' ? 0.9 : 1.36), goal === 'scale' ? 1.71 : 0.36)
    } else if (door && collecting) {
      this.point(along(door, portalDistance))
    } else {
      const front = f.frame.cubes.toSorted((a, b) => gap(a, f.body) - gap(b, f.body))[0]
      if (front) this.target = [front.x, 0.15, front.z]
    }
    return { vx: input.vx, vz: input.vz, omega: input.omega }
  }
  driveRobot(r: RigidRobot, f: Feedback, input?: Input): Twist {
    const { time } = f
    this.manual = !!input
    if (!this.releasing && !input?.eject) this.jamSince = undefined
    if (input?.pose && Object.hasOwn(robot.poses, input.pose)) {
      this.selected = input.pose
      this.goal = undefined
    }
    if (time < 0.165) {
      r.intake()
      return stop
    }
    const hanging = f.latched || this.lower
    const end =
      time >= endgame &&
      (hanging ||
        (input
          ? (input.special && !isPower(this.selected)) ||
            (input.assist && this.selected === 'climb')
          : time >= (this.job === 'scale' ? 125 : this.job === 'switch' ? 127 : 130)))
    if (end) return this.park(r, f)
    this.stage = false
    this.crossing = this.blocked = this.sweep = undefined
    if (input?.assist && input.intake && !r.held.length && !this.loading) {
      const sign = signs.find((s) => gap(f.body, portal(opposite(this.side), s)) < 1.9)
      if (sign) {
        this.pickup = undefined
        this.loading = { sign, start: time }
      }
    }
    if (input && !input.assist) {
      this.loading = this.pickup = this.retreat = this.releasing = this.goal = undefined
      this.held = !!r.held.length
      return this.hand(r, f, input)
    }
    if (this.releasing) {
      if (time < this.releasing.until) {
        const { goal } = this.releasing
        this.discharge(r, time, goal === 'away' ? 'switch' : goal, goal)
        return stop
      }
      this.releasing = undefined
      this.goal = undefined
      this.backOut(f)
      r.stop()
    }
    const held = !!r.held.length
    if (held && !this.held) {
      this.pickup = undefined
      if (this.loading) this.collected++
      this.loading = undefined
      if (time > 0.5) this.backOut(f, 0.48)
    }
    this.held = held
    if (this.retreat) {
      if (time < this.retreat.until) {
        r.stop()
        aim(r, 'carry')
        return this.drive(f, this.retreat.target, 1.38, false, false)
      }
      this.retreat = undefined
    }
    if (held) {
      r.stop()
      return this.score(r, f)
    }
    this.goal = undefined
    return this.collect(r, f)
  }
}
