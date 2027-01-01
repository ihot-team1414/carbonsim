// One description of a robot, read by both the renderer and the physics.
// A drawn intake and the wheels that grip a piece share the same link poses,
// so they cannot drift apart. Nothing here knows about a season.
//
// Metres, radians, seconds. In the robot frame +X points out of the front
// bumper, +Y is up and +Z is to the robot's right. The origin is on the
// carpet under the centre of the chassis.
import type { JointMotor } from '../physics/rigid/machine'
import { Matrix4, Quaternion, Vector3 } from 'three'
import type { MaterialId } from '../materials'
import type { DriveSpec } from '../physics/drive'

export { checkShape } from './shape'
export { checkRobot, checkRobotLayout, readRobotSpec } from './validate'

export type Vec3 = readonly [number, number, number]
export type Quat = readonly [number, number, number, number]

/** A moving link and the joint that carries it. The link is named by its joint. */
export type Joint = {
  id: string
  /** Joint carrying this one. Omit for a joint bolted to the chassis. */
  parent?: string
  type: 'revolute' | 'prismatic'
  /** Link frame in the parent frame at zero, with parallel axes. */
  origin: Vec3
  /** Unit axis in the parent frame. */
  axis: Vec3
  min: number
  max: number
  /** Joint speed and acceleration limits, rad/s or m/s. */
  rate: number
  acceleration: number
  /** An earlier joint drives this one at value * ratio + offset. The source
   * may itself be a follower. Only independent joints take entries in a pose. */
  follows?: { joint: string; ratio: number; offset?: number }
}

export type ShapeSpec =
  | { type: 'box'; half: Vec3; round?: number }
  | { type: 'cylinder'; halfHeight: number; radius: number }
  | { type: 'ball'; radius: number }
  | { type: 'hull'; points: readonly Vec3[] }

/** `link` is a joint ID, or 'base' for the chassis. */
type Mounted = { link: string; at: Vec3; rotation?: Quat }
export type LinkCollider = Mounted & {
  shape: ShapeSpec
  /** Contact stock on this solid. Without a tag, use the world's robot default. */
  surface?: MaterialId
  /** A small wheel on the end of a leg. A caster rolls any way with little
   * drag. A motor drives the wheel along the robot at the speed of its base. */
  wheel?: 'caster' | JointMotor
}

/** A single wheel on a mixed shaft, in metres. Free cylindrical rollers
 * transmit traction only along their axes. The signed angle in radians
 * runs from the projected axle toward positive circumferential motion.
 * Omitting the angle gives a regular tread gripping in both directions. */
export type WheelTread = {
  radius: number
  width: number
  tractionAngle?: number
  friction?: number
  /** Radial stiffness in N/m. Omit to use the shaft's default tire. */
  stiffness?: number
}

/** Compliant wheels on one shaft. Positive speed pulls a piece inward. */
export type Roller = Mounted & {
  /** Solver-only channel assigned during a paired hardware experiment. */
  driftSlot?: number
  /** Resolve a free sphere crossing this shaft in short steps. Also sample
   * the motor torque of this robot during spin-up. Useful for fast flywheels. */
  swept?: boolean
  id: string
  /** Shaft direction in the link frame. */
  axis: Vec3
  radius: number
  /** Wheel centres along the shaft. */
  wheels: readonly number[]
  /** Optional individual tyres, in wheel order. Shaft radius and width
   * bound the tyres, and speed is specified at the shaft radius. */
  treads?: readonly WheelTread[]
  /** Radial stiffness per wheel, N/m, and the tread's friction coefficient. */
  stiffness: number
  friction: number
  /** Shaft direction for an intake stroke, seen along `axis`. */
  inward: 1 | -1
  /** Positive tread speed at full output, m/s. Use a zero stroke to leave it off. */
  speed: number
  /** Width of one wheel's tread, metres. 0.05 when left out. */
  width?: number
  /** Most the shaft can drag with before its motor stalls, N. A stopped shaft
   *  resists with a quarter of it. 80 when left out. */
  pull?: number
  /** Share of full output in each of the robot's wheel programs, for a shaft
   *  that sometimes turns the other way or stays off. Name a program after a
   *  piece to have it chosen on contact. Full output when left out. `cube out` is
   *  what to run backwards to let a cube go, where that is not `cube` itself. */
  strokes?: Readonly<Record<string, number>>
}
/** A single reversible, speed-controlled motor and rigid transmission. All
 * torques and speeds here are at its input, after estimated losses. */
