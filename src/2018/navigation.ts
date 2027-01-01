import { type Base, type Twist } from '../../shared/physics'
import { atan2, clamp, cos, hypot, sin } from '../../shared/physics/rigid/math'
import { createField, expandBox, shortestPath, type Box, type Point } from '../../shared/planning'
import type { Center } from '../../shared/sim'
import {
  center,
  fenceHalfX,
  fromWall,
  length,
  mid,
  outrigger,
  cableHalf,
  cableSide,
  cableStart,
  platformDepth,
  platformHalf,
  ramp,
  scaleEdge,
  sides,
  trayHalfX,
  switchX,
  width,
} from './dimensions'
import { field } from './field'

const physical = field.walls.obstacles!
export const floorPlan = createField(field.walls.bounds, physical)
const banks: Box[] = sides.map((side) => [
  fromWall(side, switchX - fenceHalfX - 0.49) - 0.49,
  fromWall(side, switchX - fenceHalfX - 0.49) + 0.49,
  center - 0.54,
  center + 0.54,
])
const walls = physical.slice(0, 2).map((rect) => expandBox(rect, 0.675))
// A tipped scale only clears 1.22 m. Keep the carriage out of its shadow
// even on the return leg from the opposing wall.
const bypass = [
  ...walls,
  expandBox([mid - trayHalfX, mid + trayHalfX, center - scaleEdge, center + scaleEdge], 0.686),
]
// The ramps around each platform. Hitting one fast, or turning on it, can roll a robot.
const decks: Box[] = sides.map((side) => {
  const [a, b] = [outrigger, outrigger + platformDepth + ramp].map((d) => fromWall(side, mid - d))
  return [
    Math.min(a, b),
    Math.max(a, b),
    center - platformHalf - ramp,
    center + platformHalf + ramp,
  ]
})
// Sheet over the cables to the scale. At full speed it throws the front wheels up.
const covers: Box[] = [
  [mid - cableHalf, mid + cableHalf, 0, cableSide],
  [mid - cableHalf, mid + cableHalf, width - cableSide, width],
  ...sides.map((side): Box => {
    const [a, b] = [fromWall(side, switchX + fenceHalfX), fromWall(side, cableStart)]
    return [Math.min(a, b), Math.max(a, b), center - cableHalf, center + cableHalf]
  }),
]
const detour = decks.map((rect) => expandBox(rect, 0.3))
const careful = { speed: 1.5, turn: 1.6 } // m/s and rad/s with a wheel on a ramp
const gently = 2 // m/s over the cables
const near = (rects: Box[], { x, z }: Center, reach: number) =>
  rects.some(([x1, x2, z1, z2]) => hypot(x - clamp(x, x1, x2), z - clamp(z, z1, z2)) < reach)
const around = [...bypass, ...banks.map((rect) => expandBox(rect, 0.592))]
export const delta = (yaw: number) => atan2(sin(yaw), cos(yaw))
export const gap = (a: Center, b: Center) => hypot(a.x - b.x, a.z - b.z)
export const facing = (a: Base, b: Base) => Math.abs(delta(a.yaw - b.yaw))
export const along = (at: Base, d: number): Base => ({
  x: at.x + d * cos(at.yaw),
  z: at.z + d * sin(at.yaw),
  yaw: at.yaw,
})

function outside(p: Point, blocks: Box[]) {
  for (const [x1, x2, z1, z2] of blocks) {
    const [x, z] = p
    if (x <= x1 || x >= x2 || z <= z1 || z >= z2) continue
    const d = Math.min(x - x1, x2 - x, z - z1, z2 - z)
    if (d === x - x1) p[0] = x1
    else if (d === x2 - x) p[0] = x2
    else if (d === z - z1) p[1] = z1
    else p[1] = z2
  }
  return p
}
const inside = (x: number, z: number) =>
  x > 0.51 && x < length - 0.51 && z > 0.51 && z < width - 0.51

// Use the visibility graph for the fenced switches and the solid tower.
// Close the last few centimetres against a face in the exactly aligned pose.
export class Navigator {
  private corner?: Center
  private until = 0
  private last?: Center
  go(
    now: number,
    body: Base,
    goal: Base,
    limit: number,
    traffic: readonly Center[] = [],
    piles = true,
    deck = false,
  ): Twist {
    const dist = gap(body, goal)
    if (
      !this.last ||
      gap(this.last, goal) > 0.13 ||
      now >= this.until ||
      (dist < 0.45 && this.corner)
    ) {
      const blocks = [...(piles ? around : bypass), ...(deck ? [] : detour)]
      const a = outside([body.x, body.z], blocks)
      const b = outside([goal.x, goal.z], blocks)
      const path = dist > 0.45 ? shortestPath(a, b, blocks, inside) : undefined
      const next = path?.slice(1, -1).find(([x, z]) => hypot(body.x - x, body.z - z) > 0.116)
      this.corner = next ? { x: next[0], z: next[1] } : undefined
      this.until = now + 0.113
      this.last = goal
    }
    const target = this.corner ?? goal
    const dx = target.x - body.x,
      dz = target.z - body.z,
      d = hypot(dx, dz)
    const ramped = near(decks, body, 0.55)
    if (ramped) limit = Math.min(limit, careful.speed)
    else if (near(covers, body, 0.8)) limit = Math.min(limit, gently)
    const speed = Math.min(limit, Math.sqrt(d * 7), 5 * d)
    const angle = delta(goal.yaw - body.yaw)
    const omega =
      Math.sign(angle) *
      Math.min(ramped ? careful.turn : 3.15, Math.sqrt(11 * Math.abs(angle)), Math.abs(angle) * 5.7)
    let vx = (dx / Math.max(d, 0.0001)) * speed,
      vz = (dz / Math.max(d, 0.0001)) * speed
    if (d > 0.5)
      for (const b of traffic) {
        const u = b.x - body.x,
          w = b.z - body.z,
          r = hypot(u, w)
        if (r < 0.1 || r > 1.57 || u * vx + w * vz <= 0) continue
        const side = Math.sign(u * vz - w * vx) || Math.sign(body.x - mid) || 1
        const push = clamp((1.57 - r) * 2.35, 0, 1.38)
        vx += ((-w * side - u * 0.22) * push) / r
        vz += ((u * side - w * 0.22) * push) / r
      }
    return { vx, vz, omega }
  }
}
