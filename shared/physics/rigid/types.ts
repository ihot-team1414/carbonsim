import type { FieldJointSpec } from './articulation'
import type { Linkage } from './jointed'
import type { Quat, Roller, RollerDrive, Vec3, WheelTread } from '../../robot'
import type { MaterialId } from '../../materials'
import type { Pose } from './math'
import type { Solid } from './shapes'
import type { PieceVariation } from './variation'
import type { Tolerances } from './tolerances'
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
  /** Radius in metres of a circular through-hole felt by wheel treads.
   * Use with a single cylinder. Pins still use the explicit cavity walls. */
  rollerBore?: number
  /** kg, metres and kg m². Inertia is about the centre of mass, on body axes. */
  mass: number
  center?: Vec3
  inertia: Vec3
  material: Material
  /** Measured rebound speed ratios for specific named fixture surfaces.
   * The nominal value is before field and specimen variation. */
  surfaceRestitution?: Readonly<Record<string, number>>
  /** Drag force per speed squared, N s²/m². That is ½ρ·Cd·area. */
  drag?: number
  /** For a single centred ball with equal moments. Rolling resistance moment
   *  divided by normal force times radius, dimensionless. */
  rollingResistance?: number
  /** Rolling resistance on named fixture surfaces. When several support
   *  a ball the coefficient is averaged by normal load. */
  surfaceRollingResistance?: Readonly<Record<string, number>>
  /** Twist friction about a supporting surface's normal. Resisting moment
   *  divided by normal force times ball radius, dimensionless. */
  spinFriction?: number
  /** Ball lift coefficient per unit of spin ratio r·ω⊥/speed at low spin.
   *  Positive lift points along spin × velocity. */
  magnus?: number
  /** Aerodynamic decay rate of ball spin, s⁻¹. */
  spinDecay?: number
  /** Couple hard backing to the wheel solver only at a tread patch. 'shaft'
   * preserves the tuning of older pieces based on shaft proximity. */
  supportContact?: 'tread' | 'shaft'
  /** How the piece gives when something presses into it. */
  skin: Skin
  /** Force per metre of total shortening between opposed broad plates.
   * Distinct from the radial stiffness of one narrow roller. */
  plateStiffness?: number
  /** Total shortening in metres at the measured plate rate. Enables
   * a local foam pressure estimate between two such spheres. */
  plateTravel?: number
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

/** A fixed, motor-driven shaft. Position and unit axis are local to the
 * fixture. Positive surface speed is right-handed around the axis. */
export type FieldRoller = Required<
  Pick<
    Roller,
    'id' | 'at' | 'axis' | 'radius' | 'width' | 'wheels' | 'stiffness' | 'friction' | 'speed'
  >
> & {
  /** Maximum pull in N for an independent shaft, 80 by default.
   * Omit for shafts connected to an explicit motor. */
  pull?: number
  /** Initial command, from −1 to 1. Defaults to running forward. */
  duty?: number
  /** Decrease in radius from the crest to either tread edge, metres.
   * Each side is a straight taper. A cylindrical tread has zero crown. */
  crown?: number
  /** One band per wheel. The shaft radius and width bound the bands.
   * Speed is measured at the shaft radius. Omitted properties inherit
   * the common crown, grip, stiffness and visible stock. */
  treads?: readonly (WheelTread & { crown?: number; surface?: MaterialId })[]
  /** Visible tread stock. Contact uses stiffness and friction above. */
  surface?: MaterialId
}

export type Fixture = {
  id: string
  parts: readonly (Solid & {
    surface?: string
    pin?: boolean
    /** Hard stop under this fixture's rotating tread. The tread supplies
     * restitution and shear, the core only limits compression. */
    coreOf?: string
  })[]
  at?: Vec3
  rotation?: Quat
  /** Driven by `world.move`. Everything else is bolted down. */
  moving?: boolean
  /** For a moving part. It goes along one axis under its own weight and
   * whatever pushes on it, instead of being driven. */
  joint?: FieldJointSpec
  /** Compliant treads for loose pieces. Include hard shafts in parts. */
  rollers?: readonly FieldRoller[]
  /** Gear ratios and motor limits shared by one or more of these shafts. */
  rollerDrives?: readonly RollerDrive[]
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
  /** Keep the physical draw when respawning a previously sampled piece. */
  specimen?: number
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
  /** A piece held here also stops robot mechanisms at its actual pose.
   * Release it with open(). A fixed mount cannot present a moving piece. */
  fixedMount?: boolean
  /** Pieces it can supply. Unlimited when left out. */
  supply?: number
}

/** A place to play, with no pieces or robots of its own. */
export type Field = {
  fixtures?: readonly Fixture[]
  /** Moving fixtures that share one coordinate. */
  linkages?: readonly Linkage[]
  surfaces?: Readonly<Record<string, Material>>
  regions?: readonly Region[]
  /** A feeder names its piece. It only matters once you ask it to feed. */
  feeders?: readonly Feeder[]
}
export type Pieces = Readonly<Record<string, PieceSpec>>
/** Any pieces on any field. Robots join later through `addRobot`. */
export type WorldSpec = Field & {
  pieces: Pieces
  /** Sample each piece by kind and permanent id. Omit for nominal pieces. */
  variation?: PieceVariation
  /** As-built hardware, surface and time-dependent motor/grip tolerances. */
  tolerances?: Tolerances
  /** Accumulate contact and tread impulses back onto the chassis. */
  reactions?: boolean
  /** Default surface for robot solids without their own contact stock. */
  robot?: Material
  /** Predict fast crossings and shared motion of nearby loose balls. */
  sweptBalls?: boolean
  /** Substep loose, centred spheres passing through compliant treads.
   * Also respect motor torque during spin-up. True selects every robot shaft,
   * false selects none. Omit to follow the per-roller swept setting. */
  sweptTreads?: boolean
  /** Steps per second. */
  rate?: number
}

/** A piece as of the last step. The vectors are replaced when the piece moves
 *  and kept when it rests, so `===` tells you whether to send it again. */
export type PieceState = Pose & {
  /** Defaults to id unless a move or a pin preserved a different draw. */
  readonly specimen?: number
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
  /** A resolved plate already includes skin hardening and rate damping.
   * Its depth is the travel on this side, even at peak impact. */
  plate?: true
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
