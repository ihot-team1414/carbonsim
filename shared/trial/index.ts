// One robot, some pieces and a field, run as a repeatable experiment. The start
// and the list of commands are the whole state: the same two always give the
// same run, so it can be rewound, repeated, or tried again on another piece.
import { hypot, length } from '../physics/rigid/math'
import { stop, type Body, type Field as Walls } from '../physics'
import type { Instrument, Instruments } from '../sim/instruments'
import { ScoringSensors, type ScoringSensor, type SavedScoringSensors } from '../game/sensors'
import { Covers, type SavedCovers } from './deformation'
import type { CompressionShape } from '../physics/rigid/compression'
import type { Tolerances } from '../physics/rigid/tolerances'
import type { PieceVariation } from '../physics/rigid/variation'
import {
  otherParty,
  Simulation,
  Track,
  type Contact,
  type Party,
  type Pose,
  type PieceSpec,
  type PieceState,
  type Quat,
  type RigidRobot,
  type SavedSimulation,
  type Field,
  type TrackedPiece,
  type TrackedRobot,
  type Vec3,
} from '../physics/rigid'
import { drivenJoints, wayOut, type RobotSpec } from '../robot'
import { slowRollers, type SlowRoller, type RollerTrace } from './loads'
import { supportReading, type SupportReading, type SupportTrace } from './support'
import { mountReading, mountsFrom, type MountTrace } from './mounts'
import { nearestWheel, type Gap } from './nearest'
import { flightFrame, flightsFrom, type FlightFrame, type ClearAir } from './flights'

export { dropBall, type Drop } from './drop'
export { rollerCsv, type RollerTrace } from './loads'
export { mountCsv, type MountQuantity, type MountTrace } from './mounts'
export { corners, supportCsv, type SupportReading, type SupportTrace } from './support'
export { checkRevision } from './revision'
export { nearestWheel, type Gap } from './nearest'
export { flightCsv, type FlightTrace } from './flights'

/** For a season's own multi-stage passage, such as an inlet, a chute
 * and an optical counter. Observe solved poses only. A checkpoint owns
 * its copy of every pending passage, including pieces waiting inside. */
export type PassageCounter = {
  begin(pieces: readonly Readonly<PieceState>[]): void
  finish(
    pieces: readonly Readonly<PieceState>[],
    count: (id: number, region: string) => void,
    specimen: (id: number) => PieceSpec,
  ): void
  copy(): PassageCounter
}
export type TrialField = {
  physics: Field
  walls: Walls
  sensors?: readonly ScoringSensor[]
  counter?: () => PassageCounter
  /** Exclude spaces such as the interior of a scoring mechanism. */
  clearAir?: ClearAir
}
/** Command logs and slider samples always use 120 ticks per second. */
export const rate = 120
/** Only whole, bounded multiples of the command frequency can preserve
 *  the exact timing of a saved recording. */
