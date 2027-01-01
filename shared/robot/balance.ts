import { drivenJoints, type RobotSpec, type RobotBalance, type Vec3 } from './index'
import { Mechanism } from '../physics/rigid/mechanism'
import { add, rotate, conjugate, type Pose } from '../physics/rigid/math'
import { vectorOf } from '../physics/rigid/inputs'

/** CAD mass properties at one known pose. All centres are in the assembly
 * frame, X forward, Y up and Z right from the carpet. Use kg and metres. */
export type AssemblyBalance = {
  center: Vec3
  height: number
  clearance?: number
  moving: readonly { link: string; mass: number; center: Vec3 }[]
}

const zero: Vec3 = [0, 0, 0]
function framesAt(spec: RobotSpec, pose: string | readonly number[]) {
  if (typeof pose === 'string' && !Object.hasOwn(spec.poses, pose))
    throw new RangeError('Unknown assembly pose ' + pose)
  const q = typeof pose === 'string' ? spec.poses[pose] : pose
  const driven = drivenJoints(spec)
  if (
    q.length !== driven.length ||
    driven.some(
      ({ min, max }, i) => !Number.isFinite(q[i]) || q[i] < min - 1e-6 || q[i] > max + 1e-6,
    )
  )
    throw new RangeError('Assembly pose must be within joint limits')
  const rig = new Mechanism(spec)
  const frames = rig.solve({ x: 0, z: 0, yaw: 0 }, q)
  return new Map(rig.links.map((link, i) => [link, frames[i]]))
}

function local(frame: Pose, point: Vec3) {
  return rotate(conjugate(frame.rotation), add(point, frame.position, -1))
}

/** Sum dry hardware on the mount and its descendants at the given pose.
 * The moments are lower bounds about the mount, treating each CAD group
 * as a point at its centroid. Add the groups' own rotational inertias
 * before using them as spring parameters. No payload or sibling mass. */
export function massAtMount(spec: RobotSpec, pose: string | readonly number[], link: string) {
  const frames = framesAt(spec, pose)
  const mount = frames.get(link)
  if (!mount || link === 'base') throw new RangeError('Unknown joint mount ' + link)
  const carried = new Set([link])
  for (const joint of spec.joints)
    if (joint.parent && carried.has(joint.parent)) carried.add(joint.id)
  let moment = zero
  let pointInertia = zero
  let mass = 0
  for (const part of spec.balance?.moving ?? []) {
    if (!carried.has(part.link)) continue
    if (!Number.isFinite(part.mass) || part.mass <= 0)
      throw new RangeError('Invalid mass for ' + part.link)
    const frame = frames.get(part.link)!
    const center = local(
      mount,
      add(frame.position, rotate(frame.rotation, vectorOf(part.link, part.at))),
    )
    const [x, y, z] = center
    pointInertia = add(pointInertia, [y * y + z * z, x * x + z * z, x * x + y * y], part.mass)
    moment = add(moment, center, part.mass)
    mass += part.mass
  }
  if (!mass || mass >= spec.mass) throw new RangeError('Missing or invalid moving mass for ' + link)
  return { mass, center: add(zero, moment, 1 / mass), pointInertia }
}

/** Convert CAD group centroids to link coordinates once. The weighed robot
 * already includes its moving links. Subtract their first moments before
 * placing the fixed remainder, keeping the specified dry centre exact. */
export function balanceFromAssembly(
  spec: RobotSpec,
  pose: string | readonly number[],
  input: AssemblyBalance,
): RobotBalance {
  const frames = framesAt(spec, pose)
  const { height, clearance } = input
  if (
    !Number.isFinite(height) ||
    height <= 0 ||
    (clearance !== undefined &&
      (!Number.isFinite(clearance) || clearance < 0 || clearance >= height))
  )
    throw new RangeError('Invalid assembly height or ground clearance')
  let fixed = spec.mass
  let moment = add(zero, vectorOf('center', input.center), fixed)
  const moving = input.moving.map(({ link, mass, center }) => {
    const frame = frames.get(link)
    if (!frame || link === 'base') throw new RangeError('Unknown moving link ' + link)
    if (!Number.isFinite(mass) || mass <= 0) throw new RangeError('Invalid mass for ' + link)
    const point = vectorOf(link, center)
    fixed -= mass
    moment = add(moment, point, -mass)
    const at = local(frame, point)
    return { link, mass, at }
  })
  if (!(fixed > 0) || !Number.isFinite(fixed))
    throw new RangeError('Moving hardware must leave positive fixed mass')
  const base = vectorOf('fixed center', add(zero, moment, 1 / fixed))
  if (base[1] < 0) throw new RangeError('Fixed centre lies below the carpet')
  return { base, height, ...(clearance !== undefined && { clearance }), moving }
}
