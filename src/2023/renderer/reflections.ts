import { FIELD_CENTER_X, FIELD_CENTER_Z } from '../fieldLayout'
import { createReflections as reflections } from '../../../shared/view/reflections'
export { mirrorProjection } from '../../../shared/view/reflections'
export const createReflections = reflections.bind(null, FIELD_CENTER_X, FIELD_CENTER_Z)
