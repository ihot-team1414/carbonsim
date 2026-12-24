// The pieces of an Auto or solo match. One rigid world holds everything that is
// loose, held or scored, set up by the same play.ts as multiplayer and stepped
// in the same slices. The drive solver owns the chassis. This only follows it.
import {
  RigidWorld,
  Track,
  type Vec3,
  type Launch,
  type PackedTrack,
  type PieceState,
  type RigidRobot,
  type SavedWorld,
} from '../../shared/physics/rigid'
import { compose, multiply, turn } from '../../shared/physics/rigid/math'
import { mounted, solveLinks, type LinkCollider, type RobotSpec } from '../../shared/robot'
import { RAD, type Config, type Piece, type Pose } from './kinematics'
import type { Base, Twist } from './physics'
import { alliances, carbon as published, chargedUp, stationPoses } from './pieces'
import { rigged } from './pieces/technique'
import {
  Board,
  ejectOutput,
  HumanPlayers,
  stage,
  strokeFor,
  strokeOut,
  type BoardState,
  type PlayerState,
  type Task,
} from './pieces/play'
import { stationTilts, terrainPose } from './terrain'

/** Carbon exactly as multiplayer plays it. */
export const carbon = rigged(published)

// Where the wheels leave a piece after a pickup, on the wrist. They stop a cube a
// little past its pocket, and that is enough to matter on the high shelf.
const usual: Record<Piece, Grip> = {
  cone: [0.46, 0.008],
  cube: [0.274, -0.053],
}
/** Metres along the wrist and up from it, and how far it leans, radians. */
type Grip = readonly [out: number, up: number, lean?: number]
// A cube off the carpet sits a little deeper in the hand or further out of it.
const scooped: readonly Grip[] = [usual.cube, [0.275, -0.074], [0.276, -0.03]]
/** The range of ways a piece sits. A cube off a tray goes in further, because the
 *  hand meets it from the front, and cones from a substation hang nose down. */
const seats: Record<Config['source'], Record<Piece, readonly Grip[]>> = {
  floor: { cone: [usual.cone], cube: scooped },
  low: { cone: [[0.462, 0.025, 0.25]], cube: scooped },
  high: {
    cone: [
      [0.468, 0.012, 0.185],
      [0.463, 0.012, 0.22],
      [0.47, 0.009, 0.145],
    ],
    cube: [
      [0.276, -0.016],
      [0.273, -0.01],
      [0.279, -0.02],
    ],
  },
}
/** How a delivery's piece may sit in the hand, the likeliest way first. */
export const gripsOf = ({ source, piece }: Pick<Config, 'source' | 'piece'>) => seats[source][piece]
/** Put a piece in the hand the way a pickup leaves it, `across` metres to the
 *  right of the middle, and close the wheels. It moves along with the robot. */
export function handOver(
  world: RigidWorld,
  robot: RigidRobot,
  kind: Piece,
  across = 0,
  /** Of the chassis. */
  { vx, vz, omega }: Twist = { vx: 0, vz: 0, omega: 0 },
  [out, up, lean = 0]: Grip = usual[kind],
) {
  const { link, rotation = [0, 0, 0, 1] } = carbon.pockets.find((p) => p.piece === kind)!
  const position: Vec3 = [out, up, across]
  const inHand = { position, rotation: multiply(turn([0, 0, 1], lean), rotation) }
  const pose = compose(robot.link(link), inHand)
  // A robot that turns carries it round as well.
  const { x, z } = robot.chassis
  const [px, , pz] = pose.position
  const velocity: Vec3 = [vx - omega * (pz - z), 0, vz + omega * (px - x)]
  const id = world.add(kind, { ...pose, velocity, spin: [0, -omega, 0] })
  robot.intake(strokeFor(robot.spec, kind))
  return id
}

/** Game time per advance, as in multiplayer. Three ticks of the drive solver. */
export const slice = 1 / 60
const peerCount = 5
/** Slices between saves on a tape. Coming back costs half of this on average. */
const saveEvery = 120
const { abs, atan2, cos, sin } = Math

