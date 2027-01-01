// What a jointed field part is made of. The world moves it, in jointed.ts.
import { Reader } from '../../robot/reader'
import { gravity } from '../gravity'
import { add, cross, dot, identity, length, rotate, type Vec3 } from './math'
import type { Fixture } from './types'

/** The fixture's authored pose is zero. Distances are metres, angles radians.
 * Axis and pivot are in field coordinates. A positive angle is right-handed. */
export type FieldJoint = { id: string } & FieldJointSpec
export type FieldJointSpec = {
  axis: Vec3
  mass: number
  min: number
  max: number
  /** Zero-force spring coordinate. May lie past a stop for preload. */
  rest?: number
  /** N/m or N m/rad. */
  stiffness?: number
  /** N s/m or N m s/rad. */
  damping?: number
  /** Dry sliding force (N) or bearing torque (N m), also the breakaway threshold. */
  friction?: number
  /** Rebound speed divided by incident speed at either stop. Default 0. */
  restitution?: number
  /** Kept still by a latch or magnets until `world.release`. */
  latched?: boolean
} & (
  | { type: 'slide' }
  | {
      type: 'hinge'
      /** Defaults to the fixture origin. */
      pivot?: Vec3
      /** Centre of mass in the fixture's local frame. Defaults to its origin. */
      center?: Vec3
      /** Moment about the hinge axis, including the parallel-axis term, kg m². */
      inertia: number
    }
)

class JointReader extends Reader {
  override say(problem: string): never {
    throw new Error('Invalid field motion. ' + problem)
  }
}

const common = [
  'id',
  'type',
  'axis',
  'mass',
  'min',
  'max',
  'rest',
  'stiffness',
  'damping',
  'friction',
  'restitution',
  'latched',
]
const hinge = [...common, 'inertia', 'pivot', 'center']
const quickest = 900 // rad/s, the fastest free swing that the solver can follow

/** Validate a field package's joints without starting a physics world. Build
 * fresh vectors so later edits to the source cannot change a live run. */
export function readFieldJoints(value: unknown, fixtures: readonly Fixture[]): FieldJoint[] {
  const r = new JointReader(true)
  const byId = new Map(fixtures.map((fixture) => [fixture.id, fixture]))
  const seen = new Set<string>()
  return r.list(value, 'joints', 256, (item, path) => {
    const s = r.object(item, path)
    const { type } = s
    if (type !== 'hinge' && type !== 'slide') throw new Error(`${path}.type must be hinge or slide`)
    const keys = type === 'hinge' ? hinge : common
    for (const key of Object.keys(s))
      if (!keys.includes(key)) r.say(`Unknown setting ${path}.${key}`)
    const id = r.name(s.id, path + '.id')
    if (id.length > 256) r.say(`${path}.id exceeds 256 characters`)
    if (seen.has(id)) r.say(`Duplicate field joint ${id} at ${path}`)
    seen.add(id)
    const fixture = byId.get(id)
    if (fixture?.moving !== true) throw new Error(`${path} needs a moving fixture for ${id}`)
    const reach = type === 'hinge' ? 2 * Math.PI : 100
    const base = {
      id,
      axis: r.vector(s.axis, path + '.axis', -1, 1),
      mass: r.number(s.mass, path + '.mass', 1e-6, 1e5),
      min: r.number(s.min, path + '.min', -reach, 0),
      max: r.number(s.max, path + '.max', 0, reach),
    }
    const joint: FieldJoint =
      type === 'slide'
        ? { ...base, type }
        : {
            ...base,
            type,
            inertia: r.number(s.inertia, path + '.inertia', 1e-9, 1e9),
            ...(s.pivot !== undefined && { pivot: r.vector(s.pivot, path + '.pivot', -100, 100) }),
            ...(s.center !== undefined && {
              center: r.vector(s.center, path + '.center', -100, 100),
            }),
          }
    if (s.rest !== undefined) joint.rest = r.number(s.rest, path + '.rest', -reach, reach)
    for (const key of ['stiffness', 'damping', 'friction', 'restitution'] as const)
      if (s[key] !== undefined)
        joint[key] = r.number(s[key], `${path}.${key}`, 0, key === 'restitution' ? 1 : 1e8)
    if (s.latched !== undefined) {
      if (typeof s.latched !== 'boolean') r.say(`${path}.latched must be true or false`)
      joint.latched = s.latched === true
    }
    check(fixture, joint)
    return joint
  })
}

function check({ at = [0, 0, 0], rotation = identity }: Fixture, joint: FieldJoint) {
  const { id, axis, min, max, mass, stiffness = 0 } = joint
  if (Math.abs(length(...axis) - 1) > 1e-6) throw new RangeError(`${id} needs a unit axis`)
  if (min >= max) throw new RangeError(`${id} needs distinct min and max stops`)
  let arm: Vec3 = [0, 0, 0]
  let inertia = mass
  if (joint.type === 'hinge') {
    arm = add(add(at, joint.pivot ?? at, -1), rotate(rotation, joint.center ?? [0, 0, 0]))
    inertia = joint.inertia
    const radius = cross(axis, arm)
    if (inertia * (1 + 1e-9) < mass * dot(radius, radius))
      throw new RangeError(`${id} needs positive inertia about the pivot including m r²`)
  }
  const firm = stiffness + mass * gravity * length(...cross(axis, arm))
  if (!(firm <= inertia * quickest ** 2)) throw new RangeError(`${id} is too stiff to follow`)
}
