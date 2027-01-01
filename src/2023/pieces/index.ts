// CHARGED UP on the shared physics engine.
import type { Field, WorldSpec } from '../../../shared/physics/rigid'
import { feeders, fixtures, linkages, regions, surfaces } from './field'
import { pieces } from './pieces'

export { carbon, pickup, placing } from './carbon'
export { cone, cube, pieces } from './pieces'
export {
  alliances,
  linkages,
  nodeRegion,
  posts,
  seated,
  slide,
  staging,
  stationPoses,
  stationJoint,
  tray,
  type Alliance,
} from './field'

/** The field alone, to try any other game's pieces on. */
export const field: Field = { fixtures, linkages, surfaces, regions, feeders }
// The match still poses its charge stations itself.
export const chargedUp: WorldSpec = { ...field, linkages: undefined, pieces }