/** Wheel program: stopped, pulling in a kind of piece flat out or at a share of
 *  that, or letting one go. */
export type Wheels =
  'stop' | Piece | { intake: Piece; share: number } | { eject: Task; kind: Piece; speed?: number }
/** Everything one slice is told. A world and its orders replay to the same bits. */
export type Order = {
  own: Base
  /** Arm at the end of the slice, in degrees, and what the wheels do. Left out
   *  when a hand has given the robot its own orders. Such a slice cannot be
   *  replayed, only looked at. */
  q?: Pose
  wheels?: Wheels
  peers: Base[]
  /** The robot wants a cone in the chute. The player lets go once it is ready. */
  cone?: 'coming' | 'ready'
  /** Call for a cube, with the seed and aim of the throw. */
  toss?: Toss
  /** What the players should set out, inner tray first. */
  trays?: readonly Piece[]
  add?: ({ kind: Piece } & Launch)[]
  remove?: number[]
}
export type Toss = { seed: number; aim?: { x: number; z: number } }
export type FieldEvent = {
  time: number
  piece: number
  kind: Piece
  type: 'released' | 'held' | 'dropped' | 'scored' | 'lost'
  node?: number
}
/** Plain data. Copy it to a worker or keep it to come back to. */
export type FieldSave = {
  time: number
  world: SavedWorld
  players: PlayerState
  /** Which players these are. Nobody lets go in quite the same way. */
  seed?: number
  nodes: BoardState
  wheels: string
  tilts: number[]
}
/** What was recorded, and how to get the exact world back at any time in it. */
export type Tape = {
  track: Track
  events: FieldEvent[]
  orders: Order[]
  saves: { index: number; save: FieldSave }[]
}
const blank = (): Tape => ({ track: new Track(), events: [], orders: [], saves: [] })
export type PackedTape = Omit<Tape, 'track'> & { track: PackedTrack }
export const packTape = ({ track, ...tape }: Tape): PackedTape => ({ ...tape, track: track.pack() })
export const unpackTape = ({ track, ...tape }: PackedTape): Tape => ({
  ...tape,
  track: Track.from(track),
})

// A replay robot is one solid shape that goes where the recording says, folded.
// It has no wheels to take a piece with, because nothing says when they ran.
const bumpers: RobotSpec = {
  id: 'bumpers',
  team: 0,
  name: 'Replay robot',
  credit: { url: '', terms: '' },
  half: 0.41,
  mass: 52,
  joints: [],
  colliders: [],
  rollers: [],
  pockets: [],
  poses: { stow: [] },
  handles: {},
}
const solids = new WeakMap<RobotSpec, RobotSpec>()
function solid(spec: RobotSpec) {
  let found = solids.get(spec)
  if (!found) {
    const folded = solveLinks(spec, spec.poses.stow ?? spec.joints.map(() => 0))
    const onBase = (part: LinkCollider): LinkCollider => {
      const { position: p, rotation: q } = mounted(folded, part)
      return { ...part, link: 'base', at: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w] }
    }
    found = {
      ...bumpers,
      id: spec.id,
      team: spec.team,
      name: spec.name,
      half: spec.half,
      colliders: spec.colliders.map(onBase),
      shell: rigged(spec).shell?.map(onBase),
    }
    solids.set(spec, found)
  }
  return found
}
// Off the field and out of everyone's way.
const away = (i: number): Base => ({ x: 30, z: 30 + 2 * i, yaw: 0 })
// Only the blue substations feed Carbon. Its cubes come when it calls for them.
const everyone = { sides: ['blue'], cubes: 0, trays: ['cone', 'cube'] } as const
const nobody = { ...everyone, trays: [undefined, undefined] }

