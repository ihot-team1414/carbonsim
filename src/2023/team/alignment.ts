// Terminal targets live in field coordinates. All corrections go through the
// same velocity request, motor limits and contacts as manual steering.
import { type Body, type Twist } from '../../../shared/physics'
import { FIELD_CENTER_X, FIELD_MIN_Z, FIELD_MAX_Z } from '../fieldLayout'
import { createField } from '../../../shared/planning'
import { fieldBarriers, oppositeBay } from '../navigation'
import {
  BUMPER,
  CONE_Z,
  CUBE_Z,
  GRID,
  HIGH_X,
  clamp,
  defaults,
  matches,
  startingBase,
  type Piece,
} from '../motion'
import { nodeInfo, type Match } from '../match'
import { nodeZ } from './coach'
import type { Cargo } from './feeds'
import type { DriverInput } from './controls'

const { abs, cos, sin, hypot, atan2, PI } = Math
export const side = (i: number) => (i < 3 ? 1 : -1)
export const reflect = (x: number, i: number) => (i < 3 ? x : 2 * FIELD_CENTER_X - x)
export const delta = (a: number) => atan2(sin(a), cos(a))
export const dock = GRID - BUMPER - 0.04
export const field = {
  bounds: [HIGH_X, reflect(HIGH_X, 3), FIELD_MIN_Z, FIELD_MAX_Z] as const,
  obstacles: [...fieldBarriers, oppositeBay],
}
const { fieldClear, clearSegment } = createField(field.bounds, field.obstacles)
export const shelfReach = 0.97
export const groundReach = 0.85
export const chute = startingBase(defaults)
export const shelves = [CONE_Z, CUBE_Z]
export const levels = ['high', 'mid', 'hybrid'] as const
export type Task = 'stow' | 'single' | 'shelf' | 'ground' | (typeof levels)[number]
export type Goal = {
  x: number
  z: number
  yaw: number
  task: Task
  piece: Piece
  id?: number
  item?: Cargo
}

export function gridGoal(i: number, id: number, piece: Piece): Goal {
  return {
    x: reflect(dock, i),
    z: nodeZ(id),
    yaw: i < 3 ? 0 : PI,
    task: levels[Math.floor(id / 9)],
    piece,
    id,
  }
}

export function placement(
  b: Body,
  i: number,
  piece: Piece,
  grid: Match,
  free: (id: number) => boolean,
  previous?: Goal,
  requested?: Task,
) {
  if (abs(reflect(b.x, i) - dock) > 1.35 || cos(b.yaw) * side(i) < 0.76) return
  let best: Goal | undefined
  let value = -Infinity
  for (let id = 0; id < 27; id++) {
    const node = nodeInfo(id)
    if ((requested && levels[node.row] !== requested) || !matches(piece, node.row, node.col))
      continue
    const error = abs(nodeZ(id) - b.z)
    const keep = id === previous?.id
    if (error > (keep ? 0.46 : 0.39) || !free(id)) continue
    // Prefer a close link, then the best scoring opening in this lane.
    // Retain the target across a little driver drift while the wrist rises.
    const score = grid.gain(node).total - 6 * error + (keep ? 0.6 : 0)
    if (score > value) {
      value = score
      best = gridGoal(i, id, piece)
    }
  }
  return best
}

export function floorGoal(item: Cargo, yaw: number): Goal | undefined {
  const x = item.x - groundReach * cos(yaw),
    z = item.z - groundReach * sin(yaw)
  const r = BUMPER * (abs(cos(yaw)) + abs(sin(yaw)))
  if (!fieldClear(x, z, r) || !clearSegment(x, z, 0.1, item.x, item.z, 0.1)) return
  return { x, z, yaw, task: 'ground', item, piece: item.piece }
}

export function pickup(
  b: Body,
  i: number,
  floor: Cargo[],
  previous: Goal | undefined,
  allowed: (piece: Piece) => boolean,
  requested?: Task,
  ignore?: Cargo,
) {
  let best: Goal | undefined
  let cost = Infinity
  function consider(g: Goal) {
    if ((requested && requested !== g.task) || !allowed(g.piece)) return
    const distance = hypot(g.x - b.x, g.z - b.z)
    const turn = abs(delta(g.yaw - b.yaw))
    const keep = previous?.task === g.task && previous.item === g.item && previous.piece === g.piece
    if (distance > (keep ? 1.2 : 1.0) || turn > (keep ? 1.05 : 0.87)) return
    const value = distance + 0.5 * turn - (keep ? 0.26 : 0)
    if (value < cost) {
      best = g
      cost = value
    }
  }
  consider({ ...chute, x: reflect(chute.x, i), task: 'single', piece: 'cone' })
  for (const piece of ['cone', 'cube'] as const)
    consider({
      x: reflect(HIGH_X - 0.133 + shelfReach, i),
      z: shelves[piece === 'cone' ? 0 : 1],
      yaw: i < 3 ? PI : 0,
      task: 'shelf',
      piece,
    })
  for (const item of floor) {
    if (item === ignore) continue
    const dx = item.x - b.x,
      dz = item.z - b.z
    if (hypot(dx, dz) > 2.05 || dx * cos(b.yaw) + dz * sin(b.yaw) < 0.24) continue
    // Approach along the observed bearing, then keep that heading while
    // drawing in. Backing off a little is legal when the bumper is too close.
    const yaw = previous?.item === item ? previous.yaw : atan2(dz, dx)
    const g = floorGoal(item, yaw)
    if (g) consider(g)
    else
      for (const angle of [0, PI / 2, PI, -PI / 2]) {
        const alternative = floorGoal(item, angle)
        if (alternative) consider(alternative)
      }
  }
  return best
}

export function align(b: Body, g: Goal, d: DriverInput, tracking = false): Twist | undefined {
  if (
    !d.align ||
    d.lock ||
    d.zero ||
    d.balance ||
    d.drop ||
    hypot(d.forward, d.right) > 0.35 ||
    abs(d.turn) > 0.14
  )
    return
  const dx = g.x - b.x,
    dz = g.z - b.z
  const distance = hypot(dx, dz),
    turn = delta(g.yaw - b.yaw)
  const intake = g.id === undefined
  // Allow room for the measured chassis to brake after acquisition.
  const range = (intake ? 0.66 : 0.55) + (tracking ? 0.15 : 0)
  if (
    distance > range ||
    abs(turn) > (intake ? 0.86 : 0.67) ||
    hypot(b.vx, b.vz) > 2.3 ||
    abs(b.omega) > 2.8
  )
    return
  const gain = Math.min(5.5, 1.3 / Math.max(distance, 0.001))
  return { vx: dx * gain, vz: dz * gain, omega: clamp(6 * turn, -2.6, 2.6) }
}

// Release is stricter than the steering envelope. X is measured along
// the grid normal, Z at the projected centre of the actual held piece.
export function settled(b: Body, g: Goal, reach: number) {
  const lateral = abs(b.z + sin(b.yaw) * reach - g.z)
  const tolerance = g.task === 'hybrid' ? 0.075 : g.piece === 'cube' ? 0.06 : 0.033
  return (
    abs(b.x - g.x) < 0.025 &&
    lateral < tolerance &&
    abs(delta(b.yaw - g.yaw)) < 0.035 &&
    hypot(b.vx, b.vz) < 0.12 &&
    abs(b.omega) < 0.12
  )
}
