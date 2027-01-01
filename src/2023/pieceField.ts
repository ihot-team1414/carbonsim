// The field of an Auto or solo match: robots, charge stations and pieces in the
// simulation that multiplayer uses. Every slice takes orders, which are velocity
// requests, arm setpoints and wheel programs. Motors, tyres and contact decide what
// comes of them, and everybody reads back where things went.
import {
  Simulation,
  Track,
  type Launch,
  type PackedTrack,
  type PieceState,
  type RigidRobot,
  type RigidWorld,
  type SavedSimulation,
  type Vec3,
} from '../../shared/physics/rigid'
import { driveProfile } from '../../shared/physics'
import { gravity } from '../../shared/physics/gravity'
import { Machine } from '../../shared/physics/rigid/machine'
import { compose, multiply, rotate, turn } from '../../shared/physics/rigid/math'
import type { RobotSpec } from '../../shared/robot'
import { equipped } from '../../shared/robot/hardware'
import { FIELD_MAX_Z, HIGH_X, stations } from './fieldLayout'
import { fitField } from './navigation'
import { RAD, type Config, type Piece, type Pose } from './kinematics'
import { otherHalf } from './avoidance'
import { Opponents, type Errand, type Footing, type Line } from './opponents'
import { slice, stop, type Base, type Twist } from './physics'
import type { Point } from '../../shared/planning'
export { slice } from './physics'
import { alliances, carbon as published, chargedUp, linkages, stationJoint } from './pieces'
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
import { field as walls } from './team/alignment'
import { kit } from './team/drivetrain'

const { abs, cos, hypot, max, min, round, sin } = Math

/** Carbon exactly as multiplayer plays it. */
export const carbon = kit(published)
const weighed = new Map<string, RobotSpec>()
/** Carbon with the chassis and arm weights that a lesson sets. */
export function carbonFor({ ballast, massScale }: Pick<Config, 'ballast' | 'massScale'>) {
  const { balance, mass } = published
  const arm = balance!.moving!.reduce((sum, m) => sum + m.mass, 0)
  const total = ballast + arm * massScale
  // The published figure is rounded to the kilogram.
  if (massScale === 1 && abs(total - mass) < 0.1) return carbon
  const key = `${ballast} ${massScale}`
  let spec = weighed.get(key)
  if (!spec) {
    const moving = balance!.moving!.map((m) => ({ ...m, mass: m.mass * massScale }))
    spec = kit({ ...published, mass: total, balance: { ...balance!, moving } })
    weighed.set(key, spec)
  }
  return spec
}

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

/** Slices between saves on a tape. Coming back costs half of this on average. */
const saveEvery = 60

/** Wheel program: stopped, pulling in a kind of piece flat out or at a share of
 *  that, or letting one go. */
export type Wheels =
  'stop' | Piece | { intake: Piece; share: number } | { eject: Task; kind: Piece; speed?: number }
