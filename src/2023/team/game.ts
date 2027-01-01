import type { RobotSpec } from '../../../shared/robot'
import {
  Simulation,
  type Knock,
  type RigidRobot,
  type SavedSimulation,
} from '../../../shared/physics/rigid'
import { rotate } from '../../../shared/physics/rigid/math'
import { stop, swerve, type Body, type Twist } from '../../../shared/physics'
import type { Point } from '../../../shared/planning'
import { Docking, docked, endgame, returnTime } from './balance'
import { ZebraPilot } from './zebraPilot'
import { homeLane, roomToTurn, route, straight } from './routes'
import { FIELD_CENTER_X as center, FIELD_CENTER_Z, GRID, HIGH_X, stations } from '../fieldLayout'
import { levelLimit } from '../terrain'
import { STEP, clamp, type Piece, type Pose } from '../kinematics'
import { Grid, matches, nodeInfo } from './grid'
import { chargedUp, linkages, stationJoint } from '../pieces'
import { Board, HumanPlayers, preload, stage, standing } from '../pieces/play'
import { carryPose, technique, usualHold } from '../pieces/technique'
import { alliances } from '../pieces/field'
import { lineup } from '../robots/lineup'
import { bit, Operator, type DriverInput } from './controls'
import { Hand, type Sight } from './hand'
import { planPickups } from './nextPiece'
import { coachGrid, nodeZ } from './coach'
import {
  approach,
  canAlign,
  chuteGoal,
  delta,
  dock,
  facing,
  field,
  floorGoal,
  funnel,
  gridGoal,
  gridRun,
  headings,
  levels,
  pickup,
  placement,
  reflect,
  runFor,
  settled,
  shelfGoal,
  shelves,
  side,
  type Goal,
  type Loose,
  type Task,
  onCarpet,
} from './alignment'
import { DrivePlan } from './strategy'
import type { OldPiece } from './recording'
export { side, reflect, dock } from './alignment'
import { stationRequest, stationContact } from './crossing'
import { kit, teamDrive, teamLimits as limits } from './drivetrain'
export { bumperRebound } from './drivetrain'

export const duration = 135
export const practiceTarget = 5
export const names = ['Blue 1', 'Blue 2', 'Blue 3', 'Red 1', 'Red 2', 'Red 3']
const { abs, hypot, cos, sin, PI, min, max } = Math
type Contact = { time: number; strength: number }
export type Robot = Body & {
  /** The robot in this slot, by the ID of its description. */
  design: string
  /** Its driven joints as they are, in the order of the description's poses. */
  joints: number[]
  /** Height of its origin and how it leans. Recordings from before robots could
   *  tip leave these out. */
  y?: number
  pitch?: number
  roll?: number
  /** Carbon's arm in degrees and base, from a recording of version 1. */
  q?: Pose
  task: Task
  mode: Piece
  held: Piece | null
  status: string
  docking?: string
  alignment?: string
  hit?: Contact & { wall?: boolean }
  scrape?: Contact
  stationHit?: Contact
  onStation?: boolean
  /** A loose piece bounced off the bumpers. */
  cubeHit?: Contact
  collectedAt?: number
  scoredAt?: number
  linkedAt?: number
  /** Nodes this robot filled that still hold their piece. */
  placed: number[]
  limited: boolean
  /** How far the first roller has turned, radians. */
  rollerAngle?: number
}
/** A piece where the engine has it. The two arrays are replaced when it moves
 *  and kept while it rests. */
export type FramePiece = {
  id: number
  piece: Piece
  at: readonly [number, number, number]
  turn: readonly [number, number, number, number]
  /** Robot holding it. */
  by?: number
}
export type Frame = {
  robots: Robot[]
  pieces: FramePiece[]
  floorCount?: number
  tilts?: number[]
  scores: number[]
  coach: ReturnType<typeof coachGrid>[]
  time: number
  /** Pieces of a recording made before they had IDs. */
  old?: OldPiece[]
}
export type Crew = { driver?: DriverInput; operator?: number }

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
  /** Grid it scored on, 0 for Blue. */
  side: number
  node: number
  /** ID of the piece, the same from kickoff to the horn. */
  item: number
  release: number
  time: number
  points: number
  piece: Piece
}
/** A piece that left the node it had scored in. */
export type LostPiece = { side: number; node: number; item: number; time: number }

type Shot = { item: number; id: number; piece: Piece; time: number }
type Retreat = {
  heading: number
  x: number
  z: number
  until: number
  wait: number
  /** How far to back out, metres. */
  room: number
}
type Control = {
  zebra: ZebraPilot
  plan: DrivePlan
  op: Operator
  hand: Hand
  /** Design to change to as soon as the hand is empty. */
  next?: RobotSpec
  heading: number
  goal?: Goal
  assist?: Goal
  /** On the last straight run at the goal, and since when. */
  committed: boolean
  /** What the hand is about to come down on. */
  sight?: Sight
  /** The last run failed, so back out for another. */
  again?: boolean
  since: number
  aligning: boolean
  dropped?: number
  outtaking: boolean
  alignHeld: boolean
  automatic: boolean
  practice: boolean
  stable: number
  until: number
  waypoint?: Point
  nextRoute: number
  release: boolean
  stall: number
  escape: number
  /** Closest it has come to where it is going, and when. */
  progress?: { key: string; left: number; time: number }
  /** Which way to back off from a standoff. */
  yield?: { vx: number; vz: number }
  /** The piece in the hand as of the last tick. */
  had?: number
  /** When it took it, until the arm carries it off. */
  took?: number
  /** Where it took a piece from a tray or a chute, until it has room to fold. */
  backOut?: { x: number; z: number; heading: number; since: number }
  /** Counts the crews that have had this robot. */
  crew: number
  /** The driver wants rid of the piece, once the hand points somewhere useful. */
  dropping: boolean
  /** The pilot or the assist steers, rather than the driver's sticks. */
  guided: boolean
  manned: boolean
  /** Since when the wheels have been working on a piece. */
  biting?: number
  blows: { robot: Blow; wall: Blow }
  shot?: Shot
  /** Times the piece in the hand has stayed there when it should have left. */
  wedged?: number
  /** The last node it let go at, and with what. */
  tried?: { id: number; item: number; time: number }
  /** How far the held piece sits from the middle of the hand. */
  trim?: { item: number; task: Task; right: number; out: number }
  /** Backing out after a pickup or a placement. */
  retreat?: Retreat
  /** Things that did not work, and until when to leave them alone. */
  avoid: Map<string, number>
}
const keyOf = (g: Goal) =>
  g.id !== undefined ? `node ${g.id}` : g.item !== undefined ? `item ${g.item}` : g.task + g.piece
const doing: Record<Task, string> = {
  stow: 'Stowing',
  single: 'Single substation',
  high: 'High node',
  mid: 'Mid node',
  hybrid: 'Hybrid',
  shelf: 'Double substation',
  ground: 'Ground intake',
}
const cramped = 'Back up · no room for the arm'
const facesAway = 'Cone faces away · hold align'
const tooClose = 'Back up a little · too close to the piece'
const defaultPlayers = {}
const firmUp = 0.1 // s with a piece in the hand before the arm moves away
const settle = 0.6 // s for the wheels to take hold of a preload, before kickoff
// Pose of each robot at kickoff, in front of these nodes.
const startNodes = [8, 4, 0, 0, 4, 8]

const equipment = { ...chargedUp, linkages, walls: field, portableMath: true }
let empty: SavedSimulation | undefined
/** A field with the staged pieces on it. Building one takes far longer than
 *  copying it, and a server opens rooms while others play. */
function openField() {
  if (!empty) {
    const sim = new Simulation(equipment)
    stage(sim.world)
    for (let t = 0; t < 0.5; t += sim.world.dt) sim.step([])
    empty = sim.save()
    sim.free()
  }
  return new Simulation(equipment, empty)
}

