import { bumperGive } from './calibration'
import { FieldContacts, type Body, type Twist } from '../../shared/physics'
import { FIELD, type Alliance, type XZ } from './field'
import { AUTO_SECONDS, ENDGAME_START } from './rules'
import { markingsFor, opponent, overlaps, pocket } from './zones'

export const recoveryAction = 'Back off · drive load'
const walls = new FieldContacts(FIELD)
const { abs, min, max, hypot, atan2, cos, sin, PI } = Math

/** Mean wheel torque that means hard pushing, N m. Half of the drive's force limit. */
const heavy = 1.55

// Torque and current of the drive motors over the last tick.
// Compare it with post-contact odometry. A bumper impulse by itself says
// nothing about sustained work, and a wall need not produce a robot hit.
export class DriveLoad {
  torque = 0
  current = 0
  seconds = 0
  private bearing = 0
  private until = 0
  private exit?: XZ

  sample(wheels: readonly { torque: number; current: number }[]) {
    let torque = 0,
      current = 0
    for (const w of wheels) {
      torque += abs(w.torque)
      current += abs(w.current)
    }
    this.torque = torque / wheels.length
    this.current = current / wheels.length
  }

  observe(b: Body, cmd: Partial<Twist>, dt: number, pace: number, enabled: boolean) {
    const { vx = 0, vz = 0 } = cmd
    const requested = hypot(vx, vz)
    if (!enabled) {
      this.seconds = 0
      this.exit = undefined
      this.until = 0
      return
    }
    const progress = (vx * b.vx + vz * b.vz) / max(0.001, requested)
    const pushing =
      requested > 0.52 && this.torque > heavy * pace && progress < 0.32 && hypot(b.vx, b.vz) < 0.65
    if (pushing) {
      this.bearing = atan2(-vz, -vx)
      this.seconds = min(2, this.seconds + dt)
    } else this.seconds = max(0, this.seconds - dt * 3)
  }

  pullback(time: number, side: Alliance, b: Body) {
    if (time <= AUTO_SECONDS) return
    if (time < this.until) return this.exit
    if (this.seconds < 0.34 || time < this.until + 0.75) return
    const enemy = opponent(side)
    // From inside protected space any way out is better than none.
    const inside = !!pocket(enemy, b)
    for (const offset of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      const theta = this.bearing + (offset * PI) / 8
      const x = b.x + 0.8 * cos(theta),
        z = b.z + 0.8 * sin(theta)
      const candidate = { x, z, yaw: b.yaw, half: b.half }
      if (
        !walls.clearExit(b, x, z, b.half - bumperGive) ||
        (!inside && pocket(enemy, candidate)) ||
        (time >= ENDGAME_START && overlaps(candidate, markingsFor[enemy].stage))
      )
        continue
      this.exit = { x, z }
      // Half of this goes into turning the wheels around from the push.
      this.until = time + 0.95
      this.seconds = 0
      return this.exit
    }
  }
}
