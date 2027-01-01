import { hypot } from '../../shared/physics/rigid/math'
import type { Alliance } from '../../shared/game'
import type { Vec3 } from '../../shared/physics/rigid'
import { beamS, deckIn, lanes } from './counter'
import { across, along, halfHub, hub, inch } from './measurements'

export const lip = 30.125 * inch

// In the counter drawing s increases downhill toward midfield, h is
// measured normal to the shelf and z runs along the optical beam.
export function inCounter(side: Alliance, [x, y, z]: Vec3) {
  return deckIn([along(side, x), y, across(side, z)])
}

// Count when the centre crosses the plane outward and the sphere covers
// the finite barrel-to-reflector segment. No documented debounce time.
export function counterLane(from: Vec3, to: Vec3, radius: number) {
  if (from[0] >= beamS || to[0] < beamS) return -1
  const t = (beamS - from[0]) / (to[0] - from[0])
  const h = from[1] + t * (to[1] - from[1])
  const z = from[2] + t * (to[2] - from[2])
  return lanes.findIndex(
    ({ beam: [lo, hi], h: height }) =>
      hypot(h - height, Math.max(0, lo - z, z - hi)) * inch <= radius,
  )
}

// Visible outlet used in video comparisons, downstream of the sensors.
// Only follow balls that already passed a beam. An arbitrary crossing
// of this plane (including a miss over the roof) has no scoring meaning.
export function outletCrossing(side: Alliance, from: Vec3, to: Vec3) {
  const start = along(side, from[0])
  const end = along(side, to[0])
  const face = hub + halfHub
  if (start >= face || end < face) return
  const t = (face - start) / (end - start)
  return { t, z: from[2] + t * (to[2] - from[2]) }
}
