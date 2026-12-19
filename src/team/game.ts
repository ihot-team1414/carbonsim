import {
  DriveWorld,
  defaultLimits,
  stop,
  swerve,
  type Body,
  type Twist,
} from '../../shared/physics'
import { expandBox, shortestPath, type Point } from '../../shared/planning'
import { FIELD_CENTER_X as center, FIELD_MIN_Z, FIELD_MAX_Z, stations } from '../fieldLayout'
import { fieldBarriers, oppositeBay } from '../navigation'
import { Match, nodeInfo, idOf } from '../match'
import { weights } from '../physics'
import { releaseMotion } from '../pieceMotion'
import { terrainPose, levelLimit } from '../terrain'
import {
  BUMPER,
  HIGH_X,
  GRID,
  CONE_Z,
  CUBE_Z,
  defaults,
  folded,
  fk,
  ik,
  jointTime,
  lerp,
  target,
  matches,
  sourcePoint,
  startingBase,
  CHUTE_PITCH,
  scoringMotion,
  clamp,
  nearest,
  type Piece,
  type Pose,
} from '../motion'
import { bit, Operator, type DriverInput } from './controls'
import { coachGrid } from './coach'
import { CubeFeeds, type Cargo } from './feeds'

export const duration = 135
export const names = ['Blue 1', 'Blue 2', 'Blue 3', 'Red 1', 'Red 2', 'Red 3']
export const side = (i: number) => (i < 3 ? 1 : -1)
export const reflect = (x: number, i: number) => (i < 3 ? x : 2 * center - x)
export const dock = GRID - BUMPER - 0.04
// DriveConstants and RobotState.transition on 1414's justin/rerefactor.
const limits = { ...defaultLimits, maxSpeed: 4.8, maxOmega: 2 * Math.PI }
// Estimated cloth/foam recovery. Sliding and sustained shoves stay quiet.
export const bumperRebound = (speed: number) => 0.28 * clamp((speed - 0.35) / 2.15, 0, 1)
const [chuteX, chuteY, chuteZ] = sourcePoint(defaults)
const chute = startingBase(defaults)
const shelfReach = 0.97
const groundReach = 0.85
const shelves = [CONE_Z, CUBE_Z]
const barriers = [...fieldBarriers, oppositeBay]
const routes = barriers.map((b) => expandBox(b, 0.49))
const tight = barriers.map((b) => expandBox(b, BUMPER - 0.0001))
const { abs, hypot, cos, sin, atan2, PI } = Math
const delta = (a: number) => atan2(sin(a), cos(a))
type Task = 'stow' | 'single' | 'hybrid' | 'high' | 'mid' | 'shelf' | 'ground'
type DisplayPiece = Cargo & { y: number; roll: number; red?: boolean }
export type Robot = Body & {
  q: Pose
  task: Task
  mode: Piece
  held: Piece | null
  status: string
  alignment?: string
  hit?: { time: number; strength: number }
  limited: boolean
}
export type Frame = {
  robots: Robot[]
  pieces: DisplayPiece[]
  scores: number[]
  coach: ReturnType<typeof coachGrid>[]
  time: number
}
export type Crew = { driver?: DriverInput; operator?: number }
const config = (id: number, piece: Piece) => ({ ...defaults, ...nodeInfo(id), piece })
const rest = folded()
const placementTolerance = (piece: Piece, row: number) =>
  piece === 'cone' && row !== 2 ? 0.105 : 0.21
const presets = new Map<string, Pose>()
function preset(task: Task, piece: Piece, gapCm = 0) {
  if (task === 'stow') return rest
  const key = task + piece + gapCm
  let pose = presets.get(key)
  if (!pose) {
    if (task === 'single') {
      pose = ik(chuteZ - chute.z, chuteY, CHUTE_PITCH, -1, 'cone')!
    } else if (task === 'high' || task === 'mid' || task === 'hybrid') {
      const id = (task === 'mid' ? 9 : task === 'hybrid' ? 18 : 0) + (piece === 'cone' ? 0 : 1)
      pose = scoringMotion(config(id, piece), dock - gapCm / 100).place
      pose[3] = pose[4] = 0
    } else {
      const shelf = task === 'shelf'
      pose = ik(
        shelf ? shelfReach : groundReach,
        (shelf ? 0.948 : 0) + (piece === 'cone' ? 0.096 : 0.15),
        piece === 'cone' ? -90 : 0,
        -1,
        piece,
      )!
    }
    presets.set(key, pose)
  }
  return pose
}