export type RollerDrive = {
  /** Motor and input gearing, kg m². Exclude the shafts listed below. */
  inertia: number
  /** Full-voltage stall torque (N m) and no-load speed (rad/s). */
  stall: number
  freeSpeed: number
  /** Current-limited torque and stopped holding torque, N m. Zero brake coasts. */
  limit: number
  brake: number
  /** Signed shaft turns per input turn, including Roller.inward, and inertia
   * about that shaft (kg m²). The first member supplies the motor drift slot.
   * All members must request the same input speed and programs. Omit pull. */
  shafts: readonly { roller: string; ratio: number; inertia: number }[]
}
/** The wheel programs somebody can choose. */
export const programsOf = (rollers: readonly Pick<Roller, 'strokes'>[]) =>
  [...new Set(rollers.flatMap((r) => Object.keys(r.strokes ?? {})))].filter(
    (name) => !name.endsWith(' out'),
  )
/** The program to run backwards after this one, to let a piece go. */
export const wayOut = (spec: RobotSpec, program: string | undefined) =>
  spec.rollers.some((r) => r.strokes?.[`${program} out`] !== undefined) ? `${program} out` : program

/** Where one kind of piece likes to sit, as the pose of its own origin. This is
 *  tuning. A robot holds whatever its wheels and surfaces trap, pocket or not. */
export type Pocket = Mounted & {
  piece: string
  /** The wheels stop once the piece is this near, metres. 0.05 when left out. */
  within?: number
  /** Measured strength of the grip here, N. Worked out from friction when left out. */
  hold?: number
}

/** A common coefficient for all directions, or diagonal X, Y, Z values
 * in the local frame immediately after the joint transform. */
export type Axes = number | Vec3

/** Compliance of a mount, after its commanded joint transform. Its children
 * follow that deflection. Mass and inertia include everything it carries. */
export type LinkFlex = {
  link: string
  mass: number // kg
  center: Vec3 // link-local m
  inertia: Axes // kg m² about the mount
  stiffness: Axes // N/m
  damping: Axes // N s/m
  travel: number // m
  angularStiffness: Axes // N m/rad
  angularDamping: Axes // N m s/rad
  angularTravel: number // rad
  /** Passive hinge with a stop at the unloaded pose. Its weight and applied
   * loads can open it against a closing torque in N m. The other local axes
   * retain their own elastic rates. Axis 0, 1, 2 corresponds to X, Y, Z. */
  hinge?: { axis: 0 | 1 | 2; opens: -1 | 1; preload: number }
  /** Account for mount recoil during ordinary roller pressure and traction solves. */
  rollerFeedback?: boolean
}

/** Dry mass is the total from RobotSpec. Subtract the moving hardware
 * before placing the fixed remainder at base. Distances in metres. */
export type RobotBalance = {
  base: Vec3
  height: number
  clearance?: number
  moving?: readonly { link: string; at: Vec3; mass: number }[]
}

