import type { Scene } from 'three'
import { FieldInk } from '../../../shared/view/predictions'
import type { Estimate } from '../../../shared/sim'
import { FIELD_MIN_X, FIELD_MAX_X, FIELD_MIN_Z, FIELD_MAX_Z } from '../fieldLayout'
import { terrainHeight } from '../terrain'
import { blendEstimate, decisionPeriod } from '../perception'
type Roster = { alliance: 'red' | 'blue' }[]
export class Predictions {
  private ink: FieldInk
  private live?: Estimate
  constructor(
    scene: Scene,
    private teams: Roster,
  ) {
    this.ink = new FieldInk(
      scene,
      {
        halfWidth: 0.41,
        halfLength: 0.41,
        bounds: [FIELD_MIN_X, FIELD_MAX_X, FIELD_MIN_Z, FIELD_MAX_Z],
        decisionPeriod,
      },
      terrainHeight,
    )
  }
  roster(teams: Roster) {
    this.teams = teams
    this.live = undefined
  }
  show(estimate: Estimate | undefined, tilts: number[], live = false) {
    // Smooth live packets on the simulation clock. Scrubs already interpolate
    // recorded observations and must not inherit a later camera measurement.
    if (live && estimate?.tracks.length) {
      if (this.live) {
        const dt = estimate.time - this.live.time
        if (dt >= 0 && dt < 0.25)
          estimate = blendEstimate(this.live, estimate, estimate.time, 1 - Math.exp(-dt / 0.09))
      }
      this.live = estimate
    } else this.live = undefined
    this.ink.show({ estimate, roster: this.teams, tilts })
  }
}
