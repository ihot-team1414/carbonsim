import { add, cross, dot, length, type Vec3 } from './math'
import type { PieceSpec, PieceState } from './types'

const airDensity = 1.2 // kg/m³, indoors
const maxLift = 0.35 // estimated upper bound on CL at high spin ratio

/** Quadratic drag impulse per m/s. */
export function dragLoss(drag: number, mass: number, speed: number, dt: number) {
  return mass * (1 / (1 + (drag / mass) * speed * dt) - 1)
}

/** Extra impulse from spin. Rotate the velocity through a centred step, so
 *  even very high lift cannot do work. See docs/architecture/ball-flight.md. */
function lift(velocity: Vec3, spin: Vec3, radius: number, slope: number, mass: number, dt: number) {
  const side = cross(spin, velocity)
  const sideLength = length(...side)
  if (!sideLength) return
  // CL = min(slope · r · |ω × v| / |v|², maxLift). Cancel |v|² first.
  const lever = Math.min(slope * radius, (maxLift * dot(velocity, velocity)) / sideLength)
  const half = (0.5 * airDensity * Math.PI * radius * radius * lever * dt) / (2 * mass)
  // Solve Δv = 2h · ω × (v + Δv/2) for h = half, without trigonometry.
  const scale = (2 * mass * half) / (1 + half * half * dot(spin, spin))
  const [x, y, z] = add(side, cross(spin, side), half)
  return [scale * x, scale * y, scale * z] as const
}

/** Net linear and angular impulses, N s and N m s. `loss` is the world's
 *  quadratic drag impulse per m/s. `support` points into the supporting
 *  surfaces and has the magnitude of their resultant load in N. */
export function ballFlight(
  piece: PieceSpec,
  { velocity, spin }: Pick<PieceState, 'velocity' | 'spin'>,
  dt: number,
  gravity: number,
  loss: number,
  support: Vec3,
  rollingResistance = piece.rollingResistance,
) {
  const {
    mass,
    magnus,
    spinDecay = 0,
    spinFriction,
    inertia: [moment],
  } = piece
  const { shape } = piece.body[0]
  if (shape.type !== 'ball') return
  const { radius } = shape
  const [x, y, z] = velocity
  let impulse: Vec3 = [loss * x, loss * y, loss * z]
  if (magnus && dot(velocity, velocity) >= 0.05 ** 2) {
    // Gravity acts throughout the step. Rotate at mid-fall, after drag.
    const f = 1 + loss / mass
    const liftImpulse = lift(
      [f * x, f * y - (gravity * dt) / 2, f * z],
      spin,
      radius,
      magnus,
      mass,
      dt,
    )
    if (liftImpulse) impulse = add(impulse, liftImpulse)
  }

  // Second-order approximation to exp(-k dt), positive even for a long step.
  const t = spinDecay * dt
  const keep = 1 / (1 + t + 0.5 * t * t)
  let twist: Vec3 = [0, 0, 0]
  if (spinDecay) twist = add(twist, spin, moment * (keep - 1))
  if (support[1] < 0) {
    // Cap a landing impulse at the supported weight on this slope.
    const load = length(...support)
    const normalLoad = Math.min(load, (-mass * gravity * support[1]) / load)
    const about = dot(spin, support) / dot(support, support)
    // A finite contact patch resists twisting about the normal. Rolling
    // uses the perpendicular component. Neither may reverse what remains.
    if (spinFriction && about) {
      const resistance = spinFriction * normalLoad * radius * dt
      const limit = Math.min(moment * keep * Math.abs(about), resistance / load)
      twist = add(twist, support, -Math.sign(about) * limit)
    }
    if (rollingResistance) {
      const roll = add(spin, support, -about)
      const rate = length(...roll)
      const resistance = rollingResistance * normalLoad * radius * dt
      if (rate) twist = add(twist, roll, -Math.min(moment * keep, resistance / rate))
    }
  }
  if (dot(impulse, impulse) || dot(twist, twist)) return { impulse, twist }
}