/** One knock against a wall or a robot, added up while the bumper gives way. */
class Blow {
  private began = -1
  private last = -1
  private hardest = 0
  private dv = 0
  private told = true
  /** Takes the speed that contact took off a robot in this tick. Returns how hard the
   *  knock was, m/s, once: when the bumper is pressed in the furthest and the robot has
   *  stopped. Leaning on something is none, however hard the wheels push. */
  feel(now: number, dv: number) {
    if (now - this.last > 0.06) {
      this.began = now
      this.hardest = this.dv = 0
      this.told = false
    }
    this.last = now
    this.dv += dv
    const since = now - this.began
    const over = dv < this.hardest || since > 0.06
    this.hardest = max(this.hardest, dv)
    if (this.told || !over) return 0
    this.told = true
    return this.dv - lean * since
  }
}
const lean = 11 // m/s² that the tyres can push with

export class TeamGame {
  readonly plays: ScoredPiece[] = []
  readonly losses: LostPiece[] = []
  readonly robots: Robot[]
  /** Every piece of the match, from kickoff to the horn. */
  private readonly simulation = openField()
  readonly world = this.simulation.world
  readonly players: HumanPlayers
  readonly boards: Board[]
  grids = [new Grid(), new Grid()]
  /** Pieces a robot could go and get, as of the last tick. */
  floor: Loose[] = []
  time = 0
  private docking = stations.map((_, i) => new Docking(i))
  private parkedAt = names.map(() => Infinity)
  private tilts = [0, 0]
  private ticks = 0
  /** Who last had each piece, and when it left the hand. */
  /** `gave` if the robot let go of it on purpose. */
  private lastHeld = new Map<
    number,
    { robot: number; release: number; crew: number; gave?: boolean }
  >()
  private control: Control[]
  private preloads: (number | undefined)[] = []

  /** One design for each slot. Dispose of the game when it is over. */
  constructor(designs: readonly RobotSpec[] = lineup()) {
    this.robots = designs.map((design, i) => this.setUp(kit(design), i))
    this.control = this.robots.map((b, i) => ({
      zebra: new ZebraPilot(i),
      plan: new DrivePlan(),
      op: new Operator(),
      hand: new Hand(this.world.robots[i], b.mode),
      heading: i < 3 ? PI : 0,
      committed: false,
      since: 0,
      aligning: false,
      crew: 0,
      dropping: false,
      guided: false,
      manned: false,
      outtaking: false,
      alignHeld: false,
      automatic: false,
      practice: false,
      stable: 0,
      until: 0,
      nextRoute: 0,
      release: false,
      stall: 0,
      escape: 0,
      avoid: new Map(),
      blows: { robot: new Blow(), wall: new Blow() },
    }))
    this.players = new HumanPlayers(this.world, defaultPlayers)
    this.boards = alliances.map((name) => new Board(this.world, name))
    this.wait(settle)
    this.robots.forEach((_, i) => this.checkPreload(i))
    this.look()
  }
  /** WebAssembly memory is not garbage collected. Call this when it is over. */
  dispose() {
    this.simulation.free()
  }
  /** Let the wheels and motors settle while everyone stands still. */
  private wait(seconds: number) {
    const { world } = this
    const requests = world.robots.map(() => stop)
    for (let t = 0; t < seconds; t += world.dt) this.simulation.step(requests)
    this.robots.forEach((_, i) => this.follow(i))
  }
  /** Read back where the physics put a robot. */
  private follow(i: number) {
    const b = this.robots[i]
    const { x, z, yaw, vx, vz, omega } = this.simulation.bodies[i]
    const { y = 0, pitch = 0, roll = 0 } = this.world.robots[i].chassis
    Object.assign(b, { x, z, yaw, vx, vz, omega, y, pitch, roll })
  }

  // Robots -----------------------------------------------------------------

  private start(spec: RobotSpec, i: number) {
    const wanted: Piece = i % 3 === 1 ? 'cube' : 'cone'
    const can = (piece: Piece) => levels.some((row) => technique(spec, row, piece))
    const other = wanted === 'cone' ? 'cube' : 'cone'
    const piece = can(wanted) || !can(other) ? wanted : other
    const goal = levels
      .map((_, row) => gridGoal(i, row * 9 + startNodes[i], piece, spec))
      .find(Boolean)
    // Players start against the grid. The others leave room to raise an arm.
    const back = spec.id === 'carbon' ? 0 : gridRun(false) * side(i)
    return {
      piece,
      x: (goal?.x ?? reflect(dock, i)) - back,
      z: nodeZ(startNodes[i]),
      yaw: goal?.yaw ?? (i < 3 ? 0 : PI),
    }
  }
  private setUp(spec: RobotSpec, i: number): Robot {
    const { piece, x, z, yaw } = this.start(spec, i)
    const { world, simulation } = this
    const pose = carryPose(spec, piece)
    const at = { x, z, yaw }
    const rigid = world.robots[i]
      ? simulation.replaceRobot(i, spec, at, pose)
      : simulation.addRobot(spec, at, pose)
    this.preloads[i] = preload(world, rigid, piece, usualHold(spec, piece))
    return {
      ...stop,
      x,
      z,
      yaw,
      design: spec.id,
      half: spec.half,
      mass: spec.mass,
      joints: rigid.joints,
      mode: piece,
      held: piece,
      limited: false,
      task: 'stow',
      status: 'Stowed',
      placed: [],
    }
  }
  /** A preload that would not stay in goes back to the crew. */
  private checkPreload(i: number) {
    const { hand } = this.control[i],
      b = this.robots[i]
    if (!hand.held) {
      if (this.preloads[i] !== undefined) this.world.remove(this.preloads[i]!)
      b.held = null
      return
    }
    this.control[i].had = hand.held.id
  }
  /** Put another robot in a slot. Before kickoff it starts over with its own
   *  preload. During play it waits until the hand is empty. */
  recast(i: number, design: RobotSpec) {
    const spec = kit(design),
      c = this.control[i]
    c.next = undefined
    if (spec.id === this.robots[i].design) return
    if (this.time > 0) {
      c.next = spec
      return
    }
    if (c.had !== undefined) this.world.remove(c.had)
    Object.assign(this.robots[i], this.setUp(spec, i))
    c.hand = new Hand(this.world.robots[i], this.robots[i].mode)
    c.had = undefined
    this.wait(settle)
    this.checkPreload(i)
  }
  private swap(i: number) {
    const b = this.robots[i],
      c = this.control[i],
      spec = c.next!
    c.next = undefined
    const { x, z, yaw } = b
    const rigid = this.simulation.replaceRobot(i, spec, { x, z, yaw })
    c.hand = new Hand(rigid, b.mode)
    b.design = spec.id
    b.half = spec.half
    b.joints = rigid.joints
    c.goal = c.assist = c.retreat = undefined
  }
  /** Set a robot down somewhere at once, for a test or a demonstration. */
  place(i: number, at: { x: number; z: number; yaw: number }, load?: Piece) {
    const b = this.robots[i],
      c = this.control[i]
    const spec = this.world.robots[i].spec
    if (c.had !== undefined) this.world.remove(c.had)
    const rigid = this.simulation.replaceRobot(i, spec, at, load ? carryPose(spec, load) : 'stow')
    Object.assign(b, stop, at, { held: load ?? null, task: 'stow', status: 'Stowed' })
    if (load) {
      preload(this.world, rigid, load, usualHold(spec, load))
      b.mode = load
      this.wait(settle)
    }
    c.hand = new Hand(rigid, b.mode)
    c.had = c.hand.held?.id
    c.goal = c.assist = c.retreat = c.shot = undefined
    c.committed = false
    this.look()
  }
  // The control frame changes when the driver zeroes heading.
  driverHeading(i: number) {
    return this.control[i].heading
  }
  private impact(i: number, dv: number, wall = false) {
    // Coming up against a wall to collect or to place is no bump.
    if (dv < (wall ? 0.5 : 0.32)) return
    const b = this.robots[i]
    // Use the impulse per unit mass, so grazing a wall or being tapped
    // by a lighter chassis feels different from a full-speed head-on hit.
    // At high closing speeds run both motors hard, including head-on
    // robot contacts where the two chassis share the collision impulse.
    const strength = 0.12 + 0.88 * clamp((dv - 0.32) / 4.6, 0, 1)
    if (!b.hit || this.time - b.hit.time > 0.12) b.hit = { time: this.time, strength, wall }
    else if (strength > b.hit.strength) b.hit = { time: b.hit.time, strength, wall }
  }

