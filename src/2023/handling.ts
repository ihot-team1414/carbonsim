// What happens to pieces while a command runs. The drive solver reports where
// the robot is, this steps the world to the same moment, and the robot gets back
// only what its wrist and its camera could tell it. Times on the field clock run
// through every stage and every delivery, so nothing has to be rebased.
import type { Body as Chassis } from '../../shared/physics'
import type { RobotSpec } from '../../shared/robot'
import { clamp, grip, RAD, thrown, type Piece, type Pose } from './kinematics'
import { windUp } from './motion'
import { framePeriod, latency, visible } from './perception'
import {
  handOver,
  PieceField,
  slice,
  type FieldSave,
  type Order,
  type Tape,
  type Wheels,
} from './pieceField'
import { bringIn, runout, supply, tipsIn, wheelsAt, type Handling } from './practice'
import { GRID } from './fieldLayout'
import { regions } from './pieces/field'
import { nodeRegion, type Alliance } from './pieces'
import { coast, covers, tossFor, throwFor, type Flight, type Seen } from './rollouts'
import { draw } from './variation'

const { abs, cos, sin, hypot, max } = Math
/** Seconds of pull on both sides of a piece before the arm may move on. Leave
 *  sooner, and a cube that lies on its side is flung out of the wheels. */
const firmBite = 0.1
/** Seconds the player needs before another throw. */
export const reloadInterval = (seed: number) => 1.35 + 0.3 * draw(seed, 89)

/** Which flight the robot expects: the one called, or one it worked out from
 *  what it saw. Plain data, so it crosses to a worker and back. */
export type Expected = { call: { seed: number; rail: boolean } } | { seen: Seen }
export const flightOf = (e: Expected): Flight =>
  'seen' in e ? coast(e.seen) : throwFor(e.call.seed, e.call.rail)
type Image = { time: number; cube?: Seen; empty?: boolean }
/** A called pass, on the field clock. The robot knows the cue and what its
 *  camera has delivered. `asked` and `id` are the player's side of it. */
export type Pass = {
  cue: number
  expected: Expected
  /** When the expected flight starts. */
  base: number
  /** Taken but not delivered yet. */
  images: Image[]
  /** Last places the cube was seen in consecutive images. */
  trail: number[][]
  sightedAt?: number
  /** Since when it has not been where it should be, or anywhere else in view. */
  missing?: number
  asked?: boolean
  id?: number
}
export type FieldMemory = {
  save: FieldSave
  /** Time since the world's last slice. */
  behind: number
  /** Field time from which the player can throw again. */
  reload: number
  pass?: Pass
  letting?: Letting
}
/** Wheels still running out after a release, and until when on the field clock. */
type Letting = { wheels: Wheels; until: number }
export type News = { type: 'moved'; flight: Flight; age: number } | { type: 'missing' }
/** What a stage did with its piece, in the stage's own seconds. */
export type PieceRecord = {
  /** Tape time at the stage's zero. */
  origin: number
  id?: number
  released?: number
  scored?: { time: number; node: number; piece: number }
  ended?: 'missed' | 'dropped' | 'fell' | 'caught'
  /** When the hand pressed down harder on a piece that would not go in. */
  press?: { from: number; to: number }
  /** Slices in which the arm was up against something solid, and how far that kept
   *  each joint from where it was sent, degrees. */
  bent?: [time: number, by: readonly number[]][]
  notes: [number, Pick<FieldMemory, 'pass' | 'reload' | 'letting'>][]
}

/** The arm where it really was: as commanded, or held back by what it ran into. */
export function resisted(q: Pose, { bent }: PieceRecord, t: number): Pose {
  if (!bent) return q
  const after = bent.find(([at]) => at >= t - 1e-9)
  if (!after || after[0] > t + slice) return q
  const before = bent[bent.indexOf(after) - 1]
  const u = clamp(1 - (after[0] - t) / slice, 0, 1)
  const near = before && after[0] - before[0] < 1.5 * slice ? before[1] : [0, 0, 0]
  const by = after[1].map((v, i) => near[i] + (v - near[i]) * u)
  return [q[0] + by[0], q[1] + by[1], q[2] + by[2], q[3], q[4]]
}
/** The arm with any extra press that a run needed, up to 3 degrees. */
export function pressed(q: Pose, { press }: PieceRecord, t: number): Pose {
  if (!press || t <= press.from) return q
  const by = max(0, Math.min(3, 15 * (t - press.from), 3 - 15 * (t - press.to)))
  return [q[0] - by, q[1], q[2], q[3], q[4]]
}

