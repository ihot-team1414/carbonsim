// One robot, some pieces and a field, run as a repeatable experiment. The start
// and the list of commands are the whole state: the same two always give the
// same run, so it can be rewound, repeated, or tried again on another piece.
import { brace, DriveWorld, stop, type Body } from '../../shared/physics'
import {
  RigidWorld,
  Track,
  type Contact,
  type Party,
  type PieceSpec,
  type Pose,
  type Quat,
  type SavedWorld,
  type TrackedPiece,
  type TrackedRobot,
  type Vec3,
} from '../../shared/physics/rigid'
import { drivenJoints, wayOut, type RobotSpec } from '../../shared/robot'
import type { Place } from './fields'
import { nearestWheel, type Gap } from './nearest'

export const rate = 120
export type Placed = {
  kind: string
  position: Vec3
  rotation: Quat
  velocity?: Vec3
  spin?: Vec3
  /** How it is bent, for a piece that bends. Straight when left out. */
  bend?: readonly number[]
}
export type Start = {
  robot: { x: number; z: number; yaw: number }
  joints: readonly number[]
  pieces: readonly Placed[]
}
export type Wheels = 'stop' | 'in' | 'out'
export type Command = {
  /** Field velocity, m/s, and turn rate, rad/s. */
  vx: number
  vz: number
  omega: number
  joints: readonly number[]
  wheels: Wheels
  /** One of the robot's wheel programs, or the one it picks by itself. */
  program?: string
  /** Share of full wheel speed. */
  output: number
}
/** Pieces that appear or go at a step, besides those of the start. */
export type Change = { step: number; add?: Placed; remove?: number }
export type Experiment = {
  place: Place
  robot: RobotSpec
  pieces: Readonly<Record<string, PieceSpec>>
}

/** What the solver knew after a step and the poses do not show. */
export type Reading = {
  /** The piece in question: the one held, else the one at the wheels. */
  piece?: number
  touching: readonly Party[]
  contacts: readonly Contact[]
  /** Pull and twist the grip can stand, N and N m. */
  grip?: { limit: number; torsion: number }
  /** What it could hold if the wheels stopped now. Sampled now and then. */
  could?: number
  /** A wheel bears on it. */
  pressed: boolean
  /** The nearest wheel, while the piece is within reach and none touches it. */
  near?: Gap
  wheels: Wheels
  /** The wheel program asked for, if any. */
  program?: string
  /** Share of full speed each shaft is asked for and turns at. */
  asked: readonly number[]
}
export type Event =
  | { step: number; type: 'gripped'; piece: number; limit: number }
  | { step: number; type: 'slipped'; piece: number }
  /** With the fastest it went just afterwards, m/s. */
  | { step: number; type: 'released'; piece: number; speed: number }
  | { step: number; type: 'struck'; piece: number; by: Party; force: number; limit: number }
  | { step: number; type: 'scored'; piece: number; region: string }

const checkpointEvery = 3 * rate
/** Seconds of history kept for the slider. */
const window = 150
const fresh = (start: Start, robot: RobotSpec): Body => ({
  ...start.robot,
  ...stop,
  half: robot.half,
  mass: robot.mass,
})
const same = (a: Command, b: Command) =>
  a.vx === b.vx &&
  a.vz === b.vz &&
  a.omega === b.omega &&
  a.wheels === b.wheels &&
  a.program === b.program &&
  a.output === b.output &&
  a.joints.every((v, i) => v === b.joints[i])

type Checkpoint = {
  step: number
  world: SavedWorld
  body: Body
  mode: Pick<Command, 'wheels' | 'program' | 'output'>
  moves?: unknown
}

export class Sim {
  step = 0
  readonly events: Event[] = []
  private world!: RigidWorld
  private drive!: DriveWorld
  private body!: Body
  private tracks: { from: number; track: Track }[] = []
  private readings: Reading[] = []
  private firstReading = 0
  private checkpoints: Checkpoint[] = []
  private mode?: Checkpoint['mode']
  private moves?: unknown
  private scored = new Set<number>()
  /** Commands by the step they start at, each lasting until the next. */
  log: { step: number; command: Command }[] = []
  changes: Change[] = []

