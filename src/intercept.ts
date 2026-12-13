import { fieldClear } from './navigation'
import { FIELD_MAX_Z } from './fieldLayout'
import { CUBE_REACH, HAND, ROLLER_RADIUS, ROLLER_HALF_WIDTH, extent, RAD } from './kinematics'
import { throwFor } from './cubeThrow'
import type { Base } from './physics'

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
  flight = throwFor(seed),
) {
  const { x, z } = flight.landing
  const rest = flight.at(flight.duration).cargoYaw
  const preferred = from.x < x ? 0 : PI
  const distance = 0.85
  let best: (Base & { face: number }) | undefined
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
      const over = z + lip * v + ROLLER_HALF_WIDTH * abs(u) - error * u - (FIELD_MAX_Z - 0.008)
      let slip = error
      if (over > 0 && abs(error) <= 0.032) {
        if (abs(u) < 1e-6) continue
        slip += over / u
        if (abs(slip) > 0.144) continue
      }
      const bx = x - distance * u + slip * v
      const bz = z - distance * v - slip * u
      if (!fieldClear(bx, bz, extent(yaw) + 0.016)) continue
      const arrival = hypot(from.x - bx, from.z - bz)
      const turnCost = abs(turn(yaw - from.yaw))
      const effort =
        arrival +
        0.14 * turnCost +
        0.36 * abs(turn(yaw - preferred)) +
        abs(correction) * 0.019 +
        3 * abs(slip - error)
      if (effort < cost) {
        cost = effort
        best = { x: bx, z: bz, yaw, face: side }
      }
    }
  }
  if (!best) throw Error('No clear bumper position beside the cube.')
  return best
}
