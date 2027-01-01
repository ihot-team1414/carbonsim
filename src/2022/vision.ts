// Only this adapter reads the field to expose the simulated cameras. Each
// decision gets a delayed copy, never a reference to a live peer or ball.
import type { Alliance } from '../../shared/game'
import { segmentDistanceSquared } from '../../shared/planning'
import type { PieceState } from '../../shared/physics/rigid'
import { DelayedCenters, visible, type Center, type Pose } from '../../shared/sim'
import { colorOf } from './cargo'
import { distance, hub, length, width } from './layout'

export type Target = Center & { id: number; side: Alliance; vx: number; vz: number }
export type View = { balls: Target[]; peers: Center[] }
const hidden = (a: Center, b: Center) =>
  segmentDistanceSquared(hub.x, hub.z, a.x, a.z, b.x, b.z) < 0.92 ** 2

export class Vision {
  private sensor = new DelayedCenters()
  private frame = -1
  private slots = new Map<number, number>()
  private labels: ({ id: number; side: Alliance } | undefined)[] = []
  private sample: View = { balls: [], peers: [] }
  constructor(readonly index: number) {}

  record(time: number, bodies: readonly Pose[], balls: readonly Readonly<PieceState>[]) {
    const own = bodies[this.index]
    const peers = bodies.map((peer, j) => (this.index === j ? undefined : peer))
    const view = { own, peers }
    const seen = (p: Center) => !hidden(own, p) && visible(view, p, distance(own, p))
    const frame: (Center | undefined)[] = peers.map((p) => (p && seen(p) ? p : undefined))
    // Assign each ball a permanent slot so new detections cannot change
    // the labels of exposures that are still in flight.
    for (const {
      id,
      kind,
      position: [x, y, z],
    } of balls) {
      if (y > 0.28 || y < 0 || x < 0 || x > length || z < 0 || z > width) continue
      const point = { x, z }
      if (!seen(point)) continue
      let slot = this.slots.get(id)
      if (slot === undefined) {
        slot = peers.length + this.slots.size
        this.slots.set(id, slot)
        this.labels[slot] = { id, side: colorOf(kind) }
      }
      frame[slot] = point
    }
    this.sensor.record(time, frame)
  }

  read(time: number): View {
    const f = this.sensor.snapshot(time)
    if (!f || f.time === this.frame) return this.sample
    const dt = f.time - this.frame
    this.frame = f.time
    const peers: Center[] = [],
      balls: Target[] = []
    f.centers.forEach((p, i) => {
      if (!p) return
      const label = this.labels[i]
      if (!label) return void peers.push(p)
      const last = this.sample.balls.find((b) => b.id === label.id)
      const vx = last ? (p.x - last.x) / dt : 0,
        vz = last ? (p.z - last.z) / dt : 0
      balls.push({ ...p, ...label, vx, vz })
    })
    return (this.sample = { balls, peers })
  }
}
