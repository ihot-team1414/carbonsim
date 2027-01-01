import { gravity } from '../gravity'
import { inverseYawInertia, type PlanarPair } from '../bumpers'
import type { FieldContacts } from '../field'
import { Jointed, moverOf, type JointedState, type JointFace } from './jointed'
import { surfaces } from '../../materials'
import type { Shove, Twist } from '../drive'
import { projectMount } from './flex'
import {
  gripFactor,
  motorFactor,
  readTolerances,
  varyField,
  varyRobot,
  type Tolerances,
} from './tolerances'
import { checkRobot, type LinkCollider, type RobotSpec } from '../../robot'
import { acceptTread, checkLinkedCommands, unloaded } from './rollerDrive'
import { ballFlight, dragLoss } from './ballFlight'
import { centred } from './ballImpact'
import { resolveEdges } from './ballEdge'
import { completeGlide } from './ballStride'
import {
  balance,
  columnCompliance,
  type SupportReaction,
  type FoamPair,
  type PressureBody,
} from './ballPressure'
import { sampleMotor, sweepTreads } from './treadSweep'
import { FieldDrives, pressStation, type FieldOutput, type StationLoad } from './fieldRollers'
import { looseBall, predictBallPairs, type AirHit } from './ballSweep'
import {
  enclosureFace,
  solveSqueezes,
  squeeze,
  plateFriction,
  plateGain,
  type Squeeze,
  type Plate,
} from './squeeze'
import { checkField } from './definitions'
import { combineContacts, sameParty } from './contacts'
import { chassisOf, checkOutput, jointsOf, launchOf, poseOf, vectorOf } from './inputs'
import {
  add,
  clamp,
  compose,
  conjugate,
  cross,
  dot,
  identity,
  length,
  multiply,
  normalize,
  relative,
  rotate,
  turn,
  turnBetween,
  type Pose,
  type Quat,
  type Vec3,
} from './math'
import { Clashes, obstacle, solidsOf, type ClashRobot, type Clash, type Swing } from './clash'
import type { Ballast, FieldSolid, Hanging, LinkBend } from './rig'
import { driveProjection, Mechanism, type Chassis, type MechanismState } from './mechanism'
import {
  assertLoaded,
  colliders,
  ignore,
  overlapping,
  quaternion,
  R,
  spring,
  tighten,
  vector,
} from './rapier'
import { reachOf, surfaceOf, type Solid, type Surface, type Shape } from './shapes'
import type {
  Contact,
  Fixture,
  Knock,
  Launch,
  Material,
  Party,
  PieceSpec,
  PieceState,
  Region,
  WorldSpec,
} from './types'
import { readPieceVariation, samplePiece, type PieceVariation } from './variation'
import {
  press,
  rise,
  stallTime,
  treadStalled,
  treadMass,
  trapped,
  wheelDents,
  type Brace,
  type Press,
  type Shaft,
  type Support,
  type TreadReaction,
} from './wheels'
import { compile, pressedBody, pressedSolid, spread, type Compiled } from './dents'
import { bendOf, firmness, framesOf, type Chain } from './flexible'
import { crush, pressChain, type Clamp, type Memory, type Wall } from './chain'

export { gravity }

function sweepRepair(motion: MechanismState, drive?: Shove, repair?: Shove) {
  if ((!drive && !repair) || motion.target.firm || (!drive && !motion.velocity)) return
  const x = (drive?.x ?? 0) + (repair?.x ?? 0)
  const z = (drive?.z ?? 0) + (repair?.z ?? 0)
  const yaw = (drive?.yaw ?? 0) + (repair?.yaw ?? 0)
  if (Math.abs(x) + Math.abs(z) + Math.abs(yaw) > 1e-12) return { x, z, yaw }
}

// Collision layers. A robot takes two, its hands and the rest of it, so a piece
// leaving the hand can still be pushed by it while it clears the frame.
const FIELD = 1,
  PIN = 2,
  PIECE = 4,
  CAVITY = 8
const robotLimit = 6
const handOf = (robot: number) => 16 << (2 * robot)
const frameOf = (robot: number) => 32 << (2 * robot)
const everyRobot = 0xfff0
const layer = (member: number, meets: number) => ((member << 16) | meets) >>> 0

const mechanisms = new WeakMap<RobotSpec, Mechanism>()
export function mechanismOf(spec: RobotSpec) {
  let mechanism = mechanisms.get(spec)
  if (!mechanism) {
    const problems = checkRobot(spec)
    if (problems.length) throw new Error(`Invalid robot ${spec.id}\n${problems.join('\n')}`)
    mechanisms.set(spec, (mechanism = new Mechanism(spec)))
  }
  return mechanism
}

/** Friction keeping a piece at one place on a link. Limits are N and N m. */
type Hold = {
  piece: number
  link: number
  rest: Pose
  limit: number
  torsion: number
  /** Upper bounds from the first squeeze, before the jaw spacing changes. */
  capacity?: { limit: number; torsion: number }
  /** How far it may be dragged before the wheels lose it, metres. */
  within: number
  /** Rollers bearing on it, and whether some sit on another link and can let go. */
  rollers: number[]
  jaws: boolean
  /** Another part of the robot holds the far side, and the hand may move away from it. */
  braced?: true
  stroke?: string
  /** Impulse and twist it takes to stand still, learnt from the last steps. */
  steady: { push: Vec3; twist: Vec3 }
  /** Velocity and spin asked for over the current step. */
  goal: { velocity: Vec3; spin: Vec3 }
  /** For a piece that bends, each solid that friction keeps, and on which link.
   *  The rest of it hangs from these. */
  clamps?: { solid: number; link: number; rest: Pose; limit: number; torsion: number }[]
}
type Mode = {
  run: 'idle' | 'intake' | 'eject' | 'spin' | 'manual'
  output: number
  stroke?: string
  /** Seconds a loaded wheel has been stalled. Past the limit, power is cut until
   *  the hand is empty again. */
  strain: number
}
type RobotState = {
  motion: MechanismState
  /** Impulses ON the robot in world coordinates, from this tick only. */
  loads?: PieceLoad[]
  /** Reactions to the limited grip wrench, separate from free-piece recoil. */
  carried?: GripLoad[]
  bodies: (number | undefined)[]
  mode: Mode
  holds: Hold[]
  /** Pieces under the wheels, and how long each has sat still in the hand. */
  pressed: Map<number, Squeezed>
}
export type PieceLoad = {
  piece: number
  link: string
  at: Vec3
  impulse: Vec3
  resolved?: true
  /** Present while something holds the piece against the robot. It then pushes
   * back like a spring, and this share of the load follows the robot's motion. */
  spring?: { share: number; stiffness: number; velocity: Vec3 }
  /** The same while the piece is squeezed between this link and another one of the
   * same robot. That part only pushes the two apart. */
  clamp?: { link: string; share: number; stiffness: number }
}
type Wrench = { at: Vec3; impulse: Vec3; angularImpulse: Vec3 }
export type GripLoad = Wrench & {
  piece: number
  link: string
  /** External contact impulses on the piece, reduced to a world point
   * and a free couple there. Only this part loads the drive and tyres. */
  external?: Wrench
  /** Set while the grip holds. The piece then moves with the link, and the robot
   * feels its mass in its own equations of motion. */
  ballast?: Ballast
}
type Squeezed = {
  press: Press
  axle: Vec3
  seated: number
  best: number
  /** Rollers on each solid of a piece that bends, with their loads, N. */
  bearing?: { solid: number; roller: number; load: number }[]
}
/** Parts of a robot that something may overlap for now, by layer. */
type Apart = { robot: number; layers: number }
type PressurePatch = Pick<Contact, 'at' | 'normal' | 'depth'> & { other?: Party }
type PieceRecord = {
  state: PieceState
  /** One body, or one for each solid of a piece that bends. */
  handles: number[]
  /** Colliders of a body before those of the cavity. */
  outside: number
  /** Set for a piece that bends. */
  solids?: Solids
  /** Regions have seen where this piece fell asleep. */
  watched: boolean
  /** It was slow enough to count for a region when they last looked. */
  rested: boolean
  /** Contacts pushed in far enough to stiffen, from the last step. */
  braces: (Brace & { other: number; depth?: number; plate?: Contact })[]
  /** Resolved impacts in free flight. */
  impact?: Contact | Contact[]
  /** Motion before a free piece loaded a fixture or another piece. */
  incoming?: PieceState
  /** Momentum-resolved reaction against one movable field fixture. */
  fieldContact?: Contact | Contact[]
  /** Field tread impulses, separate from hard contact feedback. */
  fieldTreads?: Contact[]
  /** Reactions from the arm solver on an immovable piece. */
  mountContacts?: Contact[]
  /** Additional force transmitted between two foam spheres. */
  pairLoads?: Contact[]
  /** Pressure already solved between opposed mobile and fixed faces. */
  plates?: Contact[]
  treads?: PressurePatch[]
  inside?: Apart
  /** A player's hand is moving it to a new place during this step. */
  carried?: boolean
  /** A cached solver impulse with no momentum change on a separated body. */
  separating?: boolean
  /** Initial speed requested for a gated feed, applied once the gate opens. */
  release?: Pick<Launch, 'velocity' | 'spin'>
}
type NearbyShaft = { shaft: Shaft; robot: number; roller: number }
type TreadCandidate = { record: PieceRecord; close: NearbyShaft[] }
type SweepTrial = {
  members: TreadCandidate[]
  motors: { shaft: Shaft; speed: number; pull: number; target: number }[]
  group: ReturnType<RigidWorld['sweepGroup']>
}
type TransitPass = { clear?: Set<number>; partner?: PieceRecord }
type Station = { close: NearbyShaft[]; loads: (StationLoad & { record: PieceRecord })[] }
type PiecePair = { a: PieceRecord; b: PieceRecord; brace: Brace }
/** The solids of a piece that bends, as of the last step. */
type Solids = {
  now: (Pose & { velocity: Vec3; spin: Vec3 })[]
  /** And a step before that. Its velocities still hold what the last substep left
   *  over, so how fast a solid really moves shows only in where it went. */
  before: Pose[]
  masses: number[]
  /** Inertia of each solid about its own axes, and how those lie in its frame. */
  moments: { inertia: Vec3; axes: Quat }[]
  /** Farthest it reaches from its position. */
  reach: number
  memory?: Memory
  /** Rapier's joints, and how much harder than at rest each one pushes back. */
  joints: { handle: number; tight: number }[]
  /** What each solid may overlap for now. */
  inside: (Apart | undefined)[]
  /** Steps it has kept its shape in the hand. */
  still: number
  /** Where it has been lying still, and since which step. */
  calm?: { at: Pose[]; since: number }
  /** Last velocity of the hand there. */
  pace: Vec3
  /** Something has hold of it, so chain.ts moves it and Rapier finds contacts. */
  driven?: boolean
  /** Something pressed on it hard in the last step. */
  squeezed?: boolean
  /** What it pressed on in the last step while driven. */
  contacts?: Contact[]
  /** Settled in the hand: where each solid rides on a link. Like sleep, but in a
   *  moving frame. */
  /** Where its solids and the other links that grip it sat in the hand to begin with. */
  riding?: { link: number; rests: Pose[]; grip: Pose[] }
}
/** From `world.save`. Restore with the same field and piece definitions.
 *  Live state is copied. Treat the shared robot designs as immutable. */
export type SavedWorld = {
  bodies: Uint8Array
  /** The same seed and profiles must reproduce the restored colliders. */
  variation?: PieceVariation
  tolerances?: Tolerances
  live: unknown
  owners: [number, number][]
  parties: Party[]
  robots: RobotSpec[]
  knocks?: Knock[]
  clashes?: Clash[][]
}
type Live = {
  steps: number
  carry: number
  next: number
  nextSpecimen?: number
  /** Explicit draws beyond the sequential stream, e.g. a reordered field. */
  reservedSpecimens?: Set<number>
  /** Retired party slots. Reuse their storage, never the piece ids. */
  vacant: Set<number>
  pieces: Map<number, PieceRecord>
  robots: RobotState[]
  fieldDrives?: FieldOutput[][]
  fixtures: Map<string, { handle: number; from: Pose; to: Pose; due: number }>
  /** Of the field parts on joints. Written when saving. */
  joints?: Record<string, JointedState>
  /** Colliders of each other party in contact, by piece. */
  touches: Map<number, Map<number, number>>
  /** Step of the last knock between a piece and another party. */
  struck: Map<number, Map<number, number>>
  feeders: Map<string, { used: number; waiting?: number }>
  /** Step at which each piece came to rest in a region. */
  regions: Map<string, Map<number, number>>
  /** Mutually exclusive contact materials at the same fixture geometry. */
  variants?: Map<number, Set<string>>
  /** Only introduced piece kinds may affect the field's collider layout.
   * The sets are shared with variants and copied together at a checkpoint. */
  calibration?: {
    kinds: Set<string>
    groups: Map<string, Map<number, Set<string>>>
  }
  /** Named material per collider on mixed-material fixtures. */
  surfaceNames?: Map<number, string>
  /** These stops travel under spinning treads. Never resist rolling twice. */
  rollerCores?: Set<number>
}

const rest: Vec3 = [0, 0, 0]
const still = 0.02 // m/s, below which a piece in a region has come to rest
const creep = 0.12 // m/s in the hand, slow enough for friction to set
const settleTime = 0.06 // s without moving in the hand before friction sets
const rideTime = 0.15 // s a bent piece keeps its shape in the hand before it rides
const slide = 0.001 // m a step. A free end may still hum by about a millimetre.
// A segment stopped by a wall alone would tear from its neighbours, which fly on
// for the rest of the step. This far ahead, m, all of them see the wall coming.
const solidStride = 0.12
/** Way a solid makes past a wall in a step before old contact points mislead, m. */
const stale = 0.005
const jolt = 5 // m/s² of the hand, past which a bent piece may sway or slip
const firmly = 0.15 // share of its grip that a jolt may use without that
const flexing = 5e-4 // m and rad in a tick that links may move against each other
const strayed = 2e-3 // and over the whole ride
const softness = 15 // Hz, natural frequency of a contact
const ahead = 0.02 // m, at which a contact is found before the surfaces meet
const events = R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS

// A hand's velocity belongs to the step it moved the piece. Keep the pose
// vectors for a stationary gate, but clear that velocity on every solid.
function stopAtGate({ state, solids }: PieceRecord) {
  if (state.velocity === rest && state.spin === rest) return
  state.velocity = state.spin = rest
  if (solids) for (const solid of solids.now) solid.velocity = solid.spin = rest
}

/**
 * Every loose, held and scored piece of a match, in one simulation.
 * Free it when the match ends. WebAssembly memory is not garbage collected.
 */
/** One robot after the forces of a step, for the links and their reports. */
export type MovedRobot = {
  chassis: Chassis
  links: readonly Pose[]
  /** Where each sprung mount is now. */
  bends: readonly LinkBend[]
  joints: readonly { q: number; speed: number }[]
  velocity: Twist
  center: Vec3
  hits: readonly Clash[]
}

export class RigidWorld {
  readonly rate: number
  readonly dt: number
  /** What was hit during the last step. */
  knocks: Knock[] = []
  readonly robots: RigidRobot[] = []
  private readonly world: InstanceType<typeof R.World>
  private readonly queue: InstanceType<typeof R.EventQueue>
  private freed = false
  private live!: Live
  private specs: RobotSpec[] = []
  // Compiled surfaces contain functions. Keep them out of snapshots and
  // reconstruct them from the permanent piece ids on restore.
  private readonly specimens = new Map<number, { spec: PieceSpec; compiled: Compiled }>()
  /** Party index of each live collider, by handle. */
  private owners = new Map<number, number>()
  private parties: Party[] = []
  private areas: Area[]
  /** Retain the nominal spec for fork(). Draw hardware exactly once per seat. */
  private readonly field: WorldSpec
  private readonly drives?: FieldDrives
  private readonly foam: boolean
  private readonly movingBounds = new Map<string, number>()
  /** Field parts on joints, which this world moves itself, and the fixtures
   * that each of them carries. */
  readonly joints = new Map<string, Jointed>()
  private readonly faces = new Map<string, JointFace>()
  private readonly mounts: string[]

  /** Pass a `save` of the same world spec to carry on from it. */
  constructor(
    readonly spec: WorldSpec,
    saved?: SavedWorld,
    private readonly backing?: FieldContacts,
  ) {
    assertLoaded()
    if (spec.variation !== undefined)
      this.spec = { ...spec, variation: readPieceVariation(spec.variation) }
    if (spec.tolerances !== undefined)
      this.spec = { ...this.spec, tolerances: readTolerances(spec.tolerances) }
    this.field = varyField(this.spec, this.spec.tolerances)
    this.foam = Object.values(spec.pieces).some((piece) => !!piece.plateTravel)
    for (const f of this.field.fixtures ?? [])
      if (f.moving) this.movingBounds.set(f.id, reachOf(f.parts))
    if (saved) {
      // The reader puts both kinds and tolerances in canonical order.
      const variation =
        saved.variation === undefined ? undefined : readPieceVariation(saved.variation)
      if (JSON.stringify(variation) !== JSON.stringify(this.spec.variation))
        throw new Error('Saved world has different piece variation')
      const tolerances =
        saved.tolerances === undefined ? undefined : readTolerances(saved.tolerances)
      if (JSON.stringify(tolerances) !== JSON.stringify(this.spec.tolerances))
        throw new Error('Saved world has different hardware tolerances')
    } else {
      // A borrowed field may name other games' pieces in its feeders and goals.
      const problems = checkField(spec, { allowMissingPieces: true })
      if (problems.length) throw new Error(problems.join('\n'))
    }
    this.rate = spec.rate ?? 120
    this.dt = 1 / this.rate
    this.areas = (spec.regions ?? []).map(area)
    this.clashes = new Clashes(spec.fixtures, backing)
    this.mounts = spec.feeders?.filter((f) => f.fixedMount).map((f) => f.id) ?? []
    this.world = saved
      ? R.World.restoreSnapshot(saved.bodies)
      : new R.World({ x: 0, y: -gravity, z: 0 })
    try {
      if (saved) this.restore(saved)
      else this.start()
      const fixtures = this.field.fixtures ?? []
      const movers = [
        ...fixtures.flatMap(({ id, joint, at = rest, rotation = identity }) =>
          joint ? [{ id, ...moverOf(id, joint, { position: at, rotation }) }] : [],
        ),
        ...(this.field.linkages ?? []),
      ]
      for (const { id, ...mover } of movers) {
        const joint = new Jointed(id, mover, this.live.joints?.[id])
        for (const [fixture, face] of joint.faces) {
          if (!this.movingBounds.has(fixture))
            throw new Error(`Joint ${id} needs a moving fixture ${fixture}`)
          this.faces.set(fixture, face)
        }
        this.joints.set(id, joint)
      }
      if (fixtures.some((f) => f.rollers?.length) || this.live.fieldDrives) {
        this.drives = new FieldDrives(fixtures, saved ? (this.live.fieldDrives ?? []) : undefined)
        this.live.fieldDrives = this.drives.state
      }
      this.queue = new R.EventQueue(true)
    } catch (error) {
      this.world.free()
      throw error
    }
  }

  private restore(saved: SavedWorld) {
    if (this.world.timestep !== Math.fround(this.dt))
      throw new Error('Saved world has a different timestep')
    const { live, parties, knocks, clashes } = structuredClone({
      live: saved.live as Live,
      parties: saved.parties,
      knocks: saved.knocks ?? [],
      clashes: saved.clashes ?? [],
    })
    for (const { state, outside, solids } of live.pieces.values()) {
      const kind = state.kind
      if (!Object.hasOwn(this.spec.pieces, kind)) throw new Error(`Saved world needs piece ${kind}`)
      // Rapier restores the original bodies. Their collider and spring indices
      // still have to address the same layout in the supplied piece library.
      const specimen = this.specimen(kind, state.specimen ?? state.id)
      this.specimens.set(state.id, specimen)
      const piece = specimen.compiled
      if (
        (solids?.now.length ?? 0) !== piece.solids.length ||
        (solids
          ? solids.joints.length !== piece.chain?.joints.length
          : outside !== piece.partOf.length)
      )
        throw new Error(`Saved piece ${kind} has a different layout`)
    }
    for (const key of ['fixtures', 'feeders', 'regions'] as const) {
      const entries = this.spec[key] ?? []
      if (entries.length !== live[key].size || entries.some(({ id }) => !live[key].has(id)))
        throw new Error(`Saved world has different ${key}`)
    }
    if (saved.robots.length !== live.robots.length)
      throw new Error('Saved world has a different number of robots')
    this.live = live
    this.syncMounts()
    this.clashes.syncFixtures(this.fixtureAt)
    this.live.vacant ??= new Set()
    this.owners = new Map(saved.owners)
    this.parties = parties
    this.knocks = knocks
    this.bumped = clashes
    this.specs = [...saved.robots]
    this.specs.forEach((robot, i) => this.robots.push(this.control(robot, i)))
  }

  private start() {
    const { spec } = this
    this.world.timestep = this.dt
    // Rapier's tolerances are fractions of a typical body, one metre unless told
    // otherwise. Left there, it reuses a contact until the bodies have slid 5 cm,
    // and a small piece catches on edges it has already passed. Look 2 cm ahead,
    // so a fast bumper meets a piece before it is inside it, and rest within 1 mm.
    this.world.lengthUnit = 0.1
    this.world.integrationParameters.normalizedPredictionDistance = ahead / 0.1
    this.world.integrationParameters.normalizedAllowedLinearError = 0.01
    // With the default four, a hollow piece on a pin wobbles too much to sleep.
    this.world.numSolverIterations = 8
    // Every contact is a spring of stiffness m(2πf)² at each of its points: about
    // 0.6 N/mm for a 71 g inflated cube and 6 N/mm for a 650 g rubber cone.
    // `braceDeep` adds what a deeper squeeze costs.
    this.world.integrationParameters.contact_natural_frequency = softness
    this.live = {
      steps: 0,
      carry: 0,
      next: 1,
      vacant: new Set(),
      pieces: new Map(),
      robots: [],
      fixtures: new Map(),
      touches: new Map(),
      struck: new Map(),
      feeders: new Map(spec.feeders?.map((f) => [f.id, { used: 0 }])),
      regions: new Map(spec.regions?.map((r) => [r.id, new Map()])),
    }
    const names = new Set(
      Object.values(spec.pieces).flatMap((p) => Object.keys(p.surfaceRestitution ?? {})),
    )
    if (names.size)
      this.live.calibration = {
        kinds: new Set(),
        groups: new Map(
          [...names].filter((name) => spec.surfaces?.[name]).map((name) => [name, new Map()]),
        ),
      }
    for (const fixture of this.field.fixtures ?? []) this.addFixture(fixture)
  }

  /** Seconds simulated. */
  get time() {
    return this.live.steps * this.dt
  }

  /** Set a fixed roller's motor duty, including any gears on the same drive. */
  driveFieldRoller(fixture: string, id: string, duty: number) {
    this.requireOpen()
    if (!Number.isFinite(duty) || Math.abs(duty) > 1)
      throw new RangeError('Field roller duty must be between -1 and 1')
    if (!this.drives) throw new Error('This field has no powered rollers')
    this.drives.command(fixture, id, duty)
  }

  /** Last completed tick. Returned readings are independent of the live world. */
  fieldRoller(fixture: string, id: string): FieldOutput {
    this.requireOpen()
    if (!this.drives) throw new Error('This field has no powered rollers')
    return { ...this.drives.get(fixture, id) }
  }

  /** Everything needed to carry on later, or in a worker. Plain data. */
  save(): SavedWorld {
    this.requireOpen()
    if (this.joints.size)
      this.live.joints = Object.fromEntries([...this.joints].map(([id, j]) => [id, j.state]))
    return {
      bodies: this.world.takeSnapshot(),
      ...structuredClone({
        ...(this.spec.variation && { variation: this.spec.variation }),
        ...(this.spec.tolerances && { tolerances: this.spec.tolerances }),
        live: this.live,
        parties: this.parties,
        knocks: this.knocks,
        clashes: this.bumped,
      }),
      owners: Array.from(this.owners),
      robots: [...this.specs],
    }
  }
  /** An independent world in the same state, for looking ahead. Free it too. */
  fork() {
    return new RigidWorld(this.spec, this.save(), this.backing)
  }
  free() {
    if (this.freed) return
    this.freed = true
    this.robots.length = 0
    this.specimens.clear()
    this.world.free()
    this.queue.free()
  }

  private requireOpen() {
    if (this.freed) throw new Error('RigidWorld has been freed')
  }

  private own(handle: number, party: Party) {
    let i = this.parties.findIndex((p) => sameParty(p, party))
    if (i < 0) {
      i = this.live.vacant.values().next().value ?? this.parties.length
      this.parties[i] = party
    }
    this.live.vacant.delete(i)
    this.owners.set(handle, i)
  }

  // Rapier reports no usable end event once the colliders lose their owner.
  private forget(type: 'piece' | 'robot', id: number) {
    for (const [i, party] of this.parties.entries()) {
      if (party.type !== type || party.id !== id) continue
      this.live.vacant.add(i)
      for (const [piece, touches] of this.live.touches)
        if (touches.delete(i)) this.live.pieces.get(piece)!.watched = false
      for (const last of this.live.struck.values()) last.delete(i)
    }
    for (const record of this.live.pieces.values()) {
      // Only fixed fixtures can be hit twice in one sweep.
      const other = Array.isArray(record.impact) ? undefined : record.impact?.other
      if (other?.type === type && other.id === id) record.impact = undefined
      if (type === 'piece' && record.pairLoads?.length)
        record.pairLoads = record.pairLoads.filter((c) => c.other.id !== id)
      if (record.braces.length)
        record.braces = record.braces.filter(({ other }) => !this.live.vacant.has(other))
      if (type === 'robot' && record.mountContacts)
        record.mountContacts = record.mountContacts.filter((c) => c.other.id !== id)
      const { solids } = record
      if (solids?.contacts)
        solids.contacts = solids.contacts.filter(
          ({ other }) => other.type !== type || other.id !== id,
        )
    }
  }

  // Field ------------------------------------------------------------------