/** The pieces' side of a run. Every stage of the run shares it. */
export class Pieces {
  readonly field: PieceField
  behind: number
  reload: number
  pass?: Pass
  letting?: Letting
  /** Nothing has moved yet, so a robot may still be handed its first piece. */
  fresh: boolean
  /** Changes to the field that come with the next slice. */
  readonly add: NonNullable<Order['add']> = []
  readonly remove: number[] = []
  /** What the players should set out from now on, inner tray first. */
  trays?: readonly Piece[]
  constructor(memory?: FieldMemory, peers?: readonly RobotSpec[], seed?: number) {
    this.field = new PieceField({ from: memory?.save, peers, seed })
    this.behind = memory?.behind ?? 0
    this.reload = memory?.reload ?? 0
    this.pass = memory?.pass
    this.letting = memory?.letting
    this.fresh = !memory
  }
  get now() {
    return this.field.time + this.behind
  }
  /** Hand over the changes for the next slice. */
  changes(): Pick<Order, 'add' | 'remove' | 'trays'> {
    const { add, remove, trays } = this
    const next = {
      ...(add.length && { add: [...add] }),
      ...(remove.length && { remove: [...remove] }),
      ...(trays && { trays }),
    }
    add.length = remove.length = 0
    this.trays = undefined
    return next
  }
  /** A volunteer empties the grid for another practice round. */
  clearGrid() {
    for (const { id, holder, position } of this.field.world.pieces)
      if (holder === undefined && position[0] > GRID) this.remove.push(id)
  }
  /** Drop a partner's piece onto the node it was seen to deliver to. */
  deliver(node: number, kind: Piece) {
    const { center, half } = nodeVolume('blue', node)
    const height = kind === 'cone' ? center[1] + 0.12 : center[1] - half[1] + 0.3
    const position: [number, number, number] = [center[0], height, center[2]]
    // Something else may have come to rest there. Two pieces cannot share it.
    const taken = this.field.world.pieces.some(
      ({ position: [x, y, z] }) =>
        hypot(x - position[0], z - position[2]) < 0.2 && abs(y - position[1]) < 0.35,
    )
    if (!taken) this.add.push({ kind, position })
  }
}
/** Everything needed to carry on from some moment of a recorded stage. */
export function memoryAt(tape: Tape, piece: PieceRecord, t: number): FieldMemory {
  const time = piece.origin + t
  const field = PieceField.at(tape, time)
  const save = field.save()
  field.free()
  const note = piece.notes.findLast(([at]) => at <= t + 1e-9)?.[1]
  return { save, behind: max(0, time - save.time), reload: 0, ...note }
}

/** `counts` is false when a piece stopped counting. */
export type Landing = { time: number; node: number; piece: number; kind: Piece; counts: boolean }
/** What the field scored, and took back, up to some time in a solved run. */
export function landings(
  p: { pieces?: { tape: Tape; piece: PieceRecord } },
  to: number,
): Landing[] {
  if (!p.pieces) return []
  const { tape, piece } = p.pieces
  return tape.events
    .filter((e) => e.node !== undefined && e.time - piece.origin <= to + 1e-9)
    .map(({ type, node, time, piece: id, kind }) => ({
      // A run ends as its piece comes to rest. Rounding must not put that after.
      time: Math.min(time - piece.origin, to),
      node: node!,
      piece: id,
      kind,
      counts: type === 'scored',
    }))
}

/** What the robot knew about its called cube at some moment of a solved run. */
export function passAt(p: { pieces?: { piece: PieceRecord } }, t: number) {
  const piece = p.pieces?.piece
  const pass = piece?.notes.findLast(([at]) => at <= t + 1e-9)?.[1].pass
  if (!piece || !pass) return
  const seen = 'seen' in pass.expected ? flightOf(pass.expected) : undefined
  return {
    age: piece.origin + t - pass.base,
    /** Its last sighting, and the flight worked out from that. */
    seen: seen && { time: pass.base - piece.origin, flight: seen },
    missing: pass.missing !== undefined,
  }
}

/** A piece between the wheels loads more than one pair of them. */
const gripped = (rollers: readonly number[]) => rollers.filter((load) => load > 4).length > 2

type Instant = { t: number; own: Chassis; q: Pose; progress: number; peers: readonly Chassis[] }
const nodeVolume = (side: Alliance, node: number) => {
  const { volume } = regions.find((r) => r.id === nodeRegion(side, node))!
  if (volume.shape.type !== 'box') throw Error('Nodes are boxes')
  return { center: volume.at!, half: volume.shape.half }
}
const near = (a: number[], b: number[]) =>
  hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < grip('cube')

