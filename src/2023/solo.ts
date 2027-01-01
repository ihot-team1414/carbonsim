// Driving by hand. The arm, the wheels and the alignment are multiplayer's, on
// the robot of a field that Auto can carry on with. Whoever has the sticks says how
// fast the chassis should go. The field says where that took it.
import type { Body, Twist } from '../../shared/physics'
import { rotate } from '../../shared/physics/rigid/math'
import { Pieces, type FieldMemory } from './handling'
import { clamp, RAD, thrown, type Config, type Piece, type Pose } from './kinematics'
import type { Line } from './opponents'
import { slice, type FieldEvent, type Setup } from './pieceField'
import type { Base } from './physics'
import { preload, standing } from './pieces/play'
import { usualHold } from './pieces/technique'
import {
  approach,
  canAlign,
  chuteGoal,
  delta,
  dock,
  floorGoal,
  funnel,
  gridGoal,
  headings,
  levels,
  onCarpet,
  settled,
  shelfGoal,
  type Goal,
  type Task,
} from './team/alignment'
import { Hand, type Sight } from './team/hand'
import type { DriverInput } from './team/controls'

const { abs, atan2, cos, sin, hypot } = Math
/** Seconds with a piece in the hand before the arm moves away. */
const firmUp = 0.1
/** How far to back out of a tray or the chute before folding, metres. */
const room = 0.14
/** Seconds of track to keep. Only the last slices are ever drawn. */
const memorable = 20

export class Solo {
  readonly pieces: Pieces
  readonly hand: Hand
  /** What the hand is lined up on, while the driver asks for help with it. */
  goal?: Goal
  private aimed?: Goal
  private committed = false
  private again = false
  private since = 0
  private had?: number
  private took?: number
  private backOut?: { x: number; z: number; heading: number; since: number }
  private letGo = false
  /** The assist drives, rather than the sticks. */
  private steered = false
  private speed: [number, number] = [0, 0]
  private seen: number
  /** Time since the last slice. */
  private behind = 0

  constructor(c: Config, own: Base, memory?: FieldMemory, peers?: Setup['peers']) {
    this.pieces = new Pieces({ memory, own: { at: own }, peers, seed: c.seed })
    const { field } = this.pieces
    // A driver who starts over starts somewhere else.
    const { x, z } = field.robot.chassis
    if (hypot(own.x - x, own.z - z) > 0.4) field.place(own)
    this.hand = new Hand(field.robot, (field.held?.kind as Piece | undefined) ?? c.piece)
    this.had = field.held?.id
    this.seen = field.tape.events.length
    // An arm that comes folded out of a planned run is ready at once.
    this.hand.update(field.time)
  }
  get field() {
    return this.pieces.field
  }
  /** Interpolate one slice behind the physics. At launch or after the history
   *  rolls over there is only the first frame until the next solved slice. */
  get displayTime() {
    const { field } = this
    return Math.max(field.tape.saves[0].save.time, field.time - slice + this.behind)
  }
  get held() {
    return this.hand.held?.kind as Piece | undefined
  }
  /** Folded, with nothing left to do, so a planned run can start from here. */
  get tucked() {
    return this.hand.task === 'stow' && !this.hand.exit && this.hand.ready && !this.loading
  }
  /** Somebody has just put a piece in, and the wheels have not closed on it yet. */
  private get loading() {
    const { hand, field } = this
    if (hand.held) return false
    return hand.spec.pockets.some(({ piece, link, at }) => {
      const { position, rotation } = field.robot.link(link)
      const seat = rotate(rotation, at).map((v, i) => v + position[i])
      return field.world.pieces.some(
        (p) =>
          p.kind === piece &&
          p.holder === undefined &&
          hypot(...p.position.map((v, i) => v - seat[i])) < 0.12,
      )
    })
  }
  /** Arm in degrees, as the planner writes it. */
  get joints() {
    return this.field.robot.joints.map((v) => v / RAD)
  }
  /** Chassis and arm as a screen draws them, at the display time. */
  get shown(): { q: Pose; yaw: number } {
    const { joints, chassis } = this.field.tape.track.robot(0, this.displayTime)
    const [a, b, c] = joints
    return { q: [a / RAD, b / RAD, c / RAD, chassis.x, chassis.z], yaw: chassis.yaw }
  }
  /** The field for a planned run to carry on with. It starts on a whole slice, so
   *  the same command from the same place always goes the same way, however long
   *  the last frame took. */
  memory(): FieldMemory {
    const { field, reload } = this.pieces
    return { save: field.save(), reload }
  }
  /** How far to its right the hand holds the piece, metres. */
  get across() {
    const { held } = this.hand
    if (!held) return 0
    const { x, z, yaw } = this.field.robot.chassis
    return (held.position[2] - z) * cos(yaw) - (held.position[0] - x) * sin(yaw)
  }
  /** Where to stop at a node, given where the piece really sits in the hand. */
  private trimmed(goal: Goal): Goal {
    const { hand } = this
    const piece = hand.held
    if (!piece) return goal
    const kind = piece.kind as Piece
    const pocket = hand.spec.pockets.find((p) => p.piece === kind)
    let out = 0
    if (pocket && hand.ready) {
      const { position, rotation } = hand.rigid.link(pocket.link)
      const seat = rotate(rotation, usualHold(hand.spec, kind)!)
      out = clamp(piece.position[0] - position[0] - seat[0], -0.04, 0.05)
    }
    return {
      ...goal,
      how: { ...goal.how, reach: goal.how.reach + (goal.how.snug ? 0 : out) },
      at: { x: goal.at.x, z: goal.at.z - clamp(this.across, -0.1, 0.1) },
    }
  }

