import { CameraClock } from '../../shared/sim/camera'
import type { Bay } from './layout'
import type { Referee } from './referee'

/** Delayed indications visible to the drive team. Policy has no access to
 * identities in bays, contact forces, shots in flight or the physical world. */
export type Report = {
  panels: ReadonlySet<Bay>
  cargo: ReadonlySet<Bay>
  left: ReadonlySet<number>
}
export class ScoreFeed {
  private clock = new CameraClock({ framePeriod: 0.1, latency: 0.14 })
  private tick = -1
  private pending: { time: number; report: Report }[] = []
  private delivered: Report = { panels: new Set(), cargo: new Set(), left: new Set() }
  read(time: number, score: Pick<Referee, 'panels' | 'cargo' | 'left'>) {
    const tick = this.clock.tick(time)
    if (tick !== this.tick) {
      this.tick = tick
      this.pending.push({
        time,
        report: {
          panels: new Set(score.panels.keys()),
          cargo: new Set(score.cargo.keys()),
          left: new Set(score.left),
        },
      })
    }
    while (this.pending.length && this.clock.delivered(this.pending[0].time, time))
      this.delivered = this.pending.shift()!.report
    return this.delivered
  }
}
