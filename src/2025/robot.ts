import { stop, type DriveLimits } from '../../shared/physics'
import type { Pose as Planar } from '../../shared/sim'
import {
  algaeOnArm,
  coralInSlot,
  design,
  driveAcceleration,
  extension,
  reefSpec,
  folded,
  frontLift,
  handover,
  inch,
  contactX,
  onPath,
  pathLength,
  poses,
  degree,
  toField,
  travelAt,
  turnToField,
  type Local,
  type Point3,
  type PoseName,
} from './design'
import { ballContact, wheelSpin } from './aim'
import { hang, LATCH_X, type Hang } from './climb'
import {
  CORAL_LENGTH,
  CORAL_RADIUS,
  FACES,
  REEFS,
  PROCESSORS,
  ALGAE_RADIUS,
  CAGES,
  LENGTH,
  STATIONS,
  sides,
  type Alliance,
  type XZ,
} from './field'
import { clear, foldClear, Joint, Lift } from './mechanism'
import { atollLimits, MASS } from './drivetrain'
import { Dice, type Algae, type Coral, type Footprint, type Pieces } from './pieces'

const { abs, cos, exp, hypot, max, min, sin, sqrt } = Math

export type IntakeMode = 'stow' | 'floor'
export type Command = {
  vx: number
  vz: number
  omega: number
  pose: PoseName
  intake: IntakeMode
  /** Run the front rollers. */
  collect?: boolean
  /** Reverse the front rollers. */
  purge?: boolean
  /** Turn the tool wheels inward to take a ball. */
  grab?: boolean
  /** Release whatever the tool holds. */
  eject?: boolean
  climb?: 'out' | 'pull'
}
export const idle: Command = { ...stop, pose: 'hover', intake: 'stow' }

const tags = Object.fromEntries(
  sides.map((side) => [
    side,
    [
      ...STATIONS[side].map((s) => s.center),
      PROCESSORS[side],
      // One on each side of the truss above either half of the Barge.
      { x: LENGTH / 2, z: CAGES.blue[1].z },
      { x: LENGTH / 2, z: CAGES.red[1].z },
    ],
  ]),
) as Record<Alliance, XZ[]>

// The pilot never reads the true pose. Tag fixes leave a slowly changing
// error, larger away from the Reef. A fixed error per match stands for camera
// calibration, and one per Reef face for tag placement. All are estimates.
export class Localizer {
  private drift = [0, 0, 0]
  private readonly bias: number[]
  private readonly tags: number[]
  constructor(private readonly dice: Dice) {
    this.bias = [dice.normal(0.007), dice.normal(0.007), dice.normal(0.0035)]
    this.tags = Array.from({ length: 12 }, () => dice.normal(0.006))
  }
  step(dt: number) {
    const keep = exp(-dt / 0.55)
    const fresh = sqrt(1 - keep * keep)
    for (let i = 0; i < 3; i++) this.drift[i] = keep * this.drift[i] + fresh * this.dice.normal()
  }
  read(b: Planar, side: Alliance): Planar {
    const c = REEFS[side]
    // Tags sit on the Reef, both stations, the processor and the Barge.
    const range = tags[side].reduce(
      (d, t) => min(d, hypot(b.x - t.x, b.z - t.z)),
      max(0, hypot(b.x - c.x, b.z - c.z) - 1.27),
    )
    const sigma = min(0.045, 0.009 + 0.01 * range)
    const face = (Math.round((3 * Math.atan2(b.z - c.z, b.x - c.x)) / Math.PI) + 6) % 6
    return {
      x: b.x + this.bias[0] + this.tags[face] + sigma * this.drift[0],
      z: b.z + this.bias[1] + this.tags[face + 6] + sigma * this.drift[1],
      yaw: b.yaw + this.bias[2] + 0.006 * this.drift[2],
    }
  }
}

type Load = {
  piece: Coral
  /** Into the pocket, caged and folding, fed up into the tool, gripped, leaving. */
  stage: 'intake' | 'caged' | 'hand' | 'slot' | 'exit'
  clock: number
  /** Metres along the intake path, then out of the tool. */
  travel: number
  speed: number
  /** Seating error in the slot, along robot x. */
  offset: number
  /** On the Branch, but still between the wheels. */
  threaded?: boolean
  /** Still moving when the rollers took it. */
  rolling?: boolean
  /** Sideways offset and heading error left from the carpet. */
  lateral: number
  skew: number
}
type Catch = { piece: Algae; clock: number; from?: Point3; travel: number; speed: number }
export type Release = {
  time: number
  what: 'coral' | 'algae'
  result: 'threaded' | 'hit' | 'free'
  piece: number
  aim: PoseName
}

