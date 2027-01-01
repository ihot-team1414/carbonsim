import type { GamePiece } from '../../shared/game'
import { pieceMaterial } from '../../shared/materials'
import { cos, sin, type Solid, type Vec3 } from '../../shared/physics/rigid'
import { ballRadius, bore, panelRadius, thickness, wings } from './layout'

// Leave the bore open to the opposed expanding fingers. A disc with a visual
// cutout could neither fit on the fingers nor let them pull back after placing.
export function annulus(inner: number, outer: number, depth: number, count = 16): Solid[] {
  const step = (2 * Math.PI) / count
  return Array.from({ length: count }, (_, i) => {
    const points: Vec3[] = []
    for (const sign of wings) {
      const a = (i + sign * 0.5) * step
      for (const r of [inner / cos(step / 2), outer]) {
        for (const y of wings) points.push([r * cos(a), (y * depth) / 2, r * sin(a)])
      }
    }
    return { shape: { type: 'hull', points } }
  })
}

const hatchMass = 1.04 // 3/16 inch polycarbonate plus film and loop tape
const polar = (hatchMass * (panelRadius ** 2 + bore ** 2)) / 2
const transverse = polar / 2 + (hatchMass * thickness ** 2) / 12
const cargoMass = 0.418 // AndyMark am-4000_cargo, catalogue weight
const sphere = (2 / 3) * cargoMass * ballRadius ** 2

export const pieces = {
  hatch: {
    name: 'Hatch Panel',
    material: 'hatch',
    style: 'hatch',
    color: 0xffcb24,
    // Estimates for a finished panel. No measured spread for the taped rim.
    tolerance: {
      size: [0.998, 1.002],
      mass: [0.98, 1.02],
      friction: [0.95, 1.05],
    },
    limits: {
      size: [0.995, 1.005],
      mass: [0.95, 1.05],
      friction: [0.9, 1.1],
    },
    spec: {
      body: annulus(bore, panelRadius, thickness),
      mass: hatchMass,
      inertia: [transverse, polar, transverse],
      ...pieceMaterial('hatch'),
    },
  },
  cargo2019: {
    name: 'Cargo',
    material: 'cargo2019',
    style: 'cargo',
    color: 0xff6415,
    // §4.9.1 limits diameter only. Estimated wall variation affects roll
    // and squeeze even at equal diameters. FIRST supplied no PSI range.
    tolerance: {
      size: [0.985, 1.015],
      mass: [0.98, 1.02],
      stiffness: [0.95, 1.05],
      rollingResistance: [0.9, 1.1],
    },
    limits: {
      size: [12.5 / 13, 13.5 / 13],
      mass: [0.96, 1.04],
      stiffness: [0.9, 1.1],
      rollingResistance: [0.8, 1.2],
    },
    spec: {
      body: [{ shape: { type: 'ball', radius: ballRadius } }],
      mass: cargoMass,
      inertia: [sphere, sphere, sphere],
      drag: 0.5 * 1.225 * 0.47 * Math.PI * ballRadius ** 2,
      rollingResistance: 0.04,
      spinFriction: 0.055,
      magnus: 0.4,
      spinDecay: 0.12,
      ...pieceMaterial('cargo2019'),
      // Effective fit to SVR Q88, checked against SF1 and three other venues.
      surfaceRestitution: { carpet: 0.94 },
    },
  },
} satisfies Record<string, GamePiece>
