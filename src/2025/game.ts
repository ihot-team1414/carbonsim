import { DriveWorld, stop, swerve, type Twist } from '../../shared/physics'
import { DelayedCenters, nextSeed, Perception, STEP_SECONDS as dt } from '../../shared/sim'
import { atollDrive, atollLimits, bumperMaterial, bumperRebound } from './drivetrain'
import { design, inch, poses, type PoseName } from './design'
import {
  CAGES,
  FIELD,
  LENGTH,
  STATIONS,
  WIDTH,
  heading,
  inBargeZone,
  openCarpet,
  other,
  place,
  reach,
  sign,
  START_LINE,
  tape,
  type Alliance,
  type Level,
  type XZ,
} from './field'
import { wrap } from './navigation'
import { chuteRun, Dice, Pieces, type Footprint } from './pieces'
import { partners, Peer, rivals, type PeerWorld } from './peers'
import { jobKey, Pilot, type PolicyOptions, type View } from './policy'
import { Referee, SwingingCages, type Entry } from './referee'
import { Atoll, idle, type Command } from './robot'
import {
  enabled,
  MATCH_SECONDS,
  NET_POINTS,
  phaseAt,
  PROCESSOR,
  Tally,
  AUTO_SECONDS,
  HORN,
  TELEOP_START,
} from './rules'

const { abs, cos, hypot, max, min } = Math

export type Mode2025 = 'auto' | 'manual'
export type GameOptions = {
  seed?: number
  side?: Alliance
  traffic?: boolean
  mode?: Mode2025
  policy?: PolicyOptions
  /** `stock` keeps two Coral on the carpet at each bay. `call` drops one tube
   * only after 1414 turns toward that bay. */
  feed?: 'stock' | 'call'
}
/** One completed 1414 action. `seconds` runs from the previous action. */
export type Action = {
  kind: 'coral' | 'net' | 'processor' | 'climb'
  time: number
  seconds: number
  points: number
  label: string
  made: boolean
  /** Whether the Coral was still moving when the rollers took it. */
  source?: 'preload' | 'rolling' | 'resting'
}
export type Event = { time: number; side: Alliance; points: number; label: string; by?: string }

// Estimated accuracy of the opposing human player from the Processor Area.
const throwAccuracy = 0.45,
  throwDelay = 4.5

// Human players for 1414. Each bay keeps up to two loose Coral on the carpet,
// so the robot can take one without stopping. Rate, push, aim and tube angle
// vary with every drop. These are estimates.
class Feeder {
  private readonly wait: number[]
  constructor(
    private readonly side: Alliance,
    private readonly dice: Dice,
    private readonly mode: 'stock' | 'call',
  ) {
    this.wait = [dice.range(0.3, 0.8), dice.range(0.3, 0.8)]
  }
  step(pieces: Pieces, bodies: readonly Footprint[], robot: Atoll, bound?: number) {
    for (const bay of [0, 1] as const) {
      const s = STATIONS[this.side][bay]
      const spot = (p: XZ) => {
        const dx = p.x - s.center.x,
          dz = p.z - s.center.z
        return {
          out: dx * s.inward.x + dz * s.inward.z,
          along: dx * s.along.x + dz * s.along.z,
        }
      }
      const loose = pieces.coral.filter((c) => {
        if (c.lane) return c.side === this.side && c.lane.bay === bay
        if (c.state !== 'floor' && c.state !== 'flight') return false
        const { out, along } = spot(c)
        return out < 2.1 && abs(along) < 1.7
      })
      const called = this.mode === 'stock' || bound === bay
      if (loose.length >= (this.mode === 'stock' ? 2 : 1) || !called) continue
      this.wait[bay] -= dt
      if (this.wait[bay] > 0) continue
      // Drop where no robot stands in the way, away from the last tube.
      const lanes = [-0.6, -0.2, 0.2, 0.6]
        .map((along) => {
          const land = {
            x: s.center.x + s.inward.x * 0.75 + s.along.x * along,
            z: s.center.z + s.inward.z * 0.75 + s.along.z * along,
          }
          const robots = Math.min(
            ...bodies.map((b) =>
              b === robot.body && !robot.coral ? 9 : hypot(b.x - land.x, b.z - land.z),
            ),
          )
          const tubes = Math.min(3, ...loose.map((c) => hypot(c.x - land.x, c.z - land.z)))
          return { along, robots, score: tubes + this.dice.range(0, 0.3) }
        })
        .filter((l) => l.robots > 0.85)
        .sort((a, b) => b.score - a.score)
      if (!lanes.length) {
        this.wait[bay] = 0.25
        continue
      }
      this.wait[bay] = 0.9 + 0.5 * Math.exp(this.dice.normal(0.5))
      pieces.feed(
        this.side,
        bay,
        lanes[0].along + this.dice.normal(0.05),
        this.dice.normal(0.14),
        chuteRun * this.dice.range(0.7, 1.25),
      )
    }
  }
}

