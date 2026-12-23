import { clearance, otherHalf, type Robot } from './avoidance'
import { occupancy, pathCost, travel } from './availability'
import { measuredBrake } from './braking'
import { stations } from './fieldLayout'
import { idOf, nodeInfo, type Scoreboard } from './match'
import {
  BUMPER,
  DRIVE_ACCEL,
  DRIVE_SPEED,
  STEP,
  extent,
  inside,
  laneZ,
  matches,
  plan,
  type Plan,
  type Request,
} from './motion'
import type { Estimate } from './perception'
import { acrossAt } from './practice'
import { terrainPose } from './terrain'

const { abs, hypot, max, min } = Math

// A score redirect starts with the piece that is already in the rollers.
// Reuse the last encoder readings on the worker and during reconstruction.
export function scoreRequest(p: Plan): Request {
  const { q, yaw } = p.robot(p.total)
  return {
    mode: 'score',
    x: q[3],
    z: q[4],
    yaw,
    across: acrossAt(p.recorded(p.total)),
    brake: measuredBrake(p, p.total, true),
  }
}

type Choice = { id: number; cost: number; gain: number; gap: number; lane: number }

// Rank open goals for this piece on a short, frozen camera forecast.
// Include the next exit from the grid and the value of completing a link.
// The comparison never has access to the replay or another robot's plan.
export function scoreOptions(board: Scoreboard, p: Plan, own: Robot, view: Estimate) {
  const choices: Choice[] = []
  const lead = hypot(own.vx, own.vz) / (2 * DRIVE_ACCEL)
  const x = own.x + own.vx * lead,
    z = own.z + own.vz * lead
  for (let id = 0; id < 27; id++) {
    const node = nodeInfo(id)
    if (!board.canScore(id) || board.scores.has(id) || !matches(p.c.piece, node.row, node.col))
      continue
    const lane = laneZ(node.section, node.col)
    const eta = travel(p.dock[3] - x, lane - z) + lead
    const gap = occupancy(view, p.dock[3], lane, eta)
    const gain = board.gain(node).total
    const exit = hypot(p.pick[3] - p.dock[3], lane - p.pick[4]) / DRIVE_SPEED
    // Once a piece is in the rollers, favor the column we can drive
    // straight into. Keep the original neighborhood in a close call.
    const shift = abs(lane - z)
    const change = abs(lane - p.dock[4])
    const cost =
      eta + 0.45 * shift + 0.15 * change + 0.12 * exit + 2 * max(0, 0.28 - gap) - 0.27 * gain
    choices.push({ id, cost, gain, gap, lane })
  }
  return choices.sort((a, b) => a.cost - b.cost || b.gain - a.gain || a.id - b.id)
}

export class Scoring {
  private since?: number
  private occupied?: number
  private closest = Infinity
  private lastProgress = 0
  private next = 0
  chosen?: Plan
  constructor(
    private readonly board: Scoreboard,
    private readonly changes = 0,
  ) {}

  // The carpet passage is no longer reachable. Keep the chosen bay and
  // replace the drive only once we can brake clear of the end of the rail.
  private crossStation(p: Plan, own: Robot, view: Estimate, measured: () => Plan) {
    const station = stations[0]
    const id = idOf(p.c)
    const rail = station.x - station.guardHalfLength - BUMPER
    if (
      p.req.lanes?.Drive !== undefined ||
      own.x > rail + 0.05 ||
      !this.board.canScore(id) ||
      this.board.scores.has(id)
    )
      return false
    const prefix = measured()
    const state = prefix.robot(prefix.total)
    if (!state.held || !inside(state.q, p.c.piece, true)) return false
    try {
      const request = scoreRequest(prefix)
      if (request.brake!.final[3] > rail - 0.04) return false
      const candidate = plan(p.c, { ...request, lanes: { Drive: 4 } })
      if (!candidate.flight.scored || !Number.isFinite(pathCost(candidate, view))) return false
      this.chosen = candidate
      return true
    } catch {
      // A rolling brake may still be alongside the rail. Keep clearing
      // the corner from the next measured pose.
      return false
    }
  }

