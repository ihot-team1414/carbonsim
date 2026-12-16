import type { Radio, Channel } from './radio'
import { cameraRange, DelayedCenters, framePeriod } from '../../shared/sim'
import { LENGTH, WING_X, X, type Alliance, type XZ } from './field'
import { AUTO_SECONDS, ENDGAME_START, type Match2024 } from './rules'
import type { Strategy } from './strategy'

// First choice by observed rival lineup. The scout can revise it on the scoreboard.
export const counter: Readonly<Record<Strategy, Strategy>> = {
  double: 'single',
  steal: 'double',
  single: 'steal',
}
const rationale: Record<Strategy, string> = {
  double: 'Mark their rail passer and keep one supplier.',
  steal: 'Relay through midfield to keep Notes reaching our scorer.',
  single: 'Pressure their lone passer and let both cyclers hunt for Notes.',
}

class Track {
  supply = 0
  loaded = 0
  raid = 0
  guard = 0
  seen = -Infinity
  lastGuard = -Infinity
  enteredWing = -Infinity
  carry = -Infinity
  inLane = false

  record(
    t: number,
    decay: number,
    weight: number,
    side: Alliance,
    p: XZ | undefined,
    loaded: boolean,
  ) {
    this.supply *= decay
    this.loaded *= decay
    this.raid *= decay
    this.guard *= decay
    if (!p) return
    this.seen = t
    const x = X(side, p.x)
    // Count even the loaded passer pinned near midfield. A robot that
    // takes that Note across the line instead is acting as a cycler.
    this.inLane = x < LENGTH / 2 && p.z > 3.85
    if (this.inLane) {
      this.supply += weight
      if (x < WING_X) this.enteredWing = t
      if (loaded) this.loaded += weight
    } else if (loaded && this.loaded > 0.12 && (x > LENGTH / 2 + 0.25 || p.z < 3.15)) {
      this.carry = t
    }
    if (x < WING_X && p.z < 3.25) this.raid += weight
    if (!loaded && x > LENGTH / 2 && x < LENGTH - 1.8 && p.z > 5.7) {
      this.guard += weight
      if (this.guard > 0.52) this.lastGuard = t
    }
  }
  get runner() {
    return this.supply > 0.18 && this.loaded > 0.04
  }
}
type Switch = { at: number; read: Strategy; plan: Strategy }
const settle = 1.2
const cooldown = 12
export const lockAt = ENDGAME_START - 7

// One observation per jersey per exposure. Only centers and
// visible possession survive the camera delay. Never infer a guard simply
// because a second passer is outside camera range.
export class StrategyScout {
  private camera = new DelayedCenters()
  private reports?: Channel<{ time: number; centers: (XZ | undefined)[] }>
  private remote = new DelayedCenters()
  private tracks: Track[] = []
  private last = -Infinity
  private candidate?: Strategy
  private since = 0
  private confirmed = -Infinity
  estimate?: Strategy
  readonly switches: Switch[] = []
  private window?: { start: number; tactic: Strategy; read: Strategy; own: number; rival: number }
  private trials = new Map<Strategy, number>()
  private alternative?: { read: Strategy; plan: Strategy; reason: string }
  private keepSupply = false
  // Let the opening relay complete a real scoring cycle before breaking
  // it up on a lineup read. The public clock and Speaker credits renew
  // that trial only while the delivery rate and score are competitive.
  checkSupply(match: Readonly<Match2024>, margin: number, tactic: Strategy) {
    const w = match.lastWindow
    const age = match.elapsed - (w?.start ?? AUTO_SECONDS)
    this.keepSupply =
      tactic === 'double' &&
      !this.switches.length &&
      (w ? match.amplified || (age < 26 && w.shots.length >= 3 && margin >= -18) : age < 29)
  }
  get plan() {
    const read = this.estimate
    if (read && this.keepSupply) return 'double'
    if (read) return this.alternative?.read === read ? this.alternative.plan : counter[read]
  }
  get reason() {
    const read = this.estimate
    if (!read) return ''
    if (this.keepSupply) return 'Keep the midfield relay through a scoring cycle.'
    return this.alternative?.read === read ? this.alternative.reason : rationale[read]
  }

