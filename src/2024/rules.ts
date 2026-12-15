import { periodAt } from '../../shared/sim'
import { overlaps, reach } from './zones'
import { START_X, X, STAGES, type Alliance, type XZ } from './field'
import type { Goal } from './types'
export const AUTO_SECONDS = 15,
  TELEOP_SECONDS = 135,
  MATCH_SECONDS = AUTO_SECONDS + TELEOP_SECONDS,
  ENDGAME_START = MATCH_SECONDS - 20
export class Match2024 {
  elapsed = 0
  left = false
  private otherLeaves = new Set<number>()
  get leaves() {
    return Number(this.left) + this.otherLeaves.size
  }
  parks = 0
  foulPoints = 0
  ensembleAwarded = false
  charge = 0
  private until = 0
  // Seconds from the human player's button press to each aperture crossing.
  readonly windows: { start: number; shots: number[] }[] = []
  get lastWindow() {
    return this.windows.at(-1)
  }
  endgame: 'none' | 'park' | 'climb' = 'none'
  counts = { autoSpeaker: 0, autoAmp: 0, speaker: 0, amplified: 0, amp: 0 }
  constructor(readonly side: Alliance = 'blue') {}
  get phase() {
    if (this.elapsed >= MATCH_SECONDS) return 'done'
    if (this.elapsed <= AUTO_SECONDS) return 'auto'
    return this.elapsed >= ENDGAME_START ? 'endgame' : 'teleop'
  }
  get remaining() {
    return this.phase === 'auto'
      ? periodAt(this.elapsed, AUTO_SECONDS).remaining
      : MATCH_SECONDS - this.elapsed
  }
  get ampRemaining() {
    return this.phase === 'done' || this.until - this.elapsed < 1e-8 ? 0 : this.until - this.elapsed
  }
  get ampShotsLeft() {
    return this.amplified ? 4 - this.lastWindow!.shots.length : 0
  }
  get amplified() {
    return this.ampRemaining > 0
  }
  get notePoints() {
    const c = this.counts
    return 5 * (c.autoSpeaker + c.amplified) + 2 * (c.autoAmp + c.speaker) + c.amp
  }
  get score() {
    return (
      this.foulPoints +
      2 * this.leaves +
      this.notePoints +
      this.parks +
      (this.endgame === 'climb' ? 3 : 0)
    )
  }
  amplify() {
    if (this.phase === 'done' || this.phase === 'auto' || this.charge < 2 || this.amplified)
      return false
    this.charge = 0
    this.windows.push({ start: this.elapsed, shots: [] })
    this.until = this.elapsed + 10
    return true
  }
  // Crossings are interpolated inside the just-solved physics interval.
  scoreNote(goal: Goal, at = this.elapsed) {
    if (!Number.isFinite(at) || at < 0 || at > this.elapsed || at >= MATCH_SECONDS) return 0
    const score = this.score
    const auto = at <= AUTO_SECONDS
    const boosted = !!this.lastWindow && at >= this.lastWindow.start && at < this.until - 1e-8
    if (goal === 'amp') {
      this.counts[auto ? 'autoAmp' : 'amp']++
      if (!boosted) this.charge = Math.min(2, this.charge + 1)
    } else {
      this.counts[auto ? 'autoSpeaker' : boosted ? 'amplified' : 'speaker']++
      if (boosted) {
        const window = this.lastWindow!
        window.shots.push(at - window.start)
        if (window.shots.length >= 4) this.until = 0
      }
    }
    return this.score - score
  }
  tick(
    dt: number,
    robot: XZ & { half: number; yaw: number },
    others: (XZ & { half: number; yaw: number })[] = [],
    parkRobot = robot,
  ) {
    if (this.phase === 'done') return
    this.elapsed = Math.min(MATCH_SECONDS, this.elapsed + dt)
    for (const edge of [AUTO_SECONDS, ENDGAME_START, MATCH_SECONDS])
      if (Math.abs(this.elapsed - edge) < 1e-8) this.elapsed = edge
    if (this.elapsed <= AUTO_SECONDS) {
      const left = (b: typeof robot) => X(this.side, b.x) - reach(b) > START_X
      if (left(robot)) this.left = true
      others.forEach((b, i) => {
        if (left(b)) this.otherLeaves.add(i)
      })
    }
    if (this.elapsed === MATCH_SECONDS) {
      // A partner parked under the Stage also earns a point. Do not
      // credit the same bumper for both Park and Onstage.
      this.parks = [robot, ...others].filter(
        (b) =>
          !(this.endgame === 'climb' && b === parkRobot) && overlaps(b, STAGES[this.side].zone),
      ).length
      if (this.parks && this.endgame === 'none') this.endgame = 'park'
    }
  }
}
