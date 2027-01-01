import { Evasion } from './evasion'
import { DriveLoad } from './load'
import { roster } from './performance'
import type { Body, Twist } from '../../shared/physics'
import type { RigidRobot, Simulation, WheelDrive } from '../../shared/physics/rigid'
import { compose, relative } from '../../shared/physics/rigid/math'
import { Climber } from './climb'
import { FlightCamera } from './flights'
import { Sight } from './vision'
import { robot2024 as cad } from './calibration'
import { canFeedHome, wingEdge } from './zones'
import { AMPS, X, type Alliance, type XZ } from './field'
import {
  ampWall,
  clearSpeaker,
  passMark,
  sampleError,
  shotMargin,
  SHOOTER,
  solveShot,
  stagingSpots,
  type Grasp,
  type Stock,
} from './notes'
import { encore, hookPoses, loaded, travel } from './robots/encore'
import type { Aim, Command2024, Note, PassVision } from './types'

const { abs, atan2, cos, hypot, max, min, PI, sin, sqrt } = Math
const slew = (current: number, target: number, step: number) =>
  current + min(step, max(-step, target - current))
const angle = (a: number) => atan2(sin(a), cos(a))
export const turn = (error: number) => Math.sign(error) * min(abs(error) * 7, sqrt(13 * abs(error)))

const fastest = 14 // m/s, the flywheels' tread speed at full output
const flywheels = encore.rollers.flatMap(({ id }, i) => (id.startsWith('flywheel') ? [i] : []))
const shafts = encore.rollers.map((r) => r.id)
/** Outputs for a shot. The conveying shafts are off until the feed. */
const outputs = (tread: number, feed: number) =>
  Object.fromEntries(shafts.map((id, i) => [id, flywheels.includes(i) ? tread / fastest : feed]))
/** The belts below the shooter, run backward to drop a second Note out of the front. */
const spit = Object.fromEntries(
  encore.rollers.flatMap(({ id, link }) =>
    link === 'base' && id !== 'ramp upper' ? [[id, -1] as const] : [],
  ),
)
const seated = 0.12 // m from its seat at which a Note still breaks the shooter's beam
const gone = 0.34 // m from its seat at which it has passed the flywheels
const patience = 0.55 // s before a pilot calls a feed jammed
// The shooter stays up behind a Note in the Amp until the robot has backed away, or
// for this many seconds. Coming down at the wall it drags the Note back out.
const backstop = 2.5
const swallow = 1.1 // s the belts get to seat a Note, three times what they need
const parting = { intake: 0.25, held: 0.6 } // s to get rid of a second Note before both have to go
const spitting = 1 // s at most to push a jammed Note back out of the front

