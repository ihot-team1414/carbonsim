// One robot's arm and wheels. It turns a preset into joint and wheel commands
// and reports what the hand really has. It never touches a piece.
import type { PieceState, RigidRobot } from '../../../shared/physics/rigid'
import { dot, identity, rotate } from '../../../shared/physics/rigid/math'
import { drivenJoints, type RobotSpec } from '../../../shared/robot'
import { Arm, type Leaving } from '../pieces/arm'
import { ejectOutput, strokeOut } from '../pieces/play'
import {
  carryPose,
  further,
  headStart,
  isRow,
  knownPoses,
  swingTime,
  technique,
  type Technique,
} from '../pieces/technique'
import type { Piece } from '../kinematics'
import type { Task } from './alignment'

/** Where the piece lies ahead of the hand: along the run and to its right. */
export type Sight = {
  gap: number
  across: number
  fallen?: boolean
  /** A driver steers by hand, so the robot will not stop where the drill does. */
  free?: boolean
}
/** Speed past a piece at which a hand coming down would only knock it over, m/s. */
const rush = 1.6
/** Metres before the end of its run at which a low hand touches a cone. */
const bite = 0.2
/** Seconds a robot stands still for its hand to get a piece. */
const patient = 1.5
/** Seconds the wheels may take to catch a piece that slips. */
const patch = 0.4

export class Hand {
  task: Task = 'stow'
  piece: Piece
  how?: Technique
  /** Set from the moment the wheels reverse until the hand is clear. */
  exit?: Leaving
  private arm: Arm
  /** Share of its speed the arm may use with what it holds. */
  private haul?: number
  /** Where the arm passes on the way to and from the preset. */
  private via?: readonly number[]
  private detour?: 'first' | 'last'
  private start?: readonly number[]
  private fallen = false
  private down = false
  /** The hand is over the piece rather than in front of it. */
  private above = false
  /** The way down onto a piece that a stopped robot has in front of it. */
  private fitted?: { from: Technique; out: number; how: Technique }
  /** Since when the robot has stood in front of a piece that the hand can get to, or
   *  too close to one for that. */
  private stopped?: number
  private near?: number
  private seen?: number
  private lifted = false
  /** The joints have their orders for this preset. */
  private sent = false
  private wheels: 'off' | 'in' | 'out' = 'off'
  private firm?: { piece: Readonly<PieceState>; time: number }
  private slipping?: Readonly<PieceState>

  constructor(
    private robot: RigidRobot,
    piece: Piece,
  ) {
    this.piece = piece
    this.arm = new Arm(robot)
    const rigid = robot
    // A preload is already between the wheels.
    if (rigid.held.length) this.wheels = 'in'
  }
  get rigid() {
    return this.robot
  }
  /** The same robot, set down somewhere else. */
  set rigid(robot: RigidRobot) {
    if (robot === this.robot) return
    this.robot = robot
    this.arm = new Arm(robot)
  }
  get spec(): RobotSpec {
    return this.rigid.spec
  }
  /** The piece in the hand, also while it slips a little and is caught again. */
  get held(): Readonly<PieceState> | undefined {
    return this.rigid.held[0] ?? this.slipping
  }
  /** The wheels have hold of something that has not settled in yet. */
  get busy() {
    return !this.held && this.wheels === 'in' && this.rigid.gripping.length > 0
  }
  /** It holds a piece so far off its seat that it could never place it. */
  get crooked() {
    const [piece] = this.rigid.held
    const pocket = piece && this.spec.pockets.find((p) => p.piece === piece.kind)
    if (!pocket || piece.kind !== 'cone') return false
    const { rotation } = this.rigid.link(pocket.link)
    const seat = rotate(rotation, rotate(pocket.rotation ?? identity, [0, 1, 0]))
    return dot(seat, rotate(piece.rotation, [0, 1, 0])) < 0.75
  }
  /** The arm is where the preset wants it, or already on its way down onto a piece. */
  get ready() {
    return this.sent && (this.arm.there || (this.down && !this.held))
  }
  /** The arm cannot go where it is wanted until the chassis makes room. */
  get stuck() {
    return this.arm.stuck
  }
  can(task: Task, piece: Piece) {
    return task === 'stow' || !!technique(this.spec, task, piece)
  }