export class Game2025 {
  readonly seed: number
  readonly side: Alliance
  readonly traffic: boolean
  readonly options: GameOptions
  readonly pieces: Pieces
  readonly robot: Atoll
  readonly peers: Peer[] = []
  readonly pilot: Pilot
  readonly tallies: Record<Alliance, Tally>
  readonly referee: Referee
  readonly cages = new SwingingCages()
  readonly actions: Action[] = []
  readonly events: Event[] = []
  readonly modules = [0, 1, 2, 3].map(() => ({ angle: 0, speed: 0, roll: 0 }))
  mode: Mode2025
  time = 0
  /** Coral that 1414 scored, by level. */
  readonly own: Record<Level, number> = { L1: 0, L2: 0, L3: 0, L4: 0 }
  ownPoints = 0
  collisions = 0
  driven = 0
  private readonly world: DriveWorld
  private readonly sightings = new DelayedCenters({ latency: 0.07 })
  private readonly tracker: Perception
  private readonly feeder: Feeder
  private readonly dice: Dice
  private ticks = 0
  private accrued = 0
  private lastAction = 0
  private source: Action['source'] = 'preload'
  private pending = new Map<number, { entry: Action; aim: PoseName }>()

  constructor(options: GameOptions = {}) {
    this.options = options
    this.seed = options.seed ?? 1414
    this.side = options.side ?? 'blue'
    this.traffic = options.traffic ?? true
    this.mode = options.mode ?? 'auto'
    this.dice = new Dice(this.seed ^ 0x2c1b)
    this.pieces = new Pieces(this.seed)
    this.tallies = { blue: new Tally('blue'), red: new Tally('red') }
    this.referee = new Referee(this.tallies)
    this.tracker = new Perception(this.seed)
    this.feeder = new Feeder(this.side, new Dice(this.seed ^ 0xfeed), options.feed ?? 'stock')
    // Start on the line, tool side toward the nearest face with open L4.
    const spot = place(this.side, 0, WIDTH / 2 + startZ + this.dice.normal(0.01))
    this.robot = new Atoll(
      this.side,
      {
        x: START_LINE[this.side] - sign(this.side) * 0.05,
        z: spot.z,
        yaw: heading(this.side, startYaw) + this.dice.normal(0.006),
      },
      this.seed,
    )
    this.robot.preload(this.pieces.preload(this.side, 0))
    this.pilot = new Pilot(this.side, options.policy)
    this.world = new DriveWorld(FIELD, atollLimits, atollDrive, {
      rebound: bumperRebound,
      material: bumperMaterial,
      clear: openCarpet,
    })
    if (this.traffic) {
      const crew = [
        ...partners.map((spec) => ({ spec, side: this.side })),
        ...rivals.map((spec) => ({ spec, side: other(this.side) })),
      ]
      // About half of the opponents send their third robot to defend.
      const defends = this.dice.next() < 0.5
      crew.forEach(({ spec, side }, i) => {
        const p = place(side, 0, WIDTH / 2 + spec.start)
        const peer = new Peer(
          side,
          i + 1,
          spec.name === 'R3' ? { ...spec, defend: defends } : spec,
          this.seed,
          { x: START_LINE[side] - sign(side) * 0.05, z: p.z, yaw: heading(side, Math.PI) },
        )
        const c = this.pieces.preload(side, i + 1)
        peer.coral = c
        this.peers.push(peer)
        this.world.setDrive(peer.body, peer.profile)
      })
    }
    this.observe()
  }
  nextMatch() {
    return new Game2025({ ...this.options, seed: nextSeed(this.seed || 1), mode: this.mode })
  }
  get phase() {
    return phaseAt(this.time)
  }
  get tally() {
    return this.tallies[this.side]
  }
  get away() {
    return this.traffic ? this.tallies[other(this.side)] : undefined
  }
  get liveDrive() {
    return this.mode === 'manual' && (!this.traffic || this.time >= TELEOP_START)
  }
  get estimate() {
    return this.tracker.snapshot(this.time)
  }
  get entries(): Entry[] {
    return [
      {
        body: this.robot.body,
        side: this.side,
        name: '1414',
        cage: this.robot.climbing !== 'no',
      },
      ...this.peers.map((p) => ({
        body: p.body,
        side: p.side,
        name: p.spec.name,
        cage: p.climb > 0,
      })),
    ]
  }
  get names() {
    return ['1414', ...this.peers.map((p) => p.spec.name)]
  }

