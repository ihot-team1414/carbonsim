import type { Body } from '../../shared/physics'
import { Simulation } from '../../shared/physics/rigid'
import { nextSeed, Perception } from '../../shared/sim'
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
import { FIELD } from './field'
import { Stock } from './notes'
import { crescendo, staging } from './pieces'
import type { Player } from './robot'
import type { Command2024, GameOptions, Note, Mode2024, Role, Launch } from './types'
export type * from './types'

/** One step of the world. */
export const tickSeconds = 1 / 120
// Decisions at 30 Hz and cameras at 20 Hz, in ticks.
const decideEvery = 4,
  observeEvery = 6
const { abs, cos, sin } = Math
/** Which way a bump pushed a robot: square to the side of its bumper that took it. */
function pushed(b: Body, x: number, z: number) {
  const c = cos(b.yaw),
    s = sin(b.yaw)
  const along = (x - b.x) * c + (z - b.z) * s,
    across = (z - b.z) * c - (x - b.x) * s
  const u = abs(along) > abs(across) ? -Math.sign(along) : 0,
    v = u ? 0 : -Math.sign(across)
  return { x: u * c - v * s, z: u * s + v * c }
}

/** Await `loadPhysics()` before the first game, and `dispose` of each. */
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
  /** One world for every robot, Note and field part. Only forces move them. */
  readonly simulation = new Simulation({ ...crescendo, walls: FIELD, rate: 1 / tickSeconds })
  readonly stock: Stock
  get notes(): Note[] {
    return this.stock.notes
  }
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
  /** In the order of the robots in the world. */
  readonly players: Player[]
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
    return this.player.climber.height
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
  /** Where 1414 is aiming its pass. */
  get passTarget() {
    return this.player.passMark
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
    this.stock = new Stock(this.simulation.world, this.seed)
    for (const position of staging) this.stock.add({ position })
    this.home = new Alliance2024(
      this.side,
      this.seed,
      this.role,
      this.traffic,
      opening,
      false,
      this.simulation,
      this.stock,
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
        this.simulation,
        this.stock,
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
    this.referee = new Referee(this.sides, this.stock)
    this.player = this.home.lead
    this.robot = this.player.body
    this.players = this.sides.flatMap((t) => t.players)
    this.peerPlayers = this.players.slice(1)
    this.peers = this.peerPlayers.map((p) => p.body)
    this.bodies = [this.robot, ...this.peers]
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

  dispose() {
    this.simulation.free()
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
    const { dt } = this.simulation.world
    while (this.accrued + 1e-10 >= dt && this.match.phase !== 'done') {
      this.accrued -= dt
      const manual = this.liveDrive
      const changed = manual !== this.lastManual
      if (changed) this.home.clearCalls()
      if (changed && (this.role === 'cleanup' || this.home.tactic === 'steal'))
        this.home.resetPilot()
      this.lastManual = manual
      if (changed || this.ticks % decideEvery === 0) {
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
    const { simulation, players, stock, referee } = this
    const { dt } = simulation.world
    for (const team of this.sides) team.prepare(manual && team === this.home)
    const drives = players.map((p) => p.request())
    for (const p of players)
      p.work(dt, this.time, p === this.player && manual, this.time <= AUTO_SECONDS)
    simulation.step(
      drives,
      (i, j, { x, z, impulse }) => {
        const a = players[i],
          b = players[j]
        referee.impact(a, b)
        for (const p of [a, b]) {
          const away = pushed(p.body, x, z)
          p.evasion?.hit(away.x, away.z, impulse)
          p.impact += impulse
        }
      },
      (i, wheels) => players[i].effort(wheels),
    )
    for (const team of this.sides) {
      team.tick()
      team.supply(manual && team === this.home, this.bodies)
    }
    referee.contacts(dt)
    // Read every robot's sensors before any Note changes hands.
    const readings = players.map((p) => p.sense())
    const grasps = readings.flatMap(({ grasp }) => grasp ?? [])
    for (const { note, side, goal } of stock.sync(grasps, this.time)) {
      const team = this.sides.find((t) => t.side === side)
      if (!team?.credit(goal)) continue
      const entry = this.latest.get(note.id)
      if (entry) entry.launch.scored = goal
    }
    for (const { end, at } of stock.returned.splice(0))
      this.sides.find((t) => t.side === end)?.carry(at)
    readings.forEach(({ grasp, launched }, k) => {
      const p = players[k]
      const team = this.sides.find((t) => t.players.includes(p))!
      const i = team.players.indexOf(p)
      const before = p.held
      const now = grasp && this.notes.find((n) => n.piece === grasp.piece)
      p.take(now)
      if (launched) {
        referee.release(launched, p.body)
        this.latest.set(launched.id, { team, launch: team.launch(i, p, launched) })
        p.fired()
      } else if (now && before !== now) {
        referee.touch(now, p.body)
        const previous = this.latest.get(now.id)
        if (previous && previous.team !== team) {
          team.steals++
          team.takeaways[i]++
          if (previous.launch.target === 'pass') previous.launch.intercepted = true
        }
        if (previous?.launch.target === 'pass') previous.launch.receivedBy = team.names[i]
      }
    })
    this.touches()
    referee.checkNotes()
    if (this.ticks % observeEvery === observeEvery - 1) this.observe()
    if (this.match.phase === 'done') this.action = 'Match complete'
  }

  // Loose Notes that a robot or another Note is pushing, for the referee.
  private touches() {
    const { world } = this.simulation
    for (const n of this.notes) {
      if ((n.state !== 'floor' && n.state !== 'flight') || n.asleep || n.y > 0.5) continue
      for (const other of world.touching(n.piece)) {
        if (other.type === 'robot') this.referee.touch(n, this.players[other.id].body)
        else if (other.type === 'piece') {
          const m = this.notes.find((m) => m.piece === other.id)!
          const closing = n.vx * (m.x - n.x) + n.vz * (m.z - n.z)
          if (closing > 0) this.referee.push(n, m)
        }
      }
    }
  }
}
