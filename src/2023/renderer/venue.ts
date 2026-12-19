import { FIELD_CENTER_X, FIELD_CENTER_Z } from '../fieldLayout'
import { createVenue as venue } from '../../../shared/view/venue'
export { floorY, frontRow } from '../../../shared/view/venue'
export const createVenue = (scene: Parameters<typeof venue>[0]) => venue(scene, FIELD_CENTER_X, FIELD_CENTER_Z)
