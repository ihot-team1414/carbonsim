import {
  HAND,
  CONE_REACH,
  FEED,
  REAR_ROLLER,
  REAR_RADIUS,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
} from './kinematics'

export const REAR_HALF_SPACING = 0.0254

// Follow the circular contact patch, then leave on its tangent. Blend back
// into the unstressed taper over the last few mm to avoid a kink in the wall.
export function squeeze(y: number, radius: number, insertion: number) {
  const axial = CONE_REACH + FEED * (1 - insertion) - y
  function gap(center: number, half: number, r: number) {
    const d = Math.abs(axial - center)
    const u = Math.min(d / r, 0.8)
    return half - r * Math.sqrt(1 - u * u) + Math.max(0, d - r * 0.8) * (4 / 3)
  }
  const clearance = Math.min(
    gap(HAND, ROLLER_HALF_SPACING, ROLLER_RADIUS),
    gap(REAR_ROLLER, REAR_HALF_SPACING, REAR_RADIUS),
  )
  const depth = radius - clearance
  const blend = Math.min(0.012, radius * 0.4)
  const dent = depth >= blend ? depth : Math.max(0, depth + blend) ** 2 / (4 * blend)
  // A round tube becomes two flats joined by semicircles. Each quarter
  // gives up pi/2 times its lost radius to the straight section.
  return [1 - dent / radius, 1 + ((Math.PI / 2 - 1) * dent) / radius]
}
