// The only module that builds Rapier shapes. Its types stop at world.ts.
import R from '@dimforge/rapier3d-deterministic-compat'
import { compose, cos, identity, normalize, sin, type Pose, type Quat, type Vec3 } from './math'
import type { Shape, Solid } from './shapes'
import type { Bend } from './types'

let loading: Promise<void> | undefined
let ready = false
/** Compile the embedded WebAssembly once. Every later call is synchronous. */
export function loadPhysics() {
  return (loading ??= R.init().then(() => {
    ready = true
  }))
}
export function assertLoaded() {
  if (!ready) throw new Error('Await loadPhysics() before building a world')
}

const sides = 16 // around a taper or a ring, as in dents.ts
// Split the difference between a polygon inside and outside the circle.
const fit = (1 + 1 / cos(Math.PI / sides)) / 2
function ring(r: number, y: number) {
  return Array.from({ length: sides }, (_, i): Vec3 => {
    const a = (2 * Math.PI * i) / sides
    return [fit * r * cos(a), y, fit * r * sin(a)]
  })
}
const cloud = (points: readonly Vec3[]) => new R.ConvexPolyhedron(new Float32Array(points.flat()))

type Local = { shape: R.Shape; at: Vec3; rotation: Quat }
function convex(shape: Exclude<Shape, { type: 'torus' }>): R.Shape {
  switch (shape.type) {
    case 'box': {
      const [x, y, z] = shape.half,
        r = shape.round ?? 0
      return r ? new R.RoundCuboid(x - r, y - r, z - r, r) : new R.Cuboid(x, y, z)
    }
    case 'ball':
      return new R.Ball(shape.radius)
    case 'capsule':
      return new R.Capsule(shape.halfHeight, shape.radius)
    case 'cylinder':
      return new R.Cylinder(shape.halfHeight, shape.radius)
    case 'taper':
      return cloud([...ring(shape.bottom, -shape.halfHeight), ...ring(shape.top, shape.halfHeight)])
    case 'hull':
      return cloud(shape.points)
  }
}
function place({ shape, at = [0, 0, 0], rotation = identity }: Solid): Local[] {
  if (shape.type !== 'torus') return [{ shape: convex(shape), at, rotation }]
  // A ring of short capsules. Contacts see it as one tube.
  const half = (shape.radius * sin(Math.PI / sides)) / cos(Math.PI / sides)
  return Array.from({ length: sides }, (_, i) => {
    const a = (2 * Math.PI * i) / sides
    // Lay local Y along the tangent, which is Z turned about Y by -a.
    const s = Math.SQRT1_2 * sin(-a / 2),
      c = Math.SQRT1_2 * cos(-a / 2)
    const link = compose(
      { position: at, rotation },
      {
        position: [shape.radius * cos(a), 0, shape.radius * sin(a)],
        rotation: [c, s, -s, c],
      },
    )
    return { shape: new R.Capsule(half, shape.tube), at: link.position, rotation: link.rotation }
  })
}
export const vector = ([x, y, z]: readonly number[]) => ({ x, y, z })
export const quaternion = ([x, y, z, w]: readonly number[]) => ({ x, y, z, w })

/** Colliders for some solids. Rapier can also pack them into one compound
 *  shape, but a body resting on two parts of a compound never stops rocking. */
export function colliders(solids: readonly Solid[]) {
  return solids
    .flatMap(place)
    .map(({ shape, at, rotation }) =>
      new R.ColliderDesc(shape).setTranslation(...at).setRotation(quaternion(rotation)),
    )
}
/** A convex shape on its own, for asking how far it is from another. */
export type Placed = { readonly shape: unknown; readonly pose: Pose; readonly pin?: boolean }
export const placed = (solid: Solid & { pin?: boolean }): Placed[] =>
  place(solid).map(({ shape, at, rotation }) => ({
    shape,
    pose: { position: at, rotation },
    pin: solid.pin,
  }))
/** Distance between two shapes, each on a frame of its own. It is negative when
 *  they overlap, and nothing when they are further apart than `room`. `normal`
 *  points out of the second. */