  // What the crews can see --------------------------------------------------

  /** Pieces lying where a robot could collect them. */
  private look() {
    this.findStrays()
    const scored = new Set(this.boards.flatMap((b) => b.nodes.flatMap((n) => (n ? [n.piece] : []))))
    this.floor = onCarpet(this.world.pieces).filter((p) => !scored.has(p.id))
  }
  /** Which crew may go and get it. A loading lane and a community belong to one
   *  alliance. Everybody plays in the middle. */
  private mayTake(i: number, { x, z }: Loose) {
    const out = x - center
    if (abs(out) < 4) return true
    const loading = z > FIELD_CENTER_Z + 1.3
    const blue = out < 0 === loading
    return blue === i < 3
  }

  private grid(i: number) {
    return this.grids[i < 3 ? 0 : 1]
  }
  private can(i: number, task: Task, piece: Piece) {
    return this.control[i].hand.can(task, piece)
  }
  private arm(i: number, task: Task, piece: Piece, fallen = false) {
    const b = this.robots[i],
      { hand } = this.control[i]
    const before = hand.task
    if (!hand.aim(task, piece, fallen)) {
      b.status = `No ${task === 'single' ? 'chute' : task} for a ${piece}`
      return
    }
    b.task = task
    if (before === task) return
    this.control[i].stable = 0
    b.status = doing[task]
  }
  /** Nodes with a stray piece in the way, as of the last tick. */
  private blocked = [new Set<number>(), new Set<number>()]
  private findStrays() {
    this.blocked.forEach((nodes, team) => {
      nodes.clear()
      for (const { holder, position: p } of this.world.pieces) {
        if (holder !== undefined || reflect(p[0], team * 3) < GRID - 0.1) continue
        const column = Math.round(p[2] / STEP) + 4
        if (column < 0 || column > 8) continue
        const depth = reflect(p[0], team * 3) - GRID
        const row = depth < 0.36 ? 2 : depth < 0.8 ? 1 : 0
        if (p[1] > [0.6, 0.35, -1][row]) nodes.add(row * 9 + column)
      }
    })
  }
  private free(i: number, id: number) {
    if (this.grid(i).scores.has(id)) return false
    if (this.control.some((c, j) => side(j) === side(i) && c.shot?.id === id)) return false
    // A piece stuck in the way without counting still fills the node.
    return !this.blocked[i < 3 ? 0 : 1].has(id)
  }

  // Letting go ----------------------------------------------------------------

  private release(i: number, forceDrop = false) {
    const b = this.robots[i],
      c = this.control[i],
      { hand } = c
    const piece = hand.held
    c.release = false
    if (!piece || hand.exit) return
    const goal = c.assist ?? c.goal
    const row = levels.indexOf(b.task as (typeof levels)[number])
    const placing = !forceDrop && row >= 0
    // Settling is a control policy. Human operators are free to feed
    // while moving and take the consequences at the actual point of exit.
    if (placing && goal?.id !== undefined && (c.automatic || b.alignment)) {
      if (!settled(b, this.trimmed(i, goal))) {
        c.release = !c.automatic
        return
      }
    }
    if (!forceDrop && c.automatic && !placing) return
    hand.release(this.time, forceDrop && !!c.wedged)
    this.lastHeld.set(piece.id, { robot: i, release: this.time, crew: c.crew, gave: true })
    b.alignment = undefined
    if (placing) {
      const kind = piece.kind as Piece
      const id = goal?.id ?? this.nearestNode(i, kind, row, piece.position[2])
      c.tried = { id, item: piece.id, time: this.time }
      if (reflect(piece.position[0], i) > GRID - 0.35)
        c.shot = { item: piece.id, id, piece: kind, time: this.time }
      b.status = 'Placing'
      // A driver decides when to leave.
      if (goal && !c.manned) c.retreat = this.backOff(b, goal, hand.exit!.wait + 0.3)
    } else {
      c.dropped = piece.id
      b.status = 'Dropped'
    }
    c.goal = c.assist = undefined
    c.committed = false
  }
  /** Folded up, the hand points at the sky, and a piece would fall back in. Swing
   *  it out over the bumper first. */
  private drop(i: number) {
    const b = this.robots[i],
      { hand } = this.control[i]
    if (!b.held || hand.exit) {
      this.control[i].dropping = false
      return
    }
    if (b.task === 'stow') this.arm(i, this.can(i, 'hybrid', b.held) ? 'hybrid' : 'ground', b.held)
    // Far enough round is good enough, but in front of the grid it might as well score.
    const [x, y] = hand.mouth
    const docked = abs(reflect(b.x, i) - dock) < 0.12
    if (!hand.ready && (docked || x < b.half || y > 0.35)) return
    this.control[i].dropping = false
    this.release(i, true)
  }
  private nearestNode(i: number, piece: Piece, row: number, z: number) {
    let best = row * 9
    for (let id = row * 9; id < row * 9 + 9; id++)
      if (matches(piece, row, id % 3) && abs(nodeZ(id) - z) < abs(nodeZ(best) - z)) best = id
    return best
  }
  private backOff(b: Robot, { heading }: { heading: number }, wait: number): Retreat {
    const room = Math.cos(heading) * side(this.robots.indexOf(b)) > 0.5 ? 0.5 : 0.36
    const start = this.time + wait
    return { heading, x: b.x, z: b.z, wait: start, until: start + 1.4, room }
  }
  /** Allow for where the piece really sits in the hand, as a crew that watches
   *  it does. Only the place to stop moves. */
  private trimmed(i: number, g: Goal): Goal {
    const c = this.control[i],
      { hand } = c,
      b = this.robots[i]
    const piece = hand.held
    if (!piece || g.id === undefined) return g
    const co = cos(g.heading),
      si = sin(g.heading)
    const same = c.trim?.item === piece.id && c.trim.task === hand.task
    if (!same) c.trim = undefined
    // Look once the arm is up, and not again on the way in. By then the piece may
    // lean on a post, and following it would only push harder.
    if (hand.task === g.task && hand.ready && !c.committed) {
      const pocket = hand.spec.pockets.find((p) => p.piece === piece.kind)
      if (pocket && abs(delta(b.yaw - g.yaw)) < 0.12) {
        const { position, rotation } = hand.rigid.link(pocket.link)
        const seat = rotate(rotation, usualHold(hand.spec, piece.kind as Piece)!)
        const [x, , z] = piece.position
        c.trim = {
          item: piece.id,
          task: hand.task,
          right: clamp((z - b.z) * co - (x - b.x) * si, -0.1, 0.1),
          out: clamp(
            (x - position[0] - seat[0]) * co + (z - position[2] - seat[2]) * si,
            -0.04,
            0.05,
          ),
        }
      }
    }
    if (!c.trim) return g
    const { right, out } = c.trim
    return {
      ...g,
      how: { ...g.how, reach: g.how.snug ? g.how.reach : max(b.half + 0.02, g.how.reach + out) },
      at: { x: g.at.x + right * si, z: g.at.z - right * co },
    }
  }

