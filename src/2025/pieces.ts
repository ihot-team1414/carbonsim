// GE-25500/25501. Coral is the 1.45 lb design load, midway through the
// regulation range. Algae uses a measured sample. See material-sources.md.
import type { GamePiece } from '../../shared/game'
import { pieceMaterial } from '../../shared/materials'
import { pipe } from '../../shared/physics/rigid/pipe'

const inch = 0.0254
const radius = 2.25 * inch,
  halfHeight = (11.875 * inch) / 2
export const coralInner = 2 * inch
const coralMass = 1.45 * 0.45359237
// Uniform annular tube. For pins the inside faces stay open from end to end.
const polar = (coralMass * (radius ** 2 + coralInner ** 2)) / 2
const cross = polar / 2 + (coralMass * halfHeight ** 2) / 3
const ball = 8.125 * inch,
  algaeMass = 1.012
const moment = (2 / 3) * algaeMass * ball ** 2

// 20 weighed per mold. At the same 45 lb plate load the 16.5 in balls
// shortened 3.75 and 4.75 in (±0.25 in). Use the ratio to estimate local
// stiffness spread, treating the existing spring as the crosshatch reference.
const crosshatch = {
  mass: [0.998 / algaeMass, 1.066 / algaeMass],
  stiffness: [3.75 / 4, 3.75 / 3.5],
} as const
const clamshell = {
  mass: [0.885 / algaeMass, 1.021 / algaeMass],
  stiffness: [3.75 / 5, 3.75 / 4.5],
} as const

export const pieces = {
  coral: {
    name: 'Coral',
    style: 'coral',
    material: 'coral',
    // Typical spread and rim friction are estimates. GE-25500 limits cut
    // length (the scale here is uniform), §5.7.1 gives the weight range.
    tolerance: {
      size: [0.995, 1.005],
      mass: [0.95, 1.05],
      friction: [0.95, 1.05],
    },
    limits: {
      size: [11.75 / 11.875, 12 / 11.875],
      mass: [1.1 / 1.45, 1.8 / 1.45],
      friction: [0.9, 1.1],
    },
    spec: {
      body: [{ shape: { type: 'cylinder', radius, halfHeight } }],
      cavity: pipe(radius, coralInner, halfHeight),
      rollerBore: coralInner,
      axis: [0, 1, 0],
      mass: coralMass,
      inertia: [cross, polar, cross],
      drag: 0.48 * 4 * radius * halfHeight,
      ...pieceMaterial('coral'),
    },
  },
  algae: {
    name: 'Algae',
    style: 'algae',
    material: 'algae',
    // Update 04 specifies crosshatch at events. Estimate half the allowed
    // diameter spread there. Stress both molds across the full jig range.
    tolerance: {
      size: [16.125 / 16.25, 16.375 / 16.25],
      ...crosshatch,
    },
    limits: {
      size: [16 / 16.25, 16.5 / 16.25],
      batches: [crosshatch, clamshell],
    },
    spec: {
      body: [{ shape: { type: 'ball', radius: ball } }],
      mass: algaeMass,
      // 45 lb over 3.75 inches in the crosshatch plate test.
      plateStiffness: 2100,
      inertia: [moment, moment, moment],
      drag: 0.6 * 0.47 * Math.PI * ball ** 2,
      rollingResistance: 0.05,
      // The knit bed wraps the ball. Estimated rolling moment arm 31 mm
      // on the net, versus about 10 mm on carpet for the reference ball.
      surfaceRollingResistance: { net: 0.15 },
      magnus: 0.5,
      spinDecay: 0.12,
      ...pieceMaterial('algae'),
      // Carpet alone. Fitted to Gwinnett and Macon, then checked on
      // separate events. See docs/kickoff/observations/2025.md.
      surfaceRestitution: { carpet: 0.88 },
    },
  },
} satisfies Record<string, GamePiece>
