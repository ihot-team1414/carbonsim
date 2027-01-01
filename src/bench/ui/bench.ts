// Runs the page: input, the clock, the simulation and the picture. React shows
// what the stores publish and calls the methods. Nothing here renders markup.
import { defaultLimits } from '../../../shared/physics'
import { loadPhysics, type Vec3 } from '../../../shared/physics/rigid'
import { drivenJoints, type RobotSpec } from '../../../shared/robot'
import { SoloPad } from '../../../shared/ui/gamepad'
import { store } from '../../../shared/ui/store'
import { FrameRate } from '../../../shared/view/camera'
import { explain, measure, openingNear, type Facts, type Opening, type Verdict } from '../explain'
import {
  fieldOf,
  places,
  localField,
  type FieldId,
  type FieldChoice,
  type ImportedPlace,
} from '../fields'
import { experiment } from '../experiment'
import { inspectFrame, type FlightSelection, type FlightInspection } from '../flight'
import { prototypeTrial } from '../../../shared/trial/prototype'
import { loadFiles, releaseRobotFile, type Loaded } from '../renderer/loadRobot'
import { invent, seasonPieces, startingDraft, type BaseId, type Draft, type Piece } from '../pieces'
import { inHand, landing, layOf, startAt, type Lay } from '../placing'
import { restHeight } from '../../../shared/physics/rigid'
import { trialSetup } from '../trials'
import { comparison, floorPose, restPose, robots, sameDesign, type Robot } from '../robots'
import {
  createScene,
  type BenchScene,
  type Label,
  type FlightPath,
  type View,
} from '../renderer/scene'
import {
  describe,
  fromFragment,
  longest,
  maxFieldBytes,
  maxSetupBytes,
  type Sample,
  freshSeed,
  pairedSample,
  trialSample,
  querySample,
  freshRigSample,
  restore,
  toFragment,
  type Run,
  type Setup,
} from '../setup'
import {
  checkRevision,
  frameAt,
  rate,
  scoresAt,
  Trial as Sim,
  type Command,
  type Placed,
  type Start,
  type Wheels,
} from '../../../shared/trial'

function startingSpot({ place, start }: Setup) {
  const { x, z, yaw } = start.robot
  const spots = fieldOf(place).spots
  return (
    Object.keys(spots).find(
      (key) => spots[key].x === x && spots[key].z === z && spots[key].yaw === yaw,
    ) ?? Object.keys(spots)[0]
  )
}

export type Tool = {
  how: 'place' | 'drop' | 'throw'
  lay: Lay
  /** Height above its resting place, m. */
  height: number
}
export type Config = {
  robot: Robot
  piece: Piece
  place: FieldChoice
  local?: ImportedPlace
  sample?: Sample
  spot: string
  robots: readonly Robot[]
  pieces: readonly Piece[]
  pose: string
  joints: readonly number[]
  wheels: Wheels
  program?: string
  output: number
  speed: number
  playing: boolean
  view: View
  forces: boolean
  shapes: boolean
  /** Set while clicks on the carpet put pieces down. */
  tool?: Tool
  busy: string
  message: string
  /** Joint the spare stick moves. */
  joint: number
}
export type Display = {
  time: number
  length: number
  since: number
  /** Repeating a recorded run instead of driving a new one. */
  replaying: boolean
  verdict: Verdict
  facts?: Facts
  specimen?: { id: number; mass: number; size: number; flex: number; tilt: number }
  score?: string
  scoreCount: number
  flight?: FlightInspection
  piece: string
  /** The opening between two shafts that the piece meets, and its own least
   *  thickness, m. */
  opening?: Opening
  thickness: number
  fps: string
  pieces: number
}

export const speeds = [1, 0.5, 0.25, 0.1] as const
const idleVerdict: Verdict = { title: '', reason: '', tone: 'plain' }
const quantum = (v: number) => Math.round(v * 100) / 100
const storageKey = 'bench.pieces'
function remembered(): Piece[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    const setup = restore({ v: 1, robot: 'carbon', place: 'empty', invented: saved })
    return typeof setup === 'string' ? [] : setup.invented
  } catch {
    return []
  }
}
/** A piece in the middle of a sentence, after `the`. */
const spoken = ({ id, name, invented }: Piece) =>
  invented ? 'piece' : id === 'note' ? name : name.toLowerCase()
/** Thinnest way through a piece, m. */
function thickness({ draft }: Piece) {
  const { width, height, depth } = draft.size
  return Math.min(width, height, draft.base === 'cone' ? 45.6 * (width / 212.7) : depth) / 1000
}

export class Bench {
  readonly config
  readonly display = store<Display>({
    time: 0,
    length: 0,
    since: 0,
    replaying: false,
    verdict: idleVerdict,
    scoreCount: 0,
    piece: '',
    thickness: 0,
    fps: '',
    pieces: 0,
  })
  readonly labels = store<readonly Label[]>([])
  readonly paths = store<readonly FlightPath[]>([])
  private selection?: FlightSelection
  private inspection?: FlightInspection
  private sim!: Sim
  private scene!: BenchScene
  private start!: Start
  /** Time shown, when it is not the present. */
  private cursor?: number
  /** Part of a step that has not been simulated yet, in steps. */
  private rest = 0
  /** Steps since anything last moved. */
  private calm = 0
  private suspended = false
  private keys = new Set<string>()
  private pad = new SoloPad()
  readonly touch = { x: 0, y: 0, turn: 0 }
  private replaying = false
  private last = 0
  private shown = { title: '', since: 0, verdict: idleVerdict }
  private published = 0
  private stale = true
  private fps = new FrameRate()

  private constructor(setup: Setup) {
    const { robot, piece, place, invented } = setup
    const mine = new Map(remembered().map((p) => [p.id, p]))
    for (const p of invented) mine.set(p.id, p)
    const pieces = [...seasonPieces, ...mine.values()]
    this.config = store<Config>({
      robot,
      piece: pieces.find((p) => p.id === piece) ?? pieces[0],
      place,
      sample: setup.sample,
      local: typeof place === 'string' ? undefined : place,
      spot: startingSpot(setup),
      robots: robot.loaded ? [...robots.values(), robot] : [...robots.values()],
      pieces,
      pose: setup.pose,
      joints: setup.start.joints,
      wheels: 'stop',
      output: 1,
      speed: 1,
      playing: true,
      view: 'Robot',
      forces: true,
      shapes: false,
      busy: '',
      message: '',
      joint: 0,
    })
    this.start = setup.start
  }

