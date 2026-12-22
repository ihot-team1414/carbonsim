import { coneFeed } from '../coneFeed'
import { FEED, ROLLER_RADIUS, clamp, smooth } from '../kinematics'
import { defaults, feedPoint, sourcePoint, waitingRoll } from '../motion'
import { delta, reflect } from './alignment'
import type { DisplayPiece } from './placement'

const feed = coneFeed()
const [mouthX, , mouthZ] = sourcePoint(defaults)
const yaw = Math.PI / 2
type Receiver = { index: number; x: number; z: number; yaw: number }

// One human player per station. A cone waiting at the top can be withdrawn,
// but once released it must finish its slide even if the robot drives off.
export class ConeChute {
  private elapsed = 0
  private requested = false
  private receiver?: Receiver
  piece?: DisplayPiece

  constructor(private firstRobot: number) {}

  request() {
    this.requested = true
  }

  align(index: number, x: number, z: number, heading: number) {
    if (Math.hypot(reflect(x, index) - mouthX, z - mouthZ) < 0.16 && Math.sin(heading) > 0.96)
      this.receiver = { index, x, z, yaw: heading }
  }

  step(dt: number, miss: (piece: DisplayPiece, vy: number, vz: number) => void) {
    const receiver = this.receiver
    const show = this.requested || this.elapsed > 0
    this.requested = false
    this.receiver = undefined
    if (!show) {
      this.piece = undefined
      return
    }
    if (receiver || this.elapsed > 0) this.elapsed += dt
    const remaining = Math.max(0, feed.duration - this.elapsed)
    const [x, y, z] = feedPoint(defaults, remaining)
    const pose: DisplayPiece = {
      piece: 'cone',
      x: reflect(x, this.firstRobot),
      y,
      z,
      yaw,
      roll: waitingRoll(defaults),
    }
    this.piece = pose
    if (!receiver) {
      if (this.elapsed >= feed.contact) {
        // A late loss already includes the braking applied by the rollers.
        const [, priorY, priorZ] = feedPoint(defaults, remaining + dt)
        miss(pose, (y - priorY) / dt, (z - priorZ) / dt)
        this.piece = undefined
        this.elapsed = 0
      }
      return
    }

    // Only the last part of the feed moves with the intake rollers.
    const u = smooth(clamp((this.elapsed - feed.contact) / (feed.duration - feed.contact), 0, 1))
    pose.x += (receiver.x - reflect(mouthX, this.firstRobot)) * u
    pose.z += (receiver.z - mouthZ) * u
    pose.yaw = yaw + delta(receiver.yaw - yaw) * u
    if (!remaining) {
      this.piece = undefined
      this.elapsed = 0
    }
    return {
      index: receiver.index,
      rollerAngle: Math.max(0, FEED - feed.left(remaining)) / ROLLER_RADIUS,
      seated: !remaining,
    }
  }
}
