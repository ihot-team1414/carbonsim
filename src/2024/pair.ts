import { Perception } from '../../shared/sim'
import type { Body } from '../../shared/physics'
import { Auto2024 } from './auto'
import { Passer, type DefensePlay } from './traffic'
import { ampDock, shotMargin, stagingArea } from './notes'
import { X, type XZ } from './field'
import type { Player } from './robot'
import type { Match2024 } from './rules'
import type { Policy, Variant } from './strategy'
import type { Relay } from './cycle'
import type { Note } from './types'

const distance = (a: XZ, b: XZ) => Math.hypot(a.x - b.x, a.z - b.z)

// Common radio messages are our own odometry, charge, possession and
// reservations. Each pilot still uses its own delayed floor and rival views.
export function ampETA(p: Player) {
  const dock = ampDock(p.side),
    b = p.body,
    d = distance(dock, b)
  const closing = ((dock.x - b.x) * b.vx + (dock.z - b.z) * b.vz) / Math.max(d, 0.01)
  const turn = Math.acos(Math.max(-1, Math.min(1, -Math.sin(b.yaw))))
  return Math.max(turn / 3.6, d / 4.4 + Math.min(0.7, d / 2) - closing * 0.12) + 0.3
}

export class AmpQueue {
  owner?: Player
  private inFlight = 0
  private deposits = 0
  private feeding = false
  assign(match: Match2024, players: Player[]) {
    const feeding = players.find((p) => p.held?.state === 'feed' && p.target === 'amp')
    if (this.feeding && !feeding) this.inFlight = match.elapsed + 0.28
    this.feeding = !!feeding
    if (match.counts.amp !== this.deposits) this.inFlight = 0
    this.deposits = match.counts.amp
    const available = players.filter((p) => p.held && p.held.state !== 'feed')
    const cost = (p: Player) => ampETA(p) - (p === this.owner ? 0.2 : 0)
    this.owner =
      feeding ??
      (match.amplified ||
      match.charge === 2 ||
      match.remaining <= 9 ||
      match.elapsed < this.inFlight
        ? undefined
        : available.sort((a, b) => cost(a) - cost(b))[0])
  }
  pending(match: Match2024) {
    return (
      match.charge === 1 &&
      (match.elapsed < this.inFlight || (!!this.owner && ampETA(this.owner) < 2.3))
    )
  }
}

// Keep all receiver limits on the home side of the release threshold so
// even two loaded pilots meeting in midfield cannot pass to each other.
const profiles = [
  { relay: 8.5, wait: 1.2, swap: 2.1, patrol: 7, cover: 10 },
  { relay: 8.3, wait: 2.8, swap: 1.3, patrol: 5, cover: 8 },
  { relay: 5.8, wait: 3.5, swap: 0.65, patrol: 6, cover: 5 },
] as const

