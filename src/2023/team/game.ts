import { DriveWorld, stop, swerve, type Body, type Twist } from '../../../shared/physics'
import type { Point } from '../../../shared/planning'
import { Docking, docked, endgame, returnTime } from './balance'
import { ZebraPilot } from './zebraPilot'
import { homeLane, route } from './routes'
import { FIELD_CENTER_X as center, stations } from '../fieldLayout'
import { Match, nodeInfo, idOf } from '../match'
import { weights } from '../physics'
import { feedTime, launchPiece, stroke, type ContactFlight, type DisplayPiece } from './placement'
import { ROLLER_RADIUS, STEP } from '../kinematics'
import { stationTilts, levelLimit, terrainHeight } from '../terrain'
import {
  BUMPER,
  HIGH_X,
  GRID,
  defaults,
  folded,
  fk,
  ik,
  jointTime,
  lerp,
  target,
  matches,
  sourcePoint,
  CHUTE_PITCH,
  scoringMotion,
  clamp,
  nearest,
  type Piece,
  type Pose,
} from '../motion'
import { bit, Operator, type DriverInput } from './controls'
import { planPickups } from './nextPiece'
import { coachGrid, nodeZ } from './coach'
import {
  align,
  chute,
  delta,
  dock,
  field,
  floorGoal,
  gridGoal,
  groundReach,
  pickup,
  placement,
  reflect,
  settled,
  shelfReach,
  shelves,
  side,
  type Task,
  type Goal,
} from './alignment'
import { DrivePlan } from './strategy'
import { LoosePieces } from './loosePieces'
import { Outtakes } from './outtake'
export { side, reflect, dock } from './alignment'
import { ConeChute } from './chutes'
import { CubeFeeds, type Cargo } from './feeds'
import { stationRequest, stationContact } from './crossing'
import { bumperMaterial, bumperRebound, grade, teamDrive, teamLimits as limits } from './drivetrain'
export { bumperRebound } from './drivetrain'

export const duration = 135
export const practiceTarget = 5
export const names = ['Blue 1', 'Blue 2', 'Blue 3', 'Red 1', 'Red 2', 'Red 3']
const [, chuteY, chuteZ] = sourcePoint(defaults)
const { abs, hypot, cos, sin, PI } = Math
export type Robot = Body & {
  q: Pose
  task: Task
  mode: Piece
  held: Piece | null
  status: string
  docking?: string
  alignment?: string
  hit?: { time: number; strength: number; wall?: boolean }
  scrape?: { time: number; strength: number }
  stationHit?: { time: number; strength: number }
  onStation?: boolean
  cubeHit?: { time: number; strength: number }
  collectedAt?: number
  scoredAt?: number
  linkedAt?: number
  placed: number[]
  limited: boolean
  rollerAngle?: number
}
export type Frame = {
  robots: Robot[]
  pieces: DisplayPiece[]
  floorCount?: number
  tilts?: number[]
  scores: number[]
  coach: ReturnType<typeof coachGrid>[]
  time: number
}
export type Crew = { driver?: DriverInput; operator?: number }
const config = (id: number, piece: Piece) => ({ ...defaults, ...nodeInfo(id), piece })
const rest = folded()
const presets = new Map<string, Pose>()
function preset(task: Task, piece: Piece) {
  if (task === 'stow') return rest
  const key = task + piece
  let pose = presets.get(key)
  if (!pose) {
    if (task === 'single') {
      pose = ik(chuteZ - chute.z, chuteY, CHUTE_PITCH, -1, 'cone')!
    } else if (task === 'high' || task === 'mid' || task === 'hybrid') {
      const id = (task === 'mid' ? 9 : task === 'hybrid' ? 18 : 0) + (piece === 'cone' ? 0 : 1)
      pose = scoringMotion(config(id, piece), dock).place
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
    const peak = Math.max(
      ...swerve(request, b.yaw, 0, 0, b.mass, 0, teamDrive).map((wheel) => wheel.speed),
    )
    const gain = Math.min(1, (limits.maxSpeed * scale) / peak)
    request.vx *= gain
    request.vz *= gain
    request.omega *= gain
  }
  return request
}

export type ScoredPiece = {
  robot: number
  node: number
  release: number
  time: number
  points: number
  piece: Piece
}
type Flight = {
  release: number
  placed: number[]
  i: number
  id: number
  piece: Piece
  t: number
  tip: ReturnType<typeof fk>
  pose: DisplayPiece
  motion?: ContactFlight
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
    placed: [],
  }
}