export function driveRequest(b: Robot, i: number, d: DriverInput, heading: number): Twist {
  const scale = b.limited ? 0.7 : 1
  if (d.lock || d.zero) return stop
  if (d.balance) {
    const s = stations[i < 3 ? 0 : 1]
    if (abs(b.x - s.x) > 1.7 || abs(b.z - s.z) > s.halfWidth) return stop
    return { vx: clamp((s.x - b.x) * 3 - b.vx * 0.6, -1.2, 1.2) * scale, vz: 0, omega: 0 }
  }
  // WPILib +X forward, +Y left, CCW positive. Our +yaw turns right.
  const v = (limits.maxSpeed * scale) / Math.max(1, hypot(d.forward, d.right))
  const request = {
    vx: v * (cos(heading) * d.forward - sin(heading) * d.right),
    vz: v * (sin(heading) * d.forward + cos(heading) * d.right),
    omega: limits.maxOmega * scale * d.turn,
  }
  // Desaturate the four modules together, preserving the requested
  // curvature even when driving and turning at full stick.
  if (request.omega && (request.vx || request.vz)) {
    const peak = Math.max(...swerve(request, b.yaw).map((wheel) => wheel.speed))
    const gain = Math.min(1, (limits.maxSpeed * scale) / peak)
    request.vx *= gain
    request.vz *= gain
    request.omega *= gain
  }
  return request
}

type Goal = {
  x: number
  z: number
  yaw: number
  task: Task
  piece: Piece
  id?: number
  item?: Cargo
}
type Flight = {
  i: number
  id: number
  piece: Piece
  t: number
  z: number
  motion: ReturnType<typeof releaseMotion>
}
function makeBot(i: number): Robot {
  const held = i % 3 === 1 ? 'cube' : 'cone'
  return {
    ...stop,
    x: reflect(dock, i),
    z: target(config([8, 4, 0, 0, 4, 8][i], held)).z,
    yaw: i < 3 ? 0 : PI,
    half: BUMPER,
    mass: 52,
    q: rest,
    mode: held,
    held,
    limited: false,
    task: 'stow',
    status: 'Stowed',
  }
}

