// Predictions. Each one runs the match's own engine for a moment in an empty
// field, from something the robot was told or has seen. There are no other
// robots and no loose pieces here, because nobody knows what those will do.
import {
  RigidWorld,
  Track,
  type Quat,
  type SavedWorld,
  type Vec3,
} from '../../shared/physics/rigid'
import type { Toss } from './pieceField'
import {
  bodyOf,
  clamp,
  fk,
  grip,
  RAD,
  restingYaw,
  smooth,
  STEP,
  type Body,
  type Config,
  type Piece,
  type Pose,
} from './kinematics'
import { chargedUp, nodeRegion } from './pieces'
import { carbon, gripsOf, handOver } from './pieceField'
import { ejectOutput, HumanPlayers, strokeOut, type Task } from './pieces/play'
import { technique, type Row } from './pieces/technique'
import { GRID, HIGH_X } from './fieldLayout'
import { draw } from './variation'

const slice = 1 / 60
/** How a piece moves until it lies still. Times count from the start of it. */
export type Flight = {
  readonly landing: Readonly<{ x: number; z: number }>
  /** Heading of a level side once it lies still. */
  readonly yaw: number
  readonly duration: number
  /** First touch of the carpet. */
  readonly impact: number
  at(seconds: number): Body
  /** The sighting this was worked out from, if it was not a player's call. */
  readonly seen?: Seen
}
export type Seen = { kind: Piece; position: Vec3; rotation: Quat; velocity: Vec3; spin: Vec3 }

/** A player does not throw into a robot that stands right at the opening. */
export function covers(
  b: { x: number; z: number; yaw: number },
  half: number,
  spot: readonly number[],
) {
  const dx = spot[0] - b.x,
    dz = spot[2] - b.z
  const u = dx * Math.cos(b.yaw) + dz * Math.sin(b.yaw),
    v = dz * Math.cos(b.yaw) - dx * Math.sin(b.yaw)
  return Math.max(Math.abs(u), Math.abs(v)) < half + grip('cube') + 0.03
}

let empty: SavedWorld | undefined
function bare() {
  if (!empty) {
    const world = new RigidWorld(chargedUp)
    empty = world.save()
    world.free()
  }
  return new RigidWorld(chargedUp, empty)
}
class Recent<T> {
  private readonly values = new Map<string, T>()
  constructor(private readonly size: number) {}
  get(key: string, make: () => T) {
    let value = this.values.get(key)
    if (value === undefined) {
      value = make()
      if (this.values.size >= this.size) this.values.delete(this.values.keys().next().value!)
      this.values.set(key, value)
    }
    return value
  }
}

/** Record a loose piece from now until it lies still. */
function follow(world: RigidWorld, id: number, kind: Piece, seen?: Seen): Flight {
  const track = new Track()
  const start = world.time
  let impact = Infinity
  track.record(world)
  while (!world.get(id)!.asleep && world.time < start + 9) {
    for (const { piece, other, fresh } of world.advance(slice))
      if (fresh && piece === id && other.type === 'fixture' && other.id === 'carpet')
        impact = Math.min(impact, world.time - start)
    track.record(world)
  }
  const duration = world.time - start
  world.free()
  const at = (seconds: number) =>
    bodyOf(kind, track.piece(id, start + clamp(seconds, 0, duration))!)
  const { cargo, rotation } = at(duration)
  const landing = Object.freeze({ x: cargo[0], z: cargo[2] })
  return Object.freeze({
    landing,
    yaw: restingYaw(rotation),
    duration,
    impact: Math.min(impact, duration),
    at,
    seen,
  })
}

// A player aims for the open part of the loading lane and knows the usual roll.
// Practice throws that end against a wall or out of the lane are not offered.
const inLane = ({ x, z }: Flight['landing']) =>
  x > HIGH_X + 2.9 && x < -7.85 && z > 4.02 && z < 5.06
function thrown(toss: Toss) {
  const world = bare()
  const players = new HumanPlayers(world, { sides: ['blue'], cubes: 0, trays: [] })
  players.toss('blue', toss.seed, toss.aim)
  for (;;) {
    players.step()
    const cube = world.pieces[0]
    if (cube && cube.gate === undefined) return follow(world, cube.id, 'cube')
    world.advance(slice)
  }
}
const calls = new Recent<{ toss: Toss; flight: Flight }>(16)
/** The throw a player offers for a seed. A rail pass is aimed further along. */
function offered(seed: number, railPass: boolean) {
  return calls.get(`${seed}:${railPass}`, () => {
    for (let i = 0; ; i++) {
      const own = i ? Math.floor(draw(seed, 100 + i) * 0xffffffff) + 1 : seed
      const aim = railPass
        ? { x: -8.95 + 0.45 * draw(own, 60), z: 4.4 + 0.35 * draw(own, 61) }
        : undefined
      const toss = { seed: own, aim }
      const flight = thrown(toss)
      if (inLane(flight.landing) || i === 9) return { toss, flight }
    }
  })
}
export const tossFor = (seed = 0, railPass = false) => offered(seed, railPass).toss
/** Where that throw goes if nothing gets in its way, from the moment it leaves. */
export const throwFor = (seed = 0, railPass = false) => offered(seed, railPass).flight