const processorSpeed = 2.4,
  troughSpeed = 5 * 12 * inch, // slow enough to stay in the trough
  straighten = 600 * degree, // per second, both rollers pulling a tube flat
  centre = 1.4, // m/s toward the middle, along the side guides
  swingOut = 0.7, // seconds from the grip until the arm is clear
  ballGrab = 4.2 * inch // the jaws pull a ball in from this far
const rollerFront = design.rollers[0][0] + design.rollerRadius,
  plates = 10.45 * inch // outer face of the front roller arms in the CAD

// Chance that a tube goes from the carpet into the tool. The rates come from
// 9,360 rigid-body runs in tools/2025/physics, tabled by offset from the
// middle of the mouth, by angle, and by closing speed.
const between = (at: readonly number[], v: number) => {
  let i = 0
  while (i < at.length - 2 && v > at[i + 1]) i++
  return [i, min(1, max(0, (v - at[i]) / (at[i + 1] - at[i])))] as const
}
export function intakeOdds(skew: number, offset: number, closing: number) {
  const { offset_in, yaw_deg, held, speed_fps, by_speed } = design.odds
  const [i, u] = between(offset_in, offset / inch)
  const [j, v] = between(yaw_deg, abs(skew) / degree)
  const row = (r: number[]) => r[j] * (1 - v) + r[j + 1] * v
  const place = row(held[i]) * (1 - u) + row(held[i + 1]) * u
  const [k, w] = between(speed_fps, closing / (12 * inch))
  const pace = (by_speed[k] * (1 - w) + by_speed[k + 1] * w) / max(...by_speed)
  const edge = max(0, 1 - max(0, offset - design.mouth) / (3 * inch))
  return place * pace * edge
}

export class Atoll {
  readonly body: Footprint
  /** Legal starting configuration, with the tool closed on the preload. */
  readonly lift = new Lift(poses.start)
  readonly intake = new Joint(design.intake)
  /** Climber arms. They start up and only ever turn down, so the ratchet stays engaged. */
  readonly hooks = new Joint({
    home: design.climberStart,
    min: 0,
    max: design.climberStart,
    v: (1.6 * (design.climberStart - design.climberOut)) / design.climberSwing,
    a: (8 * (design.climberStart - design.climberOut)) / design.climberSwing ** 2,
  })
  readonly localizer: Localizer
  readonly dice: Dice
  private readonly eyes: Dice
  /** Side of a Branch that the arm is on, if the mast sensors see its post. */
  sight?: -1 | 0 | 1
  command: Command = idle
  coral?: Load
  algae?: Catch
  rollers = 0
  wheels = 0
  climb = 0
  climbing: 'no' | 'pulling' | 'hung' = 'no'
  hang?: Hang
  private latched?: { x: number; z: number; yaw: number }
  releases: Release[] = []
  pickups = 0
  misses = 0
  private effort = atollLimits.acceleration
  private was = { vx: 0, vz: 0 }
  private cooldown = 0
  private grabWait = 0
  time = 0