  private observe() {
    const b = this.robot.body
    this.sightings.record(
      this.time,
      this.pieces.coral.map((c) =>
        (c.state === 'floor' || (c.state === 'flight' && c.y < 0.35)) &&
        !c.upright &&
        abs(c.dir.y) < 0.3 &&
        hypot(c.x - b.x, c.z - b.z) < 6.5
          ? c
          : undefined,
      ),
    )
    if (this.peers.length)
      this.tracker.record(this.time, { own: b, peers: this.peers.map((p) => p.body) })
  }
  // Two delivered exposures give a velocity. Positions are measured relative to
  // the robot, so they share the error of its pose estimate.
  private loose() {
    const frame = this.sightings.snapshot(this.time)
    if (!frame) return []
    if (frame.time > this.seenAt) {
      const gap = frame.time - this.seenAt
      const next = new Map<number, XZ & { vx: number; vz: number }>()
      frame.centers.forEach((p, id) => {
        if (!p) return
        const q = this.tracked.get(id)
        const fresh = q && gap < 0.3
        next.set(id, {
          ...p,
          vx: fresh ? 0.5 * q.vx + (0.5 * (p.x - q.x)) / gap : 0,
          vz: fresh ? 0.5 * q.vz + (0.5 * (p.z - q.z)) / gap : 0,
        })
      })
      this.tracked = next
      this.seenAt = frame.time
    }
    const b = this.robot.body,
      e = this.robot.estimate()
    const c = cos(e.yaw - b.yaw),
      s = Math.sin(e.yaw - b.yaw)
    return [...this.tracked].flatMap(([id, p]) => {
      const coral = this.pieces.coral[id]
      if (coral.state !== 'floor' && coral.state !== 'flight') return []
      const dx = p.x - b.x,
        dz = p.z - b.z
      return [
        {
          id,
          x: e.x + dx * c - dz * s,
          z: e.z + dx * s + dz * c,
          vx: p.vx,
          vz: p.vz,
          yaw: Math.atan2(coral.dir.z, coral.dir.x) + e.yaw - b.yaw,
          age: this.time - frame.time,
        },
      ]
    })
  }
  private claims() {
    const branches = new Set<number>(),
      bays = new Set<string>(),
      cages = new Set<number>()
    const docks: XZ[] = []
    for (const p of this.peers) {
      if (p.side !== this.side) continue
      if (p.branch !== undefined) branches.add(p.branch)
      if (p.bay) bays.add(p.bay)
      if (p.dock) docks.push(p.dock)
      cages.add(p.spec.cage)
    }
    return { branches, bays, cages, docks }
  }
  /** What the pilot, or a driver's assist, may know right now. */
  view(): View {
    const { robot, pieces, side } = this
    const b = robot.body
    const stage = robot.coral?.stage
    return {
      time: this.time,
      pose: robot.estimate(),
      vx: b.vx,
      vz: b.vz,
      omega: b.omega,
      lift: robot.lift.pose,
      liftAt: (goal) => robot.lift.at(goal),
      liftEta: (goal) => robot.lift.eta(goal),
      intake: robot.intake.q,
      coral: !stage
        ? 'none'
        : stage === 'slot'
          ? 'ready'
          : stage === 'exit'
            ? 'leaving'
            : 'loading',
      algae: !!robot.algae,
      hooks: robot.hooks.q,
      branch: robot.sight,
      climbing: robot.climbing,
      open: (branch) => pieces.open(side, branch),
      occupied: pieces.occupied[side],
      staged: (face) => !!pieces.faceAlgae(side, face),
      floor: this.loose(),
      peers: this.peers.length ? this.estimate.tracks : [],
      claims: this.claims(),
      counts: {
        L1: this.tally.count('L1'),
        L2: this.tally.count('L2'),
        L3: this.tally.count('L3'),
        L4: this.tally.count('L4'),
      },
      processed: { ours: this.tally.processor, theirs: this.away?.processor ?? 0 },
      supply: pieces.supply[side],
      releases: robot.releases.length,
      rivalThrow: this.traffic ? throwAccuracy : 0,
    }
  }

