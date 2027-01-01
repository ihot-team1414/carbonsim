import type { Radio, Channel } from './radio'
import { tracker } from './vision'
import type { Body } from '../../shared/physics'
import { Auto2024 } from './auto'
import { Passer, type DefensePlay } from './traffic'
import { ampDock, stagingArea } from './notes'
import { X, type XZ } from './field'
import type { Player } from './robot'
import { ENDGAME_START, type Match2024 } from './rules'
import type { Policy, Variant } from './strategy'
import type { Relay } from './cycle'
import type { Note } from './types'

const distance = (a: XZ, b: XZ) => Math.hypot(a.x - b.x, a.z - b.z)

// Common radio messages are our own odometry, charge, possession and
// reservations. Each pilot still uses its own floor and rival observations.
export function ampETA(p: Player) {
  const dock = ampDock(p.side),
    b = p.body,
    d = distance(dock, b)
  const closing = ((dock.x - b.x) * b.vx + (dock.z - b.z) * b.vz) / Math.max(d, 0.01)
  const turn = Math.acos(Math.max(-1, Math.min(1, -Math.sin(b.yaw))))
  return Math.max(turn / 3.6, d / 4.4 + Math.min(0.7, d / 2) - closing * 0.12) + 0.3
}

type Status = {
  x: number
  held?: number
  claim?: number
  eta: number
  feeding: boolean
  depositing: boolean
  source: boolean
  covered: boolean
  relay?: Relay
  landing?: XZ
  until: number
}

export class AmpQueue {
  owner?: Player
  private inFlight = 0
  private deposits = 0
  private feeding = false
  private eta = Infinity
  assign(match: Match2024, players: Player[], reports?: Map<Player, Status>) {
    const feeding = players.find((p) =>
      reports ? reports.get(p)?.depositing : p.held?.state === 'feed' && p.target === 'amp',
    )
    // A deposit counts once the Note lies still in the pocket.
    if (this.feeding && !feeding) this.inFlight = match.elapsed + 2
    this.feeding = !!feeding
    if (match.counts.amp !== this.deposits) this.inFlight = 0
    this.deposits = match.counts.amp
    const available = players.filter((p) => {
      if (!reports) return p.held && p.held.state !== 'feed'
      const report = reports.get(p)
      return report?.held !== undefined && !report.feeding
    })
    const eta = (p: Player) => (reports ? reports.get(p)!.eta : ampETA(p))
    const cost = (p: Player) => eta(p) - (p === this.owner ? 0.2 : 0)
    this.owner =
      feeding ??
      (match.amplified ||
      match.charge === 2 ||
      match.remaining <= 9 ||
      match.elapsed < this.inFlight
        ? undefined
        : available.sort((a, b) => cost(a) - cost(b))[0])
    this.eta = this.owner ? eta(this.owner) : Infinity
  }
  pending(match: Match2024) {
    return match.charge === 1 && (match.elapsed < this.inFlight || this.eta < 2.3)
  }
}

// Keep all receiver limits on the home side of the release threshold so
// even two loaded pilots meeting in midfield cannot pass to each other.
const profiles = [
  { relay: 8.5, wait: 1.2, swap: 2.1, patrol: 7 },
  { relay: 8.3, wait: 2.8, swap: 1.3, patrol: 5 },
  { relay: 5.8, wait: 3.5, swap: 0.65, patrol: 6 },
] as const

