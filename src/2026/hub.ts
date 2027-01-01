import type { Alliance } from '../../shared/game'
import {
  contactParties,
  type PieceSpec,
  type PieceState,
  type RigidWorld,
  type Vec3,
} from '../../shared/physics/rigid'
import { mix } from '../../shared/physics/rigid/math'
import { along, center, halfHub, hub, length, opening, rim, throat } from './measurements'
import { beamS, counterNeck } from './counter'
import { counterLane, inCounter, lip } from './returns'
import { countsAt, firstInactive, teleop, zero } from './rules'
import { FieldCrew } from './supply'

// All six inside half-planes of the actual opening. The hexagon has vertices
// on X. The physical rim and sheets handle glancing hits.
export function inside(dx: number, dz: number, a: number) {
  return Math.max(Math.abs(dz), (Math.sqrt(3) * Math.abs(dx) + Math.abs(dz)) / 2) <= a
}

function descended(a: Vec3, b: Vec3, y: number, side: Alliance, apothem: number) {
  if (a[1] < y || b[1] >= y) return false
  const [x, , z] = mix(a, b, (y - a[1]) / (b[1] - a[1]))
  return inside(along(side, x) - hub, z - center, apothem)
}

type Entry = { side: Alliance; through: boolean }
type Sample = Readonly<Pick<PieceState, 'id' | 'kind' | 'position'>>

function inChute(side: Alliance, [x, y, z]: Vec3) {
  return (
    y >= lip &&
    y < throat &&
    Math.abs(along(side, x) - hub) < halfHub &&
    Math.abs(z - center) < halfHub
  )
}

/** Exclude collisions inside either housing when comparing free flights. */
export function clearOfHub([x, y, z]: Vec3, radius: number) {
  return (
    y >= rim + radius ||
    Math.abs(Math.min(x, length - x) - hub) > halfHub + radius ||
    Math.abs(z - center) > halfHub + radius
  )
}

/** Rim, throat and outlet form one physical path. The Bench measures
 * throughput even when the match would not award points. */
export class HubPassages<Region extends string> {
  private readonly before = new Map<number, Vec3>()
  private readonly entered = new Map<number, Entry>()

  constructor(private readonly region: (side: Alliance) => Region) {}

  copy() {
    const paths = new HubPassages(this.region)
    for (const [id, entry] of this.entered) paths.entered.set(id, { ...entry })
    return paths
  }

  begin(balls: readonly Sample[]) {
    this.before.clear()
    for (const { id, kind, position } of balls) {
      if (kind === 'fuel' && (position[1] >= rim || this.entered.has(id)))
        this.before.set(id, position)
    }
    // Removed specimens cannot return. Avoid retaining partial passages.
    for (const id of this.entered.keys()) if (!this.before.has(id)) this.entered.delete(id)
  }

  finish(
    balls: readonly Sample[],
    count: (piece: number, region: Region, lane: number) => void,
    specimen: (id: number) => PieceSpec,
  ) {
    for (const { id, position: p } of balls) {
      const a = this.before.get(id)
      if (!a) continue
      if (p[1] >= rim) {
        this.entered.delete(id)
        continue
      }
      if (a[1] >= rim) {
        const side = p[0] < length / 2 ? 'blue' : 'red'
        if (descended(a, p, rim, side, opening)) this.entered.set(id, { side, through: false })
      }
      const entry = this.entered.get(id)
      if (!entry) continue
      const { side } = entry
      if (p[1] >= throat) {
        entry.through = false
        continue
      }
      if (!entry.through) {
        if (!descended(a, p, throat, side, counterNeck)) {
          this.entered.delete(id)
          continue
        }
        entry.through = true
      }
      const to = inCounter(side, p)
      if (to[0] < beamS) {
        if (!inChute(side, p)) this.entered.delete(id)
        continue
      }
      this.entered.delete(id)
      const shape = specimen(id).body[0].shape
      if (shape.type !== 'ball') continue
      const lane = counterLane(inCounter(side, a), to, shape.radius)
      if (lane >= 0) count(id, this.region(side), lane)
    }
  }
}

export class Counters {
  readonly fuel = zero()
  readonly autoFuel = zero()
  readonly processed = zero()
  readonly crew = new FieldCrew()
  private readonly paths = new HubPassages((side) => side)
  private readonly fresh = new Map<number, { side: Alliance; lane: number }>()

  constructor(private seed: number) {}
  get firstOff() {
    return firstInactive(this.autoFuel, this.seed)
  }

  // The zero-based optical channel is available until the next outside contact.
  outlet(id: number) {
    return this.fresh.get(id)?.lane
  }

  // Advisory G408 contact signal. This never obstructs the physical intake.
  canCollect = (id: number) => !this.fresh.has(id)

  move(world: RigidWorld, balls: readonly Readonly<PieceState>[] = world.pieces) {
    this.paths.begin(balls)
    this.crew.step(world)
  }

  // The world replaces position vectors when a body moves. Sweep the solved
  // centre between those samples. A stalled ball can wait indefinitely.
  observe(world: RigidWorld, balls: readonly Readonly<PieceState>[]) {
    for (const [id, { side }] of this.fresh) {
      const ball = world.get(id)
      if (ball && inChute(side, ball.position)) continue
      if (
        !ball ||
        contactParties(world, id).some(
          (other) =>
            other.type === 'piece' || (other.type === 'fixture' && other.id !== side + '-hub'),
        )
      )
        this.fresh.delete(id)
    }
    this.paths.finish(
      balls,
      (id, side, lane) => {
        this.fresh.set(id, { side, lane })
        this.processed[side]++
        if (countsAt(side, world.time, this.firstOff)) {
          this.fuel[side]++
          if (world.time <= teleop) this.autoFuel[side]++
        }
      },
      (id) => world.pieceSpec(id),
    )
  }
}
