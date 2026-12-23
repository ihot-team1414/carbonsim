import type { RobotSpec } from '../../../shared/robot'
import { FIELD_CENTER_X, FIELD_CENTER_Z, LOW_X } from '../fieldLayout'
import type { Piece } from '../kinematics'
import { matches, nodeInfo, type Grid } from './grid'
import { technique } from '../pieces/technique'
import {
  chute,
  dock,
  floorGoal,
  headings,
  levels,
  reflect,
  shelfReach,
  shelves,
  side,
  trayX,
  type Goal,
  type Loose,
} from './alignment'
import { endgame, returnTime } from './balance'
import { nodeZ, type Call } from './coach'
import { samePickup, type DrivePlan } from './strategy'
import type { Robot } from './game'

type Control = { goal?: Goal; assist?: Goal; dropped?: number; practice: boolean; plan: DrivePlan }
export type Pickup = {
  piece: Piece
  source: 'floor' | 'single' | 'double'
  x: number
  z: number
  /** ID of a piece on the carpet. */
  item?: number
}
// The lip of the chute, a little inside the opening.
const singleX = LOW_X,
  singleZ = FIELD_CENTER_Z + 4

const { abs, hypot } = Math
const kind = (piece: Piece) => (piece === 'cone' ? 'Cone' : 'Cube')

// Location names use the same left and right as column numbering, independent
// of chassis yaw and camera. The pin uses the actual piece, not the parking pose.
export function describePickup(p: Pickup, i: number) {
  const name = kind(p.piece)
  if (p.source === 'single') return { label: 'Single substation', voice: 'nextSingle' }
  if (p.source === 'double')
    return {
      label: 'Double · ' + (p.piece === 'cone' ? 'inside' : 'outside'),
      voice: 'nextDouble' + name,
    }
  const depth = reflect(p.x, i) - FIELD_CENTER_X
  const zone = depth > 1.9 ? 'Near' : depth < -1.9 ? 'Far' : 'Mid'
  const z = p.z * side(i)
  const lane = z > 0.8 ? 'Left' : z < -0.8 ? 'Right' : 'Center'
  return {
    label: (zone === 'Mid' ? 'Midfield' : zone + ' side') + ' ' + lane.toLowerCase(),
    voice: 'next' + name + zone + lane,
  }
}

function stationPickup(i: number, piece: Piece, single: boolean): Pickup {
  return single
    ? { piece: 'cone', source: 'single', x: reflect(singleX, i), z: singleZ }
    : {
        piece,
        source: 'double',
        x: trayX(i),
        z: shelves[piece === 'cone' ? 0 : 1],
      }
}
const onFloor = ({ id, x, z, piece }: Loose): Pickup => ({
  x,
  z,
  piece,
  source: 'floor',
  item: id,
})

