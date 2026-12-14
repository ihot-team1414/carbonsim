import { DriveWorld, stop, type Body } from '../../shared/physics'
import { DelayedCenters, Perception, STEP_SECONDS } from '../../shared/sim'
import { Traffic } from './traffic'
import { Auto2024 } from './auto'
import { robot2024 as cad } from './calibration'
import { FIELD, SPEAKERS, SOURCES, STAGES, START_NOTES, X, sign, type XZ } from './field'
import {
  SHOOTER,
  separateNotes,
  capture,
  carried,
  floorNote,
  loose,
  release,
  solveShot,
  stagingArea,
  stagingSpots,
} from './notes'
import { Match2024 } from './rules'
import type { Command2024, GameOptions, Note, Aim, Mode2024 } from './types'
export type * from './types'

const { sin, cos, hypot, atan2, abs, min, max, PI } = Math
const slew = (current: number, target: number, step: number) =>
  current + min(step, max(-step, target - current))
const dist = (a: XZ, b: XZ) => hypot(a.x - b.x, a.z - b.z)
const dt = STEP_SECONDS

export class Game2024 {
  readonly side
  readonly seed
  readonly traffic
  readonly match
  readonly robot: Body
  readonly peers: Body[] = []
  readonly notes: Note[]
  // Same motor, gearing, module spacing and limits as the 2023 drive.
  readonly world = new DriveWorld(FIELD)
  private partners?: Traffic
  get supplyPasses() {
    return this.partners?.passes ?? 0
  }
  private camera = new DelayedCenters()
  private tracker: Perception
  private pilot = new Auto2024()
  private lastMode: Mode2024
  private ticks = 0
  private accrued = 0
  private command: Command2024 = {}
  private restock = 0
  private sourceLeft = 45
  mode: Mode2024
  held?: Note
  target: Aim = 'speaker'
  private spots: XZ[]
  private reserved = 0
  passes = 0
  credits: number[] = []
  autoAmplify = true
  get passTarget() {
    return this.spots[this.reserved % this.spots.length]
  }
  get staged() {
    return this.notes.filter(
      (n) => n.state === 'floor' && stagingArea(n, this.side) && hypot(n.vx, n.vz) < 0.15,
    ).length
  }
  pitch = cad.pitch
  speed = 0
  intake = 0
  climb = 0
  ready = false
  action = 'Preload'
  solution
  get estimate() {
    return this.tracker.snapshot(this.time)
  }
  get time() {
    return this.match.elapsed
  }
  get path() {
    return this.mode === 'auto' ? this.pilot.path : []
  }
  constructor(options: GameOptions = {}) {
    this.seed = options.seed ?? 1414
    this.tracker = new Perception(this.seed)
    this.side = options.side ?? 'blue'
    this.spots = stagingSpots(this.side)
    this.mode = this.lastMode = options.mode ?? 'auto'
    this.traffic = options.traffic ?? true
    this.match = new Match2024(this.side)
    this.robot = {
      ...stop,
      x: X(this.side, 1.43),
      z: SPEAKERS[this.side].z,
      yaw: this.side === 'blue' ? 0 : PI,
      half: cad.halfWidth,
      mass: 52,
    }
    this.solution = solveShot(this.robot, this.side)
    if (this.traffic) {
      this.partners = new Traffic(this.side, this.seed)
      this.peers = this.partners.bodies
    }
    this.notes = START_NOTES.map((p, id) => floorNote(id, p))
    this.held = floorNote(this.notes.length, this.robot)
    this.held.state = 'held'
    carried(this.held, this.robot, this.pitch)
    this.notes.push(this.held)
    this.observe()
  }
  private observe() {
    this.camera.record(
      this.time,
      this.notes.map((n) => (n.state === 'floor' && dist(n, this.robot) < 7.5 ? n : undefined)),
    )
    this.tracker.record(this.time, { own: this.robot, peers: this.peers })
  }
  private decide() {
    const frame = this.camera.snapshot(this.time)
    this.command = this.pilot.command({
      time: this.time,
      side: this.side,
      seed: this.seed,
      robot: { ...this.robot },
      traffic: this.traffic,
      passes: this.reserved,
      passTarget: this.passTarget,
      autoAmplify: this.autoAmplify,
      notes: frame?.centers.flatMap((p, id) => (p ? [{ ...p, id }] : [])) ?? [],
      peers: this.tracker.snapshot(this.time).tracks,
      held: this.held?.state,
      ready: this.ready,
      target: this.target,
      solution: this.solution,
      match: this.match,
    })
    this.action = this.pilot.action
  }
  step(seconds: number, input: Command2024 = {}) {
    if (!Number.isFinite(seconds) || seconds <= 0) return
    this.accrued += seconds
    while (this.accrued + 1e-10 >= dt && this.match.phase !== 'done') {
      this.accrued -= dt
      const changed = this.mode !== this.lastMode
      if (changed) {
        this.pilot = new Auto2024()
        this.lastMode = this.mode
      }
      if (this.mode === 'auto' && (changed || this.ticks % 6 === 0)) this.decide()
      if (input.amplify && this.mode === 'auto') this.match.amplify()
      this.advance(this.mode === 'auto' ? this.command : input)
      this.ticks++
    }
  }
  private advance(c: Command2024) {
    const b = this.robot,
      m = this.match
    if (m.endgame === 'climb') c = {}
    if (this.held?.state !== 'feed') this.target = c.target ?? this.target
    if (c.amplify) m.amplify()
    if (m.amplified) this.reserved = 0
    const sol = (this.solution = solveShot(b, this.side, this.target, this.passTarget))
    const error = atan2(sin(sol.yaw - b.yaw), cos(sol.yaw - b.yaw))
    const request = {
      vx: c.vx ?? 0,
      vz: c.vz ?? 0,
      omega: c.aim
        ? Math.sign(error) * min(7 * abs(error), Math.sqrt(13 * abs(error)))
        : (c.omega ?? 0),
    }
    const bodies = [b, ...this.peers]
    const traffic = this.partners?.requests(this.time, this.notes) ?? []
    if (m.endgame === 'climb') this.world.step(this.peers, traffic, dt)
    else this.world.step(bodies, [request, ...traffic], dt)
    m.tick(dt, b)
    if (
      c.climb &&
      m.phase === 'endgame' &&
      hypot(b.vx, b.vz) < 0.25 &&
      dist(b, STAGES[this.side].center) < 0.96
    ) {
      this.climb = min(1, this.climb + dt / 2)
      if (this.climb === 1) {
        m.endgame = 'climb'
        Object.assign(b, stop)
      }
    } else if (m.endgame !== 'climb') this.climb = 0
    const spinning = c.aim || c.shoot || this.held?.state === 'feed'
    this.pitch = slew(
      this.pitch,
      this.climb > 0 ? 1.72 : spinning ? sol.pitch : cad.pitch,
      dt * SHOOTER.slew,
    )
    this.speed = slew(this.speed, spinning ? sol.speed : 0, dt * SHOOTER.spinUp)
    this.intake = slew(this.intake, c.intake || this.held?.state === 'intake' ? 1 : 0, dt * 8)
    const spun = abs(this.speed - sol.speed) < 0.12 && abs(this.pitch - sol.pitch) < 0.01
    this.ready =
      this.held?.state === 'held' &&
      spun &&
      sol.reachable &&
      abs(error) < 0.017 &&
      abs(b.omega) < 0.16
    if (this.mode === 'manual')
      this.action = c.shoot
        ? 'Fire'
        : c.aim
          ? 'Tracking ' + this.target
          : c.intake
            ? 'Collect'
            : 'Driver control'
    const chute = SOURCES[this.side].feed
    const feed =
      this.partners?.delivery(this.time, this.notes) ??
      (!this.held &&
      dist(b, chute) < 2.5 &&
      (!this.traffic || this.mode === 'manual') &&
      !this.notes.some((n) => n.state === 'floor' && dist(n, chute) < 1.6)
        ? chute
        : undefined)
    if (feed && m.phase !== 'auto' && this.time >= this.restock && this.sourceLeft) {
      const dx = sign(this.side) * 0.62,
        dz = 0.42
      const note = floorNote(this.notes.length, { x: feed.x + dx, z: feed.z + dz })
      const scale = Math.sqrt(6 / hypot(dx, dz))
      note.vx = -dx * scale
      note.vz = -dz * scale
      this.notes.push(note)
      this.sourceLeft--
      this.restock = this.time + 1.25
    }
    for (const n of this.notes) {
      if (n.state === 'scored') continue
      if (n.state === 'floor' && !this.held && this.intake > 0.3 && capture(n, b)) {
        this.held = n
        n.state = 'intake'
        n.progress = 0
      }
      if (n === this.held) {
        if (n.state === 'held' && c.shoot && (c.aim ? this.ready : spun)) {
          n.state = 'feed'
          n.progress = 0
        }
        if (n.state === 'intake' || n.state === 'feed')
          n.progress = min(
            1,
            n.progress + dt / (n.state === 'feed' ? SHOOTER.feedSeconds : SHOOTER.intakeSeconds),
          )
        carried(n, b, this.pitch)
        if (n.progress >= 1) {
          if (n.state === 'feed') {
            release(n, b, this.pitch, this.speed)
            if (this.target === 'pass') {
              this.passes++
              this.reserved++
            }
            this.held = undefined
          } else n.state = 'held'
        }
      } else if (n.state === 'floor' || n.state === 'flight') {
        const score = loose(n, this.side, bodies, dt, this.traffic ? 3 : 1)
        if (score) {
          const at = this.time - dt * (1 - n.progress)
          if (m.scoreNote(score, at)) this.credits.push(at)
        }
      }
    }
    this.partners?.advance(this.time, dt, this.notes)
    separateNotes(this.notes)
    if (this.ticks % 9 === 8) this.observe()
    if (m.phase === 'done') this.action = 'Match complete'
  }
}