const openings = new Map<boolean, FieldSave>()
/** The field a match starts on: staged unless it is for one piece alone. */
function opening(staged: boolean) {
  let save = openings.get(staged)
  if (!save) {
    const world = new RigidWorld(chargedUp)
    if (staged) stage(world)
    world.addRobot(carbon, away(-1), 'stow')
    for (let i = 0; i < peerCount; i++) world.addRobot(bumpers, away(i), 'stow')
    const players = new HumanPlayers(world, staged ? everyone : nobody)
    // Let the players set out both trays, and let everything come to rest.
    for (let i = 0; i < 90; i++) {
      players.step()
      world.advance(slice)
    }
    save = {
      time: world.time,
      world: world.save(),
      players: structuredClone(players.state),
      nodes: [],
      wheels: '"stop"',
      tilts: [0, 0],
    }
    world.free()
    openings.set(staged, save)
  }
  return save
}

export class PieceField {
  readonly world: RigidWorld
  readonly players: HumanPlayers
  readonly board: Board
  tape: Tape = blank()
  private wheels: string
  private tilts: number[]
  private near = 0
  private readonly seed?: number
  private seen = new Map<number, { gate?: string; holder?: number }>()

  constructor({
    from,
    peers,
    staged = true,
    seed,
  }: { from?: FieldSave; peers?: readonly RobotSpec[]; staged?: boolean; seed?: number } = {}) {
    const save = from ?? opening(staged)
    this.seed = from ? from.seed : seed
    this.world = new RigidWorld(chargedUp, save.world)
    const crew = { ...everyone, ...(this.seed !== undefined && { seed: this.seed }) }
    this.players = new HumanPlayers(this.world, crew, structuredClone(save.players))
    const nodes = Array.from({ length: 27 }, (_, i) => save.nodes[i])
    this.board = new Board(this.world, 'blue', nodes)
    this.wheels = save.wheels
    this.tilts = [...save.tilts]
    peers?.forEach((spec, i) => {
      const robot = this.world.robots[i + 1]
      if (robot && robot.spec.id !== spec.id) this.world.swapRobot(i + 1, solid(spec), 'stow')
    })
    for (const p of this.world.pieces) this.seen.set(p.id, { gate: p.gate, holder: p.holder })
    this.tape.track.record(this.world)
    this.checkpoint()
  }

  get time() {
    return this.world.time
  }
  get robot() {
    return this.world.robots[0]
  }
  /** What the wheels hold, which a real wrist can feel. */
  get held(): Readonly<PieceState> | undefined {
    return this.robot.held[0]
  }

  save(): FieldSave {
    return {
      time: this.time,
      world: this.world.save(),
      players: structuredClone(this.players.state),
      seed: this.seed,
      nodes: [...this.board.nodes],
      wheels: this.wheels,
      tilts: [...this.tilts],
    }
  }
  /** Keep a save on the tape, so a later visit starts from here. */
  checkpoint() {
    const { saves, orders } = this.tape
    if (saves.at(-1)?.index !== orders.length)
      saves.push({ index: orders.length, save: this.save() })
  }
  /** The exact world of a tape at some time in it. Free it afterwards. */
  static at(tape: Tape, time: number) {
    const last = Math.max(
      0,
      Math.min(tape.orders.length, Math.floor((time - tape.saves[0].save.time) / slice + 1e-6)),
    )
    const { index, save } = tape.saves.findLast((s) => s.index <= last) ?? tape.saves[0]
    const field = new PieceField({ from: save })
    for (const order of tape.orders.slice(index, last)) field.step(order)
    return field
  }
  /** Forget the past, once whatever had to be set up beforehand is in place. */
  restart() {
    this.tape = blank()
    this.tape.track.record(this.world)
    this.checkpoint()
  }
  /** Where the replay robots stand now, for a slice in which they do not move. */
  peers(): Base[] {
    return this.world.robots.slice(1).map(({ chassis: { x, z, yaw } }) => ({ x, z, yaw }))
  }
  free() {
    this.world.free()
  }

