import { stop } from '../../shared/physics'
import type { Pose as Planar } from '../../shared/sim'
import {
  algaeOnArm,
  coralInSlot,
  design,
  dock,
  extension,
  frontLift,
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
import { ballContact, ballSlip, wheelSpin } from './aim'
import { hang, LATCH_X, type Hang } from './climb'
import {
  CORAL_LENGTH,
  CORAL_RADIUS,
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
import { clear, Joint, Lift } from './mechanism'
import { MASS } from './drivetrain'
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
  /** Up the bumper, waiting for the tool, along the indexer, docked, gripped, leaving. */
  stage: 'intake' | 'gate' | 'indexer' | 'dock' | 'slot' | 'exit'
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

const gripSeconds = 0.08,
  processorSpeed = 2.4,
  troughSpeed = 5 * 12 * inch, // slow enough to stay in the trough
  straighten = 300 * degree, // per second, vectored wheels on roller A
  centre = 0.9 // m/s toward the middle of the mouth
const rollerFront = design.rollers[0][0] + design.rollerRadius,
  plates = 11.29 * inch // outer face of the front roller arms in the CAD
const onBumper = travelAt(20.5 * inch), // tube on top of the roller wall
  waitAt = travelAt(13 * inch) // last spot that stays clear of the tool
export const loadSeconds = pathLength / design.coralSpeed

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
  readonly hooks = new Joint({
    home: 0,
    min: 0,
    max: design.climberOut,
    v: (1.6 * design.climberOut) / design.climberSwing,
    a: (8 * design.climberOut) / design.climberSwing ** 2,
  })
  readonly localizer: Localizer
  readonly dice: Dice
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
  /** A tube is still on the roller wall. A fast turn would throw it out of the mouth. */
  get mouthful() {
    return this.coral?.stage === 'intake' && this.coral.travel < onBumper
  }
  /** Lift of the sprung front roller, for the renderer. */
  get front() {
    return this.coral?.stage === 'intake' ? frontLift(this.coral.travel) : 0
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
  estimate() {
    return this.localizer.read(this.body, this.side)
  }

  // The dock handoff overrides the requested pose until the tool has the Coral.
  private poseGoal() {
    const c = this.command
    const load = this.coral
    if (!this.algae && load) {
      if (load.stage === 'dock') return poses.load
      if (load.stage !== 'slot' && load.stage !== 'exit') return poses.hover
      if (load.stage === 'slot' && load.clock < 0.02) return poses.hover
    }
    return poses[c.pose]
  }
  // The indexer runs under the tool. It is only clear with the tool high.
  private get indexerClear() {
    const { lift, arm } = this.lift.pose
    return arm > 25 * degree || lift > clear - 0.3 * inch
  }

  advance(dt: number, pieces: Pieces, active: boolean, cages: readonly XZ[] = CAGES[this.side]) {
    this.time += dt
    this.localizer.step(dt)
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
      this.lift.step(dt, this.poseGoal())
      // The lowered rollers keep a tube from rolling back out, so they stay
      // down until the tool has closed on it.
      const loading = this.coral && this.coral.stage !== 'slot' && this.coral.stage !== 'exit'
      const angle = loading || c.intake === 'floor' ? design.intakeFloor : design.intake.home
      this.intake.step(dt, angle)
      this.body.scoop =
        this.intake.q < 25 * degree
          ? { front: rollerFront, half: plates, mouth: design.mouth + 3 * inch }
          : undefined
      this.hooks.step(dt, c.climb ? design.climberOut : 0)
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
    return s === 'dock' || s === 'slot' || s === 'exit'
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
    if (this.intake.q > 3 * degree) return
    const b = this.body
    for (const p of pieces.coral) {
      const loose = p.state === 'floor' || (p.state === 'flight' && !p.lane)
      // A tube still bouncing passes over or under the roller.
      if (!loose || p.upright || p.y > CORAL_RADIUS + 1.2 * inch) continue
      if (hypot(p.x - b.x, p.z - b.z) > 0.9) continue
      const [x, y] = this.local(p)
      if (x > contactX + 0.4 * inch || x < design.nose + 1 * inch) continue
      const offset = abs(y - design.mouthCentre)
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
      lateral: y - dock.at[1],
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
      // Only a tube lying flat on the bumper can roll up it.
      const top = abs(load.skew) > 4 * degree ? onBumper : waitAt
      load.travel = min(max(top, load.travel), load.travel + design.coralSpeed * dt)
      if (load.travel >= waitAt - 1e-9) load.stage = 'gate'
    }
    if (load.stage === 'gate' && this.indexerClear) load.stage = 'indexer'
    if (load.stage === 'indexer') {
      load.lateral -= Math.sign(load.lateral) * min(abs(load.lateral), centre * dt)
      load.travel = min(pathLength, load.travel + design.coralSpeed * dt)
      if (load.travel >= pathLength - 1e-9) {
        load.stage = 'dock'
        load.clock = 0
        load.lateral = load.skew = 0
      }
    }
    if (load.stage === 'dock') {
      if (this.algae || !this.lift.at(poses.load, 0.3 * inch, 1.2 * degree)) load.clock = 0
      else if (load.clock >= gripSeconds) {
        load.stage = 'slot'
        load.clock = 0
        load.travel = 0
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
      if (hypot(a.x - want.x, a.y - want.y, a.z - want.z) > 2.4 * inch) continue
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
    const top = net ? design.algaeExit * ballSlip : processorSpeed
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
    if (this.hooks.q < design.climberOut - 4 * degree) return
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
        const { lateral, skew } = this.coral
        const [x, z] = onPath(stage === 'dock' ? pathLength : travel)
        dir = [sin(skew), -cos(skew), 0]
        at = [x, dock.at[1] + lateral, z]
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
