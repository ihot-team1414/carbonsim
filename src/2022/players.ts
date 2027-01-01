import { cos, sin, type PieceState, type RigidWorld, type Vec3 } from '../../shared/physics/rigid'
import { atan2, length as length3 } from '../../shared/physics/rigid/math'
import { draw } from '../../shared/sim'
import { colorOf, radius } from './cargo'
import { along, length, teams, terminal, toHub, width } from './layout'
import { at } from './parts'
import { clamp } from './route'

// A field attendant returns the same ball near its exit. In the Terminal,
// the human player has to raise it to the angled chute before opening a gate.
type Return = {
  gate: string
  from: Vec3
  via: Vec3
  to: Vec3
  begin: number
  release: number
  velocity: Vec3
}
type Pickup = Pick<Return, 'via' | 'to' | 'velocity'> & {
  ball: Readonly<PieceState>
  depth: number
}

const overlaps = (a: Vec3, b: Vec3) => length3(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 2 * radius

function carry(world: RigidWorld, hand: Return) {
  const { gate, begin, release, velocity } = hand
  const id = world.waiting(gate)
  if (id === undefined) return false
  if (world.time >= release) {
    world.open(gate, { velocity })
    return false
  }
  // Go around the edge of the field structure before lifting a ball.
  const elapsed = clamp((world.time - begin) / (release - begin), 0, 1)
  const [from, to, t] =
    elapsed < 0.4
      ? [hand.from, hand.via, elapsed / 0.4]
      : [hand.via, hand.to, (elapsed - 0.4) / 0.6]
  const u = t * t * (3 - 2 * t)
  const position: Vec3 = [
    from[0] + (to[0] - from[0]) * u,
    from[1] + (to[1] - from[1]) * u,
    from[2] + (to[2] - from[2]) * u,
  ]
  world.present(gate, { position, rotation: world.get(id)!.rotation })
  return true
}

export class Players {
  private hands: Return[] = []
  constructor(
    private world: RigidWorld,
    seed: number,
  ) {
    // One staged Cargo per terminal. A human throw is a free flight from
    // outside the wall with imperfect, seeded range and lateral targeting.
    teams.forEach((side, i) => {
      const gate = side + 'Throw'
      const piece = world.feed(gate)!
      const t = terminal(side)
      const p = along(t, t.yaw, -0.93)
      const yaw = toHub(p) + (draw(seed, 57 + i) - 0.5) * 0.14
      const speed = 8.4 + draw(seed, 114 + i) * 1.3
      this.hands.push({
        gate,
        from: world.get(piece)!.position,
        via: at(along(t, t.yaw, -1.03), 0.35),
        to: at(p, 1.99),
        begin: 0.1,
        release: 2.7 + i * 0.65 + draw(seed, 1150 + i) * 0.45,
        velocity: [cos(yaw) * speed, 8.2 + draw(seed, 57 + i) * 1.6, sin(yaw) * speed],
      })
    })
  }
  step(balls: readonly Readonly<PieceState>[]) {
    const w = this.world
    if (this.hands.length) this.hands = this.hands.filter((h) => carry(w, h))
    const pickups: Pickup[] = []
    for (const p of balls) {
      if (p.gate !== undefined || p.holder !== undefined) continue
      const [x, y, z] = p.position
      if (y > 2.6) continue
      let to: Vec3 | undefined,
        via: Vec3 | undefined,
        velocity: Vec3 = [0, 0, 0]
      let depth = 0
      if ((x < 1.95 && z > width - 1.95) || (x > length - 1.95 && z < 1.95)) {
        const t = terminal(x < 1.95 ? 'blue' : 'red')
        const c = cos(t.yaw),
          s = sin(t.yaw)
        depth = (x - t.x) * c + (z - t.z) * s
        const lane = (z - t.z) * c - (x - t.x) * s
        // The angled chute can be outside the rectangular carpet bounds.
        if (depth > -1.25 && depth < 0 && Math.abs(lane) < 1.23 && y >= 0.49) continue
        if (depth < -0.49 && y < 0.49) {
          // Lift in the arrival lane so neighbouring returns need not
          // cross paths. Leave room for the ball beside the end panels.
          const feed = along(t, t.yaw, -1.026, clamp(lane, -1.05, 1.05))
          via = at(feed, 0.33)
          to = at(feed, 1.344)
          velocity = [c * 2.45, 1, s * 2.45]
        }
      }
      if (
        !to &&
        (x < -0.145 || x > length + 0.145 || z < -0.145 || z > width + 0.145 || y < -0.25)
      ) {
        const a = clamp(x, 0.32, length - 0.32),
          b = clamp(z, 0.32, width - 0.32)
        const end = x <= 0 || x >= length
        const clear = Math.max(y, end ? 2.27 : 0.88)
        via = [x, clear, z]
        to = [a, clear, b]
        const yaw = atan2(b - z, a - x)
        velocity = [1.3 * cos(yaw), 0, 1.3 * sin(yaw)]
      }
      if (to && via) pickups.push({ ball: p, depth, via, to, velocity })
    }
    // Lift the deepest ball first so a following ball cannot pass through
    // it on the way to the back of the Terminal, regardless of piece ID.
    if (pickups.length > 1) pickups.sort((a, b) => a.depth - b.depth)
    for (const { ball, via, to, velocity } of pickups) {
      const side = colorOf(ball.kind)
      for (let k = 0; k < 4; k++) {
        const gate = side + 'Return' + k
        if (w.take(gate, ball.id)) {
          // Only one ball fits through a feed slot at a time. Wait at
          // pickup while the preceding hand lifts clear of the shared path.
          let begin = w.time + 0.28
          for (const hand of this.hands) {
            if (overlaps(hand.to, to) || overlaps(hand.via, via))
              begin = Math.max(begin, hand.release - 0.6)
          }
          this.hands.push({
            gate,
            from: ball.position,
            via,
            to,
            begin,
            release: begin + 1.27,
            velocity,
          })
          break
        }
      }
    }
  }
}
