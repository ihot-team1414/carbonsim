import type { Track } from '../../shared/sim'
import { contactX, degree, design, driveAcceleration, inch, poses, type Pose } from './design'
import {
  BRANCHES,
  CAGES,
  FACES,
  LENGTH,
  NETS,
  PROCESSORS,
  REEFS,
  REEF_FACE,
  STATIONS,
  WIDTH,
  heading,
  sign,
  type Alliance,
  type Branch,
  type Level,
  type StationBay,
  type XZ,
} from './field'
import {
  approach,
  around,
  driveTime,
  follow,
  inside,
  legal,
  obstacles,
  pathLength,
  reefDock,
  roughLength,
  route,
  spin,
  wrap,
} from './navigation'
import { LATCH_X } from './climb'
import { clearOut, elbow } from './peers'
import { netShot } from './aim'
import { atollLimits } from './drivetrain'
import { AUTO_SECONDS, CORAL_POINTS, CORAL_RP_COUNT, HORN, phaseAt } from './rules'
import type { Command } from './robot'

const { abs, atan2, cos, hypot, max, min, PI, sin } = Math

export type Job =
  | { kind: 'score'; branch: number }
  | { kind: 'trough'; face: number }
  | { kind: 'feed'; bay: StationBay }
  | { kind: 'floor'; id: number }
  | { kind: 'algae'; face: number }
  | { kind: 'net'; z: number }
  | { kind: 'processor' }
  | { kind: 'climb'; cage: number }
  | { kind: 'wait' }

// Everything the pilot may use. Position is an estimate, robots and loose
// Coral come from delayed cameras, and the Reef and score are public.
export type View = {
  time: number
  pose: { x: number; z: number; yaw: number }
  vx: number
  vz: number
  omega: number
  lift: Pose
  liftAt: (goal: Pose) => boolean
  liftEta: (goal: Pose) => number
  intake: number
  coral: 'none' | 'loading' | 'ready' | 'leaving'
  algae: boolean
  hooks: number
  climbing: 'no' | 'pulling' | 'hung'
  /** Side of a Branch that the arm is on, from the two sensors that see its post. */
  branch?: -1 | 0 | 1
  open: (branch: Branch) => boolean
  occupied: readonly (number | undefined)[]
  staged: (face: number) => boolean
  floor: readonly Sighting[]
  peers: readonly Track[]
  /** Branches, bays and Cages that partners have called. */
  claims: {
    branches: ReadonlySet<number>
    bays: ReadonlySet<string>
    cages: ReadonlySet<number>
    /** Where partners will stand at the Reef. */
    docks: readonly XZ[]
  }
  counts: Record<Level, number>
  processed: { ours: number; theirs: number }
  supply: number
  releases: number
  /** Share of opposing human player throws that reach their net. */
  rivalThrow: number
}

/** Loose Coral. `age` is the time since the exposure. */
export type Sighting = XZ & { id: number; yaw: number; vx: number; vz: number; age: number }
export type Option = XZ & { label: string; rate: number; chosen: boolean; job: Job }
export type PolicyOptions = {
  /** Match points that one Ranking Point is worth when choosing. */
  rankingPoint?: number
  climb?: boolean
  algae?: boolean
}

// Settling and release times that the pilot expects. They rank choices only.
const placeSeconds = 0.55,
  rollSeconds = 0.3,
  dropSeconds = 1.3,
  grabSeconds = 0.75,
  throwSeconds = 0.8
const chance = { L1: 0.94, L2: 0.96, L3: 0.96, L4: 0.96, net: 0.85, processor: 0.95 }
const pickupChance = 0.85,
  rollingDrag = 0.8,
  brake = 0.85, // share of the drive limit that a planned stop uses
  press = -0.05 // aim this far inside the Reef base, so the bumper meets it at a walk
const climbSeconds = design.climberSwing + design.pullSeconds + 2.4,
  climbMargin = 2.4

export const jobKey = (j?: Job) => (j ? JSON.stringify(j) : '')

export class Pilot {
  job: Job = { kind: 'wait' }
  options: Option[] = []
  path: XZ[] = []
  label = 'Preload'
  private jobStart = 0
  private released = 0
  private nextThink = 0
  private nextRoute = 0
  private routeKey = ''
  private backoff?: { from: XZ; until: number }
  private avoid = new Map<string, number>()
  /** Ground that a defender has just denied. */
  private denied?: XZ & { until: number }
  private escape = 0
  private cage = -1
  /** Seconds the bumper has been flush with the Reef. */
  private flush = 0
  private decided = 0
  /** Decisions in a row that have driven the robot into the base. */
  private pushed = 0
  private lined = false
  private raising = false
  /** Seconds spent pushing without reaching the base. */
  private stalled = 0
  private best = Infinity
  private bestAt = 0
  private readonly rankingPoint: number
  constructor(
    readonly side: Alliance,
    private readonly tuning: PolicyOptions = {},
  ) {
    this.rankingPoint = tuning.rankingPoint ?? 6
  }