const sightings = new Recent<Flight>(16)
/** Where a piece somebody has just seen will stop, if nothing else touches it. */
export function coast(seen: Seen) {
  return sightings.get(JSON.stringify(seen), () => {
    const world = bare()
    const { kind, ...state } = seen
    return follow(world, world.add(kind, state), kind, seen)
  })
}

/** Seconds the wheels run before the hand starts to move away. A piece pulled
 *  sideways while it is still on its way out misses the node. */
export const releaseHold = { cone: 0.16, cube: 0.14 }
/** Seconds to draw the hand back off the piece before the arm folds. */
export const retreat = { cone: 0, cube: 0.16 }
export type Release = {
  scored: boolean
  /** From the hand being clear until the node counts, and hits on the way. */
  duration: number
  impacts: number
  exitSpeed: number
  /** Vertical speed of the piece after the hand is clear. */
  at(seconds: number): { vy: number }
}
const rows = ['high', 'mid', 'hybrid'] as const satisfies readonly Task[]
export const taskOf = (row: number): Task => rows[row]
const fastest = Math.max(...carbon.rollers.map((r) => r.speed))
export const nominalExit = (piece: Piece, row = 0) =>
  ejectOutput(carbon, taskOf(row), piece) * fastest
/** Cubes that are let go of as in multiplayer: those off a tray, which sit further in
 *  the hand, and any for the low row, where the hand has to stay clear of it after. */
export const byHand = ({ source, piece, row }: Pick<Config, 'source' | 'piece' | 'row'>) =>
  piece === 'cube' && (source === 'high' || row === 2)
/** Speed the wheels turn at to let a piece go, where that is not the usual one. */
export const exitOf = (c: Pick<Config, 'source' | 'piece' | 'row'>) =>
  byHand(c) ? technique(carbon, taskOf(c.row) as Row, 'cube')!.eject * fastest : undefined
const releases = new Map<string, Release>()
/** Whether letting go from a pose scores, and how long after the hand has left.
 *  Every lane is alike, so one trial answers for all of them. */
export function release(
  piece: Piece,
  row: number,
  place: Pose,
  withdraw: Pose,
  speed = nominalExit(piece, row),
  /** Where the piece came from. */
  source: Config['source'] = 'floor',
): Release {
  // Work with rounded numbers, so that an answer from memory is the answer that
  // the worker, which remembers other trials, would find for itself.
  const round = (v: number, step: number) => Math.round(v / step) * step
  const joints = (q: Pose) => q.slice(0, 3).map((v) => round(v, 0.02))
  const dock = round(place[3] - GRID, 0.001)
  const pace = round(speed, 0.001)
  const key = JSON.stringify([piece, row, joints(place), joints(withdraw), dock, pace, source])
  const known = releases.get(key)
  if (known) return known
  // It has to work for every way the piece may sit.
  const grips = gripsOf({ source, piece })
  let found: Release | undefined
  for (const grip of grips) {
    const next = trial(grip)
    if (!found || !next.scored) found = next
    if (!next.scored) break
  }
  releases.set(key, found!)
  return found!

  function trial(grip: (typeof grips)[number]): Release {
    const world = bare()
    const node = row * 9 + (piece === 'cone' ? 5 : 4)
    const z = ((node % 9) - 4) * STEP
    const arm = (q: Pose) => joints(q).map((v) => v * RAD)
    const [from, to] = [arm(place), arm(withdraw)]
    const robot = world.addRobot(carbon, { x: GRID + dock, z, yaw: 0 }, from)
    const id = handOver(world, robot, piece, 0, undefined, grip)
    for (let i = 0; i < 40 && !robot.held.length; i++) world.advance(slice)
    robot.eject(pace / fastest, strokeOut(carbon, piece))
    const start = world.time
    const back = retreat[piece]
    const clear = start + releaseHold[piece] + back
    const region = nodeRegion('blue', node)
    const falling: number[] = []
    let time = Infinity,
      impacts = 0
    while (time === Infinity && world.time < start + 4) {
      const u = back ? (world.time + slice - clear + back) / back : world.time < clear ? 0 : 1
      if (u < 1) robot.follow(from.map((v, i) => v + (to[i] - v) * smooth(Math.max(0, u))))
      else robot.aim('stow')
      for (const knock of world.advance(slice))
        if (knock.fresh && knock.other.type === 'fixture') impacts++
      if (world.time > clear) falling.push(world.get(id)!.velocity[1])
      if (world.settled(region).includes(id)) time = world.time
    }
    world.free()
    const at = (seconds: number) => {
      const f = clamp(seconds / slice, 0, falling.length - 1),
        i = Math.floor(f)
      return { vy: falling[i] + ((falling[i + 1] ?? falling[i]) - falling[i]) * (f - i) }
    }
    const duration = Math.max(slice, Math.min(time, start + 4) - clear)
    return { scored: time < Infinity, duration, impacts, exitSpeed: speed, at }
  }
}
