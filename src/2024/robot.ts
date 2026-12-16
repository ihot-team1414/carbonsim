import { Evasion } from './evasion'
import { DriveLoad } from './load'
import { roster } from './performance'
import { stop, type Body } from '../../shared/physics'
import { FlightCamera } from './flights'
import { Sight } from './vision'
import { robot2024 as cad } from './calibration'
import { canFeedHome, wingEdge } from './zones'
import { AMPS, X, type Alliance, type XZ } from './field'
import {
  ampDock,
  capture,
  carried,
  clearSpeaker,
  floorNote,
  release,
  sampleExit,
  shotMargin,
  SHOOTER,
  solveShot,
  stagingSpots,
} from './notes'
import type { Aim, Command2024, Note, PassVision } from './types'

const { abs, atan2, cos, hypot, max, min, PI, sin, sqrt } = Math
const slew = (current: number, target: number, step: number) =>
  current + min(step, max(-step, target - current))
const angle = (a: number) => atan2(sin(a), cos(a))
export const turn = (error: number) => Math.sign(error) * min(abs(error) * 7, sqrt(13 * abs(error)))

// Independent sensors, actuators and possession. The same mechanism runs
// on the pilot, driver and teammates regardless of their current jobs.
export class Player {
  get margin() {
    return shotMargin(this.body, this.side, this.solution, this.impact, this.performance.precision)
  }
  readonly body: Body
  private camera: Sight
  readonly evasion?: Evasion
  readonly flights: FlightCamera
  get lookahead() {
    return this.slot < 3
  }
  // The previous rival policy tracked flights for interceptions only.
  landings(time: number) {
    return this.lookahead ? this.flights.snapshot(time) : []
  }
  command: Command2024 = {}
  held?: Note
  target: Aim = 'speaker'
  passTarget: XZ
  passes = 0
  readonly load = new DriveLoad()
  impact = 0
  pinCount?: { started: number; seconds: number } // public count, zero while paused, absent once clear
  private serial = 0
  get releases() {
    return this.serial
  }
  pitch = cad.pitch
  speed = 0
  intake = 0
  ready = false
  solution
  private coast?: XZ
  private readonly ampPreset
  constructor(
    readonly side: Alliance,
    x: number,
    z: number,
    private seed: number,
    private slot: number,
    notes: Note[],
    readonly perfect = false,
    readonly performance = roster[slot] ?? roster[0],
    passVision: PassVision = 'area',
  ) {
    this.camera = new Sight(perfect)
    // Slot zero stays with 1414 through every job change and team color.
    this.flights = new FlightCamera(perfect, slot !== 0 && passVision === 'area')
    if (this.lookahead) this.evasion = new Evasion()
    this.body = {
      ...stop,
      x: X(side, x),
      z,
      yaw: side === 'blue' ? 0 : PI,
      half: cad.halfWidth,
      mass: 52,
    }
    this.held = floorNote(notes.length, this.body)
    this.held.state = 'held'
    carried(this.held, this.body, this.pitch)
    notes.push(this.held)
    this.passTarget = stagingSpots(side)[0]
    this.solution = solveShot(this.body, side)
    this.ampPreset = solveShot({ ...this.body, ...ampDock(side) }, side, 'amp')
  }

  observe(time: number, notes: Note[]) {
    this.flights.record(time, this.body, notes)
    this.camera.record(
      time,
      notes.map((n) => (n.state === 'floor' && this.camera.visible(this.body, n) ? n : undefined)),
    )
  }
  floor(time: number) {
    return this.camera.snapshot(time)?.centers.flatMap((p, id) => (p ? [{ ...p, id }] : [])) ?? []
  }
  private solve(b: Body) {
    return solveShot(b, this.side, this.target, this.passTarget)
  }
  // Continue tracking during the feed. Feed forward the change in bearing
  // due to translation, in addition to correcting the measured heading.
  request() {
    const c = this.command,
      b = this.body
    if (this.held?.state !== 'feed') this.target = c.target ?? this.target
    const tracking = c.aim || !!this.coast
    let omega = c.omega ?? 0
    if (tracking) {
      const sol = this.solve(b)
      omega = turn(angle(sol.yaw - b.yaw))
      if (this.target === 'speaker') {
        const dt = 1 / 30
        const next = this.solve({ ...b, x: b.x + b.vx * dt, z: b.z + b.vz * dt })
        omega += angle(next.yaw - sol.yaw) / dt
      }
    }
    // Scale cruising commands, leaving fine alignment, velocity compensation
    // and the measured velocity through a committed feed intact.
    const speed = hypot(c.vx ?? 0, c.vz ?? 0)
    const scale = 1 + (this.performance.pace - 1) * min(1, max(0, (speed - 1.5) / 2))
    const request = {
      vx: this.coast?.x ?? (c.vx ?? 0) * scale,
      vz: this.coast?.z ?? (c.vz ?? 0) * scale,
      omega,
    }
    this.evasion?.unload(request)
    return request
  }