  // ---- Goals ----------------------------------------------------------
  target(job: Job, v: View): { x: number; z: number; yaw: number } {
    const { side } = this
    switch (job.kind) {
      case 'score': {
        const b = BRANCHES[side][job.branch]
        return reefDock(side, FACES[side][b.face], b.hand * lateral, 0)
      }
      case 'algae':
        return reefDock(side, FACES[side][job.face], 0, 0)
      case 'trough':
        return reefDock(side, FACES[side][job.face], 0, 0)
      case 'feed': {
        // Far enough back for a tube to land and roll up to the intake.
        const s = STATIONS[side][job.bay]
        return {
          x: s.center.x + s.inward.x * 1.75,
          z: s.center.z + s.inward.z * 1.75,
          yaw: s.yaw,
        }
      }
      case 'net':
        return {
          x: LENGTH / 2 - sign(side) * netShot.standoff,
          z: job.z,
          yaw: heading(side, PI / 2),
        }
      case 'processor': {
        const p = PROCESSORS[side]
        return {
          x: p.x + sign(side) * design.planeX,
          z: p.z + p.inward.z * design.half,
          yaw: heading(side, PI),
        }
      }
      case 'climb': {
        const c = CAGES[side][job.cage]
        return { x: c.x + sign(side) * LATCH_X, z: c.z, yaw: heading(side, PI) }
      }
      case 'floor': {
        const p = v.floor.find((f) => f.id === job.id)
        return p ? this.pickupPose(p, v.pose) : v.pose
      }
      case 'wait':
        return v.pose
    }
  }
  // Where a rolling tube will be when the robot can reach it.
  private lead(p: Sighting, own: XZ): Sighting {
    const speed = hypot(p.vx, p.vz)
    if (speed < 0.1) return p
    const t = min(speed / rollingDrag, p.age + min(1.1, hypot(p.x - own.x, p.z - own.z) / 3.4))
    const k = t - (rollingDrag * t * t) / (2 * speed)
    return { ...p, x: p.x + p.vx * k, z: p.z + p.vz * k }
  }
  // The intake takes a tube at any angle, so drive at it the short way. Broadside
  // is a little surer, and there has to be room to stop behind it.
  private pickupPose(seen: Sighting, own: XZ & { yaw: number }) {
    const p = this.lead(seen, own)
    let best = { x: 0, z: 0, yaw: 0, cost: Infinity }
    const bearing = atan2(p.z - own.z, p.x - own.x)
    const broad = [PI / 2, -PI / 2].flatMap((f) => [-0.5, 0, 0.5].map((k) => p.yaw + f + k))
    for (const q of [0, 0.35, -0.35, 0.8, -0.8].map((k) => bearing + k).concat(broad)) {
      const yaw = wrap(q)
      const x = p.x - cos(yaw) * contactX,
        z = p.z - sin(yaw) * contactX
      const at = { x, z, yaw }
      const ok =
        legal(at, design.half + 0.03) &&
        !this.nearReef(at) &&
        this.roomAhead(at) > design.nose + 0.1
      const crooked = abs(cos(yaw - p.yaw)) // 1 is end-on
      const cost =
        abs(wrap(yaw - bearing)) +
        0.5 * abs(wrap(yaw - own.yaw)) +
        0.5 * crooked * crooked +
        (ok ? 0 : 10)
      if (cost < best.cost) best = { ...at, cost }
    }
    return best
  }
  // Clear distance from a pose to the first wall or the Reef along its nose.
  private roomAhead(p: { x: number; z: number; yaw: number }) {
    const dx = cos(p.yaw),
      dz = sin(p.yaw)
    let room = min(
      dx > 0 ? (LENGTH - p.x) / dx : dx < 0 ? -p.x / dx : Infinity,
      dz > 0 ? (WIDTH - p.z) / dz : dz < 0 ? -p.z / dz : Infinity,
    )
    for (const { center: c, inward: n } of STATIONS[this.side]) {
      const closing = -(dx * n.x + dz * n.z)
      if (closing > 1e-6) room = min(room, ((p.x - c.x) * n.x + (p.z - c.z) * n.z) / closing)
    }
    const c = REEFS[this.side]
    const along = (c.x - p.x) * dx + (c.z - p.z) * dz,
      wide = abs((c.x - p.x) * dz - (c.z - p.z) * dx)
    const r = REEF_FACE + 0.12
    if (along > 0 && wide < r + design.half) room = min(room, along - r)
    return room
  }
  // A tube that rolls under the Barge is not worth a contact foul.
  private home(p: XZ) {
    return (p.x - LENGTH / 2) * sign(this.side) < -1.1
  }
  private nearReef(p: XZ) {
    const c = REEFS[this.side]
    return hypot(p.x - c.x, p.z - c.z) < REEF_FACE + design.half * 1.15
  }

