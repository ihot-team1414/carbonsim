import { FIELD_MAX_Z, FIELD_MIN_Z, GRID, HIGH_X } from '../src/2023/fieldLayout'
import { BUMPER, inside, type Piece, type Pose } from '../src/2023/kinematics'
import { fieldBarriers } from '../src/2023/navigation'

// The planner reserves the entire turning envelope. A measured, tucked
// chassis can pass the tip of a finite guard inside that envelope.
// Tolerance is the total allowed overlap in metres, including roundoff.
export function routeClear(
  { q, yaw, held }: { q: Pose; yaw: number; held: boolean },
  piece: Piece,
  tolerance = 1e-6,
) {
  const x = q[3],
    z = q[4]
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  const r = BUMPER * (Math.abs(c) + Math.abs(s)) - tolerance
  // The four continuous walls have no ends to turn around.
  if (!(x - r >= HIGH_X && x + r <= GRID && z - r >= FIELD_MIN_Z && z + r <= FIELD_MAX_Z))
    return false
  for (const [x0, x1, z0, z1] of fieldBarriers) {
    if (x + r <= x0 || x - r >= x1 || z + r <= z0 || z - r >= z1) continue
    if (!inside(q, piece, held)) return false
    // Both field axes overlap. Transform the obstacle vertices into the
    // bumper frame and check for a separating face on either local axis.
    const local = (a: number, b: number) => [(a - x) * c + (b - z) * s, (b - z) * c - (a - x) * s]
    const corners = [local(x0, z0), local(x0, z1), local(x1, z0), local(x1, z1)]
    const h = BUMPER - tolerance
    if (
      !corners.every(([u]) => u >= h) &&
      !corners.every(([u]) => u <= -h) &&
      !corners.every(([, v]) => v >= h) &&
      !corners.every(([, v]) => v <= -h)
    )
      return false
  }
  return true
}
