import {
  clamp,
  DRIVE_ACCEL,
  BUMPER,
  inside,
  extent,
  smooth,
  withdrawFrom,
  type Phase,
  type Plan,
  type Pose,
  type Request,
} from './motion'
import { fieldCoast } from './fieldContact'
import { fieldClear } from './navigation'
const { abs, max, hypot, atan2, sin, cos } = Math
function coast(t: number, duration: number) {
  if (!duration) return 0
  const u = clamp(t / duration, 0, 1)
  return duration * u * (1 - u / 2)
}
const turn = (a: number) => atan2(sin(a), cos(a))

// Use only the last three encoder readings. The physical plan's future path
// can include bumps and corrections the driver could not know about yet.
export function brakeReading(p: Plan, time: number) {
  const h = 0.0001
  const s = p.robot(time),
    a = p.robot(time - h),
    b = p.robot(time - 2 * h)
  const { q, yaw } = s
  const rate = q.map((x, i) => (3 * (x - a.q[i]) - (a.q[i] - b.q[i])) / (2 * h))
  const measured = !fieldClear(q[3], q[4], extent(yaw))
  // A recording knows the post-impact twist, even at the very first
  // encoder tick where there are no preceding positions to differentiate.
  const known = p.observedAt?.(time, measured || time < 2 * h)
  const previous = known?.twist ?? (!time ? p.req.brake : undefined)
  const vx = previous?.vx ?? rate[3],
    vz = previous?.vz ?? rate[4]
  const omega = previous?.omega ?? (3 * turn(yaw - a.yaw) - turn(a.yaw - b.yaw)) / (2 * h)
  // Integrate constant deceleration, then retract empty from the stopped
  // joint angles. The base can still be moving during that retraction.
  const speed = hypot(vx, vz)
  const drive = max(0.1, speed / (DRIVE_ACCEL - 0.4), abs(omega) / 7.5)
  // A second observation can arrive while the wrist is almost stowed.
  // Finish the commanded withdrawal, without extrapolating through a
  // joint stop or consulting the remainder of the physical recording.
  const phaseTime = known?.elapsed ?? time
  const prior = (known?.plan ?? p).req.brake?.phase
  const folding =
    prior &&
    ['Redirect', 'Retract'].includes(prior.name) &&
    phaseTime >= prior.start &&
    phaseTime < prior.end
      ? prior
      : undefined
  return { q, yaw, rate, measured, vx, vz, omega, speed, drive, phaseTime, folding }
}

export function measuredBrake(p: Plan, time: number, loaded: boolean) {
  return brakeFrom(p.c, brakeReading(p, time), loaded)
}

export function brakeFrom(
  c: Plan['c'],
  reading: ReturnType<typeof brakeReading>,
  loaded: boolean,
): NonNullable<Request['brake']> {
  const { q, yaw, rate, measured, vx, vz, omega, speed, drive, phaseTime, folding } = reading
  const remaining = folding ? folding.end - phaseTime : 0
  const movingArm = rate.slice(0, 3).some((x) => abs(x) > 1e-6)
  const path = fieldCoast(
    { x: q[3], z: q[4], yaw, vx, vz, omega, half: BUMPER },
    drive / 2,
    movingArm || !inside(q, c.piece, loaded),
  )
  const stop = path(drive / 2)
  const stretch = 1.65
  function withdrawal(seconds: number, force = false) {
    const joints = (t: number) => q.map((x, i) => x + rate[i] * coast(t, seconds))
    const stopped = joints(seconds) as Pose
    stopped[3] = stop.x
    stopped[4] = stop.z
    const retreat = withdrawFrom(stopped, stop.yaw, c, loaded, force)
    return {
      duration: seconds + stretch * (retreat?.phase.end ?? 0),
      peak: retreat?.phase.peak ?? 0,
      at: (t: number) =>
        t < seconds ? joints(t) : (retreat?.phase.at((t - seconds) / stretch) ?? stopped),
    }
  }
  // A shove can put the hand where it cannot fold, such as in under a shelf.
  // Hold it, back straight out the way the robot came, and fold there.
  function reverse() {
    for (const back of [0.15, 0.3, 0.45, 0.6, 0.8, 1]) {
      const x = -back * cos(stop.yaw),
        z = -back * sin(stop.yaw)
      const [a, b, w] = q
      const pose: Pose = [a, b, w, stop.x + x, stop.z + z]
      if (!fieldClear(pose[3], pose[4], extent(stop.yaw))) continue
      try {
        const retreat = withdrawFrom(pose, stop.yaw, c, loaded)
        // The peak acceleration of the quintic is 10 / sqrt(3).
        const seconds = Math.sqrt((5.78 * back) / (0.8 * DRIVE_ACCEL))
        const clear = drive + seconds
        const shift = (t: number) => smooth(clamp((t - drive) / seconds, 0, 1))
        return {
          duration: clear + stretch * (retreat?.phase.end ?? 0),
          peak: retreat?.phase.peak ?? 0,
          at: (t: number) =>
            t < clear ? pose : (retreat?.phase.at((t - clear) / stretch) ?? pose),
          shift: (t: number) => ({ x: x * shift(t), z: z * shift(t) }),
        }
      } catch {
        /* Still under it. */
      }
    }
  }
  type Arm = ReturnType<typeof withdrawal> & { shift?(t: number): { x: number; z: number } }
  function brakeArm(): Arm {
    if (folding)
      return {
        duration: remaining,
        peak: folding.peak,
        at: (t: number) => folding.at(Math.min(folding.end, phaseTime + t)),
      }
    if (movingArm) {
      for (const seconds of [0.14, 0.105, 0.07, 0.035]) {
        try {
          return withdrawal(seconds)
        } catch {
          /* Stop sooner near a hard joint or floor limit. */
        }
      }
    }
    try {
      return withdrawal(0)
    } catch (error) {
      const out = reverse()
      if (out) return out
      try {
        return withdrawal(0, true)
      } catch {
        throw error
      }
    }
  }
  const arm = brakeArm()
  const at = (t: number): Pose => {
    const pose = arm.at(t)
    const base = path(coast(t, drive))
    const { x, z } = arm.shift?.(t) ?? { x: 0, z: 0 }
    return [pose[0], pose[1], pose[2], base.x + x, base.z + z]
  }
  const end = max(drive, arm.duration)
  const phase: Phase = {
    name: 'Redirect',
    measuredExit: measured || !fieldClear(stop.x, stop.z, extent(stop.yaw)),
    start: 0,
    end,
    loaded,
    at,
    peak: arm.peak,
    yaw: (t) => path(coast(t, drive)).yaw,
    speed(t) {
      if (t <= 0) return speed
      if (!arm.shift || t < drive) return path(coast(t, drive)).speed * (1 - clamp(t / drive, 0, 1))
      const h = 1e-3
      const a = arm.shift(t - h),
        b = arm.shift(t + h)
      return hypot(b.x - a.x, b.z - a.z) / (2 * h)
    },
  }
  return { phase, final: at(end), vx, vz, omega }
}
