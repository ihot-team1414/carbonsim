import type { LineupCall } from './radio'
import { draw } from '../../shared/sim'
import { trained, type Policy, type Strategy } from './strategy'
import { AUTO_SECONDS, ENDGAME_START, type Match2024 } from './rules'

// The rival coach can read both scoreboards and radio reports from its own
// team. Reassess after a full cycle and finish any committed feed first.
export class RivalCoach {
  private next = 33
  private lastOwn = 0
  private lastRival = 0
  private covered = 0
  private sampled = 0
  private turn = 0
  private pending?: Strategy
  constructor(
    private seed: number,
    readonly steal: Policy = trained.steal,
  ) {}
  policy(tactic: Strategy) {
    return tactic === 'steal' ? this.steal : trained[tactic]
  }
  opening(): Strategy {
    return (['double', 'single', 'steal'] as const)[Math.floor(3 * draw(this.seed, 71200))]
  }
  update(
    own: Match2024,
    rival: Match2024,
    tactic: Strategy,
    marked: boolean,
    ready: boolean,
    call?: LineupCall,
  ) {
    const t = own.elapsed
    if (t <= AUTO_SECONDS) {
      this.lastOwn = own.notePoints
      this.lastRival = rival.notePoints
      return
    }
    if (t >= ENDGAME_START - 7) return
    this.sampled++
    if (marked) this.covered++
    if (t >= this.next) {
      const attack = own.notePoints - this.lastOwn
      const allowed = rival.notePoints - this.lastRival
      const behind = own.score + 6 < rival.score
      const crowded = this.covered / this.sampled > 0.21
      const noise = draw(this.seed, 71201 + this.turn++)
      this.lastOwn = own.notePoints
      this.lastRival = rival.notePoints
      this.next = t + 15 + noise * 5
      this.sampled = this.covered = 0
      // A covered landing lane favors carrying the Note home. Change the
      // release lane when supply stalls and protect a lead against a burst.
      this.pending = undefined
      if (crowded && tactic !== 'steal') this.pending = 'steal'
      else if (attack < 7 || (behind && attack <= allowed))
        this.pending = tactic === 'double' ? 'steal' : 'double'
      else if (allowed >= 13 && allowed >= attack - 2)
        this.pending = tactic === 'single' ? 'steal' : 'single'
      else if (tactic === 'steal' && !crowded && attack < 13) this.pending = 'double'
      else if (!behind && tactic === 'double' && allowed >= 10) this.pending = 'single'
    }
    if (call && !call.ready(t, this.pending)) return
    if (this.pending && ready) {
      const plan = this.pending
      this.pending = undefined
      return plan
    }
  }
}