  /** Choose a preset. Returns false if this robot has no way to do it. */
  aim(task: Task, piece: Piece, fallen = false) {
    if (task === this.task && piece === this.piece && fallen === this.fallen) return true
    const how =
      task === 'stow'
        ? undefined
        : ((fallen ? technique(this.spec, 'fallen', piece) : undefined) ??
          technique(this.spec, task, piece))
    if (task !== 'stow' && !how) return false
    if (task !== this.task || piece !== this.piece) this.exit = undefined
    this.task = task
    this.piece = piece
    this.fallen = fallen
    if (how) this.haul = how.haul
    // The same waypoint serves the way out and the way back.
    const folding = task === 'stow' || this.how === undefined
    const round = folding ? (how ?? this.how) : undefined
    this.via = round?.via
    // Out to a wall the waypoint is the sure way. Back from it, the straight one is
    // quicker if it is clear.
    this.detour = round?.snug ? (task === 'stow' ? 'last' : 'first') : undefined
    this.start = task === 'stow' ? round?.ready : undefined
    this.how = how
    this.down = false
    this.sent = false
    return true
  }

  /** Come up off a piece that will not go in, until the chassis has made room. */
  retry() {
    this.down = false
    this.lifted = true
  }
  /** Reverse the wheels, flat out if need be. Whatever is in the hand goes with
   *  them. */
  release(time: number, hard = false) {
    const kind = (this.held?.kind as Piece | undefined) ?? this.piece
    const how = this.how && isRow(this.task as never) ? this.how : undefined
    const item = this.held?.id
    const output = hard ? 1 : (how?.eject ?? ejectOutput(this.spec, 'stow', kind))
    this.rigid.eject(output, strokeOut(this.spec, kind))
    this.wheels = 'out'
    this.firm = this.slipping = undefined
    const { wait = 0.35, lift, via, snug } = how ?? {}
    this.exit = { item, began: time, wait, lift, via: snug ? undefined : via }
  }

