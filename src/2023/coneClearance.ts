import { BUMPER, CONE_HEIGHT, DRIVE_ACCEL, clamp, folded, smooth, type Config } from './kinematics'
import type { Phase, Request } from './motion'
import { fieldClear } from './navigation'
import { retime } from './physics'

const { abs, cos, sin, hypot } = Math
type Loose = NonNullable<Config['loose']>
const rim = 0.1064,
  tip = 0.019

// The floor planner reserves the cone's base. When a cone tips over, the
// narrow end can be another 32 cm closer to the bumper. Project both ends
// onto the bumper axes so a diagonal approach cannot cut through the tip.
export function coneFootprint({ x, z, roll, yaw }: Loose) {
  const u = cos(yaw),
    v = sin(yaw)
  const length = CONE_HEIGHT * sin(roll)
  const tx = x - length * u,
    tz = z - length * v
  // A bumper corner can be beside the taper, inside the cone's bounding
  // box. Test the rim and the two tangents from its near corners to the
  // rounded tip, as well as both axes of the bumper.
  const axes = [
    [u, v],
    [-v, u],
  ]
  const run = abs(length) - rim * abs(cos(roll))
  if (run > 0) {
    const angle = Math.atan2(rim, run) - Math.asin(tip / hypot(run, rim))
    const i = -Math.sign(length) * sin(angle)
    for (const j of [-cos(angle), cos(angle)]) axes.push([i * u - j * v, i * v + j * u])
  }
  // A tipped rim is almost vertical. A disk around its centre would
  // incorrectly place the ordinary chute landing through the side rail.
  function inField() {
    if (!fieldClear(tx, tz, tip)) return false
    for (const a of [-rim, rim])
      for (const b of [-rim, rim])
        if (!fieldClear(x + a * cos(roll) * u - b * v, z + a * cos(roll) * v + b * u, 0))
          return false
    return true
  }
  function gap(bx: number, bz: number, angle: number) {
    const c = cos(angle),
      s = sin(angle)
    function axis(i: number, j: number, bumper: number) {
      const base = (x - bx) * i + (z - bz) * j
      const nose = (tx - bx) * i + (tz - bz) * j
      const half = bumper + rim * (abs((i * u + j * v) * cos(roll)) + abs(j * u - i * v))
      return Math.max(
        Math.min(base - half, nose - bumper - tip),
        Math.min(-base - half, -nose - bumper - tip),
      )
    }
    let gap = Math.max(axis(c, s, BUMPER), axis(-s, c, BUMPER))
    for (const [i, j] of axes) {
      const half = BUMPER * (abs(i * c + j * s) + abs(j * c - i * s))
      gap = Math.max(gap, axis(i, j, half))
    }
    return gap
  }
  return { inField, gap }
}

// A close grip can leave the bumper clear but with no room to turn out.
export function turnSpace(c: Config, loose: Loose, req: Request): Request | undefined {
  const { x, z, yaw } = req
  if (req.brake || x === undefined || z === undefined || yaw === undefined) return
  if (abs(loose.roll) > 0.6) {
    // A parked robot can pin the chassis between its bumper and the
    // chute. Reserve a straight exit along the rail toward the grid.
    // Keep the outer corner beyond that bumper before starting the turn.
    const rear = req.parked?.find(
      (b) => abs(b.x - x) < BUMPER + b.radius && z > b.z && z - b.z < BUMPER + b.radius + 0.08,
    )
    if (!rear || loose.origin !== 'low') return
    const end = rear.x + rear.radius + BUMPER * (1 + Math.SQRT2)
    // The lane planner adds 8 cm around a corner. Taper the reservation
    // to leave 4 cm here, where the tip can be just above the bumper.
    const guard = { x: end, z: rear.z, radius: Math.max(0, rear.radius - 0.04) }
    return { ...req, parked: [...req.parked!, guard] }
  }
  // Back straight away from an upright cone until even the outer swerve
  // corner clears its square foot. Then route around the reserved base.
  const dx = x - loose.x,
    dz = z - loose.z
  const radius = rim * Math.SQRT2
  const room = BUMPER * Math.SQRT2 + radius + 0.08
  const scale = room / Math.max(abs(dx), abs(dz)) - 1
  if (scale <= 0 || !Number.isFinite(scale)) return
  const phase = slide(c, x, z, yaw, dx * scale, dz * scale)
  if (!phase) return
  return {
    ...req,
    brake: { phase, final: phase.at(phase.end), vx: 0, vz: 0, omega: 0 },
    parked: [...(req.parked ?? []), { x: loose.x, z: loose.z, radius }],
  }
}

/** Move over with the arm folded, at one heading and from rest to rest. */
export function slide(
  c: Config,
  x: number,
  z: number,
  yaw: number,
  dx: number,
  dz: number,
): Phase | undefined {
  const length = hypot(dx, dz)
  const at = (u: number) => folded(x + dx * smooth(u), z + dz * smooth(u))
  // The peak acceleration of the quintic is 10 / sqrt(3).
  const seconds = Math.sqrt((5.78 * length) / DRIVE_ACCEL)
  const { duration, peak } = retime(c, false, at, seconds, () => yaw)
  if (peak > 1) return
  const unit = (t: number) => clamp(t / duration, 0, 1)
  return {
    name: 'Turn space',
    start: 0,
    end: duration,
    loaded: false,
    peak,
    at: (t) => at(unit(t)),
    yaw: () => yaw,
    speed(t) {
      const u = unit(t)
      return (30 * length * u * u * (1 - u) ** 2) / duration
    },
  }
}
