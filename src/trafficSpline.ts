// A time-indexed cubic B-spline. At a knot the velocity and acceleration
// are the central first and second differences of the controls. Fix three
// controls at each end to preserve the exact velocity of a moving start.
import { BUMPER, clamp, extent, type Pose } from './kinematics'
import { fitField } from './navigation'
import type { Phase } from './motion'
import type { Forecast } from './avoidance'

const { min, max, hypot, abs, cos, sin } = Math
type Point = { x: number; z: number }
type Constraint = Point & { r: number }
type Obstacle = Point & { planes: Constraint[] }

function push(p: Point, b: Obstacle, margin: number) {
  const dx = p.x - b.x,
    dz = p.z - b.z
  if (abs(dx) > 1.55 || abs(dz) > 1.55) return
  let gap = -Infinity,
    x = 0,
    z = 0
  for (const n of b.planes) {
    const dot = n.x * dx + n.z * dz,
      d = abs(dot) - n.r
    if (d >= margin) return
    if (d > gap) {
      gap = d
      x = dot < 0 ? -n.x : n.x
      z = dot < 0 ? -n.z : n.z
    }
  }
  p.x += (margin - gap) * x
  p.z += (margin - gap) * z
}

export function detours(leg: Phase, start: number, delay: number, predict: Forecast, half: number) {
  const end = leg.end + delay,
    span = end - start
  const n = Math.ceil(span / 0.2),
    dt = span / n
  const origin = leg.at(start),
    goal = leg.at(leg.end)
  // Ease the change of clock over the first 0.8 s, preserving yaw rate
  // and acceleration at a redirect. The drive finishes with zero twist.
  const ramp = min(0.8, span * 0.3)
  const clock = (t: number) => {
    const l = max(0, t - start),
      u = min(l / ramp, 1)
    return t - (delay * (max(0, l - ramp) + ramp * u ** 3 * (1 - 0.5 * u))) / (span - 0.5 * ramp)
  }
  const yaw = (t: number) => leg.yaw(clock(t))
  const nodes = Array.from({ length: n + 1 }, (_, i) => {
    const t = start + dt * i,
      angle = yaw(t),
      q = leg.at(clock(t))
    const obs = predict(t)
      .filter((b) => abs(q[3] - b.x) < 5.5 && abs(q[4] - b.z) < 5.5)
      .map((b) => {
        const overlap = abs(cos(angle - b.yaw)) + abs(sin(angle - b.yaw))
        const planes: Constraint[] = []
        for (const own of [true, false]) {
          const theta = own ? angle : b.yaw,
            r = own ? BUMPER + half * overlap : half + BUMPER * overlap
          planes.push({ x: cos(theta), z: sin(theta), r }, { x: -sin(theta), z: cos(theta), r })
        }
        return { x: b.x, z: b.z, planes }
      })
    const omega = abs(yaw(t + 0.001) - yaw(t - 0.001)) / 0.002
    // Reserve the outer module's speed for yaw (0.46 m corner radius).
    const v = max(2.2, 4.59 - 0.46 * omega)
    return { x: q[3], z: q[4], obs, r: extent(angle), speed: v * dt }
  })
  const h = 0.002,
    lo = leg.at(start - h),
    hi = leg.at(start + h)
  const vx = (hi[3] - lo[3]) / (2 * h),
    vz = (hi[4] - lo[4]) / (2 * h)
  const ax = (hi[3] + lo[3] - 2 * origin[3]) / (h * h),
    az = (hi[4] + lo[4] - 2 * origin[4]) / (h * h)
  const dx = goal[3] - origin[3],
    dz = goal[4] - origin[4],
    len = hypot(dx, dz)
  return (bias: number) => {
    const p: Point[] = nodes.map((q, i) => {
      const d = (bias * ((4 * i * (n - i)) / (n * n)) ** 2) / max(len, 0.1)
      return { x: q.x - d * dz, z: q.z + d * dx }
    })
    for (let i = 0; i <= 1; i++)
      p[i] = {
        x: origin[3] + i * vx * dt + ax * dt * dt * (i / 2 - 1 / 6),
        z: origin[4] + i * vz * dt + az * dt * dt * (i / 2 - 1 / 6),
      }
    p[n - 1] = { ...p[n] }
    // Project speed and acceleration bounds, then separate the bumpers
    // and walls. A broad starting arc selects the side of a moving block.
    for (let pass = 0; pass < 100; pass++) {
      const relax = pass < 55 ? 0.058 : pass < 85 ? 0.012 : 0
      for (let j = 1; j < n; j++) {
        const i = pass % 2 ? n - j : j,
          a = p[i - 1],
          b = p[i],
          c = p[i + 1],
          q = nodes[i]
        let x = b.x - a.x,
          z = b.z - a.z,
          v = Math.sqrt(x * x + z * z)
        if (v > q.speed) {
          const t = 1 - q.speed / v,
            u = i === 2 ? 1 : 0.5
          if (i > 2) {
            a.x += x * t * (i === n - 1 ? 1 : 0.5)
            a.z += z * t * (i === n - 1 ? 1 : 0.5)
          }
          if (i > 1 && i < n - 1) {
            b.x -= x * t * u
            b.z -= z * t * u
          }
        }
        x = a.x + c.x - 2 * b.x
        z = a.z + c.z - 2 * b.z
        const acc = Math.sqrt(x * x + z * z)
        if (i > 1 && i < n - 1 && relax) {
          b.x += x * relax
          b.z += z * relax
        }
        const cap = dt * dt * 5.28
        if (acc > cap) {
          const f =
            ((1 - cap / acc) * 1.35) /
            ((i > 2 ? 1 : 0) + (i < n - 2 ? 1 : 0) + (i > 1 && i < n - 1 ? 4 : 0))
          if (i > 2) {
            a.x -= x * f
            a.z -= z * f
          }
          if (i < n - 2) {
            c.x -= x * f
            c.z -= z * f
          }
          if (i > 1 && i < n - 1) {
            b.x += 2 * x * f
            b.z += 2 * z * f
          }
        }
        if (i > 1 && i < n - 1) {
          // At speed, back EMF limits the force left for acceleration
          // along the path. Project only that component, keeping lateral
          // steering available. Distances here are per knot, not per second.
          const dx = (c.x - a.x) * 0.5,
            dz = (c.z - a.z) * 0.5
          const speed = Math.sqrt(dx * dx + dz * dz)
          if (speed > 2.8 * dt) {
            const along = ((a.x + c.x - 2 * b.x) * dx + (a.z + c.z - 2 * b.z) * dz) / speed
            const headroom = (q.speed + 0.25 * dt - speed) * (3.6 * dt)
            if (along > headroom) {
              const shift = (0.48 * (along - headroom)) / speed
              b.x += dx * shift
              b.z += dz * shift
            }
          }
          for (const o of q.obs) push(b, o, 0.18)
          fitField(b, q.r + 0.004)
        }
      }
    }
    p.unshift({
      x: origin[3] - vx * dt + (ax * dt * dt) / 3,
      z: origin[4] - vz * dt + (az * dt * dt) / 3,
    })
    p.push(p.at(-1)!)
    const at = (t: number): Pose => {
      if (t <= start) return leg.at(t)
      if (t >= end) return goal
      const s = clamp((t - start) / dt, 0, n),
        i = min(n - 1, Math.floor(s)),
        u = s - i,
        v = 1 - u
      const a = p[i],
        b = p[i + 1],
        c = p[i + 2],
        d = p[i + 3]
      const A = v ** 3 / 6,
        B = (4 - 6 * u * u + 3 * u ** 3) / 6,
        C = (4 - 6 * v * v + 3 * v ** 3) / 6,
        D = u ** 3 / 6
      return [
        origin[0],
        origin[1],
        origin[2],
        A * a.x + B * b.x + C * c.x + D * d.x,
        A * a.z + B * b.z + C * c.z + D * d.z,
      ]
    }
    const speed = (t: number) => {
      if (t <= start) return leg.speed(t)
      const a = at(t - 0.0001),
        b = at(t + 0.0001)
      return hypot(b[3] - a[3], b[4] - a[4]) / 0.0002
    }
    let bend = 0
    for (let i = 1; i < n; i++) {
      const q = nodes[i],
        s = at(start + i * dt)
      const amount = ((s[4] - q.z) * dx - (s[3] - q.x) * dz) / len
      if (abs(amount) > abs(bend)) bend = amount
    }
    return { ...leg, at, speed, end, yaw, avoidance: { bend, delay } }
  }
}
