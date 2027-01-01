// Terminal targets live in field coordinates. All corrections go through the
// same velocity request, motor limits and contacts as manual steering.
import { type Body, type Twist } from '../../../shared/physics'
import type { PieceState } from '../../../shared/physics/rigid'
import { rotate } from '../../../shared/physics/rigid/math'
import type { RobotSpec } from '../../../shared/robot'
import {
  FIELD_CENTER_X,
  FIELD_CENTER_Z,
  FIELD_MIN_Z,
  FIELD_MAX_Z,
  GRID,
  HIGH_X,
  HIGH_Z,
  LOW_X,
  chuteStance,
  stations,
} from '../fieldLayout'
import { createField, type Box } from '../../../shared/planning'
import { fieldBarriers, oppositeBay } from '../navigation'
import { BUMPER, clamp, type Piece } from '../kinematics'
import { matches, nodeInfo, nodeZ, type Grid } from './grid'
import { trayOffset } from '../pieces/play'
import { robots } from '../robots'
import { carbon } from '../pieces/carbon'
import {
  lowReach,
  rigged,
  runSpeed,
  runUp,
  technique,
  type Job,
  type Technique,
} from '../pieces/technique'
import type { DriverInput } from './controls'

const { abs, cos, sin, hypot, atan2, PI, sqrt, min, max, sign } = Math
export const side = (i: number) => (i < 3 ? 1 : -1)
export const reflect = (x: number, i: number) => (i < 3 ? x : 2 * FIELD_CENTER_X - x)
export const delta = (a: number) => atan2(sin(a), cos(a))
/** With the bumper up against the grid. */
export const dock = GRID - BUMPER
/** A ramp is tall enough at its sides to stop a bumper out to here, metres from the
 *  middle of its station. */
const rampSide = 0.92
const ramps = stations.flatMap(({ x, z, halfWidth }) =>
  [-1, 1].map((end): Box => {
    const edge = z + end * (halfWidth - 0.01)
    return [x - rampSide, x + rampSide, edge - 0.01, edge + 0.01]
  }),
)
export const field = {
  bounds: [HIGH_X, reflect(HIGH_X, 3), FIELD_MIN_Z, FIELD_MAX_Z] as const,
  obstacles: [...fieldBarriers, ...ramps, oppositeBay],
}
const { fieldClear, clearSegment } = createField(field.bounds, field.obstacles)
/** Usual distance from the chassis to a piece on the carpet or on a tray. */
export const groundReach = 0.85
export const shelfReach = 0.97
/** Where Carbon stops at the single substation. */
export const chute = { x: LOW_X, z: FIELD_MAX_Z - BUMPER, yaw: PI / 2 }
/** Where a cone lies on the inner tray, and a cube on the outer one. */
export const shelves = [HIGH_Z + trayOffset[0], HIGH_Z + 1.6542 + trayOffset[1]]
export const levels = ['high', 'mid', 'hybrid'] as const
export type Task = 'stow' | 'single' | 'shelf' | 'ground' | (typeof levels)[number]

/** The robot a frame names, with the seats and wheels it plays with. */
export const designOf = (id: string) => rigged(robots[id] ?? carbon)

/** A piece a robot could drive to, as its own cameras and the crew see it. */
export type Loose = {
  id: number
  piece: Piece
  x: number
  z: number
  /** Which way the point of a cone on its side lies. */
  point?: number
}
/** Pieces a robot could collect from the carpet. One that went over the rail is
 *  out of the match, and one that still flies or rolls is not there yet. */
