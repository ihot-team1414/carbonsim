import type { RobotSpec } from '../../robot'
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
  relative,
  rotate,
  turnBetween,
  type Pose,
  type Quat,
  type Vec3,
} from './math'
import { Clashes, obstacle, type Clash, type Swing } from './clash'
import { Mechanism, type Chassis, type MechanismState } from './mechanism'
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
import { reachOf, surfaceOf, type Solid, type Surface } from './shapes'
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
import {
  press,
  rise,
  trapped,
  wheelDents,
  type Brace,
  type Press,
  type Shaft,
  type Support,
} from './wheels'
import { compile, pressedBody, pressedSolid, spread, type Compiled } from './dents'
import { bendOf, firmness, framesOf, type Chain } from './flexible'
import { crush, pressChain, type Clamp, type Memory, type Wall } from './chain'

export const gravity = 9.80665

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
  if (!mechanism) mechanisms.set(spec, (mechanism = new Mechanism(spec)))
  return mechanism
}

/** Friction keeping a piece at one place on a link. Limits are N and N m. */
type Hold = {
  piece: number
  link: number
  rest: Pose
  limit: number
  torsion: number
  /** How far it may be dragged before the wheels lose it, metres. */
  within: number
  /** Rollers bearing on it, and whether some sit on another link and can let go. */
  rollers: number[]
  jaws: boolean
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
  run: 'idle' | 'intake' | 'eject' | 'spin'
  output: number
  stroke?: string
  /** Seconds a loaded wheel has been stalled. Past the limit, power is cut until
   *  the hand is empty again. */
  strain: number
}
type RobotState = {
  motion: MechanismState
  bodies: (number | undefined)[]
  mode: Mode
  holds: Hold[]
  /** Pieces under the wheels, and how long each has sat still in the hand. */
  pressed: Map<number, Squeezed>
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
  braces: Brace[]
  inside?: Apart
  /** A player's hand is moving it to a new place during this step. */
  carried?: boolean
}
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
  riding?: { link: number; rests: Pose[] }
}
/** From `world.save`. Its contents are the engine's business. */
export type SavedWorld = {
  bodies: Uint8Array
  live: unknown
  owners: [number, number][]
  parties: Party[]
  robots: RobotSpec[]
}
type Live = {
  steps: number
  carry: number
  next: number
  pieces: Map<number, PieceRecord>
  robots: RobotState[]
  fixtures: Map<string, { handle: number; from: Pose; to: Pose; due: number }>
  /** Colliders of each other party in contact, by piece. */
  touches: Map<number, Map<number, number>>
  /** Step of the last knock between a piece and another party. */
  struck: Map<number, Map<number, number>>
  feeders: Map<string, { used: number; waiting?: number }>
  /** Step at which each piece came to rest in a region. */
  regions: Map<string, Map<number, number>>
}

const rest: Vec3 = [0, 0, 0]
const still = 0.02 // m/s, below which a piece in a region has come to rest
const creep = 0.12 // m/s in the hand, slow enough for friction to set
const settleTime = 0.06 // s without moving in the hand before friction sets
const stallTime = 0.1 // s of stall before an intake cuts its power
const rideTime = 0.15 // s a bent piece keeps its shape in the hand before it rides
const slide = 0.001 // m a step. A free end may still hum by about a millimetre.
// A segment stopped by a wall alone would tear from its neighbours, which fly on
// for the rest of the step. This far ahead, m, all of them see the wall coming.
const solidStride = 0.12
const jolt = 5 // m/s² of the hand, past which a bent piece may sway or slip
const softness = 15 // Hz, natural frequency of a contact
const ahead = 0.02 // m, at which a contact is found before the surfaces meet
const events = R.ActiveEvents.COLLISION_EVENTS | R.ActiveEvents.CONTACT_FORCE_EVENTS

/**
 * Every loose, held and scored piece of a match, in one simulation.
 * Free it when the match ends. WebAssembly memory is not garbage collected.
 */
export class RigidWorld {
  readonly rate: number
  readonly dt: number
  /** What was hit during the last step. */
  knocks: Knock[] = []
  readonly robots: RigidRobot[] = []
  private world!: InstanceType<typeof R.World>
  private queue = new R.EventQueue(true)
  private live!: Live
  private specs: RobotSpec[] = []
  /** Owner of each collider, by handle. Entries never change once made. */
  private owners = new Map<number, number>()
  private parties: Party[] = []
  private areas: Area[]