  step(seconds: number, input?: Command) {
    if (!Number.isFinite(seconds) || seconds <= 0) return
    this.accrued += seconds
    while (this.accrued + 1e-10 >= dt && this.phase !== 'done') {
      this.accrued -= dt
      this.tick(input)
    }
  }
  private tick(input?: Command) {
    const { robot, pieces } = this
    const active = enabled(this.time)
    const manual = this.liveDrive
    if (this.ticks % 9 === 0) this.observe()
    if (manual) robot.command = input ?? idle
    else if (this.ticks % 3 === 0) robot.command = this.pilot.decide(this.view())

    const bodies: Footprint[] = [robot.body, ...this.peers.map((p) => p.body)]
    if (this.ticks % 3 === 0) {
      for (const p of this.peers) {
        const branches = new Set<number>(),
          bays = new Set<string>(),
          docks: XZ[] = []
        for (const q of this.peers)
          if (q !== p && q.side === p.side) {
            if (q.branch !== undefined) branches.add(q.branch)
            if (q.bay) bays.add(q.bay)
            if (q.dock) docks.push(q.dock)
          }
        if (p.side === this.side) {
          const j = this.pilot.job
          if (!manual && (j.kind === 'score' || j.kind === 'trough' || j.kind === 'algae'))
            docks.push(this.pilot.target(j, this.view()))
          if (!manual && j.kind === 'score') branches.add(j.branch)
          if (!manual && j.kind === 'feed') bays.add(j.bay + ':-').add(j.bay + ':+')
        }
        const w: PeerWorld = {
          time: this.time,
          pieces,
          bodies,
          claimed: { branches, bays, docks },
          quarry: robot.body,
          reserved:
            p.side === this.side && this.pilot.job.kind === 'climb'
              ? CAGES[this.side][this.pilot.job.cage]
              : undefined,
        }
        p.decide(w, dt * 3, active)
      }
    }

    // Drive. Hanging robots leave the carpet and the contact solver.
    const moving: { body: Footprint; request: Twist; index: number }[] = []
    if (robot.climbing === 'no')
      moving.push({ body: robot.body, request: active ? robot.command : stop, index: 0 })
    this.peers.forEach((p, i) => {
      if (!p.climb) moving.push({ body: p.body, request: p.request, index: i + 1 })
    })
    this.world.setDrive(robot.body, { drive: atollDrive, limits: robot.pace(dt) })
    const entries = this.entries
    const before = { x: robot.body.x, z: robot.body.z }
    this.world.step(
      moving.map((m) => m.body),
      moving.map((m) => m.request),
      dt,
      (i, j, hit) => {
        const a = moving[i].index,
          b = moving[j].index
        if ((a === 0 || b === 0) && hit.impulse > 12) this.collisions++
        this.referee.contact(this.time, entries[a], entries[b])
      },
    )
    this.driven += hypot(robot.body.x - before.x, robot.body.z - before.z)
    this.steer(active)

    const ownCages = this.cages.at[this.side]
    robot.advance(dt, pieces, active, ownCages)
    const held = new Set<XZ>()
    if (robot.climbing !== 'no') held.add(this.nearestCage(robot.body))
    this.cages.step(
      dt,
      moving.map((m) => m.body),
      held,
    )
    if (active) this.feeder.step(pieces, bodies, robot, this.bound())
    for (const p of this.peers) p.advance(dt, pieces, active)
    pieces.step(dt, bodies)
    this.throws()
    this.time += dt
    this.ticks++
    for (const edge of [AUTO_SECONDS, TELEOP_START, HORN, MATCH_SECONDS])
      if (abs(this.time - edge) < 1e-6) this.time = edge
    this.settle(entries)
    this.record()
  }
  // The bay that an empty 1414 is heading for, as the drivers would call it.
  private bound() {
    const { robot, side } = this
    if (robot.coral) return
    const { job } = this.pilot
    if (job.kind === 'feed') return job.bay
    if (job.kind !== 'floor') return
    const b = robot.body
    const [near, far] = STATIONS[side].map((s) => hypot(s.center.x - b.x, s.center.z - b.z))
    return near < far ? 0 : 1
  }
  nearestCage(p: XZ) {
    return this.cages.at[this.side].reduce((a, c) => (abs(c.z - p.z) < abs(a.z - p.z) ? c : a))
  }

