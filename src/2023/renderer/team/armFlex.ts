import { Compliance } from '../../compliance'
import { defaults } from '../../motion'
import { clamp, RAD, smooth, type Pose } from '../../kinematics'
import type { Robot } from '../../team/game'

// Differentiate authoritative poses, never the local driver's prediction
// corrections or a camera pan. Repeated frames must not advance the springs.
export class ArmFlex {
  private spring = new Compliance()
  private time?: number
  private pose?: Pose
  private gripAt = -Infinity
  private rolled?: number
  update(time: number, b: Robot) {
    const dt = time - (this.time ?? Infinity)
    if (dt < 0 || dt > 0.2) {
      this.spring.reset()
      this.gripAt = -Infinity
    }
    if (dt !== 0 || !this.pose) {
      this.time = time
      const [shoulder, elbow, wrist] = b.q ?? b.joints.map((v) => v / RAD)
      const q: Pose = [shoulder, elbow, wrist, b.x, b.z]
      // Keep the piece seated through roller contact. Continue integrating
      // while suppressed so the arm still settles after the handoff.
      if (b.q ? b.rollerAngle !== undefined : b.rollerAngle !== this.rolled) this.gripAt = time
      if (b.collectedAt === time) this.gripAt = time
      this.rolled = b.rollerAngle
      const gain = smooth(clamp((time - this.gripAt) / 0.14, 0, 1))
      this.pose = this.spring.step(
        q,
        b.yaw,
        !!b.held,
        { ...defaults, piece: b.held ?? b.mode },
        dt > 0 && dt <= 0.2 ? dt : 0,
        gain,
      )
    }
    return { q: this.pose, sway: this.spring.sway, twist: this.spring.twist }
  }
}
