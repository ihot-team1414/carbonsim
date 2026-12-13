import type { Plan } from './motion'
import { interval } from './passing'
import { clamp, smooth } from './kinematics'

type Point = { x: number; z: number; speed: number }

// Project the driver's current command, never the rest of the simulated
// lap. In particular a future bumper strike or cube deflection cannot be
// drawn into the ribbon before it has changed what the driver intends.
export function courseAt(actual: Plan, now: number) {
  const view = actual.observedAt?.(now)
  if (!view) return
  const { plan, drive: elapsed = view.elapsed, intent, since = 0 } = view
  const split = plan.req.mode === 'cycle' && plan.req.x !== undefined
  const stop =
    split && elapsed < plan.grab
      ? Math.min(plan.grab, plan.total)
      : plan.req.roundTrip && elapsed < plan.stowed
        ? plan.stowed
        : plan.total
  function reference(t: number): Point {
    const phase = plan.phases.find((p) => p.end > t) ?? plan.phases.at(-1)!
    t = clamp(t, phase.start, phase.end)
    const q = phase.at(t)
    return { x: q[3], z: q[4], speed: phase.speed(t) }
  }
  const measured = actual.sample(now)
  const first = { x: measured.q[3], z: measured.q[4], speed: measured.speed }
  const points = [first]
  let progress = elapsed
  if (intent && since < (intent.knots.length - 1) * interval) {
    const index = Math.floor(since / interval + 1e-8)
    const anchor = intent.knots[index]
    // Only the last requested control sequence is known. A bump may
    // have delayed our progress since it was issued.
    for (const k of intent.knots.slice(index + 1)) {
      const t = elapsed + k.t - anchor.t
      if (t >= stop) break
      const p = reference(t)
      const x = p.x + k.x,
        z = p.z + k.z
      const prev = points.at(-1)!
      points.push({ x, z, speed: Math.hypot(x - prev.x, z - prev.z) / interval })
      progress = t
    }
  }
  const duration = (points.length - 1) * interval + Math.max(0, stop - progress)
  const start = reference(elapsed)
  // If a shove moved the chassis, draw from its observed position back
  // onto the requested line until the next steering decision arrives.
  if (points.length > 1) {
    const d = intent!.knots[Math.floor(since / interval + 1e-8)]
    const dx = first.x - start.x - d.x,
      dz = first.z - start.z - d.z
    for (let i = 1; i < points.length; i++) {
      const w = 1 - smooth(Math.min(1, (i * interval) / 0.75))
      const p = points[i],
        a = points[i - 1]
      p.x += w * dx
      p.z += w * dz
      p.speed = Math.hypot(p.x - a.x, p.z - a.z) / interval
    }
  }
  function at(seconds: number): Point {
    const u = clamp(seconds, 0, duration) / interval
    const i = Math.floor(u)
    if (i + 1 < points.length) {
      const a = points[i],
        b = points[i + 1],
        w = u - i
      return {
        x: a.x + (b.x - a.x) * w,
        z: a.z + (b.z - a.z) * w,
        speed: a.speed + (b.speed - a.speed) * w,
      }
    }
    const q = reference(Math.min(stop, progress + interval * (u + 1 - points.length)))
    if (points.length === 1) {
      const w = 1 - smooth(Math.min(1, seconds / 0.75))
      q.x += w * (first.x - start.x)
      q.z += w * (first.z - start.z)
      q.speed += w * (first.speed - start.speed)
    }
    return q
  }
  return { duration, at }
}