  /** Move everything one slice. The poses are where the robots end up. */
  step(order: Order) {
    const { world, players, tape } = this
    for (const id of order.remove ?? []) world.remove(id)
    for (const { kind, ...launch } of order.add ?? []) world.add(kind, launch)
    order.trays?.forEach((kind, i) => players.offer('blue', i, kind))
    if (order.toss) players.toss('blue', order.toss.seed, order.toss.aim)
    if (order.cone) players.cone('blue', order.cone === 'ready')
    players.step()

    const peers = Array.from({ length: peerCount }, (_, i) => order.peers[i] ?? away(i))
    const tilts = stationTilts([order.own, ...peers].map((b) => ({ ...b, mass: carbon.mass })))
    tilts.forEach((tilt, i) => {
      if (tilt === this.tilts[i]) return
      for (const { id, pose } of stationPoses(alliances[i], tilt)) world.move(id, pose)
    })
    this.tilts = tilts
    this.place(0, order.own)
    peers.forEach((b, i) => this.place(i + 1, b))
    const { robot } = this
    if (order.q) robot.follow(order.q.slice(0, 3).map((v) => v * RAD))
    const wheels = JSON.stringify(order.wheels) ?? 'by hand'
    if (order.wheels && wheels !== this.wheels) this.turn(order.wheels)
    this.wheels = wheels

    world.advance(slice)
    tape.orders.push(order)
    tape.track.record(world)
    this.watch()
    if (tape.orders.length % saveEvery === 0) this.checkpoint()
  }

  private turn(wheels: Wheels) {
    const { robot } = this
    if (wheels === 'stop') robot.stop()
    else if (typeof wheels === 'string') robot.intake(strokeFor(robot.spec, wheels))
    else if ('intake' in wheels) robot.intake(strokeFor(robot.spec, wheels.intake), wheels.share)
    else {
      const fastest = Math.max(...robot.spec.rollers.map((r) => r.speed))
      const { eject, kind, speed } = wheels
      const output = speed === undefined ? ejectOutput(robot.spec, eject, kind) : speed / fastest
      robot.eject(output, strokeOut(robot.spec, kind))
    }
  }
  private place(i: number, { x, z, yaw }: Base) {
    const robot = this.world.robots[i]
    const last = robot.chassis
    // A heading that wraps is a short turn, not a full spin.
    const turned = last.yaw + atan2(sin(yaw - last.yaw), cos(yaw - last.yaw))
    const { height: y, pitch, roll } = terrainPose(x, z, turned, this.tilts)
    // The others are recordings, which nothing can hold up.
    const chassis = { x, z, yaw: turned, y, pitch, roll, firm: i > 0 }
    // A new recording puts its robots somewhere else. Do not sweep the field.
    if (abs(x - last.x) + abs(z - last.z) > 0.5)
      this.world.swapRobot(i, robot.spec, robot.joints, chassis)
    else robot.drive(chassis)
  }

  private watch() {
    const { world, tape, time } = this
    const log = (type: FieldEvent['type'], piece: number, kind: string, node?: number) => {
      // A player lets go before the slice, not at the end of it.
      const at = type === 'released' ? time - slice : time
      tape.events.push({ time: at, type, piece, kind: kind as Piece, node })
    }
    let busy = false
    for (const { id, kind, gate, holder, asleep, position } of world.pieces) {
      const before = this.seen.get(id)
      if (before?.gate !== undefined && gate === undefined) log('released', id, kind)
      if (before?.holder !== holder) {
        if (holder === 0) log('held', id, kind)
        else if (before?.holder === 0) log('dropped', id, kind)
      }
      if (before?.gate !== gate || before?.holder !== holder) this.seen.set(id, { gate, holder })
      busy ||= !asleep && position[0] > 1.4
    }
    // Nothing on the grid can change for longer than a node waits to be sure.
    this.near = busy ? 40 : this.near - 1
    if (this.near < 0) return
    const { scored, lost } = this.board.update()
    for (const s of lost) log('lost', s.piece, s.kind, s.node)
    for (const s of scored) log('scored', s.piece, s.kind, s.node)
  }
}