  // Rapier combines two scalar coefficients. Use disjoint collider pairs on
  // a measured surface so one ball's carpet test cannot retune a whole field.
  // A single-stock field has only one surface and needs no JS contact hook.
  // Only the pressure faces are solved here. Another body can still
  // knock the piece loose and the floor can support it throughout.
  private readonly pressureFaces = new Map<number, Set<number>>()
  private readonly excludedPairs = new Map<number, Set<number>>()
  private readonly pairFilter = {
    filterIntersectionPair: () => true,
    filterContactPair: (a: number, b: number) => {
      if (this.excludedPairs.get(a)?.has(b) || this.excludedPairs.get(b)?.has(a)) return null
      if (this.pressureFaces.get(a)?.has(b) || this.pressureFaces.get(b)?.has(a))
        return R.SolverFlags.EMPTY
      const filters = this.live.variants
      if (!filters || !(filters.has(a) || filters.has(b))) return R.SolverFlags.COMPUTE_IMPULSE
      const first = filters.has(a)
      const selected = filters.get(first ? a : b)
      const party = this.parties[this.owners.get(first ? b : a)!]
      const kind = party?.type === 'piece' ? this.live.pieces.get(party.id)?.state.kind : undefined
      return kind && selected?.has(kind) ? R.SolverFlags.COMPUTE_IMPULSE : null
    },
  }
  // Introducing a kind later (including during a replay) must not affect
  // earlier motion. Even an unused, filtered collider changes solver order.
  private useMaterials(kind: string) {
    const calibration = this.live.calibration
    if (!calibration || calibration.kinds.has(kind)) return
    calibration.kinds.add(kind)
    const spec = this.spec.pieces[kind]
    const extra = new Map<string, { stock: Material; selected: Set<string> }>()
    for (const [name, groups] of calibration.groups) {
      const surface = this.field.surfaces![name]
      const nominal = this.spec.surfaces![name]
      const override = spec.surfaceRestitution?.[name]
      const restitution =
        typeof override === 'number' && spec.material.restitution > 0
          ? (override / spec.material.restitution) *
            (nominal.restitution ? surface.restitution / nominal.restitution : 1)
          : surface.restitution
      const known = groups.get(restitution)
      if (known) {
        known.add(kind)
        continue
      }
      // The first kind reuses the field itself. Only split a surface once
      // two kinds actually need different coefficients on it.
      if (groups.size < 2 && (groups.size || restitution !== surface.restitution)) {
        const original = groups.values().next().value
        for (const [handle, material] of this.live.surfaceNames ?? []) {
          if (material !== name || this.live.rollerCores?.has(handle)) continue
          const face = this.world.getCollider(handle)
          if (!original) face.setRestitution(restitution)
          else {
            face.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS)
            ;(this.live.variants ??= new Map()).set(handle, original)
          }
        }
      }
      const selected = new Set([kind])
      if (groups.size) extra.set(name, { stock: { ...surface, restitution }, selected })
      groups.set(restitution, selected)
    }
    if (!extra.size) return
    for (const { id, parts } of this.field.fixtures ?? []) {
      for (const part of parts) {
        if (!part.surface || part.coreOf) continue
        const group = extra.get(part.surface)
        if (!group) continue
        const body = this.world.getRigidBody(this.live.fixtures.get(id)!.handle)
        this.addFace(id, body, part, group.stock, group.selected)
      }
    }
  }

  private addFace(
    id: string,
    body: InstanceType<typeof R.RigidBody>,
    part: Fixture['parts'][number],
    stock: Material,
    selected?: Set<string>,
  ) {
    for (const desc of colliders([part])) {
      finish(desc, stock).setCollisionGroups(
        part.pin ? layer(PIN, PIECE | CAVITY) : layer(FIELD, PIECE),
      )
      if (selected) desc.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS)
      const { handle } = this.world.createCollider(desc, body)
      this.own(handle, { type: 'fixture', id })
      if (part.coreOf) (this.live.rollerCores ??= new Set()).add(handle)
      if (part.surface) (this.live.surfaceNames ??= new Map()).set(handle, part.surface)
      if (selected) (this.live.variants ??= new Map()).set(handle, selected)
    }
  }

  private addFixture({ id, parts, at = [0, 0, 0], rotation = identity, moving }: Fixture) {
    if (this.live.fixtures.has(id)) throw new Error(`Duplicate fixture ${id}`)
    const desc = moving ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.fixed()
    const body = this.world.createRigidBody(
      desc.setTranslation(...at).setRotation(quaternion(rotation)),
    )
    for (const part of parts) {
      const surface = part.surface === undefined ? undefined : this.field.surfaces?.[part.surface]
      if (part.surface !== undefined && !surface) throw new Error(`Unknown surface ${part.surface}`)
      // Restitution and drag at a powered tread come from the compliant
      // contact. The fixed backing collider only arrests deep compression.
      const stock = part.coreOf
        ? { friction: 0, restitution: 0 }
        : (surface ?? { friction: 1, restitution: 1 })
      this.addFace(id, body, part, stock)
    }
    const pose = { position: at, rotation }
    this.live.fixtures.set(id, { handle: body.handle, from: pose, to: pose, due: 0 })
  }

  /** Solved transform at this instant, before any pending move takes effect. */
  fixturePose(id: string): Pose {
    this.requireOpen()
    const fixture = this.live.fixtures.get(id)
    if (!fixture) throw new Error('Unknown fixture ' + id)
    const { position, rotation } = fixture.from
    return { position: [...position], rotation: [...rotation] }
  }

  /** Swing or slide a moving fixture. It arrives with the next step or advance. */
  move(id: string, pose: Pose) {
    this.requireOpen()
    if (this.faces.has(id)) throw new Error(`Fixture ${id} moves on its own joint`)
    const fixture = this.live.fixtures.get(id)
    if (!fixture) throw new Error(`Unknown fixture ${id}`)
    if (!this.world.getRigidBody(fixture.handle).isKinematic())
      throw new Error(`Fixture ${id} is fixed`)
    fixture.to = poseOf(pose)
    fixture.due = 1
  }

  // Pieces -----------------------------------------------------------------

  /** Preview dimensions for a batch before placing its first body.
   * Offset zero is the next call to add(), including after a removal.
   * Reading this does not reserve an ID or advance the random sequence. */
  upcomingPieceSpec(kind: string, offset = 0): PieceSpec {
    this.requireOpen()
    if (!Object.hasOwn(this.spec.pieces, kind)) throw new Error('Unknown piece ' + kind)
    const draw = this.live.nextSpecimen ?? this.live.next
    if (!Number.isInteger(offset) || offset < 0 || !Number.isSafeInteger(draw + offset))
      throw new RangeError('Expected a nonnegative piece offset')
    let target = draw + offset
    const reserved = this.live.reservedSpecimens
    if (offset && reserved?.size)
      for (const used of [...reserved].sort((a, b) => a - b)) {
        if (used > target) break
        target++
      }
    if (target > 0xffffffff) throw new RangeError('Piece offset exceeds the specimen range')
    return this.sampleSpec(kind, target)
  }

  add(kind: string, start: Launch = {}) {
    this.requireOpen()
    if (!Object.hasOwn(this.spec.pieces, kind)) throw new Error(`Unknown piece ${kind}`)
    const next = this.live.nextSpecimen ?? this.live.next
    const draw = start.specimen ?? next
    if (!Number.isSafeInteger(draw) || draw < 1 || draw > 0xffffffff)
      throw new RangeError('Expected a positive 32-bit specimen ID')
    const specimen = this.specimen(kind, draw)
    const piece = specimen.compiled
    const launch = launchOf(start, piece.chain?.at.length ?? 0)
    const { position = [0, 0, 0], rotation = identity, velocity, spin } = launch
    this.useMaterials(kind)
    const id = this.live.next++
    if (start.specimen !== undefined || this.live.nextSpecimen !== undefined) {
      // Moving an existing piece doesn't consume a new draw. Don't advance
      // past arbitrary saved IDs (including the maximum unsigned integer).
      if (draw > next) (this.live.reservedSpecimens ??= new Set()).add(draw)
      let available = draw === next ? next + 1 : next
      while (this.live.reservedSpecimens?.delete(available)) available++
      this.live.nextSpecimen = available
    }
    this.specimens.set(id, specimen)
    if (piece.chain) return this.addChain(id, kind, piece, piece.chain, launch, draw)
    const body = this.world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(...position)
        .setRotation(quaternion(rotation))
        .setCcdEnabled(true)
        .setAdditionalMassProperties(
          piece.mass,
          vector(piece.center),
          vector(piece.inertia),
          quaternion(identity),
        ),
    )
    const cover = (solids: readonly Solid[], groups: number) => {
      for (const desc of colliders(solids)) {
        finish(desc, piece.material)
          .setActiveEvents(events)
          .setContactForceEventThreshold(4 * piece.mass * gravity)
          .setCollisionGroups(groups)
        this.own(this.world.createCollider(desc, body).handle, { type: 'piece', id })
      }
      return body.numColliders()
    }
    const outside = cover(piece.body, outsideLayer(piece))
    if (piece.cavity) cover(piece.cavity, layer(CAVITY, PIN))
    if (velocity) body.setLinvel(vector(velocity), true)
    if (spin) body.setAngvel(vector(spin), true)
    const state: PieceState = {
      id,
      kind,
      ...(draw !== id && { specimen: draw }),
      position,
      rotation,
      velocity: velocity ?? [0, 0, 0],
      spin: spin ?? [0, 0, 0],
      asleep: false,
    }
    this.live.pieces.set(id, {
      state,
      handles: [body.handle],
      outside,
      watched: false,
      rested: false,
      braces: [],
    })
    this.live.touches.set(id, new Map())
    return id
  }
  /** Take a piece off the field, back to a player or out of the match. */
  remove(id: number) {
    this.requireOpen()
    const record = this.live.pieces.get(id)
    if (!record) return
    for (const body of this.bodies(record)) {
      for (let i = 0; i < body.numColliders(); i++) this.owners.delete(body.collider(i).handle)
      this.world.removeRigidBody(body)
    }
    this.live.pieces.delete(id)
    this.specimens.delete(id)
    this.live.touches.delete(id)
    this.live.struck.delete(id)
    this.forget('piece', id)
    for (const robot of this.live.robots) {
      robot.holds = robot.holds.filter((h) => h.piece !== id)
      robot.pressed.delete(id)
    }
    for (const inside of this.live.regions.values()) inside.delete(id)
    for (const feeder of this.live.feeders.values())
      if (feeder.waiting === id) feeder.waiting = undefined
    if (record.state.gate !== undefined) this.syncMounts(record.state.gate)
  }
  private specimen(kind: string, id: number) {
    const spec = this.sampleSpec(kind, id)
    return { spec, compiled: compile(spec) }
  }
  private sampleSpec(kind: string, id: number) {
    const stock = this.spec.pieces[kind]
    let spec = samplePiece(stock, kind, id, this.spec.variation)
    // A positive variation must never make a calibrated pair active
    // (more kinetic energy after a bounce than before it).
    if (stock.surfaceRestitution && stock.material.restitution > 0) {
      let maximum = 1
      for (const [surface, e] of Object.entries(stock.surfaceRestitution)) {
        const nominal = this.spec.surfaces?.[surface]?.restitution
        const actual = this.field.surfaces?.[surface]?.restitution
        if (e && actual && nominal)
          maximum = Math.min(maximum, (stock.material.restitution * nominal) / (e * actual))
      }
      if (spec.material.restitution > maximum)
        spec = { ...spec, material: { ...spec.material, restitution: maximum } }
    }
    return spec
  }
  private piece(id: number) {
    return this.specimens.get(id)!.compiled
  }
  /** Fixed solids near a point, for a chassis that hangs among them. */
  fixedAround(at: Vec3, room: number) {
    return this.clashes.around(at, room)
  }
  /** Every field solid near a point, with the velocity of those that move. */
  solidsAround(at: Vec3, room: number): FieldSolid[] {
    this.clashes.syncFixtures(this.fixtureAt)
    const slide = ({ surface }: { surface?: string }) =>
      surface === undefined ? 1 : (this.field.surfaces?.[surface]?.friction ?? 1)
    return [
      ...this.clashes.around(at, room).map((wall) => ({ wall, slide: slide(wall) })),
      ...this.clashes.around(at, room, true).map((wall): FieldSolid => {
        const { id } = wall.party as { id: string }
        const solid = { wall, slide: slide(wall) }
        const joint = this.faces.get(id)
        if (joint) return { ...solid, joint }
        const { from, to, due } = this.live.fixtures.get(id)!
        if (!due) return solid
        const drift = (p: Vec3) => {
          const local = relative(from, { position: p, rotation: identity })
          return add(rest, add(compose(to, local).position, p, -1), 1 / (due * this.dt))
        }
        return { ...solid, drift }
      }),
    ]
  }
  /** Physical definition for this live piece. Treat it as immutable. */
  pieceSpec(id: number): PieceSpec {
    this.requireOpen()
    const specimen = this.specimens.get(id)
    if (!specimen) throw new Error(`Unknown piece ${id}`)
    return specimen.spec
  }

  /** Read only. Each entry stays the same object for the piece's whole life. */
  get pieces(): Readonly<PieceState>[] {
    return Array.from(this.live.pieces.values(), (p) => p.state)
  }
  get(id: number): Readonly<PieceState> | undefined {
    return this.live.pieces.get(id)?.state
  }
  /** Everything within 2 cm of a piece, and any wheel or grip on it. */
  touching(id: number): Party[] {
    const touches = this.live.touches.get(id)
    const found = touches ? Array.from(touches.keys(), (i) => this.parties[i]) : []
    const impact = this.live.pieces.get(id)?.impact
    if (Array.isArray(impact)) {
      for (const k of impact) if (!found.some((p) => sameParty(p, k.other))) found.push(k.other)
    } else if (impact) found.push(impact.other)
    for (const { other } of this.live.pieces.get(id)?.mountContacts ?? [])
      if (!found.some((p) => sameParty(p, other))) found.push(other)
    const wheels = this.live.pieces.get(id)?.fieldTreads
    if (wheels)
      for (const { other } of wheels) if (!found.some((p) => sameParty(p, other))) found.push(other)
    this.live.robots.forEach((robot, i) => {
      for (const party of this.wheelsOn(robot, i, id)) found.push(party)
    })
    return found
  }
  /** Sparse surface indentations for rendering, all in world metres.
   * Read only contacts with measured travel. The normal solver remains
   * authoritative for opposed plates and for the cover on a soft wheel. */
  pressurePatches(): ReadonlyMap<number, readonly Pick<Contact, 'at' | 'normal' | 'depth'>[]> {
    this.requireOpen()
    const result = new Map<number, Pick<Contact, 'at' | 'normal' | 'depth'>[]>()
    const put = (id: number, at: Vec3, normal: Vec3, depth: number) => {
      if (!(depth > 0)) return
      let patches = result.get(id)
      if (!patches) result.set(id, (patches = []))
      patches.push({ at, normal, depth })
    }
    for (const [id, record] of this.live.pieces) {
      if (record.plates) for (const c of record.plates) put(id, c.at, c.normal, c.depth)
      if (record.pairLoads?.length)
        for (const { other } of record.pairLoads) {
          if (other.type !== 'piece') continue
          const peer = this.live.pieces.get(other.id)
          if (!peer) continue
          const a = this.piece(id),
            b = this.piece(other.id)
          const delta = add(peer.state.position, record.state.position, -1)
          const span = length(...delta),
            depth = a.reach + b.reach - span
          if (depth > 0 && span > 0) {
            const normal = add(rest, delta, 1 / span)
            const first = columnCompliance(a, a.reach)!
            const fraction = first / (first + columnCompliance(b, b.reach)!)
            put(id, add(record.state.position, normal, a.reach), normal, depth * fraction)
          }
        }
      if (record.treads && record.state.holder === undefined)
        for (const c of record.treads) put(id, c.at, c.normal, c.depth)
      for (const { at, normal, depth, force, other } of record.braces) {
        if (!depth || force <= 0) continue
        const surface = this.parties[other]
        if (surface.type === 'piece') {
          if (record.pairLoads?.some((c) => c.other.id === surface.id)) continue
          const neighbor = this.live.pieces.get(surface.id)
          if (!neighbor) continue
          const a = this.piece(id).parts[0].skin.stiffness
          const b = this.piece(surface.id).parts[0].skin.stiffness
          put(id, at, normal, (depth * b) / (a + b))
          put(surface.id, add(at, normal, -depth), add(rest, normal, -1), (depth * a) / (a + b))
        } else put(id, at, normal, depth)
      }
    }
    this.live.robots.forEach(({ motion, holds }, seat) => {
      if (!holds.length) return
      const shafts = mechanismOf(this.specs[seat]).shafts(motion.to)
      for (const { piece: id } of holds) {
        const piece = this.piece(id)
        if (piece.chain) continue
        const { state } = this.live.pieces.get(id)!
        for (const patch of wheelDents(shafts, pressedBody(piece, state))) {
          const stiffness = shafts[patch.shaft].stiffness
          const skin = piece.parts[patch.solid].skin.stiffness
          put(id, patch.at, patch.normal, (patch.depth * stiffness) / (stiffness + skin))
        }
      }
    })
    return result
  }
  /** Reactions on moving fixtures in the last rigid step. Trace only solved
   * contacts. Include side impacts in the group even when neither piece
   * supports the other's weight. */
  fixtureLoads(pieces: readonly Readonly<PieceState>[] = this.pieces, only?: string) {
    this.requireOpen()
    type Load = { impulses: Wrench[]; contacts: Map<number, Contact[]> }
    const loads = new Map<string, Load>()
    const included = new Set(pieces.map((p) => p.id))
    const pending = new Set(included)
    for (const id of pending) {
      const record = this.live.pieces.get(id)
      if (!record || !this.nearFixture(record, only)) continue
      const group = new Set([id])
      const contacts = new Map<number, Contact[]>()
      const faces = new Map<string, Contact[]>()
      let free = true
      for (const member of group) {
        pending.delete(member)
        const body = this.live.pieces.get(member)
        if (!body?.incoming || this.robotOn(member)) free = false
        const points = this.contacts(member)
        contacts.set(member, points)
        for (const c of points) {
          const p = c.other
          if (p.type === 'piece' && included.has(p.id)) group.add(p.id)
          else if (p.type === 'fixture' && this.movingBounds.has(p.id)) {
            let list = faces.get(p.id)
            if (!list) faces.set(p.id, (list = []))
            list.push(c)
          } else free = false
        }
      }

      for (const [fixture, points] of faces) {
        if (only && fixture !== only) continue
        let load = loads.get(fixture)
        if (!load) loads.set(fixture, (load = { impulses: [], contacts: new Map() }))
        for (const [member, cs] of contacts) load.contacts.set(member, cs)
        if (free && faces.size === 1) {
          // Internal impulses cancel. The only support gets the full reaction
          // including shear, even when several corners or crates touch it.
          for (const member of group)
            load.impulses.push(this.freeReaction(this.live.pieces.get(member)!))
        } else {
          // A shared impact already has a resolved pressure distribution.
          // With multiple supports only direct normal loads are attributable.
          for (const { at, normal, force } of points)
            load.impulses.push({
              at,
              impulse: add(rest, normal, force * this.dt),
              angularImpulse: rest,
            })
        }
      }
    }
    return loads
  }

  private nearFixture(record: PieceRecord, only?: string) {
    if (
      record.fieldContact ||
      record.impact ||
      record.plates?.length ||
      record.solids?.contacts?.length
    )
      return true
    for (const i of this.live.touches.get(record.state.id)!.keys()) {
      const p = this.parties[i]
      if (p.type === 'fixture' && (only ? p.id === only : this.movingBounds.has(p.id))) return true
    }
    return false
  }

  private freeReaction({ state: to, incoming }: PieceRecord): Wrench {
    const from = incoming!
    const { mass, center, drag } = this.piece(to.id)
    const before = add(from.position, rotate(from.rotation, center))
    const after = add(to.position, rotate(to.rotation, center))
    // Reduce both momenta to the midpoint of the COM path, where gravity
    // and the step's drag impulse act. The free couple includes spin and
    // the change in orbital momentum as the centre of mass moves.
    const at = add(rest, add(before, after), 0.5)
    const speed = length(...from.velocity)
    const loss = !from.asleep && drag && speed >= 0.05 ? dragLoss(drag, mass, speed, this.dt) : 0
    let impulse = add(rest, from.velocity, mass + loss)
    impulse = add(impulse, to.velocity, -mass)
    impulse = add(impulse, [0, -gravity, 0], mass * this.dt)
    const spin = add(this.heavy(from, from.spin), this.heavy(to, to.spin), -1)
    const sweep = cross(add(before, after, -1), add(from.velocity, to.velocity))
    return { at, impulse, angularImpulse: add(spin, sweep, mass / 2) }
  }

  /** Every point where a piece presses on a surface, including powered field
   *  treads. For robot wheels see `dents`. */
  contacts(id: number): Contact[] {
    const contacts = this.solvedContacts(id, true)
    const record = this.live.pieces.get(id)
    if (record?.pairLoads)
      for (const pressure of record.pairLoads) {
        const index = contacts.findIndex((c) => sameParty(c.other, pressure.other))
        if (index >= 0) {
          const hard = contacts[index]
          contacts[index] = { ...hard, force: hard.force + pressure.force, depth: pressure.depth }
        } else contacts.push({ ...pressure })
      }
    if (record?.mountContacts?.length) contacts.push(...record.mountContacts)
    const treads = record?.fieldTreads
    if (treads?.length) contacts.push(...treads)
    return contacts.length > 1 ? combineContacts(contacts) : contacts
  }
  private solvedContacts(id: number, includeBraces: boolean) {
    this.requireOpen()
    const record = this.live.pieces.get(id)
    const found: Contact[] = []
    if (!record) return found
    if (record.fieldContact)
      return Array.isArray(record.fieldContact) ? [...record.fieldContact] : [record.fieldContact]
    if (Array.isArray(record.impact)) found.push(...record.impact)
    else if (record.impact) found.push(record.impact)
    const plates = record.plates
    if (plates && includeBraces) found.push(...plates)
    if (record.separating) return found
    if (record.solids?.driven) {
      const points = record.solids.contacts
      return points && includeBraces ? points.slice() : (points ?? found)
    }
    const { parts } = this.piece(record.state.id)
    this.meetings(
      'solved',
      record,
      () => true,
      ({ at, normal, depth, load, solved, part, other }) => {
        if (
          !solved() ||
          plates?.some(
            (c) => sameParty(c.other, this.parties[other]) && dot(c.normal, normal) > 0.8,
          )
        )
          return
        // A separating piece has no remaining hard impulse. The same
        // stale manifold can be viewed from either end of this pair.
        const peer = this.parties[other]
        if (peer.type === 'piece' && this.live.pieces.get(peer.id)?.separating) return
        // Pin-only bore panels use the bare Rapier spring. The additional
        // deep-compression response only acts on the outside skin.
        const firm = part < 0 ? Infinity : parts[part].skin.firm
        const give = Math.max(0, depth)
        // Rapier's total counts the last of its iterations twice. `braceDeep`
        // supplies the share above the solver's own spring.
        const n = this.world.numSolverIterations
        const spring = (load * n) / (n + 1)
        const paired = record.pairLoads?.some((c) => sameParty(c.other, this.parties[other]))
        const force =
          spring * (!includeBraces || paired || give < 0.1 * firm ? 1 : rise(give, firm))
        found.push({ other: this.parties[other], at, normal, depth: give, force })
      },
    )
    return found
  }
  private *wheelsOn(robot: RobotState, id: number, piece: number): Iterable<Party> {
    const hold = robot.holds.find((h) => h.piece === piece)
    if (hold) yield { type: 'robot', id, link: mechanismOf(this.specs[id]).links[hold.link] }
    const found = robot.pressed.get(piece)
    if (!found) return
    for (const [i, load] of found.press.shafts.entries())
      if (load > 0) yield { type: 'robot', id, link: this.specs[id].rollers[i].link }
  }
  private robotOn(piece: number) {
    if (this.live.pieces.get(piece)?.mountContacts?.length) return true
    for (const i of this.live.touches.get(piece)!.keys())
      if (this.parties[i].type === 'robot') return true
    const { robots } = this.live
    for (let i = 0; i < robots.length; i++) {
      const { pressed, holds } = robots[i]
      if (pressed.has(piece)) return true
      for (let j = 0; j < holds.length; j++) if (holds[j].piece === piece) return true
    }
    return false
  }

  /** The same without those that are only close. Rapier lists pairs from 2 cm. */
  private leaning(piece: number) {
    if (!this.robotOn(piece)) return false
    const record = this.live.pieces.get(piece)!
    if (record.mountContacts?.length) return true
    if (
      this.live.robots.some((r) => r.pressed.has(piece) || r.holds.some((h) => h.piece === piece))
    )
      return true
    let found = false
    const robot = (i: number) => this.parties[i].type === 'robot'
    this.meetings({ supportGap: 0.001 }, record, robot, () => (found = true))
    return found
  }

  // Robots -----------------------------------------------------------------

  addRobot(spec: RobotSpec, chassis: Chassis, pose: string | readonly number[]) {
    this.requireOpen()
    const id = this.specs.length
    if (id >= robotLimit) throw new Error(`A world holds ${robotLimit} robots`)
    spec = varyRobot(spec, id, this.spec.tolerances)
    const mechanism = mechanismOf(spec)
    const motion = mechanism.start(chassisOf(chassis), jointsOf(mechanism, pose))
    this.live.robots.push(this.build(spec, id, motion))
    this.specs.push(spec)
    const robot = this.control(spec, id)
    this.robots.push(robot)
    return robot
  }
  private build(spec: RobotSpec, id: number, motion: MechanismState): RobotState {
    const mechanism = mechanismOf(spec)
    const hands = new Set(spec.rollers.map((r) => r.link))
    // Preserve the world's calibration wherever the design does not name a stock.
    const material = this.spec.robot ?? { friction: 0.45, restitution: 0.75 }
    const bodies = mechanism.links.map((link, i) => {
      let parts: readonly (Solid & Pick<LinkCollider, 'surface'>)[] = spec.colliders.filter(
        (c) => c.link === link,
      )
      if (!parts.length && link === 'base') parts = [bumper(spec)]
      if (!parts.length) return
      const { position, rotation } = motion.to[i]
      const body = this.world.createRigidBody(
        R.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(...position)
          .setRotation(quaternion(rotation)),
      )
      // Even with an intake bolted to it, the chassis is no hand. An arm may
      // bring a piece down inside its outline.
      const member = link !== 'base' && hands.has(link) ? handOf(id) : frameOf(id)
      for (const part of parts) {
        const { surface } = part
        const contact =
          surface === undefined ? material : (this.spec.surfaces?.[surface] ?? surfaces[surface])
        for (const desc of colliders([part])) {
          finish(desc, contact).setCollisionGroups(layer(member, PIECE))
          this.own(this.world.createCollider(desc, body).handle, { type: 'robot', id, link })
        }
      }
      return body.handle
    })
    return {
      motion,
      bodies,
      mode: { run: 'idle', output: 0, strain: 0 },
      holds: [],
      pressed: new Map(),
    }
  }
  /** Put a different robot in a slot, as when a driver takes over from another
   *  team. Whatever the old one held is let go where it is. A `Track` keeps one
   *  design per slot, so start a new one. Give a chassis pose to put it there at
   *  once. `drive` would sweep it through everything on the way. */
  swapRobot(id: number, spec: RobotSpec, pose: string | readonly number[], chassis?: Chassis) {
    this.requireOpen()
    const old = this.live.robots[id]
    if (!old) throw new Error(`Unknown robot slot ${id}`)
    // Resolve the design and initial pose before releasing the old robot's grip.
    spec = varyRobot(spec, id, this.spec.tolerances)
    const mechanism = mechanismOf(spec)
    const motion = mechanism.start(
      chassisOf(chassis ?? old.motion.chassis),
      jointsOf(mechanism, pose),
    )
    for (const hold of [...old.holds]) this.letGo(old, id, hold)
    for (const handle of old.bodies) {
      if (handle === undefined) continue
      const body = this.world.getRigidBody(handle)
      for (let i = 0; i < body.numColliders(); i++) this.owners.delete(body.collider(i).handle)
      this.world.removeRigidBody(body)
    }
    this.forget('robot', id)
    this.live.robots[id] = this.build(spec, id, motion)
    this.bumped[id] = []
    this.specs[id] = spec
    for (const record of this.live.pieces.values()) {
      if (record.inside?.robot === id) record.inside = undefined
      record.solids?.inside.forEach((apart, i, all) => {
        if (apart?.robot === id) all[i] = undefined
      })
      this.clearOf(record, id)
    }
    return (this.robots[id] = this.control(spec, id))
  }
  // A piece that finds itself inside a new robot is let out instead of fired out.
  private clearOf(record: PieceRecord, id: number) {
    if (record.state.holder !== undefined || record.inside) return
    const layers = frameOf(id) | handOf(id)
    if (record.solids) {
      for (const i of record.handles.keys()) this.freeSolid(record, i, id)
      return
    }
    if (this.overlap(record, id, layers) > 0) record.inside = { robot: id, layers }
    this.meet(record, record.inside ? layers : 0)
  }
  private readonly sweepSeats: boolean[] = []
  private control(spec: RobotSpec, id: number) {
    this.sweepSeats[id] = this.spec.sweptTreads ?? spec.rollers.some((r) => r.swept)
    return new RigidRobot(id, spec, mechanismOf(spec), this.live.robots[id], this)
  }

  // Feeders and regions ----------------------------------------------------

  // Rapier resolves loose pieces against a gate, but neither a fixed nor a
  // kinematic gate can stop a kinematic link. Build the same obstacle in the
  // arm solver on occupancy changes, in field order even after a restore.
  private syncMounts(changed?: string) {
    if (!this.mounts.length || (changed !== undefined && !this.mounts.includes(changed))) return
    this.clashes.setMounted(
      this.mounts.flatMap((gate) => {
        const id = this.waiting(gate)
        if (id === undefined) return []
        const { state, solids } = this.live.pieces.get(id)!
        const { body } = this.pieceSpec(id)
        if (!solids) return obstacle(body, id, state)
        return body.flatMap(({ shape, rotation }, i) =>
          obstacle([{ shape, rotation }], id, solids.now[i]),
        )
      }),
    )
  }

  /** Bring a feeder's next piece. A gated one waits for `open`. Ask for a gate
   *  on any feeder to place its piece by hand with `present`. */
  feed(id: string, launch: Launch & { gate?: boolean } = {}) {
    this.requireOpen()
    const feeder = this.spec.feeders?.find((f) => f.id === id)
    const state = this.live.feeders.get(id)
    if (!feeder || !state) throw new Error(`Unknown feeder ${id}`)
    if (state.waiting !== undefined || state.used >= (feeder.supply ?? Infinity)) return
    const {
      position = feeder.at,
      rotation = feeder.rotation,
      velocity = feeder.velocity,
      spin = feeder.spin,
      bend,
    } = launch
    const piece = this.add(feeder.piece, { position, rotation, velocity, spin, bend })
    state.used++
    if (launch.gate ?? feeder.gate) {
      const record = this.live.pieces.get(piece)!
      for (const body of this.bodies(record)) body.setBodyType(R.RigidBodyType.Fixed, false)
      record.release = { velocity: record.state.velocity, spin: record.state.spin }
      stopAtGate(record)
      record.state.gate = id
      state.waiting = piece
      this.syncMounts(id)
    }
    return piece
  }
  /** Move the piece a feeder is holding, as a player's hand does. It arrives
   *  with the next step and passes through the field, never through pieces. */
  present(id: string, pose: Pose) {
    this.requireOpen()
    const piece = this.waiting(id)
    const record = piece === undefined ? undefined : this.live.pieces.get(piece)
    if (!record) return
    if (this.mounts.includes(id)) throw new Error('Cannot move a piece on a fixed mount')
    const { position, rotation } = poseOf(pose)
    this.bodies(record).forEach((body, i) => {
      if (!body.isKinematic()) body.setBodyType(R.RigidBodyType.KinematicPositionBased, true)
      const solid = record.solids?.now[i]
      const to = solid && compose({ position, rotation }, relative(record.state, solid))
      body.setNextKinematicTranslation(vector(to?.position ?? position))
      body.setNextKinematicRotation(quaternion(to?.rotation ?? rotation))
    })
    record.carried = true
  }
  /** A feeder's player takes hold of a loose piece, to `present` or remove it. */
  take(id: string, piece: number) {
    this.requireOpen()
    const state = this.live.feeders.get(id)
    if (!state) throw new Error(`Unknown feeder ${id}`)
    const record = this.live.pieces.get(piece)
    if (
      !record ||
      record.state.holder !== undefined ||
      record.state.gate !== undefined ||
      state.waiting !== undefined
    )
      return false
    for (const robot of this.live.robots) robot.pressed.delete(piece)
    if (record.solids) this.drive(record, record.solids, false)
    record.braces = []
    for (const body of this.bodies(record))
      body.setBodyType(R.RigidBodyType.KinematicPositionBased, false)
    stopAtGate(record)
    record.state.gate = id
    state.waiting = piece
    this.syncMounts(id)
    return true
  }
  /** Let go of the piece a feeder is holding. */
  open(id: string, launch: Pick<Launch, 'velocity' | 'spin'> = {}) {
    this.requireOpen()
    const state = this.live.feeders.get(id)
    if (!state) throw new Error(`Unknown feeder ${id}`)
    const piece = state.waiting
    const record = piece === undefined ? undefined : this.live.pieces.get(piece)
    if (!record) return
    const feeder = this.spec.feeders!.find((f) => f.id === id)!
    const { state: thrown } = record
    const velocity = vectorOf(
      'velocity',
      launch.velocity ?? record.release?.velocity ?? feeder.velocity ?? rest,
    )
    const spin = vectorOf('spin', launch.spin ?? record.release?.spin ?? feeder.spin ?? rest)
    state.waiting = undefined
    record.release = undefined
    thrown.asleep = false
    thrown.velocity = velocity
    thrown.spin = spin
    this.bodies(record).forEach((body, i) => {
      body.setBodyType(R.RigidBodyType.Dynamic, true)
      const solid = record.solids?.now[i]
      if (solid) {
        solid.velocity = this.velocityOf(thrown, solid.position)
        solid.spin = spin
      }
      body.setLinvel(vector(solid?.velocity ?? velocity), true)
      body.setAngvel(vector(thrown.spin), true)
    })
    thrown.gate = undefined
    if (record.mountContacts) record.mountContacts = undefined
    this.syncMounts(id)
    return piece
  }
  /** Piece a feeder is holding at its gate. */
  waiting(id: string) {
    return this.live.feeders.get(id)?.waiting
  }
  /** Pieces that have settled in a region, oldest first. */
  settled(region: string): number[] {
    const spec = this.spec.regions?.find((r) => r.id === region)
    const inside = this.live.regions.get(region)
    if (!spec || !inside) throw new Error(`Unknown region ${region}`)
    const due = this.live.steps - Math.round((spec.dwell ?? 0.25) * this.rate)
    return Array.from(inside)
      .filter(([, since]) => since <= due)
      .sort((a, b) => a[1] - b[1] || a[0] - b[0])
      .map(([id]) => id)
  }

  // Simulation -------------------------------------------------------------

  /** Run whole steps for a span of game time and carry the remainder. Chassis
   *  and fixture targets set beforehand are reached on the last step. */
  advance(seconds: number) {
    this.requireOpen()
    if (!Number.isFinite(seconds) || seconds < 0)
      throw new RangeError('Expected a finite, nonnegative duration')
    const total = this.live.carry + seconds * this.rate
    const count = Math.floor(total + 1e-12)
    if (!Number.isSafeInteger(this.live.steps + count)) throw new RangeError('Too many steps')
    this.live.carry = Math.max(0, total - count)
    if (!count) {
      this.bumped = []
      return (this.knocks = [])
    }
    for (const { motion } of this.live.robots) motion.due = count
    for (const fixture of this.live.fixtures.values()) if (fixture.due) fixture.due = count
    const knocks: Knock[] = []
    const bumped: Clash[][] = []
    for (let i = 0; i < count; i++) {
      this.step()
      knocks.push(...this.knocks)
      this.bumped.forEach((met, id) => {
        const all = (bumped[id] ??= [])
        for (const clash of met) {
          const old = all.findIndex((c) => c.link === clash.link && sameParty(c.other, clash.other))
          if (old < 0) all.push(clash)
          else if (all[old].speed < clash.speed) all[old] = clash
        }
      })
    }
    this.bumped = bumped
    return (this.knocks = knocks)
  }

  /** Let every joint controller move its own setpoint by one step. */
  plan() {
    return this.live.robots.map((robot, id) => {
      this.feedWheels(robot, id)
      const { motion } = robot
      mechanismOf(this.specs[id]).advanceMotion(motion, this.dt)
      return { goal: motion.axes.map((a) => a.q), pace: motion.axes.map((a) => a.speed) }
    })
  }

  /** Put the links where the forces on each robot took them. */
  private placeRobots(moved: readonly MovedRobot[]) {
    this.live.robots.forEach((robot, id) => {
      const { motion } = robot
      const { chassis, links, bends, joints, velocity, center } = moved[id]
      const { mass, half, halfLength = half } = this.specs[id]
      motion.chassis = motion.target = chassis
      motion.to = [...links]
      motion.measured = joints.map((j) => ({ ...j }))
      motion.velocity = { ...velocity }
      motion.support = {
        mass,
        center,
        inertia: [
          (mass * (half ** 2 + 0.09)) / 3,
          (mass * (halfLength ** 2 + half ** 2)) / 3,
          (mass * (halfLength ** 2 + 0.09)) / 3,
        ],
      }
      for (const hold of robot.holds) {
        if (this.live.pieces.get(hold.piece)!.solids) continue
        if (this.live.touches.get(hold.piece)?.size)
          this.unloadGrip(hold, motion.from[hold.link], motion.to[hold.link])
      }
      // The springs moved with everything else. Pieces and sensors see where they are.
      motion.flex?.forEach((s, i) => {
        const { link, displacement, rotation, velocity: v, spin } = s
        const from = { link, displacement, rotation, velocity: v, spin }
        const still: Vec3 = [0, 0, 0]
        Object.assign(s, bends[i], { from, impulse: still, twist: still })
      })
    })
    this.bumped = moved.map((m) => [...m.hits])
    const robots = this.live.robots.map(({ motion }, id) => ({
      motion,
      mechanism: mechanismOf(this.specs[id]),
    }))
    if (this.spec.reactions && this.live.pieces.size) this.squeezeRobots(robots)
    return this.targetLinks(robots)
  }
  step(
    repairs?: readonly (Shove | undefined)[],
    planar?: PlanarPair,
    moved?: readonly MovedRobot[],
  ) {
    this.requireOpen()
    for (const robot of this.live.robots) {
      if (robot.loads) robot.loads.length = 0
      if (robot.carried) robot.carried.length = 0
    }
    if (!moved) for (const joint of this.loadJoints()) joint.run(this.dt)
    this.moveFixtures()
    const shafts = moved ? this.placeRobots(moved) : this.moveRobots(repairs, planar)
    const settings = this.spec.tolerances
    const candidates: TreadCandidate[] | undefined = this.sweepSeats.includes(true) ? [] : undefined
    if (candidates || settings?.motorDrift || settings?.gripDrift)
      shafts.forEach((wheels, seat) =>
        wheels.forEach((wheel, shaft) => {
          const roller = this.specs[seat].rollers[shaft]
          const slot = roller.driftSlot ?? shaft
          const gain = motorFactor(settings, seat, wheel.coupling?.train.slot ?? slot, this.time)
          const grip = gripFactor(settings, seat, slot, this.time)
          wheel.friction *= grip
          if (wheel.treads) wheel.treadGrip = grip
          if (this.sweepSeats[seat] && !wheel.coupling) {
            const duty = this.live.robots[seat].motion.command[shaft]
            const command = duty * roller.inward * roller.speed * gain
            sampleMotor(wheel, command, roller.speed, this.dt)
          } else wheel.target *= gain
        }),
      )
    // Append fixed rows after sampling robot commands. Only actual seats
    // take part in attaching, drive reactions and roller programs.
    this.drives?.append(shafts, this.dt)
    const stations = this.drives ? new Map<number, Station>() : undefined
    const around = shafts.map((s) => surround(s, !!candidates))
    const pairs: PiecePair[] = []
    for (const record of this.live.pieces.values()) {
      if (record.treads) record.treads.length = 0
      if (record.fieldTreads) record.fieldTreads.length = 0
      if (record.pairLoads) record.pairLoads.length = 0
      if (record.mountContacts) record.mountContacts.length = 0
      if (record.solids) this.pressSolids(record, record.solids, shafts, around)
      else this.pressPiece(record, shafts, around, pairs, candidates, stations)
    }
    if (this.mounts.length) this.readMountContacts()
    const stationExits: (() => void)[] = []
    if (stations)
      for (const [seat, { close, loads }] of stations) {
        // Deterministic, independent of the order the feeder received ids.
        loads.sort(
          ({ body: { center: a } }, { body: { center: b } }) =>
            a[0] - b[0] || a[1] - b[1] || a[2] - b[2],
        )
        // A clear sphere crossing a powered opening uses the same trajectory
        // integration as a free shot. If even one encounters a wall or another
        // ball, retry the whole station with supports and a shared motor load.
        if (loads.every((l) => l.radius && !l.supports.length && !l.braces.length)) {
          const group = loads.map(({ record }) => ({ record, close }))
          const finish = this.pressTransits(group, shafts, around, true)
          if (finish) {
            stationExits.push(finish)
            continue
          }
        }
        const result = pressStation(
          shafts[seat],
          loads,
          this.dt,
          gravity,
          this.drives!.cores[seat - this.live.robots.length],
        )
        // A uniform force acts at the mean of Rapier's substep starts.
        // For pressure released earlier, match its time with a fraction
        // applied up front. Keep the rest in the rigid solve so supports
        // respond to it. Never defer a load until after the constraints.
        const mid = 0.5 - 0.5 / this.world.numSolverIterations
        result.forEach((found, i) => {
          const { record } = loads[i]
          if (found && found.centroid !== undefined && found.centroid < mid) {
            const body = this.body(record)
            if (!body.mass()) body.recomputeMassPropertiesFromColliders()
            const share = 1 - found.centroid / mid
            const early = add(rest, found.impulse, share)
            const turn = add(rest, found.twist, share)
            body.applyImpulse(vector(early), true)
            body.applyTorqueImpulse(vector(turn), true)
            this.push(record, add(found.impulse, early, -1), add(found.twist, turn, -1))
            this.addGripContact(record.state, found.impulse, found.twist)
            // This path still needs drag. Record the external impulse
            // after the step, before hard contact momentum is measured.
            stationExits.push(() => {
              ;(this.treadImpulses ??= new Map()).set(record, early)
            })
          } else if (found) this.pushContact(record, found.impulse, found.twist)
          this.reportPress(record, shafts, close, found)
        })
      }
    const finishTreads = candidates?.length
      ? this.pressTransits(candidates, shafts, around)
      : undefined
    if (this.foam && this.live.pieces.size > 1) this.balanceBalls()
    if (pairs.length) this.pressPairs(pairs)
    this.live.robots.forEach(({ motion }, i) => {
      motion.output = shafts[i].map((s, k) => {
        const { inward, speed } = this.specs[i].rollers[k]
        if (this.loaded.has(s)) return s.speed / (inward * speed)
        if (s.coupling) return unloaded(s, this.dt) / (inward * speed)
        if (s.motor) {
          // An unloaded motor also has to spin up its shaft inertia.
          const limit = (s.pull * this.dt) / treadMass
          return (s.speed + clamp(s.target - s.speed, -limit, limit)) / (inward * speed)
        }
        return settings?.motorDrift ? s.target / (inward * speed) : motion.drive[k]
      })
    })
    this.drives?.finish(shafts, this.loaded, this.dt)
    this.loaded.clear()
    const contactForces = this.pushed.length
    const rolling = this.drag()
    this.world.integrationParameters.maxCcdSubsteps = this.treadImpulses || this.flying() ? 1 : 0
    const impacts: AirHit[] = []
    const predicted =
      rolling &&
      predictBallPairs(
        {
          world: this.world,
          dt: this.dt,
          gravity,
          ahead,
          live: this.live,
          owners: this.owners,
          parties: this.parties,
          excludedPairs: this.excludedPairs,
          piece: (id) => this.piece(id),
          robotOn: (id) => this.robotOn(id),
          velocityAt: (p, x) => this.velocityAt(p, x),
        },
        rolling,
        impacts,
      )
    this.floorImpacts(impacts, contactForces, rolling)
    for (const hit of impacts) this.applyImpact(hit, 1 - hit.time * this.rate)
    const spinning = this.freeSpins(impacts, contactForces)
    this.keepLoads()
    try {
      this.world.step(
        this.queue,
        this.live.variants || this.pressureFaces.size || this.excludedPairs.size
          ? this.pairFilter
          : undefined,
      )
    } finally {
      for (const handle of this.excludedPairs.keys())
        this.world.getCollider(handle).setActiveHooks(R.ActiveHooks.NONE)
      this.excludedPairs.clear()
      if (predicted)
        for (const body of predicted) {
          body.setSoftCcdPrediction(0)
          if (!body.isCcdEnabled()) body.enableCcd(true)
        }
    }
    this.trustBalanced()
    if (spinning) for (const finish of spinning) finish()
    for (const finish of stationExits) finish()
    finishTreads?.()
    // Compare solver reports with the actual change in momentum before
    // clearing externally applied tread, flight and spring forces.
    this.readTouches()
    if (this.world.integrationParameters.maxCcdSubsteps) this.finishGlides(impacts)
    for (const hit of impacts) {
      this.applyImpact(hit, hit.time * this.rate)
      this.reportImpact(hit)
    }
    if (this.faces.size && this.live.pieces.size) this.shareImpacts(this.faces)
    this.fieldBraces.clear()
    this.contactsOnRobots()
    this.treadImpulses = undefined
    for (const handle of this.pushed) {
      const body = this.world.getRigidBody(handle)
      body.resetForces(false)
      body.resetTorques(false)
    }
    this.pushed = []
    this.live.steps++
    for (const record of this.live.pieces.values()) this.read(record)
    for (const knock of this.knocks) this.braceDeep(knock)
    for (const knock of this.knocks) this.pinch(knock)
    this.live.robots.forEach((robot, i) => this.grip(robot, i))
    this.watch()
  }

  // Resolve only isolated landings. Keep rolling, squeezing, driving and
  // interactions with other moving bodies in the contact solver.
  private floorImpacts(
    impacts: AirHit[],
    contactForces: number,
    rolling?: ReadonlySet<PieceRecord>,
  ) {
    // A supported ball can pick up one gravity step of downward speed.
    const falling = -gravity * this.dt
    for (const record of this.live.pieces.values()) {
      const { state } = record
      if (
        state.asleep ||
        state.velocity[1] >= falling ||
        record.carried ||
        record.solids ||
        record.plates?.length ||
        record.treads?.length ||
        record.fieldTreads?.length ||
        record.pairLoads?.length ||
        this.treadImpulses?.has(record) ||
        rolling?.has(record) ||
        !this.looseBall(record)
      )
        continue
      if (contactForces) {
        const index = this.pushed.indexOf(record.handles[0])
        if (index >= 0 && index < contactForces) continue
      }
      const body = this.body(record)
      const ball = body.collider(0)
      if (this.excludedPairs.has(ball.handle) || this.pressureFaces.has(ball.handle)) continue
      const result = resolveEdges(
        this.world,
        ball,
        state,
        this.piece(state.id),
        !this.live.steps,
        gravity,
        ahead,
        this.live.variants,
      )
      if (
        !result ||
        body.softCcdPrediction() ||
        impacts.some((h) => h.a === record || ('b' in h && h.b === record)) ||
        (this.live.robots.length && this.robotOn(state.id)) ||
        result.faces.some(
          (c) =>
            this.live.rollerCores?.has(c.handle) ||
            this.parties[this.owners.get(c.handle)!]?.type !== 'fixture',
        )
      )
        continue
      const { correction, twist, hits, faces } = result
      if (dot(correction, correction) || dot(twist, twist)) this.push(record, correction, twist)
      ball.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS)
      this.excludedPairs.set(ball.handle, new Set(faces.map((c) => c.handle)))
      for (const { face, ...hit } of hits)
        impacts.push({ a: record, wall: this.owners.get(face.handle)!, ...hit })
    }
  }

  // A powered contact or moving support may perform work at a different
  // point during this tick. Only recover the motion of a loose sphere.
  private finishGlides(impacts: AirHit[]) {
    for (const [id, touching] of this.live.touches) {
      if (!touching.size) continue
      const r = this.live.pieces.get(id)!
      const { state } = r
      if (
        state.asleep ||
        !dot(state.spin, state.spin) ||
        r.carried ||
        r.solids ||
        r.plates?.length ||
        r.treads?.length ||
        r.fieldTreads?.length ||
        this.treadImpulses?.has(r) ||
        !this.looseBall(r)
      )
        continue
      let fixed = false
      for (const i of touching.keys()) {
        const p = this.parties[i]
        if (p.type === 'piece') continue
        if (p.type !== 'fixture' || this.movingBounds.has(p.id)) {
          fixed = false
          break
        }
        fixed = true
      }
      if (!fixed || impacts.some((h) => h.a === r || ('b' in h && h.b === r))) continue
      const spec = this.piece(id)
      const radius = centred(spec)
      if (radius) completeGlide(this.world, this.body(r), state, radius, spec.inertia[0], gravity)
    }
  }

  // Rapier 0.20 limits rotation to π/4 per tick in its solver. A
  // centred sphere sweeps the same volume at any spin. Scalar inertia
  // also lets us integrate the applied torque without gyroscopic terms.
  private freeSpins(impacts: AirHit[], contactForces: number) {
    const limit = ((Math.PI / 4) * this.rate) ** 2
    // A leading impulse can put a slower ball over the limit.
    const struck = impacts.length ? new Set<AirHit['a']>() : undefined
    if (struck)
      for (const hit of impacts) {
        struck.add(hit.a)
        if ('b' in hit) struck.add(hit.b)
      }
    let spinning: (() => void)[] | undefined
    for (const record of this.live.pieces.values()) {
      const { state } = record
      if (state.asleep || state.gate !== undefined || state.holder !== undefined) continue
      if (
        dot(state.spin, state.spin) <= limit &&
        !this.treadImpulses?.has(record) &&
        !struck?.has(record)
      )
        continue
      if (record.solids || record.carried || record.plates?.length) continue
      // The prefix before drag() contains ordinary wheel, grip and
      // compression forces. A swept transit uses split impulses instead.
      if (contactForces) {
        const index = this.pushed.indexOf(record.handles[0])
        if (index >= 0 && index < contactForces) continue
      }
      const stock = this.piece(state.id)
      if (!centred(stock)) continue

      // Sample after the leading shares of tread and air impacts. Their
      // remaining impulses still act normally after this integration.
      const body = this.body(record)
      const w = body.angvel()
      const torque = body.userTorque()
      const start: Vec3 = [w.x, w.y, w.z]
      const change = add(rest, [torque.x, torque.y, torque.z], this.dt / stock.inertia[0])
      // Under constant torque, angular speed is convex in time. Check
      // the first and last substeps to catch even a brief clamp.
      const first = add(start, change, 1 / this.world.numSolverIterations)
      const end = add(start, change)
      if (dot(first, first) <= limit && dot(end, end) <= limit) continue

      spinning ??= []
      spinning.push(() => {
        // A speculative manifold can be unloaded. Even a tiny normal
        // impulse, below the knock threshold, leaves the solve intact.
        let loaded = false
        const ball = body.collider(0)
        this.world.narrowPhase.contactPairsWith(ball.handle, (other) => {
          this.world.contactPair(ball, this.world.getCollider(other), (m) => {
            for (let i = 0; i < m.numContacts(); i++) {
              if (m.contactImpulse(i) || m.contactTangentImpulseX(i) || m.contactTangentImpulseY(i))
                loaded = true
            }
          })
        })
        if (loaded) return
        const mean = add(start, change, 0.5)
        const speed = length(...mean)
        const angle = (speed * this.dt) % (4 * Math.PI)
        const delta = speed ? turn(add(rest, mean, 1 / speed), angle) : identity
        body.setRotation(quaternion(normalize(multiply(delta, state.rotation))), false)
        body.setAngvel(vector(end), false)
      })
    }
    return spinning
  }

  // An impulse J at t moves a free body by (dt - t) J/m this tick.
  // Apply that fraction before integration and the rest afterwards.
  // Two free bodies receive equal and opposite linear impulses.
  private applyImpact(hit: AirHit, fraction: number) {
    const { a, impulse, normal, ra, rb } = hit
    const push = add(rest, impulse, fraction)
    const turn = cross(push, normal)
    const first = this.body(a)
    // Before the first step, Rapier has yet to apply the specified mass.
    if (!first.mass()) first.recomputeMassPropertiesFromColliders()
    first.applyImpulse(vector(add(rest, push, -1)), true)
    first.applyTorqueImpulse(vector(add(rest, turn, ra)), true)
    if ('b' in hit) {
      const second = this.body(hit.b)
      if (!second.mass()) second.recomputeMassPropertiesFromColliders()
      second.applyImpulse(vector(push), true)
      second.applyTorqueImpulse(vector(add(rest, turn, rb)), true)
    }
  }

  private reportImpact(hit: AirHit) {
    const { a, load, time, normal, ra } = hit
    const at = add(add(a.state.position, a.state.velocity, time), normal, ra)
    const point = 'point' in hit ? hit.point : add(at, [0, -gravity, 0], (time * time) / 2)
    const force = load * this.rate
    let mass = this.piece(a.state.id).mass
    let j: number
    if ('wall' in hit) j = hit.wall
    else {
      const { b } = hit
      const i = this.owners.get(this.body(a).collider(0).handle)!
      j = this.owners.get(this.body(b).collider(0).handle)!
      b.impact = {
        other: this.parties[i],
        at: point,
        normal: add(rest, normal, -1),
        depth: 0,
        force,
      }
      mass = Math.min(mass, this.piece(b.state.id).mass)
    }
    const contact = { other: this.parties[j], at: point, normal, depth: 0, force }
    if (Array.isArray(a.impact)) a.impact.push(contact)
    else a.impact = a.impact ? [a.impact, contact] : contact
    if (force >= 4 * gravity * mass) this.reportKnock(a.state.id, j, load, point)
  }

  /** Whether anything could pass through a wall within a step. Looking for that
   *  costs a quarter of the step. Contacts are found `ahead` of time, so a slower
   *  piece meets the wall anyway, and a held one rides on the hand. */
  private flying() {
    for (const { state, solids } of this.live.pieces.values()) {
      if (state.asleep || state.gate !== undefined || (state.holder !== undefined && !solids))
        continue
      if (solids) {
        // One end of a piece that bends can whip round while the rest is slow.
        if (solids.riding) continue
        for (const { velocity, spin } of solids.now)
          if (length(...velocity) + 0.05 * length(...spin) > ahead * this.rate) return true
        continue
      }
      if (length(...state.velocity) + 0.2 * length(...state.spin) > ahead * this.rate) return true
    }
    return false
  }

  private body(record: { handles: readonly number[] }) {
    return this.world.getRigidBody(record.handles[0])
  }
  private bodies(record: PieceRecord) {
    return record.handles.map((handle) => this.world.getRigidBody(handle))
  }

  // Extra skin springs are applied as user forces inside Rapier. Retain the
  // matching fixture impulses only until the normal contact solve concludes.
  private readonly fieldBraces = new Map<number, Contact[]>()

  /** Let a latched part go. */
  release(id: string) {
    const joint = this.joints.get(id)
    if (!joint) throw new Error(`Unknown field joint ${id}`)
    joint.release()
  }
  /** Give every jointed part the loads that pieces put on it in the last step. */
  loadJoints(): Jointed[] {
    if (!this.joints.size) return []
    const loads = this.fixtureLoads()
    return [...this.joints.values()].map((joint) => {
      joint.begin(this.dt, (id) => loads.get(id)?.impulses ?? [])
      return joint
    })
  }

  private moveFixtures() {
    for (const joint of this.joints.values())
      for (const [id, pose] of joint.poses()) {
        const fixture = this.live.fixtures.get(id)!
        const still = pose.position.every((v, i) => v === fixture.from.position[i])
        if (still && pose.rotation.every((v, i) => v === fixture.from.rotation[i])) continue
        fixture.to = pose
        fixture.due = 1
      }
    for (const fixture of this.live.fixtures.values()) {
      if (!fixture.due) continue
      const t = 1 / fixture.due--
      const { from, to } = fixture
      const pose =
        t === 1
          ? to
          : {
              position: add(from.position, add(to.position, from.position, -1), t),
              rotation: partway(from.rotation, to.rotation, t),
            }
      this.targetFixture(fixture, pose)
    }
  }

  private targetFixture(fixture: { handle: number; from: Pose }, pose: Pose) {
    fixture.from = pose
    const body = this.world.getRigidBody(fixture.handle)
    body.setNextKinematicTranslation(vector(pose.position))
    body.setNextKinematicRotation(quaternion(pose.rotation))
  }

  /** A piece can arrest a chassis by transmitting pressure to a wall or
   * another robot. Use the unloaded gaps and the proposed link motions
   * before the kinematic targets are sent to the rigid-body solver. */
  private squeezeRobots(robots: { motion: MechanismState; mechanism: Mechanism }[]) {
    const pairs: Squeeze[] = []
    let treads: ReturnType<typeof dentCandidates> | undefined
    // Copy accepted points into plates before the next collision test.
    let scratch: InstanceType<typeof R.ShapeContact> | undefined
    this.pressureFaces.clear()
    const near: ReturnType<typeof linkGroup>[] = []
    const fixtures: LinkBounds[] = []
    let room = ahead
    for (const [id, radius] of this.movingBounds) {
      const { handle, from } = this.live.fixtures.get(id)!
      const body = this.world.getRigidBody(handle)
      const t = body.translation(),
        q = body.rotation()
      const position: Vec3 = [t.x, t.y, t.z]
      const travel = length(...add(from.position, position, -1))
      const angle = length(...turnBetween(from.rotation, [q.x, q.y, q.z, q.w]))
      room = Math.max(room, travel + angle * radius + 0.002)
      fixtures.push({ position, radius })
    }
    if (fixtures.length) near.push(linkGroup(fixtures))
    for (const { motion, mechanism } of robots) {
      const { spec } = mechanism
      const links: LinkBounds[] = []
      const spans = plateSpans(spec, mechanism)
      for (let i = 0; i < spans.length; i++) {
        if (!spans[i]) continue
        const { position } = motion.from[i]
        const travel = length(...add(motion.to[i].position, position, -1))
        const angle = length(...turnBetween(motion.to[i].rotation, motion.from[i].rotation))
        room = Math.max(room, travel + angle * spans[i] + 0.002)
        links.push({ position, radius: spans[i] })
      }
      if (links.length) near.push(linkGroup(links))
    }
    // Include moving supports which start outside a ball's own sweep.
    if (this.sweepSeats.includes(true)) this.movingRange = room
    for (const record of this.live.pieces.values()) {
      const prior = record.plates
      if (prior) {
        this.body(record).collider(0).setActiveHooks(R.ActiveHooks.NONE)
        record.plates = undefined
      }
      const { state } = record
      if (
        record.solids ||
        record.inside ||
        state.holder !== undefined ||
        state.gate !== undefined ||
        record.outside !== 1
      )
        continue
      const { id, position } = state
      const stock = this.piece(id)
      const range = stock.reach + room
      // Rollers can reach a wall beyond the last rigid link.
      const onWheels = stock.body[0].shape.type === 'ball' && !!record.treads?.length
      if (!onWheels && !nearLink(near, position, range)) continue
      const possible: { collider: InstanceType<typeof R.Collider>; other: Plate['other'] }[] = []
      let seat: number | undefined
      let separate = false
      this.world.collidersWithAabbIntersectingAabb(
        vector(state.position),
        { x: range, y: range, z: range },
        (collider) => {
          const index = this.owners.get(collider.handle)
          const other = index === undefined ? undefined : this.parties[index]
          if (!other || other.type === 'piece') return true
          if (other.type === 'robot') {
            if (seat !== undefined && other.id !== seat) separate = true
            seat = other.id
          } else {
            if (
              !this.live.variants?.get(collider.handle)?.has(state.kind) &&
              this.live.variants?.has(collider.handle)
            )
              return true
            separate = true
          }
          possible.push({ collider, other })
          return true
        },
      )
      if (
        !onWheels &&
        (!separate || seat === undefined) &&
        (stock.body[0].shape.type !== 'ball' || possible.length < 3)
      )
        continue
      const own = this.body(record).collider(0)
      const plates: Plate[] = []
      // Links of one robot cannot form an opposed pair by themselves.
      // Keep sleeping contacts for the wake test and prior dents for unloading.
      const enclosureOnly =
        !separate && !state.asleep && !prior?.length && stock.body[0].shape.type === 'ball'
      let vertical: Plate[] | undefined
      for (const { collider, other } of possible) {
        const hit = own.contactCollider(collider, room, scratch)
        if (!hit) continue
        scratch = hit
        const y = hit.normal1.y
        const upright = Math.abs(y) > 0.7
        if (upright) {
          if (stock.body[0].shape.type !== 'ball' || onWheels) continue
          if (other.type === 'robot') {
            const { motion } = robots[other.id]
            if (other.link !== 'base' || !motion.support || motion.target.firm || y < 0.94) continue
          } else if (y > -0.94 || !collider.parent()?.isFixed()) continue
        }
        const { normal1: n, point1: p, point2: q, distance } = hit
        const normal: Vec3 = [n.x, n.y, n.z]
        const curved = stock.body[0].shape.type === 'ball' && curvedSide(collider, normal)
        if (enclosureOnly && !enclosureFace({ curved, normal })) continue
        let at: Vec3 = [q.x, q.y, q.z]
        if (stock.body[0].shape.type === 'box') {
          // A box manifold can nominate an arbitrary corner. Use the
          // loaded face under the centre wherever that projection lies
          // in the physical contact patch, avoiding a fictitious couple.
          const center = collider.projectPoint(vector(state.position), false)?.point
          if (center) {
            const point: Vec3 = [center.x, center.y, center.z]
            const d = add(point, at, -1)
            if (Math.abs(dot(d, [n.x, n.y, n.z])) < 0.001 && length(...d) < stock.reach) at = point
          }
        }
        let travel = rest
        if (other.type === 'robot') {
          const { motion, mechanism } = robots[other.id]
          const index = mechanism.indexOf(other.link)
          const local = relative(motion.from[index], { position: at, rotation: identity })
          travel = add(compose(motion.to[index], local).position, at, -1)
        } else {
          const fixture = collider.parent()!
          if (fixture.isKinematic()) {
            const start = fixture.translation(),
              r = fixture.rotation()
            const local = relative(
              { position: [start.x, start.y, start.z], rotation: [r.x, r.y, r.z, r.w] },
              { position: at, rotation: identity },
            )
            travel = add(compose(this.live.fixtures.get(other.id)!.from, local).position, at, -1)
          }
        }
        // A sleeping sphere otherwise misses the first response when a
        // moving link reaches it, even though the link advances a full step.
        if (
          !upright &&
          state.asleep &&
          other.type === 'robot' &&
          stock.body[0].shape.type === 'ball' &&
          -dot(normal, travel) > Math.max(0, distance)
        )
          this.body(record).wakeUp()
        const list = upright ? (vertical ??= []) : plates
        list.push({
          other,
          at,
          collider: collider.handle,
          friction: own.friction() * collider.friction(),
          support: [p.x, p.y, p.z],
          normal,
          travel,
          gap: distance,
          curved,
        })
      }
      // A grounded sphere can lift a supported chassis. Solve one
      // opposed pair only where both flat faces back the same diameter.
      if (vertical && vertical.length >= 2 && plates.length < 2) {
        const [u, v, w] = state.velocity
        const travel: Vec3 = [u * this.dt, (v - gravity * this.dt) * this.dt, w * this.dt]
        const above = vertical.filter((p) => !p.curved && p.other.type === 'robot')
        const below = vertical.filter((p) => !p.curved && p.other.type === 'fixture')
        if (above.length === 1 && below.length > 0) {
          const top = above[0]
          top.bearing = prior?.find(
            (p) => sameParty(top.other, p.other) && dot(top.normal, p.normal) > 0.95,
          )?.force
          // A side impact can leave a ball already deep in a bumper.
          // Do not turn that intersection into stored spring energy.
          // Start the load from a free gap or the solver tolerance, then
          // carry it until these same opposing contacts release.
          const entering = top.gap >= -0.001 || top.bearing !== undefined
          const pair = entering && squeeze(id, stock, [top, ...below], travel, undefined, true)
          if (pair) {
            // The undeformed sphere can reach a second fixed layer
            // behind the floor. Only the nearest face carries weight.
            const ground = pair.ends.find((p) => p.other.type === 'fixture')!
            if (below.length > 1)
              pair.covered = below.filter(
                (p) =>
                  p !== ground && p.gap >= ground.gap && dot(p.normal, ground.normal) > 1 - 1e-6,
              )
            pairs.push(pair)
            continue
          }
        }
      }
      if (!plates.length || (plates.length === 1 && !onWheels)) continue
      const [u, v, w] = state.velocity
      const motion: Vec3 = [u * this.dt, (v - gravity * this.dt) * this.dt, w * this.dt]
      // Treads can complete an enclosure only with a flat face or a dent
      // still unloading around a panel edge. Opposed plates solve independently.
      let wheels: { normal: Vec3; travel?: Vec3 }[] | undefined
      if (onWheels && (prior?.length || plates.some(enclosureFace))) {
        treads ??= dentCandidates(
          robots.flatMap(({ motion, mechanism }) => mechanism.rollers(motion, this.dt)),
        )
        const shafts = treads(stock, state)
        const patches = wheelDents(shafts, pressedBody(stock, state))
        // Count a shaft once. If its loaded rings straddle the ball,
        // their axial components oppose. Use the direction nearest
        // the wheel plane in their cone, keeping one-sided edge loads.
        wheels = []
        for (let i = 0; i < patches.length;) {
          const { shaft } = patches[i]
          const r = shafts[shaft]
          let normal = patches[i++].normal
          let axial = dot(normal, r.axis)
          while (patches[i]?.shaft === shaft) {
            const next = patches[i++].normal
            const a = dot(next, r.axis)
            if (a * axial < 0) {
              const radial = add(normal, r.axis, -axial)
              normal = add(rest, radial, 1 / length(...radial))
              axial = 0
            } else if (Math.abs(a) < Math.abs(axial)) {
              normal = next
              axial = a
            }
          }
          wheels.push({ normal })
          // A centred roller can drive a first contact by traction alone.
          if (!r.friction || !r.pull || !r.target) continue
          const run = cross(normal, r.axis)
          const v = add(r.velocity, run, r.target / length(...run))
          // Traction can turn a reaction only within the friction cone.
          // Keep the full surface travel for the first-contact lookahead.
          const t = add(v, normal, -dot(v, normal))
          const speed = length(...t)
          if (speed < 1e-7) continue
          const load = add(normal, t, -r.friction / speed)
          wheels.push({
            normal: add(rest, load, 1 / length(...load)),
            travel: add(rest, v, this.dt),
          })
        }
      }
      if (
        !wheels?.length &&
        !plates.some((p) => p.other.type === 'robot' || this.movingBounds.has(p.other.id))
      )
        continue
      // Losing one roller opens an escape path immediately. A face
      // already indented by this ball must unload through the spring.
      if (wheels?.length && prior?.length)
        for (const p of plates)
          if (
            p.gap < 0 &&
            prior.some((q) => q.depth > 0 && sameParty(p.other, q.other) && continuesDent(p, q))
          )
            p.unloading = true
      const pair = squeeze(id, stock, plates, motion, wheels)
      if (!pair) continue
      pairs.push(pair)
      // A ball in a corner can carry two independent opposed loads. Keep
      // their rows adjacent, without counting seams on either face twice.
      if (pair.enclosure || plates.length < 4 || stock.body[0].shape.type !== 'ball') continue
      const side = plates.filter((p) => Math.abs(dot(pair.axis, p.normal)) < 0.2)
      if (side.length < 2) continue
      const across = squeeze(id, stock, side, motion)
      if (across && !across.enclosure && Math.abs(dot(pair.axis, across.axis)) < 0.1)
        pairs.push(across)
    }
    if (!pairs.length) return
    solveSqueezes(robots, pairs, this.dt, (s, contacts, normalImpulse) => {
      const { piece: id, ends } = s
      const record = this.live.pieces.get(id)!
      const collider = this.body(record).collider(0)
      collider.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS)
      const masked = new Set((s.enclosure?.mask ?? ends).map((e) => e.collider))
      if (s.covered) for (const p of s.covered) masked.add(p.collider)
      this.pressureFaces.set(collider.handle, masked)
      // An approaching pair can have no physical load yet. Keep the
      // collision filter for this step without reporting a phantom load.
      record.plates = contacts.filter((c) => c.force > 0 || c.depth > 0)
      if (!record.plates.length) return
      record.braces = record.braces.filter(
        (b) => !contacts.some((p) => sameParty(p.other, this.parties[b.other])),
      )
      // A wheel and the loaded faces must solve for slip together.
      // Use the normal-only result as preload. Each face takes half
      // the diametral travel and twice the whole-piece spring rate.
      const stock = this.piece(id)
      if (stock.body[0].shape.type === 'ball') {
        treads ??= dentCandidates(
          robots.flatMap(({ motion, mechanism }) => mechanism.shafts(motion.from)),
        )
        const shafts = treads(stock, record.state)
        // In an oblique jam, sliding on one face also changes the
        // compression at the others. Reuse the coupled contact solve.
        const wedged = !!s.enclosure && ends.some((p) => p.friction > 0)
        const ball = wedged || shafts.length ? pressedBody(stock, record.state) : undefined
        if (ball && (wedged || wheelDents(shafts, ball).length)) {
          const { skin } = stock.parts[0]
          const stiffness = 2 * (stock.plateStiffness ?? skin.stiffness / 2)
          const free = add(record.state.velocity, [0, -gravity, 0], this.dt)
          const velocity = add(free, normalImpulse, 1 / stock.mass)
          for (const [i, plate] of contacts.entries()) {
            const { other, at, normal, depth, force } = plate
            if (!force) continue
            const p = ends[i]
            const target = add(rest, p.travel, 1 / this.dt)
            // React only to closure beyond the normal-only prediction.
            const offset = dot(normal, add(velocity, target, -1))
            // Use the local slope for extra closure, leaving the damper unchanged.
            const gain = plateGain(s.limit, depth)
            const arm = Math.max(0, dot(normal, add(p.support, ball.center, -1)) - depth)
            record.braces.push({
              other: this.owners.get(p.collider)!,
              at: add(ball.center, normal, arm),
              normal,
              friction: p.friction,
              velocity: add(target, normal, offset),
              force,
              stiffness: stiffness * gain,
              relaxation: skin.relaxation / gain,
              preload: !!s.enclosure,
              plate,
            })
            plate.force = 0
            if (other.type === 'robot')
              this.pieceLoad(other.id, other.link, id, at, add(rest, normal, this.dt * force), true)
          }
          return
        }
      }
      const { impulse, twist, reactions, yawStop } = plateFriction(
        s,
        contacts,
        this.piece(id),
        record.state,
        normalImpulse,
        this.dt,
        gravity,
      )
      // Stop the incoming turn before Rapier integrates it. Spreading
      // this impulse over the step would still drive the corner through
      // the stop during the first substeps.
      if (yawStop) {
        this.body(record).applyTorqueImpulse({ x: 0, y: twist[1], z: 0 }, true)
        this.push(record, impulse, [twist[0], 0, twist[2]])
      } else if (dot(impulse, impulse) + dot(twist, twist) > 1e-18)
        this.push(record, impulse, twist)
      for (const [index, { other, at, normal, force }] of contacts.entries())
        if (other.type === 'robot' && force > 0) {
          this.pieceLoad(other.id, other.link, id, at, add(rest, normal, this.dt * force), true)
          const shear = reactions[index]
          if (dot(shear, shear) > 1e-18) this.pieceLoad(other.id, other.link, id, at, shear)
        }
    })
  }
  // Opposite links on the same robot can close on a loose sphere. Moving
  // the chassis cannot open that gap. Limit just the closing motors when
  // they would drive the two hard contacts past a firm squeeze.
  private stopPinchedJoints(
    robots: readonly ClashRobot[],
    start: readonly { q: readonly number[] }[],
  ) {
    // A contact key names a party, including its link. Only a repeated
    // robot bit can give us two different links for the same piece.
    let moving = 0
    for (const [i, { motion }] of robots.entries())
      if (motion.axes.some((a, k) => a.q !== start[i].q[k])) moving |= 1 << i
    if (!moving) return
    const limits: (number[] | undefined)[] = []
    for (const [id, nearby] of this.live.touches) {
      if (nearby.size < 2) continue
      let seen = 0,
        pairs = 0
      for (const key of nearby.keys()) {
        const party = this.parties[key]
        if (party.type !== 'robot') continue
        const bit = (1 << party.id) & moving
        pairs |= bit & seen
        seen |= bit
      }
      if (!pairs) continue
      const record = this.live.pieces.get(id)!
      if (!this.looseBall(record) || record.inside) continue
      const own = this.body(record).collider(0)
      const p = own.translation()
      const center: Vec3 = [p.x, p.y, p.z]
      const firm = this.piece(id).parts[0].firm
      const faces: { seat: number; link: number; n: Vec3; gap: number; mu: number }[] = []
      this.world.contactPairsWith(own, (c) => {
        const other = this.parties[this.owners.get(c.handle)!]
        if (other?.type !== 'robot' || !(pairs & (1 << other.id))) return
        // A manifold may predate a bounce. Recheck the actual hard
        // surfaces within Rapier's 1 mm tolerance. The compliant tread
        // alone does not qualify as a second rigid face.
        const hit = own.contactCollider(c, 0.001)
        if (!hit) return
        const { normal1: n, distance: gap } = hit
        const seat = other.id
        const { mechanism, motion } = robots[seat]
        const link = mechanism.indexOf(other.link)
        const normal: Vec3 = [n.x, n.y, n.z]
        const mu = own.friction() * c.friction()
        for (const b of faces) {
          if (seat !== b.seat || link === b.link) continue
          // The bisector must be inside both friction cones, otherwise
          // the ball is free to move out sideways from between the links.
          const cosine = -dot(normal, b.n)
          if (cosine <= 0 || 1 - cosine > (1 + cosine) * Math.min(mu, b.mu) ** 2 + 1e-6) continue
          // For opposite faces this is the unit normal. At an angle
          // project the gap change on both faces and average them.
          const axis = add(rest, add(normal, b.n, -1), 0.5)
          const aLever = mechanism.leverage(motion.from, link, center, axis)
          const bLever = mechanism.leverage(motion.from, b.link, center, axis)
          // Taking the difference at a common point cancels any shared
          // parent, even when that parent is a rotating joint.
          const stroke = motion.axes.map(
            (a, k) => (a.q - start[seat].q[k]) * (bLever[k] - aLever[k]),
          )
          const closing = stroke.reduce((s, d) => s + Math.max(d, 0), 0)
          // Independent slides can carry the ball together. Their
          // separating travel is available before reducing a stroke.
          const opening = stroke.reduce((s, d) => s - Math.min(d, 0), 0)
          // Use one firm dent across the pair. Do not spend the
          // solver's contact tolerance as extra travel.
          const dent = Math.max(0, -gap) + Math.max(0, -b.gap)
          const remaining = opening + Math.max(0, firm - dent)
          if (closing <= remaining + 1e-9) continue
          const f = remaining / closing
          const limit = (limits[seat] ??= motion.axes.map(() => 1))
          for (let k = 0; k < stroke.length; k++)
            if (stroke[k] > 0) limit[k] = Math.min(limit[k], f)
        }
        faces.push({ seat, link, n: normal, gap, mu })
      })
    }
    limits.forEach((limit, seat) => {
      if (!limit) return
      const { motion } = robots[seat]
      motion.axes.forEach((axis, k) => {
        if (limit[k] === 1) return
        const q = start[seat].q[k]
        axis.q = q + (axis.q - q) * limit[k]
        axis.speed = 0
      })
      motion.late = true
    })
  }
  private moveRobots(repairs?: readonly (Shove | undefined)[], planar?: PlanarPair) {
    const robots: ClashRobot[] = this.live.robots.map(({ motion }, id) => ({
      motion,
      mechanism: mechanismOf(this.specs[id]),
    }))
    const before = robots.map(({ motion, mechanism }, id) => {
      const { chassis } = motion,
        q = motion.axes.map((a) => a.q)
      this.feedWheels(this.live.robots[id], id)
      // The motor prediction consumes the last follow sample.
      const prescribed = motion.follow !== undefined
      mechanism.advanceMotion(motion, this.dt)
      // The drive integrates a changing speed. When it supplies exact pose
      // repairs, do not infer them from the outgoing velocity instead.
      const projection = repairs ? repairs[id] : driveProjection(chassis, motion, this.dt)
      return { chassis, q, prescribed, projection }
    })
    // A shortened stroke changes both the mount acceleration and the
    // grip velocity. Sample each only after limiting the motor.
    if (this.spec.reactions && robots.length && this.live.pieces.size)
      this.stopPinchedJoints(robots, before)
    robots.forEach(({ motion, mechanism }, id) => {
      const { chassis, projection } = before[id]
      mechanism.advanceLinks(motion, this.dt, chassis)
      const { holds } = this.live.robots[id]
      if (this.spec.reactions && holds.length) {
        const { flex } = motion
        const demands = (to: readonly Pose[], first: boolean, repair?: Shove) => {
          const shift = first ? projection : sweepRepair(motion, projection, repair)
          return holds.flatMap((hold) => {
            const record = this.live.pieces.get(hold.piece)!
            if (record.solids) return []
            const { link, limit, torsion } = hold
            const start = motion.from[link]
            const from =
              shift && !motion.target.firm
                ? projectMount(start, motion.from[0].position, shift)
                : start
            if (first && this.live.touches.get(hold.piece)?.size)
              this.unloadGrip(hold, from, to[link])
            if (!flex) return []
            // The grip velocity uses the seat centre at the end of the sweep.
            const { target: at, push, twist } = this.gripRequest(record, hold, from, to[link])
            const { mass, inertia } = this.piece(hold.piece)
            return [
              {
                link,
                at,
                push,
                twist,
                mass,
                inertia,
                rotation: record.state.rotation,
                limit: limit * this.dt,
                torsion: torsion * this.dt,
              },
            ]
          })
        }
        const predicted = demands(motion.to, true)
        if (flex) {
          const springs = mechanism.springs!
          let load = springs.carry(flex, motion.to, predicted, this.dt)
          if (load) {
            const { supported } = load
            motion.to = mechanism.solve(
              motion.chassis,
              motion.axes.map((axis) => axis.q),
              flex,
            )
            // Only the link prediction changes here. The piece receives
            // one capped impulse after the clash solver finishes.
            robots[id].regrip = {
              affected: (link) =>
                !motion.target.firm || supported.some((g) => mechanism.shareAxis(link, g.link)),
              replace: (chassis, q, repair) => {
                load?.undo()
                const to = mechanism.solve(chassis, q, flex)
                load = springs.carry(flex, to, demands(to, false, repair), this.dt)
              },
            }
          }
        }
      }
    })
    // Arms stop at whatever is solid, before a piece sees where they went.
    this.bumped = this.clashes.settle(robots, before, this.dt, this.fixtureAt, undefined, planar)
    // Carry the start of each link's sweep into the repaired frame. Otherwise
    // Rapier converts an overlap correction into kinematic velocity and can
    // launch a piece even when both bumpers were at rest.
    let shifted = false
    for (const [id, { motion, repair }] of robots.entries()) {
      const shift = sweepRepair(motion, before[id].projection, repair)
      if (!shift) continue
      shifted = true
      const origin = motion.from[0].position
      motion.from = motion.from.map((pose, i) => {
        const start = projectMount(pose, origin, shift)
        const handle = this.live.robots[id].bodies[i]
        if (handle !== undefined) {
          const body = this.world.getRigidBody(handle)
          body.setTranslation(vector(start.position), false)
          if (shift.yaw) body.setRotation(quaternion(start.rotation), false)
        }
        return start
      })
    }
    if (shifted) this.world.propagateModifiedBodyPositionsToColliders()
    if (this.spec.reactions && (robots.length || this.movingBounds.size) && this.live.pieces.size)
      this.squeezeRobots(robots)
    return this.targetLinks(robots)
  }
  /** Rapier sweeps every link from where it was to where it is going. */
  private targetLinks(robots: readonly { motion: MechanismState; mechanism: Mechanism }[]) {
    return robots.map(({ motion, mechanism }, id) => {
      this.live.robots[id].bodies.forEach((handle, i) => {
        if (handle === undefined) return
        const { position, rotation } = motion.to[i]
        const body = this.world.getRigidBody(handle)
        body.setNextKinematicTranslation(vector(position))
        body.setNextKinematicRotation(quaternion(rotation))
      })
      return mechanism.rollers(motion, this.dt)
    })
  }
  // The clash solver has already applied these impulses to the links.
  // Report the equal load on the piece, without a second drive reaction.
  private readMountContacts() {
    for (const [id, hits] of this.bumped.entries())
      for (const { other, link, loads } of hits) {
        if (other.type !== 'piece' || !loads) continue
        const piece = this.live.pieces.get(other.id)!
        const contacts = (piece.mountContacts ??= [])
        for (const { at, impulse } of loads) {
          const size = length(...impulse)
          if (size > 0)
            contacts.push({
              other: { type: 'robot', id, link },
              at,
              normal: add(rest, impulse, 1 / size),
              depth: 0,
              force: size * this.rate,
            })
        }
      }
  }
  private clashes: Clashes
  /** What each robot ran into during the last step or advance. */
  private bumped: Clash[][] = []
  private fixtureAt = (id: string) => this.live.fixtures.get(id)?.from
  /** Used by RigidRobot. */
  clashesOf(id: number): readonly Clash[] {
    return this.bumped[id] ?? []
  }
  /** Used by RigidRobot. */
  canSwing(id: number, to: readonly number[], { carry = true, avoid = [], ...swing }: Reach = {}) {
    this.requireOpen()
    const { motion, holds } = this.live.robots[id]
    const held = carry
      ? holds.flatMap(({ piece, link, rest }) => {
          const spec = this.piece(piece)
          if (spec.chain) return []
          // As in the layers above, a post goes up inside a hollow piece.
          if (!spec.cavity) return [{ link, rest, solids: spec.body }]
          return [
            { link, rest, solids: spec.body, pin: false },
            { link, rest, solids: spec.cavity, pin: true },
          ]
        })
      : []
    const beside = avoid.flatMap((piece) => {
      const state = this.live.pieces.get(piece)?.state
      return state ? obstacle(this.piece(state.id).body, piece, state) : []
    })
    const mechanism = mechanismOf(this.specs[id])
    return this.clashes.clear({ mechanism, motion }, to, { ...swing, held, beside }, this.fixtureAt)
  }

  private loaded = new Set<Shaft>()
  // Everything that squeezes one piece this step, solved together: the wheels
  // of every robot that can reach it, and the deep end of its other contacts.
  private reactions(
    piece: number,
    close: NearbyShaft[],
    braces?: PieceRecord['braces'],
  ): TreadReaction | undefined {
    if (!(
      this.spec.reactions ||
      (this.drives && close.some((c) => c.robot >= this.live.robots.length)) ||
      this.live.robots.some((r) => r.motion.flex) ||
      (this.faces.size && braces?.length)
    ))
      return
    let bands: Map<number, Contact> | undefined
    return (i, at, impulse, normal, depth, wheel) => {
      if (i < 0) {
        const brace = braces![-1 - i]
        const other = this.parties[brace.other]
        // The normal-only prediction already loaded this chassis.
        // Transfer only the correction and the shear.
        if (brace.plate) {
          brace.plate.force = Math.max(0, dot(impulse, normal) / this.dt)
          impulse = add(impulse, normal, -brace.force * this.dt)
        }
        if (other.type === 'robot') {
          if (brace.plate) this.correctLoad(other.id, other.link, piece, brace.plate.at, impulse)
          else this.hardLoad(other.id, other.link, piece, at, impulse)
        } else if (!brace.plate && other.type === 'fixture' && this.faces.has(other.id)) {
          let loads = this.fieldBraces.get(piece)
          if (!loads) this.fieldBraces.set(piece, (loads = []))
          loads.push({
            other,
            at,
            normal,
            depth: brace.depth ?? 0,
            force: dot(impulse, normal) * this.rate,
          })
        }
        return
      }
      const { robot, roller, shaft } = close[i]
      const field = this.drives?.state[robot - this.live.robots.length]?.[roller]
      const link = this.specs[robot]?.rollers[roller].link
      if (!field) this.pieceLoad(robot, link!, piece, at, impulse)
      if (!field && (!this.spec.reactions || depth <= 0)) return
      const record = this.live.pieces.get(piece)!
      const stiffness = this.piece(piece).parts[0].skin.stiffness
      const rim =
        (wheel !== undefined ? shaft.treads?.[wheel]?.stiffness : undefined) ?? shaft.stiffness
      const patch: PressurePatch = {
        at,
        normal,
        depth: (depth * rim) / (rim + stiffness),
      }
      if (field) {
        const force = Math.max(0, dot(impulse, normal) * this.rate)
        field.load += force
        const other = { type: 'fixture' as const, id: field.fixture }
        patch.other = other
        // Sum the normal impulse once per physical band over this tick.
        // The point and indentation describe its last contact sample.
        const key = wheel === undefined ? undefined : i * 64 + wheel
        const old = key === undefined ? undefined : bands?.get(key)
        if (old) Object.assign(old, patch, { force: old.force + force })
        else {
          const contact = { ...patch, other, force }
          const contacts = (record.fieldTreads ??= [])
          contacts.push(contact)
          if (key !== undefined) (bands ??= new Map()).set(key, contact)
        }
      } else if (record.state.holder !== undefined)
        patch.other = { type: 'robot', id: robot, link: link! }
      if (!record.solids && depth > 0) {
        const dents = (record.treads ??= [])
        dents.push(patch)
      }
    }
  }

  // A ball in a stack can carry pressure well below the knock threshold.
  // Supply only the share above the rigid spring. The rigid solver keeps
  // collision, restitution, friction and the reaction against each support.
  private balanceBalls() {
    type End = PressureBody & { record: PieceRecord; extra: Vec3 }
    const bodies = new Map<number, End>()
    const body = (r: PieceRecord) => {
      const { id } = r.state
      let end = bodies.get(id)
      if (!end) {
        const inverse = 1 / this.piece(id).mass
        const f = this.body(r).userForce()
        const acceleration: PressureBody['acceleration'] = [
          f.x * inverse,
          f.y * inverse - gravity,
          f.z * inverse,
        ]
        end = { record: r, inverse, acceleration, extra: rest }
        bodies.set(id, end)
      }
      return end
    }

    const pairs: (FoamPair & { a: End; b: End })[] = []
    let active = false
    const { touches, pieces } = this.live
    const t = this.dt * 0.5 * (1 - 1 / this.world.numSolverIterations)
    // Mobile supports share pressure with a chassis or a joint. Keep
    // those contacts in the existing reaction and paired spring solve.
    const eligible = (r: PieceRecord, spec: Compiled) => {
      const { id } = r.state
      if (r.plates || r.carried || this.robotOn(id) || !looseBall(r.state, spec)) return false
      if (this.movingBounds.size)
        for (const i of touches.get(id)!.keys()) {
          const p = this.parties[i]
          if (p.type === 'fixture' && this.movingBounds.has(p.id)) return false
        }
      return !!centred(spec)
    }
    for (const [id, touching] of touches) {
      if (!touching.size) continue
      const first = pieces.get(id)!
      for (const index of touching.keys()) {
        const other = this.parties[index]
        if (other.type !== 'piece' || other.id <= id) continue
        const second = pieces.get(other.id)!
        if (first.state.asleep && second.state.asleep) continue
        const a = this.piece(id),
          b = this.piece(other.id)
        if (!a.plateTravel || !b.plateTravel) continue
        const delta = add(second.state.position, first.state.position, -1)
        const span = a.reach + b.reach
        const depth = span - length(...delta)
        if (depth <= 0) continue
        const motion = add(second.state.velocity, first.state.velocity, -1)
        const remains = Math.min(depth, span - length(...add(delta, motion, this.dt)))
        if (remains <= 0) continue
        // Only a pair still compressed at the end of the step needs
        // the mobile support and robot checks on both spheres.
        const c = columnCompliance(a, a.reach)
        const d = columnCompliance(b, b.reach)
        if (!c || !d || !eligible(first, a) || !eligible(second, b)) continue
        // Use the mean lever over the rigid kick-then-drift substeps.
        const axis = add(delta, motion, t)
        const r = length(...axis)
        if (r < 1e-8) continue
        const base = (2 * Math.PI * softness) ** 2 / (1 / a.mass + 1 / b.mass)
        const radius = (a.reach * b.reach) / span
        const coefficient = radius / (c + d)
        const rate = Math.max(base, (radius * remains) / (c + d))
        if (rate > base) active = true
        pairs.push({
          a: body(first),
          b: body(second),
          normal: add(rest, axis, 1 / r),
          depth,
          base,
          coefficient,
          speed: -dot(motion, axis) / r,
          limit: rate * remains,
          force: 0,
        })
      }
    }
    if (!active) return
    const supports: SupportReaction[] = []
    // Other foam spheres belong to the pair solve above. Only fixed
    // surfaces and ordinary pieces can back it. Filter before reading
    // their manifolds, preserving Rapier's order for the remaining rows.
    const backing = (index: number) => {
      const p = this.parties[index]
      return p.type === 'fixture'
        ? !this.movingBounds.has(p.id)
        : p.type === 'piece' && pieces.has(p.id) && !this.piece(p.id).plateTravel
    }
    for (const a of [...bodies.values()]) {
      this.meetings('pressure', a.record, backing, ({ other, normal, load, solved, within }) => {
        if (!solved()) return
        const party = this.parties[other]
        let b: End | undefined
        if (party.type === 'piece') {
          const peer = pieces.get(party.id)
          if (!peer || !eligible(peer, this.piece(party.id))) return
          b = body(peer)
        }
        const relative = add(b?.record.state.velocity ?? rest, a.record.state.velocity, -1)
        if (!within(Math.min(0, -dot(normal, relative) * this.dt))) return
        supports.push({
          a,
          b,
          normal,
          force: 0,
          previous: (load * this.world.numSolverIterations) / (this.world.numSolverIterations + 1),
        })
      })
    }
    balance(pairs, supports, this.dt)
    const apply = (a: End, b: End, normal: Vec3, depth: number, force: number) => {
      const record = a.record
      a.extra = add(a.extra, normal, -force * this.dt)
      const at = add(record.state.position, normal, this.piece(record.state.id).reach)
      const other: Party = { type: 'piece', id: b.record.state.id }
      ;(record.pairLoads ??= []).push({ other, normal, at, depth, force })
    }
    for (const { a, b, normal, depth, force, base, coefficient } of pairs) {
      // The rigid spring already supplies base * d. Never add it twice.
      const extra = force - base * Math.sqrt(force / coefficient)
      if (extra <= 0) continue
      apply(a, b, normal, depth, extra)
      apply(b, a, add(rest, normal, -1), depth, extra)
    }
    for (const { record, extra } of bodies.values())
      if (dot(extra, extra) > 0) this.pushContact(record, extra, rest)
  }

  // Each knock has one owner. Remove the piece springs from the one-body
  // tread solve and share their impulses after all rollers and grips have
  // applied their loads. Rapier still supplies the ordinary contact and slip.
  private pressPairs(pairs: PiecePair[]) {
    const { dt } = this
    const body = (record: PieceRecord, loaded: boolean) => {
      const { state } = record
      const stock = this.piece(state.id)
      let velocity = state.velocity
      let torque = rest
      if (loaded) {
        const rigid = this.body(record)
        const f = rigid.userForce()
        const m = rigid.userTorque()
        velocity = add(velocity, [f.x, f.y, f.z], dt / stock.mass)
        torque = add(rest, [m.x, m.y, m.z], dt)
      }
      const center = add(state.position, rotate(state.rotation, stock.center))
      const radial =
        stock.body[0].shape.type === 'ball' &&
        length(...add(stock.body[0].at ?? rest, stock.center, -1)) < 1e-8
      const impulse: [number, number, number] = [0, 0, 0]
      const twist: [number, number, number] = [0, 0, 0]
      return { record, state, stock, velocity, torque, center, radial, impulse, twist }
    }
    type Body = ReturnType<typeof body>
    const bodies = new Map<PieceRecord, Body>()
    const get = (record: PieceRecord, loaded: boolean) => {
      let b = bodies.get(record)
      if (!b) bodies.set(record, (b = body(record, loaded)))
      return b
    }
    const end = (b: Body, center: Vec3, at: Vec3, normal: Vec3) => {
      const { state, stock } = b
      const twist = cross(add(at, center, -1), normal)
      const local = rotate(conjugate(state.rotation), twist)
      const [x, y, z] = stock.inertia
      const angular = rotate(state.rotation, [local[0] / x, local[1] / y, local[2] / z])
      const inverse = local.reduce((w, v, i) => w + (v * v) / stock.inertia[i], 1 / stock.mass)
      const speed = dot(b.velocity, normal) + dot(state.spin, twist) + dot(b.torque, angular)
      return { b, inverse, speed, twist, angular }
    }
    const supported = ({ state, plates }: PieceRecord) =>
      plates?.length || this.live.touches.get(state.id)?.size !== 1 || this.robotOn(state.id)
    // The isolated spring uses the two free velocities. With backing,
    // account for this tick's tread, grip, plate and fixture loads first.
    // Gravity cancels in relative motion.
    const t = 0.5 * dt * (1 - 1 / this.world.numSolverIterations)
    const rows = []
    for (const { a, b, brace } of pairs) {
      if (!(brace.force > 0) || (a.state.asleep && b.state.asleep)) continue
      if (a.pairLoads?.some((c) => c.other.id === b.state.id)) continue
      const hit = this.body(a).collider(0).contactCollider(this.body(b).collider(0), 0)
      if (!hit || hit.distance >= 0) continue
      const loaded = this.pushed.length > 0 && !!(supported(a) || supported(b))
      const left = get(a, loaded)
      const right = get(b, loaded)
      // Use the mean lever over Rapier's kick-then-drift substeps,
      // about a common point in the translating midpoint frame.
      const shift = add(rest, add(b.state.velocity, a.state.velocity, -1), t / 2)
      const l = add(left.center, shift, -1)
      const r = add(right.center, shift)
      const { point1: p, normal1: n } = hit
      // Flat manifolds can have several patches. Keep each lever instead
      // of applying the whole face load at a single arbitrary corner.
      let at: Vec3 = left.radial || right.radial ? [p.x, p.y, p.z] : brace.at
      let normal: Vec3 = [n.x, n.y, n.z]
      if (left.radial && right.radial) {
        const axis = add(r, l, -1)
        const span = length(...axis)
        if (span < 1e-8) continue
        normal = add(rest, axis, 1 / span)
        at = l
      }
      const u = end(left, l, at, normal)
      const v = end(right, r, at, normal)
      const give = dt * brace.stiffness * (0.01 + dt)
      rows.push({ u, v, normal, give, free: dt * brace.force, load: 0 })
    }
    // Project each implicit spring against the current response of *both*
    // bodies. Revisit a row when a neighbouring spring changes its closing
    // speed, but apply only the final impulses to Rapier.
    const speed = ({ b, speed, angular }: ReturnType<typeof end>, normal: Vec3) =>
      speed + dot(b.impulse, normal) / b.stock.mass + dot(b.twist, angular)
    const kick = ({ b, twist }: ReturnType<typeof end>, normal: Vec3, amount: number) => {
      for (let k = 0; k < 3; k++) {
        b.impulse[k] += normal[k] * amount
        b.twist[k] += twist[k] * amount
      }
    }
    for (let pass = 0; pass < (rows.length === 1 ? 1 : 16); pass++) {
      let largest = 0
      for (const row of rows) {
        const { u, v, normal, give, free, load } = row
        const inverse = u.inverse + v.inverse
        const closing = speed(u, normal) - speed(v, normal) + load * inverse
        row.load = Math.max(0, (free + give * closing) / (1 + give * inverse))
        const change = row.load - load
        if (!change) continue
        kick(u, normal, -change)
        kick(v, normal, change)
        largest = Math.max(largest, Math.abs(change) * inverse)
      }
      if (largest < 1e-8) break
    }
    for (const { record, impulse, twist } of bodies.values())
      if (dot(impulse, impulse) + dot(twist, twist) > 0) this.pushContact(record, impulse, twist)
  }

  private pressPiece(
    record: PieceRecord,
    all: readonly Shaft[][],
    around: readonly ReturnType<typeof surround>[],
    pairs?: PiecePair[],
    candidates?: TreadCandidate[],
    stations?: Map<number, Station>,
  ) {
    const { state } = record
    const { robots } = this.live
    if (state.gate !== undefined) return
    if (state.holder !== undefined) {
      const robot = robots[state.holder]
      this.carry(
        record,
        robot.holds.find((h) => h.piece === state.id)!,
        robot,
      )
    }
    const piece = this.piece(state.id)
    const { reach } = piece
    let nearby: NearbyShaft[] | undefined
    const swept =
      candidates &&
      !record.inside &&
      !record.plates &&
      !record.braces.length &&
      state.holder === undefined &&
      !record.carried &&
      centred(piece) &&
      piece.supportContact !== 'shaft'
    // Only start a local solve if some shaft can reach the incoming
    // sphere. Include downstream treads it could reach once accelerated.
    // Fixed shafts also need this margin during a blocked transit retry.
    const travel =
      swept || all.length > robots.length
        ? (Math.sqrt(dot(state.velocity, state.velocity)) + gravity * this.dt) * this.dt
        : 0
    let reachable = false
    const { position } = state
    for (let robot = 0; robot < all.length; robot++) {
      const { center, radius, spans } = around[robot]
      const margin =
        robot >= robots.length
          ? travel
          : swept && this.sweepSeats[robot]
            ? travel + around[robot].motion * this.dt
            : 0
      if (outsideReach(position, center, reach + radius + margin)) continue
      if (robot === state.holder || this.yields(record, robot)) continue
      const shafts = all[robot]
      for (let roller = 0; roller < shafts.length; roller++) {
        const shaft = shafts[roller]
        if (!nearShaft(position, reach, shaft, spans[roller], margin)) continue
        ;(nearby ??= []).push({ shaft, robot, roller })
        if (
          swept &&
          !reachable &&
          (this.spec.sweptTreads || this.specs[robot]?.rollers[roller].swept)
        ) {
          const speed = length(...shaft.velocity) + spans[roller] * length(...shaft.axisVelocity)
          reachable = nearShaft(position, reach, shaft, spans[roller], travel + speed * this.dt)
        }
      }
    }
    if (!nearby && !record.braces.length) return this.clearPress(state.id)
    const close = nearby ?? []
    // In a jam, order shafts across the loaded face. A tiny
    // difference in slip can decide which wheel loses contact first.
    const guide = close.length > 1 && record.braces.find((b) => b.preload)
    if (guide) {
      const [x, , z] = guide.normal
      close.sort(({ shaft: a }, { shaft: b }) => {
        const dx = a.center[0] - b.center[0],
          dz = a.center[2] - b.center[2]
        return x * dz - z * dx || a.center[1] - b.center[1] || x * dx + z * dz
      })
    } else if (close.length > 1 && close[0].robot !== close[close.length - 1].robot) {
      // Several robots can touch the same ball before its first plate
      // load. Do not let robot registration order select the first tread.
      close.sort(
        ({ shaft: a }, { shaft: b }) =>
          a.center[1] - b.center[1] || a.center[0] - b.center[0] || a.center[2] - b.center[2],
      )
    }
    let { braces } = record
    if (braces.length) {
      record.braces = []
      if (pairs && record.outside === 1 && !record.carried)
        braces = braces.filter((brace) => {
          const other = this.parties[brace.other]
          if (other.type !== 'piece') return true
          const b = this.live.pieces.get(other.id)
          if (!b || b.solids || b.outside !== 1 || b.carried || b.state.gate !== undefined)
            return true
          // Loose spheres always exchange their deep spring impulse. The
          // chassis reaction setting only opts other shapes into this path.
          if (!this.spec.reactions && !(this.looseBall(record) && this.looseBall(b))) return true
          pairs.push({ a: record, b, brace })
          return false
        })
    }
    // Gather neighbouring shafts out to a complete accelerated stride. Keep
    // that halo only if the free sphere can actually reach a swept tread.
    // Competing contacts on a conventional robot take the coupled path.
    const refine =
      swept && reachable && !close.some((c) => c.robot < robots.length && !this.sweepSeats[c.robot])
    if (swept && !refine) {
      if (this.spec.sweptTreads) close.length = 0
      else {
        let keep = 0
        for (const c of close)
          if (
            c.robot >= robots.length ||
            nearShaft(position, reach, c.shaft, around[c.robot].spans[c.roller])
          )
            close[keep++] = c
        close.length = keep
      }
    }
    const supports = close.length ? this.supports(record, () => true, refine ? 0 : 0.002) : []
    if (refine && !supports.length && close.some((c) => c.robot < robots.length)) {
      candidates.push({ record, close })
      return
    }
    const row = close[0]?.robot
    if (
      stations &&
      row >= robots.length &&
      !record.plates &&
      state.holder === undefined &&
      close.every((c) => c.robot === row)
    ) {
      let station = stations.get(row)
      if (!station) {
        const aligned = all[row].map((shaft, roller) => ({ robot: row, roller, shaft }))
        stations.set(row, (station = { close: aligned, loads: [] }))
      }
      station.loads.push({
        record,
        body: pressedBody(piece, state, state),
        radius: centred(piece),
        braces,
        supports,
        supportContact: piece.supportContact,
        react: this.reactions(state.id, station.close, braces),
      })
      return
    }
    const found =
      close.length || (braces.length && (!state.asleep || record.plates?.length))
        ? press(
            close.map((c) => c.shaft),
            braces,
            supports,
            pressedBody(piece, state, state),
            this.dt,
            gravity,
            piece.supportContact,
            this.reactions(state.id, close, braces),
          )
        : undefined
    // A wheel can lift the ball off a plate. Zero-load rows are not
    // reported by press, so explicitly return their predicted impulse.
    if (record.plates)
      for (const { plate, force } of braces) {
        if (!plate || plate.force || plate.other.type !== 'robot') continue
        this.pieceLoad(
          plate.other.id,
          plate.other.link,
          state.id,
          plate.at,
          add(rest, plate.normal, -force * this.dt),
        )
      }
    if (found) this.pushContact(record, found.impulse, found.twist)
    this.reportPress(record, all, close, found)
  }

  private movingRange = 0
  // External impulses split around Rapier's step must be removed from
  // its momentum change when measuring reactions against hard surfaces.
  private treadImpulses?: Map<PieceRecord, Vec3>

  private sweepGroup(candidates: TreadCandidate[]) {
    const near = new Map<Shaft, NearbyShaft>()
    for (const s of candidates) for (const c of s.close) near.set(c.shaft, c)
    const close = [...near.values()].sort((a, b) => a.robot - b.robot || a.roller - b.roller)
    const balls = candidates.map(({ record: { state } }) => ({
      state,
      stock: this.piece(state.id),
      react: this.reactions(state.id, close),
    }))
    const mean = 0.5 + 0.5 / this.world.numSolverIterations
    const transits = sweepTreads(
      balls,
      close.map((c) => c.shaft),
      this.dt,
      gravity,
      mean,
    )
    return transits.map((t) => ({ ...t, close }))
  }

  // A ball touching two machines couples them. Otherwise one hopper cannot
  // draw from the motors in another. Preserve global order for later impacts.
  private sweepGroups(
    candidates: TreadCandidate[],
    around: readonly ReturnType<typeof surround>[],
    trials: Map<number, SweepTrial>,
  ) {
    if (!trials.size && (candidates.length < 2 || this.live.robots.length < 2))
      return this.sweepGroup(candidates)
    const batches = new Map<number, number[]>()
    for (let i = 0; i < candidates.length; i++) {
      const close = candidates[i].close
      const seat = close[0].robot
      if (close.some((t) => t.robot !== seat)) return this.sweepGroup(candidates)
      let seats = batches.get(seat)
      if (!seats) batches.set(seat, (seats = []))
      seats.push(i)
    }
    if (batches.size === 1 && !trials.size) return this.sweepGroup(candidates)
    const transits: ReturnType<RigidWorld['sweepGroup']> = []
    for (const [seat, indices] of batches) {
      // Removing a blocked ball can leave another machine's entire solve
      // unchanged. Reuse its path only within this tick, with the same balls
      // in order and the same shaft inputs. Always recheck all obstructions.
      const prior = trials.get(seat)
      let group
      if (
        prior &&
        indices.length === prior.members.length &&
        indices.every((i, k) => candidates[i] === prior.members[k]) &&
        prior.motors.every(
          ({ shaft, speed, pull, target }) =>
            Object.is(shaft.speed, speed) &&
            Object.is(shaft.pull, pull) &&
            Object.is(shaft.target, target),
        )
      ) {
        group = prior.group
      } else {
        const members = indices.map((i) => candidates[i])
        group = this.sweepGroup(members)
        const motors = group[0].close.map(({ shaft }) => ({
          shaft,
          speed: shaft.speed,
          pull: shaft.pull,
          target: shaft.target,
        }))
        trials.set(seat, { members, motors, group })
      }
      for (let n = 0; n < group.length; n++) {
        const i = indices[n],
          turn = group[n]
        transits[i] = turn
        // A squeeze can accelerate a ball beyond its predicted transit.
        // Recombine if even one sample could reach the other machine.
        const reach = this.piece(candidates[i].record.state.id).reach + turn.travel
        for (const other of batches.keys()) {
          if (other === seat) continue
          const { center, radius, motion } = around[other]
          if (distanceSquared(center, turn.start) <= (radius + motion * this.dt + reach) ** 2)
            return this.sweepGroup(candidates)
        }
      }
    }
    return transits
  }
  private pressTransits(
    candidates: TreadCandidate[],
    all: readonly Shaft[][],
    around: readonly ReturnType<typeof surround>[],
    station = false,
    trials = new Map<number, SweepTrial>(),
  ): (() => void) | undefined {
    const transits = station
      ? this.sweepGroup(candidates)
      : this.sweepGroups(candidates, around, trials)
    const paths = new Map(candidates.map(({ record }, i) => [record, transits[i]]))
    const passes = new Map<PieceRecord, TransitPass>()
    const free = candidates.filter(({ record }, i) => {
      const { found } = transits[i]
      if (!found.force || !this.blockedTransit(record, transits[i], paths, passes)) return true
      // A real obstacle gets the ordinary coupled solve. Any other
      // ball sharing its motor must see the resulting shaft speed.
      if (!station) this.pressPiece(record, all, around)
      return false
    })
    if (station && free.length !== candidates.length) return
    if (free.length !== candidates.length)
      return free.length ? this.pressTransits(free, all, around, false, trials) : undefined
    // Commit only the final batch. Removing a blocked ball changes the
    // motor budget and invalidates the other balls' provisional paths.
    for (const [record, { clear, partner }] of passes) {
      // Two swept balls can clear their shafts together only if each is
      // the other's sole possible contact. Never release just one side.
      if (!clear || (partner && passes.get(partner)?.partner !== record)) continue
      const ball = this.body(record).collider(0)
      this.excludedPairs.set(ball.handle, clear)
      ball.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS)
    }
    transits.forEach(({ found, report, close }, i) => {
      report()
      this.reportPress(candidates[i].record, all, close, found.force ? found : undefined)
    })
    // Sum J at its own point of application for recoil. A free sphere
    // moves by J*(dt-t)/m. Split this impulse across Rapier's step.
    const apply = (early: boolean) => {
      transits.forEach(({ found, applied: { impulse, twist, lead, turn } }, i) => {
        if (!found.force) return
        const { record } = candidates[i]
        const body = this.body(record)
        if (!body.mass()) body.recomputeMassPropertiesFromColliders()
        body.applyImpulse(vector(early ? lead : add(impulse, lead, -1)), true)
        body.applyTorqueImpulse(vector(early ? turn : add(twist, turn, -1)), true)
        if (early) (this.treadImpulses ??= new Map()).set(record, impulse)
      })
    }
    apply(true)
    return () => apply(false)
  }

  // Reserve the swept solution for clear transits. Include any bow in
  // the local path and predict kinematic obstacles in their starting frame.
  private blockedTransit(
    record: PieceRecord,
    { path, travel }: { path: Vec3[]; travel: number },
    paths: Map<PieceRecord, { path: Vec3[]; travel: number; found: Press }>,
    passes: Map<PieceRecord, TransitPass>,
    separatingFrom?: PieceRecord,
  ): boolean {
    const { position, velocity, id } = record.state
    const end = path.at(-1)!
    const motion = add(end, position, -1)
    const radius = this.piece(id).reach
    const ball = this.body(record).collider(0)
    let margin = (gravity * this.dt * this.dt) / 8
    let lag = 0
    const span = dot(motion, motion) || 1
    for (let i = 0; i < path.length; i++) {
      const q = add(path[i], position, -1)
      lag = Math.max(lag, length(...add(q, motion, -(i + 1) / path.length)))
      const t = clamp(dot(q, motion) / span, 0, 1)
      margin = Math.max(margin, length(...add(q, motion, -t)))
    }
    const range = radius + length(...motion) + margin + this.movingRange
    let clear: Set<number> | undefined
    // The final velocity solve can predict one solver substep past the end.
    const iterations = this.world.numSolverIterations
    const horizon = 1 + 1 / iterations
    const loaded = (other: Collider) => {
      let active = false
      this.world.contactPair(ball, other, (m) => {
        if (m.numContacts() && m.contactImpulse(0) > 0) active = true
      })
      return active
    }
    let blocked = false
    const check = (other: Collider) => {
      if (blocked) return false
      const party = this.parties[this.owners.get(other.handle)!]
      if (!party || party.type === 'piece') return true
      const variants = this.live.variants?.get(other.handle)
      if (variants && !variants.has(record.state.kind)) return true
      const body = other.parent()!
      let travel = motion
      let pad = margin
      if (body.isKinematic()) {
        const a = body.translation(),
          b = body.nextTranslation()
        const q = body.rotation(),
          r = body.nextRotation()
        const start: Quat = [q.x, q.y, q.z, q.w],
          finish: Quat = [r.x, r.y, r.z, r.w]
        const relative = add(end, [b.x, b.y, b.z], -1)
        const original = add(position, [a.x, a.y, a.z], -1)
        travel = add(rotate(start, rotate(conjugate(finish), relative)), original, -1)
        // Chord error in the moving frame, including relative translation.
        const angle = (Math.PI / 2) * length(...turnBetween(start, finish))
        const lever = Math.max(length(...original), length(...relative))
        const curve = (angle * (angle * lever + 2 * length(...add(relative, original, -1)))) / 8
        // During acceleration the ball can lead or lag its chord. Either
        // bound, timing error or obstacle motion, covers that discrepancy.
        pad = curve + Math.min(Math.max(lag, margin), margin + length(...add(motion, travel, -1)))
      }
      blocked = !!ball.castCollider(vector(travel), other, vector(rest), pad, 1, true)
      if (blocked) return false
      // A curved obstacle's initial tangent can predict penetration
      // through clear air. A cached impulse can also persist as it recedes.
      // Only suppress those pairs after the inflated relative sweep clears.
      const hit = ball.contactCollider(other, horizon * length(...travel) + pad)
      if (!hit || hit.distance <= pad) return true
      const { x, y, z } = hit.normal1
      if (dot(travel, [x, y, z]) * horizon + pad >= hit.distance || loaded(other))
        (clear ??= new Set()).add(other.handle)
      return true
    }
    if (!this.live.steps || !this.movingRange) this.world.forEachCollider(check)
    else
      this.world.collidersWithAabbIntersectingAabb(
        vector(position),
        { x: range, y: range, z: range },
        check,
      )
    // A ballistic neighbour has no tread solve of its own. In that
    // extra check even a speculative hard contact can redirect it.
    if (blocked || (separatingFrom && clear)) return true
    let neighbour: PieceRecord | undefined
    let independent = true
    // Include balls added since the last broad phase. Compare relative
    // strides so two balls travelling side by side can share a motor.
    for (const other of this.live.pieces.values()) {
      if (other === record || other === separatingFrom) continue
      const b = other.state
      const peer = paths.get(other)
      const stock = this.piece(b.id)
      const extent = radius + stock.reach
      const distance2 = distanceSquared(position, b.position)
      const strideBound = peer?.travel ?? length(...b.velocity) * this.dt
      const limit = peer
        ? extent + ahead + horizon * (travel + peer.travel)
        : range + stock.reach + strideBound
      if (distance2 > limit ** 2) continue
      const start = add(position, b.position, -1)
      // The sign of -r·v puts closest approach in the past or the
      // future. Only an already receding pair can clear a hard face.
      let opening =
        independent &&
        !separatingFrom &&
        !!(clear || peer?.found.force) &&
        distance2 <= (extent + ahead) ** 2 &&
        dot(start, add(velocity, b.velocity, -1)) > 0
      const flight: Vec3[] | undefined = opening && !peer ? [] : undefined
      let delta = start
      // A leading ball can slow and speed up again before the tick ends.
      // Compare synchronized segments, including relative acceleration.
      for (let i = 0; i < path.length; i++) {
        const t = (this.dt * (i + 1)) / path.length
        const future =
          peer?.path[i] ??
          add(
            add(b.position, b.velocity, t),
            [0, -gravity, 0],
            b.asleep || b.gate !== undefined ? 0 : t * t * 0.5,
          )
        flight?.push(future)
        const next = add(path[i], future, -1)
        const stride = add(next, delta, -1)
        const fraction = clamp(-dot(delta, stride) / (dot(stride, stride) || 1), 0, 1)
        if (length(...add(delta, stride, fraction)) <= extent + 0.00005) return true
        // Even if the treads slow one sphere again, the whole segment
        // must stay beyond the starting separation along Rapier's normal.
        if (opening && dot(start, next) <= distance2) opening = false
        delta = next
      }
      if (!independent) continue
      const distance = Math.sqrt(distance2)
      const approach = distance - dot(start, delta) / distance
      const gap = distance - extent
      if (gap > ahead + horizon * Math.max(0, approach)) continue
      // A third body can drive even a receding neighbour into the shot.
      if (separatingFrom) return true
      // Keep gaps inside contact tolerance or still within prediction
      // at tick end. A ballistic peer lacks the leading impulse that
      // corrects semi-implicit gravity to the midpoint.
      const fall = gravity * this.dt * this.dt
      const drift = peer?.found.force ? 0 : fall / (2 * iterations)
      if (
        neighbour ||
        !opening ||
        gap - approach <= ahead + drift ||
        gap <=
          this.world.lengthUnit * this.world.integrationParameters.normalizedAllowedLinearError ||
        !looseBall(b, stock) ||
        !centred(stock) ||
        loaded(this.body(other).collider(0))
      ) {
        independent = false
        continue
      }
      neighbour = other
      if (peer?.found.force) continue
      // Without a shared tread path, only an unforced free sphere has
      // known motion. Check its supports and neighbours, one level deep.
      const sweep = peer ?? { path: flight!, travel: strideBound + fall }
      if (
        b.asleep ||
        other.solids ||
        other.carried ||
        other.plates ||
        stock.drag ||
        stock.magnus ||
        this.treadImpulses?.has(other) ||
        this.pushed.includes(other.handles[0]) ||
        this.blockedTransit(other, sweep, paths, passes, record)
      )
        independent = false
    }
    if (independent && (clear || neighbour)) {
      const partner = neighbour && paths.get(neighbour)?.found.force ? neighbour : undefined
      passes.set(record, { clear, partner })
    }
    return false
  }

  private clearPress(id: number) {
    const { robots } = this.live
    for (let i = 0; i < robots.length; i++) {
      const { pressed } = robots[i]
      if (pressed.size) pressed.delete(id)
    }
  }

  private reportPress(
    record: PieceRecord,
    all: readonly Shaft[][],
    close: NearbyShaft[],
    found: Press | undefined,
  ) {
    const { state } = record
    const { robots } = this.live
    if (!found) return this.clearPress(state.id)
    // A second piece on the same shaft finds it already slowed by the first.
    close.forEach(({ shaft, robot }, i) => {
      if (!found.shafts[i]) return
      if (shaft.coupling)
        return acceptTread(all[close[i].robot], shaft.coupling, found.speeds[i], this.loaded)
      shaft.speed = found.speeds[i]
      // If a constrained piece has used this shaft outside the batch,
      // later contacts can spend its inertia but get no second motor budget.
      if (shaft.motor || robot >= robots.length) shaft.pull = 0
      this.loaded.add(shaft)
    })
    robots.forEach((robot, id) => {
      // Build a full per-roller reading only for robots with a nearby shaft.
      let shafts: number[] | undefined
      // Each roller occurs once. The index lookup below still breaks ties in shaft order.
      let most = 0
      for (let i = 0; i < close.length; i++) {
        const c = close[i]
        if (c.robot !== id) continue
        shafts ??= new Array<number>(robot.motion.output.length).fill(0)
        shafts[c.roller] = found.shafts[i]
        most = Math.max(most, found.shafts[i])
      }
      if (!shafts || !(most > 0)) {
        robot.pressed.delete(state.id)
        return
      }
      // Wheels only move a piece square to their axle, so judge its place there.
      const axle = all[id][shafts.indexOf(most)].axis
      const now = { press: { ...found, shafts }, axle }
      const before = robot.pressed.get(state.id)
      if (before) Object.assign(before, now)
      else robot.pressed.set(state.id, { ...now, seated: 0, best: Infinity })
    })
  }

  /** Only the solved reading includes pin-only inside faces (part = -1).
   * Pressure and solved readings need positive loads. Geometric support
   * can come from an unloaded contact up to 2 mm away. */
  private meetings(
    mode: 'all' | 'solved' | 'pressure' | { supportGap: number | undefined },
    record: PieceRecord,
    party: (index: number) => boolean,
    visit: (
      point: Omit<Support, 'velocity' | 'friction'> & {
        friction: () => number
        depth: number
        load: number
        within: (gap: number) => boolean
        /** The solver works on four points of a manifold at most. Any other
         *  keeps an old load. */
        solved: () => boolean
        part: number
        other: number
      },
    ) => void,
  ) {
    for (let b = 0; b < record.handles.length; b++)
      this.meetingsOf(record, this.world.getRigidBody(record.handles[b]), b, party, visit, mode)
  }
  private meetingsOf(
    record: PieceRecord,
    body: InstanceType<typeof R.RigidBody>,
    solid: number,
    party: (index: number) => boolean,
    visit: Parameters<RigidWorld['meetings']>[3],
    mode: Parameters<RigidWorld['meetings']>[0],
  ) {
    const loaded = mode === 'solved' || mode === 'pressure'
    const support = typeof mode === 'object'
    const gap = support ? mode.supportGap : undefined
    const count = record.solids || mode === 'solved' ? body.numColliders() : record.outside
    const kept = loaded ? this.kept.get(record) : undefined
    for (let j = 0; j < count; j++) {
      const own = body.collider(j)
      let from: ReturnType<Collider['translation']> | undefined
      let turned: ReturnType<Collider['rotation']> | undefined
      this.world.contactPairsWith(own, (other) => {
        const index = this.owners.get(other.handle)
        if (index === undefined || !party(index)) return
        // The soft solve owns every masked face, including an unloaded
        // one. Do not reuse its manifold as hard backing for a roller.
        if (record.plates && this.pressureFaces.get(own.handle)?.has(other.handle)) return
        // A piece that bends can lie against itself. That is its own affair.
        if (record.solids && index === this.owners.get(own.handle)) return
        // A manifold may describe the start of a CCD step. After a bounce
        // the surface may be out of reach. Check the current shapes once
        // per pair before reading any of its potential support points.
        if (gap !== undefined && !this.within(own, other, gap)) return
        this.world.contactPair(own, other, (manifold, flipped) => {
          // A broad-phase pair can keep an empty manifold.
          const points = manifold.numContacts()
          if (!points) return
          let n: ReturnType<typeof manifold.normal> | undefined
          const sign = flipped ? -1 : 1
          let matched = 0
          for (let i = 0; i < points; i++) {
            // Read a normal once per manifold and a pose once per collider,
            // only when a point can contribute to the requested reading.
            const load = manifold.contactImpulse(i) * this.rate
            if (loaded && !(load > 0)) continue
            const depth = -manifold.contactDist(i)
            if (support && depth < -0.002) continue
            const local = flipped ? manifold.localContactPoint2(i) : manifold.localContactPoint1(i)
            if (!local) continue
            n ??= manifold.normal()
            from ??= own.translation()
            turned ??= own.rotation()
            const at = add(
              [from.x, from.y, from.z],
              rotate([turned.x, turned.y, turned.z, turned.w], [local.x, local.y, local.z]),
            )
            visit({
              at,
              normal: [sign * n.x, sign * n.y, sign * n.z],
              friction: () => own.friction() * other.friction(),
              depth,
              load,
              within: (gap) => this.within(own, other, gap),
              solved() {
                const count = manifold.numSolverContacts()
                if (count === points) return true
                if (!count) return false
                if (kept?.get(pointOf(own, other, manifold, i)) === manifold.contactImpulse(i))
                  return false
                // Rapier locates the solver point midway between the two
                // transported anchors. Sliding can move either anchor well
                // past it. Match each solver point once to exclude stale loads.
                const peer = flipped
                  ? manifold.localContactPoint1(i)
                  : manifold.localContactPoint2(i)
                if (!peer) return false
                const [x, y, z] = add(at, onCollider(other, peer))
                for (let k = 0; k < count; k++) {
                  if (matched & (1 << k)) continue
                  const p = manifold.solverContactPoint(k)
                  if (p && length(p.x - x / 2, p.y - y / 2, p.z - z / 2) < 0.00002) {
                    matched |= 1 << k
                    return true
                  }
                }
                return false
              },
              part: record.solids
                ? solid
                : j >= record.outside
                  ? -1
                  : this.piece(record.state.id).partOf[j],
              other: index,
            })
          }
        })
      })
    }
  }

  /** Impulses from before the step, where a manifold has more points than the four
   *  that Rapier solves. Any other keeps its old one, and two can lie at one place.
   *  A panel wedged in a robot would push it with a load from long ago. */
  private kept = new Map<PieceRecord, Map<string, number>>()
  private keepLoads() {
    this.kept.clear()
    if (!this.live.robots.length) return
    for (const record of this.live.pieces.values()) {
      const { state } = record
      if (state.asleep || this.looseBall(record) || !this.robotOn(state.id)) continue
      const found = new Map<string, number>()
      for (const body of this.bodies(record))
        for (let c = 0; c < body.numColliders(); c++) {
          const own = body.collider(c)
          this.world.contactPairsWith(own, (other) =>
            this.world.contactPair(own, other, (manifold) => {
              const points = manifold.numContacts()
              if (points > 4)
                for (let i = 0; i < points; i++) {
                  const impulse = manifold.contactImpulse(i)
                  if (impulse) found.set(pointOf(own, other, manifold, i), impulse)
                }
            }),
          )
        }
      if (found.size) this.kept.set(record, found)
    }
  }
  /** A piece in perfect balance really has the same loads again. */
  private trustBalanced() {
    for (const record of this.kept.keys()) {
      const { velocity, spin } = record.state
      const body = this.world.getRigidBody(record.handles[0])
      const v = body.linvel(),
        w = body.angvel()
      const change = add([v.x, v.y, v.z], velocity, -1),
        turn = add([w.x, w.y, w.z], spin, -1)
      if (!record.solids && length(...change) < 1e-6 && length(...turn) < 1e-5)
        this.kept.delete(record)
    }
  }

  // Only the boolean escapes. Rapier can reuse its four contact vectors.
  private contactScratch?: InstanceType<typeof R.ShapeContact>
  private within(own: Collider, other: Collider, gap: number) {
    const hit = own.contactCollider(other, gap, this.contactScratch)
    if (!hit) return false
    this.contactScratch = hit
    return true
  }

  private looseBall({ state }: PieceRecord) {
    return looseBall(state, this.piece(state.id))
  }

  /** The surfaces a piece is up against, among some parties. */
  private supports(record: PieceRecord, party: (index: number) => boolean, gap = 0.002) {
    const found: Support[] = []
    const ball = this.looseBall(record)
    const supportGap = ball || this.spec.reactions ? gap : undefined
    this.meetings({ supportGap }, record, party, ({ at, normal, friction, part, other }) => {
      // A pinch can disable a robot after Rapier built these manifolds. The
      // wheels must not count on a reaction that the next step won't apply.
      const surface = this.parties[other]
      if (surface.type === 'robot' && this.yields(record, surface.id)) return
      if (record.plates?.some((c) => sameParty(c.other, surface) && dot(normal, c.normal) > 0.8))
        return
      const peer = ball && surface.type === 'piece' ? this.live.pieces.get(surface.id) : undefined
      if (peer && this.looseBall(peer)) {
        // Only estimate normal backing here. Both balls fall during the
        // step. Rapier resolves slip and spin with both bodies free to turn.
        const stock = this.piece(peer.state.id)
        const velocity = add(peer.state.velocity, [0, -gravity, 0], this.dt)
        found.push({ at, normal, friction: 0, velocity, solid: part, rollingMass: stock.mass })
        return
      }
      const velocity = this.velocityAt(surface, at)
      const mobile = this.spec.reactions && (surface.type !== 'fixture' || velocity !== rest)
      found.push({ at, normal, friction: friction(), velocity, solid: part, mobile })
    })
    return found
  }

  // Rapier's contact springs are straight lines. A skin that is squeezed deep
  // pushes back harder, so add the difference over the next step.
  private braceDeep({ piece, other }: Knock) {
    const record = this.live.pieces.get(piece)
    if (
      !record ||
      record.state.asleep ||
      record.solids ||
      record.plates?.some((c) => sameParty(c.other, other))
    )
      return
    const { parts } = this.piece(record.state.id)
    const index = this.parties.indexOf(other)
    const against = other.type === 'piece' ? this.live.pieces.get(other.id) : undefined
    const softest = against ? this.piece(against.state.id).parts[0].skin.firm : Infinity
    this.meetings(
      'all',
      record,
      (i) => i === index,
      ({ at, normal, friction, depth, load, part }) => {
        const firm = Math.min(parts[part].skin.firm, softest)
        if (depth < 0.1 * firm) return
        const force = load * (depth / firm) ** 2
        const velocity = this.velocityAt(other, at)
        record.braces.push({
          other: index,
          depth,
          at,
          normal,
          friction: friction(),
          velocity,
          force,
          stiffness: (3 * force) / depth,
        })
      },
    )
  }
  private velocityAt(party: Party, at: Vec3, freezeMounts = false): Vec3 {
    if (party.type === 'piece') {
      const other = this.live.pieces.get(party.id)
      if (!other) return rest
      if (!other.solids) return this.velocityOf(other.state, at)
      // The nearest solid of a piece that bends.
      const near = other.solids.now.reduce((a, b) =>
        length(...add(at, b.position, -1)) < length(...add(at, a.position, -1)) ? b : a,
      )
      return add(near.velocity, cross(near.spin, add(at, near.position, -1)))
    }
    if (party.type === 'fixture') return rest
    const { from, to, flex, axes, measured, chassis } = this.live.robots[party.id].motion
    const mechanism = mechanismOf(this.specs[party.id])
    const link = mechanism.indexOf(party.link)
    // When testing withdrawal, keep the driven joints' actual travel.
    // A spring bouncing back into a retreating roller is not a new push.
    const end =
      freezeMounts && flex
        ? mechanism.solve(
            chassis,
            (measured ?? axes).map((a) => a.q),
            flex.map((s) => s.from),
          )
        : to
    const before = compose(from[link], relative(end[link], { position: at, rotation: identity }))
    return add(at, before.position, -1).map((v) => v * this.rate) as unknown as Vec3
  }

  /** Velocity of a point that moves with a piece. */
  private velocityOf({ id, position, rotation, velocity, spin }: PieceState, at: Vec3) {
    const { center } = this.piece(id)
    return add(velocity, cross(spin, add(at, add(position, rotate(rotation, center)), -1)))
  }

  // Steady grip effort balances external pressure. Once all its backing
  // surfaces have withdrawn, that effort would kick the piece a second time.
  private unloadGrip(hold: Hold, from: Pose, to: Pose) {
    const contacts = this.solvedContacts(hold.piece, false)
    if (!contacts.length) return
    for (const { other, at, normal, depth } of contacts) {
      if (other.type !== 'fixture') return
      const point = { position: at, rotation: identity }
      const hand = compose(to, relative(from, point))
      let wall = at
      if (this.movingBounds.has(other.id)) {
        const fixture = this.live.fixtures.get(other.id)!
        const body = this.world.getRigidBody(fixture.handle)
        const p = body.translation()
        const q = body.rotation()
        const start: Pose = { position: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w] }
        wall = compose(fixture.from, relative(start, point)).position
      }
      if (dot(add(wall, hand.position, -1), normal) <= depth + 1e-6) return
    }
    hold.steady = { push: rest, twist: rest }
  }

  private gripRequest(record: PieceRecord, hold: Hold, from: Pose, to: Pose) {
    const { state } = record
    const piece = this.piece(state.id)
    const now = compose(from, hold.rest)
    const next = compose(to, hold.rest)
    const center = (p: Pose) => add(p.position, rotate(p.rotation, piece.center))
    const pull = 0.35 / this.dt
    const start = center(now)
    const target = center(next)
    const at = center(state)
    const velocity = add(
      add(target, start, -1).map((v) => v / this.dt) as unknown as Vec3,
      add(start, at, -1),
      pull,
    )
    const spin = add(
      turnBetween(now.rotation, next.rotation).map((v) => v / this.dt) as unknown as Vec3,
      turnBetween(state.rotation, now.rotation),
      pull,
    )
    const needed = add(velocity, state.velocity, -1)
    const push = add(hold.steady.push, needed, piece.mass)
    const twist = add(hold.steady.twist, this.heavy(state, add(spin, state.spin, -1)))
    return {
      at,
      target,
      velocity,
      spin,
      push: add(push, [0, piece.mass * gravity * this.dt, 0]),
      twist,
    }
  }

  // Pull a gripped piece along with its link, as hard as the grip allows.
  private carry(record: PieceRecord, hold: Hold, robot: RobotState) {
    const { state } = record
    const { link } = hold
    const { at, velocity, spin, push, twist } = this.gripRequest(
      record,
      hold,
      robot.motion.from[link],
      robot.motion.to[link],
    )
    hold.goal = { velocity, spin }
    const sent = shorten(push, hold.limit * this.dt)
    const turned = shorten(twist, hold.torsion * this.dt)
    this.push(record, sent, turned)
    if (this.spec.reactions) {
      const { mass, inertia } = this.piece(state.id)
      const firm = sent === push && turned === twist
      // Use the wrench actually applied at the centre of mass, including
      // the grip limits. Wheel support already includes carried mass.
      const carried = (robot.carried ??= [])
      carried.push({
        piece: state.id,
        link: mechanismOf(this.specs[state.holder!]).links[link],
        at,
        impulse: add(rest, sent, -1),
        angularImpulse: add(rest, turned, -1),
        ...(firm && { ballast: { mass, inertia, rotation: state.rotation } }),
      })
    }
  }
  // Friction answers a steady shove in full, up to its limit. Whatever speed
  // was still missing after a step is owed from then on.
  private settle(record: PieceRecord, hold: Hold) {
    const { state } = record
    const { mass } = this.piece(state.id)
    const { goal, steady } = hold
    const lost = add(goal.velocity, state.velocity, -1),
      turned = add(goal.spin, state.spin, -1)
    hold.steady = {
      push: shorten(add(steady.push, lost, 0.5 * mass), hold.limit * this.dt),
      twist: shorten(add(steady.twist, this.heavy(state, turned), 0.5), hold.torsion * this.dt),
    }
    // Stored grip effort can push a coasting chassis back faster than it
    // arrived. Clear learned normal pressure only when both the drives
    // and the driven links are separating at every loaded patch.
    if (!this.spec.reactions || (!record.treads?.length && !this.live.touches.get(state.id)?.size))
      return
    const seat = state.holder!
    const link = mechanismOf(this.specs[seat]).links[hold.link]
    const hand: Party = { type: 'robot', id: seat, link }
    const contacts: PressurePatch[] = this.solvedContacts(state.id, false)
    if (record.treads?.length) contacts.push(...record.treads)
    for (const patch of contacts) if (!this.opening(hand, patch)) return
    for (const { normal } of contacts) {
      const backing = dot(hold.steady.push, normal)
      if (backing > 0) hold.steady.push = add(hold.steady.push, normal, -backing)
    }
  }

  private opening(hand: Extract<Party, { type: 'robot' }>, { at, normal, other }: PressurePatch) {
    if (!other) return false
    const drive = this.driveAlong(hand.id, at, normal)
    if (drive === undefined) return false
    if (other.type === 'piece') {
      // Two pinched pieces can remain still while their hands withdraw.
      const piece = other.id
      const id = this.live.pieces.get(piece)?.state.holder
      if (id === undefined) return false
      const peer = this.live.robots[id].carried?.find((g) => g.piece === piece)
      if (!peer) return false
      other = { type: 'robot', id, link: peer.link }
    }
    const tolerance = 0.00005 // m/s
    let surface = 0
    if (other.type === 'robot') {
      const support = this.driveAlong(other.id, at, normal)
      if (support === undefined || drive >= support - tolerance) return false
      surface = dot(this.velocityAt(other, at, true), normal)
    } else {
      if (this.movingBounds.has(other.id)) {
        const fixture = this.live.fixtures.get(other.id)!
        const v = this.world.getRigidBody(fixture.handle).velocityAtPoint(vector(at))
        surface = dot([v.x, v.y, v.z], normal)
      }
      if (drive >= surface - tolerance) return false
    }
    return dot(this.velocityAt(hand, at, true), normal) < surface - tolerance
  }

  private driveAlong(id: number, at: Vec3, normal: Vec3) {
    const { velocity, chassis } = this.live.robots[id].motion
    if (!velocity) return
    const vx = velocity.vx - velocity.omega * (at[2] - chassis.z)
    const vz = velocity.vz + velocity.omega * (at[0] - chassis.x)
    return vx * normal[0] + vz * normal[2]
  }

  /** Angular momentum of a spin. */
  private heavy({ id, rotation }: Pick<PieceState, 'id' | 'rotation'>, spin: Vec3) {
    const { inertia } = this.piece(id)
    const [x, y, z] = rotate(conjugate(rotation), spin)
    return rotate(rotation, [x * inertia[0], y * inertia[1], z * inertia[2]])
  }

  // Rapier splits a step into smaller ones and adds gravity in each. Spread our
  // impulses the same way, or a piece held against gravity would creep.
  private pushed: number[] = []
  private push(record: PieceRecord, [x, y, z]: Vec3, [a, b, c]: Vec3, solid = 0) {
    const handle = record.handles[solid]
    const body = this.world.getRigidBody(handle)
    const r = this.rate
    body.addForce({ x: x * r, y: y * r, z: z * r }, true)
    body.addTorque({ x: a * r, y: b * r, z: c * r }, true)
    this.pushed.push(handle)
  }
  private drag() {
    const rolling = this.spec.sweptBalls ? new Set<PieceRecord>() : undefined
    // Reuse Rapier's four contact vectors across all balls in this step.
    let scratch: InstanceType<typeof R.ShapeContact> | undefined
    for (const record of this.live.pieces.values()) {
      const { state } = record
      // A swept sphere already received its flight forces at the local speed.
      if (state.asleep || record.solids?.riding || this.treadImpulses?.has(record)) continue
      const piece = this.piece(state.id)
      const {
        drag = 0,
        mass,
        rollingResistance,
        surfaceRollingResistance,
        spinFriction,
        magnus,
        spinDecay,
      } = piece
      const speed = Math.sqrt(dot(state.velocity, state.velocity))
      const resisted = drag && speed >= 0.05
      const loss = resisted ? dragLoss(drag, mass, speed, this.dt) : 0
      if (
        (rollingResistance || surfaceRollingResistance || spinFriction || magnus || spinDecay) &&
        state.gate === undefined &&
        state.holder === undefined &&
        dot(state.spin, state.spin) > 0
      ) {
        let support = rest
        let weight = 0,
          resistance = 0
        if (
          (rollingResistance || surfaceRollingResistance || spinFriction) &&
          this.live.touches.get(state.id)?.size
        ) {
          const ball = this.body(record).collider(0)
          // Most broad-phase neighbours in a pile are other pieces. Resolve
          // the Rapier collider only for a fixture that can resist rolling.
          this.world.narrowPhase.contactPairsWith(ball.handle, (handle) => {
            const index = this.owners.get(handle)
            const party = index === undefined ? undefined : this.parties[index]
            if (party?.type !== 'fixture' || this.live.rollerCores?.has(handle)) return
            const other = this.world.getCollider(handle)
            // A sphere meets each convex part at one point. The broad phase
            // also sees gaps, and the last loaded contact can be past a lip.
            let load = 0
            this.world.contactPair(ball, other, (m) => {
              if (m.numSolverContacts() && m.contactDist(0) <= 0)
                load += m.contactImpulse(0) * this.rate
            })
            if (!(load > 0)) return
            const contact = ball.contactCollider(other, 0, scratch)
            if (!contact) return
            scratch = contact
            if (contact.normal1.y >= 0) return
            const { x, y, z } = contact.normal1
            const normal: Vec3 = [x, y, z]
            let closing = dot(state.velocity, normal)
            const body = other.parent()!
            if (body.isKinematic()) {
              // Account for a platform withdrawing in the step about to start.
              const p = body.translation(),
                q = body.rotation(),
                point = contact.point2
              const at: Vec3 = [point.x, point.y, point.z]
              const now: Pose = { position: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w] }
              const local = relative(now, { position: at, rotation: identity })
              const next = compose(this.live.fixtures.get(party.id)!.from, local).position
              closing -= dot(add(next, at, -1), normal) * this.rate
            }
            // Reject a rebound, allowing only roundoff at rest (m/s).
            if (closing < -1e-4) return
            support = add(support, normal, load)
            if (surfaceRollingResistance) {
              const name = this.live.surfaceNames?.get(other.handle)
              const coefficient =
                name && Object.hasOwn(surfaceRollingResistance, name)
                  ? surfaceRollingResistance[name]
                  : (rollingResistance ?? 0)
              resistance += coefficient * load
              weight += load
            }
          })
        }
        if (support[1] < 0) rolling?.add(record)
        const result = ballFlight(
          piece,
          state,
          this.dt,
          gravity,
          loss,
          support,
          weight ? resistance / weight : rollingResistance,
        )
        if (!result) continue
        if (dot(result.impulse, result.impulse)) this.push(record, result.impulse, result.twist)
        else {
          // A tiny residual spin must not reset the solver's sleep timer.
          const body = this.body(record)
          const [x, y, z] = result.twist
          body.addTorque({ x: x * this.rate, y: y * this.rate, z: z * this.rate }, false)
          this.pushed.push(body.handle)
        }
        continue
      }
      if (!resisted) continue
      const [x, y, z] = state.velocity
      record.handles.forEach((_, i) => {
        const share = record.solids ? (loss * record.solids.masses[i]) / mass : loss
        this.push(record, [x * share, y * share, z * share], [0, 0, 0], i)
      })
    }
    return rolling
  }

  private readTouches() {
    const { touches } = this.live
    for (const p of this.live.pieces.values()) {
      if (p.separating) p.separating = false
      if (p.impact) p.impact = undefined
      if (p.fieldContact) p.fieldContact = undefined
    }
    const party = (handle: number) => this.owners.get(handle)
    this.queue.drainCollisionEvents((h1, h2, started) => {
      const a = party(h1),
        b = party(h2)
      if (a === undefined || b === undefined || a === b) return
      for (const [i, j] of [
        [a, b],
        [b, a],
      ]) {
        const own = this.parties[i]
        const mine = own.type === 'piece' ? touches.get(own.id) : undefined
        if (!mine) continue
        const count = (mine.get(j) ?? 0) + (started ? 1 : -1)
        if (count > 0) mine.set(j, count)
        else mine.delete(j)
      }
    })
    if (this.movingBounds.size) {
      // Save the incoming motion before read() replaces these vectors.
      // A live checkpoint must retain any pending reaction. Bodies with
      // additional flight, rolling or drive forces use direct contacts.
      for (const p of this.live.pieces.values()) {
        const { state } = p
        p.incoming = undefined
        if (
          p.solids ||
          p.carried ||
          state.gate !== undefined ||
          state.holder !== undefined ||
          p.plates?.length ||
          p.treads?.length
        )
          continue
        const stock = this.piece(state.id)
        if (
          stock.magnus ||
          stock.spinDecay ||
          stock.rollingResistance ||
          stock.surfaceRollingResistance ||
          stock.spinFriction
        )
          continue
        for (const index of touches.get(state.id)!.keys()) {
          const other = this.parties[index]
          if (
            other.type === 'piece' ||
            (other.type === 'fixture' && this.movingBounds.has(other.id))
          ) {
            p.incoming = { ...state }
            break
          }
        }
      }
    }
    this.knocks = []
    this.queue.drainContactForceEvents((event) => {
      let a = party(event.collider1()),
        b = party(event.collider2())
      if (a === undefined || b === undefined || a === b) return
      if (this.parties[a].type !== 'piece') [a, b] = [b, a]
      const own = this.parties[a]
      if (own.type !== 'piece') return
      const record = this.live.pieces.get(own.id)!
      if (this.unloaded(record)) {
        record.separating = true
        return
      }
      const second = this.parties[b]
      if (second.type === 'piece') {
        const other = this.live.pieces.get(second.id)!
        if (this.unloaded(other)) {
          other.separating = true
          return
        }
      }
      for (const party of [own, this.parties[b]]) {
        const soft = party.type === 'piece' ? this.live.pieces.get(party.id) : undefined
        if (soft?.solids) soft.solids.squeezed = true
      }
      // The solids of a piece that bends report lighter touches than are news.
      const { mass, chain } = this.piece(own.id)
      if (chain && event.totalForceMagnitude() < 4 * mass * gravity) return
      this.reportKnock(own.id, b, event.totalForceMagnitude() * this.dt, record.state.position)
    })
    // Small impulses need not generate a force event. A ball free
    // except for one neighbour still cannot carry a hard contact when
    // it gained no momentum. Opposed contacts can balance one another.
    for (const [id, neighbours] of touches) {
      if (neighbours.size !== 1 || this.parties[neighbours.keys().next().value!].type !== 'piece')
        continue
      const record = this.live.pieces.get(id)!
      if (!record.separating && this.unloaded(record)) record.separating = true
    }
  }

  private reportKnock(piece: number, other: number, impulse: number, at: Vec3) {
    const { struck, steps } = this.live
    const last = struck.get(piece) ?? new Map<number, number>()
    struck.set(piece, last)
    const fresh = steps - (last.get(other) ?? -Infinity) > this.rate / 10
    last.set(other, steps)
    this.knocks.push({ piece, other: this.parties[other], impulse, fresh, at })
  }

  // In a CCD step Rapier can repeat the impact on the next tick, when
  // the bodies are already separating. A free body with a single contact
  // must gain that impulse. Never discard opposing loads in a squeeze.
  private hardImpulse(p: PieceRecord): Vec3 {
    const b = this.body(p)
    const v = b.linvel()
    const [x, y, z] = p.state.velocity
    const f = b.userForce()
    const m = b.mass()
    const j = this.treadImpulses?.get(p) ?? rest
    return [
      (v.x - x) * m - f.x * this.dt - j[0],
      (v.y - y + gravity * this.dt) * m - f.y * this.dt - j[1],
      (v.z - z) * m - f.z * this.dt - j[2],
    ]
  }
  private unloaded(p: PieceRecord) {
    if (p.solids || p.state.asleep || p.state.gate !== undefined || p.carried) return false
    const contact = this.live.touches.get(p.state.id)
    if (contact && (contact.size > 1 || (contact.values().next().value ?? 0) > 1)) return false
    return length(...this.hardImpulse(p)) < 0.00005 * this.piece(p.state.id).mass
  }

  /** Loads from solid faces this step, which `limitWedges` still has to check. */
  private hardLoads: { seat: number; load: PieceLoad }[] = []
  private hardLoad(seat: number, link: string, piece: number, at: Vec3, impulse: Vec3) {
    this.pieceLoad(seat, link, piece, at, impulse)
    const load = this.live.robots[seat].loads?.at(-1)
    if (this.spec.reactions && load) this.hardLoads.push({ seat, load })
  }
  private pieceLoad(
    id: number,
    link: string,
    piece: number,
    at: Vec3,
    impulse: Vec3,
    resolved?: true,
  ) {
    const robot = this.live.robots[id]
    if (robot.motion.flex) mechanismOf(this.specs[id]).impulse(robot.motion, link, at, impulse)
    if (this.spec.reactions || robot.motion.flex)
      (robot.loads ??= []).push({ piece, link, at, impulse, ...(resolved && { resolved }) })
  }

  /** The pressure solve only predicts what a squeezed ball passes on. Put the
   * prediction right before the robot feels it. */
  private correctLoad(id: number, link: string, piece: number, at: Vec3, change: Vec3) {
    const { loads, motion } = this.live.robots[id]
    const k = loads?.findIndex((l) => l.resolved && l.piece === piece && l.at === at) ?? -1
    if (k < 0) return this.pieceLoad(id, link, piece, at, change)
    if (motion.flex) mechanismOf(this.specs[id]).impulse(motion, link, at, change)
    loads![k] = { ...loads![k], impulse: add(loads![k].impulse, change) }
  }

  // A kinematic Rapier face supplied the impulse for an immovable target.
  // Share it with the actual field inertia before either participant can
  // spend it. Only an isolated free impact has an unambiguous normal load.
  private shareImpacts(joints: ReadonlyMap<string, JointFace>) {
    type Impact = {
      record: PieceRecord
      normal: Vec3
      twist: Vec3
      report: (impulse: number) => void
      arm: number
      mass: number
      load: number
    }
    const hits = new Map<JointFace, Impact[]>()
    for (const record of this.live.pieces.values()) {
      if (
        record.carried ||
        record.plates ||
        record.state.asleep ||
        record.solids ||
        record.state.holder !== undefined ||
        record.state.gate !== undefined
      )
        continue
      const { id } = record.state
      const hard = this.solvedContacts(id, false)
      const braces = this.fieldBraces.get(id) ?? []
      const first = hard[0] ?? braces[0]
      if (!first || first.other.type !== 'fixture') continue
      const joint = joints.get(first.other.id)
      const leverage = joint?.leverage
      if (!joint || !leverage || this.robotOn(id)) continue
      // A flat landing may load several corners. A pressure spring is
      // evaluated at the preceding pose, so its normal can turn with respect
      // to the new contact. Check each set of simultaneous faces separately.
      const sameFace = (points: Contact[]) =>
        points.every(
          (p) => sameParty(p.other, first.other) && dot(p.normal, points[0].normal) >= 1 - 1e-6,
        )
      if (!sameFace(hard) || !sameFace(braces)) continue
      // Only the hard contacts need the CCD correction. Pressure springs
      // are measured separately and already excluded from hardImpulse.
      const raw = hard.reduce((sum, p) => sum + p.force, 0)
      const measured = raw
        ? Math.max(0, -dot(this.hardImpulse(record), first.normal)) * this.rate
        : 0
      const patches = hard.map((p) => ({ ...p, force: raw ? measured * (p.force / raw) : 0 }))
      patches.push(...braces)
      const total = patches.reduce((sum, p) => sum + p.force, 0)
      const load = total * this.dt
      const knock = this.knocks.find((k) => k.piece === id && sameParty(k.other, first.other))
      const report = (impulse: number) => {
        if (knock) knock.impulse = impulse
        const force = impulse * this.rate
        record.fieldContact = !force
          ? []
          : patches.length === 1
            ? { ...first, force }
            : patches.map((p) => ({ ...p, force: force * (p.force / total) }))
      }
      const stock = this.piece(id)
      if (load <= 4 * stock.mass * gravity * this.dt) {
        report(load)
        continue
      }
      // Use the same pressure fractions for the fixture moment, translation
      // and piece spin. This also covers a moving centre of pressure.
      const arm = patches.reduce((sum, p) => sum + leverage(p.at, p.normal) * (p.force / total), 0)
      if (!arm) {
        report(load)
        continue
      }
      const normal = patches.reduce<Vec3>((v, p) => add(v, p.normal, p.force / total), rest)
      const shape = stock.body[0]
      const radial =
        this.looseBall(record) && length(...add(shape.at ?? rest, stock.center, -1)) < 1e-8
      const body = this.body(record)
      const c = body.worldCom(),
        q = body.rotation()
      // A centred ball's hard normal passes exactly through its mass centre.
      const twist = patches.reduce<Vec3>((v, p, i) => {
        if (radial && i < hard.length) return v
        return add(v, cross(add(p.at, [c.x, c.y, c.z], -1), p.normal), p.force / total)
      }, rest)
      const local = rotate(conjugate([q.x, q.y, q.z, q.w]), twist)
      const inverse = local.reduce(
        (w, v, i) => w + v ** 2 / stock.inertia[i],
        dot(normal, normal) / stock.mass,
      )
      if (inverse < 1e-12) {
        report(load)
        continue
      }
      let group = hits.get(joint)
      if (!group) hits.set(joint, (group = []))
      group.push({ record, normal, twist, report, arm, mass: 1 / inverse, load })
    }
    for (const hitsOnJoint of hits.values()) {
      // J = J_fixed / (1 + m a²), with effective mass m and a = lever / sqrt(I).
      // Several simultaneous hits share a single change of joint velocity.
      let speed = 0
      let active = hitsOnJoint
      while (active.length) {
        const push = active.reduce((s, p) => s + p.load * p.arm, 0)
        const mass = active.reduce((s, p) => s + p.mass * p.arm ** 2, 1)
        speed = push / mass
        const next = active.filter((p) => p.load > p.mass * p.arm * speed)
        if (next.length === active.length) break
        active = next
      }
      for (const { record, normal, twist, report, arm, mass, load } of hitsOnJoint) {
        const share = Math.min(load, mass * arm * speed)
        const body = this.body(record)
        body.applyImpulse(vector(add(rest, normal, share)), true)
        if (twist !== rest) body.applyTorqueImpulse(vector(add(rest, twist, share)), true)
        // Preserve the exact normal impulse and moment of this joint solve.
        record.incoming = undefined
        report(load - share)
      }
    }
  }

  // Internal impulses cancel in a chain of loose balls. If every support
  // has the same normal and link, the whole group fixes the reaction
  // including shear. Divide it by measured normal load
  // as for a single ball on a link. Other supports make the split unknown.
  private chainImpulse(
    root: PieceRecord,
    contacts: Contact[],
    handled: Set<PieceRecord>,
    read: (id: number) => Contact[],
  ) {
    if (!this.spec.reactions || contacts.length < 2 || !this.looseBall(root)) return false
    const support = contacts.find((c) => c.other.type === 'robot')
    if (
      !support ||
      support.other.type !== 'robot' ||
      !contacts.some((c) => c.other.type === 'piece')
    )
      return false
    const group = new Set([root])
    const faces: { p: PieceRecord; c: Contact }[] = []
    let load = 0
    for (const p of group) {
      if (p.plates || p.impact || p.carried || p.state.asleep || p.separating) return false
      for (const c of p === root ? contacts : read(p.state.id)) {
        if (sameParty(c.other, support.other) && dot(c.normal, support.normal) > 1 - 1e-6) {
          faces.push({ p, c })
          load += c.force
          continue
        }
        if (c.other.type !== 'piece') return false
        const next = this.live.pieces.get(c.other.id)
        if (!next || !this.looseBall(next)) return false
        group.add(next)
      }
    }
    // Read momentum only for a complete chain, in the same discovery order.
    let impulse = rest
    for (const p of group) impulse = add(impulse, this.hardImpulse(p))
    if (faces.length > 1) {
      // Do not divide a tangential reaction in a way that drives a
      // contact along its slip. A stationary face can only dissipate.
      const normal = dot(impulse, support.normal)
      if (normal >= 0) return false
      const shear = add(impulse, support.normal, -normal)
      for (const { p, c } of faces) {
        const before = this.velocityOf(p.state, c.at)
        const { x, y, z } = this.body(p).velocityAtPoint(vector(c.at))
        const slip = add(add(before, [x, y, z]), this.velocityAt(c.other, c.at), -2)
        if (dot(shear, slip) > 0) return false
      }
    }
    const { id, link } = support.other
    for (const { p, c } of faces) {
      handled.add(p)
      this.pieceLoad(id, link, p.state.id, c.at, add(rest, impulse, -c.force / load))
    }
    return true
  }

  // A gripped piece moves with the loaded chassis. Its grip is internal,
  // and the mount already feels it through carry(). Combine only outside
  // contacts here, preserving their moments when the reference point moves.
  private addGripContact(state: PieceState, impulse: Vec3, angularImpulse: Vec3, at?: Vec3) {
    if (!this.spec.reactions || state.holder === undefined) return
    const robot = this.live.robots[state.holder]
    const load = robot.carried!.find((g) => g.piece === state.id)!
    at ??= load.at
    const prior = load.external
    if (prior) {
      const couple = cross(add(prior.at, at, -1), prior.impulse)
      angularImpulse = add(add(angularImpulse, prior.angularImpulse), couple)
      impulse = add(impulse, prior.impulse)
    }
    load.external = { at, impulse, angularImpulse }
  }

  // Treads and deep skin springs enter Rapier as user forces. They are
  // excluded from hardImpulse along with drag, gravity and grip effort.
  private pushContact(record: PieceRecord, impulse: Vec3, twist: Vec3) {
    this.push(record, impulse, twist)
    this.addGripContact(record.state, impulse, twist)
  }

  private hardGripContact(record: PieceRecord, impulse: Vec3) {
    const { state } = record
    const { id } = state
    // Use the change in world angular momentum, including any change in
    // orientation. A resultant through the centre alone loses rim friction.
    const body = this.body(record)
    const c = body.worldCom()
    const q = body.rotation()
    const w = body.angvel()
    const t = body.userTorque()
    const after = this.heavy({ id, rotation: [q.x, q.y, q.z, q.w] }, [w.x, w.y, w.z])
    const delta = add(after, this.heavy(state, state.spin), -1)
    const twist = add(delta, [t.x, t.y, t.z], -this.dt)
    this.addGripContact(state, impulse, twist, [c.x, c.y, c.z])
  }

  private contactsOnRobots() {
    if (!this.spec.reactions && !this.live.robots.some((r) => r.motion.flex)) return
    const handled = new Set<PieceRecord>()
    // Several attempted chains can visit the same piece. Only a change
    // in separation can invalidate these readings during this pass.
    const readings = new Map<number, Contact[]>()
    const read = (id: number) => {
      let points = readings.get(id)
      if (!points) {
        points = this.solvedContacts(id, false)
        readings.set(id, points)
      }
      return points
    }
    for (const record of this.live.pieces.values()) {
      const { id } = record.state
      if (record.separating || record.state.gate !== undefined) continue
      const touches = this.live.touches.get(id)!
      const held = this.spec.reactions && record.state.holder !== undefined && !record.solids
      let loaded = !!held && touches.size > 0
      for (const i of touches.keys()) {
        if (this.parties[i].type === 'robot') {
          loaded = true
          break
        }
      }
      if ((!loaded && !record.solids?.driven) || handled.has(record)) continue
      const contacts = read(id)
      if (this.chainImpulse(record, contacts, handled, read)) continue
      // One supporting link lets us recover tangential as well as normal
      // reaction from Δp. Do this below the force-event threshold too.
      const first = contacts[0]
      if (
        !record.solids &&
        !record.state.asleep &&
        !record.carried &&
        first?.other.type === 'robot' &&
        contacts.every((c) => sameParty(c.other, first.other))
      ) {
        const net = this.hardImpulse(record)
        if (length(...net) < 0.00005 * this.piece(id).mass) {
          record.separating = true
          readings.clear()
          continue
        }
        if (held) this.hardGripContact(record, net)
        const load = contacts.reduce((sum, c) => sum + c.force, 0)
        for (const c of contacts)
          this.pieceLoad(
            first.other.id,
            first.other.link,
            id,
            c.at,
            add(rest, net, -c.force / load),
          )
        continue
      }
      if (held && contacts.length) {
        const net = this.hardImpulse(record)
        // Opposed patches can transmit a pure couple. A lone stale
        // manifold with no momentum change cannot.
        if (contacts.length > 1 || length(...net) >= 0.00005 * this.piece(id).mass)
          this.hardGripContact(record, net)
      }
      // Normal forces leave out friction and what the solver's last pass changed. If
      // the piece touches robots alone, all of it together is what the piece gained.
      let missing = rest,
        total = 0
      if (
        !record.solids &&
        !held &&
        !record.carried &&
        !record.state.asleep &&
        contacts.every((c) => c.other.type === 'robot')
      ) {
        missing = add(rest, this.hardImpulse(record), -1)
        for (const c of contacts) {
          missing = add(missing, c.normal, -c.force * this.dt)
          total += c.force
        }
      }
      for (const c of contacts) {
        if (c.other.type !== 'robot') continue
        const { id: seat, link } = c.other
        const load = add(rest, c.normal, c.force * this.dt)
        this.hardLoad(seat, link, id, c.at, total ? add(load, missing, c.force / total) : load)
      }
    }
    this.limitWedges(read)
    this.holdPieces(read)
    // Limit only delayed flex. Keep the full measured reaction for
    // chassis recoil, wheel support and instrumentation.
    this.live.robots.forEach(({ motion, loads }, id) => {
      const { flex } = motion
      if (!flex || !loads?.length) return
      const mechanism = mechanismOf(this.specs[id])
      mechanism.springs!.limitPieceReactions(flex, this.dt, (mount, carries) => {
        // Freeze just this mount at the start of the sweep. The chassis,
        // driven joints and other springs can still do work on the piece.
        const fixed = mechanism.solve(
          motion.chassis,
          (motion.measured ?? motion.axes).map((a) => a.q),
          flex.map((s) => (s === mount ? s.from : s)),
        )
        let work = 0
        for (const { piece, link, at, impulse } of loads) {
          const index = mechanism.indexOf(link)
          if (!carries(index)) continue
          const record = this.live.pieces.get(piece)!
          // The work of a chain, a feeder or a grip is not known here.
          if (record.solids || record.state.gate !== undefined || record.state.holder !== undefined)
            return undefined
          // J·(v_mid − v_mount) includes spin. Follow the same material
          // point through finite turns on the hardware.
          const local = relative(motion.to[index], { position: at, rotation: identity })
          const before = compose(motion.from[index], local).position
          const travel = add(compose(fixed[index], local).position, before, -1)
          const start = this.velocityOf(record.state, at)
          const { x, y, z } = this.body(record).velocityAtPoint(vector(at))
          const relativeSum = add(add(start, [x, y, z]), travel, -2 * this.rate)
          work += dot(impulse, relativeSum) / 2
        }
        return work
      })
      if (!this.spec.reactions) loads.length = 0
    })
  }

  // Rapier drives every link as an unstoppable body. A piece wedged between
  // a robot and something else then reports whatever force that motion takes,
  // which can throw the robot back harder than it arrived. The piece is only
  // a passive link in that chain. It can arrest the robot and pass on its own
  // kinetic energy, never more. Opposed plates already solve this exactly,
  // and powered rollers press through their own springs.
  private limitWedges(read: (id: number) => Contact[]) {
    const wedges = new Map<string, { seat: number; loads: PieceLoad[] }>()
    for (const { seat, load } of this.hardLoads) {
      const key = seat + ':' + load.piece
      const wedge = wedges.get(key)
      if (wedge) wedge.loads.push(load)
      else wedges.set(key, { seat, loads: [load] })
    }
    this.hardLoads.length = 0
    for (const { seat, loads } of wedges.values()) {
      const record = this.live.pieces.get(loads[0].piece)
      if (!record || record.state.holder !== undefined || record.state.gate !== undefined) continue
      // Where the far side of the piece is braced, and how fast that moves.
      let bearing = 0
      let anchor = rest
      for (const { other, at, force } of read(record.state.id)) {
        if (!(force > 0) || (other.type === 'robot' && other.id === seat)) continue
        bearing += force
        anchor = add(anchor, this.velocityAt(other, at), force)
      }
      if (!bearing) continue
      anchor = add(rest, anchor, 1 / bearing)
      const { motion } = this.live.robots[seat]
      const spec = this.specs[seat]
      const { support } = motion
      const base = motion.to[0]
      const mass = support?.mass ?? spec.mass
      const center = add(base.position, rotate(base.rotation, support?.center ?? rest))
      let push = rest
      let twist = rest
      let approach = 0
      for (const { link, at, impulse } of loads) {
        push = add(push, impulse)
        twist = add(twist, cross(add(at, center, -1), impulse))
        const v = add(this.velocityAt({ type: 'robot', id: seat, link }, at), anchor, -1)
        approach -= dot(impulse, v)
      }
      // The robot also leans its own weight on anything beneath it.
      approach += push[1] * gravity * this.dt
      // Without a wheel solver the chassis can only slide and turn.
      const [x, y, z] = push
      let inverse: number
      if (support) {
        const [a, b, c] = rotate(conjugate(base.rotation), twist)
        const [ix, iy, iz] = support.inertia
        inverse = (x * x + y * y + z * z) / mass + (a * a) / ix + (b * b) / iy + (c * c) / iz
      } else inverse = (x * x + z * z) / mass + twist[1] ** 2 * inverseYawInertia(spec, 1 / mass)
      if (!(inverse > 0)) continue
      // Allow the energy of a one millimetre settle, so that steady
      // pressure is never mistaken for a blow.
      const stock = this.piece(record.state.id)
      const own = add(record.state.velocity, anchor, -1)
      const spin = rotate(conjugate(record.state.rotation), record.state.spin)
      let energy = stock.mass * (dot(own, own) / 2 + gravity * 0.001)
      for (let k = 0; k < 3; k++) energy += (stock.inertia[k] * spin[k] ** 2) / 2
      const share = (Math.max(0, approach) + Math.sqrt(2 * inverse * energy)) / inverse
      if (share >= 1) continue
      for (const load of loads) {
        const excess = add(rest, load.impulse, share - 1)
        mechanismOf(spec).impulse(motion, load.link, load.at, excess)
        load.impulse = add(load.impulse, excess)
      }
    }
  }

  /** Tell each robot which of its loads come from a piece with its back against
   * something. Pushing harder on one of those meets more force at once. */
  private holdPieces(read: (id: number) => Contact[]) {
    if (!this.spec.reactions) return
    this.live.robots.forEach(({ loads }, seat) => {
      if (!loads?.length) return
      for (const load of loads) {
        const record = this.live.pieces.get(load.piece)
        const asked = length(...load.impulse)
        if (!record || !(asked > 0) || record.state.holder === seat) continue
        // Rapier moves links as if nothing could stop them, and answers with the
        // force that would take. Foam pressed flat passes on far less, besides what
        // it takes to turn the piece around. `Rig.kick` limits a resolved load by the
        // speed of the blow instead.
        const { x, y, z } = this.body(record).linvel()
        const turned =
          this.piece(load.piece).mass * length(...add([x, y, z], record.state.velocity, -1))
        const most = Math.max(turned, this.crushing(load.piece) * this.dt)
        const size = load.resolved ? asked : Math.min(asked, most)
        if (size < asked) load.impulse = add(rest, load.impulse, size / asked)
        // What the robot and everything else do to the piece along this push.
        const along = add(rest, load.impulse, 1 / size)
        let pushed = 0,
          braced = 0,
          clamped = 0,
          facing: { link: string; share: number } | undefined,
          depth = 0,
          nearest = Infinity
        for (const { other, at, normal, force, depth: give } of read(load.piece)) {
          if (!(force > 0)) continue
          const share = force * dot(normal, along)
          if (other.type !== 'robot' || other.id !== seat) {
            // Another loose piece gives way, or rides in the same hopper.
            if (other.type !== 'piece') braced -= share
            continue
          }
          if (share < 0 && other.link !== load.link) {
            clamped -= share
            if (!facing || share < facing.share) facing = { link: other.link, share }
            continue
          }
          pushed += share
          const d = length(...add(at, load.at, -1))
          if (share > 0 && d < nearest) {
            nearest = d
            depth = give
          }
        }
        if (!(pushed > 0)) continue
        const stiffness = Math.min(
          (2 * size * this.rate) / Math.max(depth, 0.0005),
          this.firmness(load.piece, depth),
        )
        const share = clamp(braced / pushed, 0, 1)
        if (share > 0.02)
          load.spring = {
            share,
            stiffness,
            velocity: this.velocityOf(record.state, load.at),
          }
        const inner = clamp(clamped / pushed, 0, 1 - share)
        if (facing && inner > 0.02) load.clamp = { link: facing.link, share: inner, stiffness }
      }
    })
  }

  /** Force that presses a piece nearly flat, N. */
  private crushing(id: number) {
    const piece = this.piece(id)
    let force = crushForces.get(piece)
    if (force === undefined) {
      const { stiffness, firm } = piece.parts[0].skin
      // Something thin and hard never gets that flat.
      const flat = 0.8 * Math.min(...piece.body.map(({ shape }) => halfThickness(shape)))
      const depth = Math.max(flat, 3 * firm)
      force = stiffness * depth * rise(depth, firm)
      crushForces.set(piece, force)
    }
    return force
  }

  /** Slope of a piece's own skin at this depth, N/m. It firms up as it closes. */
  private firmness(id: number, depth: number) {
    const { stiffness, firm } = this.piece(id).parts[0].skin
    const give = depth / firm
    return stiffness * (1 + 3 * give * give)
  }

  private read(record: PieceRecord) {
    const { state } = record
    if (state.gate !== undefined && !record.carried) return stopAtGate(record)
    record.carried = undefined
    if (record.solids) return this.readSolids(record, record.solids)
    const body = this.body(record)
    const asleep = body.isSleeping()
    if (asleep && state.asleep) {
      // It may have dozed off inside a robot that has since backed away.
      if (record.inside) this.partWays(record)
      return
    }
    state.asleep = asleep
    const p = body.translation(),
      q = body.rotation(),
      v = body.linvel(),
      w = body.angvel()
    state.position = [p.x, p.y, p.z]
    state.rotation = [q.x, q.y, q.z, q.w]
    state.velocity = [v.x, v.y, v.z]
    state.spin = [w.x, w.y, w.z]
    if (record.inside) this.partWays(record)
  }

  // Decide how fast each roller should turn.
  private feedWheels(robot: RobotState, id: number) {
    const { mode, motion } = robot
    const spec = this.specs[id]
    if (mode.run === 'spin' || mode.run === 'manual') return
    let output = mode.run === 'eject' ? -mode.output : mode.run === 'intake' ? mode.output : 0
    const { links, trains } = mechanismOf(spec)
    // A hand that has its piece stops its wheels, as a current limit would.
    const full = new Set(
      mode.run === 'intake'
        ? robot.holds.flatMap((h) => [links[h.link], ...h.rollers.map((r) => spec.rollers[r].link)])
        : [],
    )
    if (mode.run === 'intake')
      for (const [piece, found] of robot.pressed) {
        // With a preferred seat for this piece, slow down on the way in and stop
        // there. Without one, pull until the piece meets something solid.
        const seat = this.preferredSeat(robot, spec, this.live.pieces.get(piece)!.state, found.axle)
        if (!seat) continue
        found.best = Math.min(found.best, seat.gap)
        const there = seat.gap < 0.01 || seat.gap > found.best + 0.01
        output *= there && seat.gap < seat.within ? 0 : clamp(seat.gap / 0.06, 0.2, 1)
      }
    if (mode.run === 'intake') {
      // The current spike of a stalled wheel tells a real intake it is full.
      const stalled = [...robot.pressed.values()].some(({ press }) =>
        press.shafts.some((load, i) => treadStalled(load, motion.command[i], motion.output[i])),
      )
      const empty = !robot.pressed.size && !robot.holds.length
      if (empty) mode.strain = 0
      else if (mode.strain < stallTime) mode.strain = stalled ? mode.strain + this.dt : 0
      if (mode.strain >= stallTime) output = 0
    }
    const stroke = this.strokeOf(robot, spec)
    motion.command = spec.rollers.map(({ link, strokes }) => {
      if (full.has(link)) return 0
      return stroke !== undefined && strokes && Object.hasOwn(strokes, stroke)
        ? output * strokes[stroke]
        : output
    })
    if (trains && full.size)
      for (const { gears } of trains)
        if (gears.some(({ index }) => full.has(spec.rollers[index].link)))
          for (const { index } of gears) motion.command[index] = 0
  }
  // The wheel program asked for, or one named after the piece in the wheels.
  private strokeOf({ mode, pressed }: RobotState, spec: RobotSpec) {
    if (mode.stroke !== undefined) return mode.stroke
    for (const piece of pressed.keys()) {
      const { kind } = this.live.pieces.get(piece)!.state
      if (spec.rollers.some((r) => r.strokes && Object.hasOwn(r.strokes, kind))) return kind
    }
  }
  private preferredSeat(robot: RobotState, spec: RobotSpec, state: PieceState, axle: Vec3) {
    const { axis } = this.piece(state.id)
    const mechanism = mechanismOf(spec)
    let best: { gap: number; within: number; hold?: number } | undefined
    for (const pocket of spec.pockets) {
      if (pocket.piece !== state.kind) continue
      const seat = compose(robot.motion.to[mechanism.indexOf(pocket.link)], {
        position: pocket.at,
        rotation: pocket.rotation ?? identity,
      })
      const off = add(state.position, seat.position, -1)
      const gap = length(...add(off, axle, -dot(off, axle)))
      if (best && gap >= best.gap) continue
      if (axis && dot(rotate(state.rotation, axis), rotate(seat.rotation, axis)) < 0.9) continue
      best = { gap, within: pocket.within ?? 0.05, hold: pocket.hold }
    }
    return best
  }

  // Friction sets once a piece has stopped moving in the hand, provided the
  // wheels and surfaces of this robot could hold it up on their own.
  private grip(robot: RobotState, id: number) {
    const spec = this.specs[id]
    if (spec.transport === 'free') return
    const mechanism = mechanismOf(spec)
    const { from, to } = robot.motion
    for (const hold of [...robot.holds]) {
      const record = this.live.pieces.get(hold.piece)!
      if (record.solids) {
        this.keepSolids(robot, id, record, record.solids, hold)
        continue
      }
      this.settle(record, hold)
      const seat = compose(to[hold.link], hold.rest)
      const slip = length(...add(record.state.position, seat.position, -1))
      const twist = length(...turnBetween(record.state.rotation, seat.rotation))
      // Check split jaws on each reacting step. A ball can also be backed by
      // a separate link without a roller of its own.
      const check =
        (this.spec.reactions || this.live.steps % 6 === 0) &&
        (hold.jaws || hold.braced || !!centred(this.piece(hold.piece)))
      // With one-way motion and all treads on a single link, test whether
      // the current hardware still backs the grip at its attachment. The
      // driven wrist can get ahead of the piece during acceleration. Slip
      // and twist below already bound that lag. Separate jaws and reacting
      // arms instead need the load at the actual contacts.
      const press =
        check &&
        this.squeeze(
          record,
          id,
          mechanism,
          to,
          hold.jaws || (this.spec.reactions && !hold.braced) ? undefined : seat,
        )
      if (slip > hold.within || twist > 0.6 || (check && !press)) this.letGo(robot, id, hold)
      else if (press && hold.capacity) {
        // A partly open hand can still bear weight but resist less acceleration.
        // Estimate strength at the original attachment in the current jaws. A
        // moving piece can lag the hand a fraction of a step. The actual contacts
        // above still decide whether the piece has slipped out.
        const seated = this.squeeze(record, id, mechanism, to, seat) ?? press
        hold.limit = Math.min(seated.traction, hold.capacity.limit)
        hold.torsion = Math.min(seated.torsion, hold.capacity.torsion)
      }
    }
    if (robot.mode.run === 'eject' || robot.mode.run === 'spin') return
    for (const [piece, found] of robot.pressed) {
      const record = this.live.pieces.get(piece)!
      const { state } = record
      const { shafts } = found.press
      if (
        robot.mode.run === 'manual' &&
        shafts.some((load, i) => load > 0 && robot.motion.command[i] !== 0)
      ) {
        found.seated = 0
        continue
      }
      const link = mechanism.indexOf(spec.rollers[holding(spec, shafts)].link)
      // Motion of the piece as seen from the moving hand.
      const { center } = this.piece(state.id)
      const middle = add(state.position, rotate(state.rotation, center))
      const before = compose(
        from[link],
        relative(to[link], { position: middle, rotation: identity }),
      )
      const drift = add(state.velocity, add(middle, before.position, -1), -this.rate)
      const turning = turnBetween(from[link].rotation, to[link].rotation)
      const linear = length(...drift)
      const angular = 0.1 * length(...add(state.spin, turning, -this.rate))
      let slip = record.solids ? this.slipOf(record.solids, found, robot, id) : linear + angular
      if (
        this.spec.reactions &&
        !record.solids &&
        robot.motion.flex &&
        robot.mode.run !== 'intake' &&
        centred(this.piece(piece)) &&
        robot.loads &&
        shafts.some((load, i) => load > 0 && spec.rollers[i].link !== mechanism.links[link])
      ) {
        // Unpowered jaws can flex independently. For a ball each contact
        // samples the local surface speed. Include residual tread motion
        // and reject a fast centre or spin even if a contact rolls in place.
        const tread = Math.max(
          ...shafts.map((load, i) =>
            load ? Math.abs(robot.motion.output[i] * spec.rollers[i].speed) : 0,
          ),
        )
        const speeds = robot.loads.flatMap(({ piece, link, at }) => {
          if (piece !== state.id) return []
          const v = this.velocityAt({ type: 'robot', id, link }, at)
          return [length(...add(this.velocityOf(state, at), v, -1))]
        })
        if (speeds.length) slip = Math.max(linear, angular, Math.max(...speeds) + tread)
      }
      // Below a slow creep rubber sticks. One rough step does not undo that.
      found.seated = Math.max(
        Math.min(0, found.seated),
        found.seated + (slip < creep ? this.dt : -2 * this.dt),
      )
      if (found.seated < settleTime || state.holder !== undefined) continue
      const press = this.squeeze(record, id, mechanism, to)
      if (!press) {
        // It would drop out. Let things change before asking again.
        found.seated = -0.1
        continue
      }
      const seat = this.preferredSeat(robot, spec, state, found.axle)
      const known = seat && seat.gap < seat.within ? seat.hold : undefined
      const limit = known ?? press.traction
      const torsion = (press.torsion * limit) / press.traction
      const variable =
        this.spec.reactions && !record.solids && known === undefined && !!centred(this.piece(piece))
      const rollers = press.shafts.flatMap((load, i) => (load > 0 ? [i] : []))
      const clamps = press.shares?.map(({ solid, traction, torsion, shaft }) => {
        const on = mechanism.indexOf(spec.rollers[shaft].link)
        const share = limit / press.traction
        return {
          solid,
          link: on,
          rest: relative(to[on], record.solids!.now[solid]),
          limit: traction * share,
          torsion: torsion * share,
        }
      })
      const jaws = rollers.some((i) => mechanism.indexOf(spec.rollers[i].link) !== link)
      const braced =
        !jaws && !record.solids && !this.squeeze(record, id, mechanism, to, undefined, link)
      robot.holds.push({
        clamps,
        piece,
        link,
        rest: relative(to[link], state),
        limit,
        torsion,
        ...(variable && { capacity: { limit, torsion } }),
        within: seat?.within ?? 0.05,
        rollers,
        jaws,
        ...(braced && { braced }),
        // Manual output on other rollers did not bring this piece into its grip.
        stroke: robot.mode.run === 'manual' ? undefined : this.strokeOf(robot, spec),
        steady: { push: rest, twist: rest },
        goal: { velocity: state.velocity, spin: state.spin },
      })
      robot.pressed.delete(piece)
      state.holder = id
      record.inside = undefined
      // From here the piece moves as part of the robot. It still meets the field,
      // other pieces and other robots.
      if (clamps) {
        for (const body of this.bodies(record)) body.enableCcd(false)
        continue
      }
      this.meet(record, frameOf(id) | handOf(id))
      // Swept against a hand that moves with it, a piece would be stopped short
      // of where the hand is going. The next contact still catches it.
      this.body(record).enableCcd(false)
    }
  }
  // A held piece no longer collides with its own robot. Query the current
  // backing faces without restoring collisions or applying extra impulses.
  private gripSupports(record: PieceRecord, id: number, seat?: Pose) {
    const contacts: Support[] = []
    const piece = this.body(record)
    const around = seat?.position ?? record.state.position
    const reach = this.piece(record.state.id).reach + 0.002
    for (const handle of this.live.robots[id].bodies) {
      if (handle === undefined) continue
      const link = this.world.getRigidBody(handle)
      for (let i = 0; i < link.numColliders(); i++) {
        const other = link.collider(i)
        const { x, y, z } = other.translation()
        if (length(...add([x, y, z], around, -1)) > reach + girth(other)) continue
        for (let j = 0; j < record.outside; j++) {
          const own = piece.collider(j)
          const hit = seat
            ? other.contactShape(own.shape, vector(seat.position), quaternion(seat.rotation), 0.002)
            : own.contactCollider(other, 0.002)
          if (!hit) continue
          const p = seat ? hit.point2 : hit.point1
          const n = seat ? hit.normal2 : hit.normal1
          contacts.push({
            at: [p.x, p.y, p.z],
            normal: [n.x, n.y, n.z],
            friction: own.friction() * other.friction(),
            velocity: rest,
            gap: hit.distance,
          })
        }
      }
    }
    return contacts
  }

  // What this robot's stopped wheels and the parts touching a piece could hold.
  private squeeze(
    record: PieceRecord,
    id: number,
    mechanism: Mechanism,
    links: Pose[],
    seat?: Pose,
    /** Count on the surfaces of this link alone. */
    only?: number,
  ) {
    const { state } = record
    const piece = this.piece(state.id)
    const shafts = mechanism.shafts(links)
    if (this.spec.tolerances?.gripDrift)
      shafts.forEach((wheel, k) => {
        const slot = mechanism.spec.rollers[k].driftSlot ?? k
        const grip = gripFactor(this.spec.tolerances, id, slot, this.time)
        wheel.friction *= grip
        if (wheel.treads) wheel.treadGrip = grip
      })
    const rigid = !record.solids
    const probe = (supports: Support[]) =>
      trapped(
        shafts,
        supports,
        seat ?? { position: state.position, rotation: state.rotation },
        (pose, motion) =>
          pressedBody(piece, state.bend ? { ...pose, bend: state.bend } : pose, motion),
        // Give the stopped-wheel test the same settling time at every world rate.
        rigid ? 1 / 120 : this.dt,
        gravity,
      )
    if (rigid && state.holder === id) {
      // A held piece no longer generates contacts with its own robot.
      // In a one-way simulation, test the treads alone before asking
      // a backing face to carry any of the load.
      if (!this.spec.reactions) {
        const unbraced = probe([])
        if (unbraced) return unbraced
      }
      return probe(this.gripSupports(record, id, seat))
    }
    return probe(
      this.supports(record, (i) => {
        const party = this.parties[i]
        return (
          party.type === 'robot' &&
          party.id === id &&
          (only === undefined || party.link === mechanism.links[only])
        )
      }),
    )
  }
  /** Used by RigidRobot. */
  grasp(id: number, piece: number) {
    this.requireOpen()
    const record = this.live.pieces.get(piece)
    if (!record) return
    return this.squeeze(record, id, mechanismOf(this.specs[id]), this.live.robots[id].motion.to)
  }
  /** Used by RigidRobot. */
  letGo(robot: RobotState, id: number, hold: Hold) {
    robot.holds = robot.holds.filter((h) => h !== hold)
    const record = this.live.pieces.get(hold.piece)
    if (!record) return
    record.state.holder = undefined
    if (record.solids) {
      this.dismount(record, record.solids)
      record.solids.still = 0
      for (const body of this.bodies(record)) body.enableCcd(true)
      return
    }
    this.body(record).enableCcd(true)
    // The hand can push on it again at once. The rest of the robot has to wait
    // until the piece is out of its outline.
    if (hold.link) record.inside = { robot: id, layers: frameOf(id) }
    this.meet(record, hold.link ? frameOf(id) : 0)
  }
  // Choose the robot frame a piece passes through, if any.
  private meet(record: PieceRecord, except = 0) {
    const body = this.body(record)
    const groups = outsideLayer(this.piece(record.state.id), except)
    for (let i = 0; i < record.outside; i++) body.collider(i).setCollisionGroups(groups)
  }
  // How far a piece has sunk into the parts of a robot on some layers.
  private overlap(record: PieceRecord, robot: number, layers: number, solid = 0) {
    const body = this.world.getRigidBody(record.handles[solid])
    const count = record.solids ? body.numColliders() : record.outside
    let depth = -Infinity
    for (const handle of this.live.robots[robot].bodies) {
      if (handle === undefined) continue
      const link = this.world.getRigidBody(handle)
      for (let i = 0; i < link.numColliders(); i++) {
        const part = link.collider(i)
        if (!((part.collisionGroups() >>> 16) & layers)) break
        for (let j = 0; j < count; j++)
          depth = Math.max(depth, -(body.collider(j).contactCollider(part, 0.001)?.distance ?? 1))
      }
    }
    return depth
  }
  /** A piece that a robot pinched too hard gives way to its wheels as well. */
  private yields({ inside }: PieceRecord, robot: number) {
    return yielding(inside, robot)
  }
  // A piece leaves the grip, or a pinch, while still inside the robot. Let the
  // two collide again once they no longer overlap.
  private partWays(record: PieceRecord) {
    const { robot, layers } = record.inside!
    if (this.overlap(record, robot, layers) > 0) return
    if (this.yields(record, robot)) {
      const { state } = record
      const piece = this.piece(state.id)
      const wheels = mechanismOf(this.specs[robot]).shafts(this.live.robots[robot].motion.to)
      const { firm } = piece.parts[0].skin
      if (wheelDents(wheels, pressedBody(piece, state)).some((d) => d.depth > firm)) return
    }
    this.meet(record)
    record.inside = undefined
  }
  // The drive solver does not feel pieces, so a robot can close on one that has
  // nowhere to go. The field wins. Once the squeeze is more than the skin can
  // take, the piece gives way into the robot instead of being forced through a
  // wall or fired out of the gap.
  private pinch({ piece, other, impulse, fresh }: Knock) {
    const record = this.live.pieces.get(piece)!
    const { parts, mass } = this.piece(record.state.id)
    if (other.type === 'piece' || record.inside || record.state.holder !== undefined) return
    // A passing hit can be this deep for a step. A pinch goes on shoving hard.
    if (fresh || impulse < 1.5 * mass || this.spec.reactions) return
    if (record.solids) return this.pinchSolids(record, record.solids)
    // Squeeze from each robot, and from the field, in firm depths of the skin.
    const field = -1
    const strain = new Map([[field, 0]])
    this.live.robots.forEach((robot, id) => {
      if (robot.pressed.has(piece)) strain.set(id, 0)
    })
    this.meetings(
      'all',
      record,
      (i) => this.parties[i].type !== 'piece',
      ({ depth, part, other: index }) => {
        const party = this.parties[index]
        const side = party.type === 'robot' ? party.id : field
        strain.set(side, Math.max(strain.get(side) ?? 0, depth / parts[part].firm))
      },
    )
    const sides = Array.from(strain).sort((a, b) => b[1] - a[1])
    const robot = sides.find(([side]) => side !== field)?.[0]
    if (robot === undefined || sides[0][1] + sides[1][1] < crush) return
    const layers = frameOf(robot) | handOf(robot)
    record.inside = { robot, layers }
    record.braces = []
    this.meet(record, layers)
  }

  // Pieces that bend --------------------------------------------------------
  // Each solid is a body, and springs join them. They sleep, collide and tunnel
  // like any other body. What follows is what they need as one piece.

  private addChain(
    id: number,
    kind: string,
    piece: Compiled,
    chain: Chain,
    launch: Launch,
    draw: number,
  ) {
    const { position = [0, 0, 0], rotation = identity } = launch
    const { velocity = [0, 0, 0], spin = [0, 0, 0] } = launch
    const bend = launch.bend ?? Array<number>(3 * chain.at.length).fill(0)
    const state: PieceState = {
      id,
      kind,
      position,
      rotation,
      velocity,
      spin,
      bend,
      asleep: false,
      ...(draw !== id && { specimen: draw }),
    }
    const now = framesOf(chain, bend).map((frame) => {
      const pose = compose(state, frame)
      return { ...pose, velocity: this.velocityOf(state, pose.position), spin }
    })
    const bodies = now.map((solid, i) => {
      const body = this.world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(...solid.position)
          .setRotation(quaternion(solid.rotation))
          .setLinvel(...solid.velocity)
          .setAngvel(vector(spin))
          .setCcdEnabled(true)
          .setSoftCcdPrediction(solidStride),
      )
      const { shape, rotation: own } = piece.body[i]
      for (const desc of colliders([{ shape, rotation: own }])) {
        finish(desc, piece.material)
          .setActiveEvents(events)
          .setCollisionGroups(outsideLayer(piece))
          // While it rides in a hand it still has to notice a wall.
          .setActiveCollisionTypes(R.ActiveCollisionTypes.ALL)
        this.own(this.world.createCollider(desc, body).handle, { type: 'piece', id })
      }
      return body
    })
    // One density throughout, which gives each solid its share of the mass.
    const parts = bodies.map((b) =>
      Array.from({ length: b.numColliders() }, (_, i) => b.collider(i)),
    )
    const density = piece.mass / parts.flat().reduce((sum, c) => sum + c.volume(), 0)
    bodies.forEach((body, i) => {
      for (const part of parts[i]) part.setDensity(density)
      body.recomputeMassPropertiesFromColliders()
      for (const part of parts[i]) part.setContactForceEventThreshold(4 * body.mass() * gravity)
    })
    const joints = chain.joints.map(({ a, b, armA, armB, ...bend }) => ({
      handle: spring(this.world, bodies[a], bodies[b], armA, armB, bend),
      tight: 1,
    }))
    const joined = new Set(chain.joints.flatMap(({ a, b }) => [`${a} ${b}`, `${b} ${a}`]))
    for (const [a, b] of overlapping(piece.body))
      if (!joined.has(`${a} ${b}`)) ignore(this.world, bodies[a], bodies[b])
    this.live.pieces.set(id, {
      state,
      handles: bodies.map((b) => b.handle),
      outside: 0,
      watched: false,
      rested: false,
      braces: [],
      solids: {
        now,
        before: now,
        masses: bodies.map((b) => b.mass()),
        moments: bodies.map((b) => {
          const { x, y, z } = b.principalInertia()
          const q = b.principalInertiaLocalFrame()
          return { inertia: [x, y, z], axes: [q.x, q.y, q.z, q.w] }
        }),
        reach: this.reachOf(piece, state.position, now),
        joints,
        inside: now.map(() => undefined),
        still: 0,
        pace: rest,
      },
    })
    this.live.touches.set(id, new Map())
    return id
  }
  private reachOf({ solids }: Compiled, from: Vec3, now: readonly Pose[]) {
    return now.reduce(
      (most, { position }, i) =>
        Math.max(most, length(...add(position, from, -1)) + solids[i].reach),
      0,
    )
  }

  private readSolids(record: PieceRecord, solids: Solids) {
    const { state } = record
    const bodies = this.bodies(record)
    const asleep = bodies.every((body) => body.isSleeping())
    const partWays = () =>
      solids.inside.forEach((apart, i) => {
        if (apart) this.partSolid(record, solids, i, apart)
      })
    if (asleep && state.asleep) return partWays()
    state.asleep = asleep
    const piece = this.piece(state.id)
    let velocity = rest,
      spin = rest
    solids.before = solids.now
    solids.now = bodies.map((body, i) => {
      const p = body.translation(),
        q = body.rotation(),
        v = body.linvel(),
        w = body.angvel()
      const solid = {
        position: [p.x, p.y, p.z] as Vec3,
        rotation: [q.x, q.y, q.z, q.w] as Quat,
        velocity: [v.x, v.y, v.z] as Vec3,
        spin: [w.x, w.y, w.z] as Vec3,
      }
      velocity = add(velocity, solid.velocity, solids.masses[i] / piece.mass)
      spin = add(spin, solid.spin, solids.masses[i] / piece.mass)
      return solid
    })
    Object.assign(state, bendOf(piece.chain!, solids.now, state.rotation), { velocity, spin })
    solids.reach = this.reachOf(piece, state.position, solids.now)
    partWays()
    this.doze(record, solids)
  }
  // Links that overlap hum against each other by a few micrometres, which can keep
  // Rapier from calling them still. Put a piece to sleep once it has stayed where
  // it is for a second, twice as long as Rapier waits.
  private doze({ state }: PieceRecord, solids: Solids) {
    const { now, driven, riding } = solids
    const alone = Array.from(this.live.touches.get(state.id)!.keys()).every(
      (i) => this.parties[i].type === 'fixture',
    )
    if (state.asleep || driven || riding || !alone || length(...state.velocity) > still) {
      solids.calm = undefined
      return
    }
    const near = solids.calm?.at.every(
      ({ position, rotation }, i) =>
        length(...add(now[i].position, position, -1)) < 0.0005 &&
        length(...turnBetween(rotation, now[i].rotation)) < 0.01,
    )
    if (!near) solids.calm = { at: now, since: this.live.steps }
    else if (this.live.steps - solids.calm!.since > this.rate) {
      for (const body of this.bodies(this.live.pieces.get(state.id)!)) body.sleep()
      solids.calm = undefined
    }
  }

  // As `pressPiece`, for a piece that bends. While a wheel, a grip or a hard squeeze
  // has hold of it, chain.ts moves it. Holding only sets the friction. The wheels
  // and walls go on pressing, or a piece squeezed into its place would spring out.
  private pressSolids(
    record: PieceRecord,
    solids: Solids,
    all: readonly Shaft[][],
    around: readonly ReturnType<typeof surround>[],
  ) {
    const { state } = record
    const { robots } = this.live
    if (state.gate !== undefined || this.ride(record, solids)) return
    const { now, masses, reach, inside } = solids
    const piece = this.piece(state.id)
    const { holder } = state
    const hold =
      holder === undefined ? undefined : robots[holder].holds.find((h) => h.piece === state.id)
    const close: { shaft: Shaft; robot: number; roller: number }[] = []
    all.forEach((shafts, robot) => {
      const { center, radius, spans } = around[robot]
      if (outsideReach(state.position, center, reach + radius)) return
      shafts.forEach((shaft, roller) => {
        const near = now.some(({ position }, i) =>
          nearShaft(position, piece.solids[i].reach, shaft, spans[roller], 0.03),
        )
        if (near) close.push({ shaft, robot, roller })
      })
    })
    const free = () => {
      this.drive(record, solids, false)
      if (!state.asleep) this.firmUp(piece.chain!, solids)
      solids.squeezed = false
      for (const robot of robots) robot.pressed.delete(state.id)
    }
    const alone = !hold && !close.length
    // A quick piece passes a bar or an edge in less than a step. Rapier would treat
    // that as a wall across its way.
    const quick = alone && now.some(({ velocity }) => length(...velocity) > ahead * this.rate)
    if (alone && !solids.squeezed && !quick) return free()
    const treads = close.reduce((most, { shaft }) => Math.max(most, Math.abs(shaft.speed)), 0)
    const walls = this.wallsOf(record, solids, treads)
    // Rapier's contact springs go by mass, and one solid has little. It sinks in
    // where the skin would push back.
    const sunk = walls.some((w) => w.depth > 0.003)
    // What can move out of its way has to share the blow, and only Rapier moves that.
    const outside = walls.filter((w) => w.against === undefined)
    if (quick && (!outside.length || outside.some((w) => w.loose))) return free()
    if (alone && !quick && !solids.driven && !sunk) return free()
    const held = new Set(hold?.clamps!.map((c) => c.solid))
    const bodies = this.bodies(record)
    const found = pressChain({
      react: this.reactions(state.id, close),
      chain: piece.chain!,
      solids: now.map((solid, i) => {
        const com = bodies[i].worldCom()
        const center: Vec3 = [com.x, com.y, com.z]
        const { inertia, axes } = solids.moments[i]
        return {
          center,
          offset: add(center, solid.position, -1),
          rotation: solid.rotation,
          velocity: solid.velocity,
          spin: solid.spin,
          mass: masses[i],
          // `spread` divides by what it is given.
          inertia: spread(multiply(solid.rotation, axes), [
            1 / inertia[0],
            1 / inertia[1],
            1 / inertia[2],
          ]),
          reach: piece.solids[i].reach,
          skin: piece.parts[i].skin,
          firm: piece.parts[i].firm,
          surface: (at) => pressedSolid(piece, i, at).surface,
        }
      }),
      shafts: close.map((c) => c.shaft),
      // Field treads stay on the field side of a squeeze. They cannot
      // yield as robot hands do or acquire a player collision layer.
      ids: close.map(
        (c) =>
          (c.robot < robots.length ? c.robot : robotLimit + c.robot - robots.length) * 64 +
          c.roller,
      ),
      robots: close.map((c) => (c.robot < robots.length ? c.robot : -1)),
      walls,
      clamps: hold ? this.clampsOf(hold, robots[holder!], now) : [],
      dt: this.dt,
      gravity,
      glide:
        1 + dragLoss(piece.drag ?? 0, piece.mass, length(...state.velocity), this.dt) / piece.mass,
      skip: (shaft, solid) => yielding(inside[solid], close[shaft].robot),
      set: (shaft, solid) => close[shaft].robot === holder && held.has(solid),
      last: solids.driven ? solids.memory : undefined,
    })
    const pressed = found.walls.reduce((sum, load) => sum + load, 0)
    solids.squeezed = pressed > 3 * piece.mass * gravity
    if (!hold && !(found.force > 0) && !(solids.driven ? solids.squeezed : sunk) && !quick)
      return free()
    this.drive(record, solids, true)
    solids.memory = found.memory
    bodies.forEach((body, i) => {
      body.setNextKinematicTranslation(vector(found.poses[i].position))
      body.setNextKinematicRotation(quaternion(found.poses[i].rotation))
    })
    solids.contacts = walls.flatMap(({ at, normal, depth, other, against }, i) =>
      found.walls[i] > 0 && against === undefined
        ? [
            {
              other: this.parties[other],
              at,
              normal,
              depth: Math.max(0, depth),
              force: found.walls[i],
            },
          ]
        : [],
    )
    found.gave.forEach((robot, i) => {
      if (robot !== undefined) this.yieldSolid(record, solids, i, robot)
    })
    const { shafts: loads, speeds, force, bearing } = found
    close.forEach(({ shaft, robot }, i) => {
      if (!loads[i]) return
      if (shaft.coupling)
        return acceptTread(all[close[i].robot], shaft.coupling, speeds[i], this.loaded)
      shaft.speed = speeds[i]
      if (shaft.motor || robot >= robots.length) shaft.pull = 0
      this.loaded.add(shaft)
    })
    robots.forEach((robot, id) => {
      const shafts = robot.motion.output.map(() => 0)
      close.forEach((c, i) => {
        if (c.robot === id) shafts[c.roller] = loads[i]
      })
      const most = Math.max(...shafts)
      if (!(most > 0) || id === holder) {
        robot.pressed.delete(state.id)
        return
      }
      const now = {
        press: { impulse: rest, twist: rest, force, traction: 0, torsion: 0, shafts, speeds },
        axle: all[id][shafts.indexOf(most)].axis,
        bearing: bearing.flatMap(({ solid, shaft, load }) =>
          close[shaft].robot === id ? [{ solid, roller: close[shaft].roller, load }] : [],
        ),
      }
      const before = robot.pressed.get(state.id)
      if (before) Object.assign(before, now)
      else robot.pressed.set(state.id, { ...now, seated: 0, best: Infinity })
    })
  }
  // Rapier's springs stay as stiff as they start. Set them again while it is bent,
  // for the middle of the step. A spring that lagged behind would let go harder
  // than it was wound up.
  private firmUp({ joints }: Chain, { now, joints: springs }: Solids) {
    springs.forEach((spring, i) => {
      const { a, b, firm, ...joint } = joints[i]
      const opening = add(now[b].spin, now[a].spin, -1)
      const angle = add(turnBetween(now[a].rotation, now[b].rotation), opening, this.dt / 2)
      const chord = dot(angle, angle)
      const { push } = firmness(chord, firm)
      const tight = chord > 0.05 ? push : 1
      if (tight === spring.tight) return
      spring.tight = tight
      tighten(this.world, spring.handle, joint, tight)
    })
  }
  // Hand a piece over between chain.ts and Rapier, at the speed it has.
  private drive(record: PieceRecord, solids: Solids, driven: boolean) {
    if (!!solids.driven === driven) return
    const { KinematicPositionBased, Dynamic } = R.RigidBodyType
    const velocities = solids.memory?.velocities
    solids.driven = driven
    solids.contacts = solids.memory = undefined
    this.bodies(record).forEach((body, i) => {
      body.setBodyType(driven ? KinematicPositionBased : Dynamic, true)
      if (driven) return
      const [x, y, z, a, b, c] = velocities
        ? velocities.subarray(6 * i, 6 * i + 6)
        : [...solids.now[i].velocity, ...solids.now[i].spin]
      body.setLinvel({ x, y, z }, true)
      body.setAngvel({ x: a, y: b, z: c }, true)
    })
  }
  /** Every surface a piece that bends could meet within the step, its own folds
   *  included, as chain.ts takes them. `treads` is the speed of the fastest wheel
   *  that could fling it. */
  private wallsOf(record: PieceRecord, { now }: Solids, treads: number) {
    const walls: (Wall & { other: number; loose: boolean })[] = []
    const { chain, material, solids, body: links } = this.piece(record.state.id)
    const beside = [...chain!.joints.map(({ a, b }) => [a, b]), ...overlapping(links)]
    const linked = (i: number, j: number) =>
      beside.some(([a, b]) => (a === i && b === j) || (a === j && b === i))
    const bodies = this.bodies(record)
    const mine = this.owners.get(bodies[0].collider(0).handle)
    const meet = (
      solid: number,
      own: Collider,
      collider: Collider,
      far: number,
      find: () => readonly Spot[],
    ) => {
      const other = this.owners.get(collider.handle)
      if (other === undefined) return 0
      const party = this.parties[other]
      const parent = collider.parent()!
      let against: number | undefined
      if (other === mine) {
        against = record.handles.indexOf(parent.handle)
        if (against <= solid || linked(solid, against)) return 0
      }
      const from = walls.length
      let spots = find()
      // Old contact points say little about a wall that it slides or flies past.
      let look: Wall['look']
      const way =
        against === undefined
          ? add(now[solid].velocity, this.surfaceSpeed(other, parent, now[solid].position), -1)
          : rest
      if (length(...way) * this.dt > stale) {
        const closer = this.lookAt(own, now[solid], collider, far)
        const spot = closer(now[solid], rest, 0, 0)
        const aside = spot ? add(way, spot.normal, -dot(way, spot.normal)) : way
        if (length(...aside) * this.dt > stale) {
          look = closer
          if (!spot || spot.depth < 0) spots = spot ? [spot] : []
        }
      }
      for (const { at, normal, depth } of spots) {
        const velocity = against === undefined ? this.surfaceSpeed(other, parent, at) : rest
        // Leave out what it will not get near in this step.
        const behind = against === undefined ? velocity : now[against].velocity
        const nearing = dot(add(now[solid].velocity, behind, -1), normal)
        if (-depth > 0.004 + 1.5 * Math.max(0, nearing, treads) * this.dt) continue
        walls.push({
          at,
          normal,
          friction: material.friction * collider.friction(),
          velocity,
          solid,
          depth,
          points: 1,
          other,
          loose: parent.isDynamic(),
          against,
          robot: party.type === 'robot' ? party.id : undefined,
          look,
        })
      }
      const points = walls.length - from
      for (let i = from; i < walls.length; i++) walls[i].points = points
      return spots.length
    }
    bodies.forEach((body, solid) => {
      const { position, velocity } = now[solid]
      const far = Math.max(length(...velocity), treads) * this.dt
      for (let c = 0; c < body.numColliders(); c++) {
        const own = body.collider(c)
        const seen = new Set<number>()
        this.world.contactPairsWith(own, (collider) => {
          if (meet(solid, own, collider, far, () => this.spotsOf(own, collider)))
            seen.add(collider.handle)
        })
        if (far < ahead) continue
        // Rapier looked for these before its last step, no further than it was
        // going then. Something this quick may have come closer since.
        const nearest = (collider: Collider) => {
          const spot = own.contactCollider(collider, far)
          if (!spot) return []
          const { point1: p, normal1: n, distance } = spot
          return [{ at: [p.x, p.y, p.z], normal: [n.x, n.y, n.z], depth: -distance } as Spot]
        }
        this.world.intersectionsWithShape(
          vector(position),
          quaternion(identity),
          new R.Ball(solids[solid].reach + far),
          (collider) => {
            if (!seen.has(collider.handle)) meet(solid, own, collider, far, () => nearest(collider))
            return true
          },
          undefined,
          own.collisionGroups(),
          undefined,
          body,
        )
      }
    })
    return walls
  }
  /** Where a quick solid is nearest to a wall, or where it will hit it. */
  private lookAt(own: Collider, solid: Pose, collider: Collider, far: number) {
    const mount = relative(solid, standing(own))
    const wall = standing(collider)
    const drift = this.surfaceSpeed(
      this.owners.get(collider.handle)!,
      collider.parent()!,
      wall.position,
    )
    return (at: Pose, velocity: Vec3, time: number, span: number): Spot | undefined => {
      const { position, rotation } = compose(at, mount)
      const from = vector(position),
        turn = quaternion(rotation),
        there = vector(add(wall.position, drift, time)),
        facing = quaternion(wall.rotation)
      const near = own.shape.contactShape(from, turn, collider.shape, there, facing, far + ahead)
      if (!near) return
      const { point1: p, normal1: n, distance } = near
      const spot: Spot = { at: [p.x, p.y, p.z], normal: [n.x, n.y, n.z], depth: -distance }
      const way = add(velocity, drift, -1)
      if (!span || distance <= 0) return spot
      const hit = own.shape.castShape(
        from,
        turn,
        vector(way),
        collider.shape,
        there,
        facing,
        vector(rest),
        0,
        span,
        false,
      )
      // It goes past. Only something else can still push it into the wall.
      if (!hit)
        return { ...spot, depth: Math.min(-distance, -dot(way, spot.normal) * span - 0.002) }
      const { witness1: w, normal1: m, time_of_impact: late } = hit
      const normal = rotate(rotation, [m.x, m.y, m.z])
      return {
        at: add(position, rotate(rotation, [w.x, w.y, w.z])),
        normal,
        depth: -Math.max(0, dot(way, normal)) * late,
      }
    }
  }
  /** Where two colliders meet. Rapier found the points before its last step, so
   *  work out how deep they are now. */
  private spotsOf(own: Collider, collider: Collider) {
    const spots: Spot[] = []
    this.world.contactPair(own, collider, (manifold, flipped) => {
      const { x, y, z } = manifold.normal()
      const sign = flipped ? -1 : 1
      const normal: Vec3 = [sign * x, sign * y, sign * z]
      for (let i = 0; i < manifold.numContacts(); i++) {
        const one = manifold.localContactPoint1(i),
          two = manifold.localContactPoint2(i)
        if (!one || !two) continue
        const at = onCollider(own, flipped ? two : one),
          facing = onCollider(collider, flipped ? one : two)
        spots.push({ at, normal, depth: dot(add(at, facing, -1), normal) })
      }
    })
    return spots
  }
  private surfaceSpeed(index: number, body: InstanceType<typeof R.RigidBody>, at: Vec3): Vec3 {
    const party = this.parties[index]
    if (party.type !== 'fixture' || !body.isKinematic()) return this.velocityAt(party, at)
    const v = body.linvel(),
      w = body.angvel(),
      p = body.translation()
    return add([v.x, v.y, v.z], cross([w.x, w.y, w.z], add(at, [p.x, p.y, p.z], -1)))
  }

  // Carry a settled piece along without solving it. False if it has to be solved.
  private ride(record: PieceRecord, solids: Solids) {
    const { holder, position } = record.state
    const { riding } = solids
    if (holder === undefined) return false
    const { motion, holds } = this.live.robots[holder]
    const hold = holds.find((h) => h.piece === record.state.id)!
    const from = motion.from[hold.link],
      to = motion.to[hold.link]
    // Velocity of the hand at the piece, and what else would disturb it.
    const next = compose(to, relative(from, { position, rotation: identity })).position
    const pace = add(next, position, -1).map((v) => v * this.rate) as unknown as Vec3
    const hard = Math.max(jolt, (firmly * hold.limit) / this.piece(record.state.id).mass)
    const jolted = length(...add(pace, solids.pace, -1)) * this.rate > hard
    solids.pace = pace
    const shifting = hold.clamps!.some(({ link }, i) => {
      if (link === hold.link) return false
      const before = riding ? riding.grip[i] : relative(from, motion.from[link]),
        after = relative(to, motion.to[link])
      const turned = turnBetween(before.rotation, after.rotation)
      const moved = length(...add(after.position, before.position, -1)) + length(...turned)
      return moved > (riding ? strayed : flexing)
    })
    const visited = Array.from(this.live.touches.get(record.state.id)!.keys()).some((i) => {
      const party = this.parties[i]
      return party.type !== 'robot' || party.id !== holder
    })
    const quiet = !jolted && !shifting && !visited
    if (!riding) {
      if (!quiet) solids.still = 0
      if (solids.still < rideTime * this.rate) return false
      solids.riding = {
        link: hold.link,
        rests: solids.now.map((s) => relative(from, s)),
        grip: hold.clamps!.map(({ link }) => relative(from, motion.from[link])),
      }
      solids.driven = false
      solids.memory = undefined
      this.bodies(record).forEach((body, i) => {
        body.setBodyType(R.RigidBodyType.KinematicPositionBased, true)
        this.meetSolid(record, i, frameOf(holder) | handOf(holder))
      })
    } else if (!quiet) {
      this.dismount(record, solids)
      return false
    }
    this.bodies(record).forEach((body, i) => {
      const pose = compose(to, solids.riding!.rests[i])
      body.setNextKinematicTranslation(vector(pose.position))
      body.setNextKinematicRotation(quaternion(pose.rotation))
    })
    this.live.robots[holder].pressed.delete(record.state.id)
    return true
  }
  // Back to a piece that bends, at the speed it was carried.
  private dismount(record: PieceRecord, solids: Solids) {
    if (!solids.riding) return
    solids.riding = undefined
    solids.still = 0
    this.bodies(record).forEach((body, i) => {
      body.setBodyType(R.RigidBodyType.Dynamic, true)
      body.setLinvel(vector(solids.now[i].velocity), true)
      body.setAngvel(vector(solids.now[i].spin), true)
      this.meetSolid(record, i, 0)
    })
  }

  // The motion that keeps each held solid where friction set it.
  private clampsOf(hold: Hold, { motion }: RobotState, now: Solids['now']): Clamp[] {
    const pull = 0.35 / this.dt
    return hold.clamps!.map(({ solid, link, rest, limit, torsion }) => {
      const here = compose(motion.from[link], rest),
        next = compose(motion.to[link], rest)
      const { position, rotation } = now[solid]
      const along = add(next.position, here.position, -1).map((v) => v / this.dt)
      const round = turnBetween(here.rotation, next.rotation).map((v) => v / this.dt)
      return {
        solid,
        limit,
        torsion,
        velocity: add(along as unknown as Vec3, add(here.position, position, -1), pull),
        spin: add(round as unknown as Vec3, turnBetween(rotation, here.rotation), pull),
      }
    })
  }

  // How fast the solids under the wheels move against them.
  private slipOf(
    { now, before: last }: Solids,
    { bearing = [] }: Squeezed,
    { motion }: RobotState,
    id: number,
  ) {
    const { from, to } = motion
    const mechanism = mechanismOf(this.specs[id])
    let sum = 0,
      total = 0
    for (const { solid, roller, load } of bearing) {
      const link = mechanism.indexOf(this.specs[id].rollers[roller].link)
      const seat = compose(to[link], relative(from[link], last[solid]))
      const drift = length(...add(now[solid].position, seat.position, -1))
      const turned = length(...turnBetween(seat.rotation, now[solid].rotation))
      sum += load * this.rate * (drift + 0.03 * turned)
      total += load
    }
    return total ? sum / total : Infinity
  }

  private keepSolids(
    robot: RobotState,
    id: number,
    record: PieceRecord,
    solids: Solids,
    hold: Hold,
  ) {
    const { from, to } = robot.motion
    const { now, before } = solids
    if (solids.riding) return
    const kept = now.every(({ position }, i) => {
      const seat = compose(to[hold.link], relative(from[hold.link], before[i]))
      return length(...add(position, seat.position, -1)) < slide
    })
    solids.still = kept ? solids.still + 1 : 0
    // Rollers on different links can move apart. Look at the squeeze now and then.
    const bearing =
      hold.jaws && this.live.steps % 6 === 0
        ? new Set(
            wheelDents(
              mechanismOf(this.specs[id]).shafts(to),
              pressedBody(this.piece(record.state.id), record.state),
            ).map((d) => d.solid),
          )
        : undefined
    const clamps = hold.clamps!.filter(({ solid, link, rest }) => {
      const seat = compose(to[link], rest)
      const { position, rotation } = now[solid]
      const slip = length(...add(position, seat.position, -1))
      const twist = length(...turnBetween(rotation, seat.rotation))
      return slip <= hold.within && twist <= 0.6 && (!bearing || bearing.has(solid))
    })
    if (clamps.length === hold.clamps!.length) return
    const total = (all: typeof clamps) => all.reduce((sum, c) => sum + c.limit, 0)
    hold.limit *= total(clamps) / total(hold.clamps!)
    hold.clamps = clamps
    if (!clamps.length) this.letGo(robot, id, hold)
  }
  // Let a solid out of a robot it finds itself inside.
  private freeSolid(record: PieceRecord, i: number, robot: number) {
    const layers = frameOf(robot) | handOf(robot)
    const buried = this.overlap(record, robot, layers, i) > 0
    record.solids!.inside[i] = buried ? { robot, layers } : undefined
    this.meetSolid(record, i, buried ? layers : 0)
  }
  private partSolid(record: PieceRecord, solids: Solids, i: number, { robot, layers }: Apart) {
    if (this.overlap(record, robot, layers, i) > 0) return
    if (layers & handOf(robot)) {
      const piece = this.piece(record.state.id)
      const wheels = mechanismOf(this.specs[robot]).shafts(this.live.robots[robot].motion.to)
      const dents = wheelDents(wheels, pressedBody(piece, record.state))
      if (dents.some((d) => d.solid === i && d.depth > piece.parts[i].skin.firm)) return
    }
    this.meetSolid(record, i, 0)
    solids.inside[i] = undefined
  }
  private meetSolid(record: PieceRecord, i: number, except: number) {
    const body = this.world.getRigidBody(record.handles[i])
    const groups = outsideLayer(this.piece(record.state.id), except)
    for (let j = 0; j < body.numColliders(); j++) body.collider(j).setCollisionGroups(groups)
  }

  // As `pinch`, for each solid on its own.
  private pinchSolids(record: PieceRecord, solids: Solids) {
    const { parts } = this.piece(record.state.id)
    const field = -1
    const strains = solids.now.map(() => new Map([[field, 0]]))
    this.live.robots.forEach((robot, id) => {
      for (const { solid } of robot.pressed.get(record.state.id)?.bearing ?? [])
        strains[solid].set(id, 0)
    })
    this.meetings(
      'all',
      record,
      (i) => this.parties[i].type !== 'piece',
      ({ depth, part, other }) => {
        const party = this.parties[other]
        const side = party.type === 'robot' ? party.id : field
        const strain = strains[part]
        strain.set(side, Math.max(strain.get(side) ?? 0, depth / parts[part].firm))
      },
    )
    strains.forEach((strain, i) => {
      if (solids.inside[i]) return
      const sides = Array.from(strain).sort((a, b) => b[1] - a[1])
      const robot = sides.find(([side]) => side !== field)?.[0]
      if (robot === undefined || sides[0][1] + sides[1][1] < crush) return
      this.yieldSolid(record, solids, i, robot)
    })
  }
  private yieldSolid(record: PieceRecord, { inside }: Solids, i: number, robot: number) {
    const layers = frameOf(robot) | handOf(robot)
    inside[i] = { robot, layers }
    this.meetSolid(record, i, layers)
  }

  private energyOf(record: PieceRecord, chain: Chain) {
    const { now, masses, moments } = record.solids!
    let sum = 0
    this.bodies(record).forEach((body, i) => {
      const { velocity, spin, rotation } = now[i]
      const { inertia, axes } = moments[i]
      const local = rotate(conjugate(multiply(rotation, axes)), spin)
      sum += (masses[i] * dot(velocity, velocity)) / 2
      sum += local.reduce((e, w, k) => e + (inertia[k] * w * w) / 2, 0)
      sum += masses[i] * gravity * body.worldCom().y
    })
    for (const { a, b, along, bend, twist, firm } of chain.joints) {
      const turned = turnBetween(now[a].rotation, now[b].rotation)
      const chord = dot(turned, turned)
      if (chord < 1e-12) continue
      const share = dot(turned, rotate(now[a].rotation, along)) ** 2 / chord
      sum += (bend + (twist - bend) * share) * firmness(chord, firm).stored
    }
    return sum
  }

  private watch() {
    for (const record of this.live.pieces.values()) {
      const { state } = record
      // Nothing changes for a sleeping piece until something wakes it.
      if (state.asleep && record.watched) continue
      record.watched = state.asleep
      const resting =
        state.asleep || length(...state.velocity) + 0.1 * length(...state.spin) < still
      if (!resting && !record.rested) continue
      record.rested = resting
      const piece = this.piece(state.id)
      const center = add(state.position, rotate(state.rotation, piece.center))
      for (const region of this.areas) {
        const inside = this.live.regions.get(region.id)!
        const here =
          resting &&
          region.contains(center) &&
          (!region.accepts || region.accepts.includes(state.kind)) &&
          (region.upright === undefined ||
            rotate(state.rotation, piece.axis ?? [0, 1, 0])[1] >= region.upright) &&
          !(region.clear && this.leaning(state.id))
        if (!here) inside.delete(state.id)
        else if (!inside.has(state.id)) inside.set(state.id, this.live.steps)
      }
    }
  }

  /** Mechanical energy of the loose pieces, J. */
  energy() {
    this.requireOpen()
    let sum = 0
    for (const record of this.live.pieces.values()) {
      const { state } = record
      const piece = this.piece(state.id)
      if (piece.chain) {
        sum += this.energyOf(record, piece.chain)
        continue
      }
      const spin = rotate(conjugate(state.rotation), state.spin)
      sum += (piece.mass * dot(state.velocity, state.velocity)) / 2
      sum += spin.reduce((s, w, i) => s + (piece.inertia[i] * w * w) / 2, 0)
      sum += piece.mass * gravity * add(state.position, rotate(state.rotation, piece.center))[1]
    }
    return sum
  }
  /** Digest of piece motion, grips, joints and treads. Callers with separate
   * drive or field solvers can include their own coordinates in the same pass. */
  hash(external: readonly number[] = []) {
    const values: number[] = [this.live.steps]
    for (const { state: s, solids } of this.live.pieces.values()) {
      values.push(s.id, ...s.position, ...s.rotation, ...s.velocity, ...s.spin, s.holder ?? -1)
      for (const { position, rotation, velocity, spin } of solids?.now ?? [])
        values.push(...position, ...rotation, ...velocity, ...spin)
    }
    for (const { motion } of this.live.robots)
      values.push(...motion.axes.flatMap((a) => [a.q, a.speed]), ...motion.output)
    if (this.drives)
      for (const row of this.drives.state)
        for (const roller of row) values.push(roller.duty, roller.speed, roller.load)
    for (const value of external) values.push(value)
    let h = 2166136261
    for (const byte of new Uint8Array(new Float64Array(values).buffer))
      h = Math.imul(h ^ byte, 16777619)
    return (h >>> 0).toString(16).padStart(8, '0')
  }
}

