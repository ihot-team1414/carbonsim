// Powered roller stroke, followed by free contact. Use the grid's local
// forward and lateral axes so Red and Blue see identical geometry.
import { Euler, Quaternion, Vector3 } from 'three'
import { coneContact } from '../coneContact'
import { gridPanels } from '../cubeContact'
import { cubeBody, radius, reach, type CubeSurfaces } from '../cubeTumble'
import { clamp, fk, grip, ik, objectRoll, type Piece } from '../kinematics'
import { GRID } from '../fieldLayout'
import { nominalExit, releaseStroke } from '../pieceMotion'
import { reflect, side } from './alignment'
import type { Body } from '../../../shared/physics'
import type { Cargo } from './feeds'

export type DisplayPiece = Cargo & { y: number; roll: number; yaw?: number }
type Node = { x: number; y: number; z: number; rest: number }
type Grip = ReturnType<typeof fk>
export const feedTime = 0.2

// The wrist backs out while the rollers feed. Hold the original pitch.
// Sample the chassis again at separation, so getting bumped during the
// stroke changes both the release point and the velocity.
export function stroke(b: Body, tip: Grip, piece: Piece, time: number) {
  const speed = nominalExit(piece)
  const { shift, travel } = releaseStroke(piece, speed, time, feedTime)
  const roll = objectRoll(piece, tip.pitch)
  const dx = Math.sin(roll),
    dy = -Math.cos(roll)
  const reach = tip.x + dx * shift
  const c = Math.cos(b.yaw),
    s = Math.sin(b.yaw)
  const q = ik(tip.x + dx * (shift - travel), tip.y + dy * (shift - travel), tip.pitch, -1, piece)
  const pose = {
    piece,
    x: b.x + c * reach,
    y: tip.y + dy * shift - grip(piece),
    z: b.z + s * reach,
    yaw: b.yaw,
    roll,
  }
  return {
    pose,
    q,
    travel,
    vx: b.vx - b.omega * s * reach + c * dx * speed,
    vz: b.vz + b.omega * c * reach + s * dx * speed,
    vy: dy * speed,
    omega: b.omega,
  }
}
type Launch = ReturnType<typeof stroke>
export type ContactFlight = {
  pose: DisplayPiece
  advance: (dt: number) => boolean
  settledRow: () => number | undefined
}

// Extrude the same GE-23076 shelves and GE-23077/79 lips as the planar
// release solver. The CAD side sheets stand 75 mm above each tray.
// Coordinates are relative to the grid face and the selected column.
const up = new Vector3(0, 1, 0)
const dividerHeight = (x: number) => (x < 0.3571 ? 0.1286 : x < 0.7968 ? 0.5992 : 0.9033)
const lips = [gridPanels[2], gridPanels[3]]
const halfBay = 0.2318
const cubeSurfaces: CubeSurfaces = {
  vertex(x, y, z, hit) {
    if (x < -radius) return
    if (x <= 0.36 && Math.abs(z) <= halfBay) hit(up, 0.004 + radius - y)
    // Closest point to the rounded core on each finite panel. The cube
    // can catch a corner or rotate back off a lip under its own weight.
    const dz = z - clamp(z, -halfBay, halfBay)
    if (Math.abs(dz) < radius + 0.003)
      for (const p of gridPanels) {
        const u = x - p.ax,
          v = y - p.ay
        const t = clamp(u * p.ux + v * p.uy, 0, p.length)
        const a = u - t * p.ux,
          b = v - t * p.uy
        const r = radius + p.skin
        const d2 = a * a + b * b + dz * dz
        if (d2 > 0 && d2 < r * r) {
          const d = Math.sqrt(d2)
          hit(
            b > 0 && Math.abs(a) + Math.abs(dz) < 1e-9 ? up : new Vector3(a / d, b / d, dz / d),
            r - d,
          )
        }
      }
    // Divider tops over the hybrid, middle and high bays respectively.
    const height = dividerHeight(x)
    const across = Math.abs(z) - (halfBay + 0.0028)
    const above = Math.max(0, y - height)
    if (Math.abs(across) < radius + 0.0028 && x <= 1.344 && above < radius + 0.0028) {
      const d = Math.hypot(across, above)
      if (d > 0) hit(new Vector3(0, above / d, (Math.sign(z) * across) / d), radius + 0.0028 - d)
    }
  },
  edges(p, hit) {
    // Sample the narrow top edges of the retaining lips and dividers.
    // Spacing below the corner radius keeps a straddling face supported.
    const r = reach + 0.003
    for (const lip of lips) {
      if (Math.abs(p.x - lip.bx) > r || Math.abs(p.y - lip.by) > r) continue
      for (let k = -6; k <= 6; k++)
        hit(lip.bx, lip.by, clamp(p.z + k * 0.03, -halfBay, halfBay), lip.skin)
    }
    if (Math.abs(Math.abs(p.z) - halfBay) > r) return
    const z = Math.sign(p.z) * (halfBay + 0.0028)
    for (let k = -6; k <= 6; k++) {
      const x = p.x + k * 0.03
      if (x < 0 || x > 1.344) continue
      const h = dividerHeight(x)
      if (Math.abs(p.y - h) < r) hit(x, h, z, 0.0028)
    }
  },
}

