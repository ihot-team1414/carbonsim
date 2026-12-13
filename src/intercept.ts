import { fieldClear } from './navigation'
import { extent, RAD } from './kinematics'
import { throwFor } from './cubeThrow'
import type { Base } from './physics'

const { cos, sin, atan2, hypot, abs, PI, round } = Math
const turn = (angle: number) => atan2(sin(angle), cos(angle))
const face = PI / 2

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
    // Closed-loop centering is limited by the difference between the
    // inflated shoulder and roller gap. Only use a slight bias near glass.
    for (const correction of [0, 4, -4, 8, -8, 12, -12]) {
      const yaw = heading + correction * RAD
      const bx = x - distance * cos(yaw) + error * sin(yaw)
      const bz = z - distance * sin(yaw) - error * cos(yaw)
      if (!fieldClear(bx, bz, extent(yaw) + 0.016)) continue
      const arrival = hypot(from.x - bx, from.z - bz)
      const turnCost = abs(turn(yaw - from.yaw))
      const effort =
        arrival + 0.14 * turnCost + 0.36 * abs(turn(yaw - preferred)) + abs(correction) * 0.019
      if (effort < cost) {
        cost = effort
        best = { x: bx, z: bz, yaw, face: side }
      }
    }
  }
  if (!best) throw Error('No clear bumper position beside the cube.')
  return best
}
