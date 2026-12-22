import { collide, FieldContacts, type Body, type Field } from '../../../shared/physics'
import { fixedSteps } from '../../../shared/sim'
import { fk, grip, objectRoll, type Piece, type Pose } from '../kinematics'
import { nominalExit } from '../pieceMotion'
import { terrainPose, terrainHeight } from '../terrain'
import type { DisplayPiece } from './placement'
import type { Cargo } from './feeds'

const { cos, sin, hypot, abs, max } = Math
type Loose = {
  item: Cargo
  body: Body
  y: number
  vy: number
  roll: number
  tilts: number[]
}

// Practice outtakes are never scoring attempts. The rollers push clear of
// the folded wrist, retaining field velocity including rotation about the base.
export class Outtakes {
  private active: Loose[] = []
  private walls: FieldContacts
  constructor(field: Field) {
    this.walls = new FieldContacts(field, undefined, undefined, () => 0.18)
  }
  eject(b: Body & { q: Pose }, piece: Piece) {
    const tip = fk(b.q, piece)
    const c = cos(b.yaw),
      s = sin(b.yaw)
    const ground = terrainPose(b.x, b.z, b.yaw)
    const x = b.x + c * tip.x,
      z = b.z + s * tip.x
    const item = { x, z, piece }
    const speed = nominalExit(piece)
    const body = {
      x,
      z,
      yaw: b.yaw,
      omega: b.omega,
      vx: b.vx + speed * c - b.omega * tip.x * s,
      vz: b.vz + speed * s + b.omega * tip.x * c,
      half: piece === 'cone' ? 0.15 : 0.121,
      mass: piece === 'cone' ? 0.65 : 0.071,
    }
    this.walls.constrain(body, b)
    this.active.push({
      item,
      body,
      y: ground.height + max(0, tip.y - grip(piece)),
      vy: 0,
      roll: objectRoll(piece, tip.pitch),
      tilts: ground.tilts,
    })
    return item
  }

  // A lost feed clears the lip towards the carpet with the same gravity,
  // bumper contacts and settling behavior as a driver ejection.
  missChute({ x, y, z, roll }: DisplayPiece, vy: number, vz: number) {
    this.active.push({
      item: { x, z, piece: 'cone' },
      body: { x, z, yaw: Math.PI / 2, omega: 0, vx: 0, vz, half: 0.15, mass: 0.65 },
      y,
      vy,
      roll,
      tilts: [0, 0],
    })
  }

  step(dt: number, robots: Body[], floor: Cargo[]) {
    this.active = this.active.filter((p) => {
      const { body: b } = p
      let landed = false
      fixedSteps(dt, (h) => {
        const before = { ...b }
        b.x += b.vx * h
        b.z += b.vz * h
        b.yaw += b.omega * h
        p.y += (p.vy - 4.903325 * h) * h
        p.vy -= 9.80665 * h
        const height = terrainHeight(b.x, b.z, p.tilts)
        if (p.y <= height) {
          p.y = height
          p.vy = p.vy < -0.65 ? -p.vy * 0.17 : 0
          const gain = max(0, 1 - (6 * h) / max(1e-6, hypot(b.vx, b.vz)))
          b.vx *= gain
          b.vz *= gain
          b.omega *= gain
          landed = p.vy === 0
        }
        p.roll *= Math.exp(-9 * h)
        // Yield to the heavy bumper without changing the robot's state.
        if (p.y - height < 0.19) for (const robot of robots) collide(b, { ...robot }, () => 0.15)
        this.walls.constrain(b, before)
      })
      if (!landed || hypot(b.vx, b.vz) > 0.03 || abs(b.omega) > 0.1) return true
      p.item.x = b.x
      p.item.z = b.z
      floor.push(p.item)
      return false
    })
  }
  pieces() {
    return this.active.map(({ item, body, y, roll }) => ({
      piece: item.piece,
      x: body.x,
      z: body.z,
      y,
      roll,
      yaw: body.yaw,
    }))
  }
}
