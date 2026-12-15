import { Perception } from '../../shared/sim'
import type { Body } from '../../shared/physics'
import { Auto2024 } from './auto'
import { Passer, type DefensePlay } from './traffic'
import { ampDock, shotMargin, stagingArea } from './notes'
import { X, type XZ } from './field'
import type { Player } from './robot'
import { ENDGAME_START, type Match2024 } from './rules'
import type { Policy, Variant } from './strategy'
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

const profiles = [
  { relay: 9.3, wait: 1.2, swap: 2.1, patrol: 7, cover: 5.4 },
  { relay: 7.8, wait: 2.8, swap: 1.3, patrol: 5, cover: 3.8 },
  { relay: 5.8, wait: 3.5, swap: 0.65, patrol: 6, cover: 1.8 },
] as const

class Cycler {
  auto = new Auto2024()
  possession?: Note
  staged?: number
  receiveUntil = 0
  readonly vision: Perception
  current: Auto2024 | Passer
  relaying = false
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
      c.source = c.relaying = false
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
        bot.source = bot.relaying = false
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
      const p = c.player,
        mate = other(c)
      // Commit at pickup. If a defender covers the receiver before
      // release, carry home for the rest of this possession.
      if (p.held?.state === 'feed') {
        c.relaying = p.target === 'pass'
        if (c.relaying) mate.receiveUntil = time + 1.9
      } else if (c.possession !== p.held || covered || mate.player === manual) {
        c.possession = p.held
        if (!p.held) c.staged = undefined
        c.relaying =
          !!p.held &&
          c.x > 8.45 &&
          c.x > mate.x + 2 &&
          mate.x < this.profile.relay &&
          mate.player !== manual &&
          !covered &&
          time < ENDGAME_START - 8 &&
          (!mate.player.held || mate.x < 4.6 || match.charge === 2)
      }
    }
    this.queue.assign(
      match,
      available.filter((c) => !c.relaying).map((c) => c.player),
    )
    let contest = false
    let claim: number | undefined
    // Give the closer pilot first choice on the home floor.
    for (const c of available.sort((a, b) => a.x - b.x)) {
      const p = c.player,
        mate = other(c)
      c.source = false
      const intervention = c.defense.command(time, false, !contest && !p.held && !c.run.wantsSource)
      if (intervention) {
        contest ||= c.defense.opportunity
        if (!c.defense.opportunity) c.run.resumeAfterDefense()
        p.command = intervention
        continue
      }
      const notes = p.floor(time).filter((n) => n.id !== claim && n.id !== mate.player.held?.id)
      const pickup = notes.some((n) => distance(n, p.body) < 2.2 && X(p.side, n.x) < 7.4)
      const returning = c === a && match.remaining < 5.6
      const expecting = mate.relaying || time < c.receiveUntil
      const hunt = c === this.hunter && !p.held && !pickup && !returning && !expecting
      if (hunt || c.relaying) {
        c.current = c.run
        p.command = c.run.command(
          time,
          false,
          true,
          false,
          match,
          covered,
          false,
          c.relaying,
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
      const support =
        mate === this.hunter &&
        mate.x > 10.5 &&
        !mate.source &&
        !mate.player.held &&
        !covered &&
        time < ENDGAME_START - 4 &&
        time - this.lastPossession < 6 &&
        time - mate.run.inbound < this.profile.cover &&
        c.x < 8
      const receive = expecting
        ? { x: X(p.side, 1.84), z: 1.58 }
        : support
          ? { x: X(p.side, 4.6), z: 1.57 }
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