  constructor(
    readonly side: Alliance,
    start: Planar,
    seed: number,
    readonly index = 0,
  ) {
    this.dice = new Dice(seed ^ 0x7a31)
    this.localizer = new Localizer(new Dice(seed ^ 0x10ca1))
    this.eyes = new Dice(seed ^ 0xe7e5)
    this.body = {
      ...stop,
      ...start,
      half: design.half,
      nose: design.nose - design.half,
      mass: MASS,
    }
  }
  preload(piece: Coral) {
    piece.state = 'held'
    piece.holder = this.index
    this.coral = {
      piece,
      stage: 'slot',
      clock: 1,
      travel: 0,
      speed: 0,
      offset: this.dice.normal(0.003),
      lateral: 0,
      skew: 0,
    }
    this.carry()
  }
  /** Lift of the sprung front roller, for the renderer. */
  get front() {
    const load = this.coral
    if (load?.stage === 'intake') return frontLift(load.travel)
    if (load?.stage === 'caged') return frontLift(pathLength)
    return load?.stage === 'hand' ? frontLift(pathLength) * (1 - load.travel) : 0
  }
  /** Opening of the sprung jaws, for the renderer. */
  get jaw() {
    if (this.algae) return 37 * degree
    return this.coral?.stage === 'slot' || this.coral?.stage === 'exit' ? 2.6 * degree : 0
  }
  get rise() {
    return this.hang?.lift ?? 0
  }
  /** Coral ready in the tool. */
  get ready() {
    return this.coral?.stage === 'slot'
  }
  get coralAboard() {
    return !!this.coral
  }
  get controlled() {
    return { coral: this.coral ? 1 : 0, algae: this.algae ? 1 : 0 }
  }
  get reach() {
    return extension(this.lift.pose, this.intake.q)
  }
  // Two range sensors on the mast look level at the post under a Branch. Each
  // sees it over about 1.7 in, and the two overlap in the middle: both see it
  // when the arm is in line, one when it is off to a side. They only read true
  // with the bumper close to the base. The numbers come
  // from tracing the beams against the official field CAD.
  private look(): -1 | 0 | 1 | undefined {
    const b = this.body
    for (const face of FACES[this.side]) {
      const c = REEFS[this.side]
      const x = b.x - c.x - face.n.x * reefSpec.face,
        z = b.z - c.z - face.n.z * reefSpec.face
      const gap = x * face.n.x + z * face.n.z - design.half,
        turn = abs(sin((b.yaw - face.angle + Math.PI / 2) / 2))
      if (gap > 0.6 * inch || gap < -1 * inch || turn > 0.05) continue
      const at = x * face.t.x + z * face.t.z + design.planeX
      const off = at - (at > 0 ? 1 : -1) * reefSpec.branch + this.eyes.normal(0.12 * inch)
      const near = off > -1.2 * inch && off < 0.35 * inch,
        far = off < 1.2 * inch && off > -0.35 * inch
      return near && far ? 0 : near ? -1 : far ? 1 : undefined
    }
  }
  // The drive code slows down for a tall robot, and turns gently while a tube
  // changes hands and swings out.
  pace(dt: number): DriveLimits {
    const { vx, vz } = this.body
    const top = min(atollLimits.acceleration, driveAcceleration(this.lift.elevator.q))
    // Braking builds up over a tenth of a second, so a tall robot does not rock.
    const now = hypot(vx - this.was.vx, vz - this.was.vz) / dt
    this.effort = min(top, max(2.5, min(now, this.effort)) + (top / design.driveRamp) * dt)
    this.was = { vx, vz }
    const swinging =
      this.coral?.stage === 'hand' || (this.coral?.stage === 'slot' && this.coral.clock < swingOut)
    return {
      ...atollLimits,
      acceleration: this.effort,
      maxOmega: swinging ? design.calmTurn : atollLimits.maxOmega,
    }
  }
  estimate() {
    return this.localizer.read(this.body, this.side)
  }

  // The handover overrides the requested pose until the tool has the Coral.
  private poseGoal() {
    const c = this.command
    const load = this.coral
    if (!this.algae && load) {
      if (load.stage === 'hand') return poses.load
      if (load.stage !== 'slot' && load.stage !== 'exit') return poses.hover
      if (load.stage === 'slot' && load.clock < 0.02) return poses.hover
    }
    return poses[c.pose]
  }
  // The intake swings under the carriage and the tool.
  private get foldFree() {
    const { lift, arm } = this.lift.pose
    return lift > clear - 0.3 * inch || (arm > 17 * degree && lift > foldClear)
  }

