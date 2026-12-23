import type { Piece } from '../kinematics'
import { matches, nodeInfo, nodeZ, type Grid } from './grid'
export { nodeZ } from './grid'
import type { Pickup } from './nextPiece'
import type { Robot } from './game'
import type { Task } from './alignment'

// Column 1 is on the driver's left, even when viewing from overhead.
// Blue looks toward -X, so its leftmost node has the largest Z.
export const column = (i: number, id: number) => (i < 3 ? 9 - (id % 9) : 1 + (id % 9))
export const rows = ['High', 'Mid', 'Hybrid']

type Plan = {
  robot: Robot
  target?: number
  traffic?: (z: number) => 'blocked' | 'detour' | undefined
  preferredNode?: number
  pickup?: Piece
  charging: boolean
  armPiece: Piece
  extended: boolean
  /** What this robot's hand can do. Everything when left out. */
  can?: (task: Task, piece: Piece) => boolean
}
type Pending = { i: number; id: number; piece: Piece }
export type Call = {
  id: number
  piece: Piece
  points: number
  link: boolean
  arm: 'select' | 'moving' | 'ready'
  pending: boolean
  pickup?: Pickup
  pickupId?: number
  objection?: boolean
  alternative?: boolean
  blocked?: boolean
}

// Run once on the host for both seats. Don't change the AI's destinations
// or reserve a physical node just because someone is looking at the board.
export function coachGrid(grid: Grid, plans: Plan[], flights: Pending[]) {
  const board = Array.from({ length: 27 }, (_, id) => grid.scores.get(id) ?? null)
  const calls = plans.map((): Call | null => null)
  const taken = new Set(flights.map((f) => f.id))
  const options = board.flatMap((piece, id) => {
    if (piece || taken.has(id)) return []
    const n = nodeInfo(id)
    const gain = grid.gain(id)
    return [{ id, ...n, z: nodeZ(id), points: gain.total, link: gain.bonus > 0 }]
  })
  // Honor AI drivers already en route, then loaded robots, then future pickups.
  const priority = (p: Plan) => (p.target !== undefined ? 0 : p.robot.held ? 1 : 2)
  const order = plans.map((_, i) => i).sort((i, j) => priority(plans[i]) - priority(plans[j]))
  for (const i of order) {
    const { robot: b, target, pickup, charging, armPiece, extended } = plans[i]
    const flight = flights.find((f) => f.i % 3 === i)
    if (flight) {
      calls[i] = {
        id: flight.id,
        piece: flight.piece,
        points: 0,
        link: false,
        pending: true,
        arm: 'select',
      }
      continue
    }
    if (charging) continue
    const row = ['high', 'mid', 'hybrid'].indexOf(b.task)
    const preferred = b.held ?? pickup ?? b.mode
    let best = -Infinity
    for (const n of options) {
      if (taken.has(n.id)) continue
      const piece = matches(preferred, n.row, n.col)
        ? preferred
        : preferred === 'cone'
          ? 'cube'
          : 'cone'
      if ((b.held || pickup) && piece !== preferred) continue
      if (plans[i].can?.((['high', 'mid', 'hybrid'] as const)[n.row], piece) === false) continue
      // Favor the operator's preset, completing links and short slides along
      // the grid. Use the actual node ID for points, never the displayed number.
      const traffic = b.held && plans[i].traffic?.(n.z)
      const blocked = traffic === 'blocked'
      const value =
        (blocked ? -18 : traffic === 'detour' ? -4 : 0) +
        (n.id === target ? 100 : 0) +
        (n.id === plans[i].preferredNode ? 1.35 : 0) +
        (b.held && n.row === row ? 30 : 0) +
        (piece === preferred ? 1 : 0) +
        n.points -
        0.6 * Math.abs(n.z - b.z)
      if (value <= best) continue
      best = value
      const arm = n.row !== row || armPiece !== b.held ? 'select' : extended ? 'ready' : 'moving'
      calls[i] = {
        id: n.id,
        piece,
        points: n.points,
        link: n.link,
        arm,
        pending: false,
        blocked: blocked || undefined,
      }
    }
    if (calls[i]) taken.add(calls[i].id)
  }
  return { board, calls }
}
