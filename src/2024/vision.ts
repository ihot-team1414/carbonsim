import {
  cameraRange,
  DelayedCenters,
  forecast,
  Perception,
  type Estimate,
  type Track,
} from '../../shared/sim'
import type { Body } from '../../shared/physics'
import type { XZ } from './field'

type Moving = XZ & { vx?: number; vz?: number }

// Standard cameras retain only centers. Overpowered pilots get a copy of
// the current kinematics, including at the first decision after a rotation.
export class Sight {
  private camera?: DelayedCenters
  private current?: { time: number; centers: (Moving | undefined)[] }

  constructor(readonly perfect = false) {
    if (!perfect) this.camera = new DelayedCenters()
  }
  visible(own: XZ, point: XZ) {
    return this.perfect || Math.hypot(own.x - point.x, own.z - point.z) < cameraRange
  }
  record(time: number, points: readonly (Moving | undefined)[]) {
    if (this.camera) return this.camera.record(time, points)
    this.current = { time, centers: points.map((p) => p && { x: p.x, z: p.z, vx: p.vx, vz: p.vz }) }
  }
  snapshot(now: number): typeof this.current {
    if (this.camera) return this.camera.snapshot(now)
    if (this.current && this.current.time <= now) return this.current
  }
}

class FieldTracker {
  private tracks: Track[] = []
  record(time: number, view: { own: Body; peers: readonly Body[] }) {
    this.tracks = view.peers.map(({ x, z, yaw, vx, vz, omega }, index) => ({
      x,
      z,
      yaw,
      vx,
      vz,
      omega,
      index,
      seen: time,
      uncertainty: 0,
    }))
  }
  snapshot(time: number): Estimate {
    const tracks = this.tracks.filter((t) => t.seen <= time)
    return { time, tracks, predict: forecast(tracks, time) }
  }
}

export const tracker = (seed: number, perfect: boolean) =>
  perfect ? new FieldTracker() : new Perception(seed)