export class TeamGame {
  readonly plays: ScoredPiece[] = []
  robots = names.map((_, i) => makeBot(i))
  // The control frame changes when the driver zeroes heading.
  driverHeading(i: number) {
    return this.control[i].heading
  }
  private loose = new LoosePieces(field)
  private outtakes = new Outtakes(field)
  private chutes = [new ConeChute(0), new ConeChute(3)]
  private feeds = new CubeFeeds(this.robots, this.chutes)
  grids = [new Match(), new Match()]
  floor: Cargo[] = []
  time = 0
  private docking = stations.map((_, i) => new Docking(i))
  private parkedAt = names.map(() => Infinity)
  private tilts = [0, 0]
  private world = new DriveWorld(field, limits, teamDrive, {
    rebound: bumperRebound,
    material: bumperMaterial,
    grade: (b) => grade(b, this.tilts),
    wallHit: (i, dv) => this.impact(i, dv, true),
    wallScrape: (i, slip, dv) => {
      const b = this.robots[i]
      const strength = Math.min(1, slip / 3.6) * Math.min(1, Math.sqrt(dv / 0.035))
      if (strength < 0.045) return
      // Keep the strongest sample in this tick for slower network snapshots.
      if (b.scrape?.time !== this.time || strength > b.scrape.strength)
        b.scrape = { time: this.time, strength }
    },
  })
  private impact(i: number, dv: number, wall = false) {
    if (dv < 0.32) return
    const b = this.robots[i]
    // Use the impulse per unit mass, so grazing a wall or being tapped
    // by a lighter chassis feels different from a full-speed head-on hit.
    // At high closing speeds run both motors hard, including head-on
    // robot contacts where the two chassis share the collision impulse.
    const strength = 0.12 + 0.88 * clamp((dv - 0.32) / 4.6, 0, 1)
    if (!b.hit || this.time - b.hit.time > 0.12) b.hit = { time: this.time, strength, wall }
    else if (strength > b.hit.strength) b.hit = { time: b.hit.time, strength, wall }
  }
  private flights: Flight[] = []
  private landed = [new Map<number, DisplayPiece>(), new Map<number, DisplayPiece>()]
  private misses: DisplayPiece[] = []
  private control = this.robots.map((b, i) => ({
    zebra: new ZebraPilot(i),
    plan: new DrivePlan(),
    op: new Operator(),
    piece: b.mode,
    heading: i < 3 ? PI : 0,
    goal: undefined as Goal | undefined,
    assist: undefined as Goal | undefined,
    aligning: false,
    dropped: undefined as Cargo | undefined,
    outtaking: false,
    alignHeld: false,
    automatic: false,
    practice: false,
    gripped: undefined as Cargo | undefined,
    stable: 0,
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
    c.start = b.q
    c.end = end
    c.armTime = 0
    c.grip = c.stable = 0
    c.gripped = undefined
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
  private release(i: number, forceDrop = false) {
    const b = this.robots[i],
      c = this.control[i],
      p = b.held
    c.release = false
    if (!p) return
    const row = b.task === 'high' ? 0 : b.task === 'mid' ? 1 : 2
    const tip = fk(b.q, p)
    const x = reflect(b.x + cos(b.yaw) * tip.x, i)
    const z = b.z + sin(b.yaw) * tip.x
    const id = idOf(nearest(p, row, z))
    const targetPose = gridGoal(i, id, p)
    const intended = c.assist?.id ?? c.goal?.id
    // Settling is a control policy. Human operators are free to feed
    // while moving and take the consequences at the actual point of exit.
    if (!forceDrop && c.assist?.id !== undefined && b.alignment && !settled(b, targetPose, tip.x)) {
      c.release = true
      return
    }
    if (
      !forceDrop &&
      c.piece === p &&
      targetPose.task === b.task &&
      this.free(i, id) &&
      x > GRID - 0.35 &&
      cos(b.yaw) * side(i) > 0
    ) {
      if (c.automatic && (intended !== id || !settled(b, targetPose, tip.x))) return
      this.flights.push({
        i,
        id,
        placed: b.placed,
        release: this.time,
        piece: p,
        tip,
        t: 0,
        pose: stroke(b, tip, p, 0).pose,
      })
      b.status = 'Placing'
      b.held = null
      b.alignment = undefined
      c.goal = c.assist = undefined
      return
    }
    if (!forceDrop && c.automatic) return
    c.dropped = this.outtakes.eject(b, p)
    b.held = null
    b.alignment = undefined
    this.arm(i, 'stow', p)
    b.status = 'Dropped'
    c.goal = c.assist = undefined
  }
  private advanceFlights(dt: number) {
    this.flights = this.flights.filter((f) => {
      const b = this.robots[f.i]
      const row = Math.floor(f.id / 9)
      if (!f.motion) {
        f.t += dt
        const launch = stroke(b, f.tip, f.piece, f.t)
        f.pose = launch.pose
        if (launch.q) b.q = launch.q
        b.rollerAngle = launch.travel / ROLLER_RADIUS
        if (f.t < feedTime - 1e-9) return true
        // A driver can translate or turn while the rollers are running.
        // Use the measured release point, even if another bay is closer.
        f.id = idOf(nearest(f.piece, row, launch.pose.z))
        f.motion = launchPiece(f.i, launch, target(config(f.id, f.piece)), row)
        f.pose = f.motion.pose
        this.arm(f.i, 'stow', f.piece)
        b.status = 'Placing'
        return true
      }
      if (!f.motion.advance(dt)) return true
      const grid = this.grid(f.i)
      const landedRow = f.motion.settledRow()
      const id = landedRow === undefined ? undefined : landedRow * 9 + (f.id % 9)
      if (id !== undefined && !grid.scores.has(id)) {
        const gain = grid.gain(nodeInfo(id))
        if (gain.bonus) b.linkedAt = this.time
        this.plays.push({
          robot: f.i,
          node: id,
          piece: f.piece,
          release: f.release,
          time: this.time,
          points: gain.total,
        })
        grid.scores.set(id, config(id, f.piece))
        f.placed.push(id)
        b.scoredAt = this.time
        this.landed[Math.floor(f.i / 3)].set(id, f.pose)
        b.status = 'Scored'
      } else {
        b.status = 'Missed'
        // Preserve the measured resting pose. Only misses that actually
        // made it back onto the carpet are available for another intake.
        if (reflect(f.pose.x, f.i) < GRID && f.pose.y < 0.15) this.floor.push(f.pose)
        else this.misses.push(f.pose)
      }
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
    const t = clamp((c.armTime += dt) / Math.max(0.04, 1.5 * jointTime(c.start, c.end)), 0, 1)
    b.q = t === 1 ? c.end : lerp(c.start, c.end, t * t * (3 - 2 * t))
    // Apply the team's reduced drive setting to actual overhang, including
    // a loaded wrist returning through the same space after a pickup.
    const arm = fk(b.q, b.held ?? c.piece)
    const reach = Math.max(abs(arm.ex), abs(arm.wx), abs(arm.mx), abs(arm.x))
    b.limited = reach > BUMPER - (b.limited ? 0.025 : 0)
    const station = this.chutes[i < 3 ? 0 : 1]
    if (b.task === 'single' && !b.held && hypot(reflect(b.x, i) - chute.x, b.z - chute.z) < 1.8)
      station.request()
    if (t < 1) return
    if (c.release) {
      if (b.held) this.release(i)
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
    const desired = c.assist ?? c.goal
    let item: Cargo | undefined
    if (floor) {
      // A flared mouth can centre a piece across the rollers. It cannot
      // reach behind the bumper or take the next piece using a prior grip.
      let best = Infinity
      for (const f of this.floor) {
        if (
          f.piece !== c.piece ||
          (desired?.item && desired.item !== f) ||
          (c.automatic && c.dropped === f)
        )
          continue
        const dx = f.x - x,
          dz = f.z - z
        const along = dx * cos(b.yaw) + dz * sin(b.yaw)
        const across = dz * cos(b.yaw) - dx * sin(b.yaw)
        const error = (along / 0.21) ** 2 + (across / 0.235) ** 2
        if (error <= 1 && error < best) {
          item = f
          best = error
        }
      }
      if (item !== c.gripped) c.grip = 0
      c.gripped = item
    }
    const tipSpeed = hypot(b.vx - b.omega * tip.x * sin(b.yaw), b.vz + b.omega * tip.x * cos(b.yaw))
    if (b.task === 'single') {
      if (tipSpeed < 0.65) station.align(i, x, z, b.yaw)
      return
    }
    const near = floor
      ? !!item
      : abs(reflect(x, i) - (HIGH_X - 0.133)) < 0.2 &&
        cos(b.yaw) * side(i) < -0.94 &&
        abs(z - shelves[c.piece === 'cone' ? 0 : 1]) < 0.24
    c.grip = near && tipSpeed < (floor ? 2.1 : 0.65) ? c.grip + dt : 0
    if (c.grip >= (c.practice ? 0.23 : floor ? 0.075 : 0.11)) {
      if (item) this.floor.splice(this.floor.indexOf(item), 1)
      this.collect(i, c.piece)
    }
  }
  private collect(i: number, piece: Piece) {
    const b = this.robots[i],
      c = this.control[i]
    b.held = piece
    b.collectedAt = this.time
    this.arm(i, 'stow', piece)
    c.goal = c.assist = undefined
    b.alignment = undefined
  }
  private occupied(i: number, z: number) {
    return this.robots.some(
      (other, j) =>
        i !== j &&
        hypot(other.vx, other.vz) < 0.5 &&
        abs(reflect(other.x, i) - dock) < 0.91 &&
        abs(other.z - z) < 0.93,
    )
  }
  private gridTraffic(i: number, z: number): 'blocked' | 'detour' | undefined {
    const b = this.robots[i]
    let detour = false
    for (const [j, p] of this.robots.entries()) {
      if (i === j || this.time - this.parkedAt[j] < 0.65 || abs(reflect(p.x, i) - dock) >= 0.91)
        continue
      if (abs(p.z - z) < 0.93) return 'blocked'
      // A lateral slide across a parked partner requires leaving the wall
      // and circling back. Favor an opening on this side of the obstruction.
      if (abs(reflect(b.x, i) - dock) < 1.2 && (b.z - p.z) * (z - p.z) < 0) detour = true
    }
    return detour ? 'detour' : undefined
  }
  private useful(i: number, piece: Piece, checkLane = false) {
    for (let id = 0; id < 27; id++) {
      const n = nodeInfo(id)
      if (
        matches(piece, n.row, n.col) &&
        this.free(i, id) &&
        (!checkLane || (!this.reserved(i, id) && !this.occupied(i, nodeZ(id))))
      )
        return true
    }
    return false
  }
  private reserved(i: number, id: number) {
    return this.control.some(
      (c, j) => j !== i && side(i) === side(j) && (c.assist?.id === id || c.goal?.id === id),
    )
  }
  // An unoccupied driver steers to a compatible opening or piece. A human
  // operator chooses the height and piece, and always owns the release.
  private goal(i: number, manualOperator: boolean): Goal {
    const b = this.robots[i],
      p = b.held ?? b.mode
    const yaw = i < 3 ? 0 : PI
    if (manualOperator && b.task === 'single' && !b.held)
      return { x: reflect(chute.x, i), z: chute.z, yaw: PI / 2, task: 'single', piece: 'cone' }
    if (b.held) {
      const options: Goal[] = []
      for (let id = 0; id < 27; id++) {
        const n = nodeInfo(id)
        if (!matches(p, n.row, n.col) || !this.free(i, id)) continue
        options.push(gridGoal(i, id, p))
      }
      // Minimize cross-traffic along the grid after clearing the guards.
      // A reserved or blocked node outweighs a short slide to the next bay.
      const bayZ = 3 * STEP * homeLane(i)
      const cost = (g: Goal) => {
        const reserved =
          this.reserved(i, g.id!) ||
          this.control.some(
            (c, j) =>
              j !== i &&
              side(j) === side(i) &&
              c.goal?.id !== undefined &&
              abs(c.goal.z - g.z) < 1.02,
          )
        const wrongHeight =
          manualOperator && (b.task === 'high' || b.task === 'mid') && g.task !== b.task
        return (
          (this.occupied(i, g.z) ? 25 : 0) +
          (reserved ? 20 : 0) +
          (wrongHeight ? 50 : 0) +
          Math.floor(g.id! / 9) * 6 +
          abs(g.z - b.z) +
          1.6 * abs(g.z - bayZ)
        )
      }
      options.sort((a, b) => cost(a) - cost(b))
      if (options.length) return options[0]
      return { x: b.x, z: b.z, yaw, task: 'stow', piece: p }
    }
    const desired = b.task === 'ground' ? this.control[i].piece : p
    const takeCube = manualOperator || this.useful(i, 'cube', true)
    const takeCone = manualOperator || this.useful(i, 'cone', true)
    // Prefer a cone from the inside shelf to a low-value hybrid cube.
    // The preload counts. Change piece when the previous cycles were all one type.
    const scored = b.placed.map((id) => this.grid(i).scores.get(id)?.piece)
    const preferCone =
      !manualOperator &&
      takeCone &&
      scored.includes('cube') &&
      (!scored.includes('cone') || scored.at(-1) === 'cube')
    const candidates = this.floor
      .filter((f) => (f.piece === 'cube' ? takeCube : takeCone) && f !== this.control[i].dropped)
      .filter(
        (f) =>
          (f.source === undefined ? abs(f.x - center) < 4.2 : f.source === Math.floor(i / 3)) &&
          (manualOperator ? f.piece === desired : !preferCone || f.piece === 'cone'),
      )
      .filter(
        (f) =>
          !this.control.some((c, j) => j !== i && (c.goal?.item === f || c.assist?.item === f)),
      )
      .sort((a, d) => hypot(b.x - a.x, b.z - a.z) - hypot(b.x - d.x, b.z - d.z))
    if (!manualOperator || b.task !== 'shelf')
      for (const item of candidates) {
        // A pile by the divider may have no room behind it for a chassis.
        for (const angle of [yaw + PI, PI / 2, -PI / 2, yaw]) {
          const goal = floorGoal(item, angle)
          if (!goal) continue
          // Two different pieces can require the same space for the chassis.
          // Give the first intake room rather than wedging both in the pile.
          const busy = this.control.some((c, j) => {
            const other = c.assist ?? c.goal
            return (
              j !== i && other?.item && abs(other.x - goal.x) < 1.02 && abs(other.z - goal.z) < 1.02
            )
          })
          if (!busy) return goal
        }
      }
    let piece: Piece = manualOperator ? p : preferCone ? 'cone' : 'cube'
    const busy = (bay: Piece) =>
      this.robots.some(
        (other, j) =>
          i !== j &&
          side(i) === side(j) &&
          reflect(other.x, i) < HIGH_X + 2.1 &&
          abs(other.z - shelves[bay === 'cone' ? 0 : 1]) < 0.8,
      )
    const alternative = piece === 'cone' ? 'cube' : 'cone'
    if (!manualOperator && !preferCone && busy(piece) && !busy(alternative)) piece = alternative
    if (!takeCube) piece = 'cone'
    if (!takeCone) piece = 'cube'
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
    if (
      this.time >= c.nextRoute ||
      (c.waypoint &&
        hypot(c.waypoint[0] - b.x, c.waypoint[1] - b.z) < 0.055 &&
        targetDistance > 0.2)
    ) {
      c.nextRoute = this.time + 0.18
      c.waypoint = route(i, this.robots, g)
    }
    const [x, z] = c.waypoint!
    let dx = x - b.x,
      dz = z - b.z
    const distance = hypot(dx, dz)
    // Roll through intermediate turns and brake at the actual goal.
    const turnSpeed = x === g.x && z === g.z ? 0 : 0.8
    const v = Math.max(
      turnSpeed,
      Math.min(b.task === 'stow' ? 4.1 : 2.8, Math.sqrt(8 * distance), distance * 4),
    )
    let vx = (dx * v) / Math.max(0.001, distance),
      vz = (dz * v) / Math.max(0.001, distance)
    const recorded = c.zebra.follow(b, c.waypoint!, this.time, v)
    if (recorded) ({ vx, vz } = recorded)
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
  // Share the target between the coach, wrist and terminal drive controller.
  // A human operator selects the preset and owns release. An open seat can
  // pre-position on approach, but must revalidate at the actual release pose.
  private assist(i: number, driver: DriverInput | undefined, dt: number) {
    const b = this.robots[i],
      c = this.control[i]
    let goal = driver ? undefined : c.goal
    const previous = c.assist
    const tracking = c.aligning
    c.aligning = false
    c.assist = undefined
    if (c.automatic) c.release = false
    if (driver) {
      const requested = c.automatic || (driver.align && b.task === 'stow') ? undefined : b.task
      if (b.held) {
        if (!requested || (c.piece === b.held && requested !== 'stow')) {
          goal = placement(
            b,
            i,
            b.held,
            this.grid(i),
            (id) => this.free(i, id) && !this.reserved(i, id),
            previous,
            requested,
          )
        }
      } else if (c.automatic || requested !== 'stow') {
        goal = pickup(
          b,
          i,
          this.floor,
          previous,
          (piece) =>
            c.automatic ? this.useful(i, piece) : (requested ? c.piece : b.mode) === piece,
          requested,
          c.automatic ? c.dropped : undefined,
        )
      }
      c.assist = goal
    }
    if (!goal || goal.task === 'stow') {
      c.stable = 0
      if (c.automatic) this.arm(i, 'stow', b.held ?? b.mode)
      return
    }
    const distance = hypot(goal.x - b.x, goal.z - b.z)
    const turn = abs(delta(goal.yaw - b.yaw))
    const sameTarget =
      previous?.task === goal.task &&
      previous.id === goal.id &&
      previous.item === goal.item &&
      previous.piece === goal.piece
    const adjustment = driver && align(b, goal, driver, tracking && sameTarget)
    c.aligning = !!adjustment
    if (adjustment) b.alignment = goal.id === undefined ? 'Aligning intake' : 'Aligning to grid'
    if (!c.automatic) return adjustment
    b.mode = goal.piece
    const closing = ((goal.x - b.x) * b.vx + (goal.z - b.z) * b.vz) / Math.max(distance, 0.01)
    const deploy = c.practice
      ? distance < 0.42 && turn < 0.38
      : distance < Math.min(1.35, 0.8 + Math.max(0, closing) * 0.36) && turn < 0.85
    if (!deploy) {
      this.arm(i, 'stow', b.mode)
      c.stable = 0
      return adjustment
    }
    this.arm(i, goal.task, b.mode)
    if (goal.id !== undefined && b.held) {
      const ready =
        b.q === c.end &&
        settled(b, goal, fk(b.q, b.held).x) &&
        (!driver ||
          !!adjustment ||
          (hypot(driver.forward, driver.right) < 0.02 && abs(driver.turn) < 0.02))
      c.stable = ready ? c.stable + dt : 0
      if (ready) b.alignment = 'Hold position · AI operator placing'
      if (c.stable >= (c.practice ? 0.3 : 0.08)) c.release = true
    }
    return adjustment
  }
  changeOwner(i: number, operator: boolean) {
    const c = this.control[i]
    c.zebra.reset()
    c.plan = new DrivePlan()
    c.goal = undefined
    c.assist = undefined
    c.aligning = false
    c.stable = 0
    c.outtaking = false
    c.alignHeld = false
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
    this.outtakes.step(dt, this.robots, this.floor)
    this.feeds.step(this.time, dt, this.floor, () => [
      ...this.loose.pieces(),
      ...this.outtakes.pieces(),
    ])
    const left = duration - this.time
    this.docking.forEach((controller, team) => {
      const members = [0, 1, 2]
        .map((n) => team * 3 + n)
        .filter((i) => {
          const driver = seats[i]?.driver
          if (!driver)
            return (
              left <= returnTime ||
              this.grid(i).full ||
              (seats[i]?.operator === undefined && this.robots[i].placed.length >= practiceTarget)
            )
          return left <= endgame && driver.balance && !driver.lock && !driver.zero
        })
      controller.update(members, this.robots)
    })
    const requests = this.robots.map((b, i) => {
      const seat = seats[i] ?? {}
      b.alignment = undefined
      const c = this.control[i]
      b.mass = weights({ ...defaults, piece: b.held ?? b.mode }, !!b.held).reduce((a, v) => a + v)
      if (seat.driver?.zero) c.heading = b.yaw
      if (this.flights.some((f) => f.i === i && !f.motion)) {
        return seat.driver ? driveRequest(b, i, seat.driver, c.heading) : stop
      }
      b.rollerAngle = undefined
      const team = Math.floor(i / 3)
      const docking = this.docking[team].drive(i, this.robots, this.time, this.tilts[team])
      if (docking || b.docking) {
        c.assist = c.goal = undefined
        c.aligning = false
        c.zebra.reset()
      }
      b.docking = docking?.status
      const pilot = seat.driver || docking ? undefined : this.pilot(i, seat.operator !== undefined)
      c.automatic = seat.operator === undefined
      c.practice = !seat.driver && c.automatic
      const newAlign = !!seat.driver?.align && !c.alignHeld
      c.alignHeld = !!seat.driver?.align
      if (
        c.dropped &&
        (newAlign ||
          (this.floor.includes(c.dropped) && hypot(b.x - c.dropped.x, b.z - c.dropped.z) > 1.8))
      )
        c.dropped = undefined
      const outtaking = !!seat.driver?.drop
      if (outtaking && !c.outtaking) this.release(i, true)
      c.outtaking = outtaking
      if (seat.operator !== undefined) this.operate(i, seat.operator, dt)
      if (outtaking) {
        c.release = false
        c.assist = undefined
        this.arm(i, 'stow', b.mode)
      }
      if (docking) {
        if (c.automatic) {
          c.release = false
          this.arm(i, 'stow', b.held ?? b.mode)
        }
        this.moveArm(i, dt)
        const scale = b.limited ? 0.7 : 1
        const { vx, vz, omega } = docking.cmd
        return { vx: vx * scale, vz: vz * scale, omega: omega * scale }
      }
      const correction = outtaking ? undefined : this.assist(i, seat.driver, dt)
      this.moveArm(i, dt)
      if (pilot) {
        // Unstaffed partners use cautious speeds and wait before extending.
        // Scale requests only. External impulses still act on the full mass.
        const scale = b.limited ? 0.7 : 1
        const speed = scale * (c.practice ? 0.35 : 1)
        return {
          vx: pilot.vx * speed,
          vz: pilot.vz * speed,
          omega: pilot.omega * scale * (c.practice ? 0.6 : 1),
        }
      }
      const cmd = driveRequest(b, i, seat.driver!, c.heading)
      if (correction && seat.driver?.turn) correction.omega = cmd.omega
      return correction ?? cmd
    })
    for (const station of this.chutes) {
      const feed = station.step(dt, (piece, vy, vz) => this.outtakes.missChute(piece, vy, vz))
      if (!feed) continue
      const b = this.robots[feed.index]
      b.rollerAngle = feed.rollerAngle
      b.alignment = 'Receiving cone'
      if (feed.seated) this.collect(feed.index, 'cone')
    }
    const before = this.robots.map(({ x, z, yaw }, i) => {
      const b = this.robots[i]
      const contact = stationContact(b, this.tilts)
      if (contact) requests[i] = stationRequest(requests[i], contact)
      return { x, z, yaw, contact, speed: hypot(b.vx, b.vz) }
    })
    this.world.step(this.robots, requests, dt, (i, j, hit) => {
      this.impact(i, hit.impulse / this.robots[i].mass)
      this.impact(j, hit.impulse / this.robots[j].mass)
    })
    this.tilts = stationTilts(this.robots)
    this.robots.forEach((b, i) => {
      const prior = before[i]
      const contact = stationContact(b, this.tilts)
      b.onStation = !!contact
      // The ramp foot, pivot and landing are distinct transients. Use the
      // incoming speed for the first hit, before the wheels have braked.
      const pivot = contact && prior.contact && contact.end !== prior.contact.end
      if (!!contact === !!prior.contact && !pivot) return
      const speed = Math.max(prior.speed, hypot(b.vx, b.vz))
      if (speed < 0.22 || (b.stationHit && this.time - b.stationHit.time < 0.2)) return
      b.stationHit = { time: this.time, strength: Math.min(1, (pivot ? 0.42 : 0.24) + speed / 5) }
    })
    this.loose.step(dt, this.floor, before, this.robots, this.tilts, (i, strength) => {
      this.robots[i].cubeHit = { time: this.time, strength }
    })
  }
  // Sampling the recording must never advance the crew's decision state.
  frame(updateCoach = true): Frame {
    const tilts = stationTilts(this.robots)
    const pieces: DisplayPiece[] = this.floor.map((p) => ({
      y: terrainHeight(p.x, p.z, tilts),
      roll: 0,
      ...p,
    }))
    pieces.push(
      ...this.loose.pieces(),
      ...this.feeds.pieces(),
      ...this.outtakes.pieces(),
      ...this.misses,
    )
    for (const station of this.chutes) if (station.piece) pieces.push(station.piece)
    for (const [i, grid] of this.grids.entries()) {
      for (const [id, c] of grid.scores) {
        const v = target(c)
        pieces.push(
          this.landed[i].get(id) ?? {
            piece: c.piece,
            x: reflect(v.x, i * 3),
            y: v.rest,
            z: v.z,
            roll: 0,
          },
        )
      }
    }
    for (const f of this.flights) pieces.push(f.pose)
    const scores = this.grids.map((g, i) => {
      let points = g.points
      if (this.time >= duration) {
        const s = stations[i]
        for (const b of this.robots.slice(i * 3, i * 3 + 3)) {
          if (docked(b, s)) points += abs(tilts[i]) <= levelLimit ? 10 : 6
        }
      }
      return points
    })
    // Ignore short stops and crossing traffic when choosing a different
    // scoring column. Recheck the position even on repeated snapshots.
    if (updateCoach)
      this.robots.forEach((b, j) => {
        const nearGrid = abs(dock - reflect(b.x, b.x > center ? 0 : 3)) < 0.91
        this.parkedAt[j] =
          nearGrid && hypot(b.vx, b.vz) < 0.5 ? Math.min(this.time, this.parkedAt[j]) : Infinity
      })
    const coach = this.grids.map((grid, side) => {
      const plans = this.robots.slice(side * 3, side * 3 + 3).map((robot, j) => {
        const { goal, assist, piece, end, plan, practice } = this.control[side * 3 + j]
        const picking = robot.task === 'ground' || robot.task === 'single' || robot.task === 'shelf'
        return {
          robot,
          traffic: practice ? undefined : (z: number) => this.gridTraffic(side * 3 + j, z),
          preferredNode: practice ? undefined : plan.node,
          target: robot.held ? (goal?.id ?? assist?.id) : undefined,
          pickup: picking ? piece : goal?.piece,
          charging: this.time >= duration - returnTime || !!robot.docking,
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
    planPickups(
      this.robots,
      this.control,
      this.floor,
      this.grids,
      coach,
      duration - returnTime - this.time,
    )
    if (updateCoach)
      for (const [i, c] of this.control.entries()) {
        if (c.practice) continue
        const team = Math.floor(i / 3)
        c.plan.review(
          i,
          this.robots,
          coach[team].calls,
          this.grids[team],
          this.floor,
          this.time,
          duration - returnTime - this.time,
          !!c.assist || !!c.goal || ['ground', 'single', 'shelf'].includes(this.robots[i].task),
        )
      }
    return {
      robots: this.robots,
      pieces,
      floorCount: this.floor.length,
      scores,
      coach,
      tilts,
      time: this.time,
    }
  }
}