/** Everything one slice is told. A field and its orders replay to the same bits. */
export type Order = {
  /** Velocity asked of our chassis, field axes. */
  drive: Twist
  /** Where the recording has each of the other robots by the end of the slice. */
  others?: readonly Line[]
  /** Arm setpoint at the end of the slice, in degrees, and what the wheels do. Left
   *  out when a hand has given the robot its own orders. Such a slice cannot be
   *  replayed, only looked at. */
  q?: Pose
  wheels?: Wheels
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
/** Another robot against our bumpers during one slice. The impulse is on us, N s,
 *  and `closing` is the speed at which they met, m/s. */
export type Bump = {
  index: number
  impulse: number
  closing: number
  /** Where they touched, and the push on our chassis. */
  x: number
  z: number
  jx: number
  jz: number
}
/** Plain data. Copy it to a worker or keep it to come back to. */
export type FieldSave = {
  time: number
  sim: SavedSimulation
  players: PlayerState
  /** Which players these are. Nobody lets go in quite the same way. */
  seed?: number
  nodes: BoardState
  wheels: string
  /** Last setpoint of each joint, radians. */
  arm?: number[]
  /** What the other drivers were up to. */
  errands?: Errand[]
}
/** What was recorded, and how to get the exact field back at any time in it. */
export type Tape = {
  track: Track
  events: FieldEvent[]
  orders: Order[]
  saves: { index: number; save: FieldSave }[]
  /** At the start and after each order: how far the charge stations lean. */
  tilts: number[][]
  /** The same for our motors: angle, tread speed, amps and volts of each module, then
   *  the torque at each joint. */
  motors: number[][]
  /** Robots on the field, ours included. Anybody after that waits outside. */
  seats: number
}
const blank = (): Tape => ({
  track: new Track(),
  events: [],
  orders: [],
  saves: [],
  tilts: [],
  motors: [],
  seats: 1,
})
export type PackedTape = Omit<Tape, 'track'> & { track: PackedTrack }
export const packTape = ({ track, ...tape }: Tape): PackedTape => ({ ...tape, track: track.pack() })
export const unpackTape = ({ track, ...tape }: PackedTape): Tape => ({
  ...tape,
  track: Track.from(track),
})
/** Rows on either side of a time, for a list with one row per slice. */
export function rowsAt(tape: Tape, rows: readonly (readonly number[])[], time: number) {
  const f = min(rows.length - 1, max(0, (time - tape.saves[0].save.time) / slice))
  const i = Math.floor(f + 1e-9)
  return { a: rows[i], b: rows[min(i + 1, rows.length - 1)], u: max(0, f - i) }
}
export function tiltsAt(tape: Tape, time: number) {
  const { a, b, u } = rowsAt(tape, tape.tilts, time)
  return a.map((v, i) => v + (b[i] - v) * u)
}

/** A robot for a test or a recording that names no design: a chassis without an arm. */
export const boxBot = kit({
  id: 'bumpers',
  team: 0,
  name: 'Robot without an arm',
  credit: { url: '', terms: '' },
  half: otherHalf,
  mass: 54,
  joints: [],
  colliders: [],
  rollers: [],
  pockets: [],
  poses: { stow: [] },
  handles: {},
})
/** Where the top of a robot leans to on the carpet, as its gyro has it. */
function lean({ yaw, pitch = 0, roll = 0 }: Start & { pitch?: number; roll?: number }): Point {
  const along = -sin(pitch) * cos(roll),
    across = sin(roll)
  return [along * cos(yaw) - across * sin(yaw), along * sin(yaw) + across * cos(yaw)]
}
const footings = new WeakMap<RobotSpec, Footing>()
/** What a robot's own drive software knows of its balance, with the arm folded. */
function footing(spec: RobotSpec) {
  let found = footings.get(spec)
  if (!found) {
    const full = equipped(spec)
    const machine = new Machine(full)
    const { poses } = machine.frame(spec.poses.stow)
    const { base = [0, 0, 0], moving = [] } = full.balance ?? {}
    const loose = moving.reduce((sum, m) => sum + m.mass, 0)
    const center = base.map((v) => (v * (spec.mass - loose)) / spec.mass)
    for (const { link, mass, at } of moving) {
      const { position, rotation } = poses[machine.links.indexOf(link)]
      rotate(rotation, [at[0], at[1], at[2]]).forEach((v, k) => {
        center[k] += (mass * (v + position[k])) / spec.mass
      })
    }
    const [x, y, z] = center
    const [half] = driveProfile(spec.drivetrain).drive.modules[3].map(abs)
    const g = gravity / max(0.05, y)
    found = { ahead: g * (half + x), back: g * (half - x), aside: g * (half - abs(z)) }
    footings.set(spec, found)
  }
  return found
}
// The engine cannot take a robot off the field again. When somebody clears the other
// robots away, they wait behind the substations without their arms.
const waiting: RobotSpec = { ...boxBot, id: 'parked' }
const bench = (i: number): Base => ({ x: HIGH_X + 2 + 1.5 * i, z: FIELD_MAX_Z + 3, yaw: 0 })

// Only the blue substations feed Carbon. Its cubes come when it calls for them.
const everyone = { sides: ['blue'], cubes: 0, trays: ['cone', 'cube'] } as const
const nobody = { ...everyone, trays: [undefined, undefined] }
const equipment = { ...chargedUp, linkages, walls, portableMath: true }

const openings = new Map<boolean, FieldSave>()
/** The field a match starts on: staged unless it is for one piece alone. */
function opening(staged: boolean) {
  let save = openings.get(staged)
  if (!save) {
    const sim = new Simulation(equipment)
    const { world } = sim
    if (staged) stage(world)
    const players = new HumanPlayers(world, staged ? everyone : nobody)
    // Let the players set out both trays, and let everything come to rest.
    const ticks = round(slice * world.rate)
    for (let i = 0; i < 90; i++) {
      players.step()
      for (let k = 0; k < ticks; k++) sim.step([])
    }
    save = {
      time: world.time,
      sim: sim.save(),
      players: structuredClone(players.state),
      nodes: [],
      wheels: '"stop"',
    }
    sim.free()
    openings.set(staged, save)
  }
  return save
}

/** Where a robot is set down before the clock starts, and how fast it is going then. */
export type Start = Base & Partial<Twist>
export type Setup = {
  /** Carry on from here. Our robot is part of it. */
  from?: FieldSave
  own?: { at: Start; arm?: Pose; spec?: RobotSpec; load?: Load }
  /** The others. Left out, whoever is on the saved field stays where they are. */
  peers?: readonly { spec?: RobotSpec; at: Start }[]
  staged?: boolean
  seed?: number
}
/** A piece that the crew puts in the hand before the clock starts. */
export type Load = { kind: Piece; across?: number; grip?: Grip }
/** Slices for a robot and the piece in its hand to come to rest before it starts. */
const settling = 36
const home: Start = { x: -2, z: -1.9, yaw: 0 }

/** The same field with each of these robots already under way. It is how an
 *  experiment begins, and never happens once the clock runs. */
function underWay(sim: Simulation, motions: ReadonlyMap<number, Start>) {
  const moving = [...motions].filter(([, m]) => m.vx || m.vz || m.omega)
  if (!moving.length) return sim
  const saved = sim.save()
  const { pieces } = saved.world.live as { pieces: Map<number, { state: PieceState }> }
  for (const [seat, { yaw, vx = 0, vz = 0, omega = 0 }] of moving) {
    const rig = saved.rigs[seat]
    const { modules } = driveProfile(sim.world.robots[seat].spec.drivetrain).drive
    rig.velocity = [vx, rig.velocity[1], vz]
    rig.spin = [0, -omega, 0]
    rig.ask = { vx, vz, omega }
    const ahead = vx * cos(yaw) + vz * sin(yaw),
      across = vz * cos(yaw) - vx * sin(yaw)
    // What the hand holds is under way as well.
    for (const { state } of pieces.values()) {
      if (state.holder !== seat) continue
      const [x, , z] = state.position.map((v, i) => v - rig.position[i])
      state.velocity = [vx - omega * z, 0, vz + omega * x]
      state.spin = [0, -omega, 0]
    }
    rig.modules.forEach((m, k) => {
      const [x, z] = modules[k]
      const a = ahead - omega * z,
        b = across + omega * x
      m.angle = Math.atan2(b, a)
      m.speed = hypot(a, b)
    })
  }
  sim.free()
  return new Simulation(equipment, saved)
}

export class PieceField {
  private readonly simulation: Simulation
  private readonly opponents: Opponents
  readonly players: HumanPlayers
  readonly board: Board
  tape: Tape = blank()
  /** Other robots that pushed on ours during the last slice. */
  bumps: Bump[] = []
  /** Something other than a robot or a piece that our arm was up against. */
  blocked = false
  private wheels: string
  private arm?: number[]
  private near = 0
  private readonly seed?: number
  private seen = new Map<number, { gate?: string; holder?: number }>()

  constructor({ from, own, peers, staged = true, seed }: Setup = {}) {
    const save = from ?? opening(staged)
    this.seed = from ? from.seed : seed
    const crew = { ...everyone, ...(this.seed !== undefined && { seed: this.seed }) }
    const players = structuredClone(save.players)
    this.wheels = save.wheels
    this.arm = save.arm
    let errands = structuredClone(save.errands)
    let sim = new Simulation(equipment, save.sim)
    const motions = new Map<number, Start>()
    if (!sim.world.robots.length) {
      const { at = home, arm, spec = carbon, load } = own ?? {}
      const joints = arm?.slice(0, 3).map((v) => v * RAD) ?? spec.poses.stow
      const robot = sim.addRobot(spec, at, joints)
      if (load) handOver(sim.world, robot, load.kind, load.across, undefined, load.grip)
      // Let the springs, the motors and the wheels take up their load.
      for (let i = 0; i < (load ? settling : 6) * round(slice * sim.world.rate); i++)
        sim.step([stop])
      if (load) this.wheels = JSON.stringify(load.kind)
      // The engine can only start a piece at rest. A light cube takes the jerk, and a
      // robot with a cone sets off from where it stands.
      const [hold] = robot.grips
      const jerk = (sim.world.get(hold?.piece)?.kind === 'cone' ? 0.65 : 0.07) * sim.world.rate
      if (!load || (hold && jerk * hypot(at.vx ?? 0, at.vz ?? 0) < 0.8 * hold.limit))
        motions.set(0, at)
      this.arm = [...joints]
    }
    if (peers && !this.lined(sim, peers)) {
      errands = undefined
      peers.forEach(({ spec = boxBot, at }, i) => {
        const robot = kit(spec)
        if (sim.world.robots[i + 1]) sim.replaceRobot(i + 1, robot, at)
        else sim.addRobot(robot, at)
        motions.set(i + 1, at)
      })
      for (let i = peers.length + 1; i < sim.world.robots.length; i++)
        if (sim.world.robots[i].spec !== waiting) sim.replaceRobot(i, waiting, bench(i))
    }
    sim = underWay(sim, motions)
    this.simulation = sim
    this.opponents = new Opponents(errands)
    this.players = new HumanPlayers(sim.world, crew, players)
    const nodes = Array.from({ length: 27 }, (_, i) => save.nodes[i])
    this.board = new Board(sim.world, 'blue', nodes)
    for (const p of sim.world.pieces) this.seen.set(p.id, { gate: p.gate, holder: p.holder })
    this.restart()
  }
  /** Nobody new in the lineup, and everyone on the field already. */
  private lined(sim: Simulation, peers: NonNullable<Setup['peers']>) {
    const here = sim.world.robots.slice(1).filter((r) => r.spec.id !== waiting.id)
    return (
      here.length === peers.length &&
      peers.every(({ spec = boxBot, at }, i) => {
        const { x, z } = here[i].chassis
        return here[i].spec.id === spec.id && hypot(at.x - x, at.z - z) < 8
      })
    )
  }

  get world() {
    return this.simulation.world
  }
  get time() {
    return this.world.time
  }
  get robot() {
    return this.world.robots[0]
  }
  /** Every chassis as odometry and the gyro would have it, ours first. */
  get bodies() {
    const all = this.simulation.bodies
    const count = this.world.robots.findIndex((r) => r.spec.id === waiting.id)
    return count < 0 ? all : all.slice(0, count)
  }
  /** What our swerve modules are doing: angle in chassis axes and tread speed. */
  get modules() {
    return this.simulation.rig(0).state.modules.map(({ angle, speed }) => ({ angle, speed }))
  }
  /** What holds a robot up, and how it leans. */
  support(seat = 0) {
    return this.simulation.support(seat)
  }
  /** What the wheels hold, which a real wrist can feel. */
  get held(): Readonly<PieceState> | undefined {
    return this.robot.held[0]
  }
  /** How far the charge stations lean, blue first. */
  get tilts() {
    return alliances.map((name) => this.world.joints.get(stationJoint(name))!.state.position)
  }

  save(): FieldSave {
    return {
      time: this.time,
      sim: this.simulation.save(),
      players: structuredClone(this.players.state),
      seed: this.seed,
      nodes: [...this.board.nodes],
      wheels: this.wheels,
      arm: this.arm && [...this.arm],
      errands: structuredClone(this.opponents.errands),
    }
  }
  /** Keep a save on the tape, so a later visit starts from here. */
  checkpoint() {
    const { saves, orders } = this.tape
    if (saves.at(-1)?.index !== orders.length)
      saves.push({ index: orders.length, save: this.save() })
  }
  /** The exact field of a tape at the slice nearest to some time. Free it afterwards. */
  static at(tape: Tape, time: number) {
    const last = max(0, min(tape.orders.length, round((time - tape.saves[0].save.time) / slice)))
    const { index, save } = tape.saves.findLast((s) => s.index <= last) ?? tape.saves[0]
    const field = new PieceField({ from: save })
    for (const order of tape.orders.slice(index, last)) field.step(order)
    return field
  }
  /** Forget the past, once whatever had to be set up beforehand is in place. */
  restart() {
    this.tape = { ...blank(), seats: this.bodies.length }
    this.record()
    this.checkpoint()
  }
  /** Our robot lies on its side or its back. */
  get fallen() {
    const { pitch = 0, roll = 0 } = this.robot.chassis
    return cos(pitch) * cos(roll) < 0.5
  }
  /** The crew puts it back on its wheels, beside the charge station if it fell there. */
  right() {
    const { x, z, yaw } = this.robot.chassis
    const at = { x, z }
    const s = stations.find((s) => abs(x - s.x) < s.halfLength + 0.6)
    const aside = s && abs(z - s.z) < s.halfWidth + 0.6
    if (s && aside) at.z = s.z + (z < s.z ? -1 : 1) * (s.halfWidth + 0.6)
    fitField(at, 0.6)
    this.place({ ...at, yaw })
  }
  /** Carry our robot somewhere else, as a crew does between two tries. */
  place(at: Base, arm?: Pose) {
    const { spec } = this.robot
    const joints = arm?.slice(0, 3).map((v) => v * RAD) ?? spec.poses.stow
    this.simulation.replaceRobot(0, spec, at, joints)
    this.arm = [...joints]
    this.wheels = '"stop"'
    this.restart()
  }
  free() {
    this.simulation.free()
  }

  /** Move everything by one slice. */
  step(order: Order) {
    const { simulation, world, players, tape } = this
    for (const id of order.remove ?? []) world.remove(id)
    for (const { kind, ...launch } of order.add ?? []) world.add(kind, launch)
    order.trays?.forEach((kind, i) => players.offer('blue', i, kind))
    if (order.toss) players.toss('blue', order.toss.seed, order.toss.aim)
    if (order.cone) players.cone('blue', order.cone === 'ready')
    players.step()

    const { robot } = this
    const wheels = JSON.stringify(order.wheels) ?? 'by hand'
    if (order.wheels && wheels !== this.wheels) this.turn(order.wheels)
    this.wheels = wheels
    const leans = world.robots.map(({ chassis }) => lean(chassis))
    const asked = this.opponents.ask(
      this.bodies,
      order.others ?? [],
      leans,
      world.robots.map(({ spec }) => footing(spec)),
    )
    const requests = world.robots.map((_, i) => (i ? asked[i - 1] : order.drive) ?? stop)
    const to = order.q?.slice(0, 3).map((v) => v * RAD)
    const from = this.arm ?? robot.joints
    const ticks = round(slice * world.rate)
    this.bumps = []
    this.blocked = false
    const before = this.bodies.map(({ vx, vz }) => ({ vx, vz }))
    for (let k = 1; k <= ticks; k++) {
      // A setpoint that moves. The motors follow it as well as they can.
      if (to) robot.follow(to.map((v, i) => from[i] + ((v - from[i]) * k) / ticks))
      simulation.step(requests)
      this.feel(before)
    }
    this.arm = to
    tape.orders.push(order)
    this.record()
    this.watch()
    if (tape.orders.length % saveEvery === 0) this.checkpoint()
  }
  private record() {
    const { tape, simulation } = this
    tape.track.record(this.world)
    tape.tilts.push(this.tilts)
    const { drives, efforts } = simulation.rig(0)
    const modules = simulation.rig(0).state.modules.flatMap(({ angle, speed }, k) => {
      const { amps = 0, volts = 0 } = drives[k] ?? {}
      return [angle, speed, amps, volts]
    })
    tape.motors.push([...modules, ...this.robot.joints.map((_, i) => efforts[i] ?? 0)])
  }
  /** What our bumpers ran into during one tick. */
  private feel(before: readonly { vx: number; vz: number }[]) {
    for (const { link, other, at, normal, impulse = 0 } of this.robot.clashes) {
      if (link !== 'base' && other.type === 'fixture') this.blocked = true
      if (link !== 'base' || other.type !== 'robot' || !(impulse > 0)) continue
      const index = other.id - 1
      let bump = this.bumps.find((b) => b.index === index)
      if (!bump)
        this.bumps.push((bump = { index, impulse: 0, closing: 0, x: 0, z: 0, jx: 0, jz: 0 }))
      const share = impulse / (bump.impulse + impulse)
      bump.impulse += impulse
      const [own, peer] = [before[0], before[other.id]]
      const closing = (peer.vx - own.vx) * normal[0] + (peer.vz - own.vz) * normal[2]
      bump.closing = max(bump.closing, closing)
      bump.x += (at[0] - bump.x) * share
      bump.z += (at[2] - bump.z) * share
      bump.jx += normal[0] * impulse
      bump.jz += normal[2] * impulse
    }
  }

  private turn(wheels: Wheels) {
    const { robot } = this
    if (wheels === 'stop') robot.stop()
    else if (typeof wheels === 'string') robot.intake(strokeFor(robot.spec, wheels))
    else if ('intake' in wheels) robot.intake(strokeFor(robot.spec, wheels.intake), wheels.share)
    else {
      const fastest = max(...robot.spec.rollers.map((r) => r.speed))
      const { eject, kind, speed } = wheels
      const output = speed === undefined ? ejectOutput(robot.spec, eject, kind) : speed / fastest
      robot.eject(output, strokeOut(robot.spec, kind))
    }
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