  // Driving the arm -----------------------------------------------------------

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
  /** What lies ahead of the hand, for deciding when to bring the arm down. */
  private sight(i: number): Sight | undefined {
    const b = this.robots[i],
      { hand, assist, goal, aligning, guided } = this.control[i]
    const free = !aligning && !guided
    const { task, piece, how } = hand
    if (!how) return
    const along = (at: { x: number; z: number }, heading: number) => {
      const c = cos(heading),
        s = sin(heading)
      const dx = at.x - b.x,
        dz = at.z - b.z
      return { gap: dx * c + dz * s, across: dz * c - dx * s, free }
    }
    const heading = b.yaw + (how.rear ? PI : 0)
    const known = [assist, goal].find((g) => g?.task === task && g.piece === piece)
    if (known) {
      // On the way round to the point of a fallen cone, keep the hand up.
      const ahead = !known.oneWay || cos(heading - known.heading) > 0.86
      if (!ahead && !aligning) {
        b.status = facesAway
        return
      }
      if (task === 'ground')
        this.arm(i, task, piece, known.how === technique(hand.spec, 'fallen', piece))
      return ahead ? along(known.at, heading) : undefined
    }
    if (task === 'shelf') return along(shelfGoal(i, piece, hand.spec)!.at, heading)
    if (task === 'single') return along(chuteGoal(i, hand.spec)!.at, heading)
    if (task !== 'ground') return
    let best: Sight | undefined
    for (const item of this.floor) {
      if (item.piece !== piece) continue
      const seen = along(item, heading)
      if (seen.gap < 0.2 || seen.gap > 1.6 || abs(seen.across) > 0.3) continue
      // Down on the wrong end of a fallen cone, the hand would only roll it away.
      if (!facing(item, heading)) {
        b.status = facesAway
        continue
      }
      if (best && best.gap <= seen.gap) continue
      best = { ...seen, fallen: item.point !== undefined }
    }
    if (best && b.status === facesAway) b.status = doing[task]
    if (best && best.gap > how.reach) this.arm(i, 'ground', piece, best.fallen)
    return best
  }
  private moveArm(i: number) {
    const b = this.robots[i],
      c = this.control[i],
      { hand } = c
    if (c.release && !hand.exit) {
      if (!b.held) {
        c.release = false
        this.arm(i, 'stow', b.mode)
      } else if (hand.ready) this.release(i)
    }
    const exiting = !!hand.exit
    c.sight = this.sight(i)
    hand.update(this.time, c.sight, standing(this.boards, this.world, b))
    if (exiting && !hand.exit) {
      b.task = hand.task
      // Only now is the piece on its own.
      if (c.shot) c.shot.time = this.time
    }
    // Apply the team's reduced drive setting to actual overhang, including
    // a loaded wrist returning through the same space after a pickup.
    const past = hand.overhang - b.half
    b.limited = past > (b.limited ? 0.1 : 0.14)
    // Say why an arm stands still, and take that back once it moves.
    if (hand.stuck && !hand.exit) b.status = cramped
    else if (hand.close(this.time)) b.status = tooClose
    else if (b.status === cramped || b.status === tooClose) b.status = doing[b.task]
    if (b.task === 'stow' && b.status === 'Stowing' && hand.ready) b.status = 'Stowed'
  }

  /** After the pieces have moved: what is in each hand now. */
  private feel(i: number) {
    const b = this.robots[i],
      c = this.control[i],
      { hand } = c
    hand.feel(this.time)
    b.joints = hand.rigid.joints
    const [tread] = hand.rigid.treads
    if (tread)
      b.rollerAngle = ((b.rollerAngle ?? 0) + tread / hand.spec.rollers[0].radius / 60) % (20 * PI)
    const piece = hand.held
    b.held = (piece?.kind as Piece | undefined) ?? null
    if (piece?.id === c.had) {
      if (c.took !== undefined && this.time - c.took > firmUp) this.takeAway(i)
      if (c.backOut) this.clearOut(i, c.backOut)
      return
    }
    if (c.had !== undefined && !hand.exit) {
      // Knocked or shaken out. The wheels did not let it go.
      this.lastHeld.set(c.had, { robot: i, release: this.time, crew: c.crew })
      b.status = 'Lost the piece'
      c.committed = false
    }
    c.had = piece?.id
    c.took = piece && this.time
    c.backOut = undefined
    if (!piece) return
    // It never left the hand. Try somewhere else, and if it is wedged in there,
    // spit it out and fetch another.
    const { tried } = c
    const back = tried?.item === piece.id && this.time - tried.time < 3
    if (back) c.avoid.set(`node ${tried.id}`, this.time + 12)
    c.wedged = back ? (c.wedged ?? 0) + 1 : 0
    c.tried = undefined
    if (c.wedged > 1 && c.practice) c.dropping = true
    b.collectedAt = this.time
    c.shot = undefined
  }
  /** Carry a new piece off once the wheels have a firm hold of it. */
  private takeAway(i: number) {
    const b = this.robots[i],
      c = this.control[i]
    c.took = undefined
    if (levels.includes(b.task as (typeof levels)[number])) return
    if (c.hand.crooked) {
      // No good for any node like this. Give it back and take it the right way.
      this.release(i, true)
      b.status = 'Cone was sideways'
      return
    }
    // Folding up right at a tray or a chute would drag the piece into it, unless
    // the hand stays inside the bumper.
    const heading = b.yaw + (c.hand.how?.rear ? PI : 0)
    if (c.hand.how?.snug) {
      if (c.guided) c.retreat = this.backOff(b, { heading }, 0)
      this.arm(i, 'stow', b.held!)
    } else if (b.task === 'shelf' || b.task === 'single') {
      c.backOut = { x: b.x, z: b.z, heading, since: this.time }
      if (c.guided) c.retreat = this.backOff(b, { heading }, 0)
    } else this.arm(i, 'stow', b.held!)
    c.goal = c.assist = undefined
    c.committed = false
    b.alignment = undefined
  }
  /** Fold up once the chassis has made room, or its driver plainly will not. */
  private clearOut(i: number, { x, z, heading, since }: NonNullable<Control['backOut']>) {
    const b = this.robots[i],
      c = this.control[i]
    const out = (x - b.x) * cos(heading) + (z - b.z) * sin(heading)
    if (out < 0.2 && this.time - since < 1.2) return
    c.backOut = undefined
    if (b.held && (b.task === 'shelf' || b.task === 'single')) this.arm(i, 'stow', b.held)
  }

