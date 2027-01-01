import { Interception } from './interception'
import { recoveryAction } from './load'
import { roster } from './performance'
import { LineupCall, Radio, Channel } from './radio'
import { CyclingPair } from './pair'
import type { Body } from '../../shared/physics'
import type { Simulation } from '../../shared/physics/rigid'
import { tracker } from './vision'
import { draw } from '../../shared/sim'
import { isStrategy, trained, roleFor, type Strategy, type Policy } from './strategy'
import { Auto2024 } from './auto'
import { DefensePlay, Passer } from './traffic'
import { Player } from './robot'
import {
  SPEAKERS,
  SOURCES,
  LENGTH,
  NOTE_RADIUS,
  inFeedLane,
  X,
  type Alliance,
  type XZ,
} from './field'
import { approachingSource, sourceGap, stagingArea, stagingSpots, type Stock } from './notes'
import { fieldZone } from './zones'
import { AUTO_SECONDS, ENDGAME_START, Match2024 } from './rules'
import type { Role, Launch, Note, Defense, Rotation, Comms, PassPolicy, PassVision } from './types'

// Selected by tools/2024/selfPlay.ts. Both alliances use these bounds.
export const defaultRotation: Rotation = { start: 25, finish: 95 }
const { hypot } = Math
const dist = (a: XZ, b: XZ) => hypot(a.x - b.x, a.z - b.z)

