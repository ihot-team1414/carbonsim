import { DriveWorld, type Body } from '../../shared/physics'
import { draw, nextSeed, Perception, STEP_SECONDS as dt } from '../../shared/sim'
import {
  nextRole,
  openingStrategy,
  isStrategy,
  roleFor,
  defaultHome,
  defaultRival,
  rivalOpening,
} from './strategy'
import { StrategyScout } from './scout'
import { Referee } from './referee'
import { AUTO_SECONDS } from './rules'
import { Alliance2024 } from './alliance'
import { FIELD, LENGTH, START_NOTES, X } from './field'
import { floorNote, loose, separateNotes } from './notes'
import type { Command2024, GameOptions, Note, Mode2024, Role, Launch } from './types'
export type * from './types'

export class Game2024 {
  readonly side
  readonly seed
  readonly traffic
  readonly comms
  readonly passPolicy
  readonly passVision
  readonly equalRobots
  readonly difficulty
  readonly defense
  readonly homeDefense
  readonly role: Role
  readonly robot: Body
  readonly peers: Body[]
  readonly peerPlayers
  readonly notes: Note[]
  readonly world = new DriveWorld(FIELD)
  readonly referee: Referee
  private readonly opponentPolicy: GameOptions['opponentPolicy']
  private readonly observer?: StrategyScout
  private singleRunner = false
  get coveringRunner() {
    return this.singleRunner && this.home.tactic === 'steal'
  }
  get scout() {
    return this.homeDefense === 'adaptive' ? this.observer : undefined
  }
  private readonly openingPolicy
  readonly home: Alliance2024
  readonly away?: Alliance2024
  private sides: Alliance2024[]
  private bodies: Body[]
  private player
  private tracker: Alliance2024['tracker']
  private lastManual = false
  private ticks = 0
  private accrued = 0
  private latest = new Map<number, { team: Alliance2024; launch: Launch }>()
  mode: Mode2024
  get liveDrive() {
    return this.mode === 'manual' && (!this.traffic || this.time >= AUTO_SECONDS)
  }
  get match() {
    return this.home.match
  }
  get credits() {
    return this.home.credits
  }
  get launches() {
    return this.home.launches
  }
  get received() {
    return this.launches.filter(
      (l) =>
        l.target === 'pass' &&
        l.receivedBy &&
        !l.intercepted &&
        l.receivedBy !== l.player &&
        (this.role !== 'cleanup' ? l.player === '1414' : l.receivedBy === '1414'),
    ).length
  }
  get autoAmplify() {
    return this.home.autoAmplify
  }
  set autoAmplify(value: boolean) {
    this.home.autoAmplify = value
  }
  get climb() {
    return this.lift(this.robot)
  }
  lift(b: Body) {
    return this.sides.find((t) => t.climb > 0 && t.climber.body === b)?.climb ?? 0
  }
  noteLift(n: Note) {
    return this.sides.find((t) => t.climb > 0 && t.climber.held === n)?.climb ?? 0
  }
  action = 'Preload'
  get held() {
    return this.player.held
  }
  get pitch() {
    return this.player.pitch
  }
  get speed() {
    return this.player.speed
  }
  get intake() {
    return this.player.intake
  }
  get ready() {
    return this.player.ready
  }
  get look() {
    if (!this.held || this.target !== 'speaker') return '—'
    if (!this.solution.reachable) return 'Blocked'
    const margin = this.player.margin
    return margin >= 7 ? 'Clear' : margin >= 5 ? 'Tight' : 'Risky'
  }
  get movingGoals() {
    return this.launches.filter((l) => l.scored === 'speaker' && l.driveSpeed > 0.5).length
  }
  get solution() {
    return this.player.solution
  }
  get target() {
    return this.player.target
  }
  get passes() {
    return this.player.passes
  }
  get passTarget() {
    return this.player.passTarget
  }
  get supplyPasses() {
    return this.home.passes - this.player.passes
  }
  get misses() {
    return this.launches.filter(
      (l) =>
        l.target !== 'pass' &&
        !l.scored &&
        (this.latest.get(l.id)?.launch !== l ||
          this.notes[l.id].state !== 'flight' ||
          this.match.phase === 'done'),
    ).length
  }