  // Evaluate the initial counter using public Note points, excluding fouls.
  // Keep a successful adjustment through gaps in vision. A different
  // confirmed lineup starts a fresh trial. Never consult the rival policy.
  assess(now: number, tactic: Strategy, own: number, rival: number, margin: number) {
    const read = this.estimate
    if (!read || now >= lockAt) return
    const w = this.window
    if (w && w.read !== read) {
      this.trials.clear()
      this.alternative = undefined
    }
    if (!w || read !== w.read || tactic !== w.tactic) {
      this.window = { start: now, tactic, read, own, rival }
      return
    }
    // The launch and return legs are already separated in Double.
    // Give two supply runs and an amplification cycle time to finish
    // before sending a passer all the way back to defend.
    const race = tactic === 'double'
    // A lone passer can still score a banked boost while we rotate.
    // Give both cyclers time to return. Abort a truly dry start earlier.
    const hunting = tactic === 'steal' && read === 'single'
    const interval = race ? 30 : hunting && own - w.own >= 7 ? 32 : 18
    if (
      this.trials.size === 3 ||
      now - w.start < interval ||
      this.hold(now, margin) ||
      this.plan !== tactic
    )
      return
    const scored = own - w.own,
      allowed = rival - w.rival
    this.window = { start: now, tactic, read, own, rival }
    const stalled = scored < (race ? 18 : 7)
    const deficit = race || hunting ? 10 : 5
    const lost = allowed - scored >= (race ? 13 : hunting ? 12 : 8)
    if (margin >= -deficit || (!stalled && !lost)) return
    // Restore split supply when our guard cannot make up the scoring gap.
    // If we already tried two passers, try a dedicated scorer and guard.
    this.trials.set(tactic, (scored - allowed) / (now - w.start))
    const choices: Strategy[] = ['double', 'single', 'steal']
    // Test each alternative at most once for this read, then keep the
    // lineup with the best observed differential instead of oscillating.
    const plan =
      choices.find((p) => !this.trials.has(p)) ??
      choices.sort((a, b) => this.trials.get(b)! - this.trials.get(a)!)[0]
    if (plan === tactic) return
    const reason = stalled ? 'Supply stalled.' : 'Losing the scoring race.'
    this.alternative = { read, plan, reason }
  }

  constructor(
    private side: Alliance,
    radio?: Radio,
  ) {
    this.reports = radio?.channel(2)
  }

  observe(time: number, team: readonly XZ[], rivals: readonly { body: XZ; held?: unknown }[]) {
    if (time <= AUTO_SECONDS || time >= ENDGAME_START) return
    const sights = (observers: readonly XZ[]) =>
      rivals.flatMap((rival) => {
        const { body } = rival
        const visible = observers.some((p) => Math.hypot(p.x - body.x, p.z - body.z) < cameraRange)
        return [visible ? body : undefined, visible && rival.held ? body : undefined]
      })
    if (this.reports) this.remote.record(time, sights(team.slice(1)))
    this.camera.record(time, sights(this.reports ? team.slice(0, 1) : team))
  }

