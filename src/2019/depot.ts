import type { Alliance } from '../../shared/game'
import type { RigidWorld } from '../../shared/physics/rigid'
import { DelayedCenters, framePeriod, type Center } from '../../shared/sim'
import { fromWall, middle, type Wing } from './layout'

/** A loading-station spotter sees loose Cargo near the two depots. A robot
 * only gets delivered centre samples, never the live rigid-body states. */
export class DepotView {
  private camera = new DelayedCenters()
  private next = 0
  record(world: RigidWorld) {
    if (world.time < this.next) return
    this.next += framePeriod
    this.camera.record(
      world.time,
      world.pieces.map((p) => {
        if (p.kind !== 'cargo2019' || p.holder !== undefined || p.position[1] > 0.237) return
        const [x, , z] = p.position
        return { x, z }
      }),
    )
  }
  leading(now: number, side: Alliance, wing: Wing) {
    let picked: Center | undefined
    const frame = this.camera.snapshot(now)
    for (const p of frame?.centers ?? []) {
      if (!p) continue
      const out = fromWall(side, p.x)
      const line = wing * (p.z - middle)
      if (out < 0.14 || out > 2.38 || line < 1.965 || line > 2.92) continue
      if (!picked || out > fromWall(side, picked.x)) picked = p
    }
    return picked
  }
}
