import {
  clamp,
  DRIVE_ACCEL,
  BUMPER,
  inside,
  extent,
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
  const s = p.sample(time),
    a = p.sample(time - h),
    b = p.sample(time - 2 * h)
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
  function withdrawal(seconds: number) {
    const joints = (t: number) => q.map((x, i) => x + rate[i] * coast(t, seconds))
    const stopped = joints(seconds) as Pose
    stopped[3] = stop.x
    stopped[4] = stop.z
    const retreat = withdrawFrom(stopped, stop.yaw, c, loaded)
    return {
      duration: seconds + stretch * (retreat?.phase.end ?? 0),
      peak: retreat?.phase.peak ?? 0,
      at: (t: number) =>
        t < seconds ? joints(t) : (retreat?.phase.at((t - seconds) / stretch) ?? stopped),
    }
  }
  function brakeArm() {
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
    return withdrawal(0)
  }
  const arm = brakeArm()
  const at = (t: number): Pose => {
    const pose = arm.at(t)
    const base = path(coast(t, drive))
    return [pose[0], pose[1], pose[2], base.x, base.z]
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
    speed: (t) => t <= 0 ? speed : path(coast(t, drive)).speed * (1 - clamp(t / drive, 0, 1)),
  }
  return { phase, final: at(end), vx, vz, omega }
}