export function onCarpet(pieces: Iterable<PieceState>): Loose[] {
  const found: Loose[] = []
  for (const p of pieces) {
    const [x, y, z] = p.position
    if (p.holder !== undefined || p.gate !== undefined || y > 0.3) continue
    if (Math.abs(x - FIELD_CENTER_X) > GRID - FIELD_CENTER_X + 0.02) continue
    if (z < FIELD_MIN_Z || z > FIELD_MAX_Z || Math.hypot(...p.velocity) > 0.6) continue
    const loose: Loose = { id: p.id, piece: p.kind as Piece, x, z }
    if (loose.piece === 'cone') {
      // Its axis in the world, from the base to the point.
      const [u, up, v] = rotate(p.rotation, [0, 1, 0])
      if (up < -0.5) continue
      if (up < 0.9) loose.point = Math.atan2(v, u)
    }
    found.push(loose)
  }
  return found
}
export type Goal = {
  /** Chassis pose with the piece in reach, or over its node. */
  x: number
  z: number
  yaw: number
  task: Task
  piece: Piece
  id?: number
  item?: number
  /** What to drive at, and along which heading. */
  at: { x: number; z: number }
  heading: number
  how: Technique
  /** It can only be taken from this side, so go round to there first. */
  oneWay?: boolean
  /** Straight run there is room for, where that is less than usual, metres. */
  room?: number
}
/** How far back from the end of a run the robot lines up. */
export const runFor = (g: Goal, atGrid: number) => (g.id === undefined ? (g.room ?? runUp) : atGrid)

/** A run at something along a heading. Undefined if this robot cannot do it. */
function run(
  spec: RobotSpec,
  job: Job,
  piece: Piece,
  at: { x: number; z: number },
  heading: number,
): Goal | undefined {
  const how = technique(spec, job, piece)
  if (!how) return
  return {
    x: at.x - how.reach * cos(heading),
    z: at.z - how.reach * sin(heading),
    yaw: delta(heading + (how.rear ? PI : 0)),
    task: job === 'fallen' || job === 'over' ? 'ground' : job,
    piece,
    at,
    heading,
    how,
  }
}

export function gridGoal(i: number, id: number, piece: Piece, spec: RobotSpec): Goal | undefined {
  const goal = run(
    spec,
    levels[Math.floor(id / 9)],
    piece,
    { x: reflect(GRID, i), z: nodeZ(id) },
    i < 3 ? 0 : PI,
  )
  return goal && { ...goal, id }
}

export function placement(
  b: Body,
  i: number,
  piece: Piece,
  spec: RobotSpec,
  grid: Grid,
  free: (id: number) => boolean,
  previous?: Goal,
  requested?: Task,
) {
  if (abs(reflect(b.x, i) - dock) > 1.35) return
  let best: Goal | undefined
  let value = -Infinity
  for (let id = 0; id < 27; id++) {
    const node = nodeInfo(id)
    if ((requested && levels[node.row] !== requested) || !matches(piece, node.row, node.col))
      continue
    const error = abs(nodeZ(id) - b.z)
    const keep = id === previous?.id
    if (error > (keep ? 0.46 : 0.39) || !free(id)) continue
    const goal = gridGoal(i, id, piece, spec)
    if (!goal || cos(b.yaw - goal.yaw) < 0.76) continue
    // Prefer a close link, then the best scoring opening in this lane.
    // Retain the target across a little driver drift while the wrist rises.
    const score = grid.gain(id).total - 6 * error + (keep ? 0.6 : 0)
    if (score > value) {
      value = score
      best = goal
    }
  }
  return best
}

/** Whether a piece can be taken along a heading. A hand only closes on a cone's
 *  point, so one that lies on its side has to be met from that end. */
export const facing = ({ point }: Loose, heading: number, least = 0.86) =>
  point === undefined || cos(heading - point) < -least
export function floorGoal(item: Loose, heading: number, spec: RobotSpec): Goal | undefined {
  const fallen = item.point !== undefined
  if (!facing(item, heading, 0.92)) return
  const goal = run(spec, fallen ? 'fallen' : 'ground', item.piece, item, heading)
  if (!goal) return
  const { x, z, yaw } = goal
  const r = spec.half * (abs(cos(yaw)) + abs(sin(yaw)))
  if (!fieldClear(x, z, r) || !clearSegment(x, z, 0.1, item.x, item.z, 0.1)) return
  // Nor may the hand end up in the rail behind the piece.
  const { how } = goal
  const over = lowReach(spec, how.pose) - how.reach + (how.past ?? 0)
  const [u, v] = [item.x + over * cos(heading), item.z + over * sin(heading)]
  const [west, east, north, south] = field.bounds
  if (u < west || u > east || v < north - edge || v > south + edge) return
  // Between a wall and the piece there may be less room to line up in.
  let room = runUp
  while (room > 0.1 && !fieldClear(x - room * cos(heading), z - room * sin(heading), r + 0.02))
    room -= 0.04
  return { ...goal, item: item.id, oneWay: fallen, ...(room < runUp && { room }) }
}
/** The wheels have a piece before the hand is all the way in, so some of the way
 *  may be missing, metres. */