/** What to assume about a swing of the arm. */
export type Reach = Omit<Swing, 'held' | 'beside'> & {
  /** Leave out the piece in the hand. */
  carry?: boolean
  /** Pieces to stay clear of as well as the field. */
  avoid?: readonly number[]
}
const probe: Surface = { d: 0, x: 0, y: 0, z: 0, part: 0 }
const areas = new WeakMap<Region, Area>()
type Area = Region & { contains: (point: Vec3) => boolean }
function area(region: Region): Area {
  let found = areas.get(region)
  if (!found) {
    const surface = surfaceOf([region.volume])
    const [x, y, z] = region.volume.at ?? [0, 0, 0]
    const reach = reachOf([{ ...region.volume, at: undefined }])
    const contains = ([a, b, c]: Vec3) => {
      if (Math.abs(a - x) > reach || Math.abs(b - y) > reach || Math.abs(c - z) > reach)
        return false
      surface(a, b, c, probe)
      return probe.d <= 0
    }
    areas.set(region, (found = { ...region, contains }))
  }
  return found
}
function finish(desc: InstanceType<typeof R.ColliderDesc>, { friction, restitution }: Material) {
  const rule = R.CoefficientCombineRule.Multiply
  return desc
    .setDensity(0)
    .setFriction(friction)
    .setFrictionCombineRule(rule)
    .setRestitution(restitution)
    .setRestitutionCombineRule(rule)
}
const yielding = (apart: Apart | undefined, robot: number) =>
  apart?.robot === robot && (apart.layers & handOf(robot)) !== 0
