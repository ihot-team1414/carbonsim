import {
  Perception as TrafficCamera,
  forecast as predict,
  blendEstimate as blend,
  type CameraMemory,
  type Center,
  type Estimate,
  type Track,
} from '../../shared/sim'
import { fitField } from './navigation'

export {
  cameraRange,
  framePeriod,
  horizon,
  latency,
  visible,
  type CameraMemory,
  type Estimate,
  type Track,
  type View,
} from '../../shared/sim'

// CHARGED UP steering cadence and forecast clearance at the grid, shelves
// and guardrails. The camera, track fit and motion model are shared.
export const decisionPeriod = 0.1
const field = { fitField: (p: Center) => fitField(p, 0.41) }

export class Perception extends TrafficCamera {
  constructor(seed = 0, prior?: CameraMemory) {
    super(seed, prior, field)
  }
}

export function forecast(tracks: readonly Track[], time = 0) {
  return predict(tracks, time, field)
}

export function blendEstimate(before: Estimate, after: Estimate, now: number, weight: number) {
  return blend(before, after, now, weight, field)
}