class Cycler {
  auto: Auto2024
  possession?: Note
  staged?: number
  relaySince?: number
  readonly vision: ReturnType<typeof tracker>
  current: Auto2024 | Passer
  relay?: Relay
  private finishing = false
  landing?: XZ
  until = 0
  link?: Channel<Status>
  report(time: number, wobble: (v: number) => number): Status {
    const p = this.player
    const feeding = p.held?.state === 'feed'
    return {
      x: wobble(this.x),
      held: p.held?.id,
      feeding,
      depositing: feeding && p.target === 'amp',
      eta: Math.max(0, wobble(ampETA(p))),
      source: this.source,
      covered: this.defense.deliveriesCovered(time),
      claim:
        !p.held && this.current === this.auto && !this.defense.action
          ? this.auto.pickup
          : undefined,
      relay: this.relay,
      landing:
        this.landing && (this.relay || this.until > time)
          ? { x: wobble(this.landing.x), z: wobble(this.landing.z) }
          : undefined,
      until: this.until,
    }
  }
  source = false
  constructor(
    readonly run: Passer,
    readonly defense: DefensePlay,
    readonly variation: number,
    seed: number,
  ) {
    this.auto = new Auto2024(run.player.lookahead)
    this.vision = tracker(seed, run.player.perfect)
    this.current = this.auto
  }
  get player() {
    return this.run.player
  }
  get x() {
    return X(this.player.side, this.player.body.x)
  }
  // Re-evaluate until the feeder starts. A defender can leave the
  // receiver just as easily as it can arrive after the pickup.
  distribute(
    match: Match2024,
    receiverX: number | undefined,
    loaded: boolean,
    singleRunner: boolean,
  ) {
    const p = this.player
    if (p.held?.state === 'feed') {
      if (p.target === 'pass' && this.relay) this.until = match.elapsed + 1.9
      return
    }
    if (this.possession !== p.held) {
      this.possession = p.held
      this.finishing = false
      this.relay = undefined
    }
    if (!p.held) {
      this.staged = undefined
      return
    }

    // Budget the approach at cruising speed plus turning, settling and
    // flight. If the receiver still has its own shot and a handoff would
    // miss the boost, finish in parallel. Keep the last trip home too.
    const eta = 1.35 + distance(p.body, { x: X(p.side, 2), z: 1.6 }) / 4.65
    const slack = match.ampRemaining - eta
    if (this.x > 9 && ((loaded && slack > 0 && slack < 1.2) || match.remaining < eta + 5))
      this.finishing = true
    if (this.finishing || receiverX === undefined || this.x <= 8.5 || match.remaining <= 5.7) {
      this.relay = undefined
      return
    }

    // Keep the hunter in the far pocket if the receiver can meet a
    // neutral drop. Otherwise clear the Wing for a pass to the Speaker.
    const advanced = receiverX > 5 || (loaded && receiverX > 3)
    // From the Source the same neutral outlet saves a defended trip.
    // Keep its call through a short lateral dodge. Once the Stage route
    // closes we can also lead a partner finishing the second Amp deposit.
    const late = match.elapsed >= ENDGAME_START - 6
    const nearAmp = late && match.charge === 1 && receiverX < 2.6
    const outlet =
      singleRunner &&
      (!loaded || nearAmp) &&
      ((this.x > 13.3 && p.body.z > 5.45 && (receiverX > 3.5 || late)) ||
        (this.relay === 'midfield' && this.x > 11.8))
    const short =
      outlet ||
      (this.x > 11.8 &&
        p.body.z < 3.25 &&
        match.remaining > 9 &&
        (advanced || this.relay === 'midfield'))
    this.relay = short ? 'midfield' : 'wing'
    this.landing = { x: X(p.side, short ? 6.62 : 1.84), z: 1.52 }
  }
}

// The receiver stays available for a pass while the other pilot tracks
// incoming Notes. These are possession assignments, not permanent routes.
export class CyclingPair {
  readonly bots: Cycler[]
  private hunter: Cycler
  readonly queue = new AmpQueue()
  private profile
  private nextSwap = 0

