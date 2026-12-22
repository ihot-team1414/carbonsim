// Presentation only. A swerve chassis has no springs, but its treads and the
// carpet pad give a little. Drive the lean from the measured change in field
// velocity, in simulation seconds, and never write it back to the body.
type Motion = { vx: number; vz: number; yaw: number }
const { cos, sin, hypot, min, max } = Math

const stiffness = 21 ** 2, // about 3.3 Hz
  damping = 2 * 0.36 * 21,
  lean = 0.0026, // rad of squat per m/s²
  limit = 0.03,
  peak = 14 // m/s², so a bumper strike rocks the frame without a jolt

export class ChassisSway {
  pitch = 0
  roll = 0
  private pitchRate = 0
  private rollRate = 0
  private time?: number
  private vx = 0
  private vz = 0

  // Returns the same pose for a repeated time. A rewind, a seek or a new
  // match starts level, so scrubbing cannot kick the frame.
  update(time: number, { vx, vz, yaw }: Motion) {
    const dt = this.time === undefined ? -1 : time - this.time
    if (dt === 0) return this
    if (dt < 0 || dt > 0.2) {
      this.pitch = this.roll = this.pitchRate = this.rollRate = 0
    } else {
      let ax = (vx - this.vx) / dt,
        az = (vz - this.vz) / dt
      const scale = min(1, peak / max(1e-6, hypot(ax, az)))
      ax *= scale
      az *= scale
      // Accelerating forward lifts the front bumper. Accelerating toward
      // the right side of the frame lifts that side.
      const pitch = lean * (cos(yaw) * ax + sin(yaw) * az)
      const roll = lean * (sin(yaw) * ax - cos(yaw) * az)
      const steps = Math.ceil(dt / 0.006)
      const h = dt / steps
      for (let i = 0; i < steps; i++) {
        this.pitchRate += (stiffness * (pitch - this.pitch) - damping * this.pitchRate) * h
        this.rollRate += (stiffness * (roll - this.roll) - damping * this.rollRate) * h
        this.pitch = max(-limit, min(limit, this.pitch + this.pitchRate * h))
        this.roll = max(-limit, min(limit, this.roll + this.rollRate * h))
      }
    }
    this.time = time
    this.vx = vx
    this.vz = vz
    return this
  }
}
