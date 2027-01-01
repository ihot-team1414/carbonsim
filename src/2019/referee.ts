import type { Alliance } from '../../shared/game'
import {
  cos,
  sin,
  type PieceState,
  type RigidRobot,
  type RigidWorld,
  type Vec3,
} from '../../shared/physics/rigid'
import { gravity } from '../../shared/physics/gravity'
import { hypot, rotate } from '../../shared/physics/rigid/math'
import { atBrushes, bucket, cargoGate } from './field'
import { clearedLine, habLevel } from './hab'
import {
  bays,
  hatchHeight,
  local,
  panelY,
  rocketId,
  sides,
  stations,
  wings,
  type Bay,
  type Station,
} from './layout'
import { pieces } from './pieces'
import { cargoReach, closed } from './robot'
import { hookId, panelSeat } from './spacecraft'

export const duration = 150
export const storm = 15
export const endgame = 130
// Estimates for loop tape on the panel's rim against two strips of hook tape.
// Its hold grows with how hard the panel was pressed on, up to these loads.
const tape = {
  touch: 1, // N on each strip before the hooks catch
  firm: 25, // N of pressing for a full bond
  pull: 90, // N straight off the bay
  shear: 260, // N along it
}
const climbPoints = [0, 3, 6, 12]
const totals = () => ({ crossing: 0, panels: 0, cargo: 0, climb: 0, points: 0 })
const panelWeight = pieces.hatch.spec.mass * gravity
const attachments = bays.filter((b) => !b.blank)
const lights = sides.flatMap((side) =>
  wings.map((wing) => ({
    side,
    id: rocketId(side, wing),
    color: side === 'blue' ? 0x176aff : 0xff2830,
    bays: bays.filter((b) => b.side === side && b.wing === wing && b.craft === 'rocket'),
  })),
)

/** The brushes only release if a pair of fingers is physically in the bore.
 * Replacements appear at the wall, never in a robot's hand. */
export class Loaders {
  private supplied = new Map<Station, { hatch: number; cargo: number }>()
  constructor(private world: RigidWorld) {
    for (const s of stations) {
      world.feed(s.id)
      this.supplied.set(s, { hatch: 0, cargo: 0 })
    }
  }
  request(robot: RigidRobot, side: Alliance) {
    if (robot.held.length) return
    const { world } = this
    for (const [s, next] of this.supplied) {
      if (s.side !== side) continue
      const { out, across } = local(s, robot.chassis)
      if (out > 1.15 || Math.abs(across) > 0.25 || cos(robot.chassis.yaw - s.yaw) > -0.97) continue
      const [height, extension, fingers] = robot.joints
      if (extension > 0.36 && fingers >= closed - 0.002) {
        const [x, y, z] = robot.link('plunger').position
        const waiting = world.waiting(s.id)
        const p = local(s, { x, z })
        if (
          waiting !== undefined &&
          Math.abs(p.out - atBrushes) < 0.006 &&
          Math.abs(p.across) < 0.011 &&
          Math.abs(y - hatchHeight) < 0.018 &&
          robot.grasp(waiting)
        ) {
          world.open(s.id)
          next.hatch = world.time + 0.85
        }
      } else if (
        world.time >= next.cargo &&
        Math.abs(out - cargoReach - 0.205) < 0.066 &&
        Math.abs(across) < 0.055 &&
        Math.abs(height - 1.118) < 0.063 &&
        extension < 0.02
      ) {
        world.feed(cargoGate(s), { velocity: [2.3 * cos(s.yaw), 0, 2.3 * sin(s.yaw)] })
        next.cargo = world.time + 1.25
      }
    }
  }
  stock() {
    for (const [s, next] of this.supplied) {
      if (!next.hatch || this.world.time < next.hatch) continue
      const occupied = this.world.pieces.some((p) => {
        const [x, y, z] = p.position
        return (
          Math.abs(x - s.x) < 0.3 && Math.abs(z - s.z) < 0.37 && Math.abs(y - hatchHeight) < 0.45
        )
      })
      if (occupied) continue
      this.world.feed(s.id)
      next.hatch = 0
    }
  }
}