export class TeamGame {
  robots = names.map((_, i) => makeBot(i))
  private feeds = new CubeFeeds(this.robots)
  grids = [new Match(), new Match()]
  floor: Cargo[] = []
  time = 0
  private world = new DriveWorld(
    { bounds: [HIGH_X, reflect(HIGH_X, 3), FIELD_MIN_Z, FIELD_MAX_Z], obstacles: barriers },
    limits,
    undefined,
    { rebound: bumperRebound, wallHit: (i, dv) => this.impact(i, dv) },
  )
  private impact(i: number, dv: number) {
    if (dv < 0.4) return
    const b = this.robots[i]
    const strength = clamp(dv / 3.4, 0, 1)
    if (!b.hit || this.time - b.hit.time > 0.12) b.hit = { time: this.time, strength }
    else if (strength > b.hit.strength) b.hit.strength = strength
  }
  private flights: Flight[] = []
  private control = this.robots.map((b, i) => ({
    op: new Operator(),
    piece: b.mode,
    limitedAt: 0,
    heading: i < 3 ? PI : 0,
    goal: undefined as Goal | undefined,
    assisting: undefined as number | undefined,
    until: 0,
    waypoint: undefined as Point | undefined,
    nextRoute: 0,
    release: false,
    stall: 0,
    escape: 0,
    armTime: 0,
    start: rest,
    end: rest,
    grip: 0,
  }))
  constructor() {
    for (const sign of [-1, 1])
      for (let j = 0; j < 4; j++)
        this.floor.push({
          x: center + sign * 1.22,
          z: -1.94 + j * 1.219,
          piece: j % 2 ? 'cube' : 'cone',
        })
  }
  private grid(i: number) {
    return this.grids[i < 3 ? 0 : 1]
  }
  private arm(i: number, task: Task, piece: Piece, end = preset(task, piece)) {
    const b = this.robots[i],
      c = this.control[i]
    if (c.end === end) return
    c.piece = piece
    c.limitedAt = this.time + 1
    c.start = b.q
    c.end = end
    c.armTime = 0
    c.grip = 0
    b.task = task
    b.status = {
      stow: 'Stowing',
      single: 'Single substation',
      high: 'High node',
      mid: 'Mid node',
      hybrid: 'Hybrid',
      shelf: 'Double substation',
      ground: 'Ground intake',
    }[task]
  }
  private free(i: number, id: number) {
    return (
      !this.grid(i).scores.has(id) &&
      !this.flights.some((f) => side(f.i) === side(i) && f.id === id)
    )
  }
  private drop(i: number) {
    const b = this.robots[i],
      c = this.control[i],
      p = b.held
    c.release = false
    if (!p) return
    const row = b.task === 'high' ? 0 : b.task === 'mid' ? 1 : 2
    const tip = fk(b.q, p)
    const x = reflect(b.x + cos(b.yaw) * tip.x, i)
    const z = b.z + sin(b.yaw) * tip.x
    const node = nearest(p, row, z),
      id = idOf(node),
      goal = target({ ...defaults, ...node, piece: p })
    const facing = cos(b.yaw) * side(i) > 0.97
    if (
      facing &&
      this.free(i, id) &&
      abs(goal.z - z) < placementTolerance(p, row) &&
      abs(reflect(b.x, i) - dock) < 0.21 &&
      hypot(b.vx, b.vz) < 0.85
    ) {
      const motion = releaseMotion(p, row, goal, { x, y: tip.y, pitch: tip.pitch })
      // A human release can miss. The assistant checks the very same
      // projected tip and contact solution before committing to the outfeed.
      if (c.assisting !== undefined && (!motion.scored || id !== c.assisting)) {
        b.alignment = 'Move closer to the grid'
        return
      }
      this.flights.push({ i, id, piece: p, t: 0, z, motion })
      b.status = 'Placing'
    } else {
      if (c.assisting !== undefined) return
      this.miss(i, p, x, z)
    }
    b.held = null
    b.alignment = undefined
    const message = b.status
    this.arm(i, 'stow', p)
    b.status = message
    c.goal = undefined
  }
  private miss(i: number, piece: Piece, x: number, z: number) {
    const b = this.robots[i]
    b.status = 'Dropped'
    this.floor.push({
      piece,
      x: reflect(clamp(x, 2 * center - GRID + 0.2, GRID - 0.2), i),
      z: clamp(z, FIELD_MIN_Z + 0.16, FIELD_MAX_Z - 0.16),
    })
  }
  private advanceFlights(dt: number) {
    this.flights = this.flights.filter((f) => {
      f.t += dt
      if (f.t < f.motion.duration + 0.2) return true
      const grid = this.grid(f.i)
      if (f.motion.scored && !grid.scores.has(f.id)) {
        grid.scores.set(f.id, config(f.id, f.piece))
        this.robots[f.i].status = 'Scored'
      } else this.miss(f.i, f.piece, GRID - 0.2, f.z)
      return false
    })
  }
  private operate(i: number, buttons: number, dt: number) {
    const b = this.robots[i],
      c = this.control[i]
    const event = c.op.update(buttons, dt)
    if (event & bit('toggle')) b.mode = b.mode === 'cone' ? 'cube' : 'cone'
    if (buttons & bit('stow')) {
      if (event & bit('stow')) {
        c.release = false
        this.arm(i, 'stow', b.mode)
      }
      return
    }
    if (event & bit('place')) {
      if (b.held && b.task === 'stow') this.arm(i, 'hybrid', b.held)
      c.release = true
    }
    if (!(buttons & bit('place'))) c.release = false
    if (event & bit('high')) this.arm(i, 'high', b.mode)
    if (event & bit('mid')) this.arm(i, 'mid', b.mode)
    if (!b.held) {
      if (event & bit('shelf')) this.arm(i, 'shelf', b.mode)
      // The branch's A binding calls intakeGamePieceFromGround, which
      // dispatches to the single substation in cone mode.
      if (event & bit('ground')) this.arm(i, b.mode === 'cone' ? 'single' : 'ground', b.mode)
      if (event & bit('cone')) this.arm(i, 'ground', 'cone')
    }
  }
  private moveArm(i: number, dt: number) {
    const b = this.robots[i],
      c = this.control[i]
    if (this.time >= c.limitedAt) {
      // RobotConfiguration is STOWED for cube-high, the chute, and
      // the dedicated ground-cone primitive even with the wrist down.
      b.limited =
        b.task === 'mid' ||
        b.task === 'shelf' ||
        (b.task === 'high' && c.piece === 'cone') ||
        (b.task === 'ground' && c.piece === 'cube')
    }
    const t = clamp((c.armTime += dt) / Math.max(0.04, 1.5 * jointTime(c.start, c.end)), 0, 1)
    b.q = t === 1 ? c.end : lerp(c.start, c.end, t * t * (3 - 2 * t))
    if (t < 1) return
    if (c.release) {
      if (b.held) this.drop(i)
      else {
        c.release = false
        this.arm(i, 'stow', b.mode)
      }
      return
    }
    if (b.task === 'stow' && b.status === 'Stowing') b.status = 'Stowed'
    if (b.held || (b.task !== 'ground' && b.task !== 'shelf' && b.task !== 'single')) return
    const tip = fk(b.q, c.piece)
    const x = b.x + cos(b.yaw) * tip.x,
      z = b.z + sin(b.yaw) * tip.x
    const floor = b.task === 'ground'
    const index = this.floor.findIndex((p) => p.piece === c.piece && hypot(p.x - x, p.z - z) < 0.19)
    const near = floor
      ? index >= 0
      : b.task === 'single'
        ? hypot(reflect(x, i) - chuteX, z - chuteZ) < 0.16 && sin(b.yaw) > 0.96
        : abs(reflect(x, i) - (HIGH_X - 0.133)) < 0.2 &&
          cos(b.yaw) * side(i) < -0.94 &&
          abs(z - shelves[c.piece === 'cone' ? 0 : 1]) < 0.24
    c.grip = near ? c.grip + dt : 0
    if (c.grip >= 0.17) {
      if (floor) this.floor.splice(index, 1)
      b.held = c.piece
      this.arm(i, 'stow', b.held)
      c.goal = undefined
    }
  }
  // An unoccupied driver steers to a compatible opening or piece. A human
  // operator chooses the height and piece, and always owns the release.
  private goal(i: number, manualOperator: boolean): Goal {
    const b = this.robots[i],
      p = b.held ?? b.mode
    const yaw = i < 3 ? 0 : PI
    if (manualOperator && b.task === 'single' && !b.held)
      return { x: reflect(chute.x, i), z: chute.z, yaw: PI / 2, task: 'single', piece: 'cone' }
    if (!manualOperator && (this.time > duration - 9 || this.grid(i).full)) {
      const s = stations[i < 3 ? 0 : 1]
      return { x: s.x, z: s.z + ((i % 3) - 1) * 0.94, yaw, task: 'stow', piece: p }
    }
    if (b.held) {
      const options: Goal[] = []
      for (let id = 0; id < 27; id++) {
        const n = nodeInfo(id)
        if (!matches(p, n.row, n.col) || !this.free(i, id)) continue
        const { z } = target(config(id, p))
        options.push({
          id,
          x: reflect(dock, i),
          z,
          yaw,
          piece: p,
          task: n.row === 0 ? 'high' : n.row === 1 ? 'mid' : 'hybrid',
        })
      }
      const cost = (g: Goal) => {
        const reserved = this.control.some(
          (c, j) =>
            j !== i &&
            side(j) === side(i) &&
            c.goal?.id !== undefined &&
            abs(c.goal.z - g.z) < 1.02,
        )
        const wrongHeight =
          manualOperator && (b.task === 'high' || b.task === 'mid') && g.task !== b.task
        return (
          (reserved ? 20 : 0) + (wrongHeight ? 50 : 0) + Math.floor(g.id! / 9) * 6 + abs(g.z - b.z)
        )
      }
      options.sort((a, b) => cost(a) - cost(b))
      if (options.length) return options[0]
      return { x: b.x, z: b.z, yaw, task: 'stow', piece: p }
    }
    const desired = b.task === 'ground' ? this.control[i].piece : p
    const near = this.floor
      .filter(
        (f) =>
          (f.source === undefined ? abs(f.x - center) < 4.2 : f.source === Math.floor(i / 3)) &&
          (!manualOperator || f.piece === desired),
      )
      .filter((f) => !this.control.some((c, j) => j !== i && c.goal?.item === f))
      .sort((a, d) => hypot(b.x - a.x, b.z - a.z) - hypot(b.x - d.x, b.z - d.z))[0]
    if (near && (!manualOperator || b.task !== 'shelf')) {
      // Turn the intake toward the rail when the piece is closer to
      // the glass than a bumper center can legally get.
      const rail = near.z > FIELD_MAX_Z - BUMPER - 0.1
      return {
        x: rail ? near.x : near.x + side(i) * groundReach,
        z: rail ? near.z - groundReach : near.z,
        yaw: rail ? PI / 2 : yaw + PI,
        task: 'ground',
        piece: near.piece,
        item: near,
      }
    }
    let piece: Piece = manualOperator ? p : i % 3 === 1 ? 'cube' : 'cone'
    const busy = (bay: Piece) =>
      this.robots.some(
        (other, j) =>
          i !== j &&
          side(i) === side(j) &&
          reflect(other.x, i) < HIGH_X + 2.1 &&
          abs(other.z - shelves[bay === 'cone' ? 0 : 1]) < 0.8,
      )
    const alternative = piece === 'cone' ? 'cube' : 'cone'
    if (!manualOperator && busy(piece) && !busy(alternative)) piece = alternative
    return {
      x: reflect(HIGH_X - 0.133 + shelfReach, i),
      z: shelves[piece === 'cone' ? 0 : 1],
      yaw: yaw + PI,
      task: 'shelf',
      piece,
    }
  }
  private pilot(i: number, manualOperator: boolean): Twist {
    const b = this.robots[i],
      c = this.control[i]
    if (
      !c.goal ||
      this.time > c.until ||
      (c.goal.item && !this.floor.includes(c.goal.item)) ||
      (c.goal.id !== undefined && !this.free(i, c.goal.id)) ||
      (manualOperator &&
        (c.goal.piece !== (b.held ?? (b.task === 'ground' ? c.piece : b.mode)) ||
          (b.task === 'single' && c.goal.task !== 'single') ||
          (b.task === 'shelf' && c.goal.task !== 'shelf') ||
          ((b.task === 'mid' || b.task === 'high') && b.task !== c.goal.task)))
    ) {
      c.goal = this.goal(i, manualOperator)
      c.until = this.time + 1.2
      c.nextRoute = 0
    }
    const g = c.goal
    if (
      g.task === 'shelf' &&
      this.robots.some(
        (other, j) =>
          i !== j &&
          side(i) === side(j) &&
          abs(other.z - g.z) < 0.84 &&
          reflect(other.x, i) < reflect(b.x, i) - 0.3 &&
          reflect(other.x, i) < HIGH_X + 1.6,
      )
    ) {
      c.until = 0
      return { vx: 1.7 * side(i), vz: b.z > 3.9 ? -0.45 : 0.45, omega: 0 }
    }
    const targetDistance = hypot(g.x - b.x, g.z - b.z)
    c.stall = targetDistance > 0.19 && hypot(b.vx, b.vz) < 0.26 ? c.stall + 1 / 60 : 0
    if (c.stall > 0.85 + i * 0.08) {
      c.escape = this.time + 0.54
      c.stall = 0
      c.until = 0
    }
    if (this.time < c.escape)
      return {
        vx: Math.sign(center - b.x) * 1.9,
        vz: b.z > 2.7 ? 1.5 : b.z > 0 ? -1.5 : 1.5,
        omega: 0,
      }
    if (this.time >= c.nextRoute) {
      c.nextRoute = this.time + 0.18
      const from: Point = [b.x, b.z],
        to: Point = [g.x, g.z]
      const inside = (_: number, z: number) => z >= FIELD_MIN_Z + 0.45 && z <= FIELD_MAX_Z - 0.45
      const path = shortestPath(from, to, routes, inside) ?? shortestPath(from, to, tight, inside)
      c.waypoint = path?.slice(1).find(([x, z]) => hypot(x - b.x, z - b.z) > 0.055) ?? to
    }
    const [x, z] = c.waypoint!
    let dx = x - b.x,
      dz = z - b.z
    const distance = hypot(dx, dz)
    const v = Math.min(b.task === 'stow' ? 4.1 : 2.8, Math.sqrt(8 * distance), distance * 4)
    let vx = (dx * v) / Math.max(0.001, distance),
      vz = (dz * v) / Math.max(0.001, distance)
    // Give a crossing robot room and steer around a head-on obstruction.
    for (const other of this.robots) {
      if (b === other) continue
      dx = other.x - b.x
      dz = other.z - b.z
      const d = hypot(dx, dz)
      if (
        d > 1.75 ||
        (targetDistance < 1.4 && hypot(other.x - g.x, other.z - g.z) > 1.02) ||
        dx * vx + dz * vz <= 0 ||
        distance < 0.2
      )
        continue
      const push = clamp((1.7 - d) * 2, 0, 1.4)
      const turn = dx * vz - dz * vx >= 0 ? 1 : -1
      vx -= push * (dx + turn * dz)
      vz -= push * (dz - turn * dx)
    }
    return { vx, vz, omega: clamp(delta(g.yaw - b.yaw) * 5, -3, 3) }
  }
  // The operator can change reach and pitch, but only the driver can
  // change the heading or slide the intake across a post. Project the
  // gripper onto each candidate row.
  private assistPlace(i: number, piece: Piece, x: number, facing: number) {
    const b = this.robots[i],
      c = this.control[i]
    if (facing <= 0.97) {
      b.alignment = 'Turn to face your grid squarely'
      return this.arm(i, 'stow', piece)
    }
    const gap = dock - x
    const stopped = hypot(b.vx, b.vz) < 0.32 && abs(b.omega) < 0.25
    const atGrid = gap < 0.19
    for (const [row, task] of (['high', 'mid', 'hybrid'] as const).entries()) {
      const reach = fk(preset(task, piece), piece).x
      // Solve along the arm plane. Quantize at 1 cm so tiny steering
      // corrections can reuse a pose without restarting the arm every tick.
      const depth = (gap + reach) / facing - reach
      const cm = stopped && atGrid ? clamp(Math.round(100 * depth), -4, 19) : 0
      const pose = preset(task, piece, cm)
      const z = b.z + sin(b.yaw) * fk(pose, piece).x
      const node = nearest(piece, row, z)
      const right = (z - target({ ...defaults, ...node, piece }).z) * side(i)
      if (abs(right) > 0.26 || !this.free(i, idOf(node))) continue
      c.assisting = idOf(node)
      this.arm(i, task, piece, pose)
      if (!atGrid || depth > 0.195) b.alignment = 'Move closer to the grid'
      else if (abs(right) >= placementTolerance(piece, row))
        b.alignment = 'Slide ' + (right > 0 ? 'right' : 'left') + ' ' + abs(right).toFixed(2) + ' m'
      else if (!stopped) b.alignment = 'Stop at the grid'
      else {
        b.alignment = 'Hold position · AI operator placing'
        c.release = b.q === pose
      }
      return
    }
    this.arm(i, 'stow', piece)
  }
  private assistant(i: number, manualDriver: boolean) {
    const b = this.robots[i],
      c = this.control[i]
    const g = manualDriver ? undefined : c.goal
    c.assisting = undefined
    if (g?.task === 'stow') {
      this.arm(i, 'stow', b.mode)
      return
    }
    const x = reflect(b.x, i)
    const facing = cos(b.yaw) * side(i)
    if (b.held) {
      if (abs(dock - x) >= 1.3) return this.arm(i, 'stow', b.mode)
      if (manualDriver) return this.assistPlace(i, b.held, x, facing)
      if (facing <= 0.8) return this.arm(i, 'stow', b.mode)
      if (g) {
        this.arm(i, g.task, b.held)
        if (
          g.id !== undefined &&
          abs(dock - x) < 0.012 &&
          abs(b.z - g.z) < 0.065 &&
          facing > 0.999 &&
          hypot(b.vx, b.vz) < 0.28 &&
          b.q === c.end
        )
          c.release = true
      }
      return
    }
    let near: Cargo | undefined
    let reach = 0.9
    if (!g) {
      const xTip = b.x + cos(b.yaw) * groundReach,
        zTip = b.z + sin(b.yaw) * groundReach
      for (const f of this.floor) {
        const distance = hypot(f.x - xTip, f.z - zTip)
        if (distance < reach) {
          reach = distance
          near = f
        }
      }
    }
    if (!g && hypot(x - chute.x, b.z - chute.z) < 0.8 && sin(b.yaw) > 0.8) {
      b.mode = 'cone'
      this.arm(i, 'single', 'cone')
    } else if (g && hypot(g.x - b.x, g.z - b.z) < 1.2) {
      b.mode = g.piece
      this.arm(i, g.task, b.mode)
    } else if (!g && x < HIGH_X + 2 && facing < -0.8 && b.z > 2.8) {
      b.mode = abs(b.z - CONE_Z) < abs(b.z - CUBE_Z) ? 'cone' : 'cube'
      this.arm(i, 'shelf', b.mode)
    } else if (!g && near) {
      b.mode = near.piece
      this.arm(i, 'ground', b.mode)
    } else this.arm(i, 'stow', b.mode)
  }
  changeOwner(i: number, operator: boolean) {
    const c = this.control[i]
    c.goal = undefined
    c.assisting = undefined
    this.robots[i].alignment = undefined
    if (operator) {
      c.op = new Operator()
      c.release = false
    }
  }
  step(dt: number, seats: readonly Crew[]) {
    dt = Math.min(duration - this.time, dt)
    if (dt <= 0) return
    this.time += dt
    this.advanceFlights(dt)
    this.feeds.step(this.time, dt, this.floor)
    const requests = this.robots.map((b, i) => {
      const seat = seats[i] ?? {}
      b.alignment = undefined
      const c = this.control[i]
      b.mass = weights({ ...defaults, piece: b.held ?? b.mode }, !!b.held).reduce((a, v) => a + v)
      if (seat.driver?.zero) c.heading = b.yaw
      const cmd = seat.driver
        ? driveRequest(b, i, seat.driver, c.heading)
        : this.pilot(i, seat.operator !== undefined)
      if (seat.operator === undefined) this.assistant(i, !!seat.driver)
      else this.operate(i, seat.operator, dt)
      this.moveArm(i, dt)
      return cmd
    })
    this.world.step(this.robots, requests, dt, (i, j, hit) => {
      this.impact(i, hit.impulse / this.robots[i].mass)
      this.impact(j, hit.impulse / this.robots[j].mass)
    })
  }
  frame(): Frame {
    const pieces: DisplayPiece[] = this.floor.map((p) => ({ ...p, y: 0, roll: 0 }))
    pieces.push(...this.feeds.pieces())
    for (const [i, grid] of this.grids.entries()) {
      for (const c of grid.scores.values()) {
        const v = target(c)
        pieces.push({ piece: c.piece, x: reflect(v.x, i * 3), y: v.rest, z: v.z, roll: 0 })
      }
    }
    for (const f of this.flights) {
      const v = f.motion.eject(f.t, 0.2)
      pieces.push({
        piece: f.piece,
        x: reflect(v.x, f.i),
        y: v.y - (f.piece === 'cube' ? 0.121 : 0),
        z: f.z,
        roll: v.roll,
        red: f.i >= 3,
      })
    }
    const scores = this.grids.map((g, i) => {
      let points = g.points
      if (this.time >= duration) {
        const s = stations[i]
        for (const b of this.robots.slice(i * 3, i * 3 + 3)) {
          if (abs(b.x - s.x) < 0.52 && abs(b.z - s.z) < 1.04)
            points += abs(terrainPose(b.x, b.z, b.yaw).tilts[i]) <= levelLimit ? 10 : 6
        }
      }
      return points
    })
    const coach = this.grids.map((grid, side) => {
      const plans = this.robots.slice(side * 3, side * 3 + 3).map((robot, j) => {
        const { goal, assisting, piece, end } = this.control[side * 3 + j]
        const picking = robot.task === 'ground' || robot.task === 'single' || robot.task === 'shelf'
        return {
          robot,
          target: robot.held ? (goal?.id ?? assisting) : undefined,
          pickup: picking ? piece : goal?.piece,
          charging: this.time >= duration || (goal?.task === 'stow' && this.time > duration - 9),
          armPiece: piece,
          extended: robot.q === end,
        }
      })
      return coachGrid(
        grid,
        plans,
        this.flights.filter((f) => Math.floor(f.i / 3) === side),
      )
    })
    return { robots: this.robots, pieces, scores, coach, time: this.time }
  }
}
