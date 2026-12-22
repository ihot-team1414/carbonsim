import type { ConeChute } from './chutes'
import { cubeBumpers } from '../cubeBumpers'
import { cubeBody, support } from '../cubeTumble'
import { playerToss, throwFor } from '../cubeThrow'
import { FIELD_CENTER_X as center, FIELD_CENTER_Z, FIELD_MAX_Z } from '../fieldLayout'
import { grip, type Piece } from '../kinematics'
import { draw } from '../../../shared/sim'
import type { Body } from '../../../shared/physics'

export type Cargo = {
  piece: Piece
  x: number
  z: number
  source?: number
  /** Heading of a cone's square base after a robot has pushed it. */
  yaw?: number
  orientation?: [number, number, number, number]
}
type Toss = { body: ReturnType<typeof cubeBody>; source: number }

// Both single substations face the same long rail. Mirror along X only.
// Angular velocity is axial, so the reflected components are Y and Z.
function launch(source: number, seed: number) {
  const release = playerToss(seed)
  if (source === 1) {
    const { p, v, q, spin } = release
    p.x = 2 * center - p.x
    v.x *= -1
    spin.y *= -1
    spin.z *= -1
    q.y *= -1
    q.z *= -1
  }
  return cubeBody(release)
}

export class CubeFeeds {
  private next = [1.8, 2.25]
  private count = [0, 0]
  private active: Toss[] = []
  private probe: ReturnType<typeof cubeBumpers>
  constructor(
    robots: Body[],
    private chutes: ConeChute[],
  ) {
    // Only extrapolate across this control tick. Substeps see moving pads.
    const bodies = robots.map((b) => ({ ...b }))
    this.probe = cubeBumpers((t) => {
      robots.forEach((b, i) => {
        const p = bodies[i]
        p.x = b.x + b.vx * t
        p.z = b.z + b.vz * t
        p.yaw = b.yaw + b.omega * t
        p.vx = b.vx
        p.vz = b.vz
        p.omega = b.omega
      })
      return bodies
    })
  }

  step(time: number, dt: number, floor: Cargo[], moving: () => Cargo[] = () => []) {
    for (const source of [0, 1]) {
      if (time < this.next[source] || this.chutes[source].piece) continue
      // Count by current position, including loose and outtaken cubes. The
      // midfield staging marks and the opposite loading lane don't count.
      const inLane = (p: Cargo) =>
        p.piece === 'cube' && p.z >= FIELD_CENTER_Z + 1.2 && (p.x < center ? 0 : 1) === source
      const waiting = floor.filter(inLane).length + moving().filter(inLane).length
      if (waiting + this.active.filter((t) => t.source === source).length >= 2) {
        this.next[source] = time + 0.35
        continue
      }
      // Vary placement, favoring an open patch over a pile of unclaimed cubes.
      const key = 1414 + source * 10000 + this.count[source]++ * 11
      let seed = key,
        best = -1
      for (let k = key; k < key + 5; k++) {
        const { landing } = throwFor(k)
        const x = source ? 2 * center - landing.x : landing.x
        const room = floor.reduce(
          (d, p) => Math.min(d, Math.hypot(p.x - x, p.z - landing.z)),
          Infinity,
        )
        if (room > best) {
          best = room
          seed = k
        }
        if (best > 0.36) break
      }
      this.next[source] = time + 5.5 + 1.5 * draw(key, 68)
      this.active.push({ body: launch(source, seed), source })
    }
    this.active = this.active.filter(({ body, source }) => {
      for (let t = 0; t < dt;) {
        const h = Math.min(0.001, dt - t)
        t += h
        if (body.advance(t, h, this.probe) === -Infinity) return false
        if (body.sleeping) {
          floor.push({
            piece: 'cube',
            x: body.p.x,
            z: body.p.z,
            source,
            orientation: body.q.toArray(),
          })
          return false
        }
      }
      return true
    })
  }

  pieces() {
    return this.active.map(({ body: { p, q }, source }) => ({
      piece: 'cube' as const,
      source,
      x: p.x,
      y: Math.max(support(q), p.y) - grip('cube'),
      z: Math.min(p.z, FIELD_MAX_Z - support(q, true)),
      orientation: q.toArray(),
      roll: 0,
    }))
  }
}