const outsideLayer = (piece: PieceSpec, except = 0) =>
  layer(PIECE, FIELD | PIECE | (piece.cavity ? 0 : PIN) | (everyRobot & ~except))
type Collider = InstanceType<typeof R.Collider>
type Manifold = Parameters<Parameters<InstanceType<typeof R.World>['contactPair']>[2]>[0]

function continuesDent(p: Plate, q: Contact) {
  const cosine = dot(p.normal, q.normal)
  if (cosine > 0.99) return true
  // While rolling around an edge, the normal can turn appreciably in
  // one step. Motion along the same edge is tangent to both normals.
  if (cosine < 0.8 || Math.abs(p.normal[1]) <= 0.01 || p.normal[1] * q.normal[1] <= 0) return false
  const move = add(p.at, q.at, -1)
  return Math.abs(dot(move, p.normal)) < 1e-5 && Math.abs(dot(move, q.normal)) < 1e-5
}

// The broad plate law does not apply to a round post. A cylinder
// can still present either of its flat ends to the piece.
function curvedSide(collider: Collider, normal: Vec3) {
  const type = collider.shapeType()
  if (type === R.ShapeType.Ball || type === R.ShapeType.Capsule) return true
  if (type !== R.ShapeType.Cylinder) return false
  const q = collider.rotation()
  const axis = rotate([q.x, q.y, q.z, q.w], [0, 1, 0])
  return Math.abs(dot(normal, axis)) < 1 - 1e-6
}
type Spot = Pick<Wall, 'at' | 'normal' | 'depth'>
const girths = new WeakMap<Collider, number>()
/** How far the surface of a collider can be from its middle. */
function girth(collider: Collider) {
  const known = girths.get(collider)
  if (known !== undefined) return known
  const { shape } = collider
  let size = Infinity
  if (shape instanceof R.Ball) size = shape.radius
  else if (shape instanceof R.Cuboid) {
    const { x, y, z } = shape.halfExtents
    size = length(x, y, z)
  } else if (shape instanceof R.Cylinder || shape instanceof R.Capsule)
    size = shape.halfHeight + shape.radius
  else if (shape instanceof R.ConvexPolyhedron) {
    size = 0
    for (let i = 0; i < shape.vertices.length; i += 3)
      size = Math.max(size, length(shape.vertices[i], shape.vertices[i + 1], shape.vertices[i + 2]))
  }
  girths.set(collider, size)
  return size
}
const pointOf = (a: Collider, b: Collider, m: Manifold, i: number) =>
  `${a.handle} ${b.handle} ${m.contactFid1(i)} ${m.contactFid2(i)}`
