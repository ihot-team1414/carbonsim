import type { Footprint } from './pieces'
import {
  CAGE,
  CAGES,
  LENGTH,
  inBargeZone,
  inReefZone,
  other,
  reach,
  sign,
  type Alliance,
  type XZ,
} from './field'
import { inch } from './design'
import { squareGap } from './pieces'
import { ENDGAME_START, MAJOR, MINOR, phaseAt, type Tally } from './rules'

export type Call = { time: number; rule: string; name: string; points: number; to: Alliance }
export type Entry = { body: Footprint; side: Alliance; name: string; cage?: boolean }

export const EXTENSION_LIMIT = 18 * inch

// Contact calls are debounced, so one shove is one foul.
export class Referee {
  readonly calls: Call[] = []
  private readonly recent = new Map<string, number>()
  constructor(private readonly tallies: Record<Alliance, Tally>) {}
  private call(time: number, rule: string, against: Entry, points: number, hold = 3) {
    const key = rule + against.name
    const last = this.recent.get(key)
    this.recent.set(key, time)
    if (last !== undefined && time - last < hold) return
    const to = other(against.side)
    this.tallies[to].fouls += points
    this.calls.push({ time, rule, name: against.name, points, to })
  }
  // G427 protects a robot in its own zones, G428 one on its Cage at the end,
  // and G403 guards the far side during Auto.
  contact(time: number, a: Entry, b: Entry) {
    if (a.side === b.side) return
    for (const [x, y] of [
      [a, b],
      [b, a],
    ] as const) {
      if (phaseAt(time) === 'auto') {
        const past = (x.body.x - LENGTH / 2) * sign(x.side) - reach(x.body) > 23 * inch
        if (past) this.call(time, 'G403', x, MAJOR)
        continue
      }
      if (time >= ENDGAME_START && y.cage) this.call(time, 'G428', x, MAJOR)
      else if (inReefZone(y.side, y.body) || inBargeZone(y.side, y.body))
        this.call(time, 'G427', x, MAJOR)
    }
  }
  // G418: an opponent's Cage is off limits in Teleop, G405 in Auto.
  cages(time: number, robots: readonly Entry[], cages: Record<Alliance, readonly XZ[]>) {
    for (const r of robots)
      for (const c of cages[other(r.side)])
        if (Math.abs(r.body.x - c.x) < 1 && squareGap(r.body, c) < CAGE.half * 0.9)
          this.call(time, phaseAt(time) === 'auto' ? 'G405' : 'G418', r, MAJOR)
  }
  // G421: one robot fully beyond the Barge Zones on the opponent's side.
  defenders(time: number, robots: readonly Entry[]) {
    for (const side of ['blue', 'red'] as const) {
      const over = robots.filter(
        (r) => r.side === side && (r.body.x - LENGTH / 2) * sign(side) - reach(r.body) > 23 * inch,
      )
      if (over.length > 1) this.call(time, 'G421', over[1], MINOR)
    }
  }
  // Only 1414 runs a modelled mechanism, so only it can break these.
  control(time: number, robot: Entry, coral: number, algae: number, extension: number) {
    if (coral > 1 || algae > 1) this.call(time, 'G409', robot, MINOR)
    if (extension > EXTENSION_LIMIT) this.call(time, 'G415', robot, MAJOR)
  }
}

// Each Cage swings as a damped pendulum and yields to any bumper.
export class SwingingCages {
  readonly at: Record<Alliance, (XZ & { vx: number; vz: number; slip: number })[]>
  constructor() {
    const make = (side: Alliance) => CAGES[side].map((c) => ({ ...c, vx: 0, vz: 0, slip: 0 }))
    this.at = { blue: make('blue'), red: make('red') }
  }
  step(dt: number, bodies: readonly Footprint[], held: ReadonlySet<XZ>) {
    for (const side of ['blue', 'red'] as const)
      this.at[side].forEach((c, i) => {
        if (held.has(c)) return
        const rest = CAGES[side][i]
        const w = 9.81 / 1.05
        c.vx += (-w * (c.x - rest.x) - 0.9 * c.vx) * dt
        c.vz += (-w * (c.z - rest.z) - 0.9 * c.vz) * dt
        c.x += c.vx * dt
        c.z += c.vz * dt
        // Past this angle a robot drives out from under the Cage.
        if (Math.hypot(c.x - rest.x, c.z - rest.z) > 0.42) c.slip = 0.9
        c.slip = Math.max(0, c.slip - dt)
        for (const b of bodies) {
          if (c.slip || Math.hypot(b.x - c.x, b.z - c.z) > 0.8) continue
          const co = Math.cos(b.yaw),
            s = Math.sin(b.yaw)
          const u = (c.x - b.x) * co + (c.z - b.z) * s,
            v = (c.z - b.z) * co - (c.x - b.x) * s
          const front = Math.abs(u) > Math.abs(v)
          const side = (front ? u : v) < 0 ? -1 : 1
          const nx = side * (front ? co : -s),
            nz = side * (front ? s : co)
          const half = CAGE.half * (Math.abs(nx) + Math.abs(nz) > 1.2 ? 1.2 : 1)
          const depth = (front ? b.half + (b.nose ?? 0) : b.half) + half - Math.abs(front ? u : v)
          if (depth <= 0) continue
          c.x += nx * depth
          c.z += nz * depth
          const closing = (b.vx - c.vx) * nx + (b.vz - c.vz) * nz
          if (closing > 0) {
            c.vx += closing * nx
            c.vz += closing * nz
          }
        }
      })
  }
}