  /** Pass a `save` of the same world spec to carry on from it. */
  constructor(
    readonly spec: WorldSpec,
    saved?: SavedWorld,
  ) {
    assertLoaded()
    this.rate = spec.rate ?? 120
    this.dt = 1 / this.rate
    this.areas = (spec.regions ?? []).map(area)
    this.clashes = new Clashes(spec.fixtures)
    if (saved) {
      this.world = R.World.restoreSnapshot(saved.bodies)
      this.live = structuredClone(saved.live) as Live
      this.owners = new Map(saved.owners)
      this.parties = [...saved.parties]
      this.specs = [...saved.robots]
      this.specs.forEach((robot, i) => this.robots.push(this.control(robot, i)))
      return
    }
    this.world = new R.World({ x: 0, y: -gravity, z: 0 })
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
      pieces: new Map(),
      robots: [],
      fixtures: new Map(),
      touches: new Map(),
      struck: new Map(),
      feeders: new Map(spec.feeders?.map((f) => [f.id, { used: 0 }])),
      regions: new Map(spec.regions?.map((r) => [r.id, new Map()])),
    }
    for (const fixture of spec.fixtures ?? []) this.addFixture(fixture)
  }

  /** Seconds simulated. */
  get time() {
    return this.live.steps * this.dt
  }

  /** Everything needed to carry on later, or in a worker. Plain data. */
  save(): SavedWorld {
    return {
      bodies: this.world.takeSnapshot(),
      live: structuredClone(this.live),
      owners: Array.from(this.owners),
      parties: [...this.parties],
      robots: [...this.specs],
    }
  }
  /** An independent world in the same state, for looking ahead. Free it too. */
  fork() {
    return new RigidWorld(this.spec, this.save())
  }
  free() {
    this.world.free()
    this.queue.free()
  }

  private own(handle: number, party: Party) {
    let i = this.parties.findIndex(
      (p) =>
        p.type === party.type &&
        p.id === party.id &&
        (p.type !== 'robot' || p.link === (party as typeof p).link),
    )
    if (i < 0) i = this.parties.push(party) - 1
    this.owners.set(handle, i)
  }

  // Field ------------------------------------------------------------------

  private addFixture({ id, parts, at = [0, 0, 0], rotation = identity, moving }: Fixture) {
    if (this.live.fixtures.has(id)) throw new Error(`Duplicate fixture ${id}`)
    const desc = moving ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.fixed()
    const body = this.world.createRigidBody(
      desc.setTranslation(...at).setRotation(quaternion(rotation)),
    )
    for (const part of parts) {
      const surface = part.surface === undefined ? undefined : this.spec.surfaces?.[part.surface]
      if (part.surface !== undefined && !surface) throw new Error(`Unknown surface ${part.surface}`)
      for (const desc of colliders([part])) {
        finish(desc, surface ?? { friction: 1, restitution: 1 }).setCollisionGroups(
          part.pin ? layer(PIN, PIECE | CAVITY) : layer(FIELD, PIECE),
        )
        this.own(this.world.createCollider(desc, body).handle, { type: 'fixture', id })
      }
    }
    const pose = { position: at, rotation }
    this.live.fixtures.set(id, { handle: body.handle, from: pose, to: pose, due: 0 })
  }

  /** Swing or slide a moving fixture. It arrives with the next step or advance. */
  move(id: string, pose: Pose) {
    const fixture = this.live.fixtures.get(id)
    if (!fixture) throw new Error(`Unknown fixture ${id}`)
    fixture.to = pose
    fixture.due = 1
  }

  // Pieces -----------------------------------------------------------------

  add(kind: string, launch: Launch = {}) {
    const { position = [0, 0, 0], rotation = identity, velocity, spin } = launch
    const piece = this.piece(kind)
    const id = this.live.next++
    if (piece.chain) return this.addChain(id, kind, piece, piece.chain, launch)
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
    const record = this.live.pieces.get(id)
    if (!record) return
    for (const body of this.bodies(record)) {
      for (let i = 0; i < body.numColliders(); i++) this.owners.delete(body.collider(i).handle)
      this.world.removeRigidBody(body)
    }
    this.live.pieces.delete(id)
    this.live.touches.delete(id)
    this.live.struck.delete(id)
    for (const robot of this.live.robots) {
      robot.holds = robot.holds.filter((h) => h.piece !== id)
      robot.pressed.delete(id)
    }
    for (const inside of this.live.regions.values()) inside.delete(id)
    for (const feeder of this.live.feeders.values())
      if (feeder.waiting === id) feeder.waiting = undefined
  }
  private piece(kind: string) {
    const spec = this.spec.pieces[kind]
    if (!spec) throw new Error(`Unknown piece ${kind}`)
    return compile(spec)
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
    this.live.robots.forEach((robot, i) => {
      for (const party of this.wheelsOn(robot, i, id)) found.push(party)
    })
    return found
  }
  /** Every point where a piece presses on a surface, as of the last step. For the
   *  wheels, which are not surfaces, see `dents`. */
  contacts(id: number): Contact[] {
    const record = this.live.pieces.get(id)
    const found: Contact[] = []
    if (!record) return found
    if (record.solids?.driven) return record.solids.contacts ?? found
    const { parts } = this.piece(record.state.kind)
    this.meetings(
      record,
      () => true,
      ({ at, normal, depth, load, solved, part, other }) => {
        if (!(load > 0) || !solved()) return
        const { firm } = parts[part].skin
        const give = Math.max(0, depth)
        // Rapier's total counts the last of its iterations twice. `braceDeep`
        // supplies the share above the solver's own spring.
        const n = this.world.numSolverIterations
        const spring = (load * n) / (n + 1)
        const force = spring * (give < 0.1 * firm ? 1 : rise(give, firm))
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
    for (const i of this.live.touches.get(piece)!.keys())
      if (this.parties[i].type === 'robot') return true
    return this.live.robots.some(
      (r) => r.pressed.has(piece) || r.holds.some((h) => h.piece === piece),
    )
  }

  // Robots -----------------------------------------------------------------

  addRobot(spec: RobotSpec, chassis: Chassis, pose: string | readonly number[]) {
    const id = this.specs.length
    if (id >= robotLimit) throw new Error(`A world holds ${robotLimit} robots`)
    this.live.robots.push(this.build(spec, id, chassis, pose))
    this.specs.push(spec)
    const robot = this.control(spec, id)
    this.robots.push(robot)
    return robot
  }
  private build(
    spec: RobotSpec,
    id: number,
    chassis: Chassis,
    pose: string | readonly number[],
  ): RobotState {
    const mechanism = mechanismOf(spec)
    const motion = mechanism.start(chassis, jointsOf(spec, pose))
    const hands = new Set(spec.rollers.map((r) => r.link))
    // Bumper cloth over foam, and bare aluminium. One estimate for both.
    const material = this.spec.robot ?? { friction: 0.45, restitution: 0.75 }
    const bodies = mechanism.links.map((link, i) => {
      let parts: readonly Solid[] = spec.colliders.filter((c) => c.link === link)
      if (!parts.length && link === 'base') parts = [bumper(spec.half)]
      if (!parts.length) return
      const { position, rotation } = motion.to[i]
      const body = this.world.createRigidBody(
        R.RigidBodyDesc.kinematicPositionBased()
          .setTranslation(...position)
          .setRotation(quaternion(rotation)),
      )
      for (const desc of colliders(parts)) {
        // Even with an intake bolted to it, the chassis is no hand. An arm may
        // bring a piece down inside its outline.
        const member = link !== 'base' && hands.has(link) ? handOf(id) : frameOf(id)
        finish(desc, material).setCollisionGroups(layer(member, PIECE))
        this.own(this.world.createCollider(desc, body).handle, { type: 'robot', id, link })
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
    const old = this.live.robots[id]
    for (const hold of [...old.holds]) this.letGo(old, id, hold)
    for (const handle of old.bodies) {
      if (handle === undefined) continue
      const body = this.world.getRigidBody(handle)
      for (let i = 0; i < body.numColliders(); i++) this.owners.delete(body.collider(i).handle)
      this.world.removeRigidBody(body)
    }
    // Its contacts end with it, and no event says so once it has no owner.
    for (const touches of this.live.touches.values())
      for (const i of touches.keys()) {
        const party = this.parties[i]
        if (party.type === 'robot' && party.id === id) touches.delete(i)
      }
    this.live.robots[id] = this.build(spec, id, chassis ?? old.motion.chassis, pose)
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
  private control(spec: RobotSpec, id: number) {
    return new RigidRobot(id, spec, mechanismOf(spec), this.live.robots[id], this)
  }

  // Feeders and regions ----------------------------------------------------

  /** Bring a feeder's next piece. A gated one waits for `open`. Ask for a gate
   *  on any feeder to place its piece by hand with `present`. */
  feed(id: string, launch: Launch & { gate?: boolean } = {}) {
    const feeder = this.spec.feeders?.find((f) => f.id === id)
    const state = this.live.feeders.get(id)
    if (!feeder || !state) throw new Error(`Unknown feeder ${id}`)
    if (state.waiting !== undefined || state.used >= (feeder.supply ?? Infinity)) return
    state.used++
    const start = { position: feeder.at, ...feeder, ...launch }
    const piece = this.add(feeder.piece, start)
    if (launch.gate ?? feeder.gate) {
      const record = this.live.pieces.get(piece)!
      for (const body of this.bodies(record)) body.setBodyType(R.RigidBodyType.Fixed, false)
      record.state.gate = id
      state.waiting = piece
    }
    return piece
  }
  /** Move the piece a feeder is holding, as a player's hand does. It arrives
   *  with the next step and passes through the field, never through pieces. */
  present(id: string, { position, rotation }: Pose) {
    const piece = this.waiting(id)
    const record = piece === undefined ? undefined : this.live.pieces.get(piece)
    if (!record) return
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
    const state = this.live.feeders.get(id)
    if (!state) throw new Error(`Unknown feeder ${id}`)
    const record = this.live.pieces.get(piece)
    if (!record || record.state.holder !== undefined || state.waiting !== undefined) return false
    for (const body of this.bodies(record))
      body.setBodyType(R.RigidBodyType.KinematicPositionBased, false)
    record.state.velocity = record.state.spin = rest
    record.state.gate = id
    state.waiting = piece
    return true
  }
  /** Let go of the piece a feeder is holding. */
  open(id: string, launch: Pick<Launch, 'velocity' | 'spin'> = {}) {
    const state = this.live.feeders.get(id)
    if (!state) throw new Error(`Unknown feeder ${id}`)
    const piece = state.waiting
    const record = piece === undefined ? undefined : this.live.pieces.get(piece)
    state.waiting = undefined
    if (!record) return
    const feeder = this.spec.feeders!.find((f) => f.id === id)!
    const { state: thrown } = record
    thrown.velocity = launch.velocity ?? feeder.velocity ?? [0, 0, 0]
    thrown.spin = launch.spin ?? feeder.spin ?? [0, 0, 0]
    this.bodies(record).forEach((body, i) => {
      body.setBodyType(R.RigidBodyType.Dynamic, true)
      const solid = record.solids?.now[i]
      body.setLinvel(
        vector(solid ? this.velocityOf(thrown, solid.position) : thrown.velocity),
        true,
      )
      body.setAngvel(vector(thrown.spin), true)
    })
    thrown.gate = undefined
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
    const total = this.live.carry + seconds * this.rate
    const count = Math.floor(total + 1e-6)
    this.live.carry = Math.max(0, total - count)
    if (!count) return this.knocks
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
          const old = all.findIndex((c) => c.link === clash.link && c.other.id === clash.other.id)
          if (old < 0) all.push(clash)
          else if (all[old].speed < clash.speed) all[old] = clash
        }
      })
    }
    this.bumped = bumped
    return (this.knocks = knocks)
  }

  step() {
    this.moveFixtures()
    const shafts = this.moveRobots()
    const around = shafts.map(surround)
    for (const record of this.live.pieces.values())
      if (record.solids) this.pressSolids(record, record.solids, shafts, around)
      else this.pressPiece(record, shafts, around)
    this.live.robots.forEach(({ motion }, i) => {
      motion.output = shafts[i].map((s, k) => {
        const { inward, speed } = this.specs[i].rollers[k]
        return this.loaded.has(s) ? s.speed / (inward * speed) : motion.drive[k]
      })
    })
    this.loaded.clear()
    this.drag()
    this.world.integrationParameters.maxCcdSubsteps = this.flying() ? 1 : 0
    this.world.step(this.queue)
    for (const handle of this.pushed) {
      const body = this.world.getRigidBody(handle)
      body.resetForces(false)
      body.resetTorques(false)
    }
    this.pushed = []
    this.readTouches()
    this.live.steps++
    for (const record of this.live.pieces.values()) this.read(record)
    for (const knock of this.knocks) this.braceDeep(knock)
    for (const knock of this.knocks) this.pinch(knock)
    this.live.robots.forEach((robot, i) => this.grip(robot, i))
    this.watch()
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

  private body(record: PieceRecord) {
    return this.world.getRigidBody(record.handles[0])
  }
  private bodies(record: PieceRecord) {
    return record.handles.map((handle) => this.world.getRigidBody(handle))
  }

  private moveFixtures() {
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
      fixture.from = pose
      const body = this.world.getRigidBody(fixture.handle)
      body.setNextKinematicTranslation(vector(pose.position))
      body.setNextKinematicRotation(quaternion(pose.rotation))
    }
  }

  private moveRobots() {
    const robots = this.live.robots.map(({ motion }, id) => ({
      motion,
      mechanism: mechanismOf(this.specs[id]),
    }))
    const before = robots.map(({ motion, mechanism }, id) => {
      const { chassis } = motion,
        q = motion.axes.map((a) => a.q)
      this.feedWheels(this.live.robots[id], id)
      mechanism.advance(motion, this.dt)
      return { chassis, q }
    })
    // Arms stop at whatever is solid, before a piece sees where they went.
    this.bumped = this.clashes.settle(robots, before, this.dt, this.fixtureAt)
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
    const { motion, holds } = this.live.robots[id]
    const held = carry
      ? holds.flatMap(({ piece, link, rest }) => {
          const spec = this.piece(this.live.pieces.get(piece)!.state.kind)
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
      return state ? obstacle(this.piece(state.kind).body, piece, state) : []
    })
    const mechanism = mechanismOf(this.specs[id])
    return this.clashes.clear({ mechanism, motion }, to, { ...swing, held, beside }, this.fixtureAt)
  }

  private loaded = new Set<Shaft>()
  // Everything that squeezes one piece this step, solved together: the wheels
  // of every robot that can reach it, and the deep end of its other contacts.
  private pressPiece(
    record: PieceRecord,
    all: readonly Shaft[][],
    around: readonly ReturnType<typeof surround>[],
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
    const { reach } = this.piece(state.kind)
    const close: { shaft: Shaft; robot: number; roller: number }[] = []
    all.forEach((shafts, robot) => {
      if (robot === state.holder || this.yields(record, robot)) return
      const { center, radius } = around[robot]
      const away = add(state.position, center, -1)
      if (dot(away, away) > (reach + radius) ** 2) return
      shafts.forEach((shaft, roller) => {
        const span = shaft.wheels.reduce((m, w) => Math.max(m, Math.abs(w)), 0) + shaft.width / 2
        const off = add(state.position, shaft.center, -1)
        const d = add(off, shaft.axis, -clamp(dot(off, shaft.axis), -span, span))
        if (dot(d, d) < (reach + shaft.radius) ** 2) close.push({ shaft, robot, roller })
      })
    })
    const { braces } = record
    if (braces.length) record.braces = []
    const found =
      close.length || (braces.length && !state.asleep)
        ? press(
            close.map((c) => c.shaft),
            braces,
            close.length ? this.supports(record, () => true) : [],
            pressedBody(this.piece(state.kind), state, state),
            this.dt,
            gravity,
          )
        : undefined
    if (!found) {
      for (const robot of robots) robot.pressed.delete(state.id)
      return
    }
    this.push(record, found.impulse, found.twist)
    // A second piece on the same shaft finds it already slowed by the first.
    close.forEach(({ shaft }, i) => {
      if (!found.shafts[i]) return
      shaft.speed = found.speeds[i]
      this.loaded.add(shaft)
    })
    robots.forEach((robot, id) => {
      const shafts = robot.motion.output.map(() => 0)
      close.forEach((c, i) => {
        if (c.robot === id) shafts[c.roller] = found.shafts[i]
      })
      const most = Math.max(...shafts)
      if (!(most > 0)) {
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

  /** Visit each point where the outside of a piece meets something. */
  private meetings(
    record: PieceRecord,
    party: (index: number) => boolean,
    visit: (
      point: Omit<Support, 'velocity'> & {
        depth: number
        load: number
        /** The solver works on four points of a manifold at most. Any other
         *  keeps an old load. */
        solved: () => boolean
        part: number
        other: number
      },
    ) => void,
  ) {
    for (let b = 0; b < record.handles.length; b++)
      this.meetingsOf(record, this.world.getRigidBody(record.handles[b]), b, party, visit)
  }
  private meetingsOf(
    record: PieceRecord,
    body: InstanceType<typeof R.RigidBody>,
    solid: number,
    party: (index: number) => boolean,
    visit: Parameters<RigidWorld['meetings']>[2],
  ) {
    const count = record.solids ? body.numColliders() : record.outside
    for (let j = 0; j < count; j++) {
      const own = body.collider(j)
      this.world.contactPairsWith(own, (other) => {
        const index = this.owners.get(other.handle)
        if (index === undefined || !party(index)) return
        // A piece that bends can lie against itself. That is its own affair.
        if (record.solids && index === this.owners.get(own.handle)) return
        this.world.contactPair(own, other, (manifold, flipped) => {
          const n = manifold.normal()
          const sign = flipped ? -1 : 1
          const from = own.translation(),
            turned = own.rotation()
          for (let i = 0; i < manifold.numContacts(); i++) {
            const local = flipped ? manifold.localContactPoint2(i) : manifold.localContactPoint1(i)
            if (!local) continue
            const at = add(
              [from.x, from.y, from.z],
              rotate([turned.x, turned.y, turned.z, turned.w], [local.x, local.y, local.z]),
            )
            visit({
              at,
              normal: [sign * n.x, sign * n.y, sign * n.z],
              friction: own.friction() * other.friction(),
              depth: -manifold.contactDist(i),
              load: manifold.contactImpulse(i) * this.rate,
              solved() {
                const count = manifold.numSolverContacts()
                if (count === manifold.numContacts()) return true
                for (let k = 0; k < count; k++) {
                  const p = manifold.solverContactPoint(k)
                  if (p && length(p.x - at[0], p.y - at[1], p.z - at[2]) < 0.004) return true
                }
                return false
              },
              part: record.solids ? solid : this.piece(record.state.kind).partOf[j],
              other: index,
            })
          }
        })
      })
    }
  }

  /** The surfaces a piece is up against, among some parties. */
  private supports(record: PieceRecord, party: (index: number) => boolean) {
    const found: Support[] = []
    this.meetings(record, party, ({ at, normal, friction, depth, part, other }) => {
      if (depth < -0.002) return
      const velocity = this.velocityAt(this.parties[other], at)
      found.push({ at, normal, friction, velocity, solid: part })
    })
    return found
  }

  // Rapier's contact springs are straight lines. A skin that is squeezed deep
  // pushes back harder, so add the difference over the next step.
  private braceDeep({ piece, other }: Knock) {
    const record = this.live.pieces.get(piece)
    if (!record || record.state.asleep || record.solids) return
    const { parts } = this.piece(record.state.kind)
    const index = this.parties.indexOf(other)
    const against = other.type === 'piece' ? this.live.pieces.get(other.id) : undefined
    const softest = against ? this.piece(against.state.kind).parts[0].skin.firm : Infinity
    this.meetings(
      record,
      (i) => i === index,
      ({ at, normal, friction, depth, load, part }) => {
        const firm = Math.min(parts[part].skin.firm, softest)
        if (depth < 0.1 * firm) return
        const force = load * (depth / firm) ** 2
        const velocity = this.velocityAt(other, at)
        record.braces.push({
          at,
          normal,
          friction,
          velocity,
          force,
          stiffness: (3 * force) / depth,
        })
      },
    )
  }
  private velocityAt(party: Party, at: Vec3): Vec3 {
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
    const { from, to } = this.live.robots[party.id].motion
    const link = mechanismOf(this.specs[party.id]).indexOf(party.link)
    const before = compose(from[link], relative(to[link], { position: at, rotation: identity }))
    return add(at, before.position, -1).map((v) => v * this.rate) as unknown as Vec3
  }

  /** Velocity of a point that moves with a piece. */
  private velocityOf({ kind, position, rotation, velocity, spin }: PieceState, at: Vec3) {
    const { center } = this.piece(kind)
    return add(velocity, cross(spin, add(at, add(position, rotate(rotation, center)), -1)))
  }

  // Pull a gripped piece along with its link, as hard as the grip allows.
  private carry(record: PieceRecord, hold: Hold, robot: RobotState) {
    const { state } = record
    const { link } = hold
    const piece = this.piece(state.kind)
    const now = compose(robot.motion.from[link], hold.rest)
    const next = compose(robot.motion.to[link], hold.rest)
    const center = (p: Pose) => add(p.position, rotate(p.rotation, piece.center))
    const pull = 0.35 / this.dt
    const at = center(now)
    const velocity = add(
      add(center(next), at, -1).map((v) => v / this.dt) as unknown as Vec3,
      add(at, center(state), -1),
      pull,
    )
    const spin = add(
      turnBetween(now.rotation, next.rotation).map((v) => v / this.dt) as unknown as Vec3,
      turnBetween(state.rotation, now.rotation),
      pull,
    )
    hold.goal = { velocity, spin }
    const needed = add(velocity, state.velocity, -1)
    const push = add(hold.steady.push, needed, piece.mass)
    const twist = add(hold.steady.twist, this.heavy(state, add(spin, state.spin, -1)))
    this.push(
      record,
      shorten(add(push, [0, piece.mass * gravity * this.dt, 0]), hold.limit * this.dt),
      shorten(twist, hold.torsion * this.dt),
    )
  }
  // Friction answers a steady shove in full, up to its limit. Whatever speed
  // was still missing after a step is owed from then on.
  private settle(record: PieceRecord, hold: Hold) {
    const { state } = record
    const { mass } = this.piece(state.kind)
    const { goal, steady } = hold
    const lost = add(goal.velocity, state.velocity, -1),
      turned = add(goal.spin, state.spin, -1)
    hold.steady = {
      push: shorten(add(steady.push, lost, 0.5 * mass), hold.limit * this.dt),
      twist: shorten(add(steady.twist, this.heavy(state, turned), 0.5), hold.torsion * this.dt),
    }
  }
  /** Angular momentum of a spin. */
  private heavy({ kind, rotation }: PieceState, spin: Vec3) {
    const { inertia } = this.piece(kind)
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
    for (const record of this.live.pieces.values()) {
      const { state } = record
      const { drag = 0, mass } = this.piece(state.kind)
      const speed = length(...state.velocity)
      if (state.asleep || !drag || speed < 0.05 || record.solids?.riding) continue
      const loss = mass * (1 / (1 + (drag / mass) * speed * this.dt) - 1)
      const [x, y, z] = state.velocity
      record.handles.forEach((_, i) => {
        const share = record.solids ? (loss * record.solids.masses[i]) / mass : loss
        this.push(record, [x * share, y * share, z * share], [0, 0, 0], i)
      })
    }
  }

  private readTouches() {
    const { touches, struck, steps } = this.live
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
    this.knocks = []
    this.queue.drainContactForceEvents((event) => {
      let a = party(event.collider1()),
        b = party(event.collider2())
      if (a === undefined || b === undefined || a === b) return
      if (this.parties[a].type !== 'piece') [a, b] = [b, a]
      const own = this.parties[a]
      if (own.type !== 'piece') return
      for (const party of [own, this.parties[b]]) {
        const soft = party.type === 'piece' ? this.live.pieces.get(party.id) : undefined
        if (soft?.solids) soft.solids.squeezed = true
      }
      // The solids of a piece that bends report lighter touches than are news.
      const { mass, chain } = this.piece(this.live.pieces.get(own.id)!.state.kind)
      if (chain && event.totalForceMagnitude() < 4 * mass * gravity) return
      const last = struck.get(own.id) ?? new Map<number, number>()
      struck.set(own.id, last)
      const fresh = steps - (last.get(b) ?? -Infinity) > this.rate / 10
      last.set(b, steps)
      this.knocks.push({
        piece: own.id,
        other: this.parties[b],
        impulse: event.totalForceMagnitude() * this.dt,
        fresh,
        at: this.live.pieces.get(own.id)!.state.position,
      })
    })
  }

  private read(record: PieceRecord) {
    const { state } = record
    if (state.gate !== undefined && !record.carried) return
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
    if (mode.run === 'spin') return
    let output = mode.run === 'eject' ? -mode.output : mode.run === 'intake' ? mode.output : 0
    const { links } = mechanismOf(spec)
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
        press.shafts.some(
          (load, i) =>
            load > 0 &&
            Math.abs(motion.command[i]) > 0.1 &&
            Math.abs(motion.output[i]) < 0.35 * Math.abs(motion.command[i]),
        ),
      )
      const empty = !robot.pressed.size && !robot.holds.length
      if (empty) mode.strain = 0
      else if (mode.strain < stallTime) mode.strain = stalled ? mode.strain + this.dt : 0
      if (mode.strain >= stallTime) output = 0
    }
    const stroke = this.strokeOf(robot, spec)
    motion.command = spec.rollers.map((r) =>
      full.has(r.link) ? 0 : output * (stroke === undefined ? 1 : (r.strokes?.[stroke] ?? 1)),
    )
  }
  // The wheel program asked for, or one named after the piece in the wheels.
  private strokeOf({ mode, pressed }: RobotState, spec: RobotSpec) {
    if (mode.stroke !== undefined) return mode.stroke
    for (const piece of pressed.keys()) {
      const { kind } = this.live.pieces.get(piece)!.state
      if (spec.rollers.some((r) => r.strokes?.[kind] !== undefined)) return kind
    }
  }
  private preferredSeat(robot: RobotState, spec: RobotSpec, state: PieceState, axle: Vec3) {
    const { axis } = this.spec.pieces[state.kind]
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
      // Jaws on two links can open. Look at the squeeze again now and then.
      const open =
        hold.jaws && this.live.steps % 6 === 0 && !this.squeeze(record, id, mechanism, to)
      if (slip > hold.within || twist > 0.6 || open) this.letGo(robot, id, hold)
    }
    if (robot.mode.run === 'eject' || robot.mode.run === 'spin') return
    for (const [piece, found] of robot.pressed) {
      const record = this.live.pieces.get(piece)!
      const { state } = record
      const { shafts } = found.press
      const link = mechanism.indexOf(spec.rollers[shafts.indexOf(Math.max(...shafts))].link)
      // Motion of the piece as seen from the moving hand.
      const { center } = this.piece(state.kind)
      const middle = add(state.position, rotate(state.rotation, center))
      const before = compose(
        from[link],
        relative(to[link], { position: middle, rotation: identity }),
      )
      const drift = add(state.velocity, add(middle, before.position, -1), -this.rate)
      const turning = turnBetween(from[link].rotation, to[link].rotation)
      const slip = record.solids
        ? this.slipOf(record.solids, found, robot, id)
        : length(...drift) + 0.1 * length(...add(state.spin, turning, -this.rate))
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
      const limit = (seat && seat.gap < seat.within ? seat.hold : undefined) ?? press.traction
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
      robot.holds.push({
        clamps,
        piece,
        link,
        rest: relative(to[link], state),
        limit,
        torsion: (press.torsion * limit) / press.traction,
        within: seat?.within ?? 0.05,
        rollers,
        jaws: rollers.some((i) => mechanism.indexOf(spec.rollers[i].link) !== link),
        stroke: this.strokeOf(robot, spec),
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
  // What this robot's stopped wheels and the parts touching a piece could hold.
  private squeeze(record: PieceRecord, id: number, mechanism: Mechanism, links: Pose[]) {
    const supports = this.supports(record, (i) => {
      const party = this.parties[i]
      return party.type === 'robot' && party.id === id
    })
    const { state } = record
    const piece = this.piece(state.kind)
    return trapped(
      mechanism.shafts(links),
      supports,
      { position: state.position, rotation: state.rotation },
      (pose, motion) =>
        pressedBody(piece, state.bend ? { ...pose, bend: state.bend } : pose, motion),
      this.dt,
      gravity,
    )
  }
  /** Used by RigidRobot. */
  grasp(id: number, piece: number) {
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
    const groups = outsideLayer(this.piece(record.state.kind), except)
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
      const piece = this.piece(state.kind)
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
    const { parts, mass } = this.piece(record.state.kind)
    if (other.type === 'piece' || record.inside || record.state.holder !== undefined) return
    // A passing hit can be this deep for a step. A pinch goes on shoving hard.
    if (fresh || impulse < 1.5 * mass) return
    if (record.solids) return this.pinchSolids(record, record.solids)
    // Squeeze from each robot, and from the field, in firm depths of the skin.
    const field = -1
    const strain = new Map([[field, 0]])
    this.live.robots.forEach((robot, id) => {
      if (robot.pressed.has(piece)) strain.set(id, 0)
    })
    this.meetings(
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

  private addChain(id: number, kind: string, piece: Compiled, chain: Chain, launch: Launch) {
    const { position = [0, 0, 0], rotation = identity } = launch
    const { velocity = [0, 0, 0], spin = [0, 0, 0] } = launch
    const bend = launch.bend ?? Array<number>(3 * chain.at.length).fill(0)
    const state: PieceState = { id, kind, position, rotation, velocity, spin, bend, asleep: false }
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
    const piece = this.piece(state.kind)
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
    const piece = this.piece(state.kind)
    const { holder } = state
    const hold =
      holder === undefined ? undefined : robots[holder].holds.find((h) => h.piece === state.id)
    const close: { shaft: Shaft; robot: number; roller: number }[] = []
    all.forEach((shafts, robot) => {
      const { center, radius } = around[robot]
      const away = add(state.position, center, -1)
      if (dot(away, away) > (reach + radius) ** 2) return
      shafts.forEach((shaft, roller) => {
        const span = shaft.wheels.reduce((m, w) => Math.max(m, Math.abs(w)), 0) + shaft.width / 2
        const near = now.some(({ position }, i) => {
          const off = add(position, shaft.center, -1)
          const d = add(off, shaft.axis, -clamp(dot(off, shaft.axis), -span, span))
          return dot(d, d) < (piece.solids[i].reach + shaft.radius + 0.03) ** 2
        })
        if (near) close.push({ shaft, robot, roller })
      })
    })
    const free = () => {
      this.drive(record, solids, false)
      if (!state.asleep) this.firmUp(piece.chain!, solids)
      solids.squeezed = false
      for (const robot of robots) robot.pressed.delete(state.id)
    }
    // An impact is not a squeeze. Only Rapier can stop a fast solid at a thin wall.
    const fast = () => now.some(({ velocity }) => length(...velocity) > ahead * this.rate)
    if (!hold && !close.length && (!solids.squeezed || fast())) return free()
    const treads = close.reduce((most, { shaft }) => Math.max(most, Math.abs(shaft.speed)), 0)
    const walls = this.wallsOf(record, solids, treads)
    // Rapier's contact springs go by mass, and one solid has little. It sinks in
    // where the skin would push back.
    const sunk = walls.some((w) => w.depth > 0.003)
    if (!hold && !close.length && !solids.driven && !sunk) return free()
    const held = new Set(hold?.clamps!.map((c) => c.solid))
    const bodies = this.bodies(record)
    const found = pressChain({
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
      ids: close.map((c) => c.robot * 64 + c.roller),
      robots: close.map((c) => c.robot),
      walls,
      clamps: hold ? this.clampsOf(hold, robots[holder!], now) : [],
      dt: this.dt,
      gravity,
      skip: (shaft, solid) => yielding(inside[solid], close[shaft].robot),
      set: (shaft, solid) => close[shaft].robot === holder && held.has(solid),
      last: solids.driven ? solids.memory : undefined,
    })
    const pressed = found.walls.reduce((sum, load) => sum + load, 0)
    solids.squeezed = pressed > 3 * piece.mass * gravity
    if (!hold && !(found.force > 0) && !(solids.driven ? solids.squeezed : sunk)) return free()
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
    close.forEach(({ shaft }, i) => {
      if (!loads[i]) return
      shaft.speed = speeds[i]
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
    const walls: (Wall & { other: number })[] = []
    const { chain, material, solids, body: links } = this.piece(record.state.kind)
    const beside = [...chain!.joints.map(({ a, b }) => [a, b]), ...overlapping(links)]
    const linked = (i: number, j: number) =>
      beside.some(([a, b]) => (a === i && b === j) || (a === j && b === i))
    const bodies = this.bodies(record)
    const mine = this.owners.get(bodies[0].collider(0).handle)
    const meet = (solid: number, collider: Collider, find: () => readonly Spot[]) => {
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
      const spots = find()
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
          against,
          robot: party.type === 'robot' ? party.id : undefined,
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
          if (meet(solid, collider, () => this.spotsOf(own, collider))) seen.add(collider.handle)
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
            if (!seen.has(collider.handle)) meet(solid, collider, () => nearest(collider))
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
    const jolted = length(...add(pace, solids.pace, -1)) * this.rate > jolt
    solids.pace = pace
    const shifting = hold.clamps!.some(({ link }) => {
      if (link === hold.link) return false
      const before = relative(from, motion.from[link]),
        after = relative(to, motion.to[link])
      const turned = turnBetween(before.rotation, after.rotation)
      return length(...add(after.position, before.position, -1)) + length(...turned) > 1e-6
    })
    const visited = Array.from(this.live.touches.get(record.state.id)!.keys()).some((i) => {
      const party = this.parties[i]
      return party.type !== 'robot' || party.id !== holder
    })
    const quiet = !jolted && !shifting && !visited
    if (!riding) {
      if (!quiet) solids.still = 0
      if (solids.still < rideTime * this.rate) return false
      solids.riding = { link: hold.link, rests: solids.now.map((s) => relative(from, s)) }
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
              pressedBody(this.piece(record.state.kind), record.state),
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
      const piece = this.piece(record.state.kind)
      const wheels = mechanismOf(this.specs[robot]).shafts(this.live.robots[robot].motion.to)
      const dents = wheelDents(wheels, pressedBody(piece, record.state))
      if (dents.some((d) => d.solid === i && d.depth > piece.parts[i].skin.firm)) return
    }
    this.meetSolid(record, i, 0)
    solids.inside[i] = undefined
  }
  private meetSolid(record: PieceRecord, i: number, except: number) {
    const body = this.world.getRigidBody(record.handles[i])
    const groups = outsideLayer(this.piece(record.state.kind), except)
    for (let j = 0; j < body.numColliders(); j++) body.collider(j).setCollisionGroups(groups)
  }

  // As `pinch`, for each solid on its own.
  private pinchSolids(record: PieceRecord, solids: Solids) {
    const { parts } = this.piece(record.state.kind)
    const field = -1
    const strains = solids.now.map(() => new Map([[field, 0]]))
    this.live.robots.forEach((robot, id) => {
      for (const { solid } of robot.pressed.get(record.state.id)?.bearing ?? [])
        strains[solid].set(id, 0)
    })
    this.meetings(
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
      const piece = this.piece(state.kind)
      const center = add(state.position, rotate(state.rotation, piece.center))
      for (const region of this.areas) {
        const inside = this.live.regions.get(region.id)!
        const here =
          resting &&
          region.contains(center) &&
          (!region.accepts || region.accepts.includes(state.kind)) &&
          (region.upright === undefined ||
            rotate(state.rotation, piece.axis ?? [0, 1, 0])[1] >= region.upright) &&
          !(region.clear && this.robotOn(state.id))
        if (!here) inside.delete(state.id)
        else if (!inside.has(state.id)) inside.set(state.id, this.live.steps)
      }
    }
  }

  /** Mechanical energy of the loose pieces, J. */
  energy() {
    let sum = 0
    for (const record of this.live.pieces.values()) {
      const { state } = record
      const piece = this.piece(state.kind)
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
  /** Digest of every bit of state a player could see. Equal runs hash equal. */
  hash() {
    const values: number[] = [this.live.steps]
    for (const { state: s, solids } of this.live.pieces.values()) {
      values.push(s.id, ...s.position, ...s.rotation, ...s.velocity, ...s.spin, s.holder ?? -1)
      for (const { position, rotation, velocity, spin } of solids?.now ?? [])
        values.push(...position, ...rotation, ...velocity, ...spin)
    }
    for (const { motion } of this.live.robots)
      values.push(...motion.axes.flatMap((a) => [a.q, a.speed]), ...motion.output)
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
type Spot = Pick<Wall, 'at' | 'normal' | 'depth'>
const onCollider = (collider: Collider, { x, y, z }: { x: number; y: number; z: number }) => {
  const at = collider.translation(),
    q = collider.rotation()
  return add([at.x, at.y, at.z], rotate([q.x, q.y, q.z, q.w], [x, y, z]))
}
// A sphere around all the wheels of a robot. Most pieces are nowhere near it.
function surround(shafts: readonly Shaft[]) {
  let center: Vec3 = [0, 0, 0]
  for (const shaft of shafts) center = add(center, shaft.center, 1 / shafts.length)
  let radius = 0
  for (const { center: at, wheels, width, radius: tread } of shafts) {
    const off = length(...add(at, center, -1))
    radius = Math.max(radius, off + tread + width / 2 + Math.max(...wheels.map(Math.abs)))
  }
  return { center, radius }
}
// A robot described without a chassis still needs something to push with.
const bumper = (half: number): Solid => ({
  shape: { type: 'box', half: [half, 0.0635, half] },
  at: [0, 0.127, 0],
})
function jointsOf(spec: RobotSpec, pose: string | readonly number[]) {
  const q = typeof pose === 'string' ? spec.poses[pose] : pose
  if (!q) throw new Error(`${spec.id} has no pose ${pose}`)
  return q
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
    private readonly state: RobotState,
    private readonly world: RigidWorld,
  ) {}

  /** Chassis pose at the end of the next step or advance, from the drive solver. */
  drive(chassis: Chassis) {
    this.state.motion.target = chassis
    this.state.motion.due = 1
  }
  /** Send the joints to a pose at their own rate limits. `together` makes them
   *  arrive at the same moment, for a stroke that has to run straight, and `pace`
   *  is the share of its speed the arm may then use. */
  aim(pose: string | readonly number[], together = false, pace = 1) {
    const goals = jointsOf(this.spec, pose)
    const { motion } = this.state
    motion.follow = undefined
    if (together && motion.axes.every((axis, i) => axis.goal === goals[i])) return
    motion.axes.forEach((axis, i) => {
      axis.goal = goals[i]
      axis.pace = undefined
    })
    if (together) this.mechanism.together(motion.axes, pace)
  }
  /** Stop every joint as soon as it can, and stay there. */
  hold() {
    const { motion } = this.state
    motion.follow = undefined
    motion.axes.forEach((axis, i) => {
      const { min, max, acceleration } = this.mechanism.driven[i]
      const rest = (axis.speed * Math.abs(axis.speed)) / (2 * acceleration * (axis.pace ?? 1) ** 2)
      axis.goal = clamp(axis.q + rest, min, max)
    })
  }
  /** Joint positions at the end of the next step or advance, for a caller that
   *  plans its own arm motion. */
  follow(q: readonly number[]) {
    this.state.motion.follow = [...q]
    this.state.motion.due ||= 1
  }
  /** Pull in whatever the wheels meet, and stop once it is held. A stroke is one
   *  of the wheel programs in the spec. Left out, the robot uses the one named
   *  after the piece it touches, or full output on every shaft. */
  intake(stroke?: string, output = 1) {
    this.state.mode = { run: 'intake', output, stroke, strain: 0 }
  }
  /** Run the wheels backwards. Whatever is held goes with them. */
  eject(output = 1, stroke = this.state.holds[0]?.stroke) {
    this.release()
    this.state.mode = { run: 'eject', output, stroke, strain: 0 }
  }
  /** Set each roller yourself, as a share of full output. Frees the grip, so an
   *  indexer can pass a piece on to a shooter. */
  spin(outputs: Readonly<Record<string, number>>) {
    this.release()
    this.state.mode = { run: 'spin', output: 0, strain: 0 }
    this.state.motion.command = this.spec.rollers.map((r) => outputs[r.id] ?? 0)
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
    return this.state.motion.axes.map((a) => a.q)
  }
  get arrived() {
    return this.state.motion.axes.every((a) => a.q === a.goal)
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
    const press = this.world.grasp(this.id, piece)
    return press && { limit: press.traction, torsion: press.torsion }
  }
  /** Pieces the wheels are working on, with the squeeze on each, N, in total and
   *  by roller. A real robot sees the latter in the current of each motor. */
  get gripping() {
    return Array.from(this.state.pressed, ([piece, { press }]) => ({
      piece,
      force: press.force,
      rollers: press.shafts,
    }))
  }
  /** Tread speed of each roller, m/s, for drawing and sound. */
  get treads() {
    return this.spec.rollers.map((r, i) => r.speed * this.state.motion.output[i])
  }
  link(id: string): Pose {
    return this.state.motion.to[this.mechanism.indexOf(id)]
  }

  /** What its arm ran into during the last step or advance: the field, or another
   *  robot. An arm is as solid as they are, so it stops there. */
  get clashes() {
    return this.world.clashesOf(this.id)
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
    return this.world.canSwing(this.id, jointsOf(this.spec, pose), reach)
  }
}
