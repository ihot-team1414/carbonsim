// Game pieces. PLACEHOLDER physics: a loose piece only moves when a bumper pushes
// it, and a released piece follows a fixed arc. Replace this with real motion.
import { createField } from '../../shared/planning'
import { solids, type Field, type Goal, type PieceKind, type XZ } from './field'

const { abs, cos, hypot, max, min, sign, sin } = Math
type Point = XZ & { y: number }
export type Piece = Point & {
  id: number
  kind: PieceKind
  radius: number
  /** Direction of a tube on the carpet. */
  yaw: number
  state: 'floor' | 'held' | 'flight' | 'scored'
  /** Seconds in the current state. */
  clock: number
  home: XZ
  toss?: { from: Point; to: Point; goal?: Goal; by: string }
}
export type Square = XZ & { yaw: number; half: number }

const flightSeconds = 0.35
/** A stand-in for a human player: scored pieces return to where they started. */
const returnSeconds = 5

/** A field point in a robot's frame: ahead of its centre, and to its right. */
export function relative(b: Square, p: XZ) {
  const dx = p.x - b.x,
    dz = p.z - b.z
  return {
    ahead: dx * cos(b.yaw) + dz * sin(b.yaw),
    side: dz * cos(b.yaw) - dx * sin(b.yaw),
  }
}

export class Pieces {
  readonly list: Piece[]
  private readonly carpet
  constructor(
    field: Field,
    private readonly random: () => number,
  ) {
    const boxes = solids(field).map((s) => s.box)
    this.carpet = createField([0, field.length, 0, field.width], boxes)
    let id = 0
    this.list = field.pieces.flatMap((kind) =>
      kind.starts.map(([x, z]) => {
        const radius = kind.diameter / 2
        const yaw = kind.shape === 'tube' ? random() * Math.PI : 0
        const home = { x, z }
        return { id: id++, kind, radius, ...home, y: radius, yaw, state: 'floor', clock: 0, home }
      }),
    )
  }

  /** Throws a piece into a goal, or drops it on the carpet at `to`. */
  toss(p: Piece, by: string, to: XZ, goal?: Goal) {
    const land = { ...to, y: (goal?.height ?? 0) + p.radius }
    if (goal) {
      const [x0, x1, z0, z1] = goal.box
      const between = (a: number, b: number) =>
        a + p.radius + max(0, b - a - 2 * p.radius) * this.random()
      land.x = between(x0, x1)
      land.z = between(z0, z1)
    } else this.carpet.fitField(land, p.radius)
    p.toss = { from: { x: p.x, y: p.y, z: p.z }, to: land, goal, by }
    p.state = 'flight'
    p.clock = 0
  }
  /** Returns the pieces that landed in a goal during this step. */
  step(dt: number, robots: readonly Square[]) {
    const landed: Piece[] = []
    for (const p of this.list) {
      p.clock += dt
      if (p.state === 'floor') for (const b of robots) this.push(p, b)
      else if (p.state === 'flight') {
        const { from, to, goal } = p.toss!
        const u = min(1, p.clock / flightSeconds)
        p.x = from.x + (to.x - from.x) * u
        p.z = from.z + (to.z - from.z) * u
        p.y = from.y + (to.y - from.y) * u + 1.2 * u * (1 - u)
        if (u < 1) continue
        p.state = goal ? 'scored' : 'floor'
        p.clock = 0
        if (goal) landed.push(p)
      } else if (p.state === 'scored' && p.clock > returnSeconds) {
        if (robots.some((b) => hypot(b.x - p.home.x, b.z - p.home.z) < 2 * b.half)) continue
        Object.assign(p, p.home, { y: p.radius, state: 'floor' })
      }
    }
    return landed
  }
  private push(p: Piece, b: Square) {
    const { ahead, side } = relative(b, p)
    const u = b.half + p.radius - abs(ahead),
      v = b.half + p.radius - abs(side)
    if (u <= 0 || v <= 0) return
    // Leave through the nearest bumper, then stay on open carpet.
    const du = u < v ? u * sign(ahead) : 0,
      dv = u < v ? 0 : v * sign(side)
    p.x += du * cos(b.yaw) - dv * sin(b.yaw)
    p.z += du * sin(b.yaw) + dv * cos(b.yaw)
    this.carpet.fitField(p, p.radius)
  }
}