  /** A volunteer puts a piece in the hand, or takes it away again. */
  load(kind: Piece) {
    const { hand, field, pieces } = this
    if (hand.held) {
      pieces.remove.push(hand.held.id)
      hand.aim('stow', kind)
    } else {
      this.fold()
      preload(field.world, field.robot, kind, usualHold(hand.spec, kind))
    }
  }
  /** The one button: reach for the chosen piece, take it to a row, let go. */
  press(c: Config, row: number) {
    const { hand, field } = this
    if (hand.exit) return
    const { held } = this
    if (held) {
      if (hand.task === levels[row] && hand.piece === held) this.letGo = true
      else hand.aim(levels[row], held)
      return
    }
    if (hand.task !== 'stow') return this.fold()
    const low = c.source === 'low' && !c.loose
    const task: Task =
      c.source === 'high' && !c.loose ? 'shelf' : low && !thrown(c) ? 'single' : 'ground'
    const swap = c.pickupVariant === 'otherShelf'
    if (task === 'shelf') this.pieces.trays = swap ? ['cube', 'cone'] : ['cone', 'cube']
    // Ask for a cube unless one is lying about in the lane already.
    if (
      low &&
      thrown(c) &&
      !onCarpet(field.world.pieces).some((p) => p.piece === 'cube' && p.x < -6 && p.z > 3)
    )
      field.players.toss('blue', Math.round(field.time * 60) + (c.seed ?? 0))
    hand.aim(task, c.piece)
  }
  /** Fold up and forget what the hand was after. */
  fold() {
    this.letGo = false
    this.goal = undefined
    this.committed = false
    this.hand.aim('stow', this.held ?? this.hand.piece)
  }

  private nearest(b: Base): Goal | undefined {
    const { hand, field } = this
    const spec = hand.spec
    if (hand.task === 'shelf') return shelfGoal(0, hand.piece, spec)
    if (hand.task === 'single') return chuteGoal(0, spec)
    if (hand.task !== 'ground') return
    let best: Goal | undefined,
      least = 2.05
    for (const item of onCarpet(field.world.pieces)) {
      if (item.piece !== hand.piece) continue
      const dx = item.x - b.x,
        dz = item.z - b.z
      const distance = hypot(dx, dz)
      const last = this.goal?.item === item.id ? this.goal : undefined
      const ahead = dx * cos(b.yaw) + dz * sin(b.yaw)
      if (distance > least || (ahead < 0.24 && !last?.oneWay)) continue
      for (const heading of headings(item, last?.heading ?? atan2(dz, dx))) {
        const goal = floorGoal(item, heading, spec)
        if (!goal || (!goal.oneWay && cos(goal.yaw - b.yaw) < 0.6)) continue
        best = goal
        least = distance
        break
      }
    }
    return best
  }
  /** Whoever asks for the arm late would run the piece over, so go no faster toward
   *  it than the hand can come down. */
  easeIn(b: Body, cmd: Twist): Twist {
    if (this.hand.parting(this.field.time)) return { vx: 0, vz: 0, omega: 0 }
    const slot = !this.steered && this.hand.task === 'single' && !this.held && this.nearest(b)
    if (slot) cmd = funnel(b, slot, cmd)
    const c = cos(b.yaw),
      s = sin(b.yaw)
    const over = cmd.vx * c + cmd.vz * s - this.hand.ease(this.held ? undefined : this.sight(b))
    return over > 0 ? { ...cmd, vx: cmd.vx - over * c, vz: cmd.vz - over * s } : cmd
  }
  /** Steering that lines the robot up, if the driver asks for it and it is close. */
  assist(b: Body, input: DriverInput, node: number | undefined): Twist | undefined {
    const { hand, field } = this
    const { time } = field
    const previous = this.goal
    this.steered = false
    const { held } = this
    if (this.backOut && input.align)
      return { vx: -cos(this.backOut.heading), vz: -sin(this.backOut.heading), omega: 0 }
    const near = held && node !== undefined && abs(b.x - dock) < 1.35
    let goal = near ? gridGoal(0, node, held, hand.spec) : held ? undefined : this.nearest(b)
    // The piece moves once the wheels bite. Finish what is under way.
    if (!held && this.committed && previous && hand.busy) goal = previous
    this.goal = goal
    if (!goal || !canAlign(b, goal, input, this.committed)) {
      this.committed = false
      return
    }
    const ready = hand.task === goal.task && hand.ready
    if (this.committed && !held && time - this.since > 2.6) {
      this.committed = false
      this.again = true
      hand.retry()
    }
    // With the arm on its way up there has to be room for it.
    if (held && hand.task === goal.task && !hand.ready) this.committed = false
    // Look once the arm is up, and not again on the way in.
    if (!this.committed) this.aimed = this.trimmed(goal)
    const run = approach(
      b,
      this.aimed!,
      this.committed,
      ready || (!!held && hand.task === 'stow'),
      this.again,
    )
    if (run.committed && !this.committed) this.since = time
    if (run.committed) this.again = false
    this.committed = run.committed
    this.steered = true
    return run.cmd
  }

