import { clearance, type Robot } from './avoidance'
import { measuredBrake } from './braking'
import { stations } from './fieldLayout'
import { idOf, nodeInfo, type Match } from './match'
import {
  DRIVE_ACCEL,
  DRIVE_SPEED,
  extent,
  inside,
  laneZ,
  matches,
  plan,
  type Plan,
  type Request,
} from './motion'
import { fieldClear } from './navigation'
import { horizon, type Estimate } from './perception'
import { terrainPose } from './terrain'

const { hypot, max, min } = Math

// A score redirect starts with the piece that is already in the rollers.
// Reuse the last encoder readings on the worker and during reconstruction.
export function scoreRequest(p: Plan): Request {
  const { q, yaw } = p.sample(p.total)
  return {
    mode: 'score',
    x: q[3],
    z: q[4],
    yaw,
    printFrame: p.printFrame,
    brake: measuredBrake(p, p.total, true),
  }
}

// Approximate only the remaining drive. A pickup estimate would rank
// nodes from the loading station even after being pushed across the field.
function travel(x: number, z: number) {
  const d = hypot(x, z)
  const v = min(DRIVE_SPEED, Math.sqrt(d * DRIVE_ACCEL))
  return v ? d / v + v / DRIVE_ACCEL : 0
}

function occupancy(view: Estimate, x: number, z: number, eta: number) {
  const goal = { x, z, yaw: 0 }
  let gap = Infinity
  // Include the last half metre in front of a bay. A bumper parked just
  // outside the dock can leave the exact grid coordinate looking open.
  for (const offset of [0, -0.5]) {
    const t = max(0, eta + offset * 0.65)
    const peers = view.predict(view.time + min(horizon, t))
    goal.x = x + offset
    for (const [i, b] of peers.entries()) {
      const track = view.tracks[i]
      // Beyond our prediction window only retain evidence of a parked
      // robot. A fast cross-field pass may be over before we arrive.
      if (t > horizon && hypot(track.vx, track.vz) > 0.65) continue
      const margin = min(0.17, b.uncertainty ?? 0)
      gap = min(gap, clearance(goal, b) - margin)
    }
  }
  return gap
}

type Choice = { id: number; cost: number; gain: number; gap: number }

// Rank open goals for this piece on a short, frozen camera forecast.
// Include the next exit from the grid and the value of completing a link.
// The comparison never has access to the replay or another robot's plan.
export function scoreOptions(board: Match, p: Plan, own: Robot, view: Estimate) {
  const choices: Choice[] = []
  const lead = hypot(own.vx, own.vz) / (2 * DRIVE_ACCEL)
  const x = own.x + own.vx * lead,
    z = own.z + own.vz * lead
  for (let id = 0; id < 27; id++) {
    const node = nodeInfo(id)
    if (board.scores.has(id) || !matches(p.c.piece, node.row, node.col)) continue
    const lane = laneZ(node.section, node.col)
    const eta = travel(p.dock[3] - x, lane - z) + lead
    const gap = occupancy(view, p.dock[3], lane, eta)
    const gain = board.gain(node).total
    const exit = hypot(p.pick[3] - p.dock[3], lane - p.pick[4]) / DRIVE_SPEED
    const cost = eta + 0.65 * exit + 2 * max(0, 0.28 - gap) - 1.15 * gain
    choices.push({ id, cost, gain, gap })
  }
  return choices.sort((a, b) => a.cost - b.cost || b.gain - a.gain || a.id - b.id)
}

function pathCost(next: Plan, view: Estimate) {
  // Validate the new moving join before committing. Do not trade a
  // blocked dock for an immediate bumper contact or a rail crossing.
  let penalty = 0
  const parked = view.tracks.filter((b) => hypot(b.vx, b.vz) < 0.55)
  for (let i = 0; i <= Math.ceil(next.drop / 0.05); i++) {
    const t = 0.05 * i
    const { q, yaw } = next.sample(t)
    const own = { x: q[3], z: q[4], yaw }
    if (!fieldClear(own.x, own.z, extent(yaw) - 1e-7)) return Infinity
    for (const b of t > horizon ? parked : view.predict(view.time + t)) {
      const gap = clearance(own, b)
      if (gap < (t > horizon ? 0.045 : -0.025) && (t < 0.85 || t > horizon)) return Infinity
      penalty = max(penalty, max(0, 0.16 - gap) * (t > horizon ? 1 : 1 - (0.58 * t) / horizon))
    }
  }
  return 3 * penalty
}

export class Scoring {
  private since?: number
  private next = 0
  chosen?: Plan
  constructor(private readonly board: Match) {}

  observe(p: Plan, own: Robot, view: Estimate, diverted: boolean, measured: () => Plan) {
    const now = view.time
    if (!view.tracks.length || own.x < stations[0].x - 4.2) {
      this.since = undefined
      return false
    }
    const distance = hypot(p.dock[3] - own.x, p.dock[4] - own.z)
    const gap = occupancy(view, p.dock[3], p.dock[4], travel(distance, 0))
    if (gap >= 0.04 && !diverted) {
      this.since = undefined
      return false
    }
    this.since ??= now
    const age = now - this.since
    if (
      now < this.next ||
      age < 0.19 ||
      distance < 0.15 ||
      terrainPose(own.x, own.z, own.yaw).surface === 'charge station'
    )
      return false
    // Only change a committed line for a meaningful gain. A crowded
    // bay must remain occupied through several observations first.
    const choices = scoreOptions(this.board, p, own, view)
    const current = choices.find((v) => v.id === idOf(p.c))
    if (!current) return false
    const blocked = current.gap < 0.04 && gap < 0.04
    // A passing obstacle is worth a lateral move, but giving up a high
    // node or a link requires sustained evidence that the bay is closed.
    // Cap the estimated wait so we still compare the actual drives.
    const savings = blocked ? 1.1 + min(6, 1.8 * age) : -0.55
    const alternatives = choices.filter((v) => {
      if (v.id === current.id || v.gap < 0.12 || v.cost >= current.cost + savings) return false
      const lost = current.gain - v.gain
      // Give each point another 350 ms to clear, with a longer wait
      // for a five-point link before abandoning the setup.
      return lost <= 0 || (blocked && age >= 0.19 + lost * 0.35 + (lost >= 5 ? 2.5 : 0))
    })
    if (!alternatives.length) return false
    const prefix = measured()
    const state = prefix.sample(prefix.total)
    if (!state.held || !inside(state.q, p.c.piece, true)) return false
    this.next = now + 0.4
    let request: Request
    try {
      request = scoreRequest(prefix)
    } catch {
      // The measured position may leave no room to brake and fold.
      return false
    }
    let best = Infinity
    for (const alt of alternatives.slice(0, 3)) {
      try {
        const c = { ...p.c, ...nodeInfo(alt.id) }
        const consider = (req: Request) => {
          const candidate = plan(c, req)
          if (!candidate.flight.scored) return false
          const penalty = pathCost(candidate, view)
          const cost = alt.cost + penalty + 0.5 * candidate.free
          if (cost < best && alt.cost + penalty < current.cost + savings) {
            best = cost
            this.chosen = candidate
          }
          return penalty < 0.1
        }
        if (consider(request) || own.x >= stations[0].x - 1.25 || c.passage !== 'auto') continue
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
