import { type PieceState } from '../../shared/physics/rigid'
import { atan2, hypot } from '../../shared/physics/rigid/math'
import { type Base } from '../../shared/physics'
import { CameraClock } from '../../shared/sim/camera'
import { draw, visible, type Center } from '../../shared/sim'
import { length, width } from './dimensions'
import { floorPlan } from './navigation'

export type Observation = Center & { id: number; yaw: number }
export type Frame = { time: number; cubes: Observation[]; traffic: Center[] }
const clocks = new CameraClock({})
// The low camera returns floor detections and other bumper centers, never an
// opponent's controls, velocities, grip state, or a tray's contact list.
export class Vision {
  private last = -1
  private frames: Frame[] = []
  private view: Frame = { time: -1, cubes: [], traffic: [] }
  constructor(private seed: number) {}
  read(
    now: number,
    slot: number,
    bodies: readonly Base[],
    pieces: readonly Readonly<PieceState>[],
  ) {
    const tick = clocks.tick(now)
    if (tick !== this.last) {
      this.last = tick
      const own = bodies[slot]
      const peers = bodies.map((b, i) => (i === slot ? undefined : b))
      const sight = { own, peers }
      const traffic: Center[] = []
      for (const b of peers) {
        if (
          !b ||
          !visible(sight, b, hypot(b.x - own.x, b.z - own.z), 5.8) ||
          !floorPlan.clearSegment(own.x, own.z, 0, b.x, b.z, 0)
        )
          continue
        traffic.push({ x: b.x, z: b.z })
      }
      const cubes: Observation[] = []
      for (const {
        position: [x, y, z],
        rotation: q,
        id,
      } of pieces) {
        if (y > 0.221 || y < 0.083 || x < 0 || x > length || z < 0 || z > width) continue
        const d = hypot(x - own.x, z - own.z)
        if (!visible(sight, { x, z }, d, 5.8)) continue
        if (!floorPlan.clearSegment(own.x, own.z, 0, x, z, 0)) continue
        const yaw = atan2(2 * (q[1] * q[3] - q[0] * q[2]), 1 - 2 * (q[1] ** 2 + q[2] ** 2))
        const noise = (channel: number) =>
          (draw(this.seed + id, tick * 7 + channel) - 0.5) * (0.007 + d * 0.004)
        cubes.push({ x: x + noise(0), z: z + noise(1), id, yaw: -yaw + noise(2) })
      }
      this.frames.push({ time: now, cubes, traffic })
    }
    while (this.frames.length && clocks.delivered(this.frames[0].time, now))
      this.view = this.frames.shift()!
    return this.view
  }
}