  // ---- Values ---------------------------------------------------------
  private worth(level: Level, v: View, auto: boolean) {
    const points = CORAL_POINTS[auto ? 'auto' : 'teleop'][level]
    return points + this.levelBonus(level, v)
  }
  // Share the Coral RP across the pieces that still have to be scored for it,
  // but only while the alliance can plausibly finish.
  private levelBonus(level: Level, v: View) {
    const need = (l: Level) => max(0, CORAL_RP_COUNT - v.counts[l])
    if (!need(level)) return 0
    const gaps = (['L1', 'L2', 'L3', 'L4'] as Level[]).map((l) => ({ l, n: need(l) }))
    const coop = v.processed.ours >= 2 && v.processed.theirs >= 2
    if (coop) {
      gaps.sort((a, b) => b.n - a.n)
      if (gaps[0].l === level) return 0
      gaps.shift()
    }
    const total = gaps.reduce((n, g) => n + g.n, 0)
    const left = HORN - v.time
    // Alliance pace so far, never assumed better than one piece in 3.5 s.
    const scored = v.counts.L1 + v.counts.L2 + v.counts.L3 + v.counts.L4
    const pace = min(1 / 3.5, max(1 / 9, scored / max(20, v.time)))
    return total <= left * pace ? this.rankingPoint / total : 0
  }
  // Points that clearing a ball makes available before the match ends.
  private unlocks(face: number, v: View) {
    const left = HORN - v.time - 12
    const pieces = max(0, Math.floor(left / 5.5))
    const values: number[] = [],
      extra: number[] = []
    for (const b of BRANCHES[this.side]) {
      if (v.occupied[b.id] !== undefined) continue
      const value = CORAL_POINTS.teleop[b.level]
      if (v.open(b)) values.push(value)
      else if (b.face === face) extra.push(value)
    }
    const best = (list: number[]) =>
      list
        .sort((a, b) => b - a)
        .slice(0, pieces)
        .reduce((n, x) => n + x, 0)
    return best([...values, ...extra]) - best(values)
  }

  netZ(z: number) {
    const [lo, hi] = NETS[this.side].z
    return max(lo + 0.55, min(hi - 0.55, z))
  }
  private time(a: { x: number; z: number; yaw: number }, b: { x: number; z: number; yaw: number }) {
    return driveTime(roughLength(a, b, this.side), wrap(a.yaw - b.yaw))
  }
  private crowd(p: XZ, v: View, radius = 0.95) {
    let wait = 0
    for (const b of v.peers) {
      const d = hypot(b.x + b.vx * 0.4 - p.x, b.z + b.vz * 0.4 - p.z)
      if (d < radius) wait = max(wait, 1.6)
      else if (d < radius + 0.5) wait = max(wait, 0.5)
    }
    // Two robots do not fit side by side across a corner of the Reef.
    if (v.claims.docks.some((q) => hypot(q.x - p.x, q.z - p.z) < elbow)) wait = max(wait, 1.6)
    return wait
  }
  private spot(job: Job) {
    return jobKey(job)
  }
  private penalty(job: Job, v: View) {
    const { denied } = this
    if (denied && denied.until > v.time) {
      const at = this.target(job, v)
      if (hypot(at.x - denied.x, at.z - denied.z) < 1.7) return 5
    }
    return (this.avoid.get(this.spot(job)) ?? 0) > v.time ? 5 : 0
  }

  private climbBudget(from: { x: number; z: number; yaw: number }, v: View) {
    if (this.tuning.climb === false) return 0
    const job: Job = { kind: 'climb', cage: this.pickCage(from, v) }
    return this.time(from, this.target(job, v)) + climbSeconds + climbMargin
  }
  private pickCage(from: XZ, v: View) {
    if (this.cage >= 0 && !v.claims.cages.has(this.cage)) return this.cage
    const free = [0, 1, 2].filter((i) => !v.claims.cages.has(i))
    const cages = CAGES[this.side]
    return free.reduce(
      (a, b) => (abs(cages[b].z - from.z) < abs(cages[a].z - from.z) ? b : a),
      free[0] ?? 1,
    )
  }