// Independent sensors, actuators and possession. The same mechanism runs
// on the pilot, driver and teammates regardless of their current jobs.
export class Player {
  get margin() {
    return shotMargin(this.body, this.side, this.solution, this.impact, this.performance.precision)
  }
  readonly robot: RigidRobot
  readonly climber: Climber
  /** Measured by odometry and the gyro. The engine moves it. */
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
  /** Where the pilot wants a pass, and the nearest place to it that is open. */
  passTarget: XZ
  passMark: XZ
  passes = 0
  readonly load = new DriveLoad()
  impact = 0
  pinCount?: { started: number; seconds: number } // public count, zero while paused, absent once clear
  private serial = 0
  get releases() {
    return this.serial
  }
  /** Shooter elevation from its encoder, rad, and flywheel tread speed, m/s. */
  get pitch() {
    return cad.pitch + this.robot.joints[0]
  }
  get speed() {
    const { treads } = this.robot
    return flywheels.reduce((sum, i) => sum + treads[i], 0) / flywheels.length
  }
  /** Share of full speed of the front rollers. */
  get intake() {
    return this.robot.treads[0] / encore.rollers[0].speed
  }
  ready = false
  /** On its side or upside down. Nobody may touch it before the match ends. */
  get fallen() {
    return !this.robot.hanging && this.sim.support(this.robot.id).phase === 'tipped'
  }
  solution
  /** Setpoint for the flywheels. The wheels lag behind it. */
  private tread = 0
  private collecting = false
  /** A second Note is in the belts. Robots may only control one. */
  private extra = false
  private doubled?: number
  private feeding?: number
  /** When the belts got hold of a Note that is not in its seat yet. */
  private drawing?: number
  /** When the belts stop running backward to clear a jam. */
  private clearing?: number
  private coast?: XZ
  private clock = 0
  private piloted = true
  /** Until when the shooter stays up at the Amp. */
  private staying = 0
  private error
  private joints?: readonly number[]
  constructor(
    readonly side: Alliance,
    x: number,
    z: number,
    private seed: number,
    private slot: number,
    private readonly sim: Simulation,
    private readonly stock: Stock,
    readonly perfect = false,
    readonly performance = roster[slot] ?? roster[0],
    passVision: PassVision = 'area',
  ) {
    this.camera = new Sight(perfect)
    // Slot zero stays with 1414 through every job change and team color.
    this.flights = new FlightCamera(perfect, slot !== 0 && passVision === 'area')
    if (this.lookahead) this.evasion = new Evasion()
    this.robot = sim.addRobot(performance.robot, {
      x: X(side, x),
      z,
      yaw: side === 'blue' ? 0 : PI,
    })
    this.body = sim.bodies[this.robot.id] as Body
    this.climber = new Climber(side, this.robot)
    const seat = compose(this.robot.link('shooter'), loaded)
    this.held = stock.add({ ...seat, bend: loaded.bend })
    this.held.state = 'held'
    this.passTarget = this.passMark = stagingSpots(side)[0]
    this.solution = solveShot(this.body, side)
    this.error = this.misread()
  }
  private misread() {
    const channel = 100000 + this.slot * 10000 + 6 * this.serial
    return sampleError(this.seed, channel, this.performance.precision)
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
    return solveShot(b, this.side, this.target, this.passMark)
  }
  /** Heading as the robot reads it. */
  private get heading() {
    return this.body.yaw + this.error.yaw
  }

  /** Still at the Amp, with the shooter up behind the Note it left there. */
  private get atAmp() {
    return !this.held && this.clock < this.staying && this.body.z < ampWall + 0.12
  }