class Cycler {
  auto = new Auto2024()
  possession?: Note
  staged?: number
  receiveUntil = 0
  readonly vision: Perception
  current: Auto2024 | Passer
  relay?: Relay
  private finishing = false
  receive?: XZ
  source = false
  constructor(
    readonly run: Passer,
    readonly defense: DefensePlay,
    readonly variation: number,
    seed: number,
  ) {
    this.vision = new Perception(seed)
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
  distribute(match: Match2024, mate: Cycler, open: boolean) {
    const p = this.player
    if (p.held?.state === 'feed') {
      if (p.target === 'pass' && this.relay) mate.receiveUntil = match.elapsed + 1.9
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
    if (this.x > 9 && ((mate.player.held && slack > 0 && slack < 1.2) || match.remaining < eta + 5))
      this.finishing = true
    if (this.finishing || !open || this.x <= 8.5 || match.remaining <= 5.7) {
      this.relay = undefined
      return
    }

    // Keep the hunter in the far pocket if the receiver can meet a
    // neutral drop. Otherwise clear the Wing for a pass to the Speaker.
    const advanced = mate.x > 5 || (mate.player.held && mate.x > 3)
    const short =
      this.x > 11.8 &&
      p.body.z < 3.25 &&
      match.remaining > 9 &&
      (advanced || this.relay === 'midfield')
    this.relay = short ? 'midfield' : 'wing'
    mate.receive = { x: X(p.side, short ? 6.62 : 1.84), z: 1.52 }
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
  }
  reset(p: Player) {
    const c = this.bots.find((c) => c.player === p)
    if (c) {
      c.auto = new Auto2024()
      c.possession = c.staged = undefined
      c.receiveUntil = 0
      c.source = false
      c.relay = c.receive = undefined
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
  decide(match: Match2024, manual: Player | undefined, autoAmplify: boolean) {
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
    if (match.charge !== this.lastCharge) this.waitingSince = time
    this.lastCharge = match.charge
    if (this.hunter.player === manual) this.hunter = other(this.hunter)
    const partner = other(this.hunter)
    if (
      partner.player !== manual &&
      !partner.player.held &&
      time >= this.nextSwap &&
      (this.hunter.player.held || this.hunter.x < 7.8) &&
      partner.x > this.hunter.x + this.profile.swap &&
      partner.x > 5.6
    ) {
      this.hunter = partner
      this.nextSwap = time + 2.5
    }
    if (available.some((c) => c.player.held)) this.lastPossession = time
    const covered = available.some((c) => c.defense.deliveriesCovered(time))
    for (const c of available) {
      const mate = other(c)
      c.distribute(match, mate, !covered && mate.player !== manual && mate.x < this.profile.relay)
    }
    this.queue.assign(
      match,
      available.filter((c) => !c.relay).map((c) => c.player),
    )
    let contest = false
    let claim: number | undefined
    // Give the closer pilot first choice on the home floor.
    for (const c of available.sort((a, b) => a.x - b.x)) {
      const p = c.player,
        mate = other(c)
      c.source = false
      // Let a delivered pass finish dropping before committing to a hit.
      const intervention = c.defense.command(
        time,
        false,
        !contest && !p.held && !c.run.wantsSource && time - c.run.inbound > 0.4,
      )
      if (intervention) {
        contest ||= c.defense.opportunity
        if (!c.defense.opportunity) c.run.resumeAfterDefense()
        p.command = intervention
        continue
      }
      const notes = p.floor(time).filter((n) => n.id !== claim && n.id !== mate.player.held?.id)
      const pickup = notes.some((n) => distance(n, p.body) < 2.2 && X(p.side, n.x) < 7.4)
      const returning = c === a && match.remaining < 5.6
      const expecting = mate.relay || time < c.receiveUntil
      const hunt = c === this.hunter && !p.held && !pickup && !returning && !expecting
      if (hunt || c.relay) {
        c.current = c.run
        p.command = c.run.command(
          time,
          false,
          true,
          false,
          match,
          covered,
          false,
          c.relay,
          this.profile.patrol,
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
        (expecting || !!mate.player.held) &&
        !notes.some((n) => stagingArea(n, p.side))
      const owner = this.queue.owner === p
      const pending = !owner && this.queue.pending(match)
      if (pending && p.ready) c.staged ??= time
      // Use the radioed target as a fallback until a floor observation arrives.
      // A dry boost window justifies an earlier break for the Source.
      const support =
        mate === this.hunter &&
        mate.x > 8 &&
        !mate.source &&
        !mate.player.held &&
        !covered &&
        match.remaining > 8 &&
        time - this.lastPossession < (match.ampRemaining > 2 ? 4.6 : this.profile.cover) &&
        c.x < 8
      const receive = expecting ? c.receive : support ? { x: X(p.side, 4.6), z: 1.57 } : undefined
      p.command = c.auto.command({
        time,
        match,
        side: p.side,
        seed: this.seed,
        traffic: true,
        variation: c.variation,
        cleanupVariant: this.policy.cleanup,
        roam: !receive,
        receive,
        ampOwner: owner,
        waitForCharge: wait || (pending && (c.staged === undefined || time - c.staged < 2)),
        robot: { ...p.body },
        held: p.held?.state,
        notes,
        peers: c.vision.snapshot(time).tracks,
        canClimb: c === a && !manual,
        autoAmplify,
        ready: p.ready,
        passTarget: p.passTarget,
        passes: p.passes,
        target: p.target,
        solution: p.solution,
        margin:
          p.held && p.target === 'speaker' ? shotMargin(p.body, p.side, p.solution, p.impact) : 0,
      })
      claim = c.auto.pickup
      c.source = !p.held
    }
  }
}