  // Choosing what to do ------------------------------------------------------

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
    const collects = (['ground', 'shelf', 'single'] as const).some((t) => this.can(i, t, piece))
    if (!collects) return false
    for (let id = 0; id < 27; id++) {
      const n = nodeInfo(id)
      if (
        matches(piece, n.row, n.col) &&
        this.can(i, levels[n.row], piece) &&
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
  private shunned(i: number, g: Goal) {
    return (this.control[i].avoid.get(keyOf(g)) ?? 0) > this.time
  }
  // An unoccupied driver steers to a compatible opening or piece. A human
  // operator chooses the height and piece, and always owns the release.
  private goal(i: number, manualOperator: boolean): Goal | undefined {
    const b = this.robots[i],
      c = this.control[i],
      { spec } = c.hand
    const p = b.held ?? b.mode
    const yaw = i < 3 ? 0 : PI
    if (manualOperator && b.task === 'single' && !b.held) return chuteGoal(i, spec)
    if (b.held) {
      const options: Goal[] = []
      for (let id = 0; id < 27; id++) {
        const n = nodeInfo(id)
        if (!matches(p, n.row, n.col) || !this.free(i, id)) continue
        const g = gridGoal(i, id, p, spec)
        if (g && !this.shunned(i, g)) options.push(g)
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
          // A row it seldom gets right is worth less.
          12 * (1 - (g.how.rate ?? 1)) +
          Math.floor(g.id! / 9) * 6 +
          abs(g.z - b.z) +
          1.6 * abs(g.z - bayZ)
        )
      }
      options.sort((a, b) => cost(a) - cost(b))
      return options[0]
    }
    const desired = b.task === 'ground' ? c.hand.piece : p
    const takeCube = manualOperator || this.useful(i, 'cube', true)
    const takeCone = manualOperator || this.useful(i, 'cone', true)
    // Prefer a cone from the inside shelf to a low-value hybrid cube.
    // The preload counts. Change piece when the previous cycles were all one type.
    const scored = b.placed.map((id) => this.grid(i).scores.get(id))
    const preferCone =
      !manualOperator &&
      takeCone &&
      scored.includes('cube') &&
      (!scored.includes('cone') || scored.at(-1) === 'cube')
    const candidates = this.floor
      .filter((f) => (f.piece === 'cube' ? takeCube : takeCone) && f.id !== c.dropped)
      .filter((f) => this.mayTake(i, f) && (!manualOperator || f.piece === desired))
      .filter(
        (f) =>
          !this.control.some(
            (c, j) => j !== i && (c.goal?.item === f.id || c.assist?.item === f.id),
          ),
      )
      .sort((a, d) => hypot(b.x - a.x, b.z - a.z) - hypot(b.x - d.x, b.z - d.z))
    const lying = (only?: Piece) => {
      if (manualOperator && b.task === 'shelf') return
      for (const item of candidates) {
        if (only && item.piece !== only) continue
        // A pile by the divider may have no room behind it for a chassis.
        for (const angle of headings(item, yaw + PI)) {
          const goal = floorGoal(item, angle, spec)
          if (!goal || this.shunned(i, goal)) continue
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
    }
    const near = lying(preferCone ? 'cone' : undefined)
    if (near) return near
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
    const slot = chuteGoal(i, spec)
    const feeds = [
      shelfGoal(i, piece, spec),
      piece === 'cone' && slot && (manualOperator || !this.queued(i, slot)) ? slot : undefined,
      manualOperator ? undefined : shelfGoal(i, piece === 'cone' ? 'cube' : 'cone', spec),
    ]
    const fed = feeds.find(
      (g) => g && !this.shunned(i, g) && (manualOperator || this.useful(i, g.piece)),
    )
    // No cone to be had after all. A cube is better than standing about.
    return fed ?? (preferCone ? lying() : undefined)
  }
  /** Somebody nearer is on the way to the same chute. */
  private queued(i: number, slot: Goal) {
    const away = (r: Robot) => hypot(r.x - slot.x, r.z - slot.z)
    return this.robots.some((other, j) => {
      const { goal, assist } = this.control[j]
      const theirs = i !== j && side(i) === side(j) && (assist ?? goal)?.task === 'single'
      return theirs && away(other) < away(this.robots[i])
    })
  }
  /** The piece of a goal is no longer anywhere near where it was. */
  private gone(g: Goal) {
    if (g.item === undefined) return false
    const p = this.world.get(g.item)
    if (!p || p.holder !== undefined) return true
    // The hand pushes on into it, and takes it along.
    return hypot(p.position[0] - g.at.x, p.position[2] - g.at.z) > 0.4 + (g.how.past ?? 0)
  }
  private stale(i: number, g: Goal | undefined, manualOperator: boolean) {
    const b = this.robots[i],
      c = this.control[i]
    if (!g) return true
    if (g.item !== undefined) {
      // On the way in the hand moves the piece itself. See the attempt through.
      const item = this.floor.find((f) => f.id === g.item)
      const moved = item ? hypot(item.x - g.at.x, item.z - g.at.z) : Infinity
      if (!c.committed) return moved > 0.05
      if (this.gone(g) && c.had !== g.item) return true
    }
    if (g.id !== undefined && (!b.held || !this.free(i, g.id))) return true
    // Two robots at one chute only block each other.
    if (g.task === 'single' && !manualOperator && !c.committed && this.queued(i, g)) return true
    if (g.id === undefined && b.held && c.took === undefined) return true
    return (
      manualOperator &&
      (g.piece !== (b.held ?? (b.task === 'ground' ? c.hand.piece : b.mode)) ||
        (b.task === 'single' && g.task !== 'single') ||
        (b.task === 'shelf' && g.task !== 'shelf') ||
        ((b.task === 'mid' || b.task === 'high') && b.task !== g.task))
    )
  }
  /** Something did not work out. Leave it for a while and do another thing. */
  private giveUp(i: number, g: Goal, seconds: number) {
    const c = this.control[i]
    c.avoid.set(keyOf(g), this.time + seconds)
    c.retreat = this.backOff(this.robots[i], g, 0)
    c.goal = c.assist = undefined
    c.committed = false
    c.until = 0
  }

  // Driving ------------------------------------------------------------------

  private pilot(i: number, manualOperator: boolean): Twist {
    const b = this.robots[i],
      c = this.control[i]
    if (this.stale(i, c.goal, manualOperator) || (this.time > c.until && !c.committed)) {
      const next = this.goal(i, manualOperator)
      if (!next || !c.goal || keyOf(next) !== keyOf(c.goal)) c.committed = false
      c.goal = next
      c.until = this.time + 1.2
      c.nextRoute = 0
    }
    const g = c.goal
    if (!g) return stop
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
    // Drive to the start of the straight run, then line up and go in.
    const back = g.how.reach + runFor(g, gridRun(false))
    const stage = { x: g.at.x - back * cos(g.heading), z: g.at.z - back * sin(g.heading) }
    const targetDistance = hypot(stage.x - b.x, stage.z - b.z)
    if (c.committed || (targetDistance < 0.5 && straight(b, stage))) {
      const trimmed = this.trimmed(i, g)
      const ready = c.hand.task === g.task && c.hand.ready
      const run = approach(b, trimmed, c.committed, ready, false, gridRun(false))
      if (run.committed && !c.committed) c.since = this.time
      if (!run.committed && c.committed && g.item !== undefined) c.until = 0
      c.committed = run.committed
      const waited = this.time - c.since
      // Give it a fair try, then do something else.
      if (c.committed && waited > (g.id === undefined ? 2.6 : 4.5) && !manualOperator) {
        this.giveUp(i, g, g.item === undefined ? 5 : 9)
        return stop
      }
      return run.cmd
    }
    c.stall = targetDistance > 0.19 && hypot(b.vx, b.vz) < 0.26 ? c.stall + 1 / 60 : 0
    if (c.stall > 0.85 + i * 0.08) {
      c.escape = this.time + 0.54
      c.yield = undefined
      c.stall = 0
      c.until = 0
    }
    // Two robots that dodge each other in a lane never stand still, and never get
    // past. When it has got nowhere for a while, one makes way.
    const key = keyOf(g)
    if (c.progress?.key !== key || targetDistance < c.progress.left - 0.3)
      c.progress = { key, left: targetDistance, time: this.time }
    else if (this.time - c.progress.time > 1.8 + 0.7 * (i % 3) + (b.held ? 0.9 : 0)) {
      c.progress = undefined
      c.escape = this.time + 1.1
      c.until = 0
      const near = this.robots
        .filter((other) => other !== b)
        .map((other) => ({
          dx: b.x - other.x,
          dz: b.z - other.z,
          d: hypot(b.x - other.x, b.z - other.z),
        }))
        .sort((p, q) => p.d - q.d)[0]
      c.yield =
        near.d < 2 ? { vx: (1.9 * near.dx) / near.d, vz: (1.9 * near.dz) / near.d } : undefined
    }
    if (this.time < c.escape)
      return c.yield
        ? { ...c.yield, omega: 0 }
        : {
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
      c.waypoint = route(i, this.robots, stage, b.held === 'cone')
    }
    const [x, z] = c.waypoint!
    let dx = x - b.x,
      dz = z - b.z
    const distance = hypot(dx, dz)
    // Roll through intermediate turns and brake at the actual goal.
    const turnSpeed = x === stage.x && z === stage.z ? 0 : 0.8
    const v = max(
      turnSpeed,
      min(b.task === 'stow' ? 4.1 : 2.8, Math.sqrt(8 * distance), distance * 4),
    )
    let vx = (dx * v) / max(0.001, distance),
      vz = (dz * v) / max(0.001, distance)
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
        (targetDistance < 1.4 && hypot(other.x - stage.x, other.z - stage.z) > 1.02) ||
        dx * vx + dz * vz <= 0 ||
        distance < 0.2
      )
        continue
      const push = clamp((1.7 - d) * 2, 0, 1.4)
      const turn = dx * vz - dz * vx >= 0 ? 1 : -1
      vx -= push * (dx + turn * dz)
      vz -= push * (dz - turn * dx)
    }
    const speed = c.practice ? pace : 1
    // In a narrow lane its corners would catch on the sides. Go through square, and
    // turn round where there is room.
    const ahead = 0.4 * speed
    const open = roomToTurn(b, b.x, b.z) && roomToTurn(b, b.x + vx * ahead, b.z + vz * ahead)
    const yaw = open ? g.yaw : Math.round(b.yaw / (PI / 2)) * (PI / 2)
    return {
      vx: vx * speed,
      vz: vz * speed,
      omega: clamp(delta(yaw - b.yaw) * 5, -3, 3) * (c.practice ? 0.75 : 1),
    }
  }
  // Share the target between the coach, wrist and terminal drive controller.
  // A human operator selects the preset and owns release. An open seat can
  // pre-position on approach, but must revalidate at the actual release pose.
  private assist(i: number, driver: DriverInput | undefined, dt: number) {
    const b = this.robots[i],
      c = this.control[i],
      { hand } = c
    let goal = driver ? undefined : c.goal
    const previous = c.assist
    const tracking = c.aligning
    c.aligning = false
    c.assist = undefined
    if (c.automatic) c.release = false
    if (driver) {
      const requested = c.automatic || (driver.align && b.task === 'stow') ? undefined : b.task
      if (b.held) {
        if (!requested || (hand.piece === b.held && requested !== 'stow')) {
          goal = placement(
            b,
            i,
            b.held,
            hand.spec,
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
          hand.spec,
          this.floor,
          previous,
          (piece) =>
            c.automatic ? this.useful(i, piece) : (requested ? hand.piece : b.mode) === piece,
          requested,
          c.automatic ? c.dropped : undefined,
        )
      }
      c.assist = goal
    }
    // A piece moves once the wheels bite, and drops off the list of targets.
    // Finish the pickup that is under way, where it began.
    c.biting = hand.busy ? (c.biting ?? this.time) : undefined
    const biting = c.biting !== undefined && this.time - c.biting < 1.2
    if (
      driver &&
      previous &&
      previous.id === undefined &&
      !b.held &&
      (biting || (c.committed && goal?.item !== previous.item)) &&
      !this.gone(previous)
    )
      c.assist = goal = previous
    if (!goal || goal.task === 'stow') {
      c.stable = 0
      if (driver) c.committed = false
      // Not while the wheels are still pulling a piece in.
      if (c.automatic && (b.held || !biting)) this.arm(i, 'stow', b.held ?? b.mode)
      return
    }
    const trimmed = this.trimmed(i, goal)
    let adjustment: Twist | undefined
    const same = !!previous && keyOf(previous) === keyOf(goal)
    if (driver) {
      if (canAlign(b, goal, driver, tracking && same)) {
        const inPlace = hand.task === goal.task && hand.ready
        // Wait at the start of the run for the arm. A human operator may want to
        // raise it only at the grid.
        const ready = inPlace || (goal.id !== undefined && !c.automatic && hand.task === 'stow')
        if (c.committed && goal.id === undefined && !hand.held && this.time - c.since > 2.6) {
          c.committed = false
          c.again = true
          hand.retry()
        }
        // With the arm on its way up there has to be room for it.
        const rising = goal.id !== undefined && hand.task === goal.task && !hand.ready
        const going = c.committed && same && !rising
        const run = approach(b, trimmed, going, ready, c.again && same)
        if (run.committed && !c.committed) c.since = this.time
        if (run.committed || !same) c.again = false
        c.committed = run.committed
        adjustment = run.cmd
      } else c.committed = false
    }
    c.aligning = !!adjustment
    if (adjustment) b.alignment = goal.id === undefined ? 'Aligning intake' : 'Aligning to grid'
    if (!c.automatic) return adjustment
    b.mode = goal.piece
    const distance = hypot(goal.x - b.x, goal.z - b.z)
    const turn = abs(delta(goal.yaw - b.yaw))
    const closing = ((goal.x - b.x) * b.vx + (goal.z - b.z) * b.vz) / max(distance, 0.01)
    const deploy =
      distance < min(1.35, (c.practice ? 0.75 : 0.9) + max(0, closing) * 0.36) && turn < 0.85
    // A raised arm sweeps whatever stands on the posts. Without a driver to look
    // out for that, raise it only square in front of the node.
    const c1 = cos(goal.heading),
      s1 = sin(goal.heading)
    const aside = abs((goal.at.z - b.z) * c1 - (goal.at.x - b.x) * s1)
    const square = driver || goal.id === undefined || (aside < 0.12 && turn < 0.12)
    if (!deploy || !square) {
      this.arm(i, 'stow', b.mode)
      c.stable = 0
      return adjustment
    }
    // Keep to one way of doing it. A lying cone turns as soon as it is touched.
    this.arm(i, goal.task, b.mode, goal.how === technique(hand.spec, 'fallen', goal.piece))
    if (goal.id !== undefined && b.held) {
      const ready =
        hand.ready &&
        settled(b, trimmed) &&
        (!driver ||
          !!adjustment ||
          // Up against the grid it stands still however hard the driver pushes.
          ((goal.how.snug || hypot(driver.forward, driver.right) < 0.02) &&
            abs(driver.turn) < 0.02))
      c.stable = ready ? c.stable + dt : 0
      if (ready) b.alignment = 'Hold position · AI operator placing'
      if (c.stable >= (c.practice ? 0.2 : 0.08)) c.release = true
    }
    return adjustment
  }
  /** Somebody else takes over the robot and starts from nothing. */
  newCrew(i: number) {
    this.control[i].crew++
    this.robots[i].placed = []
  }
  changeOwner(i: number, operator: boolean) {
    const c = this.control[i]
    c.zebra.reset()
    c.plan = new DrivePlan()
    c.goal = c.assist = c.retreat = undefined
    c.committed = c.aligning = false
    c.stable = 0
    c.outtaking = c.dropping = false
    c.alignHeld = false
    this.robots[i].alignment = undefined
    if (operator) {
      c.op = new Operator()
      c.release = false
    }
  }

  /** What one crew asks of its robot this tick. */
  private command(i: number, seat: Crew, dt: number): Twist {
    const b = this.robots[i],
      c = this.control[i],
      { hand } = c
    b.alignment = undefined
    b.mass = hand.spec.mass + (b.held ? chargedUp.pieces[b.held].mass : 0)
    if (seat.driver?.zero) c.heading = b.yaw
    const team = Math.floor(i / 3)
    const docking = this.docking[team].drive(
      i,
      this.robots,
      this.time,
      this.tilts[team],
      this.floor,
    )
    if (docking || b.docking) {
      c.assist = c.goal = c.retreat = undefined
      c.aligning = c.committed = false
      c.zebra.reset()
    }
    b.docking = docking?.status
    c.automatic = seat.operator === undefined
    c.practice = !seat.driver && c.automatic
    const newAlign = !!seat.driver?.align && !c.alignHeld
    c.alignHeld = !!seat.driver?.align
    if (c.dropped !== undefined) {
      const at = this.world.get(c.dropped)?.position
      if (newAlign || !at || hypot(b.x - at[0], b.z - at[2]) > 1.8) c.dropped = undefined
    }
    const scale = b.limited ? 0.7 : 1
    // Keep still while the wheels push a piece out, then make room.
    const { retreat } = c
    let pilot: Twist | undefined
    const { driver } = seat
    c.manned = !!driver
    c.guided =
      !docking &&
      (!driver ||
        (driver.align &&
          !driver.lock &&
          !driver.drop &&
          hypot(driver.forward, driver.right) < 0.35 &&
          abs(driver.turn) < 0.14))
    if (c.guided && (!driver || retreat)) {
      if (hand.exit && !retreat) pilot = stop
      else if (retreat) {
        const { heading, x, z } = retreat
        const out = (x - b.x) * cos(heading) + (z - b.z) * sin(heading)
        if (this.time > retreat.until || out > retreat.room) c.retreat = undefined
        const go = this.time > retreat.wait ? 0.9 : 0
        pilot = { vx: -go * cos(heading), vz: -go * sin(heading), omega: 0 }
      } else pilot = this.pilot(i, seat.operator !== undefined)
    } else if (!c.guided) c.retreat = undefined
    const outtaking = !!seat.driver?.drop
    if (outtaking && !c.outtaking) c.dropping = !!b.held
    if (c.dropping) this.drop(i)
    c.outtaking = outtaking
    if (seat.operator !== undefined) this.operate(i, seat.operator, dt)
    if (outtaking) {
      c.release = false
      c.assist = undefined
      if (!hand.exit && !c.dropping) this.arm(i, 'stow', b.mode)
    }
    if (docking) {
      if (c.automatic && !hand.exit) {
        c.release = false
        this.arm(i, 'stow', b.held ?? b.mode)
      }
      this.moveArm(i)
      const { vx, vz, omega } = docking.cmd
      return { vx: vx * scale, vz: vz * scale, omega: omega * scale }
    }
    // Leave the arm alone until it has a new piece clear of where it got it.
    const occupied =
      outtaking || c.dropping || hand.exit || c.retreat || c.backOut || c.took !== undefined
    const correction = occupied ? undefined : this.assist(i, seat.driver, dt)
    this.moveArm(i)
    if (pilot) return { vx: pilot.vx * scale, vz: pilot.vz * scale, omega: pilot.omega * scale }
    const cmd = driveRequest(b, i, seat.driver!, c.heading)
    if (correction && seat.driver?.turn) correction.omega = cmd.omega
    if (correction) return this.easeIn(i, correction)
    const slot = b.task === 'single' && !b.held && chuteGoal(i, hand.spec)
    return this.easeIn(i, slot ? funnel(b, slot, cmd) : cmd)
  }
  /** Whoever asks for the arm late would run the piece over. Give it the moment it
   *  needs to come down, by going no faster toward the piece than it can. */
  private easeIn(i: number, cmd: Twist): Twist {
    const { yaw } = this.robots[i],
      { hand, sight } = this.control[i]
    if (hand.parting(this.time)) return { vx: 0, vz: 0, omega: 0 }
    const [c, s] = [cos(yaw), sin(yaw)]
    const over = cmd.vx * c + cmd.vz * s - hand.ease(sight)
    return over > 0 ? { ...cmd, vx: cmd.vx - over * c, vz: cmd.vz - over * s } : cmd
  }

  step(dt: number, seats: readonly Crew[]) {
    dt = min(duration - this.time, dt)
    if (dt <= 0) return
    const { rate } = this.world
    const due = Math.round((this.time + dt) * rate) - Math.round(this.time * rate)
    this.time += dt
    const left = duration - this.time
    this.docking.forEach((controller, team) => {
      const members = [0, 1, 2]
        .map((n) => team * 3 + n)
        .filter((i) => {
          const driver = seats[i]?.driver
          // Nobody drives up a ramp lying on its side.
          if (cos(this.robots[i].pitch ?? 0) * cos(this.robots[i].roll ?? 0) < 0.6) return false
          if (!driver)
            return (
              left <= returnTime ||
              this.grid(i).full ||
              (seats[i]?.operator === undefined && this.robots[i].placed.length >= practiceTarget)
            )
          return left <= endgame && driver.balance && !driver.lock && !driver.zero
        })
      controller.update(members, this.robots)
      controller.watch(this.robots, this.time, left, this.tilts[team])
    })
    this.control.forEach((c, i) => {
      if (c.next && !c.hand.exit && !c.hand.held && c.hand.task === 'stow' && c.hand.ready)
        this.swap(i)
    })
    const requests = this.robots.map((_, i) => this.command(i, seats[i] ?? {}, dt))
    this.askForCones()
    const before = this.robots.map((b, i) => {
      const contact = stationContact(b, this.tilts)
      if (contact) {
        requests[i] = stationRequest(requests[i], contact)
        // The ramp throws the chassis about. A cone only stays in at a walk.
        if (!seats[i]?.driver && b.held === 'cone') {
          const { vx, vz, omega } = requests[i]
          const slow = min(1, 1.3 / max(0.001, hypot(vx, vz)))
          requests[i] = { vx: vx * slow, vz: vz * slow, omega }
        }
      }
      return { contact, speed: hypot(b.vx, b.vz) }
    })
    this.players.step()
    const { world, simulation } = this
    // The physics ticks twice for each frame of the game.
    const knocks: Knock[] = []
    for (let k = 0; k < due; k++) {
      simulation.step(requests)
      knocks.push(...world.knocks)
      world.robots.forEach((robot, i) => this.bump(i, robot))
    }
    this.tilts = alliances.map((name) => world.joints.get(stationJoint(name))!.state.position)
    this.robots.forEach((b, i) => {
      this.follow(i)
      const prior = before[i]
      const contact = stationContact(b, this.tilts)
      b.onStation = !!contact
      // The ramp foot, pivot and landing are distinct transients. Use the
      // incoming speed for the first hit, before the wheels have braked.
      const pivot = contact && prior.contact && contact.end !== prior.contact.end
      if (!!contact === !!prior.contact && !pivot) return
      const speed = max(prior.speed, hypot(b.vx, b.vz))
      if (speed < 0.22 || (b.stationHit && this.time - b.stationHit.time < 0.2)) return
      b.stationHit = { time: this.time, strength: min(1, (pivot ? 0.42 : 0.24) + speed / 5) }
    })
    this.hear(knocks)
    this.robots.forEach((_, i) => this.feel(i))
    // A piece has to lie still for a quarter of a second to count, so there is no
    // hurry to notice. The horn waits for nobody, and a piece that leaves takes its
    // points along at once.
    const look = ++this.ticks % 3 === 0 || this.time >= duration
    if (look || this.boards.some((b) => b.strayed)) this.score()
    this.look()
  }
  /** Turn what the robot ran into this tick into something to feel and hear. */
  private bump(i: number, { clashes }: RigidRobot) {
    const b = this.robots[i],
      { blows } = this.control[i]
    let robot = 0,
      wall = 0,
      slip = 0
    for (const { other, normal, impulse = 0 } of clashes) {
      if (other.type === 'robot' && other.id !== i) robot += impulse
      // The floor and the ramps carry it all the time.
      if (other.type !== 'fixture' || abs(normal[1]) > 0.6) continue
      wall += impulse
      slip = max(slip, abs(b.vz * normal[0] - b.vx * normal[2]))
    }
    const now = this.world.time
    if (robot) this.impact(i, blows.robot.feel(now, robot / b.mass))
    if (!wall) return
    const dv = wall / b.mass
    this.impact(i, blows.wall.feel(now, dv), true)
    const strength = min(1, slip / 3.6) * min(1, Math.sqrt(dv / 0.035))
    if (strength < 0.045) return
    // Keep the strongest sample in this frame for slower network snapshots.
    if (b.scrape?.time !== this.time || strength > b.scrape.strength)
      b.scrape = { time: this.time, strength }
  }
  /** Tell the player at each chute when a cone is wanted, and when the hand is
   *  there to take it. */
  private askForCones() {
    this.robots.forEach((b, i) => {
      const { hand, assist, goal } = this.control[i]
      if (b.task !== 'single' || b.held) return
      const g = chuteGoal(i, hand.spec)
      if (!g || hypot(b.x - g.x, b.z - g.z) > 1.8) return
      const near = this.trimmed(
        i,
        assist?.task === 'single' ? assist : goal?.task === 'single' ? goal : g,
      )
      const gap = near.at.z - b.z,
        across = near.at.x - b.x
      const { reach, past = 0 } = near.how
      const ready =
        hand.ready &&
        gap < reach + 0.03 &&
        gap > reach - past - 0.05 &&
        abs(across) < 0.07 &&
        abs(delta(b.yaw - near.yaw)) < 0.12 &&
        hypot(b.vx, b.vz) < 0.65
      this.players.cone(alliances[i < 3 ? 0 : 1], ready)
    })
  }
  /** Pieces that hit a robot hard enough to notice. */
  private hear(knocks: readonly Knock[]) {
    for (const { piece, other, impulse, fresh } of knocks) {
      if (other.type !== 'robot') continue
      const held = this.world.get(piece)?.holder
      if (held !== undefined) continue
      // The robot that let go of it still gets the credit if it brushes it again.
      if (this.lastHeld.get(piece)?.robot !== other.id)
        this.lastHeld.set(piece, {
          robot: other.id,
          crew: this.control[other.id].crew,
          release: this.lastHeld.get(piece)?.release ?? this.time - 1 / 60,
        })
      if (!fresh || other.link !== 'base' || impulse < 0.03) continue
      // It just put that there itself.
      const own = this.lastHeld.get(piece)!
      if (own.gave && own.robot === other.id && this.time - own.release < 1) continue
      const b = this.robots[other.id]
      const strength = 1 - Math.exp(-impulse / 0.5)
      if (b.cubeHit?.time === this.time && b.cubeHit.strength >= strength) continue
      b.cubeHit = { time: this.time, strength }
    }
  }
  private score() {
    this.boards.forEach((board, team) => {
      const { scored, lost } = board.update()
      const grid = this.grids[team]
      for (const { node, piece } of lost) {
        grid.scores.delete(node)
        this.losses.push({ side: team, node, item: piece, time: this.time })
        for (const b of this.robots) {
          const at = b.placed.indexOf(node)
          if (at >= 0 && side(this.robots.indexOf(b)) === (team ? -1 : 1))
            b.placed = b.placed.filter((_, k) => k !== at)
        }
      }
      for (const { node, piece, kind } of scored) {
        const from = this.lastHeld.get(piece)
        const robot = from?.robot ?? team * 3
        const gain = grid.gain(node)
        this.plays.push({
          robot,
          side: team,
          node,
          item: piece,
          piece: kind,
          release: min(from?.release ?? Infinity, this.time - 1 / 60),
          time: this.time,
          points: gain.total,
        })
        grid.scores.set(node, kind)
        const b = this.robots[robot],
          c = this.control[robot]
        if (c.shot?.item === piece) c.shot = undefined
        if (Math.floor(robot / 3) !== team) continue
        // The tally belongs to the crew that let go of it.
        if (from && from.crew !== c.crew) continue
        if (gain.bonus) b.linkedAt = this.time
        b.placed = [...b.placed, node]
        b.scoredAt = this.time
        if (!b.held) b.status = 'Scored'
      }
    })
    this.robots.forEach((b, i) => {
      const { shot, hand } = this.control[i]
      if (!shot || hand.exit) return
      // Seated pieces score within a second. Anything slower went astray.
      const piece = this.world.get(shot.item)
      const settledDown = piece?.asleep || !piece || piece.position[1] < 0.2
      if (this.time - shot.time < (settledDown ? 1.4 : 3.2)) return
      this.control[i].avoid.set(`node ${shot.id}`, this.time + 6)
      this.control[i].shot = undefined
      if (!b.held) b.status = 'Missed'
    })
  }

  /** Where everything is right now, for drawing between snapshots. */
  poses() {
    return { robots: this.robots, pieces: this.pieces(), tilts: this.tilts, time: this.time }
  }
  private pieces() {
    return this.world.pieces.map(({ id, kind, position, rotation, holder }): FramePiece => ({
      id,
      piece: kind as Piece,
      at: position,
      turn: rotation,
      by: holder,
    }))
  }
  /** Advice is for people, so a few times a second will do, or whenever somebody
   *  changes plans, picks up, lets go or scores. */
  private advise(update: boolean) {
    const plans = this.control.map(({ goal, assist, hand, had, shot, release }) =>
      [goal && keyOf(goal), assist && keyOf(assist), hand.task, had, shot?.id, release].join(),
    )
    const key = [...plans, this.plays.length, this.losses.length].join(' ')
    const last = this.advice
    if (last?.key === key && this.time - last.time < 0.095 && this.time > last.time)
      return last.coach
    const coach = this.grids.map((grid, side) => {
      const plans = this.robots.slice(side * 3, side * 3 + 3).map((robot, j) => {
        const { goal, assist, hand, plan, practice } = this.control[side * 3 + j]
        const picking = robot.task === 'ground' || robot.task === 'single' || robot.task === 'shelf'
        return {
          robot,
          traffic: practice ? undefined : (z: number) => this.gridTraffic(side * 3 + j, z),
          preferredNode: practice ? undefined : plan.node,
          target: robot.held ? (goal?.id ?? assist?.id) : undefined,
          pickup: picking ? hand.piece : goal?.piece,
          charging: this.time >= duration - returnTime || !!robot.docking,
          armPiece: hand.piece,
          extended: hand.ready,
          can: (task: Task, piece: Piece) => hand.can(task, piece),
        }
      })
      const pending = this.control.flatMap(({ shot }, i) =>
        shot && Math.floor(i / 3) === side ? [{ ...shot, i }] : [],
      )
      return coachGrid(grid, plans, pending)
    })
    const specs = this.control.map((c) => c.hand.spec)
    planPickups(
      this.robots,
      this.control,
      specs,
      this.floor,
      this.grids,
      coach,
      duration - returnTime - this.time,
      (i, item) => this.mayTake(i, item),
    )
    if (update)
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
    this.advice = { key, time: this.time, coach }
    return coach
  }
  private advice?: { key: string; time: number; coach: ReturnType<typeof coachGrid>[] }
  // Sampling the recording must never advance the crew's decision state.
  frame(updateCoach = true): Frame {
    const { tilts } = this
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
          nearGrid && hypot(b.vx, b.vz) < 0.5 ? min(this.time, this.parkedAt[j]) : Infinity
      })
    const coach = this.advise(updateCoach)
    return {
      robots: this.robots,
      pieces: this.pieces(),
      floorCount: this.floor.length,
      scores,
      coach,
      tilts,
      time: this.time,
    }
  }
}
// Unstaffed partners cruise at cautious speeds. Scale requests only. External
// impulses still act on the full mass, and lining up has its own slow speeds.
const pace = 0.45