  advance(dt: number, notes: Note[], manual: boolean, climbing: boolean, auto: boolean) {
    const c = this.command,
      b = this.body
    if (climbing) this.load.current = this.load.torque = 0
    this.load.observe(
      b,
      c,
      dt,
      this.performance.pace,
      !auto &&
        !manual &&
        !climbing &&
        !this.pinCount &&
        this.held?.state !== 'feed' &&
        this.held?.state !== 'intake',
    )
    this.impact *= Math.exp(-dt / 0.3)
    const spinning = c.aim || c.shoot || this.held?.state === 'feed'
    const sol = (this.solution = this.solve(b))
    // Raise the arm during final approach. Only the live, measured
    // solution can authorize a feed, including the motion check below.
    const preset =
      !manual &&
      !climbing &&
      !spinning &&
      this.held &&
      c.target === 'amp' &&
      hypot(b.x - AMPS[this.side].x, b.z) < 2.8
    // Preparation runs in parallel with the turn. Only the measured
    // solution below can authorize release.
    const setup = preset ? this.ampPreset : spinning ? sol : c.preparePass
    this.pitch = slew(this.pitch, climbing ? 1.72 : (setup?.pitch ?? cad.pitch), dt * SHOOTER.slew)
    this.speed = slew(this.speed, setup?.speed ?? 0, dt * SHOOTER.spinUp)
    this.intake = slew(this.intake, c.intake || this.held?.state === 'intake' ? 1 : 0, dt * 8)
    if (!this.held && this.intake > 0.3) {
      const n = notes.find((n) => n.state === 'floor' && capture(n, b))
      if (n) {
        this.held = n
        n.state = 'intake'
        n.progress = 0
      }
    }
    const n = this.held
    const spun = abs(this.speed - sol.speed) < 0.12 && abs(this.pitch - sol.pitch) < 0.01
    this.ready =
      n?.state === 'held' &&
      spun &&
      sol.reachable &&
      ((this.target === 'pass' && X(this.side, this.passTarget.x) > wingEdge) ||
        canFeedHome(this.side, b, auto, SHOOTER.feedSeconds)) &&
      (this.target === 'speaker'
        ? this.clearAtRelease()
        : abs(angle(sol.yaw - b.yaw)) < 0.017 && abs(b.omega) < 0.16)
    if (!n) return
    if (n.state === 'held' && c.shoot && (c.aim ? this.ready : spun)) {
      n.state = 'feed'
      n.progress = 0
      // Maintain the planned field velocity through the indexer stroke.
      // Manual steering and any collision can still change the actual exit.
      if (!manual && this.target !== 'amp') this.coast = { x: b.vx, z: b.vz }
    }
    if (n.state === 'intake' || n.state === 'feed')
      n.progress = min(
        1,
        n.progress + dt / (n.state === 'feed' ? SHOOTER.feedSeconds : SHOOTER.intakeSeconds),
      )
    carried(n, b, this.pitch)
    if (n.progress < 1) return
    if (n.state === 'feed') {
      const channel = 100000 + this.slot * 10000 + 6 * this.serial++
      release(
        n,
        b,
        this.pitch,
        this.speed,
        sampleExit(this.seed, channel, b, this.target, this.impact, this.performance.precision),
      )
      if (this.target === 'pass') this.passes++
      this.held = undefined
      this.coast = undefined
    } else n.state = 'held'
  }

  private clearAtRelease() {
    const b = this.body,
      dt = SHOOTER.feedSeconds
    const next = { ...b, x: b.x + b.vx * dt, z: b.z + b.vz * dt, yaw: b.yaw + b.omega * dt }
    const sol = this.solve(next)
    // A robot braking out of a fast turn will not continue at constant
    // angular rate. Require an open line now as well as at feed completion.
    return (
      sol.reachable &&
      clearSpeaker(b, this.side, this.pitch, this.speed) &&
      abs(angle(b.yaw - this.solution.yaw)) < 0.07 &&
      abs(sol.pitch - this.pitch) <= dt * SHOOTER.slew &&
      abs(sol.speed - this.speed) <= dt * SHOOTER.spinUp &&
      clearSpeaker(next, this.side, sol.pitch, sol.speed)
    )
  }
}
