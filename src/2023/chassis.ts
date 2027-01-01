// What the drive software asks of a chassis, from where it should be and where
// odometry and the gyro say it is. These are requests. Motors, tyres and whatever
// stands in the way decide what the chassis does.
import { defaultLimits, type Body } from '../../shared/physics'
import type { Point } from '../../shared/planning'
import type { Forecast } from './avoidance'
import { foresight, stride, type Line } from './opponents'
import { stations } from './fieldLayout'
import type { BumperRoll } from './glance'
import { clamp } from './kinematics'
import { slice, type Twist } from './physics'
import { cable } from './terrain'

const { abs, atan2, cos, hypot, max, min, sin, sqrt } = Math
export const turn = (a: number) => atan2(sin(a), cos(a))

/** A chassis on its line: pose and twist wanted at the end of the slice. */
export type Goal = Pick<Body, 'x' | 'z' | 'yaw' | 'vx' | 'vz' | 'omega'>
type Push = Pick<Twist, 'vx' | 'vz'>
/** How long the wheel speed loops take to follow. Asking for the speed that is due
 *  by then keeps an accelerating robot on its line. */
const lag = 0.015 // s, fitted to the engine's own loops

/** The velocity of the goal and a bounded correction toward it. The goal is a slice
 *  ahead of odometry, and part of the way there is covered by then. Close in harder
 *  on the last stretch, where a centimetre counts. */
export function track(own: Body, goal: Goal, slide = false): Push {
  const dx = goal.x - own.x - (goal.vx + own.vx) * slice * 0.5
  const dz = goal.z - own.z - (goal.vz + own.vz) * slice * 0.5
  const gain = 6 + 6 * max(0, 1 - hypot(goal.vx, goal.vz) / 1.5)
  const cap = slide ? min(3.5, 3 * sqrt(hypot(dx, dz))) : 2
  return {
    vx: goal.vx + clamp(gain * dx, -cap, cap),
    vz: goal.vz + clamp(gain * dz, -cap, cap),
  }
}

/** Recorded positions as a driver's line, at the speed that the positions imply. */
export function reference(at: Forecast, t: number, look = false): Line[] {
  const before = at(t - slice)
  const later = look ? Array.from({ length: foresight }, (_, k) => at(t + (k + 1) * stride)) : []
  return at(t).map((r, i) => {
    const last = before[i] ?? r
    const rate = (v: number, most: number) => clamp(v / slice, -most, most)
    return {
      ...r,
      // A recording jumps now and then. No robot does.
      vx: rate(r.x - last.x, 6),
      vz: rate(r.z - last.z, 6),
      omega: rate(turn(r.yaw - last.yaw), 12),
      ...(look && {
        ahead: later.flatMap((all): Point[] => (all[i] ? [[all[i].x, all[i].z]] : [])),
      }),
    }
  })
}

const cableZ = (cable.minZ + cable.maxZ) / 2
/** Slow down in time to meet the ramp of a charge station at no more than `easy` m/s, and
 *  the cable beside it at no more than `bump`. */
export function ontoRamp(own: Body, v: Push, easy: number, half: number, bump = Infinity): Push {
  const speed = hypot(v.vx, v.vz)
  if (speed <= easy) return v
  let most = speed
  /** How fast to go with this rectangle on the way. */
  const meet = (x: number, z: number, reachX: number, reachZ: number, at: number) => {
    // How far ahead on this line the wheels would meet it.
    let near = 0,
      far = 1.5
    for (const [from, go, reach] of [
      [own.x - x, v.vx / speed, reachX],
      [own.z - z, v.vz / speed, reachZ],
    ]) {
      if (abs(go) < 1e-6 && abs(from) > reach) far = -1
      if (abs(go) < 1e-6) continue
      const a = (-reach - from) / go,
        b = (reach - from) / go
      near = max(near, min(a, b))
      far = min(far, max(a, b))
    }
    if (near <= far) most = min(most, sqrt(at ** 2 + 2 * 4.5 * near))
  }
  for (const s of stations) {
    meet(s.x, s.z, s.halfLength + half, s.halfWidth + 0.3, easy)
    if (bump < speed) meet(s.x, cableZ, cable.halfWidth + half, cable.maxZ - cableZ, bump)
  }
  return most < speed ? { ...v, vx: (v.vx * most) / speed, vz: (v.vz * most) / speed } : v
}