  // ---- Choice ---------------------------------------------------------
  private rank(v: View): Option[] {
    const { side } = this
    const auto = v.time < AUTO_SECONDS
    const end = auto ? AUTO_SECONDS : HORN
    const left = end - v.time
    // Rank from where the robot can stop, not from where it is passing through.
    const coast = hypot(v.vx, v.vz) / (2 * 5)
    const own = { x: v.pose.x + v.vx * coast, z: v.pose.z + v.vz * coast, yaw: v.pose.yaw }
    const out: Option[] = []
    const add = (job: Job, gain: number, seconds: number, finish: Pose2, label: string) => {
      const late = auto ? 0 : this.climbBudget(finish, v)
      if (!auto && seconds + late > left) return
      const at = this.target(job, v)
      const t = seconds + this.penalty(job, v)
      out.push({ x: at.x, z: at.z, label, rate: gain / max(0.2, t), chosen: false, job })
    }
    const branches = BRANCHES[side]
      .filter((b) => v.open(b) && !v.claims.branches.has(b.id))
      .map((b) => {
        const dock = this.target({ kind: 'score', branch: b.id }, v)
        return { b, dock, wait: this.crowd(dock, v) }
      })
    // L1 pays for the Coral RP, or once nothing better is open.
    const low =
      !auto && (this.levelBonus('L1', v) > 0 || !branches.length)
        ? FACES[side].map((face) => {
            const job: Job = { kind: 'trough', face: face.id }
            const dock = this.target(job, v)
            return { job, dock, wait: this.crowd(dock, v) }
          })
        : []
    const bestScore = (from: Pose2, spent: number) => {
      let best: { gain: number; t: number; label: string; dock: Pose2 } | undefined
      for (const { b, dock, wait } of branches) {
        const t = spent + this.time(from, dock) + placeSeconds + wait
        const inTime = auto && v.time + t < AUTO_SECONDS
        const gain = this.worth(b.level, v, inTime) * chance[b.level]
        if (!best || gain / t > best.gain / best.t)
          best = { gain, t, label: b.letter + ' ' + b.level, dock }
      }
      for (const { dock, wait } of low) {
        const t = spent + this.time(from, dock) + placeSeconds + wait
        const gain = this.worth('L1', v, false) * chance.L1
        if (!best || gain / t > best.gain / best.t) best = { gain, t, label: 'L1', dock }
      }
      return best
    }

    if (v.algae) {
      const net: Job = { kind: 'net', z: this.netZ(own.z) }
      const a = this.target(net, v)
      add(net, 4 * chance.net, this.time(own, a) + throwSeconds + this.crowd(a, v), a, 'Net')
      const p = this.target({ kind: 'processor' }, v)
      const value = this.processorValue(v)
      const t = this.time(own, p) + 0.5 + this.crowd(p, v)
      add({ kind: 'processor' }, value * chance.processor, t, p, 'Processor')
      return this.sort(out)
    }
    if (v.coral === 'ready' || v.coral === 'loading') {
      for (const { b, dock, wait } of branches) {
        const t = this.time(own, dock) + placeSeconds + wait
        const inTime = auto && v.time + t < AUTO_SECONDS
        const gain = this.worth(b.level, v, inTime) * chance[b.level]
        add({ kind: 'score', branch: b.id }, gain, t, dock, b.letter + ' ' + b.level)
      }
      for (const { job, dock, wait } of low) {
        const t = this.time(own, dock) + placeSeconds + wait
        add(job, this.worth('L1', v, false) * chance.L1, t, dock, 'L1')
      }
      return this.sort(out)
    }
    // Empty tool. Compare whole cycles: fetch a Coral and place it, or lift a
    // ball off the Reef and deliver it.
    const tubes = v.floor.filter((f) => this.home(f))
    for (const f of tubes) {
      const job: Job = { kind: 'floor', id: f.id }
      const at = this.target(job, v)
      if (!legal(at, design.half + 0.02) || this.nearReef(at)) continue
      // Beside a wall the robot has to square up before it can go in.
      const tight = legal(at, design.half * Math.SQRT2) ? 0 : 0.8
      const t = this.time(own, at) + rollSeconds + tight + this.crowd(at, v)
      const next = bestScore(at, t)
      if (next) add(job, next.gain * pickupChance, next.t, next.dock, 'Coral, then ' + next.label)
    }
    if (v.supply > 0)
      for (const bay of [0, 1] as const) {
        // The human players keep Coral on the carpet. Wait only for the next one.
        const c = STATIONS[side][bay].center
        if (tubes.some((f) => hypot(f.x - c.x, f.z - c.z) < 2.2)) continue
        const job: Job = { kind: 'feed', bay }
        const at = this.target(job, v)
        const t = max(this.time(own, at), dropSeconds) + 0.5 + this.crowd(at, v)
        const next = bestScore(at, t)
        if (next)
          add(job, next.gain * pickupChance, next.t, next.dock, 'Next drop, then ' + next.label)
      }
    if (this.tuning.algae !== false && !auto)
      for (const face of FACES[side]) {
        if (!v.staged(face.id)) continue
        const job: Job = { kind: 'algae', face: face.id }
        const at = this.target(job, v)
        const t0 = this.time(own, at) + grabSeconds + this.crowd(at, v)
        const net = this.target({ kind: 'net', z: this.netZ(at.z) }, v)
        const tn = t0 + this.time(at, net) + throwSeconds
        const processor = this.target({ kind: 'processor' }, v)
        const tp = t0 + this.time(at, processor) + 0.5
        const unlock = this.unlocks(face.id, v)
        const byNet = 4 * chance.net + unlock,
          byProcessor = this.processorValue(v) * chance.processor + unlock
        if (byNet / tn > byProcessor / tp) add(job, byNet, tn, net, 'Algae, then net')
        else add(job, byProcessor, tp, processor, 'Algae, then processor')
      }
    return this.sort(out)
  }
  // The opponent's human player gets every processed ball. Cooperation only
  // pays while it can still drop the Coral RP to three levels.
  private processorValue(v: View) {
    const coop = v.processed.ours < 2 && v.rivalThrow > 0 ? this.rankingPoint * 0.12 : 0
    return 6 - 4 * v.rivalThrow + coop
  }
  private sort(list: Option[]) {
    return list.sort((a, b) => b.rate - a.rate)
  }