  constructor(
    readonly experiment: Experiment,
    readonly start: Start,
  ) {
    this.reset()
  }

  get time() {
    return this.step / rate
  }
  /** Earliest time the slider can go back to. */
  get since() {
    return this.tracks[0].from / rate
  }
  get robot() {
    return this.world.robots[0]
  }
  get pieces() {
    return this.world.pieces
  }
  get chassis(): Readonly<Body> {
    return this.body
  }

  free() {
    this.world.free()
  }

  private build(saved?: SavedWorld) {
    const { place, pieces } = this.experiment
    this.world?.free()
    this.world = new RigidWorld({ ...place.physics, pieces, rate }, saved)
    this.drive = new DriveWorld(place.walls)
  }

  /** Back to the start. Keeps the commands, so the run can be repeated. */
  reset() {
    const { robot } = this.experiment
    this.build()
    this.body = fresh(this.start, robot)
    this.moves = this.mode = undefined
    const joints = this.start.joints.length ? this.start.joints : drivenJoints(robot).map(() => 0)
    this.world.addRobot(robot, this.pose(), joints)
    for (const { kind, ...launch } of this.start.pieces) this.world.add(kind, launch)
    this.step = 0
    this.events.length = 0
    this.scored.clear()
    this.checkpoints = []
    this.readings = []
    this.firstReading = 0
    this.tracks = [{ from: 0, track: new Track() }]
    this.record()
    this.checkpoint()
  }

  private pose() {
    const { x, z, yaw } = this.body
    const ground = this.experiment.place.ground?.(this.body)
    if (ground && ground.moves !== this.moves) {
      this.moves = ground.moves
      for (const { id, pose } of ground.moves) this.world.move(id, pose)
    }
    return ground
      ? { x, z, yaw, y: ground.y, pitch: ground.pitch, roll: ground.roll }
      : { x, z, yaw }
  }

  /** Run one step under a command. Anything recorded for later is dropped. */
  advance(command: Command) {
    this.cut()
    const last = this.log.at(-1)
    if (!last || !same(last.command, command)) this.log.push({ step: this.step, command })
    this.run(command)
  }
  /** Run one step of the recorded commands. False once they are used up. */
  repeat() {
    if (this.step >= this.length) return false
    this.run(this.commandAt(this.step)!)
    return true
  }
  /** Steps in the recorded run. */
  length = 0

  private commandAt(step: number) {
    let low = 0,
      high = this.log.length - 1
    while (low < high) {
      const mid = (low + high + 1) >>> 1
      if (this.log[mid].step <= step) low = mid
      else high = mid - 1
    }
    return this.log[low]?.command
  }
  // Taking over part way through a recording starts a new ending.
  private cut() {
    if (this.step >= this.length) return
    this.log = this.log.filter((entry) => entry.step < this.step)
    this.changes = this.changes.filter((change) => change.step < this.step)
    this.length = this.step
  }

  private run(command: Command) {
    const { robot } = this
    // Reversing the wheels lets go at once, so look before that.
    const holding = robot.held[0]?.id
    const before = robot.grips[0]?.limit ?? 0
    for (const change of this.changes) {
      if (change.step !== this.step) continue
      if (change.add) {
        const { kind, ...launch } = change.add
        this.world.add(kind, launch)
      }
      if (change.remove !== undefined) this.world.remove(change.remove)
    }
    const { wheels, program, output } = command
    const mode = this.mode
    if (mode?.wheels !== wheels || mode.program !== program || mode.output !== output) {
      this.mode = { wheels, program, output }
      if (wheels === 'in') robot.intake(program, output)
      else if (wheels === 'out') robot.eject(output, wayOut(robot.spec, program))
      else robot.stop()
    }
    robot.aim(command.joints)
    this.drive.step([this.body], [command], this.world.dt)
    robot.drive(this.pose())
    this.world.step()
    if (robot.shove) brace(this.body, robot.shove, this.world.dt)
    this.step++
    this.length = Math.max(this.length, this.step)
    this.notice(holding, before, wheels)
    this.record()
    if (this.step % checkpointEvery === 0) this.checkpoint()
  }

