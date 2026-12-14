import { Predictions as Cones } from '../shared/view/predictions'
import { terrainHeight } from './terrain'
import { blendEstimate, decisionPeriod } from './perception'
export class Predictions extends Cones {
  constructor(
    scene: ConstructorParameters<typeof Cones>[0],
    teams: ConstructorParameters<typeof Cones>[1],
  ) {
    super(scene, teams, terrainHeight, decisionPeriod, blendEstimate)
  }
}