  private waitingSince = 0
  private lastCharge = 0
  private lastPossession = 0
  constructor(
    cleanup: Player,
    partner: Passer,
    defenses: DefensePlay[],
    private seed: number,
    private policy: Policy,
    variant: Variant,
    variation: (p: Player) => number,
    private radio?: Radio,
  ) {
    this.profile = profiles[variant]
    this.bots = [
      new Cycler(
        new Passer(
          cleanup,
          1,
          seed,
          'cycle',
          variation(cleanup),
          policy.passer,
          policy.intercept,
          !!policy.challenge,
        ),
        defenses[0],
        variation(cleanup),
        seed,
      ),
      new Cycler(partner, defenses[1], variation(partner.player), seed + 17),
    ]
    this.hunter = this.bots[1]
    this.bots.forEach((c, i) => (c.link = radio?.channel(10 + i)))
  }
  clearCalls() {
    for (const c of this.bots) {
      c.link?.clear()
      c.relaySince = undefined
      c.until = 0
      c.landing = undefined
    }
  }
  reset(p: Player) {
    const c = this.bots.find((c) => c.player === p)
    if (c) {
      c.auto = new Auto2024(p.lookahead)
      c.possession = c.staged = undefined
      c.relaySince = undefined
      c.until = 0
      c.source = false
      c.relay = c.landing = undefined
      c.run.resumeAfterDefense()
      c.defense.clear()
    }
  }
  observe(time: number, notes: Note[], bodies: Body[], opponents: Player[]) {
    for (const c of this.bots) {
      const own = c.player.body
      c.vision.record(time, { own, peers: bodies.filter((b) => b !== own) })
    }
    this.bots[0].run.observe(time, this.bots[1].player, opponents, notes)
  }
  get runner() {
    return this.hunter.player
  }
  decide(match: Match2024, manual: Player | undefined, autoAmplify: boolean, singleRunner = false) {
    const time = match.elapsed
    const [a, b] = this.bots
    const other = (c: Cycler) => (a === c ? b : a)
    const available = this.bots.filter((c) => c.player !== manual)
    if (manual) {
      const bot = this.bots.find((c) => c.player === manual)
      if (bot) {
        bot.defense.clear()
        bot.source = false
        bot.relay = undefined
      }
    }
    // Publish both pilots' last choices before either makes a new one.
    // Reservations are allocated once from the same delivered messages.
    const reports = this.radio ? new Map<Player, Status>() : undefined
    if (reports)
      for (const c of available) {
        c.link!.send(time, (wobble) => c.report(time, wobble))
        const status = c.link!.read(time)
        if (status) reports.set(c.player, status)
      }
    const x = (c: Cycler) => (reports ? reports.get(c.player)?.x : c.x)
    const held = (c: Cycler) => (reports ? reports.get(c.player)?.held : c.player.held?.id)
    if (match.charge !== this.lastCharge) this.waitingSince = time
    this.lastCharge = match.charge
    if (this.hunter.player === manual) this.hunter = other(this.hunter)
    const partner = other(this.hunter)
    const px = x(partner),
      hx = x(this.hunter)
    if (
      px !== undefined &&
      hx !== undefined &&
      partner.player !== manual &&
      held(partner) === undefined &&
      time >= this.nextSwap &&
      (held(this.hunter) !== undefined || hx < 7.8) &&
      px > hx + this.profile.swap &&
      px > 5.6
    ) {
      this.hunter = partner
      this.nextSwap = time + 2.5
    }
    if (available.some((c) => held(c) !== undefined)) this.lastPossession = time
    const marked = (c: Cycler) =>
      c.defense.deliveriesCovered(time) ||
      (reports
        ? !!reports.get(other(c).player)?.covered
        : other(c).player !== manual && other(c).defense.deliveriesCovered(time))
    for (const c of available) {
      const mate = other(c)
      const mx = x(mate)
      const open =
        !marked(c) && mate.player !== manual && mx !== undefined && mx < this.profile.relay
      c.distribute(match, open ? mx : undefined, held(mate) !== undefined, singleRunner)
    }
    this.queue.assign(
      match,
      available
        .filter((c) => (reports ? !reports.get(c.player)?.relay : !c.relay))
        .map((c) => c.player),
      reports,
    )
    let contest = false
    let claim: number | undefined
    // Give the closer pilot first choice on the home floor.
    for (const c of available.sort((a, b) => (x(a) ?? Infinity) - (x(b) ?? Infinity))) {
      const p = c.player,
        mate = other(c)
      const status = reports?.get(mate.player)
      const covered = marked(c)
      c.source = false
      // Let a delivered pass finish dropping before committing to a hit.
      const intervention = c.defense.command(
        time,
        false,
        (!singleRunner || c !== this.hunter || c.x < 10) &&
          !contest &&
          !p.held &&
          !c.run.wantsSource &&
          time - c.run.inbound > 0.4,
      )
      if (intervention) {
        contest ||= c.defense.opportunity
        if (!c.defense.opportunity) c.run.resumeAfterDefense()
        p.command = intervention
        continue
      }
      // Resolve simultaneous claims by the same ordering on both pilots.
      const reserved = reports
        ? available[0] === c && status?.claim === c.auto.pickup
          ? undefined
          : status?.claim
        : claim
      const notes = p.floor(time).filter((n) => n.id !== reserved && n.id !== held(mate))
      const pickup = notes.some((n) => distance(n, p.body) < 2.2 && X(p.side, n.x) < 7.4)
      const returning = c === a && match.remaining < 5.6
      const partnerCall = reports ? status : mate
      // A call from the far Wing is an intention. It can be renewed
      // indefinitely by a partner stuck behind a defender. Budget the
      // wait once, but honor an actual feed and its entire flight.
      if (p.held || !partnerCall?.relay) c.relaySince = undefined
      else c.relaySince ??= time
      const relayBudget = (x(mate) ?? Infinity) < 10.8 ? 3.5 : 2.4
      const expecting =
        partnerCall &&
        (time < partnerCall.until ||
          (c.relaySince !== undefined && time - c.relaySince < relayBudget))
      const hunt = c === this.hunter && !p.held && !pickup && !returning && !expecting
      if (hunt || c.relay) {
        c.current = c.run
        p.command = c.run.command(
          time,
          false,
          true,
          'solo',
          match,
          covered,
          false,
          c.relay,
          this.profile.patrol,
          singleRunner,
        )
        c.source = c.run.wantsSource
        continue
      }
      if (c.current === c.run) c.run.resumeAfterDefense()
      c.current = c.auto
      const wait =
        match.charge === 2 &&
        autoAmplify &&
        match.remaining > 10 &&
        time - this.waitingSince < this.profile.wait &&
        (!!expecting || held(mate) !== undefined) &&
        !notes.some((n) => stagingArea(n, p.side))
      const owner = this.queue.owner === p
      const pending = !owner && this.queue.pending(match)
      if (pending && p.ready) c.staged ??= time
      // While both pilots are empty, advance up the lane for a short
      // handoff window. Repeated empty reports cannot renew it.
      const support =
        mate === this.hunter &&
        (x(mate) ?? 0) > 8 &&
        (singleRunner || !partnerCall?.source) &&
        held(mate) === undefined &&
        !covered &&
        match.remaining > 8 &&
        time - this.lastPossession < 1.8 &&
        c.x < 8
      const receive = expecting
        ? partnerCall.landing
        : support
          ? { x: X(p.side, 5.6), z: 1.57, standby: true }
          : undefined
      p.command = c.auto.command({
        time,
        match,
        side: p.side,
        seed: this.seed,
        traffic: true,
        variation: c.variation,
        cleanupVariant: this.policy.cleanup,
        roam: !receive,
        receive: p.flights.receive(time, p.side, p.body, receive),
        ampOwner: owner,
        suppliers: singleRunner ? 1 : 0,
        waitForCharge: wait || (pending && (c.staged === undefined || time - c.staged < 2)),
        pullback: p.load.pullback(time, p.side, p.body),
        robot: { ...p.body },
        held: p.held?.state,
        notes,
        landings: p.landings(time).filter((n) => n.id !== reserved && n.id !== held(mate)),
        peers: c.vision.snapshot(time).tracks,
        canClimb: c === a && !manual,
        autoAmplify,
        ready: p.ready,
        passTarget: p.passTarget,
        passes: p.passes,
        target: p.target,
        solution: p.solution,
        margin: p.held && p.target === 'speaker' ? p.margin : 0,
      })
      claim = c.auto.pickup
      c.source = !p.held
    }
  }
}
