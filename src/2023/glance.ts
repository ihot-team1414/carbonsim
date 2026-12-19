import type { Robot } from './avoidance'
import { clamp, extent, PATH_ACCEL } from './kinematics'
import { clearSegment, fieldClear } from './navigation'
import type { Twist } from './physics'

const { abs, cos, hypot, max, min, sign, sin } = Math
type Velocity = Pick<Twist, 'vx' | 'vz'>
// Contact patch relative to our centre, incoming encoder velocity, and the
// velocity lost to that patch. No peer pose, identity or tape derivative.
export type Pressure = Velocity & {
  impulse: number
  x: number
  z: number
  yaw: number
  dx: number
  dz: number
}
type Slide = {
  nx: number
  nz: number
  side: number
  age: number
  free: number
  pressed: boolean
}

export function contactNormal(p: Pressure) {
  const c = cos(p.yaw),
    s = sin(p.yaw)
  const x = p.x * c + p.z * s,
    z = p.z * c - p.x * s
  // A face hit gives us its normal directly. Within a few millimetres
  // of a corner the face is ambiguous, so use the measured impulse.
  const size = hypot(p.dx, p.dz)
  if (size < 1e-5) return
  let nx = p.dx / size,
    nz = p.dz / size
  if (abs(abs(x) - abs(z)) > 0.004) {
    const front = abs(x) > abs(z)
    nx = front ? sign(x) * c : -sign(z) * s
    nz = front ? sign(x) * s : sign(z) * c
  }
  return { nx, nz }
}

export class BumperRoll {
  private slide?: Slide

  record(dt: number, p?: Pressure) {
    // Hand steering back after 80 ms clear or 300 ms total, even if a
    // crowded passage is still blocked.
    let a = this.slide
    if (a) {
      a.age += dt
      a.free += dt
      if (a.age >= 0.3 || a.free >= 0.08) a = this.slide = undefined
    }
    if (!p) return
    const face = contactNormal(p)
    if (!face) return
    const { nx, nz } = face
    // Confirm pressure on the same side after 20 ms. Ignore an isolated
    // bounce. Keep the original direction while the contact face turns.
    if (a && nx * a.nx + nz * a.nz > 0.75) {
      a.free = 0
      a.pressed ||= a.age >= 0.02
      const u = 0.88 * a.nx + 0.12 * nx,
        v = 0.88 * a.nz + 0.12 * nz
      const length = hypot(u, v)
      a.nx = u / length
      a.nz = v / length
      return
    }
    if (p.impulse <= 4) return
    const speed = hypot(p.vx, p.vz)
    const tangent = p.vz * nx - p.vx * nz
    this.slide =
      speed >= 0.75 && abs(tangent) >= max(0.5, 0.5 * speed)
        ? { nx, nz, side: sign(tangent), age: 0, free: 0, pressed: false }
        : undefined
  }

  // A velocity request only. The normal wheel, motor and stability limits
  // still apply to every change of speed, including the first recovery tick.
  steer<T extends Velocity>(own: Robot, goal: T, limit = Infinity): T {
    const a = this.slide
    if (!a?.pressed) return goal
    const { nx, nz, side } = a
    const tx = -nz * side,
      tz = nx * side
    const vn = own.vx * nx + own.vz * nz,
      vt = own.vx * tx + own.vz * tz
    const gn = goal.vx * nx + goal.vz * nz,
      gt = goal.vx * tx + goal.vz * tz
    const requested = hypot(goal.vx, goal.vz)
    // Yield to a stop, reversal or a stronger turn away from the bumper.
    if (gt < 0.2 || requested < 0.45 || vt < -0.15 || gn < vn - 0.15) return goal
    // Lead the measured tangent by up to 0.65 m/s. Ask for a smaller
    // outward correction, tapering it to zero if already sliding away.
    const tangent = max(gt, min(requested, vt + 0.65))
    const normal = vn - clamp(0.28 + vn * 0.3, 0, 0.28)
    const vx = tx * tangent + nx * normal,
      vz = tz * tangent + nz * normal
    // Don't spend the available traction driving into a field guard.
    const h = 0.25,
      k = min(1, (PATH_ACCEL * h) / max(0.01, hypot(vx - own.vx, vz - own.vz)))
    const x = own.x + h * (own.vx + 0.5 * k * (vx - own.vx))
    const z = own.z + h * (own.vz + 0.5 * k * (vz - own.vz))
    const r = extent(own.yaw)
    if (!fieldClear(x, z, r) || !clearSegment(own.x, own.z, r, x, z, r)) return goal
    const scale = min(1, limit / hypot(vx, vz))
    return { ...goal, vx: vx * scale, vz: vz * scale }
  }
}