export function gap(a: Placed, frameA: Pose, b: Placed, frameB: Pose, room = 0) {
  const p = compose(frameA, a.pose),
    q = compose(frameB, b.pose)
  const hit = (a.shape as R.Shape).contactShape(
    vector(p.position),
    quaternion(p.rotation),
    b.shape as R.Shape,
    vector(q.position),
    quaternion(q.rotation),
    room,
  )
  if (!hit) return
  const { distance, point2: at, normal2: n } = hit
  // Two centres that coincide leave no direction to part them in.
  if (!(n.x * n.x + n.y * n.y + n.z * n.z > 0.5) || !Number.isFinite(distance)) return
  return { distance, at: [at.x, at.y, at.z] as Vec3, normal: [n.x, n.y, n.z] as Vec3 }
}
/** Join two bodies so that they bend and twist against a spring. `armA` and
 *  `armB` run from the origin of each to the joint. */
export function spring(
  world: R.World,
  a: R.RigidBody,
  b: R.RigidBody,
  armA: Vec3,
  armB: Vec3,
  { along, bend, twist, relaxation }: Required<Bend>,
) {
  const joint = world.createImpulseJoint(
    R.JointData.spherical(vector(armA), vector(armB)),
    a,
    b,
    true,
  )
  // The first axis of the joint follows the material, so twist has its own.
  const [x, y, z] = along
  const frame = x < -0.999999 ? [0, 0, 1, 0] : normalize([0, -z, y, 1 + x])
  joint.setFrameX1(quaternion(frame))
  joint.setFrameX2(quaternion(frame))
  joint.setContactsEnabled(false)
  for (const axis of round)
    world.impulseJoints.raw.jointConfigureMotorModel(
      joint.handle,
      axis,
      R.MotorModel.ForceBased as number,
    )
  tighten(world, joint.handle, { bend, twist, relaxation }, 1)
  return joint.handle
}
const round = [R.JointAxis.AngX, R.JointAxis.AngY, R.JointAxis.AngZ] as number[]
/** Set how hard a joint from `spring` pushes back, as a multiple of its data. */
export function tighten(
  world: R.World,
  joint: number,
  { bend, twist, relaxation }: Pick<Required<Bend>, 'bend' | 'twist' | 'relaxation'>,
  times: number,
) {
  // This version types a spherical joint as a generic one, which has no motors.
  const { raw } = world.impulseJoints
  round.forEach((axis, i) => {
    const stiffness = i ? bend : twist
    raw.jointConfigureMotorPosition(joint, axis, 0, times * stiffness, stiffness * relaxation)
  })
}
const overlaps = new WeakMap<readonly Solid[], [number, number][]>()
/** Pairs of solids that overlap at rest. A thick ring reaches past its neighbour. */
export function overlapping(solids: readonly Solid[]) {
  let pairs = overlaps.get(solids)
  if (pairs) return pairs
  const parts = solids.map((solid) => place(solid))
  const meet = (a: Local, b: Local) =>
    a.shape.intersectsShape(
      vector(a.at),
      quaternion(a.rotation),
      b.shape,
      vector(b.at),
      quaternion(b.rotation),
    )
  pairs = parts.flatMap((mine, a) =>
    parts.flatMap((yours, b): [number, number][] =>
      b > a && mine.some((p) => yours.some((q) => meet(p, q))) ? [[a, b]] : [],
    ),
  )
  overlaps.set(solids, pairs)
  return pairs
}
/** Let two bodies pass through each other. A joint that locks nothing is the one
 *  way Rapier has to say so for a single pair. */
export function ignore(world: R.World, a: R.RigidBody, b: R.RigidBody) {
  const middle = { x: 0, y: 0, z: 0 }
  const free = R.JointData.generic(middle, middle, { x: 1, y: 0, z: 0 }, 0 as R.JointAxesMask)
  world.createImpulseJoint(free, a, b, true).setContactsEnabled(false)
}
export { R }