const standing = (collider: Collider): Pose => {
  const at = collider.translation(),
    q = collider.rotation()
  return { position: [at.x, at.y, at.z], rotation: [q.x, q.y, q.z, q.w] }
}
const onCollider = (collider: Collider, { x, y, z }: { x: number; y: number; z: number }) => {
  const at = collider.translation(),
    q = collider.rotation()
  return add([at.x, at.y, at.z], rotate([q.x, q.y, q.z, q.w], [x, y, z]))
}
// A sphere around all the wheels of a robot. Most pieces are nowhere near it.
function surround(shafts: readonly Shaft[], sweep = false) {
  let center: Vec3 = [0, 0, 0]
  for (const shaft of shafts) center = add(center, shaft.center, 1 / shafts.length)
  let radius = 0
  const spans: number[] = []
  for (const { center: at, wheels, width, radius: tread } of shafts) {
    const off = length(...add(at, center, -1))
    const outer = Math.max(...wheels.map(Math.abs))
    radius = Math.max(radius, off + tread + width / 2 + outer)
    spans.push(Math.max(0, outer) + width / 2)
  }
  let motion = 0
  if (sweep)
    for (const [i, s] of shafts.entries())
      motion = Math.max(
        motion,
        length(...s.velocity) +
          spans[i] * length(...s.axisVelocity) +
          Math.max(Math.abs(s.speed), Math.abs(s.target)),
      )
  return { center, radius, spans, motion }
}

