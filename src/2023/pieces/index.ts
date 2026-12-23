// CHARGED UP on the shared physics engine.
import type { Field, WorldSpec } from '../../../shared/physics/rigid'
import { feeders, fixtures, regions, surfaces } from './field'
import { pieces } from './pieces'

export { carbon, pickup, placing } from './carbon'
export { cone, cube, pieces } from './pieces'
export {
  alliances,
  nodeRegion,
  posts,
  seated,
  slide,
  staging,
  stationPoses,
  tray,
  type Alliance,
} from './field'

/** The field alone, to try any other game's pieces on. */
export const field: Field = { fixtures, surfaces, regions, feeders }
export const chargedUp: WorldSpec = { ...field, pieces }