export type RobotSpec = {
  id: string
  team: number
  name: string
  credit: { url: string; terms: string }
  /** Bumper half-width along Z, metres. */
  half: number
  /** Fore-aft bumper half-length along X, metres. Defaults to half. */
  halfLength?: number
  /** Match mass, kg. */
  mass: number
  /** Optional drive hardware and motion limits. */
  drivetrain?: DriveSpec
  joints: readonly Joint[]
  flex?: readonly LinkFlex[]
  balance?: RobotBalance
  colliders: readonly LinkCollider[]
  /** What else sticks out of the mechanism. It stops the arm at the field and at
   *  other robots, like the colliders do, but no piece meets it. */
  shell?: readonly LinkCollider[]
  /** Links meant to carry the whole robot from a bar on the field. */
  hooks?: readonly string[]
  /** Motors and gearing behind driven joints. A joint moves only as fast and as
   * hard as they can manage under its load. A joint without an entry gets an
   * estimate from its listed speed and what it carries. */
  motors?: Readonly<Record<string, JointMotor>>
  /** Only these link pairs can collide within this robot. Includes shell and rollers. */
  selfCollisions?: readonly (readonly [string, string])[]
  rollers: readonly Roller[]
  /** Shafts omitted here keep independent motors and the original spin-up model. */
  rollerDrives?: readonly RollerDrive[]
  /** Explicit motor programs for passing a piece between sets of rollers.
   * Unlike an intake stroke, they run until the operator releases the control. */
  manualStrokes?: readonly string[]
  pockets: readonly Pocket[]
  /** Optional loose starting positions in the chassis frame, in metres.
   * An experiment can drop a piece here. It has no continuing constraint. */
  preload?: Readonly<Record<string, Vec3>>
  /** Free conveyors never replace a sustained pinch with a sticking grip. */
  transport?: 'free'
  /** Values for the driven joints in order. The season names its poses. */
  poses: Readonly<Record<string, readonly number[]>>
  /** Poses that throw a piece instead of placing it. Exit speed, m/s, and the
   *  direction out of the wheels in the frame of the pocket's link. */
  shots?: Readonly<Record<string, { speed: number; direction: Vec3 }>>
  /** Poses that work over the back bumper, with the robot turned around. */
  rear?: readonly string[]
  /** Metres to stop short of the season's usual spot for a pose, or past it when
   *  negative, for a mechanism that only reaches the target from there. */
  standoff?: Readonly<Record<string, number>>
  /** Pieces and pose names this mechanism can handle. */
  handles: Readonly<Record<string, readonly string[]>>
  /** Draw the frame, modules and mechanisms from this description when
   * no CAD is available. Has no effect on collision or actuator geometry. */
  appearance?: 'competition'
  /** Trusted mesh batches named by link. readRobotSpec discards this field. */
  mesh?: string
}

export type LinkPose = { position: Vector3; rotation: Quaternion }
export const drivenJoints = (spec: RobotSpec) => spec.joints.filter((j) => !j.follows)

/** Link poses in the robot frame. Joints must list a parent before its child. */
export function solveLinks(
  spec: RobotSpec,
  q: readonly number[],
  deflections?: readonly { link: string; displacement: Vec3; rotation: Vec3 }[],
) {
  const values = new Map<string, number>()
  const frames = new Map([['base', new Matrix4()]])
  let next = 0
  for (const j of spec.joints) {
    const f = j.follows
    const value = f ? values.get(f.joint)! * f.ratio + (f.offset ?? 0) : q[next++]
    values.set(j.id, value)
    const axis = new Vector3(...j.axis)
    const at = new Vector3(...j.origin)
    const turn = new Quaternion()
    if (j.type === 'revolute') turn.setFromAxisAngle(axis, value)
    else at.addScaledVector(axis, value)
    const local = new Matrix4().compose(at, turn, new Vector3(1, 1, 1))
    const offset = deflections?.find((d) => d.link === j.id)
    if (offset) {
      const vector = new Vector3(...offset.rotation)
      const angle = vector.length()
      const rotation = new Quaternion()
      if (angle) rotation.setFromAxisAngle(vector.normalize(), angle)
      local.multiply(
        new Matrix4().compose(new Vector3(...offset.displacement), rotation, new Vector3(1, 1, 1)),
      )
    }
    frames.set(j.id, local.premultiply(frames.get(j.parent ?? 'base')!))
  }
  const links = new Map<string, LinkPose>()
  for (const [id, m] of frames) {
    const pose = { position: new Vector3(), rotation: new Quaternion() }
    m.decompose(pose.position, pose.rotation, new Vector3())
    links.set(id, pose)
  }
  return links
}

/** Pose of a mounted part in the robot frame. */
export function mounted(links: Map<string, LinkPose>, part: Mounted): LinkPose {
  const link = links.get(part.link)!
  return {
    position: new Vector3(...part.at).applyQuaternion(link.rotation).add(link.position),
    rotation: link.rotation.clone().multiply(new Quaternion(...(part.rotation ?? [0, 0, 0, 1]))),
  }
}