/** Nobody drives off a charge station onto a robot at the foot of it, or rams one on the
 *  slope, where it takes little to tip it over. Wait, push gently or go around. */
export function offDeck<V extends Pick<Twist, 'vx' | 'vz'>>(
  own: Readonly<Body>,
  v: V,
  bodies: readonly Readonly<Pick<Body, 'x' | 'z' | 'vx' | 'vz' | 'half'>>[],
): V {
  const s = stations.find(
    (s) => abs(own.x - s.x) < s.halfLength + own.half + 0.4 && abs(own.z - s.z) < s.halfWidth,
  )
  if (!s) return v
  const onDeck = abs(own.x - s.x) < s.halfLength + own.half
  for (const b of bodies) {
    if (b === own || abs(b.x - s.x) > s.halfLength + 1.2) continue
    const dx = b.x - own.x,
      dz = b.z - own.z
    const near = own.half + b.half
    if (abs(dz) > near + 0.12 || abs(dx) > near + 0.35 || dx * v.vx <= 0) continue
    if (abs(b.x - s.x) >= s.halfLength) {
      if (onDeck) return { ...v, vx: 0 }
      continue
    }
    const way = Math.sign(dx)
    const gentle = b.vx + 0.3 * way
    if ((v.vx - gentle) * way > 0) return { ...v, vx: gentle }
  }
  return v
}
/** Straight back to a moving goal. */
export function chase(own: Body, goal: Goal, before = goal): Twist {
  const v = track(own, goal)
  const fastest = min(1, defaultLimits.maxSpeed / hypot(v.vx, v.vz, 0.001))
  const da = turn(goal.yaw - own.yaw - (goal.omega + own.omega) * slice * 0.5)
  const vx = (v.vx + lead(goal.vx - before.vx)) * fastest,
    vz = (v.vz + lead(goal.vz - before.vz)) * fastest
  return {
    vx,
    vz,
    omega: clamp(goal.omega + 5 * da, -defaultLimits.maxOmega * 1.5, defaultLimits.maxOmega * 1.5),
  }
}
// A recording jumps now and then. No robot takes that as an order.
const lead = (dv: number) => clamp(dv / slice, -8, 8) * lag

export type Steering = {
  /** Parked at the end of its line, so close in on the last centimetre. */
  dock?: boolean
  /** The goal is a point to slide toward rather than a place on a line. */
  slide?: boolean
  /** Local steering that may overrule the line. */
  guide?: Pick<BumperRoll, 'steer'>
}
export type WheelRequest = Push & { override: boolean }

/** Our own drive software. */
export class Steer {
  private before?: Goal
  /** Translation asked for last, before the allowance for the wheel loops. */
  request?: WheelRequest

  ask(own: Body, goal: Goal, { dock, slide, guide }: Steering = {}): Twist {
    const wanted = track(own, goal, slide)
    const steered = guide?.steer(own, wanted) ?? wanted
    const { vx, vz } = steered
    const limit = min(1, defaultLimits.maxSpeed / hypot(vx, vz, 0.001))
    const override = vx !== wanted.vx || vz !== wanted.vz
    this.request = { vx: vx * limit, vz: vz * limit, override }
    const { before = goal } = this
    this.before = override || slide ? undefined : goal
    const ahead = override || slide ? { vx: 0, vz: 0 } : goal
    const da = turn(goal.yaw - own.yaw - (goal.omega + own.omega) * slice * 0.5)
    const most = min(defaultLimits.maxOmega, sqrt(13 * abs(da)))
    const asked = {
      vx: vx * limit + (ahead === goal ? lead(goal.vx - before.vx) : 0),
      vz: vz * limit + (ahead === goal ? lead(goal.vz - before.vz) : 0),
    }
    return {
      ...asked,
      omega:
        goal.omega + lead(goal.omega - before.omega) + clamp(da * (dock ? 12 : 5), -most, most),
    }
  }
}