  advance(dt: number, pieces: Pieces, active: boolean, cages: readonly XZ[] = CAGES[this.side]) {
    this.time += dt
    this.localizer.step(dt)
    this.sight = this.look()
    const c = active
      ? this.command
      : { ...idle, pose: this.command.pose, intake: this.command.intake }
    if (!active) {
      // Disabled motors hold position. Nothing new starts.
      this.wheels = this.rollers = 0
    }
    if (this.climbing !== 'no') {
      this.pull(dt, active)
      this.lift.step(dt, poses.hover)
      this.intake.step(dt, design.intake.home)
      this.carry()
      return
    }
    if (active) {
      const stage = this.coral?.stage
      const down =
        stage === 'intake' || (c.intake === 'floor' && stage !== 'caged' && stage !== 'hand')
      const angle = down ? design.intakeFloor : design.intake.home
      const goal = this.poseGoal()
      // The carriage stays above a moving intake, and the intake waits for it.
      const resting = this.intake.near(angle, 1 * degree)
      this.lift.step(dt, resting ? goal : { ...goal, lift: max(goal.lift, foldClear + 0.2 * inch) })
      this.intake.step(dt, resting || this.foldFree ? angle : this.intake.q)
      this.body.scoop =
        this.intake.q < 25 * degree
          ? { front: rollerFront, half: plates, mouth: design.mouth + 3 * inch }
          : undefined
      const deployed = this.hooks.q < design.climberStart - 2 * degree
      this.hooks.step(dt, c.climb || deployed ? design.climberOut : design.climberStart)
      this.rollers = c.collect ? 1 : c.purge ? -1 : 0
      this.wheels = c.eject ? 1 : c.grab ? -1 : 0
    }
    this.cooldown = max(0, this.cooldown - dt)
    this.grabWait = max(0, this.grabWait - dt)
    if (active && !this.coral && c.collect && !this.cooldown) this.collect(pieces)
    if (this.coral) this.moveCoral(dt, pieces, active ? c : idle)
    if (active && !this.algae && c.grab && !this.grabWait && !this.toolBusy) this.takeAlgae(pieces)
    if (this.algae) this.moveAlgae(dt, pieces, active ? c : idle)
    if (active && c.climb === 'pull') this.latch(cages)
    this.carry()
  }
  private get toolBusy() {
    const s = this.coral?.stage
    return s === 'hand' || s === 'slot' || s === 'exit'
  }

  local(p: Point3): Local {
    const b = this.body
    const dx = p.x - b.x,
      dz = p.z - b.z
    const co = cos(b.yaw),
      s = sin(b.yaw)
    return [dx * co + dz * s, dx * s - dz * co, p.y]
  }

  private collect(pieces: Pieces) {
    if (this.intake.q > 3 * degree || this.algae) return
    const b = this.body
    for (const p of pieces.coral) {
      const loose = p.state === 'floor' || (p.state === 'flight' && !p.lane)
      // A tube still bouncing passes over or under the roller.
      if (!loose || p.upright || p.y > CORAL_RADIUS + 1.2 * inch) continue
      if (hypot(p.x - b.x, p.z - b.z) > 0.9) continue
      const [x, y] = this.local(p)
      if (x > contactX + 0.4 * inch || x < design.nose + 1 * inch) continue
      const offset = abs(y)
      if (offset > design.mouth + 3 * inch) continue
      const [ax, ay] = this.local({ x: b.x + p.dir.x, y: 0, z: b.z + p.dir.z })
      const skew = Math.atan2(ay < 0 ? ax : -ax, abs(ay))
      const closing = (b.vx - p.vx) * cos(b.yaw) + (b.vz - p.vz) * sin(b.yaw)
      if (this.dice.next() < intakeOdds(skew, offset, closing)) this.accept(p, x, y, skew)
      else this.fumble(p)
      return
    }
  }
  private accept(p: Coral, x: number, y: number, skew: number) {
    const rolling = hypot(p.vx, p.vz) > 0.15
    p.state = 'held'
    p.holder = this.index
    p.vx = p.vy = p.vz = p.spin = 0
    this.pickups++
    this.coral = {
      piece: p,
      stage: 'intake',
      clock: 0,
      travel: travelAt(x),
      speed: 0,
      offset: this.dice.normal(0.003),
      lateral: y,
      skew,
      rolling,
    }
  }
  // Roller A slips and kicks the tube ahead, usually at a new angle.
  private fumble(p: Coral) {
    const b = this.body
    this.cooldown = 0.25
    this.misses++
    const speed = this.dice.range(0.5, 1.3)
    p.vx = b.vx + cos(b.yaw) * speed + this.dice.normal(0.25)
    p.vz = b.vz + sin(b.yaw) * speed + this.dice.normal(0.25)
    p.spin = this.dice.normal(5)
  }

