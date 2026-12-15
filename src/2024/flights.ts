import { CameraClock } from '../../shared/sim/camera'
import { cameraRange } from '../../shared/sim'
import { LENGTH, WIDTH, NOTE_RADIUS, type XZ } from './field'
import { freeLanding } from './notes'
import type { Landing, Note } from './types'

type Center = XZ & { y: number }
type Frame = { time: number; targets: Landing[] }

// A camera measures height as well as carpet position for airborne rings.
// Differentiate consecutive exposures, never the live launch or shooter.
// Keep estimates in capture order until their camera frames are delivered.
export class FlightCamera {
  private clock = new CameraClock({})
  private previous = new Map<number, Center>()
  private last = -Infinity
  private frames: Frame[] = []
  record(time: number, own: XZ, notes: readonly Note[]) {
    if (this.clock.tick(time) <= this.clock.tick(this.last)) return
    const dt = time - this.last
    const targets: Landing[] = []
    const visible = new Map<number, Center>()
    for (const n of notes) {
      if (n.state !== 'flight' || Math.hypot(n.x - own.x, n.z - own.z) >= cameraRange) continue
      const { x, y, z, id } = n
      visible.set(id, { x, y, z })
      const prior = this.previous.get(id)
      if (!prior || dt > 0.11) continue
      const p = freeLanding(prior, { x, y, z }, dt)
      // Reject shots headed beyond the carpet and low-speed rebounds.
      // A real wall deflection gets a new estimate on subsequent exposures.
      if (
        !p ||
        // Two samples straddling a bounce can project a spurious early
        // touchdown. Never replace the approach with an expired estimate.
        p.seconds <= this.clock.latency ||
        p.x < NOTE_RADIUS ||
        p.z < NOTE_RADIUS ||
        p.x > LENGTH - NOTE_RADIUS ||
        p.z > WIDTH - NOTE_RADIUS
      )
        continue
      // Direction back up the measured flight, in field coordinates.
      const bearing = Math.atan2(prior.z - z, prior.x - x)
      targets.push({ id, x: p.x, z: p.z, at: time + p.seconds, bearing })
    }
    this.last = time
    this.previous = visible
    while (this.frames.length > 1 && this.clock.delivered(this.frames[1].time, time))
      this.frames.shift()
    this.frames.push({ time, targets })
  }
  snapshot(time: number) {
    const frame = this.frames.findLast((f) => this.clock.delivered(f.time, time))
    if (!frame || time - frame.time > 0.24) return []
    return frame.targets.filter((p) => p.at >= time - 0.14)
  }
}
