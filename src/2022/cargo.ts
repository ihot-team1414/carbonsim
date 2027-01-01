import type { Alliance, GamePiece } from '../../shared/game'
import { pieceMaterial } from '../../shared/materials'
import type { PieceSpec } from '../../shared/physics/rigid'
import { inch } from './layout'

// FIRST §5.7 nominal 3½ psi ball. Thin spherical shell, not a solid sphere.
export const radius = 4.75 * inch
const mass = 0.2693
const inertia = (2 / 3) * mass * radius ** 2
export const cargo: PieceSpec = {
  body: [{ shape: { type: 'ball', radius } }],
  mass,
  inertia: [inertia, inertia, inertia],
  ...pieceMaterial('cargo'),
  drag: 0.0151,
  rollingResistance: 0.045,
  // Upper return measured on the aluminum chute. Keep the carpet loss
  // unchanged. See docs/kickoff/observations/2022-chute.md.
  surfaceRollingResistance: { aluminum: 0.01 },
  // A 2.64 N load on the 4.8 kN/m skin gives an estimated 11.5 mm
  // patch. Allow less twist resistance than a uniformly loaded disc.
  spinFriction: 0.036,
  magnus: 0.6,
  spinDecay: 0.12,
}

// FIRST §5.7 checks pressure. Estimate the pressure-sensitive fraction of
// rebound energy from the carpet drop in docs/kickoff/observations/2022-bounce.md.
const pressure = {
  inflation: [3 / 3.5, 4 / 3.5],
  inflationEnergyShare: 0.4,
} as const

const ball = (name: string, color: number): GamePiece => ({
  name,
  spec: cargo,
  material: 'cargo',
  color,
  style: 'cargo',
  // Sample size separately from two reported balls (9.2–9.4 and 9.5 in).
  // Mass and felt grip spreads are estimates.
  tolerance: {
    ...pressure,
    size: [9.4 / 9.5, 1],
    mass: [0.99, 1.01],
    friction: [0.97, 1.03],
  },
  limits: {
    ...pressure,
    size: [9.2 / 9.5, 1],
    mass: [0.97, 1.03],
    friction: [0.92, 1.08],
  },
})

export const pieces = {
  blueCargo: ball('Blue Cargo', 0x1767f6),
  redCargo: ball('Red Cargo', 0xff2532),
}

export const colorOf = (kind: string): Alliance => (kind === 'blueCargo' ? 'blue' : 'red')