  private moveCoral(dt: number, pieces: Pieces, c: Command) {
    const load = this.coral!
    load.clock += dt
    if (load.stage === 'intake') {
      if (c.purge) {
        this.purge(pieces)
        return
      }
      load.skew -= Math.sign(load.skew) * min(abs(load.skew), straighten * dt)
      load.lateral -= Math.sign(load.lateral) * min(abs(load.lateral), centre * dt)
      // A crooked tube waits at the rollers until they have pulled it flat.
      const top = abs(load.skew) > 8 * degree ? pathLength * 0.45 : pathLength
      load.travel = min(max(top, load.travel), load.travel + design.coralSpeed * dt)
      if (load.travel >= pathLength - 1e-9) {
        load.stage = 'caged'
        load.clock = 0
      }
    }
    if (load.stage === 'caged') {
      load.skew = 0
      load.lateral -= Math.sign(load.lateral) * min(abs(load.lateral), centre * dt)
      const { home } = design.intake
      if (
        !this.algae &&
        this.intake.near(home, 0.5 * degree) &&
        this.lift.at(poses.hover, 1 * inch)
      ) {
        load.stage = 'hand'
        load.clock = load.travel = 0
      }
    }
    if (load.stage === 'hand') {
      // The rollers feed the tube up while the tool presses down on it.
      load.travel = min(1, load.clock / design.handSeconds)
      if (load.travel >= 1 && this.lift.at(poses.load, 0.3 * inch, 1.2 * degree)) {
        load.stage = 'slot'
        load.clock = load.travel = load.lateral = 0
      }
    } else if (load.stage === 'slot' && c.eject && !this.algae) {
      load.stage = 'exit'
      load.clock = 0
      load.travel = 0
      load.speed = 0
    } else if (load.stage === 'exit') {
      const top = this.command.pose === 'L1' ? troughSpeed : design.coralExit
      load.speed = min(top, load.speed + wheelSpin * dt)
      load.travel += load.speed * dt
      const free = load.travel > CORAL_LENGTH * 0.92
      const p = load.piece
      let result: 'threaded' | 'hit' | undefined = load.threaded ? 'threaded' : undefined
      if (!result) {
        this.carry()
        result = pieces.thread(p, this.side)
        load.threaded = result === 'threaded'
      }
      // The wheels keep turning until the tube has left them.
      if (load.threaded && load.travel < CORAL_LENGTH * 0.65) return
      if (!result && !free) return
      this.coral = undefined
      this.releases.push({
        time: this.time,
        what: 'coral',
        result: result ?? 'free',
        piece: p.id,
        aim: this.command.pose,
      })
      if (result === 'threaded') return
      const d = turnToField(this.body.yaw, coralInSlot(this.lift.pose).dir)
      pieces.drop(p, this.body.vx + 0.3 * d.x, this.body.vz + 0.3 * d.z)
      if (!result) p.vy = d.y * load.speed
    }
  }
  private purge(pieces: Pieces) {
    const p = this.coral!.piece
    this.coral = undefined
    this.cooldown = 0.6
    Object.assign(p, toField(this.body, [contactX, 0, CORAL_RADIUS]))
    pieces.drop(p, this.body.vx + cos(this.body.yaw), this.body.vz + sin(this.body.yaw))
  }

  private takeAlgae(pieces: Pieces) {
    const want = toField(this.body, algaeOnArm(this.lift.pose).at)
    for (const a of pieces.algae) {
      if (a.state !== 'reef' && a.state !== 'floor') continue
      if (hypot(a.x - want.x, a.y - want.y, a.z - want.z) > ballGrab) continue
      if (this.dice.next() > 0.96) {
        this.grabWait = 0.5
        this.misses++
        return
      }
      a.state = 'held'
      a.holder = this.index
      a.face = undefined
      this.algae = {
        piece: a,
        clock: 0,
        travel: 0,
        speed: 0,
        from: { x: a.x, y: a.y, z: a.z },
      }
      return
    }
  }
  private moveAlgae(dt: number, pieces: Pieces, c: Command) {
    const load = this.algae!
    load.clock += dt
    if (load.clock > 0.12) load.from = undefined
    if (!c.eject && !load.travel) return
    if (load.from) return
    const net = this.lift.arm.q > 90 * degree
    const top = net ? design.algaeExit : processorSpeed
    load.speed = min(top, load.speed + wheelSpin * dt)
    load.travel += load.speed * dt
    if (load.travel < (net ? ballContact : 0.05)) return
    const a = load.piece
    this.algae = undefined
    this.releases.push({
      time: this.time,
      what: 'algae',
      result: 'free',
      piece: a.id,
      aim: this.command.pose,
    })
    const { dir } = algaeOnArm(this.lift.pose)
    const pitch = Math.atan2(dir[2], dir[1]) + this.dice.normal(1.2 * degree)
    const v = load.speed * (1 + this.dice.normal(0.025))
    const side = this.dice.normal(1.5 * degree)
    const d = turnToField(this.body.yaw, [sin(side), cos(pitch) * cos(side), sin(pitch)])
    a.vx = this.body.vx + d.x * v
    a.vy = d.y * v
    a.vz = this.body.vz + d.z * v
    a.clock = 0
    // The ball already reaches into the wall opening at this pose.
    const p = PROCESSORS[this.side]
    const beyond = (a.z - p.z) * -p.inward.z
    if (!net && beyond > -0.12 && abs(a.x - p.x) < p.width / 2 + 0.1) {
      if (abs(a.x - p.x) < p.width / 2 - ALGAE_RADIUS + 0.6 * inch) {
        pieces.process(a, this.side)
        return
      }
      a.z = p.z + p.inward.z * (ALGAE_RADIUS + 0.02)
      a.vz = p.inward.z * 0.8
    }
    a.state = 'flight'
  }