  // Module readings for the display and for exports.
  private steer(active: boolean) {
    const b = this.robot.body
    if (this.robot.climbing !== 'no') return
    const still = hypot(b.vx, b.vz) < 0.02 && abs(b.omega) < 0.05
    const next = swerve(b, b.yaw, 0, 0, b.mass, 0, atollDrive)
    // Shared module order is rear left, rear right, front left, front right.
    ;[2, 3, 0, 1].forEach((from, i) => {
      const m = this.modules[i]
      const w = next[from]
      if (still || !active) {
        m.speed = still ? 0 : m.speed
        if (still) return
      }
      let error = wrap(w.angle - m.angle),
        flip = 1
      if (abs(error) > Math.PI / 2) {
        error = wrap(error + Math.PI)
        flip = -1
      }
      const rate = 14 * dt * (Math.PI / 2)
      m.angle += Math.max(-rate, Math.min(rate, error))
      m.speed = flip * w.speed * cos(error)
      m.roll += (m.speed / 0.0508) * dt
    })
  }

  private throws() {
    for (const a of this.pieces.algae) {
      if (a.state !== 'player') continue
      a.clock += dt
      const side = a.side
      if (!this.traffic && side !== this.side) continue
      if (a.clock < throwDelay || this.time < TELEOP_START || this.time > HORN) continue
      this.pieces.toss(a, this.dice.next() < throwAccuracy)
    }
  }