const edge = 0.06
/** Headings worth trying for a piece on the carpet, best first. */
export function headings(item: Loose, first: number) {
  if (item.point !== undefined) return [item.point + PI]
  return [first, 0, PI / 2, PI, -PI / 2]
}

export const trayX = (i: number) => reflect(HIGH_X - 0.13, i)
export function shelfGoal(i: number, piece: Piece, spec: RobotSpec) {
  const at = { x: trayX(i), z: shelves[piece === 'cone' ? 0 : 1] }
  return run(spec, 'shelf', piece, at, i < 3 ? PI : 0)
}
export function chuteGoal(i: number, spec: RobotSpec) {
  // The other robots' hands sit in the middle.
  const x = reflect(LOW_X, i) + (spec.id === carbon.id ? chuteStance : 0)
  return run(spec, 'single', 'cone', { x, z: FIELD_CENTER_Z + 4.09 }, PI / 2)
}

export function pickup(
  b: Body,
  i: number,
  spec: RobotSpec,
  floor: readonly Loose[],
  previous: Goal | undefined,
  allowed: (piece: Piece) => boolean,
  requested?: Task,
  ignore?: number,
) {
  let best: Goal | undefined
  let cost = Infinity
  function consider(g: Goal | undefined) {
    if (!g || (requested && requested !== g.task) || !allowed(g.piece)) return
    const distance = hypot(g.x - b.x, g.z - b.z)
    const turn = abs(delta(g.yaw - b.yaw))
    const keep = previous?.task === g.task && previous.item === g.item && previous.piece === g.piece
    const [near, askew] = g.oneWay ? [detour, PI] : [g.how.snug || g.how.rolling ? 1.6 : 1.1, 0.87]
    if (distance > near + (keep ? 0.25 : 0) || turn > askew + (keep ? 0.18 : 0)) return
    const value = distance + 0.5 * turn - (keep ? 0.26 : 0)
    if (value < cost) {
      best = g
      cost = value
    }
  }
  consider(chuteGoal(i, spec))
  for (const piece of ['cone', 'cube'] as const) consider(shelfGoal(i, piece, spec))
  for (const item of floor) {
    if (item.id === ignore) continue
    const dx = item.x - b.x,
      dz = item.z - b.z
    const rear = technique(spec, item.point === undefined ? 'ground' : 'fallen', item.piece)?.rear
    const front = rear ? -1 : 1
    const tracked = previous?.item === item.id
    const ahead = front * (dx * cos(b.yaw) + dz * sin(b.yaw))
    // It may drop out of view on the way round to the other side of a cone.
    if (hypot(dx, dz) > 2.05 || (ahead < 0.24 && !(tracked && previous?.oneWay))) continue
    // Approach along the observed bearing, then keep that heading while
    // drawing in. Backing off a little is legal when the bumper is too close.
    const bearing = tracked ? previous!.heading : atan2(dz, dx)
    for (const heading of headings(item, bearing)) {
      const g = floorGoal(item, heading, spec)
      consider(g)
      if (g && heading === bearing) break
    }
  }
  return best
}

export type Approach = {
  cmd: Twist
  /** Lined up and on the way in. */
  committed: boolean
  /** Chassis to the piece along the run, and how far it lies to the right. */
  gap: number
  across: number
}
/** Room for a raised arm in front of the grid. A driver at the controls may start
 *  closer, and an arm like Carbon's comes up inside it. */
export const gridRun = (manned: boolean) => (manned ? 0.3 : 0.6)
/**
 * Line up first, then drive straight in at the speed the hand can cope with.
 * Off line, back out and start again, as a driver would.
 */
