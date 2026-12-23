// One robot's arm and wheels. It turns a preset into joint and wheel commands
// and reports what the hand really has. It never touches a piece.
import type { PieceState, RigidRobot } from '../../../shared/physics/rigid'
import { dot, identity, rotate } from '../../../shared/physics/rigid/math'
import { drivenJoints, type RobotSpec } from '../../../shared/robot'
import { Arm, type Leaving } from '../pieces/arm'
import { ejectOutput, strokeFor } from '../pieces/play'
import { carryPose, isRow, knownPoses, technique, type Technique } from '../pieces/technique'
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
  private fallen = false
  private down = false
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
  /** The arm is where the preset wants it. */
  get ready() {
    return this.sent && this.arm.there
  }
  /** The arm cannot go where it is wanted until the chassis makes room. */
  get waiting() {
    return this.arm.waiting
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
    this.via = folding ? (how ?? this.how)?.via : undefined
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
    this.rigid.eject(output, strokeFor(this.spec, kind))
    this.wheels = 'out'
    this.firm = this.slipping = undefined
    const { wait = 0.35, lift, via } = how ?? {}
    this.exit = { item, began: time, wait, lift, via }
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
    const { how, held } = this
    const collecting = this.task === 'ground' || this.task === 'shelf' || this.task === 'single'
    const go = (to: readonly number[]) =>
      this.arm.to(to, time, {
        pace: held ? this.haul : 1,
        via: this.via,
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
      const speed = this.pace(time, sight)
      // A drill starts down at the right place for the way it stops. A driver
      // brakes later or not at all, so allow for some of the way the robot makes
      // while the hand comes down, and stay up while it rushes past.
      // A cube cannot fall over, so it may come as fast as it likes.
      const cone = this.piece === 'cone'
      const early = (cone ? 0.25 : 0.5) * Math.max(0, speed) * this.fall(how)
      const start = reach + (sight?.free ? early : lead)
      const over = !(sight?.free && cone) || (sight.gap > reach - past - 0.05 && speed < rush)
      const away = Math.max(start, reach + lead)
      if (sight && sight.gap > away + 0.1) this.lifted = false
      if (!sight || sight.gap > away + 0.15 || Math.abs(sight.across) > 0.16) this.down = false
      else if (!this.lifted && over && sight.gap <= start && Math.abs(sight.across) < 0.1)
        this.down = true
      if (this.down && !this.short(how, time, sight)) this.arm.stroke(how.pose)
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
  /** Seconds the hand takes from over a piece down onto it. */
  private fall({ ready, pose }: Technique) {
    return drivenJoints(this.spec).reduce((most, { rate, acceleration }, i) => {
      const way = Math.abs(ready![i] - pose[i])
      return Math.max(most, 2 * Math.sqrt(way / acceleration), way / rate + rate / acceleration)
    }, 0)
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