  get screens() {
    return this.home.screens
  }
  get staged() {
    return this.home.staged(this.notes)
  }
  get estimate() {
    return this.tracker.snapshot(this.time)
  }
  get time() {
    return this.match.elapsed
  }
  get insight() {
    return {
      action: this.action,
      options: this.lastManual || this.match.phase === 'done' ? [] : this.home.options,
    }
  }
  get path() {
    return !this.lastManual ? this.home.path : []
  }
  constructor(options: GameOptions = {}) {
    this.seed = options.seed ?? 1414
    this.side = options.side ?? 'blue'
    this.mode = options.mode ?? 'auto'
    this.traffic = options.traffic ?? true
    this.passVision = options.passVision ?? 'area'
    this.passPolicy = options.passPolicy ?? 'adapt'
    this.equalRobots = options.equalRobots ?? false
    this.comms = options.comms ?? 'classic'
    this.difficulty = options.difficulty ?? 'standard'
    this.defense = options.defense === 'adaptive' ? 'random' : (options.defense ?? defaultRival)
    this.opponentPolicy = options.opponentPolicy
    const requested = this.traffic ? (options.role ?? 'cleanup') : 'cleanup'
    // Keep practice drills symmetric and explicit specialist starts intact.
    const home =
      options.homeDefense ??
      (this.defense !== 'random' && !isStrategy(this.defense)
        ? this.defense
        : requested === 'cycler' || requested === 'defender' || !this.traffic
          ? defaultHome(requested)
          : 'adaptive')
    this.homeDefense =
      requested === 'defender' &&
      home !== 'adaptive' &&
      !isStrategy(home) &&
      home !== 'contain' &&
      home !== 'flex'
        ? 'press'
        : home
    const opening = openingStrategy(this.homeDefense)
    this.role = roleFor(opening, requested)
    this.notes = START_NOTES.map((p, id) => floorNote(id, p))
    this.home = new Alliance2024(
      this.side,
      this.seed,
      this.role,
      this.traffic,
      opening,
      false,
      this.notes,
      options.rotation,
      options.policy,
      false,
      this.traffic ? this.comms : 'classic',
      this.equalRobots,
      this.passPolicy,
      this.passVision,
    )
    if (this.traffic && (this.homeDefense === 'adaptive' || this.homeDefense === 'steal'))
      this.observer = new StrategyScout(this.side, this.home.radio)
    this.openingPolicy = this.home.policy
    this.sides = [this.home]
    if (this.traffic) {
      const tactic = this.defense === 'random' ? rivalOpening(this.seed) : this.defense
      this.away = new Alliance2024(
        this.side === 'blue' ? 'red' : 'blue',
        this.seed ^ 0x4ac97,
        'cleanup',
        true,
        tactic,
        true,
        this.notes,
        options.opponentRotation,
        this.defense !== 'random' || tactic === 'steal' ? this.opponentPolicy : undefined,
        this.difficulty === 'overpowered',
        this.difficulty === 'overpowered' ? 'instant' : this.comms,
        this.equalRobots,
        this.passPolicy,
        this.passVision,
      )
      this.sides.push(this.away)
    }
    this.referee = new Referee(this.sides)
    this.player = this.home.lead
    this.robot = this.player.body
    this.peerPlayers = this.sides.flatMap((t) => t.players).slice(1)
    this.peers = this.peerPlayers.map((p) => p.body)
    this.bodies = [this.robot, ...this.peers]
    for (const p of [this.player, ...this.peerPlayers]) this.world.setDrive(p.body, p.performance)
    this.tracker = this.role === 'cleanup' ? this.home.tracker : new Perception(this.seed)
    this.observe()
  }
  // A fresh world at the horn, preserving driver choices. Repeating the
  // current seed and role reconstructs that match independently.
  nextMatch() {
    const next = new Game2024({
      side: this.side,
      seed: nextSeed(this.seed || 1),
      defense: this.defense,
      homeDefense: this.homeDefense,
      policy: this.openingPolicy,
      opponentPolicy: this.opponentPolicy,
      rotation: this.home.rotation,
      opponentRotation: this.away?.rotation,
      mode: this.mode,
      traffic: this.traffic,
      comms: this.comms,
      equalRobots: this.equalRobots,
      passPolicy: this.passPolicy,
      passVision: this.passVision,
      difficulty: this.difficulty,
      role: nextRole(openingStrategy(this.homeDefense), this.role),
    })
    next.autoAmplify = this.autoAmplify
    return next
  }