// Plan on the host, without reserving anything in the simulation. Honor the
// live intake first. Empty robots get first pick over next-cycle forecasts.
export function planPickups(
  robots: Robot[],
  controls: Control[],
  specs: readonly RobotSpec[],
  floor: Loose[],
  grids: Grid[],
  coach: { calls: (Call | null)[] }[],
  seconds: number,
  mayTake: (i: number, item: Loose) => boolean,
) {
  if (seconds <= 0) return
  const claimed = new Set<number>()
  const goals = controls.map((c) => c.assist ?? c.goal)
  const calls = coach.flatMap((side) => side.calls)
  const busy = grids.map((_, team) => new Set(coach[team].calls.flatMap((c) => (c ? [c.id] : []))))
  for (const g of goals) if (g?.item !== undefined) claimed.add(g.item)
  // AI drivers take the nearest compatible loose piece when they finish.
  // Anticipate those claims before sending a driver across the field.
  const priority = (i: number) =>
    !robots[i].held && !calls[i]?.pending ? 0 : controls[i].practice ? 1 : 2
  const order = robots.map((_, i) => i).sort((a, b) => priority(a) - priority(b))
  for (const i of order) {
    const b = robots[i],
      call = calls[i],
      goal = goals[i]
    if (!call || b.docking) continue
    const forecasting = !!b.held || call.pending
    const wanted = controls[i].practice ? undefined : controls[i].plan.request
    if (!b.held) {
      const item = goal?.item !== undefined && floor.find((f) => f.id === goal.item)
      if (item) {
        call.pickup = onFloor(item)
        continue
      }
      const task = goal?.task ?? b.task
      if (task === 'single' || task === 'shelf') {
        call.pickup = stationPickup(i, goal?.piece ?? call.piece, task === 'single')
        continue
      }
    }
    const team = Math.floor(i / 3)
    const grid = grids[team].copy()
    // Estimate link value after this placement without crediting a shot in flight.
    for (const [j, c] of coach[team].calls.entries()) {
      if (!c) continue
      const ally = robots[team * 3 + j]
      if (
        c.pending ||
        (c === call && forecasting) ||
        (ally.held && abs(dock - reflect(ally.x, i)) < 0.55 && abs(nodeZ(c.id) - ally.z) < 0.4)
      )
        grid.scores.set(c.id, c.piece)
    }
    const x = forecasting ? reflect(dock, i) : b.x,
      z = forecasting ? nodeZ(call.id) : b.z
    let best = -Infinity
    let choice: { pickup: Pickup; item?: Loose; id: number } | undefined
    const blocked = (x: number, z: number) =>
      robots.some(
        (other) =>
          other !== b && hypot(other.x - x, other.z - z) < 0.91 && hypot(other.vx, other.vz) < 0.4,
      )
    for (const piece of ['cube', 'cone'] as const) {
      if (!levels.some((row) => technique(specs[i], row, piece))) continue
      if (!forecasting && (goal || b.task === 'ground') && call.piece !== piece) continue
      let value = -Infinity,
        id = -1
      for (let n = 0; n < 27; n++) {
        if (grid.scores.has(n) || (busy[team].has(n) && n !== call.id)) continue
        const node = nodeInfo(n)
        if (!matches(piece, node.row, node.col)) continue
        if (!technique(specs[i], levels[node.row], piece)) continue
        const gain = grid.gain(n)
        const merit =
          gain.total -
          0.45 * abs(nodeZ(n) - z) +
          (piece === call.piece ? 0.4 : 0) +
          (n === wanted?.id ? 0.9 : 0)
        if (merit > value) {
          value = merit
          id = n
        }
      }
      if (id === -1) continue
      function consider(p: Pickup, penalty: number, item?: Loose) {
        const distance = hypot(p.x - x, p.z - z)
        const back = hypot(reflect(p.x, i) - dock, p.z - nodeZ(id))
        // Leave room to stop, grip, return and release before the climb.
        if ((distance + back) / 3.5 + 2.4 > seconds) return
        const score =
          controls[i].practice && item
            ? 30 - distance
            : value - 0.34 * (distance + back) - penalty + (samePickup(wanted?.pickup, p) ? 2.6 : 0)
        if (score > best) {
          best = score
          choice = { pickup: p, item, id }
        }
      }
      for (const item of floor) {
        if (
          item.piece !== piece ||
          claimed.has(item.id) ||
          (!controls[i].practice && blocked(item.x, item.z)) ||
          controls[i].dropped === item.id ||
          !mayTake(i, item)
        )
          continue
        const reachable = headings(item, Math.atan2(item.z - z, item.x - x)).some((heading) => {
          const pose = floorGoal(item, heading, specs[i])
          return pose && !blocked(pose.x, pose.z)
        })
        if (reachable) consider(onFloor(item), 0, item)
      }
      if (!forecasting && b.task === 'ground') continue
      const shelf = stationPickup(i, piece, false)
      if (technique(specs[i], 'shelf', piece))
        consider(shelf, blocked(shelf.x + side(i) * shelfReach, shelf.z) ? 6 : 0.5)
      if (technique(specs[i], 'single', piece))
        consider(stationPickup(i, piece, true), blocked(reflect(chute.x, i), chute.z) ? 6 : 0.7)
    }
    if (!choice) {
      // Don't launch another trip that would consume the docking window.
      if (!forecasting && seconds <= endgame - returnTime) {
        coach[team].calls[i % 3] = null
        busy[team].delete(call.id)
      }
      continue
    }
    const { pickup, item, id } = choice
    if (item) claimed.add(item.id)
    call.pickup = pickup
    call.pickupId = id
    if (!forecasting && (id !== call.id || pickup.piece !== call.piece)) {
      busy[team].delete(call.id)
      const gain = grids[team].gain(id)
      Object.assign(call, { id, piece: pickup.piece, points: gain.total, link: gain.bonus > 0 })
    }
    if (!forecasting) busy[team].add(id)
  }
}
