import { Quaternion, Vector3 } from 'three'
import { collide, FieldContacts, type Base, type Body, type Field } from '../../../shared/physics'
import { fixedSteps } from '../../../shared/sim'
import { grip } from '../kinematics'
import { support } from '../cubeTumble'
import { terrainHeight } from '../terrain'
import type { Cargo } from './feeds'

const { abs, hypot, min, max } = Math
const half = grip('cube')
const up = new Vector3(0, 1, 0)
// A soft cube deadens slow nudges but springs off a fast moving pad.
const bounce = (closing: number) => 0.76 * min(1, max(0, (closing - 0.35) / 2.3))

function wake(item: Cargo, tilts: number[]) {
  const q = item.orientation ? new Quaternion(...item.orientation) : new Quaternion()
  const axis = new Vector3(1, 0, 0).applyQuaternion(q)
  const body: Body = {
    x: item.x,
    z: item.z,
    yaw: Math.atan2(axis.z, axis.x),
    vx: 0,
    vz: 0,
    omega: 0,
    half,
    mass: 0.071,
  }
  return { item, body, q, axis, vy: 0, y: terrainHeight(item.x, item.z, tilts), tumble: 0 }
}

// Resting cubes live in the same list as intake targets. Take the very same
// object out while it's flying and return it once it settles, retaining source
// and drop identity. A cube cannot be gripped through a robot's bumper.
export class LooseCubes {
  private moving: ReturnType<typeof wake>[] = []
  private walls: FieldContacts
  constructor(field: Field) {
    this.walls = new FieldContacts(field, undefined, undefined, (v) => bounce(v) * 0.83, {
      give: 0.008,
      wallFriction: 0.24,
      resetGap: 0.025,
    })
  }
  step(
    dt: number,
    floor: Cargo[],
    before: Base[],
    robots: Body[],
    tilts: number[],
    thump: (i: number, strength: number) => void,
  ) {
    const pads = robots.map(({ x, z, yaw, vx, vz, omega, half, mass }) => ({
      x,
      z,
      yaw,
      vx,
      vz,
      omega,
      half,
      mass,
    }))
    const spin = new Quaternion()
    fixedSteps(dt, (h, t) => {
      const fraction = (t + h) / dt
      pads.forEach((p, i) => {
        const a = before[i],
          b = robots[i]
        p.x = a.x + (b.x - a.x) * fraction
        p.z = a.z + (b.z - a.z) * fraction
        p.yaw = a.yaw + (b.yaw - a.yaw) * fraction
      })
      for (let n = floor.length - 1; n >= 0; n--) {
        const item = floor[n]
        if (item.piece !== 'cube') continue
        for (const pad of pads) {
          if (abs(item.x - pad.x) > 0.85 || abs(item.z - pad.z) > 0.85) continue
          const loose = wake(item, tilts)
          if (!collide({ ...loose.body }, { ...pad })) continue
          floor.splice(n, 1)
          this.moving.push(loose)
          break
        }
      }
      for (const p of this.moving) {
        const b = p.body,
          from = { x: b.x, z: b.z, yaw: b.yaw }
        // Quadratic air resistance is noticeable on the light inflatable
        // cube. A high-speed launch loses speed even before hitting carpet.
        const air = 1 / (1 + 0.22 * h * hypot(b.vx, b.vz, p.vy))
        b.vx *= air
        b.vz *= air
        p.vy *= air
        b.x += b.vx * h
        b.z += b.vz * h
        b.yaw += b.omega * h
        p.y += (p.vy - 4.903325 * h) * h
        p.vy -= 9.80665 * h
        const ground = terrainHeight(b.x, b.z, tilts)
        if (p.y <= ground) {
          p.y = ground
          p.vy = p.vy < -0.65 ? -p.vy * 0.55 : 0
          const drag = max(0, 1 - (4.9 * h) / max(0.001, hypot(b.vx, b.vz)))
          b.vx *= drag
          b.vz *= drag
          b.omega *= max(0, 1 - 7 * h)
          p.tumble *= max(0, 1 - 9 * h)
        }
        if (p.y - ground < 0.19)
          for (const [i, pad] of pads.entries()) {
            // Resolve on a copy of the 50+ kg chassis. A 71 g piece should not
            // change an already-resolved wall/robot contact in the drive solver.
            const hit = collide({ ...pad }, b, bounce, 0.012)
            if (!hit || hit.closing < 0.6) continue
            thump(i, min(1, hit.closing / 4.8))
            // Redirect part of the horizontal impulse into lift and end-over-end
            // spin. A grazing blow transfers much less than a broadside hit.
            const kick = min(hit.impulse / b.mass, hypot(b.vx, b.vz), 8.4)
            if (kick > 1.2 && p.vy <= 0) {
              p.vy = 0.4 * kick
              p.axis.set(b.vz, 0, -b.vx).normalize()
              p.tumble = 2.4 * kick
              b.vx *= 0.86
              b.vz *= 0.86
            }
          }
        this.walls.constrain(b, from)
        // Bound pinches between a driven pad and a solid wall.
        const scale = min(1, 9 / max(0.001, hypot(b.vx, b.vz)))
        b.vx *= scale
        b.vz *= scale
        b.omega = max(-24, min(24, b.omega))
        p.q.premultiply(spin.setFromAxisAngle(up, -b.omega * h))
        if (p.tumble) p.q.premultiply(spin.setFromAxisAngle(p.axis, p.tumble * h))
        if (!p.vy && p.tumble < 2) p.q.slerp(spin.setFromAxisAngle(up, -b.yaw), min(1, h * 16))
        p.q.normalize()
      }
    })
    this.moving = this.moving.filter((p) => {
      const b = p.body
      if (p.vy || hypot(b.vx, b.vz) > 0.05 || abs(b.omega) > 0.15 || p.tumble > 0.25) return true
      p.item.x = b.x
      p.item.z = b.z
      p.item.orientation = p.q.setFromAxisAngle(up, -b.yaw).toArray()
      floor.push(p.item)
      return false
    })
  }
  pieces() {
    return this.moving.map(({ body: b, item, q, y }) => ({
      piece: item.piece,
      source: item.source,
      x: b.x,
      z: b.z,
      y: y + support(q) - half,
      roll: 0,
      orientation: q.toArray(),
    }))
  }
}