  /** See what the hand has, after the pieces have moved. */
  feel(time: number) {
    const { rigid } = this
    const [firm] = rigid.held
    if (firm) {
      this.slipping = undefined
      this.firm = { piece: firm, time }
      return
    }
    const { firm: last } = this
    const caught =
      last &&
      !this.exit &&
      time - last.time < patch &&
      rigid.gripping.some((g) => g.piece === last.piece.id)
    this.slipping = caught ? last.piece : undefined
    if (!caught) this.firm = undefined
  }
  /** Send this tick's commands. `avoid` lists pieces to leave where they are. */
  update(time: number, sight?: Sight, avoid: readonly number[] = []) {
    const { rigid, exit } = this
    if (exit) {
      if (!this.arm.leave(exit, time, avoid)) return
      this.exit = undefined
      this.stop()
      this.aim('stow', this.piece)
    }
    this.sent = true
    const { held } = this
    const speed = this.pace(time, sight)
    const how = this.along(time, sight, speed)
    const collecting = this.task === 'ground' || this.task === 'shelf' || this.task === 'single'
    const go = (to: readonly number[]) =>
      this.arm.to(to, time, {
        pace: held ? this.haul : 1,
        via: this.via,
        detour: this.detour,
        start: this.start,
        known: collecting ? [] : knownPoses(this.spec),
        avoid,
      })
    if (!how) {
      // An empty hand folds right down.
      const { poses } = this.spec
      go(held ? carryPose(this.spec, held.kind as Piece) : poses.stow)
    } else if (how.ready && collecting) {
      // Come down once the piece is under the hand, and up again if it is not.
      const { reach, lead = 0, past = 0 } = how
      // A drill starts down at the right place for the way it stops. A driver
      // brakes later or not at all, so allow for some of the way the robot makes
      // while the hand comes down, and stay up while it rushes past.
      // A cube cannot fall over, so it may come as fast as it likes.
      const cone = this.piece === 'cone'
      const early = headStart(this.spec, this.piece, how, speed)
      const start = reach + (!how.snug && (sight?.free || how.rolling) ? early : lead)
      const over = !(sight?.free && cone) || (sight.gap > reach - past - 0.05 && speed < rush)
      const away = Math.max(start, reach + lead)
      if (sight && sight.gap > away + 0.1) this.lifted = false
      // From the side or straight above, go up over it first. On the way there from
      // the folded pose the hand would sweep it away. A cube that comes in slowly has
      // time for that as well, and so does whoever pushes up to a tray.
      const poised = this.above
        ? this.arm.goal === how.ready && this.arm.there
        : (!how.rolling && !how.snug) ||
          (how.rolling && speed > 0.5) ||
          time - this.dove < 0.4 ||
          rigid.joints.every((q, i) => Math.abs(q - how.ready![i]) < 0.25)
      if (!sight || sight.gap > away + 0.15 || Math.abs(sight.across) > 0.16) this.down = false
      else if (!this.lifted && over && poised && sight.gap <= start && Math.abs(sight.across) < 0.1)
        this.down = true
      if (this.down) this.dove = time
      if (this.down && !this.short(how, time, sight)) this.arm.stroke(how.pose, time)
      else {
        this.landed = undefined
        go(how.ready)
      }
    } else go(how.pose)
    if (held) return
    if (collecting && how) {
      if (this.wheels === 'in') return
      rigid.intake(how.stroke, how.intake)
      this.wheels = 'in'
    } else this.stop()
  }
  /** What to do about the piece ahead. A low hand rolls onto it from the front. From
   *  the side it would only knock it over, and whoever has stopped with the hand above
   *  it wants it to come straight down. */
  private along(time: number, sight: Sight | undefined, speed: number) {
    const { how, spec, piece, rigid } = this
    const over = how?.rolling && this.task === 'ground' && technique(spec, 'over', piece)
    // The assist lines up by itself, and rolls on from there.
    if (!over || !sight?.free || this.held) {
      this.above = false
      this.near = this.stopped = this.seen = undefined
      return how
    }
    const { gap } = sight
    const off = Math.abs(sight.across)
    // The first look at a piece says nothing about speed yet.
    this.seen ??= time
    const still = Math.abs(speed) < 0.12 && time - this.seen > 0.1
    const beside = off > 0.11 && gap < how.reach + 1
    // Stopped short with the hand down in front of a cone already, reach on from there.
    const low = !how.ready && rigid.joints.every((q, i) => Math.abs(q - how.pose[i]) < 0.25)
    const on = low && gap > how.reach - 0.02
    const from = !this.above && (on || this.fitted?.from === how) ? how : over
    const fit = still || (this.down && this.fitted) ? this.fit(from, gap) : undefined
    if (fit) this.stopped ??= time
    else this.stopped = this.fitted = undefined
    if (still && !fit && gap < over.reach) this.near ??= time
    else this.near = undefined
    if (beside || (fit && from === over && !this.gripped)) this.above = true
    // In line again with room and time to get the hand down. Whoever ran past the piece
    // comes back with the hand up, or it would sweep it away.
    else if (off < 0.08 && gap > Math.max(how.reach, over.reach) + 0.25 + 0.35 * Math.max(0, speed))
      this.above = false
    return fit ?? (this.above ? over : how)
  }
  /** The same way to take a piece that is a little closer or further out. Nobody stops
   *  to the centimetre, and the arm can make up for it. */
  private fit(from: Technique, gap: number) {
    const out = gap - from.reach
    const { fitted } = this
    if (fitted?.from === from && (this.down || Math.abs(out - fitted.out) < 0.01)) return fitted.how
    this.fitted = undefined
    if (out < -0.14 || gap > 1.32) return
    const pose = further(this.spec, from.pose, out)
    const ready = from.ready && further(this.spec, from.ready, out)
    if (!pose || (from.ready && !ready)) return
    const how = { ...from, pose, ready, reach: gap + 0.01 }
    this.fitted = { from, out, how }
    return how
  }
  /** It has been down on a piece for a while and the wheels do not get hold of it, or
   *  there is no room for it to come down at all. */
  close(time: number) {
    if (this.near !== undefined) return time - this.near > (this.gripped ? 1.2 : 0.5)
    return this.down && !this.held && !this.gripped && time - (this.landed ?? time) > 0.7
  }
  private get gripped() {
    return this.rigid.gripping.length > 0
  }
  /** A piece is still on its way out of the wheels at the grid. Whoever drives off in
   *  that very moment would take it along. */
  parting(time: number) {
    const { exit } = this
    if (!exit || !isRow(this.task as never)) return false
    const since = time - exit.began
    return since < 0.12 || (since < 0.35 && this.rigid.gripping.some((g) => g.piece === exit.item))
  }
  /** Fastest the chassis may close in on a piece ahead without getting there before
   *  the hand, m/s. A driver who asks for the arm late would run the piece over. */
  ease(sight?: Sight) {
    const { how, rigid, down } = this
    if (!sight || this.held || Math.abs(sight.across) > 0.16) return Infinity
    // The hand is on its way to a piece in front of a stopped robot. Stay there for it.
    if (this.stopped !== undefined && (this.track?.time ?? 0) - this.stopped < patient) return 0
    if (this.above || !how?.rolling) return Infinity
    const { reach, pose, ready = pose } = how
    // A hand that rolls in low meets the piece well before it has it all the way in.
    const room = sight.gap - reach + (down ? 0.04 : ready === pose ? -bite : -0.04)
    const left = swingTime(this.spec, rigid.joints, down ? pose : ready)
    if (left < 0.05 || sight.gap < reach - 0.15) return Infinity
    return Math.max(0.1, room / left)
  }
  /** How fast the piece is coming closer, m/s, over the last few ticks. */
  private pace(time: number, sight?: Sight) {
    const { track } = this
    if (!sight || !track || time - track.time > 0.1 || Math.abs(track.gap - sight.gap) > 0.2)
      return (this.track = sight && { time, gap: sight.gap, speed: 0 })?.speed ?? 0
    if (time > track.time) {
      const now = (track.gap - sight.gap) / (time - track.time)
      this.track = { time, gap: sight.gap, speed: track.speed + 0.35 * (now - track.speed) }
    }
    return this.track!.speed
  }
  private track?: { time: number; gap: number; speed: number }
  /** Down beside the piece rather than on it, the hand only pushes it along. Come
   *  up for a moment, so that the chassis can close the rest of the way. */
  private short({ reach }: Technique, time: number, sight?: Sight) {
    if (this.peck !== undefined && time < this.peck) return true
    this.peck = undefined
    this.landed ??= time
    const beside = sight && sight.gap > reach + 0.025 && !this.rigid.gripping.length
    if (!beside || time - this.landed < 0.5) return false
    this.peck = time + 0.35
    return true
  }
  private landed?: number
  private peck?: number
  /** When it was last on its way down, or there. */
  private dove = -Infinity
  private stop() {
    if (this.wheels === 'off') return
    this.rigid.stop()
    this.wheels = 'off'
  }

  /** Where the wheels point: how far out the hand is, and how steeply up. */
  get mouth(): [number, number] {
    const { rigid, held } = this
    const { x, z } = rigid.chassis
    const { position, rotation } = rigid.link(this.spec.rollers[0].link)
    if (!held) return [Math.hypot(position[0] - x, position[2] - z), rotate(rotation, [1, 0, 0])[1]]
    const [px, py, pz] = held.position
    const way = [px - position[0], py - position[1], pz - position[2]]
    return [Math.hypot(px - x, pz - z), way[1] / Math.max(1e-6, Math.hypot(...way))]
  }
  /** Furthest any part of the arm or its piece hangs past the middle, metres. */
  get overhang() {
    const { x, z } = this.rigid.chassis
    let far = 0
    for (const { id } of this.spec.joints) {
      const [px, , pz] = this.rigid.link(id).position
      far = Math.max(far, Math.hypot(px - x, pz - z))
    }
    const { held } = this
    if (held) far = Math.max(far, Math.hypot(held.position[0] - x, held.position[2] - z))
    return far
  }
}