export class Handler {
  readonly record: PieceRecord
  private readonly field: PieceField
  private readonly notes: PieceRecord['notes'] = []
  private last?: Instant
  private tick?: number
  private events: number
  private readonly kind: Piece
  private readonly first: Order
  private readonly started: number
  /** Set when the camera has shown something the plan did not allow for. */
  news?: News

  constructor(
    private readonly match: Pieces,
    private readonly p: Handling,
    from: number,
  ) {
    const { field } = match
    const { c, req } = p
    this.field = field
    this.kind = c.piece
    this.events = field.tape.events.length
    const origin = match.now - from
    this.record = { origin, notes: this.notes }
    this.first = { own: { x: 0, z: 0, yaw: 0 }, q: [0, 0, 0, 0, 0], wheels: 'stop', peers: [] }
    const swap = c.source === 'high' && c.pickupVariant === 'otherShelf'
    const trays: Piece[] = swap ? ['cube', 'cone'] : ['cone', 'cube']
    const offered = field.players.state.sides[0].trays.map((tray) => tray.offer)
    if (offered.length && trays.some((kind, i) => kind !== offered[i])) this.first.trays = trays
    // Nothing has happened on this field yet, but the command may begin loaded.
    if (match.fresh && (req.mode === 'score' || p.robot(from).held)) this.load(from)
    else if (c.source === 'floor') this.standing()
    // Another pickup leaves an earlier pass behind on the carpet.
    if (!thrown(c) || req.mode === 'score' || !p.incoming) match.pass = undefined
    else this.call(origin)
    this.started = field.tape.orders.length
    const carried = () =>
      req.mode === 'score'
        ? field.robot.gripping.find(({ rollers }) => gripped(rollers))
        : undefined
    this.record.id =
      p.follow ?? match.pass?.id ?? this.record.id ?? field.held?.id ?? carried()?.piece
    match.fresh = false
    this.note(from)
  }

  /** A robot that starts with a piece has had it since before the clock began. */
  private load(from: number) {
    const { field, p } = this
    if (field.held) return
    bringIn(field, p, from)
    this.record.origin = this.match.now - from
    field.restart()
  }
  // A practice piece is set out again once the last one has gone.
  private standing() {
    const { c } = this.p
    this.record.id = this.waiting()
    if (this.record.id === undefined) this.first.add = [supply(c)!]
  }
  /** The piece that lies where the command expects one, if there is one. */
  private waiting() {
    const { field, p } = this
    const known = p.c.loose?.id
    if (known !== undefined && field.world.get(known)) return known
    const [x, y, z] = supply(p.c)!.position!
    return field.world.pieces.find(
      ({ kind, position }) =>
        kind === this.kind && hypot(position[0] - x, position[1] - y, position[2] - z) < 0.05,
    )?.id
  }
  private call(origin: number) {
    const { c, req, feedStart } = this.p
    const seed = req.throwSeed ?? c.seed ?? 0
    const expected = { call: { seed, rail: c.pickupVariant === 'railPass' } }
    const cue = origin + feedStart
    const { pass } = this.match
    // A robot that is only looking has not called for another one.
    if (pass && !Number.isFinite(feedStart)) return
    // Nor has one that changed its mind about something else during the wind-up.
    const same = pass?.asked && (req.winding || abs(pass.cue - cue) < 1e-6)
    if (pass && (req.throwElapsed !== undefined || same)) return
    this.match.pass = { cue, expected, base: cue, images: [], trail: [] }
  }
  private note(t: number) {
    const { pass, reload, letting } = this.match
    this.notes.push([t, { pass, reload, letting }])
  }

  /** The wheels have it and it no longer moves in them. */
  get holding() {
    return this.field.held?.kind === this.kind
  }
  /** The wheels have pulled a piece in between them. Their currents show it: a
   *  piece that is only resting against the lower pair leaves the upper idle. */
  get bitten() {
    return this.holding || this.bite > firmBite
  }
  private bite = 0
  /** Lean on the piece until the wheels bite. */
  press(now: number) {
    this.record.press ??= { from: now, to: Infinity }
  }

