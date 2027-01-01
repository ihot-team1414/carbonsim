import type { Alliance } from '../../shared/game'
import type { Base, Twist } from '../../shared/physics/drive'
import { clamp } from '../../shared/physics/rigid/math'
import { draw, Perception } from '../../shared/sim'
import { approach, distance } from './drive'
import { direction, fromRail, fromWall, length, middle, type Wing } from './layout'

/** One ship runner can leave for a single defensive shift between protecting
 * the preloads and filling the ship. The other two stay with their rockets. */
export function assignment(seed: number, side: Alliance) {
  const roll = draw(seed, 2019)
  return roll < 0.35 ? side === 'blue' : roll < 0.7 && side === 'red'
}

export class Patrol {
  private phase: 'ready' | 'cross' | 'screen' | 'leave' | 'done' = 'ready'
  private since = 0
  private contactSince = 0
  private corridor: Wing = 1
  private path: Base[] = []
  private camera: Perception
  private next = 0
  constructor(
    private seed: number,
    private side: Alliance,
    private id: number,
  ) {
    this.camera = new Perception(seed + id, undefined, { portableMath: true, cameraRange: 4.8 })
  }
  private at(x: number, rail: number): Base {
    return {
      x: fromWall(this.side, x),
      z: fromRail(this.corridor, rail),
      yaw: direction(this.side) > 0 ? 0 : Math.PI,
    }
  }
  start(now: number, p: Base) {
    if (this.phase !== 'ready' || now > 67) return false
    this.phase = 'cross'
    this.since = now
    this.corridor = p.z < middle ? -1 : 1
    this.path = [this.at(7.36, 2.02), this.at(length - 4.48, 1.91)]
    return true
  }
  // Only expose a track on this side of the ship. A view includes allied
  // bumpers, as they can occlude a more distant opponent in the same lane.
  expose(now: number) {
    return (this.phase === 'cross' || this.phase === 'screen') && now >= this.next
  }
  observe(now: number, poses: readonly Base[]) {
    if (!this.expose(now)) return
    this.next = now + 0.05
    this.camera.record(now, {
      own: poses[this.id],
      peers: poses.map((p, i) =>
        i === this.id || fromRail(this.corridor, p.z) > middle - 0.71 ? undefined : p,
      ),
    })
  }
  private withdraw(p: Base, opponent?: { x: number; z: number }) {
    this.phase = 'leave'
    const x = fromWall(this.side, p.x)
    const clear = opponent && fromWall(this.side, opponent.x) < x ? x + 0.44 : x - 0.44
    this.path = [
      this.at(Math.min(clear, length - 3.34), 2.57),
      this.at(7.68, 2.32),
      this.at(4.32, 2.31),
    ]
  }
  drive(now: number, p: Base): Twist | undefined {
    if (this.phase === 'cross' && fromWall(this.side, p.x) > length - 5.45) {
      this.phase = 'screen'
      this.since = now
    }
    if (this.phase === 'cross' && now - this.since > 4.2) this.withdraw(p)
    if (this.phase === 'screen') {
      const targets = this.camera
        .snapshot(now)
        .tracks.filter((t) => Math.floor(t.index / 3) !== Math.floor(this.id / 3))
      const closest = targets.sort((a, b) => distance(p, a) - distance(p, b))[0]
      // Make a single challenge. Clear the lane laterally before turning
      // back, so the two drivetrains don't push head-on during withdrawal.
      if (closest && distance(p, closest) < 1.12) this.contactSince ||= now
      else this.contactSince = 0
      if (
        (this.contactSince && now - this.contactSince > 0.5) ||
        now - this.since > 5.2 + draw(this.seed, 400) * 2.1
      )
        this.withdraw(p, closest)
      else {
        const lane = closest
          ? clamp(fromRail(this.corridor, closest.z + 0.13 * closest.vz), 1.1, 1.91)
          : 1.44
        return approach(p, this.at(length - 3.77, lane), 1.28)
      }
    }
    if (this.path.length && distance(p, this.path[0]) < 0.24) this.path.shift()
    if (this.path.length) return approach(p, this.path[0], 2.98)
    this.phase = 'done'
  }
}