export class Referee {
  readonly scores = { blue: totals(), red: totals() }
  readonly panels = new Map<Bay, number>()
  readonly cargo = new Map<Bay, number>()
  readonly lit: Record<string, number> = Object.fromEntries(lights.map(({ id }) => [id, 0]))
  readonly left = new Set<number>()
  readonly crossings = new Set<number>()
  private starts: number[]
  /** Panels held by their tape, and the most that has pressed them onto it, N. */
  private attached = new Map<Bay, { id: number; at: number; press: number }>()
  private tick = 0
  constructor(
    private world: RigidWorld,
    private roster: readonly Alliance[],
  ) {
    this.starts = world.robots.map((r, i) => habLevel(roster[i], r))
  }
  sealed(bay: Bay) {
    return bay.blank || this.panels.has(bay)
  }
  // Qualification awards are separate from the match score. A second full
  // rocket is worth its game pieces but does not earn another ranking point.
  ranking(side: Alliance) {
    const us = this.scores[side]
    const them = this.scores[side === 'blue' ? 'red' : 'blue']
    const win = us.points > them.points ? 2 : us.points === them.points ? 1 : 0
    const rocket = lights.some((l) => l.side === side && this.lit[l.id] !== 0)
    const docking = us.climb >= 15
    return { rocket, docking, total: win + Number(rocket) + Number(docking) }
  }
  private pressing(p: Readonly<PieceState>) {
    const [x, y, z] = p.position
    const b = attachments.find(
      (b) =>
        !this.attached.has(b) &&
        Math.abs(x - b.x) < 0.09 &&
        Math.abs(y - panelY(b)) < 0.072 &&
        Math.abs(z - b.z) < 0.09,
    )
    if (!b) return
    const { out, across } = local(b, { x, z })
    if (Math.abs(out - panelSeat) > 0.01 || Math.abs(across) > 0.036) return
    const [nx, , nz] = rotate(p.rotation, [0, 1, 0])
    if (Math.abs(nx * cos(b.yaw) + nz * sin(b.yaw)) < 0.986) return
    // The loop-covered edge must bear on BOTH hook strips. Proximity, aim,
    // release and hitting the plastic beside the strips cannot create a bond.
    let left = 0,
      right = 0
    for (const { other, at, force } of this.world.contacts(p.id)) {
      if (other.type !== 'fixture' || other.id !== hookId(b)) continue
      const t = local(b, { x: at[0], z: at[2] }).across
      if (t > 0.2) right += force
      if (t < -0.2) left += force
    }
    if (Math.min(left, right) > tape.touch) return { bay: b, press: left + right }
  }
  /** Force on an attached panel: straight off its bay, then along the tape. */
  private load(b: Bay, id: number) {
    const total = [0, -panelWeight, 0]
    for (const { other, normal, force } of this.world.contacts(id))
      if (other.type !== 'fixture') for (let k = 0; k < 3; k++) total[k] -= normal[k] * force
    const off = total[0] * cos(b.yaw) + total[2] * sin(b.yaw)
    const across = total[2] * cos(b.yaw) - total[0] * sin(b.yaw)
    return { off, along: hypot(across, total[1]) }
  }
  private fasten() {
    const { world } = this
    for (const p of world.pieces) {
      if (p.kind !== 'hatch' || p.gate !== undefined || p.asleep) continue
      const b = this.pressing(p)
      if (!b || p.holder !== undefined) continue
      // The tape holds it where it touched. It keeps its body, its identity
      // and its contacts with whatever hits it next.
      if (world.take(hookId(b.bay), p.id))
        this.attached.set(b.bay, { id: p.id, at: world.time, press: b.press })
    }
    for (const [b, bond] of this.attached) {
      const { off, along } = this.load(b, bond.id)
      bond.press = Math.max(bond.press, -off)
      const grip = Math.min(1, bond.press / tape.firm)
      // Pulled hard enough, the loops let go again.
      if (Math.max(0, off) / tape.pull + along / tape.shear > grip) world.open(hookId(b))
      if (world.waiting(hookId(b)) !== bond.id) {
        this.attached.delete(b)
        this.panels.delete(b)
      } else if (world.time - bond.at >= 0.12) this.panels.set(b, bond.id)
    }
  }
  update() {
    const { world, roster } = this
    this.fasten()
    for (const r of world.robots) {
      if (this.left.has(r.id) || !clearedLine(roster[r.id], r.chassis)) continue
      this.left.add(r.id)
      if (world.time <= storm) this.crossings.add(r.id)
    }
    if (++this.tick % 4 !== 0 && world.time < duration) return
    this.cargo.clear()
    const counted = new Set<number>()
    for (const b of bays) {
      if (!this.sealed(b)) continue
      const id = world.settled(bucket(b)).find((id) => !counted.has(id))
      if (id !== undefined) {
        counted.add(id)
        this.cargo.set(b, id)
      }
    }
    for (const { id, bays, color } of lights)
      this.lit[id] = bays.every((b) => this.cargo.has(b) && this.panels.has(b)) ? color : 0
    for (const side of sides) {
      const score = this.scores[side]
      score.panels = score.cargo = score.crossing = score.climb = 0
      for (const b of this.panels.keys()) if (b.side === side) score.panels++
      for (const b of this.cargo.keys()) if (b.side === side) score.cargo++
      for (const r of world.robots) {
        if (roster[r.id] !== side) continue
        if (this.crossings.has(r.id))
          score.crossing += this.starts[r.id] === 2 ? 6 : this.starts[r.id] === 1 ? 3 : 0
        if (world.time >= endgame && this.left.has(r.id))
          score.climb += climbPoints[habLevel(side, r)]
      }
      score.points = score.crossing + 2 * score.panels + 3 * score.cargo + score.climb
    }
  }
}
