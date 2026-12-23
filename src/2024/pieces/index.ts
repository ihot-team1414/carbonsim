// The 2024 game piece for the shared physics engine. Encore itself still plays
// on its own Note solver.
import { softRing, type Field, type PieceSpec, type WorldSpec } from '../../../shared/physics/rigid'
import { NOTE_HEIGHT, NOTE_RADIUS } from '../field'
import { feeders, fixtures, regions, surfaces } from './field'

export { goalRegion, staging } from './field'

// Measured, from the game manual: 14 in across, 2 in thick, 8.3 oz. That is
// 121 kg/m³ over the whole ring.
const tube = NOTE_HEIGHT / 2
const radius = NOTE_RADIUS - tube
const mass = 0.235
// Estimate of Young's modulus, Pa. Nobody publishes one for the Note. At its
// density, EVA foam measures 5.5 MPa (Chen et al., Polymers 2024, 16, 34) and
// open polyurethane foam scales to about 0.04 MPa. This is the middle of the two
// on a log scale. Encore narrows it down. With its CAD and this engine it picks up
// and shoots a Note of 0.2 to 1.2 MPa, and cannot shoot one of 0.1 or 2 MPa.
const young = 0.5e6

/** An orange foam ring that folds, squashes and springs back. Its origin is the
 *  middle of the hole, and it lies flat with Y up. */
export const note: PieceSpec = {
  ...softRing(radius, tube, { young, relaxation: 0.003 }),
  mass,
  // A solid ring of even density.
  inertia: [
    mass * (radius ** 2 / 2 + (5 / 8) * tube ** 2),
    mass * (radius ** 2 + (3 / 4) * tube ** 2),
    mass * (radius ** 2 / 2 + (5 / 8) * tube ** 2),
  ],
  material: { friction: 0.55, restitution: 0.2 }, // estimates, foam on carpet
  drag: 0.012, // estimate, tumbling
  // Hertz's line contact on a round bar of the same foam, for a 2 in wheel. It
  // packs solid as a squeeze nears half of its thickness, which is an estimate.
  skin: { stiffness: (Math.PI / 4) * young * 0.05, firm: 0.018, relaxation: 0.012 },
}
export const pieces = { note }

/** The field alone, to try any other game's pieces on. */
export const field: Field = { fixtures, surfaces, regions, feeders }
export const crescendo: WorldSpec = { ...field, pieces }