  private settle(entries: Entry[]) {
    const { robot, tallies, time } = this
    this.referee.control(
      time,
      entries[0],
      robot.controlled.coral,
      robot.controlled.algae,
      robot.reach,
    )
    this.referee.cages(time, entries, this.cages.at)
    if (this.ticks % 18 === 0) this.referee.defenders(time, entries)
    // Leave: bumpers clear of the starting line at the end of Auto.
    if (abs(time - AUTO_SECONDS) < dt / 2)
      entries.forEach((e, i) => {
        const clear = abs(e.body.x - START_LINE[e.side]) - reach(e.body) > tape / 2
        if (clear) tallies[e.side].leaves.add(e.side === this.side ? i : i - 3)
      })
    if (time >= MATCH_SECONDS) {
      entries.forEach((e, i) => {
        const slot = e.side === this.side ? i : i - 3
        const peer = i ? this.peers[i - 1] : undefined
        const hung = peer
          ? peer.climb >= 1
          : robot.climbing === 'hung' && (robot.hang?.clearance ?? -1) > 0.2 * inch
        tallies[e.side].barge[slot] = hung ? 'deep' : inBargeZone(e.side, e.body) ? 'park' : 'none'
        if (peer) peer.barge = tallies[e.side].barge[slot]
      })
      const made = tallies[this.side].barge[0]
      if (made === 'deep')
        this.finish({ kind: 'climb', points: 12, label: 'Deep climb', made: true })
      else if (made === 'park')
        this.finish({ kind: 'climb', points: 2, label: 'Park', made: false })
    }
    tallies.blue.coop = tallies.red.coop = tallies.blue.processor >= 2 && tallies.red.processor >= 2
  }

  private finish(a: Omit<Action, 'time' | 'seconds'>) {
    const entry: Action = { ...a, time: this.time, seconds: this.time - this.lastAction }
    this.lastAction = this.time
    this.actions.push(entry)
    this.ownPoints += a.points
    return entry
  }
  private record() {
    const { robot, pieces } = this
    if (robot.coral?.stage === 'intake') this.source = robot.coral.rolling ? 'rolling' : 'resting'
    // A release closes the action now. Points arrive when the piece settles.
    for (const r of robot.releases.slice(this.seen)) {
      this.seen++
      const kind =
        r.what === 'coral'
          ? 'coral'
          : robot.lift.arm.q > poses.processor.arm + 0.8
            ? 'net'
            : 'processor'
      const entry = this.finish({
        kind,
        points: 0,
        label: r.what === 'coral' ? 'Coral' : kind === 'net' ? 'Net shot' : 'Processor',
        made: false,
        source: r.what === 'coral' ? this.source : undefined,
      })
      this.pending.set(r.what === 'coral' ? r.piece : -1 - r.piece, { entry, aim: r.aim })
    }
    for (const s of pieces.scores.splice(0)) {
      const tally = this.tallies[s.side]
      let points: number,
        label: string,
        id = NaN
      if (s.kind === 'coral') {
        points = tally.addCoral(s.level, this.time)
        label = s.level
        id = s.coral.id
        if (s.by === 0 && s.side === this.side) this.own[s.level]++
      } else {
        points = s.kind === 'net' ? NET_POINTS : PROCESSOR
        tally[s.kind]++
        label = s.kind === 'net' ? 'Net' : 'Processor'
        id = -1 - s.algae.id
      }
      const waiting = this.pending.get(id)
      if (waiting && s.by === 0 && s.side === this.side) {
        const { entry, aim } = waiting
        this.pending.delete(id)
        entry.points = points
        entry.made = s.kind !== 'coral' || s.level !== 'L1' || aim === 'L1'
        entry.label = label
        this.ownPoints += points
      }
      const by = s.by === undefined ? 'Human player' : this.names[s.by]
      this.events.push({ time: this.time, side: s.side, points, label, by })
    }
  }
  private seen = 0
  private seenAt = -1
  private tracked = new Map<number, XZ & { vx: number; vz: number }>()
  get job() {
    return jobKey(this.pilot.job)
  }
}
// Starting spot in blue coordinates, metres from the middle along Z.
const startZ = -1.55,
  startYaw = -2.618
