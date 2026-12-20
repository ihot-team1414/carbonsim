import { FIELD_CENTER_X, FIELD_CENTER_Z } from '../fieldLayout'

import { FieldTour as Tour } from '../../../shared/view/camera'
export { FrameRate } from '../../../shared/view/camera'
export class FieldTour extends Tour {
  constructor(random = Math.random) {
    super(FIELD_CENTER_X, FIELD_CENTER_Z, random)
  }
}