  private classify(time: number): Strategy | undefined {
    // Require positive evidence from distinct jerseys. A guard who
    // crosses midfield to join the supply run is an early second passer.
    const visible = this.tracks.filter((t) => time - t.seen <= (this.reports ? 0.7 : 0.3))
    const lanes = visible.filter((t) => t.inLane && t.supply > 0.18)
    const guard = visible.find(
      (t) => time - t.lastGuard < (this.reports ? 0.75 : 0.45) && !t.inLane,
    )
    if (guard) {
      const partners = visible.filter((t) => t !== guard)
      // A loaded passer pushed across the inside lane can briefly look
      // like a second cycler. Require sustained receiving-lane evidence
      // from that jersey before dropping a confirmed lone-passer mark.
      const raiding = partners.some((t) => {
        if (this.estimate === 'single' && t.runner) return t.raid > 0.86
        return t.raid > (this.estimate === 'steal' ? 0.1 : 0.35) || time - t.carry < 3
      })
      // Both cyclers sometimes visit the Source together while the
      // third robot stays on defense. A lone supply run can be temporary.
      if (raiding || (lanes.length === 2 && guard.guard > 0.75 && this.estimate === 'steal'))
        return 'steal'
      if (lanes.length === 1 && lanes[0].runner) return 'single'
    }
    // A guard may chase a passer a little past midfield. Require a
    // loaded run or a return all the way into the Source wing.
    if (
      lanes.length >= 2 &&
      lanes.every((t) => t.runner || (time - t.lastGuard < 5 && t.enteredWing > t.lastGuard))
    )
      return 'double'
  }

  update(now: number) {
    if (now <= AUTO_SECONDS || now >= ENDGAME_START) return
    const frame = this.camera.snapshot(now)
    if (!frame || now - frame.time > 0.25) {
      this.candidate = undefined
    } else if (frame.time > this.last) {
      const { time, centers } = frame
      // Only transmit exposures already delivered to the other drivers.
      // Report capture time travels with it. A late packet cannot overwrite
      // a newer local sighting or contribute a second vote.
      const remote = this.reports && this.remote.snapshot(now)
      if (remote)
        this.reports?.send(now, (wobble) => ({
          time: remote.time,
          centers: remote.centers.map((p) => p && { x: wobble(p.x), z: wobble(p.z) }),
        }))
      const report = this.reports?.read(now)
      // Exponential occupancy, 2.5 s time constant. A blind interval
      // decays old evidence without filling in the missing observations.
      const gap = time - this.last
      const decay = Math.exp(-gap / 2.5)
      const weight = 1 - Math.exp(-Math.min(framePeriod, gap) / 2.5)
      this.last = time
      for (let i = 0; i < centers.length; i += 2) {
        const track = (this.tracks[i / 2] ??= new Track())
        if (
          !centers[i] &&
          report?.centers[i] &&
          report.time > track.seen &&
          time - report.time < 0.7
        ) {
          const span = Math.min(0.2, report.time - track.seen)
          track.record(
            report.time,
            decay,
            (1 - Math.exp(-span / 2.5)) * Math.exp((report.time - time) / 2.5),
            this.side,
            report.centers[i],
            !!report.centers[i + 1],
          )
        } else track.record(time, decay, weight, this.side, centers[i], !!centers[i + 1])
      }
      const read = this.classify(time)
      if (read !== this.candidate || gap > 0.2) this.since = time
      this.candidate = read
      // Let the Amp-side passer finish crossing to the Source after
      // Auto. A single supply run during a change is weak evidence.
      const required = read === 'single' && this.estimate !== 'single' ? 3 : settle
      if (read && time >= AUTO_SECONDS + 5 && time - this.since >= required) {
        this.estimate = read
        this.confirmed = time
      }
    }
    if (now - this.confirmed > 5) this.estimate = undefined
  }

  hold(now: number, margin: number) {
    if (now >= lockAt) return 'Lineup locked for endgame.'
    const last = this.switches.at(-1)
    // Once a counter is working, protect a two-amplified-Note lead
    // instead of sending players on another full-field rotation.
    if (last && margin >= 10) return 'Holding our lead.'
    if (last && now - last.at < cooldown) return 'Finishing the rotation.'
    if (
      !this.candidate ||
      this.candidate !== this.estimate ||
      this.last !== this.confirmed ||
      now - this.confirmed >= 0.25
    )
      return 'Checking the latest sightings.'
  }

  // Recheck at handoff. A blocked switch never queues a stale counter.
  recommendation(now: number, margin = 0) {
    const read = this.estimate
    const plan = this.plan
    if (read && plan && !this.hold(now, margin)) return { at: now, read, plan }
  }
}