// Each side owns one clock, scoring ledger, Source and set of pilots.
// Game2024 is the sole owner of the six-robot world and loose Notes.
export class Alliance2024 {
  readonly match: Match2024
  readonly players: Player[]
  private readonly interceptions = new Map<Player, Interception>()
  readonly lead: Player
  readonly cleanup: Player
  private priorScreens = 0
  get screens() {
    return this.priorScreens + this.passers.reduce((n, p) => n + p.screens, 0)
  }
  passers: Passer[]
  defense: DefensePlay[]
  designatedDefender?: Player
  private pair?: CyclingPair
  readonly radio?: Radio
  readonly lineup: LineupCall
  private lane?: Channel<{ marked: boolean; roaming: boolean; passes: number }>
  private readonly relayStock: Channel<ReturnType<Passer['handoff']>>
  private deliveries: Channel<XZ>[] = []
  clearCalls() {
    this.pair?.clearCalls()
    this.lane?.clear()
    this.relayStock.clear()
    this.deliveries.forEach((link) => link.clear())
  }
  get ampOwner() {
    const p = this.pair?.queue.owner
    if (p) return this.names[this.players.indexOf(p)]
  }
  get hunter() {
    const p = this.pair?.runner
    if (p) return this.names[this.players.indexOf(p)]
  }
  get defender() {
    const slot = this.defense.findIndex((d) => d.active)
    if (slot < 0) return
    const p = slot === 0 ? this.cleanup : this.passers[slot - 1].player
    if (!this.interceptions.get(p)?.action) return this.names[this.players.indexOf(p)]
  }
  aimContact = 0
  feedsContested = 0
  private lastAim = new WeakMap<Player, number>()
  private lastContested = new WeakMap<Player, number>()
  get contester() {
    const p = this.pair?.bots.find((c) => c.defense.opportunity)?.player
    if (p) return this.names[this.players.indexOf(p)]
  }
  isScorer(p: Player) {
    return p === this.cleanup || !!this.pair?.bots.some((c) => c.player === p)
  }
  // Accumulate observations once per physics step, regardless of how
  // many collision iterations were needed to resolve the same pair.
  recordPressure(scorer: Player) {
    if (!scorer.held || scorer.target !== 'speaker') return
    if (scorer.command.aim && this.lastAim.get(scorer) !== this.time) {
      this.lastAim.set(scorer, this.time)
      this.aimContact += this.sim.world.dt
    }
    // A missed Note can be picked up and fed again. Each stroke counts
    // once even if contact breaks and resumes during the same stroke.
    if (scorer.held.state === 'feed' && this.lastContested.get(scorer) !== scorer.releases) {
      this.feedsContested++
      this.lastContested.set(scorer, scorer.releases)
    }
  }
  readonly tracker: ReturnType<typeof tracker>
  readonly launches: Launch[] = []
  readonly credits: number[] = []
  readonly names: Launch['player'][]
  private pilot: Auto2024
  private sources = 45
  private nextMouth = 0
  private returns: number[] = []
  private restock = 0
  /** Seconds that robots have spent next to a Note by our Source, by Note. */
  private tried = new Map<number, number>()
  /** The Note that our player let go of last. */
  private dropped?: Note
  private waiting?: { feeder: string; until: number }
  private spots
  private reserved = 0
  private manualClimb = false
  steals = 0
  readonly takeaways = [0, 0, 0]
  /** How far up the chain its climber has pulled itself, 0 to 1. */
  get climb() {
    return this.climber.climber.height
  }
  autoAmplify = true
  shift?: Rotation
  // Same pilots on both sides. Scale repeatable choices, never sensor or shot error.
  private variation(p: Player) {
    // The original two-passer drills keep their existing seeded choices.
    if (!this.designatedDefender && !isStrategy(this.tactic)) return 0
    return this.away ? 0.55 : p === this.lead ? 0.12 : 1
  }
  get rotating() {
    return !!this.shift && this.time > this.shift.start && this.time < this.shift.finish
  }
  private get soloPasser() {
    return (
      !!this.designatedDefender &&
      !this.rotating &&
      (this.tactic !== 'press' || this.time < ENDGAME_START - 2.5)
    )
  }
  get time() {
    return this.match.elapsed
  }
  get actions() {
    // Match the roster order even when 1414 and P1 exchange assignments.
    return this.players.map((p) => {
      if (p.evasion?.action) return p.evasion.action
      const steal = this.interceptions.get(p)
      if (steal?.action) return steal.action
      const { pilot, defense } = this.assignment(p)
      return defense?.action || pilot.action
    })
  }
  get passes() {
    return this.players.reduce((sum, p) => sum + p.passes, 0)
  }
  private assignment(p: Player) {
    const cycler = this.match.phase !== 'auto' && this.pair?.bots.find((c) => c.player === p)
    if (cycler) return { pilot: cycler.current, defense: cycler.defense }
    const index = p === this.cleanup ? 0 : this.passers.findIndex((c) => c.player === p) + 1
    return { pilot: index ? this.passers[index - 1] : this.pilot, defense: this.defense[index] }
  }
  private get controller() {
    const { pilot, defense } = this.assignment(this.lead)
    return defense?.action ? defense : pilot
  }
  get path() {
    if (this.lead.evasion?.action) return this.lead.evasion.path
    const steal = this.interceptions.get(this.lead)
    return steal?.action ? steal.path : this.controller.path
  }
  get options() {
    const dodge = this.lead.evasion
    if (dodge?.action) return [{ ...dodge.path.at(-1)!, label: dodge.action, chosen: true }]
    const steal = this.interceptions.get(this.lead)
    if (steal?.action) return steal.options
    const pilot = this.controller
    if (pilot instanceof Auto2024) return pilot.options
    const target = pilot.path.at(-1)
    if (!target) return []
    const { x, z } = target
    const chosen = { x, z, label: pilot.action, chosen: true }
    const others = pilot.candidates.filter((p) => dist(p, target) > 0.2)
    if (
      pilot instanceof Passer &&
      this.lead.held &&
      this.lead.command.aim &&
      this.lead.command.target === 'pass'
    ) {
      const { x, z } = this.lead.passMark
      return [
        { x, z, label: 'Pass', chosen: true },
        { ...chosen, chosen: false },
      ]
    }
    return [chosen, ...others.slice(0, 3)]
  }
  get climber() {
    return this.manualClimb ? this.lead : this.cleanup
  }
  constructor(
    readonly side: Alliance,
    private seed: number,
    private readonly openingRole: Role,
    private traffic: boolean,
    public tactic: Defense,
    private readonly away: boolean,
    private readonly sim: Simulation,
    private readonly stock: Stock,
    readonly rotation: Rotation = defaultRotation,
    public policy: Policy | undefined = isStrategy(tactic) ? trained[tactic] : undefined,
    readonly perfect = false,
    readonly comms: Comms = 'classic',
    equalRobots = false,
    private readonly passPolicy: PassPolicy = 'adapt',
    passVision: PassVision = 'area',
  ) {
    this.pilot = new Auto2024(!away)
    const radio = (this.radio = comms === 'noisy' ? new Radio(seed) : undefined)
    this.lineup = new LineupCall(radio)
    this.lane = radio?.channel(3)
    this.relayStock = radio?.channel(4) ?? new Channel()
    if (comms !== 'classic')
      this.deliveries = [5, 6].map((id) => radio?.channel<XZ>(id) ?? new Channel<XZ>())
    const role = this.openingRole
    this.match = new Match2024(side)
    this.names = away ? ['R1', 'R2', 'R3'] : ['1414', 'P1', 'P2']
    this.tracker = tracker(seed, perfect)
    this.spots = stagingSpots(side)
    const make = (x: number, z: number, slot: number) =>
      new Player(
        side,
        x,
        z,
        seed,
        slot + (away ? 3 : 0),
        sim,
        stock,
        perfect,
        equalRobots ? roster[0] : undefined,
        passVision,
      )
    const own = role === 'cleanup'
    // Keep the physical opening lanes fixed as 1414 swaps roster slots.
    const rail = isStrategy(tactic) && this.onRail
    this.lead = own
      ? make(1.43, SPEAKERS[side].z, 0)
      : rail
        ? make(1.3, 1.03, 0)
        : make(1.2, 5.4, 0)
    this.cleanup = own ? this.lead : make(1.43, SPEAKERS[side].z, 1)
    this.players = [this.lead]
    this.passers = []
    this.defense = []
    if (traffic) {
      const first = own ? make(1.2, 5.4, 1) : this.lead,
        second = rail ? make(1.2, 5.4, 2) : make(1.3, 1.03, 2)
      this.players.push(own ? first : this.cleanup, second)
      this.configure(role, first, second, rail)
      if (isStrategy(tactic) && passPolicy !== 'original')
        for (const p of this.players) this.interceptions.set(p, new Interception(p))
    }
  }
  private get onRail() {
    return this.openingRole === 'passer' || this.openingRole === 'cycler'
  }
  get role() {
    return roleFor(this.tactic, this.openingRole)
  }
  counter(next: Strategy) {
    if (this.away || !this.traffic || !isStrategy(this.tactic) || next === this.tactic) return false
    // The Stage passer becomes the guard. Keep the old jobs until that
    // Note is away, every feed finishes and even paused pin counts clear.
    // Reconfiguring a cycling pair also discards its handoff and staging
    // decisions. Finish the delivery or automatic burst before rotating.
    const guard = this.passers[this.onRail ? 1 : 0].player
    const staging = this.autoAmplify && this.match.charge === 2
    if (
      (this.pair && (staging || this.match.amplified || this.pair.bots.some((c) => c.relay))) ||
      (next !== 'double' && guard.held) ||
      this.players.some((p) => p.held?.state === 'feed' || p.pinCount)
    )
      return false
    this.changePlan(next, trained[next])
    return true
  }
  private changePlan(next: Strategy, policy: Policy) {
    const [first, second] = this.passers.map((p) => p.player)
    this.clearCalls()
    this.priorScreens = this.screens
    for (const steal of this.interceptions.values()) steal.reset()
    this.tactic = next
    this.policy = policy
    this.resetPilot()
    this.configure(this.role, first, second, this.onRail)
  }
  private configure(role: Role, first: Player, second: Player, rail: boolean) {
    const { tactic, policy, rotation, seed } = this
    const fluid = tactic === 'steal' && policy?.coordination !== undefined
    const railGuard = tactic === 'single' || tactic === 'steal'
    const supplyDefense = tactic === 'flex' || tactic === 'contain' || railGuard
    const dedicated = role === 'defender' || tactic === 'press' || supplyDefense
    const third = role === 'passer' || role === 'cycler' ? second : first
    this.designatedDefender = dedicated ? third : undefined
    if (tactic === 'flex') {
      const spread = this.variation(third)
      this.shift = {
        start: rotation.start + spread * (draw(seed, 61000) - 0.5) * 10,
        finish: rotation.finish + spread * (draw(seed, 61001) - 0.5) * 12,
      }
    }
    const supplyJob = (p: Player) => {
      if (!supplyDefense && !isStrategy(tactic)) return 'pair'
      if (p !== third) return tactic === 'steal' ? 'cycle' : 'relay'
      return tactic === 'steal' ? 'guard' : 'support'
    }
    this.passers = [first, second].map(
      (p, i) =>
        new Passer(
          p,
          rail ? 1 - i : i,
          seed,
          supplyJob(p),
          this.variation(p),
          p === third ? policy?.specialist : policy?.passer,
          policy?.intercept,
          !!policy?.challenge,
          !this.away && isStrategy(tactic),
        ),
    )
    const assignment = (p: Player) => {
      if (tactic === 'steal' && p !== third && (fluid || p !== this.cleanup) && policy?.challenge)
        return 'steal'
      if (!dedicated) return isStrategy(tactic) ? 'off' : tactic
      if (p !== this.designatedDefender) return 'off'
      return railGuard ? 'single' : supplyDefense ? 'contain' : 'press'
    }
    this.defense = [this.cleanup, first, second].map(
      (p, i) =>
        new DefensePlay(
          p,
          seed,
          i,
          assignment(p),
          this.variation(p),
          tactic === 'steal' && p !== third ? policy?.challenge : policy?.specialist,
          fluid,
          // The original passing control holds the assignments fixed.
          this.passPolicy !== 'original',
        ),
    )
    const i = third === first ? 1 : 0
    this.pair = fluid
      ? new CyclingPair(
          this.cleanup,
          this.passers[i],
          [this.defense[0], this.defense[i + 1]],
          seed,
          policy,
          policy.coordination!,
          (p) => this.variation(p),
          this.radio,
        )
      : undefined
  }
  staged(notes: Note[]) {
    return notes.filter(
      (n) => n.state === 'floor' && stagingArea(n, this.side) && hypot(n.vx, n.vz) < 0.15,
    ).length
  }
  resetPilot() {
    this.pilot = new Auto2024(!this.away)
    this.pair?.reset(this.lead)
  }
  observe(notes: Note[], bodies: Body[], rival?: Alliance2024) {
    for (const p of this.players) p.observe(this.time, notes)
    this.tracker.record(this.time, {
      own: this.cleanup.body,
      peers: bodies.filter((b) => b !== this.cleanup.body),
    })
    if (rival) {
      const opponents = [rival.cleanup, ...rival.passers.map((p) => p.player)]
      if (!this.away) {
        const rivals = rival.players.map((o) => o.body)
        for (const p of this.players) p.evasion?.observe(this.time, p.body, rivals)
      }
      for (const steal of this.interceptions.values())
        steal.observe(this.time, this.players, opponents, rival.match)
      this.pair?.observe(this.time, notes, bodies, opponents)
      this.defense.forEach((d) => d.observe(this.time, opponents, rival.match.amplified))
      this.passers.forEach((p, i) =>
        p.observe(this.time, this.passers[1 - i].player, opponents, notes),
      )
    }
  }
  decide(manual = false, singleRunner = false) {
    this.assign(manual, singleRunner)
    for (const [p, steal] of this.interceptions) {
      const { pilot, defense: play } = this.assignment(p)
      if (
        (manual && p === this.lead) ||
        this.time <= AUTO_SECONDS ||
        p.pinCount ||
        p.command.climb ||
        (play.action && !play.canIntercept) ||
        pilot.action === recoveryAction ||
        (pilot instanceof Passer && (pilot.screening || pilot.bypass || pilot.receiving))
      ) {
        steal.reset()
        continue
      }
      const job = this.isScorer(p) ? 'scorer' : p === this.designatedDefender ? 'guard' : 'passer'
      const cmd = steal.command(
        this.match,
        job,
        pilot instanceof Auto2024 ? pilot.pickup : undefined,
      )
      if (cmd) p.command = cmd
    }
    if (!this.traffic || this.away) return
    for (const p of this.players) this.steer(p, manual)
  }
  // The isolated Source exercise and full matches use the same final
  // steering decision, including the pilot's local pressure signal.
  steer(p: Player, manual = false) {
    if (!p.evasion) return
    const { pilot, defense } = this.assignment(p)
    const steal = this.interceptions.get(p)
    const enabled =
      !(manual && this.lead === p) &&
      (!defense?.action ||
        !!steal?.action ||
        (p !== this.designatedDefender && defense.clearingSource)) &&
      !(pilot instanceof Passer && pilot.screening) &&
      p.held?.state !== 'feed' &&
      !p.command.climb

    p.command = p.evasion.apply(
      this.time,
      this.side,
      p.body,
      p.command,
      steal?.action ? steal.path : defense?.action ? defense.path : pilot.path,
      enabled,
      !!defense?.action || (pilot instanceof Passer && pilot.bypass),
    )
    if (p.evasion.action) pilot.transit.reset()
  }
  private assign(manual: boolean, singleRunner: boolean) {
    const c = this.cleanup
    const busy = (slot: number) => this.defense.some((d, i) => i !== slot && d.active)
    if (manual) this.defense[c === this.lead ? 0 : 1]?.clear()
    if (this.pair && this.match.phase !== 'auto') {
      const i = this.passers.findIndex((p) => p.player === this.designatedDefender)
      const guard = this.passers[i]
      if (guard.player !== this.lead || !manual) {
        guard.player.command =
          this.defense[i + 1].command(this.time, true, false, singleRunner) ??
          guard.command(this.time, false, true, 'solo', this.match)
      }
      this.pair.decide(this.match, manual ? this.lead : undefined, this.autoAmplify, singleRunner)
      return
    }
    const resupply = this.traffic && isStrategy(this.tactic)
    const roaming = this.tactic === 'steal' && X(this.side, c.body.x) > 8.25 && !c.held
    const marked =
      this.tactic === 'steal' && (this.defense[0]?.deliveriesCovered(this.time) ?? false)
    if (this.match.phase !== 'auto' && (this.tactic === 'steal' || c !== this.lead))
      this.lane?.send(this.time, () => ({
        roaming,
        marked,
        passes: this.reserved,
      }))
    const report = this.lane?.read(this.time)
    // A pass call is a search hint only. Any usable floor sighting wins.
    const receive = this.deliveries
      .flatMap((channel) => channel.read(this.time) ?? [])
      .sort((a, b) => dist(a, c.body) - dist(b, c.body))[0]
    if (c !== this.lead || !manual) {
      c.command =
        this.defense[0]?.command(
          this.time,
          !busy(0) && !this.match.amplified && this.match.charge < 2,
        ) ??
        this.pilot.command({
          time: this.time,
          side: this.side,
          seed: this.seed,
          variation: this.variation(c),
          cleanupVariant: this.policy?.cleanup,
          roam: this.tactic === 'steal',
          resupply,
          suppliers: !resupply ? 0 : this.tactic === 'double' ? 2 : 1,
          pullback: c.load.pullback(this.time, c.side, c.body),
          robot: { ...c.body },
          traffic: this.traffic,
          passes: this.lane && c !== this.lead ? (report?.passes ?? 0) : this.reserved,
          receive: c.flights.receive(this.time, c.side, c.body, receive),
          passTarget: c.passTarget,
          canClimb: !manual,
          autoAmplify: this.autoAmplify,
          notes: c.floor(this.time),
          landings: c.landings(this.time),
          peers: this.tracker.snapshot(this.time).tracks,
          held: c.held?.state,
          ready: c.ready,
          target: c.target,
          solution: c.solution,
          margin: c.held && c.target === 'speaker' ? c.margin : 0,
          match: this.match,
        })
    }
    if (!this.traffic) return
    // The far cycler can finish the run when the cleanup robot radios
    // that it has left to collect. No opposing pose is sent over radio.
    // Decide the rail assignment first, even when 1414 has exchanged
    // slots with its teammate. A pin release can briefly free the other
    // cycler to challenge a pickup. The guard always has first refusal.
    const guard = this.designatedDefender
    const order = guard && guard === this.passers[1]?.player ? [1, 0] : [0, 1]
    // Finish the opening supply trip on split lanes, then set up a
    // two-leg relay. Live drivers still choose their own passing lanes.
    const split = this.tactic === 'double' && !this.away && !manual
    const relay = split && this.time > AUTO_SECONDS + 9
    const routes = split ? 'split' : this.rotating || this.tactic === 'double' ? 'shared' : 'solo'
    // When the handoff already holds a burst's worth, the rail runner
    // takes a direct trip instead of knocking more Notes into the pile.
    const middle = this.onRail ? 1 : 0
    if (relay)
      this.relayStock.send(this.time, () =>
        this.passers[middle].handoff(this.time, this.passPolicy === 'adapt'),
      )
    const call = relay ? this.relayStock.read(this.time) : undefined
    this.passers[1 - middle].alternate = call?.alternate
    this.passers[middle].watchRelay = this.passPolicy === 'adapt'
    let screening = false
    order.forEach((i) => {
      const p = this.passers[i]
      if (p.player === this.lead && manual) return
      const available = p.player === guard || (!screening && !busy(i + 1))
      const play = this.defense[i + 1].command(this.time, available && !this.rotating)
      if (this.defense[i + 1].active) p.resumeAfterDefense()
      p.player.command =
        play ??
        p.command(
          this.time,
          available,
          this.soloPasser,
          relay && (i === middle || !call?.carry || p.player.held?.state === 'feed')
            ? 'relay'
            : routes,
          this.match,
          this.lane ? !!report?.marked : marked,
          this.lane ? !!report?.roaming : roaming,
        )
      if (!play && p.screening) screening = true
    })
  }
  prepare(manual: boolean) {
    if (
      this.autoAmplify &&
      (this.pair && this.match.phase !== 'auto'
        ? this.pair.bots.some(
            (c) => (!manual || c.player !== this.lead) && c.player.command.amplify,
          )
        : (!manual || this.cleanup !== this.lead) && this.cleanup.command.amplify)
    )
      this.match.amplify()
    if (this.match.amplified) this.reserved = 0
    if (
      ((this.lead === this.cleanup && !this.pair) || manual) &&
      this.lead.held?.state !== 'feed'
    ) {
      const b = this.lead.body
      // In Live drive the marker offers a short, legal relay from the far
      // Wing. Hold the selected landing point through the entire feed.
      this.lead.passTarget =
        manual && this.match.phase !== 'auto' && fieldZone(this.side, b) === 'Opponent wing'
          ? { x: X(this.side, LENGTH / 2), z: b.z > 4.1 ? 6.67 : 1.54 }
          : this.spots[this.reserved % this.spots.length]
    }
    if (!this.climber.climber.active) this.manualClimb = manual
  }
  tick() {
    const m = this.match
    // The chain either carries the robot at this moment or it does not.
    m.endgame =
      m.phase === 'endgame' && this.climber.climber.onstage
        ? 'climb'
        : m.endgame === 'climb'
          ? 'none'
          : m.endgame
    m.tick(
      this.sim.world.dt,
      this.lead.body,
      this.players.slice(1).map((p) => p.body),
      this.climber.body,
    )
  }
  credit(score: 'amp' | 'speaker') {
    if (!this.match.scoreNote(score)) return false
    this.credits.push(this.time)
    return true
  }
  /** Somebody at our end picked up a Note and walks it round to our Source. */
  carry(at: number) {
    this.returns.push(at + 11)
  }
  launch(i: number, p: Player, n: Note) {
    const { x, z, vx, vz } = p.body
    const launch: Launch = {
      player: this.names[i],
      id: n.id,
      target: p.target,
      time: this.time,
      x,
      z,
      zone: fieldZone(this.side, p.body),
      driveSpeed: hypot(vx, vz),
    }
    this.launches.push(launch)
    if (p === this.lead && p.target === 'pass') this.reserved++
    if (
      this.comms !== 'classic' &&
      !this.pair &&
      p.target === 'pass' &&
      this.match.phase !== 'auto'
    ) {
      const slot = this.passers.findIndex((r) => r.player === p)
      this.deliveries[slot]?.send(this.time, (wobble) => ({
        x: wobble(p.passMark.x),
        z: wobble(p.passMark.z),
      }))
    }
    return launch
  }
  supply(manual: boolean, bodies: readonly Body[] = this.players.map((p) => p.body)) {
    if (this.match.phase === 'auto' || this.match.phase === 'done') return
    const { notes, world } = this.stock
    // The player lets go of a Note once it lies still at the top of the chute.
    if (this.waiting && this.time >= this.waiting.until) {
      world.open(this.waiting.feeder)
      this.waiting = undefined
    }
    // A scored practice Note can return to the human player after transit.
    // Preserve old Note IDs for the camera and scoring history.
    while (this.returns.length && this.returns[0] <= this.time) {
      this.returns.shift()
      this.sources++
    }
    const { feed: chute, mouths } = SOURCES[this.side]
    // One that a robot has stood next to for a while is out of its reach. Send another.
    for (const n of notes) {
      if (n.state !== 'floor' || dist(n, chute) > 2 || hypot(n.vx, n.vz) > 0.1)
        this.tried.delete(n.id)
      else if (this.players.some((p) => !p.held && dist(p.body, n) < 1.15))
        this.tried.set(n.id, (this.tried.get(n.id) ?? 0) + world.dt)
    }
    if (this.waiting || this.time < this.restock || !this.sources) return
    // Wait for the last one to come out of the chute, unless it is stuck there.
    if (this.dropped?.state === 'flight' && this.time < this.restock + 2) return
    const left = (n: Note) => (this.tried.get(n.id) ?? 0) > 1.2
    const loose = (n: Note) => n.state === 'floor' || n.state === 'flight'
    const available = (p: XZ, r: number) =>
      !notes.some((n) => loose(n) && !left(n) && dist(n, p) < r)
    const receivers = this.passers.filter(({ player, bay, wantsSource }, i) => {
      const requesting =
        player === this.designatedDefender && this.soloPasser
          ? this.defense[i + 1].supplying
          : !this.pair && wantsSource
      return (
        (requesting || (manual && player === this.lead)) &&
        !player.held &&
        approachingSource(player.body, this.side, bay) &&
        !notes.some((n) => n.state === 'floor' && !left(n) && inFeedLane(this.side, bay, n))
      )
    })
    const collecting = this.pair
      ? this.pair.bots.some(
          (c) =>
            c.source &&
            !c.player.held &&
            dist(c.player.body, chute) < 2.45 &&
            available(chute, 1.25),
        )
      : (this.tactic === 'steal' ||
          (this.traffic &&
            isStrategy(this.tactic) &&
            this.pilot.supplying &&
            !(manual && this.cleanup === this.lead))) &&
        !this.cleanup.held &&
        dist(this.cleanup.body, chute) < 2.45 &&
        available(chute, 1.25)
    const receiver = !collecting
      ? receivers.sort((a, b) => dist(a.player.body, a.pad) - dist(b.player.body, b.pad))[0]
      : undefined
    const feed = collecting
      ? chute
      : (receiver?.pad ??
        (!this.lead.held &&
        (!this.traffic || manual) &&
        dist(this.lead.body, chute) < 2.5 &&
        available(chute, 1.6)
          ? chute
          : undefined))
    if (!feed) return
    // Keep lane assignments on separate bays. Alternate shared requests. Nobody
    // drops a Note onto a robot or another Note.
    const { pads } = SOURCES[this.side]
    const preferred = receiver?.bay ?? this.nextMouth
    const bay = [preferred, 1 - preferred].find((i) => {
      const spot = feed === chute ? chute : pads[i]
      return (
        !notes.some((n) => loose(n) && dist(n, spot) < 2 * NOTE_RADIUS) &&
        bodies.every((b) => dist(b, spot) >= sourceGap - 0.1) &&
        bodies.every((b) => dist(b, mouths[i]) >= b.half * Math.SQRT2 + NOTE_RADIUS)
      )
    })
    if (bay === undefined) return
    const feeder = `${this.side} source ${feed === chute ? 2 : 1 + 2 * bay}`
    this.dropped = this.stock.feed(feeder)
    this.waiting = { feeder, until: this.time + 0.05 }
    this.nextMouth = 1 - bay
    this.sources--
    // In manual practice a driver may leave every pass on the carpet.
    // Spread the remaining stock over the clock if returns stop arriving.
    const reserve = this.sources + this.returns.length
    const interval = this.staged(notes) < 4 ? 1.5 : this.match.remaining / (reserve + 1)
    this.restock = this.time + Math.max(1.5, interval)
  }
}