export const physicsRates = [rate, 240, 480, 960, 1920] as const
export function isPhysicsRate(value: unknown): value is (typeof physicsRates)[number] {
  return physicsRates.some((hz) => hz === value)
}
export type Placed = {
  /** Physical draw to retain when a piece is moved or pinned. */
  specimen?: number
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
export const wheelModes = ['stop', 'in', 'out', 'run'] as const
export type Wheels = (typeof wheelModes)[number]
export type Command = {
  /** Field velocity, m/s, and turn rate, rad/s. */
  vx: number
  vz: number
  omega: number
  joints: readonly number[]
  /** Synchronize joint arrival when moving a loaded arm. */
  together?: boolean
  /** Share of its speed that the arm may then use, so that a grip can keep up. */
  pace?: number
  wheels: Wheels
  /** One of the robot's wheel programs, or the one it picks by itself. */
  program?: string
  /** Share of full wheel speed. */
  output: number
}
/** Pieces that appear or go at a step, besides those of the start. */
export type Change = { step: number; add?: Placed; remove?: number }
/** A run is independent of the experiment. Repeat it with a different surface,
 * load or drive model without retaining any solver objects. */
export type Run = {
  length: number
  log: { step: number; command: Command }[]
  changes: Change[]
}
/** Author a recording with the same commands used for manual driving.
 * Durations are whole 120 Hz ticks. A new step defaults to a parked chassis
 * and stopped rollers, so a preceding feed never leaks into the next pose. */
export function sequence(robot: RobotSpec, prefix?: Run) {
  const axes = drivenJoints(robot).length
  const run: Run = prefix ? structuredClone(prefix) : { length: 0, log: [], changes: [] }
  function hold(
    ticks: number,
    pose: string | readonly number[],
    options: Partial<Omit<Command, 'joints'>> = {},
  ) {
    if (!Number.isSafeInteger(ticks) || ticks <= 0 || !Number.isSafeInteger(run.length + ticks))
      throw new RangeError('Expected a positive integer duration in ticks')
    if (typeof pose === 'string' && !Object.hasOwn(robot.poses, pose))
      throw new RangeError(`Unknown pose ${pose} on ${robot.name}`)
    const joints = typeof pose === 'string' ? robot.poses[pose] : pose
    const command: Command = {
      ...stop,
      together: true,
      wheels: 'stop',
      output: 1,
      ...options,
      joints: [...joints],
    }
    checkCommand(command, axes)
    run.log.push({ step: run.length, command })
    run.length += ticks
  }
  return { run, hold }
}

export type Experiment = {
  place: TrialField
  robot: RobotSpec
  pieces: Readonly<Record<string, PieceSpec>>
  variation?: PieceVariation
  tolerances?: Tolerances
  /** Integrate the whole system at this frequency. Inputs and edits stay at 120 Hz. */
  physicsRate?: number
  sweptBalls?: boolean
  sweptTreads?: boolean
  reactions?: boolean
}

/** What the solver knew after a step and the poses do not show. */
export type Reading = {
  /** Support at the end of this command frame. supportTrace keeps each physics tick. */
  support?: SupportReading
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
  /** Measured share of full speed, including motor lag and load. */
  asked: readonly number[]
  /** Forces applied by the shafts to the focused piece this tick (N). */
  loads?: readonly number[]
  /** Slowly turning shafts on any piece. Track each pair independently. */
  slow?: readonly SlowRoller[]
}
export type Event =
  | { step: number; type: 'gripped'; piece: number; limit: number }
  | { step: number; type: 'slipped'; piece: number }
  | { step: number; type: 'feeding'; piece: number }
  /** Peak speed during the continuous roller contact at release, m/s. */
  | { step: number; type: 'released'; piece: number; speed: number }
  | { step: number; type: 'struck'; piece: number; by: Party; force: number; limit: number }
  | { step: number; type: 'scored'; piece: number; region: string }
  | { step: number; type: 'lost'; piece: number; region: string }

/** Scores still valid at a replay tick. A ball that bounces out of a
 * contact zone can qualify again. Passage through a gate stays recorded. */
export function scoresAt(events: readonly Event[], step = Infinity) {
  const scores: Extract<Event, { type: 'scored' }>[] = []
  for (const event of events) {
    if (event.step > step) break
    if (event.type === 'scored') scores.push(event)
    if (event.type !== 'lost') continue
    const i = scores.findLastIndex((e) => e.region === event.region && e.piece === event.piece)
    if (i !== -1) scores.splice(i, 1)
  }
  return scores
}

// A piece appears or leaves at the next whole tick. A display time between
// ticks must use the same roster as the track, including its sampled specs.
export const frameAt = (seconds: number) => Math.floor(seconds * rate + 1e-8)
const checkpointEvery = 3 * rate
/** Seconds of history kept for the slider. */
const window = 150
function checkCommand(command: Command, axes: number) {
  const { vx, vz, omega, joints, wheels, output, pace = 1 } = command
  if (
    !(pace > 0 && pace <= 1) ||
    !Number.isFinite(vx) ||
    !Number.isFinite(vz) ||
    !Number.isFinite(omega) ||
    !Number.isFinite(output) ||
    !wheelModes.includes(wheels) ||
    joints.length !== axes
  )
    throw new RangeError('Invalid trial command')
  for (let i = 0; i < axes; i++)
    if (!Number.isFinite(joints[i])) throw new RangeError('Invalid joint command')
}

function copyRun({ length, log, changes }: Run, experiment: Experiment, axes: number) {
  if (!Number.isSafeInteger(length) || length < 0 || (length > 0 && log[0]?.step !== 0))
    throw new RangeError('Expected a run starting at step zero')
  let last = -1
  for (const { step, command } of log) {
    if (!Number.isSafeInteger(step) || step <= last || step >= length)
      throw new RangeError('Command steps must increase within the run')
    checkCommand(command, axes)
    last = step
  }
  for (const { step, add, remove } of changes) {
    if (!Number.isSafeInteger(step) || step < 0 || step > length)
      throw new RangeError('Piece change outside the recorded steps')
    if (add && !Object.hasOwn(experiment.pieces, add.kind))
      throw new RangeError('Unknown piece in recording')
    if (remove !== undefined && !Number.isSafeInteger(remove))
      throw new RangeError('Invalid piece number')
  }
  const copy = structuredClone({ length, log, changes })
  // Keep same-tick removals and additions in their recorded order.
  copy.changes.sort((a, b) => a.step - b.step)
  return copy
}

const same = (a: Command, b: Command) =>
  a.vx === b.vx &&
  a.vz === b.vz &&
  a.omega === b.omega &&
  a.together === b.together &&
  a.pace === b.pace &&
  a.wheels === b.wheels &&
  a.program === b.program &&
  a.output === b.output &&
  a.joints.length === b.joints.length &&
  a.joints.every((v, i) => v === b.joints[i])

type Checkpoint = {
  step: number
  simulation: SavedSimulation
  sensors?: SavedScoringSensors
  counter?: PassageCounter
  covers: SavedCovers
  eventCount: number
  peakRollerForce: number
  mode?: Pick<Command, 'wheels' | 'program' | 'output'>
  release?: { index: number; speed: number }
}

export class Trial {
  step = 0
  readonly events: Event[] = []
  private simulation!: Simulation
  private get world() {
    return this.simulation.world
  }
  private tracks: { from: number; track: Track }[] = []
  private readings: Reading[] = []
  private loads: (readonly number[])[] = []
  private speeds: (readonly number[])[] = []
  private air: (FlightFrame | undefined)[] = []
  private supports: SupportReading[] = []
  private mounts: Float32Array[] = []
  private firstReading = 0
  private readonly substeps: number
  /** Highest total normal load on any one piece in the last control interval, N. */
  peakRollerForce = 0
  private checkpoints: Checkpoint[] = []
  private mode?: Checkpoint['mode']
  private release?: Extract<Event, { type: 'released' }>
  private scored = new Set<number>()
  private readonly sensors?: ScoringSensors
  private counter?: PassageCounter
  private readonly captures: string[]
  private jointHistory: number[][] = []
  private readonly covers = new Covers()
  private shapeHistory: (ReadonlyMap<number, CompressionShape> | undefined)[] = []
  // Removed specimens can still appear when scrubbing through the recording.
  private specHistory: ReadonlyMap<number, PieceSpec>[] = []
  /** Commands by the step they start at, each lasting until the next. */
  log: { step: number; command: Command }[] = []
  changes: Change[] = []
  private nextChange = 0
  private readonly axes: number

  constructor(
    readonly experiment: Experiment,
    readonly start: Start,
    run?: Run,
  ) {
    const hz = experiment.physicsRate === undefined ? rate : experiment.physicsRate
    if (!isPhysicsRate(hz)) throw new RangeError('Invalid trial physics frequency')
    this.substeps = hz / rate
    this.axes = drivenJoints(experiment.robot).length
    const sensors = experiment.place.sensors ?? []
    this.captures = sensors.flatMap((s) => (s.type === 'occupancy' && s.contact ? [s.id] : []))
    if (sensors.length) this.sensors = new ScoringSensors(sensors)
    this.start = structuredClone(start)
    if (run) {
      const copy = copyRun(run, experiment, this.axes)
      this.length = copy.length
      this.log = copy.log
      this.changes = copy.changes
    }
    this.reset()
  }

  get physicsRate() {
    return this.world.rate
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
  /** Sample at step zero and before each live command. A new attempt or
   * rewind needs a fresh bank. Replays use the recorded commands alone. */
  readInstruments<T extends Record<string, Instrument>>(bank: Instruments<T>) {
    return bank.sample(this.world, this.robot)
  }
  get pieces() {
    return this.world.pieces
  }
  get chassis(): Readonly<Body> {
    return this.simulation.bodies[0]
  }

  free() {
    this.simulation.free()
  }

  private build(saved?: Checkpoint) {
    const { place, pieces, variation, tolerances, reactions, sweptBalls, sweptTreads } =
      this.experiment
    this.simulation?.free()
    const { physics, walls } = place
    this.simulation = new Simulation(
      {
        ...physics,
        walls,
        portableMath: true,
        pieces,
        variation,
        tolerances,
        reactions,
        sweptBalls,
        sweptTreads,
        rate: rate * this.substeps,
      },
      saved?.simulation,
    )
  }

  /** Back to the start. Keeps the commands, so the run can be repeated. */
  reset() {
    const { robot } = this.experiment
    this.build()
    this.mode = undefined
    this.step = 0
    this.nextChange = 0
    this.events.length = 0
    this.sensors?.reset()
    this.counter = this.experiment.place.counter?.()
    try {
      const joints = this.start.joints.length
        ? this.start.joints
        : (robot.poses.stow ?? drivenJoints(robot).map((j) => Math.min(j.max, Math.max(j.min, 0))))
      this.simulation.addRobot(robot, this.start.robot, joints)
      for (const { kind, ...launch } of this.start.pieces) this.world.add(kind, launch)
      this.sampleSensors()
    } catch (error) {
      this.free()
      throw error
    }
    this.release = undefined
    this.scored.clear()
    this.checkpoints = []
    this.readings = []
    this.jointHistory = []
    this.shapeHistory = []
    this.specHistory = []
    this.covers.reset(this.world)
    this.loads = []
    this.speeds = []
    this.air = []
    this.supports = []
    this.mounts = []
    this.peakRollerForce = 0
    this.firstReading = 0
    this.tracks = [{ from: 0, track: new Track() }]
    this.record()
    this.checkpoint()
  }

  /** Run one command and discard any later inputs. As in repeat(), the
   * observer sees every solver tick, including between driver frames. */
  advance(command: Command, observe?: (tick: number) => void) {
    checkCommand(command, this.axes)
    this.cut()
    const last = this.log.at(-1)
    if (!last || !same(last.command, command))
      this.log.push({ step: this.step, command: { ...command, joints: [...command.joints] } })
    this.run(command, undefined, observe)
  }
  /** Run one step of the recorded commands. False once they are used up.
   *  Effort runs for each drive substep. Observe runs after each full
   *  physics step, with its absolute tick at physicsRate Hz. */
  repeat(effort?: Parameters<Simulation['step']>[2], observe?: (tick: number) => void) {
    if (this.step >= this.length) return false
    this.run(this.commandAt(this.step)!, effort, observe)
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

  private run(
    command: Command,
    effort?: Parameters<Simulation['step']>[2],
    observe?: (tick: number) => void,
  ) {
    const { robot } = this
    // Reversing the wheels lets go at once, so look before that.
    let holding = robot.held[0]?.id
    let before = robot.grips[0]?.limit ?? 0
    let changed = false
    while (this.changes[this.nextChange]?.step === this.step) {
      const change = this.changes[this.nextChange++]
      changed = true
      if (change.add) {
        const { kind, ...launch } = change.add
        this.world.add(kind, launch)
      }
      if (change.remove !== undefined) this.world.remove(change.remove)
    }
    // Seed a new throw before its first flight interval, even if it clears
    // the entire target in one tick. Never sweep across a teleport.
    // The current frame has already been recorded. An insertion or removal
    // first appears in the next frame, including its effect on a score.
    if (changed) this.sampleSensors(this.step + 1)
    const { wheels, program, output } = command
    const mode = this.mode
    if (mode?.wheels !== wheels || mode.program !== program || mode.output !== output) {
      this.mode = { wheels, program, output }
      if (wheels === 'in') robot.intake(program, output)
      else if (wheels === 'out') robot.eject(output, wayOut(robot.spec, program))
      else if (wheels === 'run' && program && robot.spec.manualStrokes?.includes(program))
        robot.runRollers(program, output)
      else robot.stop()
    }
    robot.aim(command.joints, command.together, command.pace)
    // Latch the command once. The fixtures, sensors and grip all run on
    // physics time, so a brief crossing cannot fall between two input frames.
    const step = this.step + 1
    this.peakRollerForce = 0
    for (let i = 0; i < this.substeps; i++) {
      this.counter?.begin(this.pieces)
      this.simulation.step([command], undefined, effort)
      this.notice(step, holding, before, wheels)
      this.counter?.finish(
        this.pieces,
        (piece, region) => this.events.push({ step, type: 'scored', piece, region }),
        (id) => this.world.pieceSpec(id),
      )
      observe?.(this.step * this.substeps + i + 1)
      if (i + 1 < this.substeps) {
        this.measure()
        holding = robot.held[0]?.id
        before = robot.grips[0]?.limit ?? 0
      }
    }
    this.step = step
    this.length = Math.max(this.length, step)
    this.record()
    if (step % checkpointEvery === 0) this.checkpoint()
  }

  private notice(step: number, holding: number | undefined, limit: number, wheels: Wheels) {
    const now = this.robot.held[0]?.id
    if (now !== undefined && now !== holding)
      this.events.push({ step, type: 'gripped', piece: now, limit: this.robot.grips[0].limit })
    if (holding !== undefined && now !== holding && this.world.get(holding)) {
      // The hardest thing to hit it as it came loose, apart from its own robot.
      let by: Party | undefined,
        force = 0
      for (const knock of this.world.knocks) {
        const strength = knock.impulse * this.world.rate
        const other = otherParty(knock, holding)
        if (!other || other.type === 'robot' || strength < force) continue
        by = other
        force = strength
      }
      if (wheels === 'out') {
        this.release = { step, type: 'released', piece: holding, speed: 0 }
        this.events.push(this.release)
      } else if (
        wheels === 'run' &&
        this.mode?.program &&
        this.robot.spec.manualStrokes?.includes(this.mode.program)
      )
        this.events.push({ step, type: 'feeding', piece: holding })
      else if (by && force > 0.5 * limit)
        this.events.push({ step, type: 'struck', piece: holding, by, force, limit })
      else this.events.push({ step, type: 'slipped', piece: holding })
    }
    const left = this.release
    if (left) {
      // Gravity can add several m/s after the pipe has left the robot.
      // Stop at the first break in contact, even if it bounces back later.
      const driven = this.robot.gripping.some((g) => g.piece === left.piece)
      if (step === left.step || driven) {
        const p = this.world.get(left.piece)
        if (p) left.speed = Math.max(left.speed, length(...p.velocity))
      }
      if (!driven || wheels !== 'out') this.release = undefined
    }
    this.sampleSensors(step)
    if (step % 10) return
    for (const { id } of this.experiment.place.physics.regions ?? [])
      for (const piece of this.world.settled(id))
        if (!this.scored.has(piece)) {
          this.scored.add(piece)
          this.events.push({ step, type: 'scored', piece, region: id })
        }
  }

  private sampleSensors(step = this.step) {
    const { sensors } = this
    if (!sensors) return
    const before = this.captures.map((id) => sensors.occupants(id))
    const arrivals = sensors.sample(this.world)
    this.captures.forEach((region, i) => {
      if (!before[i].length) return
      const occupants = new Set(sensors.occupants(region))
      for (const piece of before[i])
        if (!occupants.has(piece)) this.events.push({ step, type: 'lost', piece, region })
    })
    for (const { piece, sensor } of arrivals)
      this.events.push({ step, type: 'scored', piece, region: sensor })
  }

  /** The piece a person watching would ask about. */
  private focus(gripping: RigidRobot['gripping']) {
    const { robot, pieces } = this
    const held = robot.held[0]
    if (held) return held.id
    if (gripping.length) return gripping.reduce((a, b) => (a.force >= b.force ? a : b)).piece
    let best: number | undefined,
      least = Infinity
    const { spec } = robot
    const hands = spec.rollers.length
      ? [...new Set(spec.rollers.map((r) => r.link))].map((l) => robot.link(l).position)
      : [robot.link('base').position]
    for (const { id, position } of pieces)
      for (const at of hands) {
        const d = length(position[0] - at[0], position[1] - at[1], position[2] - at[2])
        if (d < least) [best, least] = [id, d]
      }
    return best
  }

  private near(id?: number) {
    const state = id === undefined ? undefined : this.world.get(id)
    if (!state) return
    const { robot } = this
    const [x, , z] = robot.link('base').position
    if (hypot(state.position[0] - x, state.position[2] - z) > 2.5) return
    const links = Object.fromEntries(
      ['base', ...robot.spec.joints.map((j) => j.id)].map((l) => [l, robot.link(l)]),
    )
    return nearestWheel(this.world.pieceSpec(state.id), state, robot.spec, links)
  }
  /** The closest a wheel came to the piece in question, back to when one last
   *  touched it, or three seconds. */
  past(time: number): { closest?: Gap; touched: boolean } {
    const now = this.reading(time)
    let best: Gap | undefined
    const from = frameAt(time) - this.firstReading
    for (let i = from; i >= Math.max(0, from - 3 * rate); i -= 2) {
      const reading = this.readings[i]
      if (reading?.piece !== now.piece) break
      // Out of reach has no nearest wheel either, but nothing pressing on it.
      if (!reading.near) return { closest: best, touched: reading.pressed }
      if (!best || reading.near.distance < best.distance) best = reading.near
    }
    return { closest: best, touched: false }
  }

  /** Keep every physics sample for engineering traces. The slider and its
   * checkpoints need just one pose and inspector reading per input frame. */
  private measure() {
    const { world, robot } = this
    this.air.push(flightFrame(world, world.pieces, this.experiment.place.clearAir))
    const shape = this.covers.observe(world)
    const { gripping, treads } = robot
    // A shaft can press several pieces, including ones outside the inspector's focus.
    const loads = new Array<number>(treads.length).fill(0)
    for (const { rollers, force } of gripping) {
      this.peakRollerForce = Math.max(this.peakRollerForce, force)
      for (let i = 0; i < loads.length; i++) loads[i] += rollers[i]
    }
    this.loads.push(Object.freeze(loads))
    this.speeds.push(Object.freeze(treads))
    this.supports.push(supportReading(this.simulation.support(robot.id)))
    if (robot.spec.flex?.length) this.mounts.push(mountReading(robot.deflections))
    return { shape, gripping, treads }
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
        this.jointHistory.splice(0, drop)
        this.shapeHistory.splice(0, drop)
        this.specHistory.splice(0, drop)
        const samples = drop * this.substeps
        this.loads.splice(0, samples)
        this.speeds.splice(0, samples)
        this.air.splice(0, samples)
        this.supports.splice(0, samples)
        this.mounts.splice(0, samples)
        this.firstReading += drop
        this.checkpoints = this.checkpoints.filter((c) => c.step >= this.tracks[0].from)
      }
    }
    current.track.record(world)
    const previous = this.specHistory.at(-1)
    const pieces = world.pieces
    const { shape, gripping, treads } = this.measure()
    this.specHistory.push(
      previous && previous.size === pieces.length && pieces.every(({ id }) => previous.has(id))
        ? previous
        : new Map(pieces.map(({ id }) => [id, world.pieceSpec(id)])),
    )
    this.shapeHistory.push(shape)
    if (this.world.joints.size)
      this.jointHistory.push([...this.world.joints.values()].map((j) => j.state.position))
    const piece = this.focus(gripping)
    const grip = robot.grips.find((g) => g.piece === piece)
    const pressed = gripping.find((g) => g.piece === piece)
    const last = this.readings.at(-1)
    const slow = gripping.length
      ? slowRollers(
          this.step,
          rate,
          last?.slow,
          robot.spec.rollers,
          gripping,
          robot.requestedTreads,
          treads,
        )
      : undefined
    const support = this.supports.at(-1)
    this.readings[this.step - this.firstReading] = {
      ...(support && { support }),
      piece,
      touching: piece === undefined ? [] : world.touching(piece),
      contacts: piece === undefined ? [] : world.contacts(piece),
      grip: grip && { limit: grip.limit, torsion: grip.torsion },
      could:
        !pressed || robot.spec.transport === 'free'
          ? undefined
          : this.step % 6 && last?.loads && last.piece === piece
            ? last.could
            : (robot.grasp(pressed.piece)?.limit ?? 0),
      pressed: !!pressed || !!grip,
      ...(pressed && { loads: Object.freeze(pressed.rollers.slice()) }),
      ...(slow && { slow }),
      near: grip || pressed ? undefined : this.near(piece),
      wheels: this.mode?.wheels ?? 'stop',
      program: this.mode?.program,
      asked: treads.map((tread, i) =>
        robot.spec.rollers[i].speed ? tread / robot.spec.rollers[i].speed : 0,
      ),
    }
  }

  private checkpoint() {
    this.checkpoints.push({
      step: this.step,
      simulation: this.simulation.save(),
      covers: this.covers.save(),
      eventCount: this.events.length,
      peakRollerForce: this.peakRollerForce,
      sensors: this.sensors?.save(),
      counter: this.counter?.copy(),
      mode: this.mode,
      release: this.release && {
        index: this.events.indexOf(this.release),
        speed: this.release.speed,
      },
    })
  }

  /** Put the live state back to a time in the history. */
  rewind(time: number) {
    const goal = Math.min(this.length, Math.max(this.tracks[0].from, frameAt(time)))
    if (goal === this.step) return
    const from = this.checkpoints.findLast((c) => c.step <= goal)
    if (goal < this.step || (from && from.step > this.step)) {
      if (!from) return
      this.build(from)
      this.covers.reset(this.world, from.covers)
      if (from.sensors) this.sensors!.restore(from.sensors)
      this.counter = from.counter?.copy()
      this.mode = from.mode
      this.step = from.step
      this.nextChange = this.changes.findLastIndex((c) => c.step < this.step) + 1
      this.checkpoints = this.checkpoints.filter((c) => c.step <= from.step)
      while (this.tracks.length > 1 && this.tracks.at(-1)!.from > this.step) this.tracks.pop()
      this.tracks.at(-1)!.track.cut(this.time)
      this.readings.length = this.step - this.firstReading + 1
      if (this.world.joints.size) this.jointHistory.length = this.readings.length
      this.shapeHistory.length = this.readings.length
      this.specHistory.length = this.readings.length
      const samples = (this.step - this.firstReading) * this.substeps + 1
      this.loads.length = samples
      this.speeds.length = samples
      this.air.length = samples
      this.supports.length = samples
      if (this.mounts.length) this.mounts.length = samples
      this.peakRollerForce = from.peakRollerForce
      this.events.length = from.eventCount
      const event = from.release && this.events[from.release.index]
      this.release = event?.type === 'released' ? event : undefined
      if (this.release && from.release) this.release.speed = from.release.speed
      const regions = new Set(this.experiment.place.physics.regions?.map((r) => r.id))
      this.scored = new Set(
        this.events.flatMap((e) => (e.type === 'scored' && regions.has(e.region) ? [e.piece] : [])),
      )
    }
    while (this.step < goal && this.repeat());
  }

  /** Put a piece in play now. It joins the recording. */
  add(piece: Placed) {
    this.cut()
    this.changes.push({ step: this.step, add: structuredClone(piece) })
  }
  remove(id: number) {
    this.cut()
    this.changes.push({ step: this.step, remove: id })
  }

  private fixturesAt(step: number): Record<string, Pose> | undefined {
    const { joints } = this.world
    if (!joints.size) return
    const t = Math.max(0, Math.min(this.jointHistory.length - 1, step - this.firstReading))
    const i = Math.floor(t)
    const a = this.jointHistory[i],
      b = this.jointHistory[i + 1] ?? a
    return Object.fromEntries(
      [...joints.values()].flatMap((joint, k) => joint.poses(a[k] + (t - i) * (b[k] - a[k]))),
    )
  }
  sample(time: number): {
    pieces: TrackedPiece[]
    robot: TrackedRobot
    fixtures?: Record<string, Pose>
    specs: ReadonlyMap<number, PieceSpec>
    compression?: ReadonlyMap<number, CompressionShape>
  } {
    const step = time * rate
    const { track } = this.tracks.findLast((t) => t.from <= step + 1e-6) ?? this.tracks[0]
    const frame = frameAt(time)
    const when = Math.max(time, frame * (1 / rate))
    const { pieces, robots } = track.sample(Math.min(when, track.end))
    const index = Math.max(0, Math.min(this.shapeHistory.length - 1, frame - this.firstReading))
    return {
      pieces,
      robot: robots[0],
      fixtures: this.fixturesAt(step),
      specs: this.specHistory[index],
      compression: this.shapeHistory[index],
    }
  }
  reading(time: number): Reading {
    const i = frameAt(time) - this.firstReading
    return this.readings[Math.max(0, Math.min(this.readings.length - 1, i))]
  }

  /** Retained measurements from the start of the slider through the current step.
   *  Only copy the row lists. The immutable rows survive a rewind or a new ending. */
  rollerTrace(): RollerTrace {
    return {
      rate: this.world.rate,
      firstStep: this.firstReading * this.substeps,
      names: this.experiment.robot.rollers.map((roller) => roller.id),
      loads: this.loads.slice(),
      speeds: this.speeds.slice(),
    }
  }

  /** Preserve the same timestamps, history window and branches as the slider. */
  flightTrace() {
    return flightsFrom(this.air, this.firstReading * this.substeps, this.world.rate)
  }

  supportTrace(): SupportTrace {
    return {
      rate: this.world.rate,
      firstStep: this.firstReading * this.substeps,
      samples: this.supports.slice(),
    }
  }

  /** Spring response at the solver clock, including between driver commands. */
  mountTrace(): MountTrace | undefined {
    if (!this.mounts.length) return
    return mountsFrom(
      this.mounts,
      this.robot.deflections.map((d) => d.link),
      this.firstReading * this.substeps,
      this.world.rate,
    )
  }

  /** The present as a start of its own. */
  now(): Start {
    const { x, z, yaw } = this.chassis
    return {
      robot: { x, z, yaw },
      joints: [...this.robot.joints],
      pieces: this.pieces.map(({ id, kind, position, rotation, bend, specimen }) => ({
        kind,
        specimen: specimen ?? id,
        position,
        rotation,
        ...(bend && { bend }),
      })),
    }
  }
  /** Include the drive and moving fixtures even in a trial without pieces.
   * These coordinates live outside the rigid world's mechanism solver. */
  hash() {
    const { x, z, yaw, vx, vz, omega } = this.chassis
    const { y = 0, pitch = 0, roll = 0 } = this.robot.chassis
    const motion = [x, y, z, yaw, pitch, roll, vx, vz, omega]
    for (const link of this.robot.deflections)
      motion.push(...link.displacement, ...link.rotation, ...link.velocity, ...link.spin)
    for (const { state } of this.world.joints.values()) motion.push(state.position, state.velocity)
    const support = this.simulation.support(0)
    motion.push(support.pitchRate, support.rollRate, ...support.velocity)
    return this.world.hash(motion)
  }
}
