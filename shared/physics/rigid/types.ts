import type { Quat, Vec3 } from '../../robot'
import type { Pose } from './math'
import type { Solid } from './shapes'
import type { Skin } from './wheels'

/** Multiplied between the two bodies in contact. A surface of 1 leaves the
 *  piece's own values alone, so quote a piece against your reference floor. */
export type Material = {
  friction: number
  /** Rebound speed over impact speed. A flat face, which lands on four corners
   *  at once, comes back up to a quarter faster than this. Keep it below 0.8. */
  restitution: number
}

export type PieceSpec = {
  /** The outside of the piece, in its own frame. Its origin is yours to pick.
   *  A part that is firmer or softer than the rest carries its own skin. */
  body: readonly (Solid & { skin?: Skin })[]
  /** Inside walls of a hollow piece. They meet only fixtures marked `pin`,
   *  and then the outside does not, so a tube can drop over a pipe. */
  cavity?: readonly Solid[]
  /** kg, metres and kg m². Inertia is about the centre of mass, on body axes. */
  mass: number
  center?: Vec3
  inertia: Vec3
  material: Material
  /** Drag force per speed squared, N s²/m². That is ½ρ·Cd·area. */
  drag?: number
  /** How the piece gives when something presses into it. */
  skin: Skin
  /** Line that says which way up the piece is, for regions that care. */
  axis?: Vec3
  /** Springs that join the solids of `body`. With any, each solid moves on its
   *  own and the piece bends. Left out, the piece is rigid and only dents. Its
   *  mass is shared out by volume. See `softRing` and `softRod`. */
  bends?: readonly Bend[]
}

/** A joint between two solids that touch. It bends and twists but never parts. */
export type Bend = {
  /** The two solids, by index in `body`. */
  between: readonly [number, number]
  /** Where they meet, and the way the material runs there, in the piece's frame. */
  at: Vec3
  along: Vec3
  /** Moment for each radian of bending, and of twisting about `along`, N m. */
  bend: number
  twist: number
  /** Angle at which the resistance has doubled, rad. Foam packs together on the
   *  inside of a sharp bend. 1.1 when left out. */
  firm?: number
  /** Time to recover from a bend, s. 0.003 when left out. */
  relaxation?: number
}

export type Fixture = {
  id: string
  parts: readonly (Solid & { surface?: string; pin?: boolean })[]
  at?: Vec3
  rotation?: Quat
  /** Driven by `world.move`. Everything else is bolted down. */
  moving?: boolean
}

export type Region = {
  id: string
  volume: Solid
  /** Piece kinds that count. All of them when left out. */
  accepts?: readonly string[]
  /** Seconds at rest inside before the region reports a piece. */
  dwell?: number
  /** Wait until no robot is touching or holding the piece. */
  clear?: boolean
  /** Least vertical component of the piece's axis, to require it upright. */
  upright?: number
}

export type Launch = Partial<Pose> & {
  velocity?: Vec3
  spin?: Vec3
  /** Shape to start in, as `PieceState` gives it. Straight when left out. */
  bend?: readonly number[]
}
export type Feeder = {
  id: string
  piece: string
  at: Vec3
  rotation?: Quat
  velocity?: Vec3
  spin?: Vec3
  /** Hold the piece at its pose until `open` is called. */
  gate?: boolean
  /** Pieces it can supply. Unlimited when left out. */
  supply?: number
}

/** A place to play, with no pieces or robots of its own. */
export type Field = {
  fixtures?: readonly Fixture[]
  surfaces?: Readonly<Record<string, Material>>
  regions?: readonly Region[]
  /** A feeder names its piece. It only matters once you ask it to feed. */
  feeders?: readonly Feeder[]
}
export type Pieces = Readonly<Record<string, PieceSpec>>
/** Any pieces on any field. Robots join later through `addRobot`. */
export type WorldSpec = Field & {
  pieces: Pieces
  /** What a robot's links feel like to a piece. */
  robot?: Material
  /** Steps per second. */
  rate?: number
}

/** A piece as of the last step. The vectors are replaced when the piece moves
 *  and kept when it rests, so `===` tells you whether to send it again. */
export type PieceState = Pose & {
  readonly id: number
  readonly kind: string
  velocity: Vec3
  spin: Vec3
  /** Shape of a piece that bends: how far each solid has turned from the frame,
   *  three numbers each. `solidPoses` says where that puts them. */
  bend?: readonly number[]
  asleep: boolean
  /** Robot gripping it. */
  holder?: number
  /** Feeder whose gate is keeping it still. */
  gate?: string
}

export type Party =
  | { type: 'piece'; id: number }
  | { type: 'robot'; id: number; link: string }
  | { type: 'fixture'; id: string }

/** A point where a piece rests on or is pushed by a surface. */
export type Contact = {
  other: Party
  at: Vec3
  /** Out of the piece, toward the surface. */
  normal: Vec3
  /** How far the skin has given, metres, and the force there, N. */
  depth: number
  force: number
}

/** A knock during the last step, for sound, rumble and visible sway. */
export type Knock = {
  piece: number
  other: Party
  /** N s over the step. */
  impulse: number
  /** False while the same two keep pushing on each other. */
  fresh: boolean
  at: Vec3
}
