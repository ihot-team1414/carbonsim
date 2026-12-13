import {
  clamp,
  DRIVE_ACCEL,
  extent,
  withdrawFrom,
  type Phase,
  type Plan,
  type Pose,
  type Request,
} from './motion'
import { fitField } from './navigation'
const { abs, max, hypot, atan2, sin, cos } = Math
function coast(t: number, duration: number) {
  if (!duration) return 0
  const u = clamp(t / duration, 0, 1)
  return duration * u * (1 - u / 2)
}
const turn = (a: number) => atan2(sin(a), cos(a))

// Use only the last three encoder readings. The physical plan's future path
// can include bumps and corrections the driver could not know about yet.
export function measuredBrake(
  p: Plan,
  time: number,
  loaded: boolean,
): NonNullable<Request['brake']> {
  const h = 0.0001
  const s = p.sample(time),
    a = p.sample(time - h),
    b = p.sample(time - 2 * h)
  const { q, yaw } = s
  const rate = q.map((x, i) => (3 * (x - a.q[i]) - (a.q[i] - b.q[i])) / (2 * h))
  const [, , , vx, vz] = rate
  const omega = (3 * turn(yaw - a.yaw) - turn(a.yaw - b.yaw)) / (2 * h)
  // Integrate constant deceleration, then retract empty from the stopped
  // joint angles. The base can still be moving during that retraction.
  const speed = hypot(vx, vz)
  const drive = max(0.1, speed / (DRIVE_ACCEL - 0.4), abs(omega) / 7.5)
  // A second observation can arrive while the wrist is almost stowed.
  // Finish the commanded withdrawal, without extrapolating through a
  // joint stop or consulting the remainder of the physical recording.
  const known = p.observedAt?.(time)
  const phaseTime = known?.elapsed ?? time
  const prior = (known?.plan ?? p).req.brake?.phase
  const folding =
    prior &&
    ['Redirect', 'Retract'].includes(prior.name) &&
    phaseTime >= prior.start &&
    phaseTime < prior.end
      ? prior
      : undefined
  const remaining = folding ? folding.end - phaseTime : 0
  const stoppedYaw = yaw + (omega * drive) / 2
  const stop = { x: q[3] + (vx * drive) / 2, z: q[4] + (vz * drive) / 2 }
  fitField(stop, extent(stoppedYaw))
  const stretch = 1.65
  function withdrawal(seconds: number) {
    const joints = (t: number) => q.map((x, i) => x + rate[i] * coast(t, seconds))
    const stopped = joints(seconds) as Pose
    stopped[3] = stop.x
    stopped[4] = stop.z
    const retreat = withdrawFrom(stopped, stoppedYaw, p.c, loaded)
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
    if (rate.slice(0, 3).some((x) => abs(x) > 1e-6)) {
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
    const d = coast(t, drive)
    const base = { x: q[3] + d * vx, z: q[4] + d * vz }
    fitField(base, extent(yaw + omega * d))
    return [pose[0], pose[1], pose[2], base.x, base.z]
  }
  const end = max(drive, arm.duration)
  const phase: Phase = {
    name: 'Redirect',
    start: 0,
    end,
    loaded,
    at,
    peak: arm.peak,
    yaw: (t) => yaw + omega * coast(t, drive),
    speed: (t) => speed * (1 - clamp(t / drive, 0, 1)),
  }
  return { phase, final: at(end), vx, vz, omega }
}