function distanceSquared(a: Vec3, b: Vec3) {
  const x = a[0] - b[0],
    y = a[1] - b[1],
    z = a[2] - b[2]
  return x * x + y * y + z * z
}

function outsideReach(a: Vec3, b: Vec3, radius: number) {
  const limit = radius ** 2
  const x = a[0] - b[0]
  if (x * x > limit) return true
  const y = a[1] - b[1]
  const z = a[2] - b[2]
  return x * x + y * y + z * z > limit
}

// Distance to the finite shaft, with its half span computed once per tick.
function nearShaft(at: Vec3, reach: number, shaft: Shaft, span: number, margin = 0) {
  const { center, axis } = shaft
  const x = at[0] - center[0],
    y = at[1] - center[1],
    z = at[2] - center[2]
  const u = clamp(x * axis[0] + y * axis[1] + z * axis[2], -span, span)
  const dx = x - axis[0] * u,
    dy = y - axis[1] * u,
    dz = z - axis[2] * u
  return dx * dx + dy * dy + dz * dz < (reach + shaft.radius + margin) ** 2
}

// Bound all tread samples in the ball's frame. Propagate the two ends
// through rotate in the same order as pressedBody. Even a nearly unit
// quaternion can move a sample across a tangent in the last few bits.
function dentCandidates(shafts: Shaft[]) {
  const { spans } = surround(shafts)
  const low = (s: number, a: number, b: number) => s * (s < 0 ? b : a)
  const high = (s: number, a: number, b: number) => s * (s < 0 ? a : b)
  const gap = (lo: number, hi: number) => Math.max(0, lo, -hi)
  return ({ body }: Compiled, { position: p, rotation }: PieceState) => {
    const { shape, at, rotation: local } = body[0]
    if (body.length !== 1 || shape.type !== 'ball' || at || local) return shafts
    const [x, y, z, w] = conjugate(rotation)
    return shafts.filter(({ center: c, axis, radius }, i) => {
      const dx = Math.abs(axis[0]) * spans[i]
      const dy = Math.abs(axis[1]) * spans[i]
      const dz = Math.abs(axis[2]) * spans[i]
      const x0 = c[0] - dx - p[0],
        x1 = c[0] + dx - p[0]
      const y0 = c[1] - dy - p[1],
        y1 = c[1] + dy - p[1]
      const z0 = c[2] - dz - p[2],
        z1 = c[2] + dz - p[2]
      const tx0 = 2 * (low(y, z0, z1) - high(z, y0, y1))
      const tx1 = 2 * (high(y, z0, z1) - low(z, y0, y1))
      const ty0 = 2 * (low(z, x0, x1) - high(x, z0, z1))
      const ty1 = 2 * (high(z, x0, x1) - low(x, z0, z1))
      const tz0 = 2 * (low(x, y0, y1) - high(y, x0, x1))
      const tz1 = 2 * (high(x, y0, y1) - low(y, x0, x1))
      const u = gap(
        x0 + low(w, tx0, tx1) + low(y, tz0, tz1) - high(z, ty0, ty1),
        x1 + high(w, tx0, tx1) + high(y, tz0, tz1) - low(z, ty0, ty1),
      )
      const v = gap(
        y0 + low(w, ty0, ty1) + low(z, tx0, tx1) - high(x, tz0, tz1),
        y1 + high(w, ty0, ty1) + high(z, tx0, tx1) - low(x, tz0, tz1),
      )
      const r = gap(
        z0 + low(w, tz0, tz1) + low(x, ty0, ty1) - high(y, tx0, tx1),
        z1 + high(w, tz0, tz1) + high(x, ty0, ty1) - low(y, tx0, tx1),
      )
      // Facing is at most one, so a gap of one wheel radius cannot press.
      return !(length(u, v, r) - shape.radius >= radius)
    })
  }
}