  private valid(job: Job, v: View) {
    switch (job.kind) {
      case 'score':
        return (
          (v.coral === 'ready' || v.coral === 'loading' || v.coral === 'leaving') &&
          !v.algae &&
          v.open(BRANCHES[this.side][job.branch])
        )
      case 'trough':
        return v.coral !== 'none' && !v.algae
      case 'feed':
        return v.coral === 'none' && v.supply > 0
      case 'floor':
        return v.coral === 'none' && v.floor.some((f) => f.id === job.id && this.home(f))
      case 'algae':
        return !v.algae && v.staged(job.face) && v.coral === 'none'
      case 'net':
      case 'processor':
        return v.algae
      case 'climb':
        return true
      case 'wait':
        return false
    }
  }

  private choose(v: View) {
    const auto = v.time < AUTO_SECONDS
    const left = HORN - v.time
    if (this.job.kind === 'climb') return
    if (!auto && this.tuning.climb !== false && left < this.climbBudget(v.pose, v)) {
      this.cage = this.pickCage(v.pose, v)
      this.start({ kind: 'climb', cage: this.cage }, v)
      return
    }
    const valid = this.valid(this.job, v)
    // Commit once the robot is nearly there, so noise cannot flip the choice.
    if (valid) {
      const at = this.target(this.job, v)
      const d = hypot(at.x - v.pose.x, at.z - v.pose.z)
      // Progress along the route, which may lead around the Reef.
      const togo = max(d, this.remaining)
      if (togo < this.best - 0.25) {
        this.best = togo
        this.bestAt = v.time
      }
      // Stop trying to push through a defender, or a dock that will not settle.
      const blocked =
        d > 0.45 && this.job.kind !== 'feed' && v.time - this.bestAt > 1.2 && hypot(v.vx, v.vz) < 1
      const slow = v.time - this.jobStart > 4.5 || this.stalled > 0.6
      if (blocked) {
        this.denied = { x: at.x, z: at.z, until: v.time + 5 }
        // Wedged between bumpers: back out before choosing a new way.
        if (hypot(v.vx, v.vz) < 0.3) this.escape = v.time + 0.7
      }
      if (blocked || slow)
        this.avoid.set(this.spot(this.job), v.time + (this.job.kind === 'floor' ? 3 : 6))
      else if (d < 0.9 && this.job.kind !== 'feed') return
    }
    const ranked = this.rank(v)
    this.options = ranked.slice(0, 4)
    const first = ranked[0]
    if (!first) {
      if (!valid) {
        const cage = this.pickCage(v.pose, v)
        // Nothing fits before the climb, so go early.
        if (!auto && this.tuning.climb !== false && left < 25) {
          this.start({ kind: 'climb', cage }, v)
          this.cage = cage
        } else this.start({ kind: 'wait' }, v)
      }
      return
    }
    const current = ranked.find((o) => jobKey(o.job) === jobKey(this.job))
    // With a Coral in hand, changing Branches costs more than it wins.
    const loyal = this.job.kind === 'score' ? 1.7 : 1.22
    if (valid && current && first.rate < current.rate * loyal) {
      current.chosen = true
      return
    }
    first.chosen = true
    this.start(first.job, v)
  }
  private start(job: Job, v: View) {
    if (jobKey(job) === jobKey(this.job)) return
    this.job = job
    this.raising = false
    this.jobStart = v.time
    this.nextRoute = 0
    this.flush = this.stalled = 0
    this.best = Infinity
    this.bestAt = v.time
  }

