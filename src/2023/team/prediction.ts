import { DriveWorld } from '../../../shared/physics'
import { driveRequest, type Frame, type FramePiece, type Robot } from './game'
import { field } from './alignment'
import { teamDrive, teamLimits, bumperRebound, grade } from './drivetrain'
import { stationContact, stationRequest } from './crossing'
import { idle, type DriverInput } from './controls'

type Sample = { seq: number; at: number; drive: DriverInput }

// Presentation only. Rebuild from the last authoritative pose and replay a
// bounded input history using the same swerve, traction and wall constraints.
// Never write the predicted pose into the match, coach, rumble or recording.
export class DriverPrediction {
  private inputs: Sample[] = []
  private driver = -1
  private heading = 0
  private tilts?: number[]
  private world = new DriveWorld(field, teamLimits, teamDrive, {
    rebound: bumperRebound,
    grade: (b) => grade(b, this.tilts),
  })
  private seen?: Robot
  private previous?: Robot
  private last = 0
  private correction = { x: 0, z: 0, yaw: 0 }
  private latest?: Frame
  private motion = new Map<number, readonly number[]>()
  private resetPose() {
    this.previous = this.seen = undefined
    this.correction = { x: 0, z: 0, yaw: 0 }
  }
  /** Loose pieces, carried on at the speed they had between the last two
   *  updates. A held one goes with its hand instead. */
  private pieces(frame: Frame, lag: number): FramePiece[] {
    const last = this.latest
    if (last !== frame) {
      this.latest = frame
      this.motion.clear()
      const dt = frame.time - (last?.time ?? Infinity)
      if (last && dt > 0 && dt < 0.12) {
        const before = new Map(last.pieces.map((p) => [p.id, p]))
        for (const { id, at, by } of frame.pieces) {
          const from = before.get(id)
          if (!from || by !== undefined || from.by !== undefined || from.at === at) continue
          this.motion.set(
            id,
            at.map((v, k) => (v - from.at[k]) / dt),
          )
        }
      }
    }
    if (!this.motion.size) return frame.pieces
    return frame.pieces.map((p) => {
      const v = this.motion.get(p.id)
      if (!v) return p
      const [x, y, z] = p.at
      // Never through the carpet between a bounce and the news of it.
      const height = Math.max(y + v[1] * lag, Math.min(y, p.piece === 'cube' ? 0.11 : 0))
      return { ...p, at: [x + v[0] * lag, height, z + v[2] * lag] }
    })
  }
  accept(driver: number, heading: number, ack: number) {
    if (driver !== this.driver || driver < 0) {
      this.inputs = []
      this.resetPose()
    }
    this.driver = driver
    this.heading = heading
    // Keep the last acknowledged stick position until the next change.
    while (this.inputs.length > 1 && this.inputs[1].seq <= ack) this.inputs.shift()
  }
  sample(seq: number, at: number, drive: DriverInput) {
    if (this.driver < 0) return
    this.inputs.push({ seq, at, drive })
    if (this.inputs.length > 24) this.inputs.shift()
  }
  render(frame: Frame, now: number, received: number, rtt: number): Frame {
    const age = Math.max(0, now - received)
    const robot = frame.robots[this.driver]
    if (age > 250) {
      this.resetPose()
      return frame
    }
    const lag = Math.min(50, age) / 1000
    const pieces = this.pieces(frame, lag)
    const robots = frame.robots.map((b) => ({
      ...b,
      x: b.x + b.vx * lag,
      z: b.z + b.vz * lag,
      yaw: b.yaw + b.omega * lag,
    }))
    const latest = this.inputs.at(-1)
    if (
      !robot ||
      !latest ||
      now - latest.at > 250 ||
      latest.drive.align ||
      latest.drive.balance ||
      robot.docking ||
      robot.alignment
    ) {
      this.resetPose()
      return { ...frame, robots, pieces }
    }
    const b = { ...robot }
    this.tilts = frame.tilts
    let t = Math.max(now - 180, received - Math.min(150, rtt))
    let heading = this.heading
    let input = idle().drive
    // Time between an input and the corresponding returned state includes
    // both network legs. New inputs move immediately, before their echo.
    const step = (until: number) => {
      const dt = (until - t) / 1000
      if (dt <= 0) return
      if (input.zero) heading = b.yaw
      const cmd = driveRequest(b, this.driver, input, heading)
      const contact = stationContact(b, frame.tilts ?? [0, 0])
      this.world.step([b], [contact ? stationRequest(cmd, contact) : cmd], dt)
      t = until
    }
    for (const sample of this.inputs) {
      if (sample.at > now) break
      step(sample.at)
      input = sample.drive
    }
    step(now)
    // Do not predict a drive through another robot or a brand-new impact.
    const near = robots.some(
      (other, i) => i !== this.driver && Math.hypot(b.x - other.x, b.z - other.z) < 1.05,
    )
    if (near || frame.time - (b.hit?.time ?? -1) < 0.12) {
      this.resetPose()
      return { ...frame, robots, pieces }
    }
    const dt = Math.min(0.05, (now - this.last) / 1000)
    if (this.seen !== robot && this.previous) {
      const p = this.previous
      const x = p.x + p.vx * dt - b.x,
        z = p.z + p.vz * dt - b.z,
        yaw = p.yaw + p.omega * dt - b.yaw
      this.correction =
        Math.hypot(x, z) < 0.32 && Math.abs(yaw) < 0.42 ? { x, z, yaw } : { x: 0, z: 0, yaw: 0 }
    }
    const decay = Math.exp(-dt / 0.036)
    for (const axis of ['x', 'z', 'yaw'] as const) b[axis] += this.correction[axis] *= decay
    this.last = now
    this.seen = robot
    this.previous = robots[this.driver] = b
    return { ...frame, robots, pieces }
  }
}
