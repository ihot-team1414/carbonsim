import { defaultLimits } from '../../shared/physics'
import { createField } from '../../shared/planning'
import { robot2024 } from './calibration'
import { BOUNDS, NOTE_RADIUS, OBSTACLES, type XZ } from './field'
import type { AutoView, Landing } from './types'

const { cos, sin, abs, min, max, sqrt, hypot, PI } = Math
const field = createField(BOUNDS, OBSTACLES)
const reach = robot2024.intakeX + NOTE_RADIUS
const acceleration = 4.8
export type Reception = { setup: XZ; contact: XZ; yaw: number; speed: number }

// Aim the middle of the rollers at the near edge of the ring. Reserve
// space both to accelerate into it and to brake after possession changes.
// For a radio-only call, stage here until a camera supplies the timing.
export function reception(v: AutoView, drop: XZ & Partial<Landing>): Reception | undefined {
  const forward = v.side === 'blue' ? 0 : PI
  const heading = drop.bearing ?? forward
  const b = v.robot
  const eta = drop.bearing !== undefined && drop.at !== undefined ? drop.at - v.time : Infinity
  const turn = (a: number) => abs(Math.atan2(sin(a), cos(a)))
  const angles = [
    heading,
    forward,
    heading + PI / 6,
    heading - PI / 6,
    heading + PI / 3,
    heading - PI / 3,
    PI / 2,
    -PI / 2,
    heading + (2 * PI) / 3,
    heading - (2 * PI) / 3,
    forward + PI,
  ]
  let best: Reception | undefined,
    cost = Infinity
  for (const distance of [0.18, 0.075]) {
    for (const yaw of angles) {
      const x = cos(yaw),
        z = sin(yaw)
      const behind = (d: number) => ({ x: drop.x - x * d, z: drop.z - z * d })
      const setup = behind(reach + distance)
      const contact = behind(reach)
      const stop = behind(reach - distance - 0.06)
      const half = v.robot.half * (abs(x) + abs(z)) + 0.015
      if (
        field.fieldClear(setup.x, setup.z, half) &&
        field.fieldClear(stop.x, stop.z, half) &&
        field.clearSegment(setup.x, setup.z, half, stop.x, stop.z, half)
      ) {
        const speed = sqrt(2 * acceleration * distance)
        const dx = setup.x - b.x,
          dz = setup.z - b.z
        const d = hypot(dx, dz)
        const initial = (b.vx * dx + b.vz * dz) / max(0.01, d)
        const a = defaultLimits.acceleration
        const travel = (sqrt(2 * initial ** 2 + 4 * a * d) - initial) / a
        const rotate = turn(yaw - b.yaw) / defaultLimits.maxOmega + 0.36
        const late = max(0, max(travel + speed / acceleration, rotate) - eta)
        const score = late + 0.11 * turn(yaw - heading) + (distance < 0.1 ? 0.13 : 0)
        if (score < cost) {
          best = { setup, contact, yaw, speed }
          cost = score
          if (cost === 0) return best
        }
      }
    }
  }
  return best
}

// Track a moving chassis reference, accelerating from the setup point to
// reach the rim just after the playable bounce. A late or misaligned robot
// must still finish turning and centering before driving into the Note.
export function receiveDrive(v: AutoView, plan: Reception, at: number, angle: number) {
  const { robot: b } = v
  const x = cos(plan.yaw),
    z = sin(plan.yaw)
  const dx = plan.contact.x - b.x,
    dz = plan.contact.z - b.z
  const across = dz * x - dx * z
  const eta = at + 0.035 - v.time
  const speed = max(0, plan.speed - acceleration * max(0, eta))
  const remaining = (plan.speed ** 2 - speed ** 2) / (2 * acceleration)
  const aligned = abs(angle) < 0.32 && abs(across) < 0.18
  const ahead = aligned ? remaining : plan.speed ** 2 / (2 * acceleration)
  const u = dx - x * ahead,
    w = dz - z * ahead
  const rate = min(6, sqrt((2 * acceleration) / max(0.01, hypot(u, w))))
  const feed = aligned ? speed : 0
  const vx = u * rate + feed * x,
    vz = w * rate + feed * z
  const scale = min(1, defaultLimits.maxSpeed / max(0.01, hypot(vx, vz)))
  return { vx: vx * scale, vz: vz * scale }
}