  private notice(holding: number | undefined, limit: number, wheels: Wheels) {
    const { step } = this
    const now = this.robot.held[0]?.id
    if (now !== undefined && now !== holding)
      this.events.push({ step, type: 'gripped', piece: now, limit: this.robot.grips[0].limit })
    if (holding !== undefined && now !== holding && this.world.get(holding)) {
      // The hardest thing to hit it as it came loose, apart from its own robot.
      let by: Party | undefined,
        force = 0
      for (const knock of this.world.knocks) {
        const strength = knock.impulse * rate
        if (knock.piece !== holding || knock.other.type === 'robot' || strength < force) continue
        by = knock.other
        force = strength
      }
      if (wheels === 'out') this.events.push({ step, type: 'released', piece: holding, speed: 0 })
      else if (by && force > 0.5 * limit)
        this.events.push({ step, type: 'struck', piece: holding, by, force, limit })
      else this.events.push({ step, type: 'slipped', piece: holding })
    }
    const left = this.events.at(-1)
    if (left?.type === 'released' && step - left.step < 0.25 * rate) {
      const velocity = this.world.get(left.piece)?.velocity ?? [0, 0, 0]
      left.speed = Math.max(left.speed, Math.hypot(...velocity))
    }
    if (step % 10) return
    for (const { id } of this.experiment.place.physics.regions ?? [])
      for (const piece of this.world.settled(id))
        if (!this.scored.has(piece)) {
          this.scored.add(piece)
          this.events.push({ step, type: 'scored', piece, region: id })
        }
  }

  /** The piece a person watching would ask about. */
  private focus() {
    const { robot, pieces } = this
    const held = robot.held[0]
    if (held) return held.id
    const pressed = robot.gripping.sort((a, b) => b.force - a.force)[0]
    if (pressed) return pressed.piece
    let best: number | undefined,
      least = Infinity
    const { spec } = robot
    const hands = spec.rollers.length
      ? [...new Set(spec.rollers.map((r) => r.link))].map((l) => robot.link(l).position)
      : [robot.link('base').position]
    for (const { id, position } of pieces)
      for (const at of hands) {
        const d = Math.hypot(position[0] - at[0], position[1] - at[1], position[2] - at[2])
        if (d < least) [best, least] = [id, d]
      }
    return best
  }

  private near(id?: number) {
    const state = id === undefined ? undefined : this.world.get(id)
    if (!state) return
    const { robot } = this
    const [x, , z] = robot.link('base').position
    if (Math.hypot(state.position[0] - x, state.position[2] - z) > 2.5) return
    const links = Object.fromEntries(
      ['base', ...robot.spec.joints.map((j) => j.id)].map((l) => [l, robot.link(l)]),
    )
    return nearestWheel(this.experiment.pieces[state.kind], state, robot.spec, links)
  }
  /** The closest a wheel came to the piece in question, back to when one last
   *  touched it, or three seconds. */
  past(time: number): { closest?: Gap; touched: boolean } {
    const now = this.reading(time)
    let best: Gap | undefined
    const from = Math.round(time * rate) - this.firstReading
    for (let i = from; i >= Math.max(0, from - 3 * rate); i -= 2) {
      const reading = this.readings[i]
      if (reading?.piece !== now.piece) break
      // Out of reach has no nearest wheel either, but nothing pressing on it.
      if (!reading.near) return { closest: best, touched: reading.pressed }
      if (!best || reading.near.distance < best.distance) best = reading.near
    }
    return { closest: best, touched: false }
  }