  // Nearest own Cage that the hooks can take right now.
  cageError(cage: XZ) {
    const [x, y] = this.local({ x: cage.x, y: 0, z: cage.z })
    return { along: x - LATCH_X, lateral: y }
  }
  private latch(cages: readonly XZ[]) {
    if (abs(this.hooks.q - design.climberOut) > 4 * degree) return
    for (const cage of cages) {
      const { along, lateral } = this.cageError(cage)
      const square = abs(sin(this.body.yaw)) // the Cages hang square to the field
      if (
        abs(along) > 0.9 * inch ||
        abs(lateral) > design.hookLateral ||
        square > sin(design.hookSquare)
      )
        continue
      if (hypot(this.body.vx, this.body.vz) > 0.35) continue
      this.latched = { x: this.body.x, z: this.body.z, yaw: this.body.yaw }
      this.climbing = 'pulling'
      this.climb = 0
      return
    }
  }
  private pull(dt: number, active: boolean) {
    // The ratchet holds whatever has been gained when the robot is disabled.
    if (active && this.climb < 1) this.climb = min(1, this.climb + dt / design.pullSeconds)
    if (this.climb >= 1) this.climbing = 'hung'
    const h = (this.hang = hang(this.climb))
    this.hooks.q = design.climberOut * (1 - this.climb)
    const from = this.latched!
    this.body.x = from.x + cos(from.yaw) * h.slide
    this.body.z = from.z + sin(from.yaw) * h.slide
    this.body.vx = this.body.vz = this.body.omega = 0
  }

  /** Move held pieces with the mechanism. */
  carry() {
    const q = this.lift.pose
    if (this.coral && !this.coral.threaded) {
      const { piece: p, stage, travel, offset } = this.coral
      let at: Local, dir: Local
      if (stage === 'slot' || stage === 'exit') {
        const s = coralInSlot(q, stage === 'exit' ? travel : 0)
        at = [s.at[0] + offset, s.at[1], s.at[2]]
        dir = s.dir
      } else {
        // Drawn in the floor pose, then folded with the intake.
        const { lateral, skew } = this.coral
        const rest = folded(onPath(stage === 'intake' ? travel : pathLength), this.intake.q)
        const u = stage === 'hand' ? travel * travel * (3 - 2 * travel) : 0
        dir = [sin(skew), -cos(skew), 0]
        at = [
          rest[0] + (handover.at[0] - rest[0]) * u,
          lateral + (handover.at[1] - lateral) * u,
          rest[1] + (handover.at[2] - rest[1]) * u,
        ]
      }
      Object.assign(p, this.point(at))
      p.dir = this.direction(dir)
    }
    if (this.algae) {
      const { piece: a, from, clock, travel } = this.algae
      const want = this.point(algaeOnArm(q, travel).at)
      const u = from ? min(1, clock / 0.12) : 1
      a.x = from ? from.x + (want.x - from.x) * u : want.x
      a.y = from ? from.y + (want.y - from.y) * u : want.y
      a.z = from ? from.z + (want.z - from.z) * u : want.z
    }
  }
  // Robot frame to field, including the tilt of a hanging robot.
  point([x, y, z]: Local): Point3 {
    const h = this.hang
    if (!h?.pitch) return toField(this.body, [x, y, z], this.rise)
    const co = cos(h.pitch),
      s = sin(h.pitch)
    return toField(this.body, [x * co + z * s, y, z * co - x * s], h.lift)
  }
  private direction([x, y, z]: Local): Point3 {
    const p = this.hang?.pitch ?? 0
    return turnToField(this.body.yaw, [x * cos(p) + z * sin(p), y, z * cos(p) - x * sin(p)])
  }
}