export function approach(
  b: Body,
  g: Goal,
  committed: boolean,
  ready: boolean,
  /** After a failed try, go in again only from the full run-up. */
  again = false,
  /** Straight run at a node. */
  run = gridRun(true),
): Approach {
  const c = cos(g.heading),
    s = sin(g.heading)
  const dx = g.at.x - b.x,
    dz = g.at.z - b.z
  const gap = dx * c + dz * s,
    across = dz * c - dx * s
  const turn = delta(g.yaw - b.yaw)
  const { how } = g
  const placing = g.id !== undefined
  const stage = how.reach + runFor(g, run)
  const lined = abs(across) < (placing ? 0.03 : 0.04) && abs(turn) < 0.06
  // Moves that work from anywhere near the line need no lining up beforehand.
  const easy = how.snug || (how.rolling && !g.oneWay)
  if (easy && !committed)
    committed =
      abs(across) < 0.08 && abs(turn) < 0.15 && gap < stage + 0.1 && (!again || gap > stage - 0.08)
  else if (!committed) {
    const from = again ? stage - 0.08 : how.reach - 0.05
    committed = lined && ready && gap < stage + 0.2 && gap > from
  } else committed = abs(across) < 0.1 && abs(turn) < 0.2
  if (!committed && g.oneWay) {
    const way = goRound(b, g)
    if (way) return { cmd: way, committed, gap, across }
  }
  if (easy) {
    const back = again && !committed ? runUp : 0
    return { cmd: pushIn(g, gap, across, turn, ready, back), committed, gap, across }
  }
  const left = gap - stage
  // A hand that is still off line must not sweep the piece aside.
  const room = abs(across) < 0.25 || left < 0 ? 1 : 0.4
  const along = committed
    ? runSpeed(how, gap, placing ? 1.2 : undefined)
    : sign(left) * min(2.2, abs(left) * 5, sqrt(7 * abs(left))) * room
  // Next to the posts, back out before sliding along the grid.
  const wedged = placing && !committed && run > gridRun(true) && gap < stage - 0.12
  const sideways = wedged && abs(across) > 0.05 ? 0 : clamp(across * 5.5, -1.3, 1.3)
  return {
    cmd: {
      vx: along * c - sideways * s,
      vz: along * s + sideways * c,
      omega: clamp(6 * turn, -3, 3),
    },
    committed,
    gap,
    across,
  }
}

/** Drive up against a wall, or on through a piece on the carpet, and square up on
 *  the way. It only holds back while the arm is still coming up, or while it is too
 *  far off line to make it. */
function pushIn(
  { heading, id, how }: Goal,
  gap: number,
  across: number,
  turn: number,
  ready: boolean,
  /** Metres to back out first, for another go. */
  back: number,
) {
  const c = cos(heading),
    s = sin(heading)
  const off = abs(across)
  const left = gap - how.reach + (how.past ?? 0)
  // On the carpet and at a tray the hand sees to it itself that it is there in time.
  const need = ready || how.rolling || how.ready ? 0 : id === undefined ? 0.3 : 0.25
  const wide = how.rolling ? 0.08 : 0.05
  const hold = max(back, need, off > wide || abs(turn) > 0.14 ? min(0.35, 0.12 + off) : 0)
  // Press on a little, so that the bumper really is against the wall.
  const way = left - (hold || (how.snug ? -0.03 : 0))
  // The tyres cannot turn the robot and push it into a wall at the same time.
  const askew = clamp(1.6 - 4 * abs(turn), 0.1, 1)
  // Braking while the wheels pull a piece in lets it run on out of the hand, so come
  // in at a speed they can follow and keep it up.
  const roll = how.rolling && !hold && way > 0
  const speed = roll
    ? min(6 * (way + 0.05), sqrt(how.close ** 2 + 6 * max(0, way - 0.27)))
    : min(6 * abs(way), 0.35 + sqrt(6 * abs(way)))
  const along = sign(way) * min(2.4, speed) * askew
  const sideways = clamp(across * 7, -1.6, 1.6)
  return {
    vx: along * c - sideways * s,
    vz: along * s + sideways * c,
    omega: clamp(7 * turn, -3.4, 3.4),
  }
}

/** Furthest the assist goes to get to the right side of a piece, metres. */
const detour = 3.3
/** Steering around a piece that has to be taken from its far side, on a circle
 *  wide enough for the bumpers. Undefined once the way in is open. */