  /** Open the setup in the address, or a Note in front of Carbon. */
  static async open(host: HTMLElement) {
    const [, scene] = await Promise.all([loadPhysics(), createScene(host)])
    let setup: Setup | undefined
    let message = ''
    try {
      const value = await fromFragment(location.hash)
      const found = value === undefined ? undefined : restore(value)
      if (typeof found === 'string') message = found
      else setup = found
    } catch {
      message = 'That link is damaged. Ask for it again, or for the file.'
    }
    const query = new URLSearchParams(location.search)
    const trial =
      query.get('trial') ??
      (location.protocol === 'file:' && !location.search && !location.hash ? 'atoll-l4' : null)
    if (!setup) {
      if (trial) {
        // Recorded trials carry their own specimen. Unrecorded examples
        // still draw fresh hardware when opened without a requested seed.
        setup = trialSetup(trial, null)
        if (!setup) message = 'This trial is unavailable. Choose one from Trials.'
      }
      setup ??= Bench.fallback(query)
      try {
        setup.sample = querySample(query, setup.sample)
        if (setup.robot.physicsRate && setup.sample.physicsRate === undefined)
          setup.sample.physicsRate = setup.robot.physicsRate
      } catch (error) {
        setup.sample = trialSample()
        message = (error as Error).message
      }
    }
    const bench = new Bench(setup)
    if (message) bench.patch({ message })
    await bench.attach(scene, setup?.run)
    return bench
  }
  async showTrial(id: string) {
    const { robot, sample } = this.config.read()
    const setup = trialSetup(id, freshRigSample(sample ?? trialSample()))
    if (!setup) return
    if (comparison(setup.robot)?.robot === robot) setup.robot = robot
    await this.apply(setup)
  }
  private static fallback(query: URLSearchParams): Setup {
    const robot = robots.get(query.get('robot') ?? '') ?? robots.get('carbon')!
    const requested =
      query.get('piece') ?? (comparison(robot) || robot.spec.handles.coral ? 'coral' : undefined)
    const piece = seasonPieces.find((p) => p.id === requested) ?? seasonPieces[0]
    const asked = query.get('field') as FieldId
    const place = Object.hasOwn(places, asked ?? '') ? asked : 'empty'
    const pose = restPose(robot.spec)
    const [spot] = Object.values(fieldOf(place).spots)
    const start = startAt(fieldOf(place), spot, robot.spec, robot.spec.poses[pose], piece)
    return { robot, piece: piece.id, place, invented: [], start, pose }
  }

  private async attach(scene: BenchScene, run?: Run) {
    this.scene = scene
    const { robot, place, pieces } = this.config.read()
    scene.setCatalog(new Map(pieces.map((p) => [p.id, p])))
    if (!(await scene.setSetup(place, robot))) return
    this.rebuild(run)
    this.picture(0)
    await scene.prepare()
    this.listen()
    requestAnimationFrame(this.frame)
    if (run) this.repeat()
  }

  private patch(change: Partial<Config>) {
    this.config.publish({ ...this.config.read(), ...change })
  }

  // The experiment ---------------------------------------------------------

  private rebuild(run?: Run, prepared?: Sim) {
    const { robot, place, pieces, sample } = this.config.read()
    const next = prepared ?? new Sim(experiment(place, robot.spec, pieces, sample), this.start, run)
    this.sim?.free()
    this.sim = next
    this.selection = undefined
    this.calm = 0
    this.cursor = undefined
    this.rest = 0
    this.replaying = false
    this.shown = { title: '', since: 0, verdict: idleVerdict }
    this.stale = true
    this.mark()
  }
  private get run(): Run | undefined {
    const { log, changes, length } = this.sim
    return length ? { log, changes, length } : undefined
  }
  /** Nothing has happened yet, so changes belong to the start. */
  private get untouched() {
    return this.sim.length === 0
  }

  private begin(change: Partial<Config> = {}) {
    let sample = this.config.read().sample ?? trialSample()
    if (change.robot) {
      sample = freshRigSample(sample)
      if (change.robot.physicsRate && sample.physicsRate === undefined)
        sample.physicsRate = change.robot.physicsRate
    }
    this.patch({
      sample,
      ...change,
    })
    const { robot, place, spot, piece } = this.config.read()
    const pose = restPose(robot.spec)
    const joints = robot.spec.poses[pose] ?? drivenJoints(robot.spec).map((j) => j.min)
    const spots = fieldOf(place).spots
    this.start = startAt(
      fieldOf(place),
      spots[spot] ?? Object.values(spots)[0],
      robot.spec,
      joints,
      piece,
    )
    // Step back from the hand to see what is new.
    const view = this.config.read().view === 'Intake' ? 'Robot' : this.config.read().view
    this.patch({
      pose,
      joints,
      wheels: 'stop',
      program: undefined,
      playing: true,
      tool: undefined,
      view,
    })
    this.scene.setView(view)
    this.scene.preview()
    this.rebuild()
  }

  async setRobot(robot: Robot) {
    this.patch({ busy: robot.spec.name, message: '' })
    try {
      if (!(await this.scene.setRobot(robot))) return
      this.begin({ robot, busy: '' })
    } catch (error) {
      this.patch({ message: `${robot.spec.name} could not be drawn. ${(error as Error).message}` })
    }
    this.patch({ busy: '' })
  }
  setPiece(piece: Piece) {
    // Swap the piece in place, so the same start tries the next one.
    this.begin({ piece })
  }
  async setPlace(place: FieldChoice, spot = Object.keys(fieldOf(place).spots)[0]) {
    const same = place === this.config.read().place
    if (!same) this.patch({ busy: fieldOf(place).name, message: '' })
    try {
      if (!(await this.scene.setPlace(place))) return
    } catch (error) {
      this.patch({ busy: '', message: `The field did not load. ${(error as Error).message}` })
      return
    }
    this.begin({ place, spot, busy: '' })
  }