  /** Bring the world up to the drive solver. Returns how far an arm against
   *  something solid held the chassis back. */
  advance(now: Instant, cone?: Order['cone']) {
    const { field, record, p } = this
    const last = this.last ?? now
    let shove: typeof field.robot.shove
    for (;;) {
      const due = field.time + slice - record.origin
      if (due > now.t + 1e-9) break
      const u = now.t - last.t > 1e-9 ? clamp((due - last.t) / (now.t - last.t), 0, 1) : 1
      const mix = (a: number, b: number) => (u > 1 - 1e-6 ? b : a + (b - a) * u)
      const pose = (a: Chassis, b: Chassis) => {
        const turn = Math.atan2(sin(b.yaw - a.yaw), cos(b.yaw - a.yaw))
        return { x: mix(a.x, b.x), z: mix(a.z, b.z), yaw: u > 1 - 1e-6 ? b.yaw : a.yaw + turn * u }
      }
      const { toss, ...rest } = this.player(field.time, now)
      const first = field.tape.orders.length === this.started ? this.first : undefined
      if (first?.add) this.match.add.unshift(...first.add)
      const q = now.q.map((v, i) => mix(last.q[i], v)) as Pose
      field.step({
        ...first,
        ...this.match.changes(),
        own: pose(last.own, now.own),
        q,
        wheels: this.wheels(mix(last.progress, now.progress), due),
        peers: now.peers.map((b, i) => pose(last.peers[i] ?? b, b)),
        ...(toss && { toss }),
        ...(cone && !this.holding && { cone }),
        ...rest,
      })
      const { robot } = field
      const by = robot.joints.map((v, i) => v / RAD - q[i])
      if (by.some((v) => abs(v) > 0.01)) (record.bent ??= []).push([due, by])
      shove = robot.shove ?? shove
      if (first?.add) record.id ??= this.waiting()
      const between = field.robot.gripping.some(({ rollers }) => gripped(rollers))
      this.bite = between ? this.bite + slice : 0
      const { press } = record
      if (press?.to === Infinity && this.bitten) press.to = due
      this.notice()
    }
    this.match.behind = now.t + record.origin - field.time
    this.last = now
    return shove
  }
  // A robot that has just let go keeps its wheels turning, even into the next
  // drive. Stopped wheels would take hold of the piece again.
  private wheels(progress: number, t: number): Wheels {
    const { match, field } = this
    const wanted = wheelsAt(this.p, progress)
    if (typeof wanted === 'object') {
      match.letting = { wheels: wanted, until: field.time + runout }
      this.note(t)
    }
    if (wanted !== 'stop' || !match.letting || field.time > match.letting.until) return wanted
    return match.letting.wheels
  }

  // The player sees the opening in front of them, and nobody else's plans.
  private player(time: number, now: Instant): Pick<Order, 'toss'> {
    const { match, field } = this
    const { pass } = match
    if (!pass || pass.asked || !('call' in pass.expected)) return {}
    if (time + windUp < pass.cue - 1e-6 || time + windUp < match.reload - 1e-6) return {}
    const { seed, rail } = pass.expected.call
    const { cargo } = flightOf(pass.expected).at(0)
    const blocked = [now.own, ...now.peers].some((b, i) =>
      covers(b, field.world.robots[i].spec.half, cargo),
    )
    // They have the cube in hand, and throw it as soon as the way is clear.
    if (blocked) return {}
    match.pass = { ...pass, asked: true }
    return { toss: tossFor(seed, rail) }
  }

  // Read what the last slice changed.
  private notice() {
    const { field, record, match, kind } = this
    const { events } = field.tape
    const t = field.time - record.origin
    for (; this.events < events.length; this.events++) {
      const e = events[this.events]
      if (e.type === 'released' && e.kind === kind) {
        const { pass } = match
        if (pass?.asked && pass.id === undefined && kind === 'cube') {
          match.pass = { ...pass, id: e.piece }
          const seed = 'call' in pass.expected ? pass.expected.call.seed : 0
          match.reload = field.time + reloadInterval(seed)
          record.id = e.piece
          record.released = e.time - record.origin
          this.note(t)
        } else if (tipsIn(this.p.c) && !this.holding) {
          record.id = e.piece
          record.released = e.time - record.origin
        }
      }
      if (e.type === 'held' && e.kind === kind) {
        record.id = e.piece
        // From here on the wrist knows more than the camera.
        if (match.pass) {
          match.pass = undefined
          this.note(t)
        }
      }
      if (e.type === 'scored' && e.piece === record.id)
        record.scored = { time: t, node: e.node!, piece: e.piece }
      if (e.type === 'lost' && e.piece === record.id) record.scored = undefined
    }
    const piece = record.id === undefined ? undefined : field.world.get(record.id)
    const slow = !piece || hypot(...piece.velocity) + 0.1 * hypot(...piece.spin) < 0.03
    this.still = slow ? this.still + slice : 0
    record.id ??= tipsIn(this.p.c) ? field.world.waiting('blue chute') : undefined
    if (record.id === undefined && this.p.c.source === 'high') {
      const tray = field.players.state.sides[0].trays.find((s) => s.kind === kind)
      record.id = tray?.piece
    }
  }
  /** Everything about the piece is over: it lies still, scored or not. One that
   *  leans on a bumper never quite goes to sleep. */
  get atRest() {
    const { id } = this.record
    const piece = id === undefined ? undefined : this.field.world.get(id)
    return !piece || ((piece.asleep || this.still > 0.4) && piece.holder === undefined)
  }
  private still = 0
  /** At rest in a node, whether or not it counts yet. It does not count while our
   *  own bumper still touches it. */
  inPlace(node: number) {
    const { id } = this.record
    const piece = id === undefined ? undefined : this.field.world.get(id)
    if (!piece || !this.atRest) return false
    const { center, half } = nodeVolume('blue', node)
    return piece.position.every((v, i) => abs(v - center[i]) < half[i])
  }