  observe(
    p: Plan,
    own: Robot,
    view: Estimate,
    diverted: boolean,
    measured: () => Plan,
    escape?: 'ramp' | 'slide',
  ) {
    if (escape === 'ramp') return this.crossStation(p, own, view, measured)
    if (escape === 'slide' && own.vx < -0.35) return false
    const now = view.time
    if (!view.tracks.length || own.x < stations[0].x - 4.2) {
      this.since = this.occupied = undefined
      this.closest = Infinity
      return false
    }
    const distance = hypot(p.dock[3] - own.x, p.dock[4] - own.z)
    // A retreat and a second run at the same blocker can have plenty
    // of wheel speed while making no progress toward the requested bay.
    if (distance < this.closest - 0.18) {
      this.closest = distance
      this.lastProgress = now
    }
    const station = stations[0]
    const inLane =
      own.x > station.x - station.guardHalfLength - extent(own.yaw) - 0.1 &&
      own.x < 0.25 &&
      own.z < station.z - station.halfWidth &&
      p.dock[4] < station.z - 1
    // A sidestep can leave us clear of the station but just outside
    // the grid. Give the original line priority if we're closing again.
    const waiting = now - this.lastProgress
    const closing = own.vx * (p.dock[3] - own.x) + own.vz * (p.dock[4] - own.z)
    const alongside =
      own.x >= station.x - station.halfLength - BUMPER &&
      waiting >= 1.25 &&
      closing < distance * 0.3
    const stalled = (own.x >= 0 || alongside) && waiting >= 0.7
    const gap = occupancy(view, p.dock[3], p.dock[4], travel(distance, 0))
    // There is no room to pass side by side between the cable and
    // guard. Keep evidence of a queue until the exit has clearly opened.
    const crowded = gap < (inLane && this.occupied !== undefined ? 0.22 : 0.04)
    if (crowded) this.occupied ??= now
    else this.occupied = undefined
    if (!crowded && !diverted && !stalled) {
      this.since = undefined
      return false
    }
    this.since ??= now
    const age = now - this.since
    if (
      now < this.next ||
      age < 0.19 ||
      distance < 0.15 ||
      (!alongside && terrainPose(own.x, own.z, own.yaw).surface === 'charge station')
    )
      return false
    // Only change a committed line for a meaningful gain. A crowded
    // bay must remain occupied through several observations first.
    const choices = scoreOptions(this.board, p, own, view)
    const current = choices.find((v) => v.id === idOf(p.c))
    if (!current) return false
    const blocked = (current.gap < 0.04 || inLane) && crowded
    // Waiting at a closed bay and driving an otherwise clear detour are
    // different evidence. A single noisy frame cannot cost us a link.
    const obstruction = this.occupied === undefined ? 0 : now - this.occupied
    const pressure = max(blocked ? obstruction : 0, stalled ? now - this.lastProgress - 0.55 : 0)
    const savings = pressure >= 0.19 ? 1.1 + min(3.8, 1.7 * pressure) : -1.4
    if (this.changes > 0 && ((own.x < 0.18 && !alongside) || now < 1 || pressure < 0.44))
      return false
    // If a shove has pushed us alongside a third opening, finish
    // there instead of continuing to push back through the queue.
    const pinned = this.changes >= 2
    if (pinned && (!stalled || now < 1.6 || pressure < 0.92 || abs(current.lane - own.z) < 0.64))
      return false
    // A replacement must be clearly open. A few centimetres of space
    // beside a moving bumper can vanish before we finish the turn.
    const open = 0.24
    const nearby =
      (own.x > 0 || alongside) &&
      choices.some((v) => v.lane !== current.lane && v.gap >= open && abs(v.lane - own.z) < 0.85)
    // A parked robot can close the new bay while we are still
    // trapped beside the guard. There may be no legal column within
    // a single step. Permit one wider search from the measured stop.
    const trapped =
      this.changes === 1 &&
      inLane &&
      alongside &&
      distance > 1.25 &&
      obstruction >= 1.25 &&
      view.tracks.some(
        (b) =>
          b.stationary && clearance({ x: p.dock[3], z: p.dock[4], yaw: 0 }, b.stationary) < 0.04,
      )
    const lanes = new Set<number>()
    const alternatives = choices.filter((v) => {
      if (escape === 'slide' && (abs(v.lane - own.z) > STEP || (v.lane - own.z) * own.vz < -0.05))
        return false
      if (v.lane === current.lane || v.gap < open || v.cost >= current.cost + savings) return false
      // Prefer the opening beside the robot or the original target.
      // Only widen the search after a full second of obstruction.
      const side = abs(v.lane - own.z)
      // Once at the dock, only accept a short lateral correction.
      if (distance < 0.35 && side > 1.2) return false
      if (inLane && side > STEP && pressure < 1.25) return false
      if (nearby && side > 1.15 && pressure < 1) return false
      if (side > 1.4 && abs(v.lane - current.lane) > 1.75 && pressure < 1) return false
      // At the grid, the last correction must shorten the approach
      // and put the new column within one node spacing of the chassis.
      if (
        this.changes > 0 &&
        !trapped &&
        (side > (pinned ? 0.48 : STEP) || side + 0.24 > abs(current.lane - own.z))
      )
        return false
      const loss = current.gain - v.gain
      const local = (own.x > 0 || inLane || alongside) && side < 0.85
      const wait = local ? 0.39 : 0.19 + 0.35 * loss + (loss >= 5 ? 1.2 : 0)
      if (loss > 0 && pressure < wait) return false
      // Each physical column shares an approach. Try its best legal row
      // before spending time planning a different height at the same spot.
      if (lanes.has(v.lane)) return false
      lanes.add(v.lane)
      return true
    })
    // A bumper across the approach can leave the actual node clear.
    // Allow a fresh path from the measured stop to the same target.
    const bypass = alongside && waiting > 1.5 && distance > 1.25 && this.changes < 2
    if (!alternatives.length && !bypass) return false
    const prefix = measured()
    const state = prefix.robot(prefix.total)
    if (!state.held || !inside(state.q, p.c.piece, true)) return false
    this.next = now + (inLane ? 0.12 : 0.4)
    let request: Request
    try {
      request = scoreRequest(prefix)
    } catch {
      // The measured position may leave no room to brake and fold.
      return false
    }
    if (p.req.lanes?.Drive !== undefined) request.lanes = { Drive: p.req.lanes.Drive }
    const parked = view.tracks.flatMap((b) => {
      if (!b.stationary) return []
      const { x, z, yaw } = b.stationary
      if (x < own.x - 0.5 || x < p.dock[3] - 4.8) return []
      const radius = otherHalf * (abs(Math.cos(yaw)) + abs(Math.sin(yaw)))
      return [{ x, z, radius }]
    })
    if (bypass && current.gap > 0.22 && (parked.length || diverted)) alternatives.unshift(current)
    let best = Infinity
    for (const alt of alternatives.slice(0, 3)) {
      try {
        const c = { ...p.c, ...nodeInfo(alt.id) }
        const consider = (req: Request) => {
          const candidate = plan(c, req)
          if (!candidate.flight.scored) return false
          const penalty = pathCost(candidate, view)
          const cost = alt.cost + penalty + 0.85 * candidate.free
          if (cost < best && alt.cost + penalty < current.cost + savings) {
            best = cost
            this.chosen = candidate
          }
          return penalty < 0.1
        }
        if (parked.length && (bypass || pressure > 0.45)) {
          try {
            if (consider({ ...request, parked })) continue
          } catch {
            // The measured stop may be inside the inflated parking margin.
          }
        }
        if (
          consider(request) ||
          request.lanes ||
          own.x >= stations[0].x - 1.25 ||
          c.passage !== 'auto'
        )
          continue
        // A bay beyond the blocker may only be approachable from the
        // other side of the station. Check that passage as a pair.
        const lane = laneZ(c.section, c.col) > 0 ? 3 : 2
        consider({ ...request, lanes: { Drive: lane } })
      } catch {
        // Keep the existing route unless a complete replacement solves.
      }
    }
    return !!this.chosen
  }
}