  /** Retest the recorded inputs against another physical specimen. */
  resample(
    mode: Sample['mode'],
    seed = freshSeed(),
    sweptTreads = this.config.read().sample?.sweptTreads,
    physicsRate = this.config.read().sample?.physicsRate,
  ) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
      throw new RangeError('Choose a seed between 0 and 4294967295.')
    const run = this.run
    const { robot, place, pieces } = this.config.read()
    const sample: Sample = { ...this.config.read().sample, mode, seed }
    if (physicsRate !== undefined && (physicsRate !== rate || robot.physicsRate))
      sample.physicsRate = physicsRate
    else delete sample.physicsRate
    if (sweptTreads) sample.sweptTreads = true
    else delete sample.sweptTreads
    const next = new Sim(experiment(place, robot.spec, pieces, sample), this.start, run)
    this.patch({
      sample,
      playing: true,
      tool: undefined,
      wheels: 'stop',
      program: undefined,
      ...this.initial(),
    })
    this.rebuild(run, next)
    if (run) this.replaying = true
  }

  async loadField(file: File) {
    try {
      if (file.size > maxFieldBytes) throw new Error('Choose a field package under 64 MiB.')
      const place = localField(JSON.parse(await file.text()))
      const { robot, piece, sample } = this.config.read()
      const pose = restPose(robot.spec)
      const joints = robot.spec.poses[pose] ?? drivenJoints(robot.spec).map((j) => j.min)
      const start = startAt(place, Object.values(place.spots)[0], robot.spec, joints, piece)
      return await this.apply({
        robot,
        piece: piece.id,
        place,
        pose,
        start,
        invented: [],
        sample: sample ?? trialSample(),
      })
    } catch (error) {
      this.patch({ message: 'The field did not load. ' + (error as Error).message })
      return false
    }
  }

  async prototype(spec: RobotSpec, test: boolean): Promise<void> {
    const { pieces, sample, place: current, spot } = this.config.read()
    const piece = pieces.find((p) => p.id === spec.pockets[0]?.piece)
    if (!piece) throw new Error('This setup needs the piece used to design the intake.')
    const robot: Robot = {
      id: 'local-' + spec.id,
      spec,
      from: 'Kickoff',
      look: spec.appearance ?? 'shapes',
      loaded: true,
    }
    const place = test ? 'empty' : current
    const field = fieldOf(place)
    const plan = test
      ? prototypeTrial(spec)
      : {
          start: startAt(
            field,
            field.spots[spot] ?? Object.values(field.spots)[0],
            spec,
            spec.poses.stow,
            piece,
          ),
        }
    const applied = await this.apply(
      {
        robot,
        piece: piece.id,
        place,
        pose: test ? 'floor' : 'stow',
        invented: [],
        sample: sample ?? trialSample(),
        ...plan,
      },
      'revision',
    )
    if (!applied) throw new Error(this.config.read().message || 'The setup changed while loading.')
  }

  // Invented pieces --------------------------------------------------------

  /** A copy of a piece to edit, or a plain shape to begin with. */
  makePiece(from: Piece) {
    const { pieces } = this.config.read()
    const id = 'mine-' + Date.now().toString(36)
    const taken = new Set(pieces.map((p) => p.name))
    let n = 1
    while (taken.has(`My piece ${n}`)) n++
    const piece = invent(id, { ...structuredClone(from.draft), name: `My piece ${n}` })
    this.keep([...pieces, piece])
    this.setPiece(piece)
  }
  reshape(base: BaseId) {
    const { piece } = this.config.read()
    this.edit(startingDraft(base, piece.name))
  }
  /** Change a piece. The same run plays again up to now with the new one. */
  edit(draft: Draft) {
    const { piece: old, pieces, playing } = this.config.read()
    const piece = invent(old.id, draft)
    this.keep(pieces.map((p) => (p.id === piece.id ? piece : p)))
    this.patch({ piece })
    // Keep what stood on the carpet standing on it.
    const settle = (p: Placed): Placed => {
      if (p.kind !== piece.id) return p
      const [x, y, z] = p.position
      const was = restHeight(old.spec, p.rotation)
      const settled = {
        ...p,
        position: [x, y - was + restHeight(piece.spec, p.rotation), z] as Vec3,
      }
      if (p.bend?.length !== (piece.spec.bends ? 3 * piece.spec.body.length : 0))
        delete settled.bend
      return settled
    }
    this.start = { ...this.start, pieces: this.start.pieces.map(settle) }
    const time = this.sim.time
    const run = this.run
    if (run) run.changes = run.changes.map((c) => (c.add ? { ...c, add: settle(c.add) } : c))
    this.rebuild(run)
    // Longer runs would stall the slider. Leave those for Repeat.
    if (run && time < 12) this.sim.rewind(time)
    this.patch({ playing: playing && (!run || time < 12) })
  }
  removePiece(piece: Piece) {
    const { pieces, piece: current } = this.config.read()
    this.keep(pieces.filter((p) => p !== piece))
    if (current === piece) this.setPiece(seasonPieces[0])
    else this.begin()
  }
  private keep(pieces: readonly Piece[]) {
    this.patch({ pieces })
    this.scene.setCatalog(new Map(pieces.map((p) => [p.id, p])))
    try {
      const mine = pieces.filter((p) => p.invented).map((p) => [p.id, p.draft])
      localStorage.setItem(storageKey, JSON.stringify(mine))
    } catch {
      /* Private windows keep them until the page closes. */
    }
  }

  // Robots from this computer ----------------------------------------------

  /** A live recording can grow while the renderer prepares the new CAD. */
  private revision(next: Robot): Setup {
    const setup = this.setup
    if (!setup.run) throw new Error('Choose a recorded run first.')
    checkRevision(setup.robot.spec, next.spec, setup.start, setup.run)
    const run = structuredClone(setup.run)
    const pose = Object.hasOwn(next.spec.poses, setup.pose) ? setup.pose : ''
    const sample = pairedSample(setup.sample, setup.robot.spec, next.spec)
    return { ...setup, robot: next, run, pose, sample }
  }

  async compareRobot() {
    const other = comparison(this.config.read().robot)
    if (!other) return false
    try {
      return await this.apply(this.revision(other.robot), 'revision')
    } catch (error) {
      this.patch({ message: (error as Error).message })
      return false
    }
  }

  async load(files: readonly File[], replay = false): Promise<Loaded> {
    const experiment = this.sim
    const loaded = await loadFiles(files)
    if (loaded.robot) {
      const next = loaded.robot
      if (replay) {
        let setup: Setup
        try {
          if (experiment !== this.sim) throw new Error('Choose a recorded run first.')
          setup = this.revision(next)
        } catch (error) {
          releaseRobotFile(next.spec)
          return { problems: [(error as Error).message], notes: loaded.notes }
        }
        await this.apply(setup, 'revision')
      } else await this.setRobot(next)
      const { robots: list, robot } = this.config.read()
      if (robot !== next) {
        releaseRobotFile(next.spec)
        return {
          problems: [this.config.read().message || 'Robot selection changed.'],
          notes: loaded.notes,
        }
      }
      if (replay) return loaded // apply already installed the new design
      const previous = list.find((r) => r.id === next.id)
      this.patch({ robots: [...list.filter((r) => r.id !== next.id), next] })
      if (previous?.loaded) releaseRobotFile(previous.spec)
    }
    return loaded
  }

  // Commands ---------------------------------------------------------------

  /** Take over from a replay with whatever it was doing. */
  private take() {
    this.selection = undefined
    if (this.cursor !== undefined) {
      this.sim.rewind(this.cursor)
      this.cursor = undefined
    }
    this.replaying = false
    if (!this.config.read().playing) this.patch({ playing: true })
    this.stale = true
  }
  setPose(pose: string) {
    const { robot } = this.config.read()
    this.take()
    this.patch({ pose, joints: robot.spec.poses[pose] })
  }
  /** Next or previous pose in the robot's own order. */
  stepPose(by: number) {
    const { robot, pose } = this.config.read()
    const names = Object.keys(robot.spec.poses)
    if (!names.length) return
    const at = names.indexOf(pose)
    this.setPose(names[(at + by + names.length) % names.length])
  }
  setJoint(index: number, value: number) {
    const { joints } = this.config.read()
    this.take()
    this.patch({ pose: '', joints: joints.map((v, i) => (i === index ? value : v)), joint: index })
  }
  setWheels(wheels: Wheels, program = this.config.read().program) {
    if (
      wheels !== 'run' &&
      program &&
      this.config.read().robot.spec.manualStrokes?.includes(program)
    )
      program = undefined
    if (this.config.read().wheels === wheels && this.config.read().program === program) return
    this.take()
    this.patch({ wheels, program })
  }
  setOutput(output: number) {
    this.patch({ output })
  }
  setProgram(program?: string) {
    if (this.config.read().wheels === 'run') this.setWheels('stop')
    this.patch({ program })
  }

  rollerTrace() {
    return this.sim.rollerTrace()
  }

  supportTrace() {
    return this.sim.supportTrace()
  }

  mountTrace() {
    return this.sim.mountTrace()
  }

  flightTrace() {
    return this.sim.flightTrace()
  }

  inspectFlight(selection: FlightSelection, time: number) {
    this.selection = selection
    this.seek(time)
  }

  closeFlight() {
    this.selection = undefined
    this.stale = true
  }

  /** Inspect a separate experiment without changing the current run or its playback state. */
  suspend(on: boolean) {
    this.suspended = on
    this.keys.clear()
    this.last = 0
  }
  play(on = !this.config.read().playing) {
    if (on) this.selection = undefined
    if (on && this.cursor !== undefined) {
      this.sim.rewind(this.cursor)
      this.cursor = undefined
    }
    // Pressing play part way through a recording carries on with it.
    if (on && this.sim.step < this.sim.length) this.replaying = true
    this.patch({ playing: on, tool: undefined })
    this.scene.preview()
    this.stale = true
  }
  setSpeed(speed: number) {
    this.patch({ speed })
  }
  /** One step of 1/120 s, forward or back. */
  nudge(by: 1 | -1) {
    this.patch({ playing: false })
    const time = (this.cursor ?? this.sim.time) + by / rate
    if (time > this.sim.time + 1e-6) {
      this.cursor = undefined
      if (!this.sim.repeat()) this.sim.advance(this.command(0, 0, 0))
    } else this.cursor = Math.max(this.sim.since, time)
    this.adopt()
    this.stale = true
  }
  /** Look at another moment without changing the run. */
  seek(time: number) {
    this.patch({ playing: false })
    if (this.selection) time = Math.round(time * rate) / rate
    if (time > this.sim.time) {
      this.sim.rewind(time)
      this.cursor = undefined
    } else this.cursor = Math.max(this.sim.since, time)
    this.adopt()
    this.stale = true
  }
  reset() {
    const { pose, joints } = this.initial()
    this.rebuild()
    this.patch({ pose, joints, wheels: 'stop', program: undefined, playing: true })
  }
  /** Run the same commands again from the same start. */
  repeat() {
    const run = this.run
    if (!run) return
    this.selection = undefined
    this.sim.reset()
    this.cursor = undefined
    this.rest = 0
    this.replaying = true
    this.shown = { title: '', since: 0, verdict: idleVerdict }
    this.patch({ playing: true, tool: undefined })
    this.stale = true
  }
  /** Begin every later run from this moment. */
  keepAsStart() {
    if (this.cursor !== undefined) this.sim.rewind(this.cursor)
    this.start = this.sim.now()
    this.rebuild()
    this.patch({ joints: this.start.joints, wheels: 'stop', playing: true })
  }
  private initial() {
    const { robot } = this.config.read()
    const { joints } = this.start
    const pose =
      Object.entries(robot.spec.poses).find(([, q]) =>
        q.every((v, i) => Math.abs(v - joints[i]) < 1e-3),
      )?.[0] ?? ''
    return { pose, joints }
  }

  // Pieces in play ----------------------------------------------------------

  setTool(tool?: Tool) {
    this.patch({ tool })
    if (!tool) this.scene.preview()
  }
  private put(piece: Placed) {
    if (this.untouched) {
      this.start = { ...this.start, pieces: [...this.start.pieces, piece] }
      this.rebuild()
      return
    }
    if (this.cursor !== undefined) this.sim.rewind(this.cursor)
    this.cursor = undefined
    this.replaying = false
    this.sim.add(piece)
    this.patch({ playing: true })
    this.stale = true
  }
  /** Straight into the wheels, to try a grip or a release by itself. */
  putInHand() {
    if (this.cursor !== undefined) this.take()
    const { robot, piece, joints } = this.config.read()
    const { x, z, yaw } = this.untouched ? this.start.robot : this.sim.chassis
    const now = this.untouched ? this.start.joints : this.sim.robot.joints
    const placed = inHand(robot.spec, { x, z, yaw }, now.length ? now : joints, piece)
    if (!placed) return
    if (this.untouched) {
      // The hand is where the piece should start from, not a second one.
      const bodies = this.sim.pieces
      // Move one piece without clearing the rest of a loaded field.
      const starts = [...this.start.pieces]
      const i = starts.findIndex((p) => p.kind === piece.id)
      if (i < 0) starts.push(placed)
      else starts[i] = { ...placed, specimen: bodies[i].specimen ?? bodies[i].id }
      this.start = { ...this.start, pieces: starts }
      this.rebuild()
    } else this.put(placed)
  }
  feed(id: string) {
    const { place, piece } = this.config.read()
    const feeder = fieldOf(place).physics.feeders?.find((f) => f.id === id)
    if (!feeder) return
    const { at, rotation = [0, 0, 0, 1], velocity, spin } = feeder
    this.put({ kind: piece.id, position: at, rotation, velocity, spin })
  }
  clearPieces() {
    if (this.untouched) {
      this.start = { ...this.start, pieces: [] }
      this.rebuild()
      return
    }
    this.take()
    for (const { id } of this.sim.pieces) this.sim.remove(id)
  }

  // Views and sharing -------------------------------------------------------

  setView(view: View) {
    this.patch({ view })
    this.scene.setView(view)
    this.stale = true
  }
  setForces(forces: boolean) {
    this.patch({ forces })
    this.scene.showForces(forces)
  }
  setShapes(shapes: boolean) {
    this.patch({ shapes })
    this.scene.showShapes(shapes)
  }
  setInset(inset: Parameters<BenchScene['setInset']>[0]) {
    this.scene.setInset(inset)
  }
  zoom(factor: number) {
    this.scene.zoom(factor)
  }
  dismiss() {
    this.patch({ message: '' })
  }

  private get setup(): Setup {
    const { robot, piece, place, pieces, sample } = this.config.read()
    const { pose } = this.initial()
    return {
      robot,
      piece: piece.id,
      place,
      sample,
      invented: pieces.filter((p) => p.invented),
      start: this.start,
      pose,
      run: this.run,
    }
  }
  /** A link to this setup. A long run is left out, since chat apps cut it. */
  async link() {
    const setup = this.setup
    const mesh = typeof setup.place !== 'string' && !!setup.place.package.mesh
    let fragment = await toFragment(describe(setup, true))
    const whole = fragment.length <= longest
    if (!whole) fragment = await toFragment(describe({ ...setup, run: undefined }, true))
    if (fragment.length > longest)
      throw new Error('This setup is too large for a link. Save a file to keep the field and run.')
    const url = new URL(location.href)
    url.search = ''
    url.hash = fragment
    return { url: url.href, whole, run: !!setup.run, mesh }
  }
  file() {
    const { robot, piece } = this.config.read()
    const text = JSON.stringify(describe(this.setup))
    const name = `${robot.spec.name} ${piece.name}.bench.json`.replace(/[^\w .-]/g, '')
    const file = new File([text], name, { type: 'application/json' })
    if (file.size > maxSetupBytes)
      throw new Error(
        'This setup exceeds 72 MiB. Save a smaller field mesh or shorten the recording.',
      )
    return file
  }
  async openFile(file: File): Promise<string> {
    if (file.size > maxSetupBytes) return 'That file is too large to be a setup.'
    let value: unknown
    try {
      value = JSON.parse(await file.text())
    } catch {
      return 'That file is not a bench setup.'
    }
    const setup = restore(value)
    if (typeof setup === 'string') return setup
    return (await this.apply(setup))
      ? ''
      : this.config.read().message || 'The setup changed while loading.'
  }
  private async apply(setup: Setup, source: 'recording' | 'revision' = 'recording') {
    const { pieces, robots: list } = this.config.read()
    const all = new Map([...pieces, ...setup.invented].map((p) => [p.id, p]))
    this.patch({ busy: setup.robot.spec.name, message: '' })
    // A shared description may be a different revision of a local design.
    // Only retain the mesh when its full set of links and mounts still agrees.
    const previous = list.find((r) => r.id === setup.robot.id)
    const next =
      source === 'recording' && previous && sameDesign(previous, setup.robot)
        ? previous
        : setup.robot
    let candidate: Sim | undefined
    try {
      candidate = new Sim(
        experiment(setup.place, next.spec, [...all.values()], setup.sample),
        setup.start,
        setup.run,
      )
      if (!(await this.scene.setSetup(setup.place, next))) {
        candidate.free()
        return false
      }
    } catch (error) {
      candidate?.free()
      this.patch({ busy: '', message: `The setup did not load. ${(error as Error).message}` })
      return false
    }
    this.keep([...all.values()])
    if (previous?.loaded && previous !== next) releaseRobotFile(previous.spec)
    this.start = setup.start
    this.patch({
      robot: next,
      robots: previous === next ? list : [...list.filter((r) => r.id !== next.id), next],
      piece: all.get(setup.piece) ?? seasonPieces[0],
      place: setup.place,
      sample: setup.sample,
      ...(typeof setup.place !== 'string' && { local: setup.place }),
      playing: true,
      spot: startingSpot(setup),
      pose: setup.pose,
      program: undefined,
      joints: setup.start.joints,
      wheels: 'stop',
      busy: '',
      tool: undefined,
    })
    this.rebuild(setup.run, candidate)
    this.scene.setView(this.config.read().view)
    if (setup.run) this.replaying = true
    return true
  }

  // Input ------------------------------------------------------------------

  private listen() {
    const { canvas } = this.scene
    addEventListener('keydown', this.down)
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code)
      if (this.suspended) return
      if (e.code === 'KeyV' && this.config.read().wheels === 'out') this.setWheels('stop')
    })
    addEventListener('blur', () => this.keys.clear())
    canvas.addEventListener('pointerdown', this.press, { capture: true })
    canvas.addEventListener('pointermove', this.drag)
    canvas.addEventListener('pointerup', this.lift)
    canvas.addEventListener('pointercancel', () => (this.grab = undefined))
    canvas.addEventListener('pointerleave', () => {
      if (!this.grab) this.scene.preview()
    })
  }
  private down = (e: KeyboardEvent) => {
    if (this.suspended || e.ctrlKey || e.metaKey || e.altKey) return
    const target = e.target as HTMLElement
    const typing = target.matches('input:not([type=checkbox]), textarea, select')
    if (typing) return
    const slider = target.matches('[role=slider]')
    const focused = target.matches('button:focus-visible, summary:focus-visible, a:focus-visible')
    if (/^(Key[WASDQE]|Shift(Left|Right))$/.test(e.code)) {
      this.keys.add(e.code)
      return
    }
    if ((slider && e.code.startsWith('Arrow')) || (focused && /Space|Enter/.test(e.code))) return
    if (e.repeat && !e.code.startsWith('Arrow')) return
    const { wheels, view } = this.config.read()
    const actions: Record<string, () => void> = {
      Space: () => this.play(),
      KeyF: () => this.setWheels(wheels === 'in' ? 'stop' : 'in', undefined),
      KeyV: () => this.setWheels('out', undefined),
      KeyR: () => (e.shiftKey ? this.repeat() : this.reset()),
      ArrowRight: () => this.nudge(1),
      ArrowLeft: () => this.nudge(-1),
      ArrowUp: () => this.stepPose(-1),
      ArrowDown: () => this.stepPose(1),
      KeyH: () => this.setView(view),
      KeyI: () => this.setView(view === 'Intake' ? 'Robot' : 'Intake'),
      KeyX: () => this.setShapes(!this.config.read().shapes),
      Escape: () => this.setTool(),
    }
    const action = actions[e.code]
    if (!action) return
    e.preventDefault()
    action()
  }

  private grab?: { x: number; y: number; at: Vec3; moved: boolean; id?: number; throwing: boolean }
  /** Pose of a new piece at a point, turned and thrown by how far it is dragged. */
  private launch(at: Vec3, drag?: Vec3): Placed {
    const { piece, tool } = this.config.read()
    const { how, lay, height } = tool ?? { how: 'place', lay: 'flat', height: 0 }
    const dx = drag ? drag[0] - at[0] : 0,
      dz = drag ? drag[2] - at[2] : 0
    const far = Math.hypot(dx, dz)
    const { x, z, yaw } = this.untouched ? this.start.robot : this.sim.chassis
    const heading =
      far > 0.04 ? Math.atan2(dz, dx) : how === 'throw' ? Math.atan2(z - at[2], x - at[0]) : yaw
    const rotation = layOf(lay, heading)
    const up = how === 'place' ? 0 : height
    const placed: Placed = {
      kind: piece.id,
      position: [at[0], restHeight(piece.spec, rotation) + up + 0.0005, at[2]],
      rotation,
    }
    if (how !== 'throw') return placed
    // Pull back a metre for 4 m/s. A plain click tosses it at the robot.
    const speed = far > 0.04 ? Math.min(12, 4 * far) : 3
    const c = Math.cos(heading),
      s = Math.sin(heading)
    return { ...placed, velocity: [0.95 * speed * c, 0.3 * speed, 0.95 * speed * s] }
  }
  private press = (e: PointerEvent) => {
    if (e.button || !e.isPrimary) return
    const { tool } = this.config.read()
    const at = this.scene.floorAt(e.clientX, e.clientY)
    if (tool) {
      if (!at) return
      this.grab = { x: e.clientX, y: e.clientY, at, moved: false, throwing: tool.how === 'throw' }
    } else {
      const id = this.scene.pieceAt(e.clientX, e.clientY)
      if (id === undefined || !at) return
      this.grab = { x: e.clientX, y: e.clientY, at, moved: false, id, throwing: false }
    }
    this.scene.controls.enabled = false
    this.scene.canvas.setPointerCapture(e.pointerId)
  }
  private drag = (e: PointerEvent) => {
    const { tool, piece } = this.config.read()
    const { grab, scene } = this
    const at = scene.floorAt(e.clientX, e.clientY)
    if (!grab) {
      if (!tool) {
        if (e.pointerType === 'mouse' && !e.buttons)
          scene.canvas.style.cursor =
            scene.pieceAt(e.clientX, e.clientY) === undefined ? '' : 'move'
        return
      }
      scene.canvas.style.cursor = 'crosshair'
      if (at && e.pointerType === 'mouse') scene.preview(piece.id, this.launch(at))
      return
    }
    if (Math.hypot(e.clientX - grab.x, e.clientY - grab.y) > 5) grab.moved = true
    if (!at || !grab.moved) return
    if (grab.id === undefined) scene.preview(piece.id, this.launch(grab.at, at))
    else {
      const roster =
        this.cursor === undefined ? this.sim.pieces : this.sim.sample(this.cursor).pieces
      const found = roster.find((p) => p.id === grab.id)
      if (found) scene.preview(found.kind, this.moved(found.kind, found.rotation, at))
    }
  }
  private moved(kind: string, rotation: Placed['rotation'], at: Vec3): Placed {
    const { pieces } = this.config.read()
    const { spec } = pieces.find((p) => p.id === kind)!
    return { kind, rotation, position: [at[0], restHeight(spec, rotation) + 0.0005, at[2]] }
  }
  private lift = (e: PointerEvent) => {
    const { grab, scene } = this
    this.grab = undefined
    scene.controls.enabled = true
    if (!grab) return
    const at = scene.floorAt(e.clientX, e.clientY)
    scene.preview()
    if (grab.id === undefined) {
      this.put(this.launch(grab.at, grab.moved ? at : undefined))
      return
    }
    if (!grab.moved || !at) return
    if (this.cursor !== undefined) this.take()
    const index = this.sim.pieces.findIndex((p) => p.id === grab.id)
    const found = this.sim.pieces[index]
    if (!found) return
    const next = this.moved(found.kind, found.rotation, at)
    next.specimen = found.specimen ?? found.id
    if (this.untouched) {
      this.start = { ...this.start, pieces: this.start.pieces.with(index, next) }
      this.rebuild()
    } else {
      this.sim.remove(found.id)
      this.put(next)
    }
  }

  private command(vx: number, vz: number, omega: number): Command {
    const { joints, wheels, program, output } = this.config.read()
    return { vx, vz, omega, joints, wheels, program, output }
  }
  /** Read every device once a frame. */
  private input(seconds: number) {
    const pad = this.pad.poll(true)
    const held = (code: string) => Number(this.keys.has(code))
    const fine = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.pad.down(6)
    const lock = this.pad.down(4)
    const forward = held('KeyW') - held('KeyS'),
      right = held('KeyD') - held('KeyA'),
      turn = held('KeyE') - held('KeyQ')
    // Keys have no in between, so they run at the pace of a careful pickup.
    const limits = this.config.read().robot.spec.drivetrain?.limits
    const top = fine ? 0.4 : forward || right ? 1.6 : (limits?.maxSpeed ?? defaultLimits.maxSpeed)
    const u = lock ? 0 : forward || -this.touch.y || pad?.forward || 0,
      w = lock ? 0 : right || this.touch.x || pad?.right || 0
    const scale = top / Math.max(1, Math.hypot(u, w))
    const spin = lock ? 0 : turn || this.touch.turn || pad?.turn || 0
    let { x, z } = this.scene.forward()
    if (forward || right || this.touch.x || this.touch.y) {
      // Keys cannot steer a line, so square them to the robot. A push toward the
      // piece on the screen then drives straight at it.
      const { yaw } = this.untouched ? this.start.robot : this.sim.chassis
      const quarter = Math.PI / 2
      const facing = yaw + Math.round((Math.atan2(z, x) - yaw) / quarter) * quarter
      x = Math.cos(facing)
      z = Math.sin(facing)
    }
    const command = {
      vx: quantum((u * x - w * z) * scale),
      vz: quantum((u * z + w * x) * scale),
      omega: quantum(
        spin * (fine ? 0.45 : turn ? 2.2 : (limits?.maxOmega ?? defaultLimits.maxOmega)),
      ),
    }
    if (pad) this.buttons(pad, seconds)
    return command
  }
  private holding: Wheels = 'stop'
  private buttons(_pad: object, seconds: number) {
    const { pad } = this
    const { robot, joints, joint, wheels } = this.config.read()
    // Hold a button to run the wheels, as on the real robots.
    const wanted: Wheels =
      pad.down(0) || pad.down(5) ? 'in' : pad.down(1) || pad.down(7) ? 'out' : 'stop'
    if (wanted !== this.holding) {
      this.holding = wanted
      if (wanted !== wheels) this.setWheels(wanted, undefined)
    }
    if (pad.pressed(12)) this.stepPose(-1)
    if (pad.pressed(13)) this.stepPose(1)
    if (pad.pressed(2)) this.setPose(restPose(robot.spec))
    if (pad.pressed(3)) {
      const low = floorPose(robot.spec, this.config.read().piece.id)
      if (low) this.setPose(low)
    }
    if (pad.pressed(8)) this.reset()
    if (pad.pressed(9)) this.play()
    // The other axis of the turning stick has no job when driving.
    const raw = this.pad.spare
    const driven = drivenJoints(robot.spec)[joint]
    if (Math.abs(raw) > 0.25 && driven) {
      const next = joints[joint] - raw * 0.35 * driven.rate * seconds
      this.setJoint(joint, Math.min(driven.max, Math.max(driven.min, next)))
    }
  }

  // The clock ---------------------------------------------------------------

  private frame = (now: number) => {
    requestAnimationFrame(this.frame)
    const seconds = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0
    this.last = now
    if (this.suspended) {
      this.pad.poll(false)
      return
    }
    const drive = this.input(seconds)
    const moving = !!(drive.vx || drive.vz || drive.omega)
    if (moving && (this.replaying || !this.config.read().playing)) {
      if (this.replaying) this.adopt()
      this.take()
    }
    const { playing, speed } = this.config.read()
    let ran = 0
    if (playing && this.cursor === undefined) {
      this.rest += seconds * speed * rate
      if (this.replaying) {
        while (this.rest >= 1 && this.sim.repeat()) {
          this.rest--
          ran++
        }
        this.adopt()
        if (this.sim.step >= this.sim.length) {
          this.replaying = false
          this.rest = 0
          this.patch({ playing: false })
        }
      } else if (this.quiet(moving) && (this.untouched || this.calm > 0.4 * rate)) this.rest = 0
      else {
        // Run on a little, so a piece that has come to rest can count as scored.
        if (!this.quiet(moving)) this.calm = 0
        const command = this.command(drive.vx, drive.vz, drive.omega)
        while (this.rest >= 1) {
          this.sim.advance(command)
          this.calm++
          this.rest--
          ran++
        }
      }
    }
    const eased = playing && speed < 1 && this.rest > 0
    if (ran || this.stale || eased) this.picture(seconds * (playing ? speed : 0))
    const drew = this.scene.draw()
    const fps = this.fps.sample(now, drew)
    if (this.labels.read() !== this.scene.labels) this.labels.publish(this.scene.labels)
    if (this.paths.read() !== this.scene.paths) this.paths.publish(this.scene.paths)
    if (this.stale || now - this.published > 90 || fps) {
      this.published = now
      this.publish(fps)
    }
    this.stale = false
  }
  // Show the pose and wheels of a recording on the controls while it plays.
  private adopt() {
    const { log } = this.sim
    const step = this.cursor === undefined ? this.sim.step : frameAt(this.cursor)
    const entry = log.findLast((l) => l.step < Math.max(1, step))
    if (!entry) return
    const { robot, joints, wheels, program, output } = this.config.read()
    const c = entry.command
    if (joints === c.joints && wheels === c.wheels && program === c.program && output === c.output)
      return
    const pose =
      Object.entries(robot.spec.poses).find(([, q]) => q.every((v, i) => v === c.joints[i]))?.[0] ??
      ''
    this.patch({ joints: c.joints, pose, wheels: c.wheels, program: c.program, output: c.output })
  }
  // Hold the clock while nothing moves, so the slider covers what happened.
  private quiet(moving: boolean) {
    const { sim } = this
    if (moving) return false
    const { wheels, joints } = this.config.read()
    const { vx, vz, omega } = sim.chassis
    if (vx || vz || omega) return false
    if (sim.robot.joints.some((q, i) => Math.abs(q - joints[i]) > 1e-6)) return false
    const last = sim.log.at(-1)?.command
    if ((last?.wheels ?? 'stop') !== wheels && !this.untouched) return false
    // A piece in the air or in the hand has something to do already.
    if (this.untouched) return wheels === 'stop' && this.settled
    return sim.pieces.every((p) => p.asleep) && !sim.changes.some((c) => c.step === sim.step)
  }

  private get settled() {
    const { pieces } = this.config.read()
    return this.start.pieces.every(({ kind, position, rotation, velocity }) => {
      const piece = pieces.find((p) => p.id === kind)!
      return !velocity && position[1] < restHeight(piece.spec, rotation) + 0.01
    })
  }

  private measured?: { facts: Facts; id: number }
  private picture(seconds: number) {
    const { speed, playing, pieces, robot } = this.config.read()
    // In slow motion, glide between the last two steps.
    const live = this.sim.time - (playing && speed < 1 ? (1 - this.rest) / rate : 0)
    const time = this.cursor ?? Math.max(this.sim.since, live)
    this.inspection = !playing && this.selection ? inspectFrame(this.selection, time) : undefined
    if (!this.inspection) this.selection = undefined
    const state = this.sim.sample(time)
    const reading = this.sim.reading(time)
    const at = state.pieces.find((p) => p.id === reading.piece)
    const kind = at && pieces.find((p) => p.id === at.kind)
    this.measured = undefined
    if (at && kind) {
      const named = (id: number) => {
        const other = state.pieces.find((p) => p.id === id)
        const kind = pieces.find((p) => p.id === other?.kind)
        return kind ? spoken(kind) : 'piece'
      }
      const facts = measure(
        state.specs.get(at.id) ?? kind.spec,
        at,
        this.sim.robot.spec,
        state.robot.links,
        reading,
        named,
      )
      this.measured = { facts, id: at.id }
      this.judge(
        explain(
          facts,
          reading,
          { piece: spoken(kind), kind: kind.id, robot: this.sim.robot.spec },
          time,
          this.sim.events,
          this.sim.past(time),
        ),
      )
    } else this.judge({ title: 'No piece', reason: 'Add one to begin.', tone: 'plain' })
    this.scene.show({
      time,
      ...state,
      robotSpec: this.sim.robot.spec,
      focus: this.inspection ? undefined : this.measured,
      flight: this.inspection,
      seconds,
    })
  }
  // A glancing touch can last one step. Keep a sentence long enough to read.
  private judge(next: Verdict) {
    const now = performance.now()
    const { shown } = this
    const urgent = next.tone !== 'plain' && shown.verdict.tone === 'plain'
    // A “Held” label and a zero grip reading disagree during handoffs.
    const changedGrip = next.title === 'Held' || shown.title === 'Held'
    if (next.title !== shown.title) {
      const wait =
        !this.config.read().playing ||
        !shown.title ||
        changedGrip ||
        this.sim.robot.spec.transport === 'free'
          ? 0
          : urgent
            ? 120
            : 420
      if (now - shown.since < wait) return
      this.shown = { title: next.title, since: now, verdict: next }
    } else {
      shown.verdict = next
      shown.since = now
    }
  }
  private publish(fps?: string) {
    const { sim } = this
    const { robot, piece } = this.config.read()
    const time = this.cursor ?? sim.time
    const state = sim.sample(time)
    const focus = state.pieces.find((p) => p.id === this.measured?.id)
    const specimen = focus && state.specs.get(focus.id)
    const target = this.config.read().pieces.find((p) => p.id === focus?.kind) ?? piece
    const size = thickness(target) * (focus?.scale ?? 1)
    const scored = scoresAt(sim.events, frameAt(time))
    this.display.publish({
      time,
      length: Math.max(sim.length / rate, sim.time),
      since: sim.since,
      replaying: this.replaying,
      verdict: this.shown.verdict,
      facts: this.measured?.facts,
      piece: spoken(target),
      opening: openingNear(sim.robot.spec, state.robot.links, focus?.position),
      thickness: size,
      specimen: focus &&
        specimen && {
          id: focus.id,
          mass: specimen.mass,
          size,
          flex: Math.max(
            0,
            ...(state.robot.deflections ?? []).map((d) => Math.hypot(...d.displacement)),
          ),
          tilt:
            (Math.hypot(state.robot.chassis.pitch ?? 0, state.robot.chassis.roll ?? 0) * 180) /
            Math.PI,
        },
      score: scored.at(-1)?.region,
      scoreCount: scored.length,
      flight: this.inspection,
      fps: fps ?? this.display.read().fps,
      pieces: state.pieces.length,
    })
    this.mark()
  }
  /** Show where the arm would come down, until the piece is held. */
  private mark() {
    if (!this.scene) return
    const { robot, piece } = this.config.read()
    const { x, z, yaw } = this.sim.chassis
    const reach = landing(robot.spec, piece.id)
    const show =
      reach > (robot.spec.halfLength ?? robot.spec.half) &&
      !this.sim.robot.held.length &&
      this.cursor === undefined
    this.scene.mark(show ? [x + reach * Math.cos(yaw), z + reach * Math.sin(yaw)] : undefined)
  }
}
