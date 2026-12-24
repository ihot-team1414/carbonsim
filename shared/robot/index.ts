// One description of a robot, read by both the renderer and the physics.
// A drawn intake and the wheels that grip a piece share the same link poses,
// so they cannot drift apart. Nothing here knows about a season.
//
// Metres, radians, seconds. In the robot frame +X points out of the front
// bumper, +Y is up and +Z is to the robot's right. The origin is on the
// carpet under the centre of the chassis.
import { Matrix4, Quaternion, Vector3 } from 'three'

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
  /** Geared or cascaded to another joint. Takes no entry in a pose. */
  follows?: { joint: string; ratio: number; offset?: number }
}

export type ShapeSpec =
  | { type: 'box'; half: Vec3; round?: number }
  | { type: 'cylinder'; halfHeight: number; radius: number }
  | { type: 'ball'; radius: number }
  | { type: 'hull'; points: readonly Vec3[] }

/** `link` is a joint ID, or 'base' for the chassis. */
type Mounted = { link: string; at: Vec3; rotation?: Quat }
export type LinkCollider = Mounted & { shape: ShapeSpec }

/** Compliant wheels on one shaft. Positive speed pulls a piece inward. */
export type Roller = Mounted & {
  id: string
  /** Shaft direction in the link frame. */
  axis: Vec3
  radius: number
  /** Wheel centres along the shaft. */
  wheels: readonly number[]
  /** Radial stiffness per wheel, N/m, and the tread's friction coefficient. */
  stiffness: number
  friction: number
  /** Shaft direction for an intake stroke, seen along `axis`. */
  inward: 1 | -1
  /** Tread speed at full output, m/s. */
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

export type RobotSpec = {
  id: string
  team: number
  name: string
  credit: { url: string; terms: string }
  /** Bumper half-width, metres, and match mass, kg. */
  half: number
  mass: number
  joints: readonly Joint[]
  colliders: readonly LinkCollider[]
  /** What else sticks out of the mechanism. It stops the arm at the field and at
   *  other robots, like the colliders do, but no piece meets it. */
  shell?: readonly LinkCollider[]
  rollers: readonly Roller[]
  pockets: readonly Pocket[]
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
  /** Mesh batches named by link. See shared/cad/assembly.py. */
  mesh?: string
}

export type LinkPose = { position: Vector3; rotation: Quaternion }
export const drivenJoints = (spec: RobotSpec) => spec.joints.filter((j) => !j.follows)

/** Link poses in the robot frame. Joints must list a parent before its child. */
export function solveLinks(spec: RobotSpec, q: readonly number[]) {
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

/** Problems that would otherwise surface as a detached or frozen mechanism. */
export function checkRobot(spec: RobotSpec) {
  const problems: string[] = []
  const seen = new Set(['base'])
  const unit = (v: Vec3) => Math.abs(Math.hypot(...v) - 1) < 1e-6
  for (const j of spec.joints) {
    if (seen.has(j.id)) problems.push(`Duplicate link ${j.id}`)
    if (!seen.has(j.parent ?? 'base')) problems.push(`${j.id} comes before its parent ${j.parent}`)
    if (j.follows && !seen.has(j.follows.joint))
      problems.push(`${j.id} comes before the joint it follows`)
    if (!unit(j.axis)) problems.push(`${j.id} needs a unit axis`)
    if (!(j.min <= j.max) || !(j.rate > 0) || !(j.acceleration > 0))
      problems.push(`${j.id} has unusable limits`)
    seen.add(j.id)
  }
  for (const part of [...spec.colliders, ...(spec.shell ?? []), ...spec.rollers, ...spec.pockets])
    if (!seen.has(part.link)) problems.push(`Unknown link ${part.link}`)
  for (const r of spec.rollers) if (!unit(r.axis)) problems.push(`${r.id} needs a unit axis`)
  const driven = drivenJoints(spec)
  for (const [name, q] of Object.entries(spec.poses)) {
    if (q.length !== driven.length) problems.push(`${name} needs ${driven.length} joint values`)
    driven.forEach((j, i) => {
      if (!(q[i] >= j.min - 1e-6 && q[i] <= j.max + 1e-6))
        problems.push(`${name} puts ${j.id} outside its travel`)
    })
  }
  for (const [piece, poses] of Object.entries(spec.handles)) {
    for (const name of poses)
      if (!spec.poses[name]) problems.push(`Missing pose ${name} for ${piece}`)
  }
  return problems
}