  // Continue tracking during the feed. Feed forward the change in bearing
  // due to translation, in addition to correcting the measured heading.
  request(): Twist {
    const c = this.command,
      b = this.body
    if (this.held?.state !== 'feed') {
      this.target = c.target ?? this.target
      if (this.held && this.target === 'pass')
        this.passMark = passMark(b, this.side, this.passTarget)
    }
    const climb = this.climber.run(b, !!c.climb)
    this.joints = climb?.joints
    if (climb) return climb.drive
    // Straight back first, or the raised shooter sweeps the Note out of the Amp.
    if (this.piloted && this.atAmp)
      return { vx: 0, vz: 1.8, omega: turn(angle(-PI / 2 - this.heading)) }
    const tracking = c.aim || !!this.coast
    let omega = c.omega ?? 0
    if (tracking) {
      const sol = this.solve(b)
      omega = turn(angle(sol.yaw - this.heading))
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

  /** Set the shooter, hook and rollers for the next tick. */
  work(dt: number, time: number, manual: boolean, auto: boolean) {
    const c = this.command,
      b = this.body,
      { robot, error } = this
    const climbing = !!this.joints
    this.clock = time
    this.piloted = !manual
    this.load.observe(
      b,
      c,
      dt,
      this.performance.pace,
      !auto &&
        !manual &&
        !climbing &&
        !this.pinCount?.seconds &&
        this.held?.state !== 'feed' &&
        this.held?.state !== 'intake',
    )
    this.impact *= Math.exp(-dt / 0.3)
    const n = this.held
    const aboard = !!n && n.state !== 'intake' && this.clearing === undefined
    const spinning = aboard && (c.aim || c.shoot || n.state === 'feed')
    const sol = (this.solution = this.solve(b))
    // Raise the arm during final approach. Only the live, measured
    // solution can authorize a feed, including the motion check below.
    const near = hypot(b.x - AMPS[this.side].x, b.z) < 2.2
    const preset = !manual && !spinning && aboard && c.target === 'amp' && near
    // Preparation runs in parallel with the turn. Only the measured
    // solution below can authorize release.
    const setup = climbing
      ? undefined
      : spinning || preset
        ? sol
        : aboard
          ? c.preparePass
          : undefined
    const q = robot.joints[0]
    if (this.joints) robot.aim(this.joints)
    else if (!this.atAmp) {
      const amp = this.target === 'amp'
      const hook = setup ? (amp ? hookPoses.amp : hookPoses.shot) : hookPoses.folded
      robot.aim([setup ? travel(setup.pitch - error.pitch) : 0, hook])
    }
    this.tread = slew(this.tread, setup?.speed ?? 0, dt * SHOOTER.spinUp)
    // The belts only lead into the shooter while it is down.
    const collect =
      !climbing &&
      !aboard &&
      this.clearing === undefined &&
      q < 0.06 &&
      (!!c.intake || n?.state === 'intake')
    const aimed = setup && abs(q - travel(sol.pitch - error.pitch)) < 0.014
    const spun = !!aimed && abs(this.speed - sol.speed) < 0.03 * sol.speed
    this.ready =
      n?.state === 'held' &&
      spun &&
      !this.extra &&
      sol.reachable &&
      ((this.target === 'pass' && X(this.side, this.passMark.x) > wingEdge) ||
        canFeedHome(this.side, b, auto, SHOOTER.clearSeconds)) &&
      (this.target === 'speaker'
        ? this.clearAtRelease()
        : abs(angle(sol.yaw - this.heading)) < 0.03 && abs(b.omega) < 0.25)
    if (
      n?.state === 'held' &&
      c.shoot &&
      (c.aim ? this.ready : spun) &&
      this.feeding === undefined
    ) {
      this.feeding = time
      // Maintain the planned field velocity through the indexer stroke.
      // Manual steering and any collision can still change the actual exit.
      if (!manual && this.target !== 'amp') this.coast = { x: b.vx, z: b.vz }
    }
    if (this.feeding !== undefined && time - this.feeding > patience) {
      // A Note that went in crooked can wedge above the channel. Spit it out of
      // the front and collect it again.
      this.endFeed()
      this.clearing = time + spitting
    }
    if (n?.state !== 'intake' || !this.collecting) this.drawing = undefined
    else if (time - (this.drawing ??= time) > swallow) this.clearing = time + spitting
    // Two Notes wedge each other. Drop both, then pick one of them up again.
    if (!this.extra || this.clearing !== undefined) this.doubled = undefined
    else if (time - (this.doubled ??= time) > parting[n?.state === 'held' ? 'held' : 'intake'])
      this.clearing = time + spitting
    if (this.clearing !== undefined && ((!n && !robot.gripping.length) || time > this.clearing))
      this.clearing = undefined
    if (this.clearing !== undefined) {
      if (q < 0.06) robot.runRollers(outputs(0, -1))
      else robot.stop()
      this.collecting = false
    } else if (this.feeding !== undefined) {
      robot.runRollers(outputs(this.tread * (1 + error.speed), 1))
      this.collecting = false
    } else if (collect || (aboard && q < 0.06 && !this.gripped(n.piece))) {
      // The same belts draw a Note back onto its seat after a jam or a knock.
      if (!this.collecting) robot.intake('note')
      this.collecting = true
    } else if (aboard && this.extra) {
      robot.runRollers({ ...outputs(this.tread * (1 + error.speed), 0), ...spit })
      this.collecting = false
    } else {
      if (this.tread > 0.05) robot.runRollers(outputs(this.tread * (1 + error.speed), 0))
      else robot.stop()
      this.collecting = false
    }
  }
  private endFeed() {
    this.feeding = undefined
    this.coast = undefined
  }

  /** Distance of a Note from where the shooter carries it. */
  private offSeat(n: Pick<Note, 'x' | 'y' | 'z'>) {
    const at = relative(this.robot.link('shooter'), {
      position: [n.x, n.y, n.z],
      rotation: [0, 0, 0, 1],
    }).position
    const [x, y, z] = loaded.position
    return hypot(at[0] - x, at[1] - y, at[2] - z)
  }
  private gripped(piece: number) {
    return this.robot.held.some((p) => p.id === piece)
  }
  /** After a tick: which Note the robot has, from its beam and roller currents. */
  sense(): { grasp?: Grasp; launched?: Note } {
    const { robot, sim } = this
    const pressed = robot.gripping.map((g) => g.piece)
    const near = new Set([...pressed, ...robot.held.map((p) => p.id)])
    if (this.held) near.add(this.held.piece)
    let best: Grasp | undefined,
      least = Infinity
    for (const piece of near) {
      const p = sim.world.get(piece)
      if (!p) continue
      const [x, y, z] = p.position
      const off = this.offSeat({ x, y, z })
      const own = this.held?.piece === piece
      if (this.feeding !== undefined && own) {
        if (off > gone && !pressed.includes(piece)) {
          const note = this.held
          this.endFeed()
          return { launched: note }
        }
        if (off < 1) return { grasp: { piece, state: 'feed' } }
      }
      // A Note is aboard once the stopped belts hold it, until it has left its
      // seat. Before that it has to be past the front rollers, on its way up.
      const aboard = this.gripped(piece) || (own && this.held!.state === 'held' && off < seated)
      const [ahead, up] = relative(robot.link('base'), p).position
      // Run over, and flat on the carpet below the belts.
      const under = ahead < cad.intakeX - 0.1 && up < 0.05
      const inside = !under && ahead < cad.intakeX + 0.06
      // One that slipped off its seat goes back to the belts.
      const loose = own && off < gone && !under
      const state = aboard
        ? 'held'
        : loose || (this.collecting && pressed.includes(piece) && inside)
          ? 'intake'
          : undefined
      if (state && off < least) {
        least = off
        best = { piece, state }
      }
    }
    this.extra = !!best && [...near].some((piece) => piece !== best!.piece)
    return { grasp: best }
  }
  /** Keep hold of whatever the sensors found. */
  take(note: Note | undefined) {
    if (!note) this.endFeed()
    this.held = note
  }
  /** Count a shot and start the next possession with a fresh set of errors. */
  fired() {
    this.serial++
    if (this.target === 'pass') this.passes++
    if (this.target === 'amp') this.staying = this.clock + backstop
    this.error = this.misread()
  }
  /** Motor effort over the last tick. */
  effort(wheels: readonly WheelDrive[]) {
    this.load.sample(wheels.map((w) => ({ torque: w.force * cad.wheelRadius, current: w.amps })))
  }

  private clearAtRelease() {
    const b = { ...this.body, yaw: this.heading },
      dt = SHOOTER.feedSeconds
    const next = { ...b, x: b.x + b.vx * dt, z: b.z + b.vz * dt, yaw: b.yaw + b.omega * dt }
    const sol = this.solve(next)
    // A robot braking out of a fast turn will not continue at constant
    // angular rate. Require an open line now as well as at feed completion.
    return (
      sol.reachable &&
      clearSpeaker(b, this.side, this.solution.pitch, this.solution.speed) &&
      abs(angle(b.yaw - this.solution.yaw)) < 0.05 &&
      abs(b.omega) < 0.9 &&
      clearSpeaker(next, this.side, sol.pitch, sol.speed)
    )
  }
}