  private observe() {
    if (this.observer && this.away)
      this.observer.observe(
        this.time,
        this.home.players.map((p) => p.body),
        this.away.players,
      )
    this.home.observe(this.notes, this.bodies, this.away)
    if (!this.away?.perfect || this.ticks === 0)
      this.away?.observe(this.notes, this.bodies, this.home)
    if (this.tracker !== this.home.tracker)
      this.tracker.record(this.time, { own: this.robot, peers: this.peers })
  }
  private coordinate(manual: boolean) {
    const { observer, away, home, time } = this
    if (!observer || !away) return
    observer.update(time)
    const margin = this.match.score - away.match.score
    const adaptive = this.homeDefense === 'adaptive'
    if (adaptive && !manual && isStrategy(home.tactic)) {
      observer.checkSupply(this.match, margin, home.tactic)
      observer.assess(time, home.tactic, this.match.notePoints, away.match.notePoints, margin)
    }

    // With a fixed lineup a read can change coverage only. Either
    // instruction must still survive the same radio delay and loss.
    const call = observer.recommendation(time, margin)
    const request = adaptive ? call?.plan : call?.read
    const change = adaptive ? request !== home.tactic : (request === 'single') !== this.singleRunner
    if (!home.lineup.ready(time, !manual && change ? request : undefined) || !call) return
    if (adaptive) {
      if (!home.counter(call.plan)) return
      observer.switches.push(call)
    }
    this.singleRunner = call.read === 'single' && home.tactic === 'steal'
  }
  step(seconds: number, input: Command2024 = {}) {
    if (!Number.isFinite(seconds) || seconds <= 0) return
    this.accrued += seconds
    while (this.accrued + 1e-10 >= dt && this.match.phase !== 'done') {
      this.accrued -= dt
      const manual = this.liveDrive
      const changed = manual !== this.lastManual
      if (changed) this.home.clearCalls()
      if (changed && (this.role === 'cleanup' || this.home.tactic === 'steal'))
        this.home.resetPilot()
      this.lastManual = manual
      if (changed || this.ticks % 6 === 0) {
        for (const team of this.sides)
          for (const p of team.players) p.pinCount = this.referee.pinSignal(p)
        if (this.away?.perfect) this.away.observe(this.notes, this.bodies, this.home)
        this.coordinate(manual)
        this.home.decide(manual, this.singleRunner)
        this.away?.decide()
        this.action = this.home.actions[0]
      }
      if (input.amplify) this.match.amplify()
      if (manual) {
        this.player.command = input
        this.action = input.shoot
          ? 'Fire'
          : input.aim
            ? 'Tracking ' + (input.target ?? this.target)
            : input.intake
              ? 'Collect'
              : 'Driver control'
      }
      this.advance(manual)
      this.ticks++
    }
  }
  private advance(manual: boolean) {
    for (const team of this.sides) team.prepare(manual && team === this.home)
    const active = this.sides.flatMap((team) =>
      team.match.endgame === 'climb'
        ? team.players.filter((p) => p !== team.climber)
        : team.players,
    )
    this.world.step(
      active.map((p) => p.body),
      active.map((p) => p.request()),
      dt,
      (i, j, hit) => {
        this.referee.impact(active[i], active[j])
        active[i].evasion?.hit(-hit.nx, -hit.nz, hit.impulse)
        active[j].evasion?.hit(hit.nx, hit.nz, hit.impulse)
        active[i].impact += hit.impulse
        active[j].impact += hit.impulse
      },
      (index, motors) => active[index].load.sample(motors),
    )
    for (const team of this.sides) {
      team.tick()
      team.supply(this.notes, manual && team === this.home, this.bodies)
    }
    this.referee.contacts(dt)
    // A Note belongs to neither alliance. Resolve one flight once and
    // credit the opening it actually crosses, even on an errant pass.
    for (const n of this.notes) {
      if (n.state !== 'floor' && n.state !== 'flight') continue
      const team = this.away && X(this.side, n.x) > LENGTH / 2 ? this.away : this.home
      const score = loose(n, team.side, this.bodies, dt, this.bodies.length, this.referee.touch)
      if (score && team.credit(n, score)) {
        const entry = this.latest.get(n.id)
        if (entry) entry.launch.scored = score
      }
    }
    // Alternate priority for simultaneous intake claims. A contested
    // Note can enter one mechanism only, never two on the same tick.
    const first = this.away && draw(this.seed, 300000 + this.ticks) < 0.5 ? 1 : 0
    for (let j = 0; j < this.sides.length; j++) {
      const team = this.sides[(j + first) % this.sides.length]
      team.players.forEach((p, i) => {
        const before = p.held
        p.advance(
          dt,
          this.notes,
          p === this.player && manual,
          p === team.climber && team.climb > 0,
          this.time <= AUTO_SECONDS,
        )
        if (before && !p.held) {
          this.referee.release(before, p.body)
          this.latest.set(before.id, { team, launch: team.launch(i, p, before) })
        } else if (!before && p.held) {
          this.referee.touch(p.held, p.body)
          const previous = this.latest.get(p.held.id)
          if (previous && previous.team !== team) {
            team.steals++
            team.takeaways[i]++
            if (previous.launch.target === 'pass') previous.launch.intercepted = true
          }
          if (previous?.launch.target === 'pass') previous.launch.receivedBy = team.names[i]
        }
      })
    }
    separateNotes(this.notes, this.referee.push)
    this.referee.checkNotes()
    if (this.ticks % 9 === 8) this.observe()
    if (this.match.phase === 'done') this.action = 'Match complete'
  }
}
