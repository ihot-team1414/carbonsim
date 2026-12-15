type State = { x: number; z: number; vx: number; vz: number }

// Tangent velocity plus bounded position feedback. A reference sampled
// ahead of odometry has already covered half a step at each velocity.
export function trackTranslation(
  previous: State,
  goal: State,
  dt = 0,
  dock = false,
  slide = false,
) {
  const { hypot, min, max, sqrt } = Math
  const dx = goal.x - previous.x - (goal.vx + previous.vx) * dt * 0.5
  const dz = goal.z - previous.z - (goal.vz + previous.vz) * dt * 0.5
  const d = hypot(dx, dz)
  const gain = dock ? min(14, sqrt(9 / max(0.001, d))) : 4.8
  const cap = slide ? min(3.5, sqrt(9 * d)) : 2
  return {
    vx: goal.vx + max(-cap, min(cap, gain * dx)),
    vz: goal.vz + max(-cap, min(cap, gain * dz)),
  }
}