  /** Look for a called cube. `clock` is the camera's own time. `there` says that
   *  the robot has come as far as it can without seeing it. */
  watch(now: number, clock: number, own: Chassis, peers: readonly Chassis[], there: boolean) {
    const { match } = this
    if (!match.pass || !thrown(this.p.c) || this.holding) return
    const time = now + this.record.origin
    const tick = Math.floor(clock / framePeriod + 1e-9)
    if (this.tick !== undefined && tick > this.tick && time > match.pass.cue + 0.02)
      this.expose(time, own, peers)
    this.tick = tick
    const ready = match.pass.images.filter((i) => i.time + latency <= time + 1e-9)
    for (const image of ready) {
      match.pass = { ...match.pass, images: match.pass.images.filter((i) => i !== image) }
      this.look(image)
      this.note(now)
      if (this.news) return
    }
    // The player may only be waiting for a robot to clear the opening, so keep
    // coming. Call again if there is still nothing to see from close by.
    const { missing } = match.pass
    if (missing !== undefined && there && time - missing > 1) this.news = { type: 'missing' }
  }
  private expose(time: number, own: Chassis, peers: readonly Chassis[]) {
    const { match, field } = this
    const pass = match.pass!
    const view = { own, peers: [...peers] }
    const sees = ([x, , z]: readonly number[]) =>
      visible(view, { x, z }, hypot(x - own.x, z - own.z))
    const cube = pass.id === undefined ? undefined : field.world.get(pass.id)
    const spot = flightOf(pass.expected).at(time - pass.base).cargo
    const image: Image = { time }
    const there = !!cube && near(middle(spot), [...cube.position])
    // Half of a cube shows that it is still there, even if its middle is hidden.
    if (cube && cube.holder === undefined && (sees(cube.position) || (there && sees(spot)))) {
      const { position, rotation, velocity, spin } = cube
      image.cube = { kind: 'cube', position, rotation, velocity, spin }
    }
    if (sees(spot)) image.empty = !image.cube || !there
    match.pass = { ...pass, images: [...pass.images, image] }
    this.note(time - this.record.origin)
  }
  private look({ time, cube, empty }: Image) {
    const { match } = this
    const pass = match.pass!
    if (!cube) {
      // Only an empty spot in plain view says anything. A robot in the way does not.
      if (empty) match.pass = { ...pass, trail: [], missing: pass.missing ?? time }
      else match.pass = { ...pass, trail: [] }
      return
    }
    const here = [...cube.position]
    const expected = middle(flightOf(pass.expected).at(time - pass.base).cargo)
    const trail = [here, ...pass.trail].slice(0, 3)
    const followed = trail.length === 3 && near(trail[0], trail[1]) && near(trail[1], trail[2])
    const missing = pass.missing !== undefined
    if (near(here, expected) && !missing) {
      match.pass = { ...pass, trail, sightedAt: pass.sightedAt ?? time + latency }
      return
    }
    // Some cube is in view, but the place ours should be is hidden. It could be
    // another one, unless it has been in sight all along.
    if (!empty && !missing && !followed) {
      match.pass = { ...pass, trail }
      return
    }
    const seen: Expected = { seen: cube }
    const flight = flightOf(seen),
      before = flightOf(pass.expected)
    match.pass = {
      ...pass,
      trail,
      expected: seen,
      base: time,
      missing: undefined,
      sightedAt: pass.sightedAt ?? time + latency,
    }
    const moved = hypot(flight.landing.x - before.landing.x, flight.landing.z - before.landing.z)
    if (moved > 0.03 || missing) this.news = { type: 'moved', flight, age: latency }
  }
}
const middle = ([x, y, z]: number[]) => [x, y + grip('cube'), z]
