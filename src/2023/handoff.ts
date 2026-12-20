import type { Phase } from './motion'
import { type Config, type Pose, extent, inside } from './kinematics'
import { dynamics } from './physics'
import { fieldClear } from './navigation'
import { sweptClear } from './approach'
import { terrainPose } from './terrain'

// Superpose the end of one motion and the beginning of the next. Both
// have zero first and second derivatives at the shared nominal stop.
// Carry the actual position and velocity through that point instead.
// This also works for a drive launched during the last part of a tuck.
export function joinDrive(
  c: Config,
  a: Phase,
  b: Phase,
  valid: (q: Pose, yaw: number) => boolean,
  speedLimit: number,
  accelLimit: number,
  extendSpeed: number,
) {
  const tuck = a.name === 'Tuck' || a.name === 'Retract',
    align = b.name === 'Strafe'
  if (!tuck && !align && !['Redirect', 'Brake'].includes(a.name)) return
  if (!tuck && a.speed((a.start + a.end) / 2) < 1e-5 && !align) return
  const stop = a.end,
    origin = b.at(b.start),
    heading = b.yaw(b.start)
  const dt = 0.005
  const limit = Math.min(
    (stop - a.start) * 0.97,
    (b.end - b.start) * (align ? 0.68 : 0.46),
    tuck ? 0.8 : 1.65,
  )
  for (let overlap = limit; overlap > 0.055; overlap *= tuck && overlap > 0.36 ? 0.93 : 0.8) {
    const start = stop - overlap
    const at = (t: number): Pose => {
      if (t <= start) return a.at(t)
      const next = b.at(t + overlap)
      if (t >= stop) return next
      const q = a.at(t)
      return [q[0], q[1], q[2], q[3] + next[3] - origin[3], q[4] + next[4] - origin[4]]
    }
    const yaw = (t: number) =>
      t <= start
        ? a.yaw(t)
        : t >= stop
          ? b.yaw(t + overlap)
          : a.yaw(t) + b.yaw(t + overlap) - heading
    const speed = (t: number) => {
      if (t <= start) return a.speed(t)
      if (t >= stop) return b.speed(t + overlap)
      const lo = at(t - 0.0001),
        hi = at(t + 0.0001)
      return Math.hypot(hi[3] - lo[3], hi[4] - lo[4]) / 0.0002
    }
    let peak = 0
    for (let t = start; t <= stop + dt; t += dt) {
      const q = at(t),
        angle = yaw(t)
      if (!fieldClear(q[3], q[4], extent(angle)) || !valid(q, angle)) {
        peak = Infinity
        break
      }
      // A small heading correction can overlap a fold once its entire
      // sweep clears the shelf, field and grid. A wheel on the station
      // still requires the arm and any held piece inside the bumpers.
      const exposed = tuck && !inside(q, c.piece, b.loaded)
      if (exposed) {
        const ground = terrainPose(q[3], q[4], angle)
        if (
          ground.surface === 'charge station' ||
          (Math.abs(angle - heading) > 0.001 &&
            !sweptClear(q, c, b.loaded, heading, angle, speed(t), ground))
        ) {
          peak = Infinity
          break
        }
      }
      const l = at(t - dt),
        r = at(t + dt)
      const accel = Math.hypot(r[3] - 2 * q[3] + l[3], r[4] - 2 * q[4] + l[4]) / (dt * dt)
      const omega = (yaw(t + dt) - yaw(t - dt)) / (2 * dt)
      const alpha = (yaw(t + dt) + yaw(t - dt) - 2 * angle) / (dt * dt)
      const load = dynamics(c, b.loaded, l, q, r, dt, angle, omega, alpha)
      peak = Math.max(peak, load.usage)
      if (
        peak > 0.995 ||
        Math.abs(alpha) > 8.01 ||
        accel > accelLimit ||
        load.speed > speedLimit ||
        (exposed && load.speed > extendSpeed)
      ) {
        peak = Infinity
        break
      }
    }
    if (!Number.isFinite(peak)) continue
    return {
      first: { ...a, at, yaw, speed, peak: Math.max(peak, a.peak) },
      second: {
        ...b,
        end: b.end - overlap,
        at: (t: number) => b.at(t + overlap),
        yaw: (t: number) => b.yaw(t + overlap),
        speed: (t: number) => b.speed(t + overlap),
      },
      overlap,
    }
  }
}
