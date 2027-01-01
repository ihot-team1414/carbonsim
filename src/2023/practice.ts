// The piece's side of a command. While a run is solved the world is stepped
// along with the drive. A bare plan has no run yet, so its piece comes from
// carrying the command out exactly, with nobody else on the field.
import type { Quat } from '../../shared/physics/rigid'
import { relative } from '../../shared/physics/rigid/math'
import {
  bodyOf,
  clamp,
  CONE_REACH,
  CUBE_FEED,
  FEED,
  grip,
  ROLLER_RADIUS,
  type Body,
  type Config,
  type Piece,
  type Pose,
} from './kinematics'
import { ArmDrive } from './armDrive'
import { Steer, turn, type Goal } from './chassis'
import {
  carbon,
  carbonFor,
  gripsOf,
  PieceField,
  slice,
  type Order,
  type Setup,
  type Tape,
  type Wheels,
} from './pieceField'
import { feeders } from './pieces/field'
import { trayOffset } from './pieces/play'
import { technique } from './pieces/technique'
import { exitOf, taskOf, type Flight } from './rollouts'

/** The parts of a plan that decide what its wheels and its piece do. */
export type Handling = {
  c: Config
  /** The piece this is about, when it is not one the command will collect. */
  follow?: number
  req: {
    mode: string
    across?: number
    throwElapsed?: number
    throwSeed?: number
    winding?: boolean
    exitSpeed?: number
  }
  incoming?: Flight
  feedStart: number
  reachStart: number
  intakeStart: number
  grab: number
  drop: number
  free: number
  total: number
  /** The robot alone at some time. */
  robot(t: number): { q: Pose; yaw: number; held?: boolean }
}
const { max, min } = Math
export type PieceSample = Body & {
  held: boolean
  /** Depth of a cone in the wheels, as a share of its seat. */
  insertion: number
  /** Turn of the upper front roller, radians. Positive pulls a cone in. */
  rollerAngle: number
  /** Pose in the frame of the wrist while the wheels have it. */
  grasp?: { position: readonly number[]; rotation: Quat }
}

/** Seconds the wheels keep turning after they were told to let a piece go. */
export const runout = 0.12
export function wheelsAt(p: Handling, t: number): Wheels {
  const { piece, row } = p.c
  if (t >= p.drop)
    return t < p.free
      ? { eject: taskOf(row), kind: piece, speed: p.req.exitSpeed ?? exitOf(p.c) }
      : 'stop'
  if (p.req.mode !== 'score' && t < p.grab && t < p.reachStart) return 'stop'
  const share = p.req.mode === 'score' ? 1 : pull(p.c)
  return share === 1 ? piece : { intake: piece, share }
}
/** Share of full speed at which the wheels take a piece from a substation. Too fast
 *  and a cone goes in one side and out at the other. */
function pull(c: Config) {
  const thrown = c.source === 'low' && c.piece === 'cube'
  if (c.source === 'floor' || thrown) return 1
  return technique(carbon, c.source === 'low' ? 'single' : 'shelf', c.piece)!.intake
}

/** Whether the robot drives as if it has the piece, from the lift to the release. */
export const carrying = (p: Pick<Handling, 'req' | 'drop'> & { driveStart: number }, t: number) =>
  (p.req.mode === 'score' || t >= p.driveStart) && t < p.drop

/** Where a player sets a piece on a tray, 1 being the inner one. */
export function traySpot(tray: 1 | 2, piece: Piece) {
  const { at, rotation } = feeders.find((f) => f.id === `blue shelf ${tray} ${piece}`)!
  const spot: [number, number, number] = [at[0], at[1], at[2] + trayOffset[tray - 1]]
  return { at: spot, rotation }
}

/** Where a piece waits for this plan, as it stands before the robot arrives. */
export function supply(c: Config): NonNullable<Order['add']>[number] | undefined {
  if (c.source === 'low') return
  if (c.source === 'high') {
    const inner = (c.piece === 'cone') !== (c.pickupVariant === 'otherShelf')
    const spot = traySpot(inner ? 1 : 2, c.piece)
    return { kind: c.piece, position: spot.at, rotation: spot.rotation }
  }
  const { x, y, z, yaw, rotation } = c.loose ?? {
    x: practiceMark.x + c.side * 1.203,
    y: 0,
    z: 0,
    yaw: 0,
    rotation: undefined,
  }
  const turned: Quat = [0, -Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]
  return {
    kind: c.piece,
    position: [x, y + grip(c.piece), z],
    rotation: rotation ?? turned,
  }
}
const practiceMark = { x: -5.3226 } // the centre line

const cubeSeat = carbon.pockets.find((p) => p.piece === 'cube')!.at
/** How a piece sits in the hand, and how far the wheels have turned. The engine
 *  calls it held once it no longer moves in the wheels. A cube that was taken at an
 *  angle may turn in them for a second. `underway` says that the robot has gone on
 *  with it, and then a piece in its seat counts too. */
export function pieceAt(
  tape: Tape,
  piece: Piece,
  id: number | undefined,
  time: number,
  underway = false,
) {
  const found = id === undefined ? undefined : tape.track.piece(id, time)
  if (!found) return
  const { wrist } = tape.track.robot(0, time).links
  const at = relative(wrist, found)
  const [out, up, across] = at.position
  const away = Math.hypot(out - cubeSeat[0], up - cubeSeat[1], across)
  // How far in it is, as a share of its seat. It can sit a little deeper.
  const drawn =
    piece === 'cube'
      ? 1 - away / CUBE_FEED
      : Math.abs(up) < 0.06 && Math.abs(across) < 0.2
        ? 1 - (out - CONE_REACH) / FEED
        : 0
  const seated = piece === 'cube' ? away < 0.1 : drawn > 0.5
  const held = found.holder === 0 || (underway && seated)
  const depth = held && piece === 'cube' ? 1 : drawn
  const sample: PieceSample = {
    ...bodyOf(piece, found),
    held,
    insertion: clamp(depth, 0, 1),
    rollerAngle: turned(tape, time),
    grasp: held ? at : undefined,
  }
  return sample
}
/** How far to the right of the middle the wheels hold a piece, by the last slice
 *  that was over at that time. What is recorded later must not change it. */