  private record() {
    const { robot, world } = this
    let current = this.tracks.at(-1)!
    if (this.step - current.from >= (window * rate) / 2) {
      current = { from: this.step, track: new Track() }
      this.tracks.push(current)
      if (this.tracks.length > 2) {
        this.tracks.shift()
        const drop = this.tracks[0].from - this.firstReading
        this.readings.splice(0, drop)
        this.firstReading += drop
        this.checkpoints = this.checkpoints.filter((c) => c.step >= this.tracks[0].from)
      }
    }
    current.track.record(world)
    const piece = this.focus()
    const grip = robot.grips.find((g) => g.piece === piece)
    const pressed = piece !== undefined && robot.gripping.some((g) => g.piece === piece)
    const last = this.readings.at(-1)
    this.readings[this.step - this.firstReading] = {
      piece,
      touching: piece === undefined ? [] : world.touching(piece),
      contacts: piece === undefined ? [] : world.contacts(piece),
      grip: grip && { limit: grip.limit, torsion: grip.torsion },
      could: !pressed ? undefined : this.step % 6 ? last?.could : (robot.grasp(piece!)?.limit ?? 0),
      pressed: pressed || !!grip,
      near: grip || pressed ? undefined : this.near(piece),
      wheels: this.mode?.wheels ?? 'stop',
      program: this.mode?.program,
      asked: robot.treads.map((tread, i) => tread / robot.spec.rollers[i].speed),
    }
  }

  private checkpoint() {
    this.checkpoints.push({
      step: this.step,
      world: this.world.save(),
      body: { ...this.body },
      mode: this.mode!,
      moves: this.moves,
    })
  }

  /** Put the live state back to a time in the history. */
  rewind(time: number) {
    const goal = Math.round(Math.min(this.length, Math.max(this.tracks[0].from, time * rate)))
    if (goal === this.step) return
    const from = this.checkpoints.findLast((c) => c.step <= goal)
    if (goal < this.step || (from && from.step > this.step)) {
      if (!from) return
      this.build(from.world)
      this.body = { ...from.body }
      this.mode = from.mode
      this.moves = from.moves
      this.step = from.step
      this.checkpoints = this.checkpoints.filter((c) => c.step <= from.step)
      while (this.tracks.length > 1 && this.tracks.at(-1)!.from > this.step) this.tracks.pop()
      this.tracks.at(-1)!.track.cut(this.time)
      this.readings.length = this.step - this.firstReading + 1
      while (this.events.length && this.events.at(-1)!.step > this.step) this.events.pop()
      this.scored = new Set(this.events.flatMap((e) => (e.type === 'scored' ? [e.piece] : [])))
    }
    while (this.step < goal && this.repeat());
  }

  /** Put a piece in play now. It joins the recording. */
  add(piece: Placed) {
    this.cut()
    this.changes.push({ step: this.step, add: piece })
  }
  remove(id: number) {
    this.cut()
    this.changes.push({ step: this.step, remove: id })
  }

  sample(time: number): { pieces: TrackedPiece[]; robot: TrackedRobot } {
    const step = time * rate
    const { track } = this.tracks.findLast((t) => t.from <= step + 1e-6) ?? this.tracks[0]
    const { pieces, robots } = track.sample(Math.min(time, track.end))
    return { pieces, robot: robots[0] }
  }
  reading(time: number): Reading {
    const i = Math.round(time * rate) - this.firstReading
    return this.readings[Math.max(0, Math.min(this.readings.length - 1, i))]
  }

  /** The present as a start of its own. */
  now(): Start {
    const { x, z, yaw } = this.body
    return {
      robot: { x, z, yaw },
      joints: [...this.robot.joints],
      pieces: this.pieces.map(({ kind, position, rotation, bend }) => ({
        kind,
        position,
        rotation,
        ...(bend && { bend }),
      })),
    }
  }
  /** Digest of everything visible, to compare two runs. */
  hash() {
    return this.world.hash()
  }
}

export const linkPoses = (robot: TrackedRobot): Readonly<Record<string, Pose>> => robot.links