// A robot described without a chassis still needs something to push with.
const bumper = ({ half, halfLength = half }: RobotSpec): Solid => ({
  shape: { type: 'box', half: [halfLength, 0.0635, half] },
  at: [0, 0.127, 0],
})

type LinkBounds = { position: Vec3; radius: number }

// The distance to the X/Z bounds of the link origins is a lower bound
// for every link. Keep the radius separate to round the squared comparison
// in the same direction as the individual sphere tests at tangency.
function linkGroup(links: readonly LinkBounds[]) {
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity,
    radius = 0
  for (const link of links) {
    minX = Math.min(minX, link.position[0])
    maxX = Math.max(maxX, link.position[0])
    minZ = Math.min(minZ, link.position[2])
    maxZ = Math.max(maxZ, link.position[2])
    radius = Math.max(radius, link.radius)
  }
  return { links, minX, maxX, minZ, maxZ, radius }
}

function nearLink(groups: readonly ReturnType<typeof linkGroup>[], at: Vec3, range: number) {
  const x = at[0],
    z = at[2]
  for (let i = 0; i < groups.length; i++) {
    const { minX, maxX, minZ, maxZ, radius, links } = groups[i]
    const dx = x < minX ? minX - x : x > maxX ? maxX - x : 0
    const limit = (range + radius) ** 2
    if (dx * dx >= limit) continue
    const dz = z < minZ ? minZ - z : z > maxZ ? maxZ - z : 0
    if (dx * dx + dz * dz >= limit) continue
    for (let j = 0; j < links.length; j++) {
      const link = links[j]
      if (distanceSquared(link.position, at) < (range + link.radius) ** 2) return true
    }
  }
  return false
}