function goRound(b: Body, { at, heading, yaw }: Goal): Twist | undefined {
  const dx = b.x - at.x,
    dz = b.z - at.z
  const away = hypot(dx, dz)
  const left = delta(heading + PI - atan2(dz, dx))
  if (abs(left) < 0.5 || away > 2.6) return
  const ring = b.half * sqrt(2) + 0.36
  const out = clamp(4 * (ring - away), -1.2, 1.2)
  const along = sign(left) * min(1.7, 3 * abs(left)) * clamp((away - 0.55) / 0.3, 0.2, 1)
  const [u, v] = [dx / max(away, 0.01), dz / max(away, 0.01)]
  return {
    vx: out * u - along * v,
    vz: out * v + along * u,
    omega: clamp(4 * delta(yaw - b.yaw), -3, 3),
  }
}

/** The chute is hardly wider than the hand. A driver who pushes up to it slides over
 *  the last few centimetres to its middle, unless they steer sideways themselves. */
export function funnel(b: Body, { at, heading, how }: Goal, cmd: Twist): Twist {
  const c = cos(heading),
    s = sin(heading)
  const across = (at.z - b.z) * c - (at.x - b.x) * s,
    left = (at.x - b.x) * c + (at.z - b.z) * s - how.reach
  const ahead = cmd.vx * c + cmd.vz * s,
    aside = cmd.vz * c - cmd.vx * s
  const turn = delta(heading - b.yaw)
  if (left > 0.45 || abs(across) > 0.16 || abs(turn) > 0.3) return cmd
  if (ahead < 0.05 || abs(aside) > max(0.25, 0.5 * ahead) || abs(cmd.omega) > 0.3) return cmd
  const slide = clamp(6 * across, -0.7, 0.7) - aside
  // Not up against the edges of the opening while still off to one side.
  const hold = abs(across) > 0.03 && left < 0.08 ? ahead : 0
  return {
    vx: cmd.vx - slide * s - hold * c,
    vz: cmd.vz + slide * c - hold * s,
    omega: clamp(6 * turn, -1.5, 1.5),
  }
}

/** Whether a driver's stick, buttons and pose let the assist take over. */
export function canAlign(b: Body, g: Goal, d: DriverInput, tracking = false) {
  if (
    !d.align ||
    d.lock ||
    d.zero ||
    d.balance ||
    d.drop ||
    hypot(d.forward, d.right) > 0.35 ||
    abs(d.turn) > 0.14
  )
    return false
  const intake = g.id === undefined
  // Allow room for the measured chassis to brake after acquisition.
  const range =
    (g.oneWay ? detour : intake ? (g.how.snug || g.how.rolling ? 1.5 : 0.95) : 1) +
    (tracking ? 0.25 : 0)
  return (
    hypot(g.x - b.x, g.z - b.z) <= range &&
    (g.oneWay || abs(delta(g.yaw - b.yaw)) <= (intake ? 0.86 : 0.67)) &&
    hypot(b.vx, b.vz) <= 2.3 &&
    abs(b.omega) <= 2.8
  )
}

/** Release is stricter than the steering envelope. `off` is how far the held
 *  piece sits to the right of the middle of the hand, along the run. */
export function settled(b: Body, g: Goal | undefined, off = 0) {
  if (!g) return false
  const c = cos(g.heading),
    s = sin(g.heading)
  const dx = g.at.x - b.x,
    dz = g.at.z - b.z
  const turn = delta(b.yaw - g.yaw)
  const lateral = abs(dz * c - dx * s - off - turn * g.how.reach)
  const { snug } = g.how
  // Up against the grid a cone finds its post from 6 cm off line, and a cube its
  // place from further still.
  const [cube, cone, low] = snug ? [0.08, 0.065, 0.08] : [0.045, 0.022, 0.06]
  const tolerance = g.task === 'hybrid' ? low : g.piece === 'cube' ? cube : cone
  const short = dx * c + dz * s - g.how.reach
  const still = snug ? 0.2 : 0.12
  return (
    // Against the grid is right by itself, and a little short of it still works.
    (snug ? short < 0.03 : abs(short) < 0.03) &&
    lateral < tolerance &&
    abs(turn) < (snug ? 0.05 : 0.035) &&
    hypot(b.vx, b.vz) < still &&
    abs(b.omega) < still
  )
}