  private sight(b: Base): Sight | undefined {
    const { hand } = this
    if (!hand.how) return
    const goal = this.nearest(b)
    // Over the wrong end of a fallen cone, the hand stays up.
    if (!goal || (goal.oneWay && cos(goal.yaw - b.yaw) < 0.86)) return
    if (hand.task === 'ground')
      hand.aim('ground', hand.piece, goal.how !== hand.how && goal.item !== undefined)
    const dx = goal.at.x - b.x,
      dz = goal.at.z - b.z
    return {
      gap: dx * cos(b.yaw) + dz * sin(b.yaw),
      across: dz * cos(b.yaw) - dx * sin(b.yaw),
      free: !this.steered,
    }
  }

  /** In place for letting go at a node. */
  get lined() {
    const { hand, aimed, field } = this
    const { x, z, yaw } = field.robot.chassis
    const [vx, vz] = this.speed
    return hand.ready && settled({ x, z, yaw, vx, vz, omega: 0, mass: 0, half: 0 }, aimed)
  }

  /** Our chassis as odometry and the gyro have it. */
  get body(): Readonly<Body> {
    return this.field.bodies[0]
  }
  /** Let time pass. `ask` says for each slice how fast the driver wants to go, `others`
   *  where the recording has the rest `ago` seconds before the end of `dt`, and `after`
   *  hears when such a slice is over. */
  advance(
    dt: number,
    ask: (own: Readonly<Body>) => Twist,
    others?: (ago: number) => readonly Line[],
    after?: (ago: number) => void,
  ) {
    const { pieces, hand, field } = this
    this.behind += dt
    while (this.behind > slice - 1e-6) {
      this.behind -= slice
      const own = this.body
      this.speed = [own.vx, own.vz]
      if (this.letGo && hand.ready) {
        hand.release(field.time)
        this.letGo = false
      }
      // The hand goes by where the robot stands now, before this slice moves it.
      const sight = this.held ? undefined : this.sight(own)
      hand.update(field.time, sight, standing([field.board], field.world, field.robot.chassis))
      const chute = hand.task === 'single' && !this.held && sight
      const { reach = 0, past = 0 } = hand.how ?? {}
      const there =
        chute &&
        hand.ready &&
        sight.gap < reach + 0.03 &&
        sight.gap > reach - past - 0.05 &&
        abs(sight.across) < 0.07 &&
        abs(delta(own.yaw - Math.PI / 2)) < 0.12 &&
        hypot(own.vx, own.vz) < 0.65
      field.step({
        ...pieces.changes(),
        drive: ask(own),
        ...(others && { others: others(this.behind) }),
        ...(chute && sight.gap < 2.4 && { cone: there ? 'ready' : 'coming' }),
      })
      hand.feel(field.time)
      this.take()
      after?.(this.behind)
    }
  }
  /** Carry a new piece off once the wheels have a firm hold of it. */
  private take() {
    const { hand, field } = this
    const { time } = field
    const piece = hand.held
    if (piece?.id !== this.had) {
      this.had = piece?.id
      this.took = piece && time
      this.backOut = undefined
    }
    if (!piece) return
    const { x, z, yaw } = field.robot.chassis
    if (this.took !== undefined && time - this.took > firmUp) {
      this.took = undefined
      this.goal = undefined
      this.committed = false
      if (hand.crooked && hand.task !== 'stow') return hand.release(time, true)
      // Folding up right at a tray or a chute would drag the piece into it.
      if (!hand.how?.snug && (hand.task === 'shelf' || hand.task === 'single'))
        this.backOut = { x, z, heading: yaw, since: time }
      else if (!levels.includes(hand.task as (typeof levels)[number]))
        hand.aim('stow', piece.kind as Piece)
    }
    const { backOut } = this
    if (!backOut) return
    const out = (backOut.x - x) * cos(backOut.heading) + (backOut.z - z) * sin(backOut.heading)
    if (out < room && time - backOut.since < 1.2) return
    this.backOut = undefined
    hand.aim('stow', piece.kind as Piece)
  }

  /** What has happened to the pieces since this was last asked. */
  news(): FieldEvent[] {
    const { field } = this
    const fresh = field.tape.events.slice(this.seen)
    if (field.tape.orders.length > memorable / slice) field.restart()
    this.seen = field.tape.events.length
    return fresh
  }
  free() {
    this.field.free()
  }
}