const spans = new WeakMap<RobotSpec, number[]>()
function plateSpans(spec: RobotSpec, mechanism: Mechanism) {
  let found = spans.get(spec)
  if (found) return found
  found = mechanism.links.map((link) => {
    const parts = spec.colliders.filter((c) => c.link === link)
    return reachOf(!parts.length && link === 'base' ? [bumper(spec)] : parts)
  })
  spans.set(spec, found)
  return found
}
/** The roller whose link a piece will move with. Two jaws on one arm hold it
 * together, so weigh up whole hands before picking the firmest roller in one. */
function holding({ joints, rollers }: RobotSpec, loads: readonly number[]) {
  const parents = new Map(joints.map((j) => [j.id, j.parent ?? 'base']))
  const backs = new Set(rollers.map((r) => parents.get(r.link)))
  const hand = (i: number) => {
    const { link } = rollers[i]
    return backs.has(link) ? link : (parents.get(link) ?? link)
  }
  const totals = new Map<string, number>()
  loads.forEach((load, i) => totals.set(hand(i), (totals.get(hand(i)) ?? 0) + load))
  let best = 0
  for (let i = 1; i < loads.length; i++) {
    const [now, then] = [totals.get(hand(i))!, totals.get(hand(best))!]
    if (now > then || (now === then && loads[i] > loads[best])) best = i
  }
  return best
}
const crushForces = new WeakMap<object, number>()
/** From its middle to its nearest outside, m. */
function halfThickness(shape: Shape): number {
  switch (shape.type) {
    case 'ball':
    case 'capsule':
      return shape.radius
    case 'box':
      return Math.min(...shape.half)
    case 'cylinder':
      return Math.min(shape.radius, shape.halfHeight)
    case 'taper':
      return Math.min((shape.bottom + shape.top) / 2, shape.halfHeight)
    case 'torus':
      return shape.tube
    case 'hull':
      return Math.min(
        ...[0, 1, 2].map((k) => {
          const values = shape.points.map((p) => p[k])
          return (Math.max(...values) - Math.min(...values)) / 2
        }),
      )
  }
}
function shorten(v: Vec3, most: number): Vec3 {
  const l = length(...v)
  return l > most ? [(v[0] * most) / l, (v[1] * most) / l, (v[2] * most) / l] : v
}
function partway(a: Quat, b: Quat, t: number): Quat {
  const [x, y, z] = turnBetween(a, b)
  // A small turn of t times the way there, renormalised.
  const q = multiply([(x * t) / 2, (y * t) / 2, (z * t) / 2, 1], a)
  const n = 1 / Math.sqrt(q[0] ** 2 + q[1] ** 2 + q[2] ** 2 + q[3] ** 2)
  return [q[0] * n, q[1] * n, q[2] * n, q[3] * n]
}
/** Handle on one robot in a world. It commands. Contact does the rest. */
export class RigidRobot {
  constructor(
    readonly id: number,
    readonly spec: RobotSpec,
    private readonly mechanism: Mechanism,
    private readonly control: RobotState,
    private readonly world: RigidWorld,
  ) {}

  private get state() {
    this.requireCurrent()
    return this.control
  }
  private requireCurrent() {
    if (this.world.robots[this.id] !== this)
      throw new Error('Robot has been replaced or its world freed')
  }

  /** The hooks that bore on a bar in the last step. */
  readHooks(reading?: Hanging) {
    this.suspension = reading
  }
  private suspension?: Hanging
  /** Hook loads and motion while it hangs. Undefined on its wheels. */
  get hanging() {
    return this.suspension
  }
  /** Most speed a loaded joint's motor can manage. Omit to lift the limit. */
  limit(joint: string, speed?: number) {
    const axis = this.state.motion.axes[this.mechanism.driven.findIndex((j) => j.id === joint)]
    if (!axis) throw new Error(`${this.spec.id} has no driven joint ${joint}`)
    if (speed !== undefined && !(speed >= 0)) throw new RangeError('Expected a joint speed limit')
    axis.limit = speed
  }
  get separation() {
    return this.state.motion.separation
  }
  get rideReaction() {
    return this.state.motion.rideReaction
  }

  /** Field-relative motion of the chassis, as its wheel odometry reports it. */
  get velocity(): Readonly<Twist> {
    return this.state.motion.velocity ?? { vx: 0, vz: 0, omega: 0 }
  }
  /** End pose for the next step. Supply the actual drive velocity when
   * bumper or wall position repair is part of this displacement. */
  drive(chassis: Chassis, velocity?: Twist) {
    const { motion } = this.state
    if (velocity && ![velocity.vx, velocity.vz, velocity.omega].every(Number.isFinite))
      throw new RangeError('Chassis velocity must be finite')
    motion.target = chassisOf(chassis)
    if (velocity) {
      const { vx, vz, omega } = velocity
      motion.velocity = { vx, vz, omega }
    } else if (motion.velocity) motion.velocity = undefined
    motion.due = 1
  }
  /** Send the joints to a pose at their own rate limits. `together` makes them
   *  arrive at the same moment, for a stroke that has to run straight, and `pace`
   *  is the share of its speed the arm may then use. */
  aim(pose: string | readonly number[], together = false, pace = 1) {
    const goals = jointsOf(this.mechanism, pose)
    if (!Number.isFinite(pace) || pace <= 0)
      throw new RangeError('Expected a positive, finite pace')
    const { motion } = this.state
    motion.follow = undefined
    if (together && motion.axes.every((axis, i) => axis.goal === goals[i])) return
    motion.axes.forEach((axis, i) => {
      axis.goal = goals[i]
      axis.pace = axis.surge = undefined
    })
    if (together) this.mechanism.together(motion.axes, pace)
  }
  /** Stop every joint as soon as it can, and stay there. */
  hold() {
    const { motion } = this.state
    motion.follow = undefined
    motion.axes.forEach((axis, i) => {
      const { min, max, acceleration } = this.mechanism.driven[i]
      const rest =
        (axis.speed * Math.abs(axis.speed)) /
        (2 * acceleration * (axis.surge ?? (axis.pace ?? 1) ** 2))
      axis.goal = clamp(axis.q + rest, min, max)
    })
  }
  /** Joint positions at the end of the next step or advance, for a caller that
   *  plans its own arm motion. As for placement and aiming, values past the
   *  travel limits are clipped to the joint stops. */
  follow(q: readonly number[]) {
    this.state.motion.follow = [...jointsOf(this.mechanism, q)]
    this.state.motion.due ||= 1
  }
  /** Pull in whatever the wheels meet, and stop once it is held. A stroke is one
   *  of the wheel programs in the spec. Left out, the robot uses the one named
   *  after the piece it touches, or full output on every shaft. */
  intake(stroke?: string, output = 1) {
    checkOutput(output)
    this.state.mode = { run: 'intake', output, stroke, strain: 0 }
  }
  /** Run the wheels backwards. Whatever is held goes with them. */
  eject(output = 1, stroke = this.state.holds[0]?.stroke) {
    checkOutput(output)
    this.release()
    this.state.mode = { run: 'eject', output, stroke, strain: 0 }
  }
  /** Set each roller yourself, as a share of full output. Frees the grip, so an
   *  indexer can pass a piece on to a shooter. */
  spin(outputs: Readonly<Record<string, number>>) {
    const command = this.spec.rollers.map(({ id }) =>
      Object.hasOwn(outputs, id) ? checkOutput(outputs[id]) : 0,
    )
    checkLinkedCommands(this.mechanism.trains, command)
    this.release()
    this.state.mode = { run: 'spin', output: 0, strain: 0 }
    this.state.motion.command = command
  }
  /** Run a named stroke or drive selected rollers by id, braking the others.
   *  Only the grips on powered rollers release. Idle rollers can still grip. */
  runRollers(program: string | Readonly<Record<string, number>>, output = 1) {
    const command = this.mechanism.rollerCommands(program, output)
    for (const hold of [...this.state.holds])
      if (hold.rollers.some((i) => command[i] !== 0)) this.world.letGo(this.state, this.id, hold)
    this.state.mode = { run: 'manual', output, strain: 0 }
    this.state.motion.command = command
  }
  stop() {
    this.state.mode = { run: 'idle', output: 0, strain: 0 }
  }
  private release() {
    for (const hold of [...this.state.holds]) this.world.letGo(this.state, this.id, hold)
  }

  get chassis(): Readonly<Chassis> {
    return this.state.motion.chassis
  }
  /** Driven joint positions, in the order of the spec's poses. */
  get joints() {
    const { axes, measured } = this.state.motion
    return (measured ?? axes).map((a) => a.q)
  }
  get arrived() {
    const { axes, measured } = this.state.motion
    if (!measured) return axes.every((a) => a.q === a.goal)
    // A real encoder settles near its goal and never exactly on it.
    return axes.every(
      (a, i) => Math.abs(measured[i].q - a.goal) < 0.004 && Math.abs(measured[i].speed) < 0.03,
    )
  }
  get held(): Readonly<PieceState>[] {
    return this.state.holds.map((h) => this.world.get(h.piece)!)
  }
  /** Strength of the grip on each held piece: N of pull and N m of twist. */
  get grips() {
    return this.state.holds.map(({ piece, limit, torsion }) => ({ piece, limit, torsion }))
  }
  /** What the wheels, once stopped, and the robot's own surfaces could hold a
   *  piece with where it is now. Nothing if it would fall out. */
  grasp(piece: number) {
    this.requireCurrent()
    const press = this.world.grasp(this.id, piece)
    return press && { limit: press.traction, torsion: press.torsion }
  }
  /** Pieces the wheels are working on, with the squeeze on each, N, in total and
   *  by roller. A real robot sees the latter in the current of each motor. */
  get gripping() {
    return Array.from(this.state.pressed, ([piece, { press }]) => ({
      piece,
      force: press.shafts.reduce((sum, force) => sum + force, 0),
      rollers: press.shafts,
    }))
  }
  /** Motor setpoints in m/s, before lag, coast-down, slip and load. */
  get requestedTreads() {
    this.requireCurrent()
    const { command } = this.state.motion
    return this.spec.rollers.map((roller, i) => roller.speed * command[i])
  }
  /** Tread speed of each roller, m/s, for drawing and sound. */
  get treads() {
    const { output } = this.state.motion
    return this.spec.rollers.map((r, i) => r.speed * output[i])
  }
  link(id: string): Pose {
    const pose = this.state.motion.to[this.mechanism.indexOf(id)]
    if (!pose) throw new Error(`${this.spec.id} has no link ${id}`)
    return pose
  }

  /** The field, mounted pieces and other robots struck by the arm
   * during the last step or advance. */
  get clashes() {
    this.requireCurrent()
    return this.world.clashesOf(this.id)
  }
  /** Load-bearing mounts in design order, measured in local joint frames. */
  get deflections() {
    return this.mechanism.deflections(this.state.motion)
  }
  /** Displacement from the impulse component, excluding overlap repair. */
  get reaction() {
    return this.state.motion.reaction
  }
  get pieceLoads(): readonly PieceLoad[] {
    return this.state.loads ?? []
  }
  /** Impulses on the gripping link from carrying a rigid piece. The point
   * is its world centre of mass and angularImpulse is a free couple there.
   * Only external loads reach the drive. Flexible chains use individual clamps. */
  get gripLoads(): readonly GripLoad[] {
    return this.state.carried ?? []
  }
  /** How far that held the chassis back from where it was driven, in metres and
   *  radians. Hand it to the drive solver, or it keeps pushing. */
  get shove(): { x: number; z: number; yaw: number } | undefined {
    const { chassis, target, due, leaning } = this.state.motion
    if (due || !leaning) return
    const [x, z, yaw] = [chassis.x - target.x, chassis.z - target.z, chassis.yaw - target.yaw]
    return x || z || yaw ? { x, z, yaw } : undefined
  }
  /** Whether the arm could go straight to a pose from here, with what it holds,
   *  and stay clear of the field. */
  canSwing(pose: string | readonly number[], reach?: Reach) {
    this.requireCurrent()
    return this.world.canSwing(this.id, jointsOf(this.mechanism, pose), reach)
  }
}
