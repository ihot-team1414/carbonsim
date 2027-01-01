import type { GamePiece } from '../../shared/game'
import { pieceMaterial } from '../../shared/materials'

export const radius = 0.075
const mass = 0.215
const inertia = 0.4 * mass * radius ** 2
export const pieces: Record<'fuel', GamePiece> = {
  fuel: {
    name: 'Fuel',
    material: 'fuel',
    style: 'fuel',
    color: 0xffda24,
    // 4481's 93-ball survey, then GE-26900 and §5.10.1. Both use 1540's
    // relative force spread at 12.7 mm shortening as a local spring estimate.
    tolerance: {
      size: [149.76 / 150, 150.88 / 150],
      mass: [0.206 / mass, 0.223 / mass],
      stiffness: [0.72, 1.28],
    },
    limits: {
      size: [145 / 150, 155 / 150],
      mass: [0.20321 / mass, 0.2268 / mass],
      stiffness: [0.72, 1.28],
    },
    spec: {
      body: [{ shape: { type: 'ball', radius } }],
      mass,
      // Median plate force near 55 N for 12.7 mm of total travel.
      plateStiffness: 4300,
      plateTravel: 0.0127,
      inertia: [inertia, inertia, inertia],
      ...pieceMaterial('fuel'),
      // FIRST return test, 17, 12, 8–9 frames between successive bounces.
      // The ½ inch textured Bump and ¼ inch Hub sheet have different
      // supports. The thin funnel sheets use the Field Tour normal-speed
      // ratio, without changing rigid walls or robot guards.
      surfaceRestitution: {
        carpet: 0.715,
        texturedHdpe: 0.65,
        thinHdpe: 0.37,
        thinPolycarbonate: 0.32,
      },
      drag: 0.00668,
      rollingResistance: 0.065,
      magnus: 0.5,
      spinDecay: 0.16,
      spinFriction: 0.04,
    },
  },
}
