import type { Feeder, RigidWorld, Vec3 } from '../../shared/physics/rigid'
import { clamp, hypot, length as length3 } from '../../shared/physics/rigid/math'
import { fromRail, fromWall, length, middle, rocket, width } from './layout'

export const hands: Feeder[] = ['hatch', 'cargo2019'].map((piece) => ({
  id: 'crew-' + piece,
  piece,
  supply: 0,
  at: [0, 0, 0],
}))

type Retrieval = { id: number; ready: number; path: Vec3[]; velocity: Vec3 }

/** §5.6. A game piece that clears a guardrail lands on the venue floor.
 * Lift the same piece back over a free stretch of rail, clear of the rockets.
 * The hand has finite speed and does not travel through the playing area. */
export class FieldCrew {
  private retrieving = new Map<string, Retrieval>()
  constructor(private world: RigidWorld) {}
  step() {
    const { world } = this
    for (const p of world.pieces) {
      if (p.gate !== undefined || p.holder !== undefined) continue
      const [x, y, z] = p.position
      if (y > 0.27 || Math.max(-x, x - length, -z, z - width) < 0.28) continue
      const hand = 'crew-' + p.kind
      if (!world.take(hand, p.id)) continue
      const wing = z < middle ? -1 : 1
      const side = x < length / 2 ? 'blue' : 'red'
      let out = clamp(fromWall(side, x), 1.75, length / 2 - 0.21)
      if (Math.abs(out - rocket.x) < 1.63) out = rocket.x + (out < rocket.x ? -1 : 1) * 1.63
      const at = fromWall(side, out)
      const aisle = fromRail(wing, -0.53)
      const path: Vec3[] = [
        [x, 0.98, z],
        [x, 0.98, aisle],
        [at, 0.98, aisle],
        [at, 0.98, fromRail(wing, 0.09)],
      ]
      this.retrieving.set(hand, {
        id: p.id,
        ready: world.time + 1.1,
        path,
        velocity: [0, 0, -wing * 1.3],
      })
    }
    for (const [hand, { id, ready, path, velocity }] of this.retrieving) {
      if (world.time < ready) continue
      const p = world.get(id)!
      const [x, y, z] = p.position
      if (path.length === 0) {
        world.open(hand, { velocity })
        this.retrieving.delete(hand)
        continue
      }
      const [tx, ty, tz] = path[0]
      if (
        path.length === 1 &&
        world.robots.some(({ chassis: r }) => hypot(tx - r.x, tz - r.z) < 1.3)
      )
        continue
      const dx = tx - x,
        dy = ty - y,
        dz = tz - z
      const u = Math.min(1, (1.6 * world.dt) / length3(dx, dy, dz))
      world.present(hand, { position: [x + dx * u, y + dy * u, z + dz * u], rotation: p.rotation })
      if (u === 1) path.shift()
    }
  }
}