function cubeFlight(i: number, launch: Launch, goal: Node): ContactFlight {
  const s = side(i),
    yaw = i < 3 ? 0 : Math.PI
  const { pose: p, vx, vy, vz, omega } = launch
  const half = grip('cube')
  const body = cubeBody(
    {
      p: new Vector3(reflect(p.x, i) - GRID, p.y + half, s * (p.z - goal.z)),
      v: new Vector3(s * vx, vy, s * vz),
      q: new Quaternion().setFromEuler(new Euler(0, yaw - p.yaw, p.roll, 'YXZ')),
      spin: new Vector3(0, -omega, 0),
      restitution: 0.4,
    },
    0,
    cubeSurfaces,
  )
  const pose = { ...p, yaw, roll: 0, orientation: body.q.toArray() }
  let elapsed = 0,
    steps = 0
  return {
    pose,
    advance(dt) {
      elapsed += dt
      while (steps < Math.floor(elapsed * 1000 + 1e-7) && steps < 2500 && !body.sleeping) {
        steps++
        body.advance(steps / 1000, 0.001)
      }
      pose.x = reflect(GRID + body.p.x, i)
      pose.y = body.p.y - half
      pose.z = goal.z + s * body.p.z
      pose.orientation = body.q.toArray()
      return body.sleeping || steps >= 2500
    },
    settledRow() {
      const { x, y, z } = body.p
      if (!body.sleeping || Math.abs(z) >= halfBay) return
      for (const [row, h] of [0.827, 0.523, 0.004].entries()) {
        if (
          Math.abs(y - half - h) < 0.004 &&
          x >= [0.8062, 0.3627, 0][row] &&
          x <= [1.238, 0.7945, 0.3571][row]
        )
          return row
      }
    },
  }
}

export function launchPiece(i: number, launch: Launch, goal: Node, row: number): ContactFlight {
  if (launch.pose.piece === 'cube') return cubeFlight(i, launch, goal)
  // Resolve the post in the plane of the wrist. Keep the lateral component
  // for contacts all around the open flange and along the taper.
  const { pose: p, vx, vy, vz } = launch
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw)
  const dx = p.x - reflect(goal.x, i),
    dz = p.z - goal.z
  const motion = coneContact({
    row,
    goalX: goal.x,
    goalY: goal.y,
    rest: goal.rest,
    gridX: GRID,
    x: goal.x + dx * c + dz * s,
    y: p.y,
    roll: p.roll,
    vx: vx * c + vz * s,
    vy,
    omega: 0,
    lateral: { z: dz * c - dx * s, vz: vz * c - vx * s },
  })
  const pose = { ...p }
  let time = 0
  return {
    pose,
    advance(dt) {
      time += dt
      const value = motion.at(time),
        across = motion.lateralAt(time)
      pose.x = reflect(goal.x, i) + c * (value.x - goal.x) - s * across
      pose.z = goal.z + s * (value.x - goal.x) + c * across
      pose.y = value.y
      pose.roll = value.roll
      return time >= motion.duration
    },
    settledRow: () => (motion.scored ? row : undefined),
  }
}
