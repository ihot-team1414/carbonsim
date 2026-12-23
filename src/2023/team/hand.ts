// One robot's arm and wheels. It turns a preset into joint and wheel commands
// and reports what the hand really has. It never touches a piece.
import type { PieceState, RigidRobot } from '../../../shared/physics/rigid'
import { rotate } from '../../../shared/physics/rigid/math'
import type { RobotSpec } from '../../../shared/robot'
import { ejectOutput, strokeFor } from '../pieces/play'
import { carryPose, isRow, passed, technique, type Technique } from '../pieces/technique'
import type { Piece } from '../kinematics'
import type { Task } from './alignment'

/** Where the piece lies ahead of the hand: along the run and to its right. */
export type Sight = { gap: number; across: number; fallen?: boolean }
type Exit = {
  item?: number
  began: number
  wait: number
  from?: Technique
  /** The chassis as the wheels turned. */
  x: number
  z: number
}
/** Folding up with the hand still on a placed piece would take it along, so back
 *  off this far first, metres. */
const clear = 0.25
/** Seconds before a crew that does not get away folds up anyway. */
const patience = 1.6
/** Seconds the wheels may take to catch a piece that slips. */
const patch = 0.4

export class Hand {
  task: Task = 'stow'
  piece: Piece
  how?: Technique
  /** Set from the moment the wheels reverse until the hand is clear. */
  exit?: Exit
  /** Share of its speed the arm may use with what it holds. */
  private haul?: number
  /** Still to pass on the way to the preset. */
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
    public rigid: RigidRobot,
    piece: Piece,
  ) {
    this.piece = piece
    // A preload is already between the wheels.
    if (rigid.held.length) this.wheels = 'in'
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
  /** The arm is where the preset wants it. */
  get ready() {
    return this.sent && !this.via && this.rigid.arrived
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
    const { x, z } = this.rigid.chassis
    this.exit = { item, began: time, wait: how?.wait ?? 0.35, from: how, x, z }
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
  /** Send this tick's commands. `clings` says the hand still touches what it let
   *  go of. */
  update(time: number, sight?: Sight, clings = false) {
    const { rigid, exit } = this
    if (exit) {
      const t = time - exit.began
      if (t < exit.wait) return
      const { x, z } = rigid.chassis
      const near = clings && Math.hypot(x - exit.x, z - exit.z) < clear
      if (t < exit.wait + (near ? patience : 0.4)) {
        if (exit.from?.lift) rigid.aim(exit.from.lift)
        return
      }
      this.exit = undefined
      this.stop()
      this.aim('stow', this.piece)
    }
    this.sent = true
    const { how, held } = this
    const collecting = this.task === 'ground' || this.task === 'shelf' || this.task === 'single'
    if (!how) {
      // An empty hand folds right down.
      const { poses } = this.spec
      this.move(held ? carryPose(this.spec, held.kind as Piece) : poses.stow)
    } else if (how.ready && collecting) {
      // Come down once the piece is under the hand, and up again if it is not.
      const start = how.reach + (how.lead ?? 0)
      if (sight && sight.gap > start + 0.1) this.lifted = false
      if (!sight || sight.gap > start + 0.15 || Math.abs(sight.across) > 0.16) this.down = false
      else if (!this.lifted && sight.gap <= start && Math.abs(sight.across) < 0.1) this.down = true
      if (this.down) rigid.aim(how.pose, true)
      else this.move(how.ready)
    } else this.move(how.pose)
    if (held) return
    if (collecting && how) {
      if (this.wheels === 'in') return
      rigid.intake(how.stroke, how.intake)
      this.wheels = 'in'
    } else this.stop()
  }
  /** Go to a pose, past the waypoint that keeps the arm off its own chassis, and
   *  no faster than the grip can stand. */
  private move(to: readonly number[]) {
    const { rigid, via } = this
    if (via) {
      if (passed(this.spec, rigid.joints, via)) this.via = undefined
      else to = via
    }
    const { held } = this
    rigid.aim(to, true, held ? this.haul : 1)
  }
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
