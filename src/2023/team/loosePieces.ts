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
// A cone is ten times heavier, with most of that in its square rubber base.
// It slides and rocks on one edge but stays upright, so it can still be
// collected. Estimates for a GE-23700 cone on carpet.
const coneHalf = 0.104
const coneMass = 0.65
const coneBounce = (closing: number) => 0.2 * min(1, max(0, (closing - 0.35) / 2.3))
const coneRight = 47 // rad/s², gravity about a base edge
const quarter = Math.PI / 2

function wake(item: Cargo, tilts: number[]) {
  const cube = item.piece === 'cube'
  const q = item.orientation ? new Quaternion(...item.orientation) : new Quaternion()
  const axis = new Vector3(1, 0, 0).applyQuaternion(q)
  const body: Body = {
    x: item.x,
    z: item.z,
    yaw: cube ? Math.atan2(axis.z, axis.x) : (item.yaw ?? 0),
    vx: 0,
    vz: 0,
    omega: 0,
    half: cube ? half : coneHalf,
    mass: cube ? 0.071 : coneMass,
  }
  const y = terrainHeight(item.x, item.z, tilts)
  return { item, body, q, axis, vy: 0, y, tumble: 0, rock: 0, rockRate: 0 }
}

// Turn the square base through quarter turns, which leave it looking the
// same, until its local X axis lies nearest the push. The far edge of that
// axis is the one the cone rocks over.
function faceAlong(body: Body, vx: number, vz: number) {
  body.yaw += quarter * Math.round((Math.atan2(vz, vx) - body.yaw) / quarter)
}

// Resting pieces live in the same list as intake targets. Take the very same
// object out while it's moving and return it once it settles, retaining source
// and drop identity. A piece cannot be gripped through a robot's bumper.
export class LoosePieces {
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
        // A sliding piece shoves the one it runs into. Touching neighbours
        // at rest stay asleep.
        for (const { body, y } of this.moving) {
          if (abs(item.x - body.x) > 0.36 || abs(item.z - body.z) > 0.36) continue
          const loose = wake(item, tilts)
          if (y - loose.y > 0.2) continue
          const hit = collide({ ...loose.body }, { ...body })
          if (!hit || hit.closing < 0.12) continue
          floor.splice(n, 1)
          this.moving.push(loose)
          break
        }
        if (floor[n] !== item) continue
        for (const pad of pads) {
          if (abs(item.x - pad.x) > 0.85 || abs(item.z - pad.z) > 0.85) continue
          const loose = wake(item, tilts)
          if (!collide({ ...loose.body }, { ...pad })) continue
          floor.splice(n, 1)
          this.moving.push(loose)
          break
        }
      }
      for (let i = 1; i < this.moving.length; i++)
        for (let j = 0; j < i; j++) {
          const a = this.moving[i],
            c = this.moving[j]
          if (abs(a.y - c.y) < 0.2) collide(a.body, c.body, coneBounce, 0.012)
        }
      for (const p of this.moving) {
        const cube = p.item.piece === 'cube'
        const b = p.body,
          from = { x: b.x, z: b.z, yaw: b.yaw }
        // Quadratic air resistance is noticeable on the light inflatable
        // cube. A high-speed launch loses speed even before hitting carpet.
        const air = 1 / (1 + (cube ? 0.22 : 0.02) * h * hypot(b.vx, b.vz, p.vy))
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
          const drag = max(0, 1 - ((cube ? 4.9 : 6.4) * h) / max(0.001, hypot(b.vx, b.vz)))
          b.vx *= drag
          b.vz *= drag
          b.omega *= max(0, 1 - 7 * h)
          p.tumble *= max(0, 1 - 9 * h)
        }
        if (p.y - ground < 0.19)
          for (const [i, pad] of pads.entries()) {
            // Resolve on a copy of the 50+ kg chassis. A 71 g piece should not
            // change an already-resolved wall/robot contact in the drive solver.
            const hit = collide({ ...pad }, b, cube ? bounce : coneBounce, 0.012)
            if (!hit || hit.closing < 0.6) continue
            thump(i, min(1, hit.closing / 4.8))
            if (!cube) {
              faceAlong(b, b.vx, b.vz)
              p.rockRate = max(p.rockRate, min(5.6, (1.5 * hit.impulse) / b.mass))
              continue
            }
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
        if (p.rock || p.rockRate) {
          // Fall back onto the base, losing most of the energy at each slap.
          p.rockRate -= coneRight * h
          p.rock += p.rockRate * h
          if (p.rock <= 0) {
            p.rock = 0
            p.rockRate = p.rockRate < -0.7 ? -0.34 * p.rockRate : 0
          }
        }
        this.walls.constrain(b, from)
        // Bound pinches between a driven pad and a solid wall.
        const scale = min(1, 9 / max(0.001, hypot(b.vx, b.vz)))
        b.vx *= scale
        b.vz *= scale
        b.omega = max(-24, min(24, b.omega))
        if (!cube) continue
        p.q.premultiply(spin.setFromAxisAngle(up, -b.omega * h))
        if (p.tumble) p.q.premultiply(spin.setFromAxisAngle(p.axis, p.tumble * h))
        if (!p.vy && p.tumble < 2) p.q.slerp(spin.setFromAxisAngle(up, -b.yaw), min(1, h * 16))
        p.q.normalize()
      }
    })
    this.moving = this.moving.filter((p) => {
      const b = p.body
      if (p.vy || hypot(b.vx, b.vz) > 0.05 || abs(b.omega) > 0.15 || p.tumble > 0.25 || p.rock)
        return true
      p.item.x = b.x
      p.item.z = b.z
      if (p.item.piece === 'cube') p.item.orientation = p.q.setFromAxisAngle(up, -b.yaw).toArray()
      else p.item.yaw = b.yaw
      floor.push(p.item)
      return false
    })
  }
  pieces() {
    return this.moving.map(({ body: b, item, q, y, rock }) => {
      const pose = { piece: item.piece, source: item.source, x: b.x, z: b.z }
      if (item.piece === 'cube')
        return { ...pose, y: y + support(q) - half, roll: 0, orientation: q.toArray() }
      // The base centre rises as the cone tips over its leading edge.
      return { ...pose, y: y + coneHalf * Math.sin(rock), roll: -rock, yaw: b.yaw }
    })
  }
}
