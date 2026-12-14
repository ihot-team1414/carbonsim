import { periodAt } from '../../shared/sim'
import { START_X, X, inStage, type Alliance, type XZ } from './field'
import type { Goal } from './types'
export const AUTO_SECONDS = 15,
  TELEOP_SECONDS = 135,
  MATCH_SECONDS = AUTO_SECONDS + TELEOP_SECONDS
export class Match2024 {
  elapsed = 0
  left = false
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
    return this.elapsed >= MATCH_SECONDS - 20 ? 'endgame' : 'teleop'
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
  get score() {
    const c = this.counts
    return (
      (this.left ? 2 : 0) +
      5 * (c.autoSpeaker + c.amplified) +
      2 * (c.autoAmp + c.speaker) +
      c.amp +
      (this.endgame === 'climb' ? 3 : this.endgame === 'park' ? 1 : 0)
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
  tick(dt: number, robot: XZ & { half: number; yaw: number }) {
    if (this.phase === 'done') return
    this.elapsed = Math.min(MATCH_SECONDS, this.elapsed + dt)
    for (const edge of [AUTO_SECONDS, MATCH_SECONDS - 20, MATCH_SECONDS])
      if (Math.abs(this.elapsed - edge) < 1e-8) this.elapsed = edge
    const radius = robot.half * (Math.abs(Math.sin(robot.yaw)) + Math.abs(Math.cos(robot.yaw)))
    if (this.elapsed <= AUTO_SECONDS && X(this.side, robot.x) - radius > START_X) this.left = true
    if (
      this.elapsed === MATCH_SECONDS &&
      this.endgame === 'none' &&
      inStage(this.side, robot, robot.half)
    )
      this.endgame = 'park'
  }
}
