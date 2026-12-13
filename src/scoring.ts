import { clearance, type Robot } from './avoidance'
import { measuredBrake } from './braking'
import { stations } from './fieldLayout'
import { idOf, nodeInfo, type Match } from './match'
import {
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
import { fieldClear } from './navigation'
import { horizon, type Estimate } from './perception'
import { terrainPose } from './terrain'

const { abs, hypot, max, min } = Math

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

type Choice = { id: number; cost: number; gain: number; gap: number; lane: number }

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
    const peers = t > horizon ? parked : view.predict(view.time + t)
    for (const [j, b] of peers.entries()) {
      const gap = clearance(own, b)
      // A stationary blocker still closes the route halfway through the
      // forecast. A moving crossing farther out is less certain.
      const fixed = t > horizon || parked.includes(view.tracks[j])
      if (fixed ? gap < 0.045 : t < 0.85 && gap < -0.025) return Infinity
      penalty = max(penalty, max(0, 0.16 - gap) * (t > horizon ? 1 : 1 - (0.58 * t) / horizon))
    }
  }
  return 3 * penalty
}

export class Scoring {
  private since?: number
  private occupied?: number
  private closest = Infinity
  private lastProgress = 0
  private next = 0
  chosen?: Plan
  constructor(
    private readonly board: Match,
    private readonly atGridOnly = false,
  ) {}

  observe(p: Plan, own: Robot, view: Estimate, diverted: boolean, measured: () => Plan) {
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
    const stalled = own.x >= 0 && now - this.lastProgress >= 0.7
    const gap = occupancy(view, p.dock[3], p.dock[4], travel(distance, 0))
    if (gap < 0.04) this.occupied ??= now
    else this.occupied = undefined
    if (gap >= 0.04 && !diverted && !stalled) {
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
    // Waiting at a closed bay and driving an otherwise clear detour are
    // different evidence. A single noisy frame cannot cost us a link.
    const obstruction = this.occupied === undefined ? 0 : now - this.occupied
    const pressure = max(blocked ? obstruction : 0, stalled ? now - this.lastProgress - 0.55 : 0)
    const savings = pressure >= 0.19 ? 1.1 + min(3.8, 1.7 * pressure) : -1.4
    if (this.atGridOnly && (own.x < 0.18 || now < 1 || pressure < 0.44)) return false
    const nearby =
      own.x > 0 &&
      choices.some((v) => v.lane !== current.lane && v.gap >= 0.12 && abs(v.lane - own.z) < 0.85)
    const lanes = new Set<number>()
    const alternatives = choices.filter((v) => {
      if (v.lane === current.lane || v.gap < 0.12 || v.cost >= current.cost + savings) return false
      // Prefer the opening beside the robot or the original target.
      // Only widen the search after a full second of obstruction.
      const side = abs(v.lane - own.z)
      if (nearby && side > 1.15 && pressure < 1) return false
      if (side > 1.4 && abs(v.lane - current.lane) > 1.75 && pressure < 1) return false
      // At the grid, the last correction must shorten the approach
      // and put the new column within one node spacing of the chassis.
      if (this.atGridOnly && (side > STEP || side + 0.24 > abs(current.lane - own.z))) return false
      const loss = current.gain - v.gain
      const local = own.x > 0 && side < 0.85
      const wait = local ? 0.39 : 0.19 + 0.35 * loss + (loss >= 5 ? 1.2 : 0)
      if (loss > 0 && pressure < wait) return false
      // Each physical column shares an approach. Try its best legal row
      // before spending time planning a different height at the same spot.
      if (lanes.has(v.lane)) return false
      lanes.add(v.lane)
      return true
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
          const cost = alt.cost + penalty + 0.85 * candidate.free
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