export function acrossAt({ tape, time }: { tape: Tape; time: number }) {
  const start = tape.saves[0].save.time
  const { track } = tape
  const at = Math.min(track.end, start + Math.floor((time - start) / slice + 1e-6) * slice)
  const { pieces, robots } = track.sample(at)
  const held = pieces.find((p) => p.holder === 0)
  return held && Math.round(relative(robots[0].links.wrist, held).position[2] * 1e6) / 1e6
}
const turns = new WeakMap<Tape, { sums: number[]; start: number }>()
/** Travel of the upper front tread since the tape began, as an angle. */
export function turned(tape: Tape, time: number) {
  const { track, orders, saves } = tape
  let entry = turns.get(tape)
  if (!entry) turns.set(tape, (entry = { sums: [0], start: saves[0].save.time }))
  const { sums, start } = entry
  while (sums.length <= orders.length) {
    const [speed] = track.robot(0, start + (sums.length - 0.5) * slice).treads
    sums.push(sums.at(-1)! + (speed * slice) / ROLLER_RADIUS)
  }
  const f = clamp((time - start) / slice, 0, orders.length),
    i = Math.floor(f)
  return sums[i] + ((sums[i + 1] ?? sums[i]) - sums[i]) * (f - i)
}

/** A robot as a command finds it, set down and at rest before its clock starts. One
 *  that begins with a piece has had it for a while. */
export function startOf(p: Handling, from = 0): NonNullable<Setup['own']> {
  const { q, yaw, held } = p.robot(from)
  const h = 1e-3
  const next = p.robot(from + h)
  const vx = (next.q[3] - q[3]) / h,
    vz = (next.q[4] - q[4]) / h
  const at = { x: q[3], z: q[4], yaw, vx, vz, omega: turn(next.yaw - yaw) / h }
  const own = { at, arm: q, spec: carbonFor(p.c) }
  if (p.req.mode !== 'score' && !held) return own
  const [grip] = gripsOf(p.c)
  return { ...own, load: { kind: p.c.piece, across: p.req.across, grip } }
}

export type Practice = { tape: Tape; origin: number; id?: number; until: number }
/** Carry a command out with nobody else on the field, from its first instant to its
 *  last. The drive software only ever sees its own odometry. */
export function practise(p: Handling): Practice {
  const field = new PieceField({ staged: false, own: startOf(p) })
  const { c, incoming } = p
  const steer = new Steer()
  const arm = new ArmDrive()
  const at = (t: number): Goal => {
    const { q, yaw } = p.robot(t)
    const a = p.robot(max(0, t - slice / 2)),
      b = p.robot(min(p.total, t + slice / 2))
    const vx = (b.q[3] - a.q[3]) / slice,
      vz = (b.q[4] - a.q[4]) / slice
    return { x: q[3], z: q[4], yaw, vx, vz, omega: turn(b.yaw - a.yaw) / slice }
  }
  const pose = (t: number) => p.robot(min(p.total, max(0, t))).q
  const loaded = (t: number) => (p.req.mode === 'score' || t >= p.grab) && t < p.drop
  const order = (t: number): Order => {
    const goal = at(t)
    const letting = t >= p.free && t < p.free + runout
    return {
      drive: steer.ask(field.bodies[0], goal, { dock: !goal.vx && !goal.vz }),
      q: arm.aim(c, loaded(t), [pose(t - slice), pose(t), pose(t + slice)]),
      wheels: wheelsAt(p, letting ? p.free - 1e-6 : t),
    }
  }
  let id: number | undefined = field.held?.id ?? field.robot.gripping[0]?.piece
  // A thrown cube follows the flight it was planned for, and is there to be
  // picked up once it lies still.
  const landed = incoming ? p.feedStart + incoming.duration : 0
  const waiting = id === undefined && !tipsIn(c)
  const origin = field.time
  for (let i = 1; (i - 1) * slice < p.total; i++) {
    const t = i * slice
    const next = order(t)
    if (waiting && id === undefined && t > landed) {
      const at = incoming
        ? { kind: c.piece, position: lying(incoming), rotation: incoming.at(landed).rotation }
        : supply(c)
      if (at) next.add = [at]
    }
    if (tipsIn(c) && !field.held && t < p.grab && t > p.feedStart - 1.4)
      next.cone = t >= p.feedStart - chute.wait ? 'ready' : 'coming'
    field.step(next)
    id ??= field.world.pieces.find((s) => s.kind === c.piece)?.id
  }
  field.free()
  return { tape: field.tape, origin, id, until: landed }
}
const lying = (flight: Flight): [number, number, number] => {
  const [x, y, z] = flight.at(flight.duration).cargo
  return [x, y + grip('cube'), z]
}
export const tipsIn = (c: Config) => c.source === 'low' && c.piece === 'cone'

/** Seconds from the robot being ready to the player letting go, and from there
 *  until the wheels hold the cone. Middle values. The player is never exact. */
export const chute = { wait: 0.17, slide: 0.57 }
