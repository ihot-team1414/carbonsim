import type { PieceTolerance } from '../../shared/physics/rigid/variation'
import type { Piece } from './pieces'

type Profiles = Record<'typical' | 'limits', PieceTolerance>

// Bench stock without season-owned profiles. See docs/kickoff/specimens.md
// for the measurements and assumptions behind each range.
const stock: Record<string, Profiles> = {
  '2023/cone': {
    typical: { size: [0.995, 1.005], mass: [0.98, 1.02], stiffness: [0.95, 1.05] },
    limits: {
      // §5.8.1 specifies the flange width only. Scale the whole model with it.
      size: [209.55 / 212.7, 215.9 / 212.7],
      mass: [0.96, 1.04],
      stiffness: [0.9, 1.1],
    },
  },
  '2023/cube': {
    typical: { size: [0.99, 1.01], mass: [0.97, 1.03], inflation: [0.95, 1.05] },
    limits: {
      // The solver uses 242 mm. The lower jig check is loaded, and fill
      // variation is an estimate since FIRST supplies no pressure range.
      size: [234.95 / 242, 247.65 / 242],
      mass: [0.95, 1.05],
      inflation: [0.9, 1.1],
    },
  },
  '2024/note': {
    typical: {
      // 4481's per-ring mean diameters. One of the 33 masses exceeded §5.7.
      size: [351 / 355.6, 357.5 / 355.6],
      mass: [230 / 235, 242 / 235],
      stiffness: [0.92, 1.08],
    },
    limits: {
      size: [342.9 / 355.6, 368.3 / 355.6],
      mass: [229.63 / 235, 240.97 / 235],
      stiffness: [0.85, 1.15],
    },
  },
  'ITF/tennis': {
    typical: {
      size: [66.2 / 67, 67.8 / 67],
      mass: [56.85 / 57.7, 58.55 / 57.7],
      stiffness: [0.92, 1.08],
    },
    limits: {
      size: [65.4 / 67, 68.6 / 67],
      mass: [56 / 57.7, 59.4 / 57.7],
      // Two equal dents totalling 7.4 or 5.6 mm under 80 N at nominal size.
      stiffness: [0.86, 1.18],
    },
  },
}

const custom: Profiles = {
  typical: {
    size: [0.995, 1.005],
    mass: [0.98, 1.02],
    stiffness: [0.95, 1.05],
    friction: [0.95, 1.05],
  },
  limits: { size: [0.98, 1.02], mass: [0.95, 1.05], stiffness: [0.9, 1.1], friction: [0.9, 1.1] },
}

/** Return an editable profile. Invented pieces can inherit a game mesh and
 * material, but their builder's dimensions need their own estimated spread. */
export function specimenProfile(
  piece: Piece,
  mode: 'typical' | 'limits',
): PieceTolerance | undefined {
  if (piece.invented) return structuredClone(custom[mode])
  const season = mode === 'typical' ? piece.game?.tolerance : piece.game?.limits
  return structuredClone(season ?? stock[`${piece.from}/${piece.id}`]?.[mode])
}
