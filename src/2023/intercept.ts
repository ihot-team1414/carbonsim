import { fieldClear, UnreachableRoute, type Parked } from './navigation'
import { FIELD_MAX_Z } from './fieldLayout'
import {
  CUBE_REACH,
  CUBE_GAP,
  grip,
  HAND,
  ROLLER_RADIUS,
  ROLLER_HALF_WIDTH,
  extent,
  RAD,
} from './kinematics'
import { throwFor, type Flight } from './rollouts'
import type { Base } from './physics'
import { onStation } from './terrain'

const { cos, sin, atan2, hypot, abs, PI, round } = Math
const turn = (angle: number) => atan2(sin(angle), cos(angle))
const face = PI / 2
const lip = HAND + ROLLER_RADIUS - CUBE_REACH

// A cube offers four equivalent grips. Aiming for the side nearest the
// arriving drivetrain also leaves room to reverse away from the glass.
// A lateral aiming error moves the *wrist*, never the airborne game piece.
export function intercept(
  seed: number | undefined,
  from: Base,
  error = 0,
  flight: Flight = throwFor(seed),
  parked?: Parked[],
) {
  const { x, z } = flight.landing
  const rest = flight.yaw
  const preferred = from.x < x ? 0 : PI
  // Meet an incoming cube with an extended intake. An already deflected
  // cube can be pinned against a rail, so retain the tighter rescue reach.
  const distance = flight.seen ? 0.85 : 1.03
  let best: (Base & { face: number; reach: number }) | undefined
  let cost = Infinity
  for (let i = -2; i <= 2; i++) {
    const side = (round((preferred - rest) / face) + i) * face
    const heading = rest + side
    // The inflated shoulders fit the roller gap up to 14 degrees of skew.
    for (const correction of [0, 4, -4, 8, -8, 12, -12, 14, -14]) {
      const yaw = heading + correction * RAD
      const u = cos(yaw),
        v = sin(yaw)
      // A square bumper can fit while the outside roller hits the rail.
      // Bring the plate 8 mm inboard using the width of the opening. The
      // capture model still has to pull the cube to center under traction.
      let over = z + lip * v + ROLLER_HALF_WIDTH * abs(u) - error * u - (FIELD_MAX_Z - 0.008)
      let slip = error
      let setback = 0
      if (over > 0 && abs(error) <= 0.032) {
        // A second robot can pin a face right against the rail. With
        // little lateral room, let the pocket draw it the last few mm.
        // Reserve the part of its compression already used by the skew.
        if (flight.seen && v > 0 && (abs(u) < 1e-6 || abs(slip + over / u) > 0.144)) {
          // The 8 mm planning margin can narrow to 1.5 mm when pinned.
          over = Math.max(0, over - 0.0065)
          const available = grip('cube') * (1 - abs(sin(yaw - heading))) - CUBE_GAP / 2 - 0.00025
          setback = Math.min(over / v, Math.max(0, available))
        }
        const rest = over - setback * v
        if (rest > 1e-8) {
          if (abs(u) < 1e-6) continue
          slip += rest / u
        }
        if (abs(slip) > 0.144) continue
      }
      const bx = x - (distance + setback) * u + slip * v
      const bz = z - (distance + setback) * v - slip * u
      if (!fieldClear(bx, bz, extent(yaw) + 0.016)) continue
      if (flight.seen && onStation(bx, bz, yaw)) continue
      // A different face of the same cube can leave us room to turn
      // away from a robot that has closed the loading lane.
      if (
        parked?.some((b) => Math.max(abs(bx - b.x), abs(bz - b.z)) < extent(yaw) + b.radius + 0.17)
      )
        continue
      const arrival = hypot(from.x - bx, from.z - bz)
      const turnCost = abs(turn(yaw - from.yaw))
      const effort =
        arrival +
        0.14 * turnCost +
        0.36 * abs(turn(yaw - preferred)) +
        abs(correction) * 0.019 +
        3 * abs(slip - error) +
        4 * setback
      if (effort < cost) {
        cost = effort
        best = { x: bx, z: bz, yaw, face: side, reach: distance }
      }
    }
  }
  if (!best) throw new UnreachableRoute('No clear bumper position beside the cube.')
  return best
}