  // ---- Motion ---------------------------------------------------------
  private plan(goal: XZ, v: View, key: string) {
    if (v.time < this.nextRoute && key === this.routeKey) {
      this.path[this.path.length - 1] = { x: goal.x, z: goal.z }
      return
    }
    this.nextRoute = v.time + 0.12
    this.routeKey = key
    const shapes = obstacles(this.side, this.job.kind === 'climb' ? this.job.cage : -1)
    for (const b of v.peers) {
      const p = { x: b.x + b.vx * 0.35, z: b.z + b.vz * 0.35 }
      const near = hypot(p.x - v.pose.x, p.z - v.pose.z)
      if (hypot(p.x - goal.x, p.z - goal.z) < 1.0 || near > 4) continue
      const ringed = around(p, min(1.0, max(0.55, near - 0.05)))
      if (!inside(v.pose, ringed)) shapes.push(ringed)
    }
    this.path = route(v.pose, goal, shapes)
  }

  /** `forced` runs one job for a driver and skips the choice. */
  decide(v: View, forced?: Job): Command {
    const phase = phaseAt(v.time)
    if (v.releases !== this.released) {
      this.released = v.releases
      // Clear the pipes before anything else moves.
      this.backoff = { from: { x: v.pose.x, z: v.pose.z }, until: v.time + 0.45 }
      this.nextThink = 0
    }
    if (v.climbing !== 'no') {
      this.label = v.climbing === 'hung' ? 'Hanging' : 'Climbing'
      this.path = []
      return { vx: 0, vz: 0, omega: 0, pose: 'hover', intake: 'stow', climb: 'pull' }
    }
    if (forced) this.start(forced, v)
    else if (v.time >= this.nextThink || !this.valid(this.job, v)) {
      this.choose(v)
      this.nextThink = v.time + 0.1
    }
    const { job } = this
    if (phase === 'settle' || phase === 'done') this.path = []
    const goal = this.target(job, v)
    const cmd: Command = { vx: 0, vz: 0, omega: 0, pose: 'hover', intake: 'stow' }
    if (job.kind === 'wait') {
      this.label = 'Waiting'
      this.path = []
      cmd.pose = v.algae ? 'carry_algae' : 'hover'
      return cmd
    }
    const own = { ...v.pose, vx: v.vx, vz: v.vz }
    const d = hypot(goal.x - own.x, goal.z - own.z)
    const turn = wrap(goal.yaw - own.yaw)
    const raised = v.lift.lift > 34 * inch
    let speed = 4.8,
      accel = 0.92 * driveAcceleration(v.lift.lift)
    let exit = 0
    let to: XZ = goal
    const face =
      job.kind === 'score'
        ? FACES[this.side][BRANCHES[this.side][job.branch].face]
        : job.kind === 'algae' || job.kind === 'trough'
          ? FACES[this.side][job.face]
          : undefined
    const at = (gap: number) =>
      face ? { x: goal.x + face.n.x * gap, z: goal.z + face.n.z * gap } : goal

    // Raise the tool so that it gets to height as the robot gets there, but not
    // before a tall robot could still stop in time.
    const arriving = (pose: keyof typeof poses) => {
      const fast = hypot(v.vx, v.vz)
      if (d < 3.6) accel = min(accel, brake * driveAcceleration(poses[pose].lift))
      const soon = 2 * d < (v.liftEta(poses[pose]) + 0.3) * fast && fast * fast < 1.9 * accel * d
      const go = d < 0.32 || soon || this.raising
      this.raising = go && d < 1.6
      return go
    }

    // Position error in the docking frame.
    let square = false
    let dock: { n: XZ; t: XZ; gap: number; lat: number } | undefined
    if (face) {
      const ex = own.x - goal.x,
        ez = own.z - goal.z
      const gap = ex * face.n.x + ez * face.n.z,
        camera = ex * face.t.x + ez * face.t.z
      const pose: keyof typeof poses =
        job.kind === 'score'
          ? BRANCHES[this.side][job.branch].level
          : job.kind === 'trough'
            ? 'L1'
            : face.staged === 'high'
              ? 'algae_high'
              : 'algae_low'
      const holding = job.kind === 'algae' || v.coral === 'ready' || v.coral === 'leaving'
      if (holding && arriving(pose)) cmd.pose = pose
      else if (v.coral === 'ready') cmd.pose = 'carry_coral'
      // Stay clear of the pipes until the tool is at height.
      const eta = v.liftEta(poses[pose])
      const set = holding && v.liftAt(poses[pose])
      const free = set || (holding && eta < 0.12 && cmd.pose === pose)
      if (job.kind === 'algae') cmd.grab = d < 0.5
      // Drive into the base until it stops the robot. That squares the robot up
      // and sets the distance, whatever the camera says about the last inch.
      const inward = v.vx * face.n.x + v.vz * face.n.z
      const touching = gap < 0.1 && this.pushed > 2 && abs(inward) < 0.06
      this.flush = touching && free ? this.flush + max(0, v.time - this.decided) : 0
      const held = free && !touching && hypot(v.vx, v.vz) < 0.12 && d < 0.45
      this.stalled = held ? this.stalled + max(0, v.time - this.decided) : 0
      // The bore has 30 mm to spare. Ask for less at first, then take what there is.
      const tight = job.kind === 'trough' ? 0.04 : min(0.02, 0.01 + 0.05 * this.flush)
      // Up against the base the robot sees the Branch itself. That beats any camera.
      const seen = job.kind === 'score' && abs(camera) < 0.06 ? v.branch : undefined
      const lost = job.kind === 'score' && seen === undefined && this.flush > 0.08
      const lat =
        seen !== undefined
          ? seen * 0.016
          : lost
            ? camera + 0.035 * Math.sign(sin(9 * this.flush)) // look to both sides
            : camera
      const sure = job.kind === 'score' ? seen === 0 : abs(lat) < tight
      const aligned = sure && abs(turn) < 0.035 && abs(v.omega) < 0.35
      square = touching && aligned && hypot(v.vx, v.vz) < 0.15
      // Line up along the face before the bumper touches, because it drags on the base.
      const aside = abs(lat) > 0.05 ? min(0.19, max(0.06, gap)) : 0.025
      const near = abs(lat) > (this.flush > 0 ? 0.024 : 0.018) ? aside : press
      // A turning corner needs this much room beside the base.
      const corner = abs(turn) > 0.14 ? 0.21 : abs(turn) > 0.05 ? 0.05 : press
      const hold = max(near, corner, free ? press : 0.19)
      to = at(hold)
      if (d < 0.4) dock = { n: face.n, t: face.t, gap: gap - hold, lat }
      if (job.kind !== 'algae' && set && v.coral === 'ready' && square) cmd.eject = true
      this.label =
        job.kind === 'score'
          ? 'Score ' + BRANCHES[this.side][job.branch].letter + ' ' + pose
          : job.kind === 'trough'
            ? 'Score L1'
            : 'Take Algae'
      if (v.coral === 'leaving') cmd.eject = true
    } else if (job.kind === 'feed') {
      this.label = 'Wait for the drop'
      cmd.intake = this.clearOfReef(own) ? 'floor' : 'stow'
      cmd.collect = true
    } else if (job.kind === 'floor') {
      this.label = 'Coral pickup'
      // The lowered rollers need room to swing beside the Reef.
      cmd.intake = d < 2.6 && this.clearOfReef(own) ? 'floor' : 'stow'
      cmd.collect = d < 2.2
      const c = cos(goal.yaw),
        s = sin(goal.yaw)
      const left = -((own.x - goal.x) * c + (own.z - goal.z) * s),
        off = abs((own.z - goal.z) * c - (own.x - goal.x) * s)
      // Take it on the run, slower if a wall is close behind it. The physics
      // study holds as many at 10 ft/s as at 6.
      const room = this.roomAhead(goal) - design.nose
      const roll = max(0.5, min(3, Math.sqrt(2 * 5 * max(0.02, room - 0.05))))
      const lined =
        left > -0.12 &&
        abs(turn) < 0.45 &&
        off < 0.07 + 0.25 * max(0, left) &&
        v.intake < 12 * degree
      exit = roll
      if (lined) to = { x: goal.x + c * 0.2, z: goal.z + s * 0.2 }
      else {
        to = { x: goal.x - c * 0.6, z: goal.z - s * 0.6 }
        exit = left > 0.45 && abs(turn) < 0.6 ? 1 : 0
      }
    } else if (job.kind === 'net') {
      this.label = 'Net shot'
      cmd.pose = arriving('net') ? 'net' : 'carry_algae'
      square = d < 0.05 && abs(turn) < 0.05 && hypot(v.vx, v.vz) < 0.15
      if (square && v.liftAt(poses.net)) cmd.eject = true
    } else if (job.kind === 'processor') {
      this.label = 'Processor'
      cmd.pose = arriving('processor') ? 'processor' : 'carry_algae'
      // The ball reaches past the bumper, so line up with the opening first.
      const n = { x: 0, z: PROCESSORS[this.side].inward.z },
        t = { x: 1, z: 0 }
      const gap = (own.z - goal.z) * n.z,
        lat = own.x - goal.x
      const hold = abs(lat) > 0.06 || abs(turn) > 0.1 ? 0.35 : -0.02
      to = { x: goal.x, z: goal.z + n.z * hold }
      if (d < 0.6) dock = { n, t, gap: gap - hold, lat }
      square = abs(lat) < 0.05 && gap < 0.04 && abs(turn) < 0.05
      if (square && v.liftAt(poses.processor)) cmd.eject = true
    } else if (job.kind === 'climb') {
      this.label = 'Climb'
      cmd.climb = d < 2 ? 'out' : undefined
      const s = sign(this.side)
      const off = abs(own.z - goal.z)
      const gap = (goal.x - own.x) * s
      const pre = { x: goal.x - s * 0.36, z: goal.z }
      this.lined =
        off < (this.lined ? 0.025 : 0.018) &&
        abs(turn) < 0.05 &&
        abs(v.hooks - design.climberOut) < 0.08 &&
        gap < 0.5
      const { lined } = this
      if (!lined) to = pre
      else {
        // The Cage swings, so lean on it gently.
        to = { x: goal.x + s * 0.03, z: goal.z }
        speed = 0.55
        if (gap < 0.05) cmd.climb = 'pull'
      }
    }
    if (v.algae && cmd.pose === 'hover') cmd.pose = 'carry_algae'

    // Straight away from the pipes first, with the tool still at height.
    if (this.backoff) {
      const c = REEFS[this.side]
      const r = hypot(own.x - c.x, own.z - c.z)
      const near = face !== undefined || r < REEF_FACE + design.half + 0.14
      if (v.time > this.backoff.until || r > REEF_FACE * 1.16 + design.half + 0.12 || !near)
        this.backoff = undefined
    }
    this.plan(to, v, jobKey(job) + (to === goal ? '' : '*'))
    const pace = { speed, accel, gain: 8, exit }
    let drive =
      this.path.length > 2 || d > 0.35 || exit
        ? follow(own, this.path, pace)
        : approach(own, to, pace)
    if (dock) {
      // Each direction closes on its own, so sideways error is gone before contact.
      const close = (e: number, gain: number) =>
        -Math.sign(e) * min(speed, gain * abs(e), Math.sqrt(1.2 * accel * abs(e)))
      const n = close(dock.gap, 8),
        t = close(dock.lat, 10)
      drive = { vx: n * dock.n.x + t * dock.t.x, vz: n * dock.n.z + t * dock.t.z }
      this.pushed = n < -0.25 ? this.pushed + 1 : 0
    } else this.pushed = 0
    if (this.escape > v.time) drive = clearOut(own, v.peers, 2.2)
    cmd.vx = drive.vx
    cmd.vz = drive.vz
    // Holding height until the tool clears the branches.
    const gapNow = this.reefClearance(v.pose)
    if (gapNow < 0.11 && !face && raised) cmd.pose = this.holdPose(v)
    // Heading. Turn late enough that a corner never sweeps into the base.
    const free = this.roomToTurn(v.pose) || abs(turn) < 0.14
    const rate = raised ? 4 : atollLimits.maxOmega * 0.82
    cmd.omega = free ? spin(turn, rate, raised ? 12 : 26) : 0
    this.decided = v.time
    return cmd
  }
  private clearOfReef(p: XZ) {
    const c = REEFS[this.side]
    const r = max(...FACES[this.side].map(({ n }) => (p.x - c.x) * n.x + (p.z - c.z) * n.z))
    return r > REEF_FACE + 0.67
  }
  // A square can spin freely once its circumscribed circle clears the base.
  private roomToTurn(p: XZ) {
    const c = REEFS[this.side]
    const r = max(...FACES[this.side].map(({ n }) => (p.x - c.x) * n.x + (p.z - c.z) * n.z))
    return r > REEF_FACE + design.half * Math.SQRT2 - 0.005
  }
  // Distance between the near bumper face and the Reef base.
  private reefClearance(p: { x: number; z: number; yaw: number }) {
    const c = REEFS[this.side]
    let gap = -Infinity
    for (const { n } of FACES[this.side]) {
      const r = (p.x - c.x) * n.x + (p.z - c.z) * n.z
      const e =
        design.half *
        (abs(cos(p.yaw) * n.x + sin(p.yaw) * n.z) + abs(cos(p.yaw) * n.z - sin(p.yaw) * n.x))
      gap = max(gap, r - REEF_FACE - e)
    }
    return gap
  }
  private holdPose(v: View): keyof typeof poses {
    const list = ['L2', 'L3', 'L4', 'algae_low', 'algae_high'] as const
    return list.reduce((a, b) =>
      abs(poses[b].lift - v.lift.lift) + abs(poses[b].arm - v.lift.arm) * 0.3 <
      abs(poses[a].lift - v.lift.lift) + abs(poses[a].arm - v.lift.arm) * 0.3
        ? b
        : a,
    )
  }
  get remaining() {
    return pathLength(this.path)
  }
}
type Pose2 = { x: number; z: number; yaw: number }
const lateral = 6.47 * inch
