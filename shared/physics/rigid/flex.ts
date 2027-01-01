// A sprung link adds three translation and three rotation coordinates after
// its driven joint. All its descendants see that motion. The same coordinates
// take loads from pieces, solid contacts and acceleration of the mount.
import type { LinkFlex } from '../../robot'
import type { Bearing } from './treadMount'
import { Spring, weight } from './spring'
import { flexGrips, type GripDemand } from './gripFlex'
import type { Shove } from '../drive'
import { gravity } from '../gravity'
import {
  add,
  clamp,
  compose,
  conjugate,
  cos,
  cross,
  dot,
  identity,
  length,
  mix,
  multiply,
  rotate,
  sin,
  turn,
  turnBetween,
  type Pose,
  type Vec3,
} from './math'

/** Metres and a right-handed rotation vector in radians, in the link frame
 * immediately after applying the joint. Enough to replay a deflected robot. */
export type LinkOffset = { link: string; displacement: Vec3; rotation: Vec3 }
export type LinkDeflection = LinkOffset & {
  velocity: Vec3
  spin: Vec3
  /** Spring and damper load on the mount, N and N m, in the same axes. */
  force: Vec3
  moment: Vec3
  /** Relative kinetic and spring energy, joules. */
  kinetic: number
  elastic: number
}

/** Plain data in the world checkpoint. Keep two unloaded poses for the next
 * acceleration sample, and piece impulses waiting for the next fixed step. */
export type FlexState = LinkOffset & {
  from: LinkOffset & { velocity: Vec3; spin: Vec3 }
  velocity: Vec3
  spin: Vec3
  previous: Pose
  /** Chassis origin at the previous sample, including any overlap repair. */
  previousOrigin: Vec3
  mount: Pose
  impulse: Vec3
  twist: Vec3
}

const zero: Vec3 = [0, 0, 0]

/** Move a previous mount sample into the corrected chassis frame. A pure
 * overlap repair, even one that turns the base, has no acceleration. */
export function projectMount(p: Pose, start: Vec3, { x, z, yaw }: Shove): Pose {
  if (!yaw) return { ...p, position: add(p.position, [x, 0, z]) }
  const end: Vec3 = [start[0] + x, start[1], start[2] + z]
  const rotation = turn([0, 1, 0], -yaw)
  return {
    position: add(end, rotate(rotation, add(p.position, start, -1))),
    rotation: multiply(rotation, p.rotation),
  }
}

const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k]
const squared = (v: Vec3) => dot(v, v)
function angle(v: Vec3) {
  const r = length(...v)
  return r ? turn(scale(v, 1 / r), r) : identity
}

/** Interpolate the local coordinates during a swept contact check. */
export function deflect(pose: Pose, offset: LinkOffset & { from?: LinkOffset }, u = 1): Pose {
  const { displacement, rotation, from } = offset
  if (u === 1 || !from) return compose(pose, { position: displacement, rotation: angle(rotation) })
  return compose(pose, {
    position: mix(from.displacement, displacement, u),
    rotation: angle(mix(from.rotation, rotation, u)),
  })
}

// Generalized torque for a rotation vector. The transpose of the exponential
// map's left Jacobian keeps the contact lever and the actual point motion
// work-conjugate even when the spring is already twisted about another axis.
function angularLoad(rotation: Vec3, torque: Vec3) {
  const square = squared(rotation)
  if (!square) return torque
  const r = Math.sqrt(square)
  const a = square < 1e-6 ? 0.5 - square / 24 : (1 - cos(r)) / square
  const b = square < 1e-6 ? 1 / 6 - square / 120 : (r - sin(r)) / (square * r)
  const once = cross(rotation, torque)
  return add(add(torque, once, -a), cross(rotation, once), b)
}

function localLoad(pose: Pose, rotation: Vec3, at: Vec3, impulse: Vec3, couple: Vec3 = zero) {
  // pose includes the elastic rotation. Express the wrench just upstream of it.
  const inverse = multiply(angle(rotation), conjugate(pose.rotation))
  const moment = add(cross(add(at, pose.position, -1), impulse), couple)
  return {
    linear: rotate(inverse, impulse),
    angular: angularLoad(rotation, rotate(inverse, moment)),
  }
}

/** Normal inverse mass (1/kg) and the corresponding velocity change for a
 * normal impulse (N s). Each participant receives the same scalar impulse. */
export type Response = {
  inverseMass: number
  /** Mass-weighted normal Jacobian on this spring or chassis. Its squared
   * norm is inverseMass. The dot product couples two contacts on that body. */
  body: object
  linear: Vec3
  angular: Vec3
  /** Linear inverse mass before the mount reaches its travel stop. */
  free?: number
  /** Most this mount can still give along the contact normal, metres. */
  travel?: number
  /** Would the only remaining motion press into another loaded contact? */
  blockedBy?: (at: Vec3, normal: Vec3) => boolean
  /** Change in free normal speed since the preceding sample. */
  speedChange?: number
  /** End displacement along this contact's normal, up to a constant. */
  position: () => number
  apply: (impulse: number, fraction: number) => void
}

/** Immutable per-design mapping. A shared ancestor cannot separate two
 * colliding descendants, even on a cascade with several driven followers. */
export class LinkSprings {
  readonly slots: number[]
  private readonly links: number[]
  private readonly paths: number[][]
  private readonly translation: Spring[]
  private readonly rotation: Spring[]
  constructor(
    readonly specs: readonly LinkFlex[],
    indices: ReadonlyMap<string, number>,
    parents: readonly number[],
  ) {
    this.translation = specs.map((p) => new Spring(p.mass, p.damping, p.stiffness, p.travel))
    this.rotation = specs.map(
      (p) => new Spring(p.inertia, p.angularDamping, p.angularStiffness, p.angularTravel, p.hinge),
    )
    this.slots = Array(indices.size).fill(-1)
    this.links = specs.map(({ link }, i) => {
      const k = indices.get(link)!
      this.slots[k] = i
      return k
    })
    this.paths = [[]]
    for (const parent of parents) {
      const i = this.slots[this.paths.length]
      const path = this.paths[parent]
      this.paths.push(i < 0 ? path : [...path, i])
    }
  }

  start(poses: readonly Pose[]): FlexState[] {
    return this.specs.map(({ link }, i) => {
      const mount = poses[this.links[i]]
      const from = { link, displacement: zero, rotation: zero, velocity: zero, spin: zero }
      return {
        ...from,
        from,
        mount,
        previous: mount,
        previousOrigin: poses[0].position,
        impulse: zero,
        twist: zero,
      }
    })
  }

  advance(states: FlexState[], poses: readonly Pose[], dt: number, origin: Vec3, repair?: Shove) {
    const start = repair ? add(origin, [repair.x, 0, repair.z]) : origin
    for (let i = 0; i < states.length; i++) {
      const s = states[i]
      const p = this.specs[i]
      const next = poses[this.links[i]]
      if (repair) {
        // Turn each unloaded pose about its own chassis origin. Turning
        // both about the same point would also turn the robot's previous
        // world velocity and simulate a side load during straight travel.
        s.previous = projectMount(s.previous, s.previousOrigin, repair)
        s.mount = projectMount(s.mount, origin, repair)
      }
      const { previous, mount, link, displacement, rotation } = s
      // Track the point at the centre of mass, including centripetal motion
      // under steady turns. Differencing an unloaded frame avoids feeding
      // the spring's own acceleration back in as a new external force.
      // A passive hinge can swing well away from the drawn centre. Freeze
      // its current offset across the three samples of base motion.
      const lever = p.hinge ? rotate(angle(rotation), p.center) : p.center
      const center = (pose: Pose) => add(pose.position, rotate(pose.rotation, lever))
      const here = center(mount)
      const dv = add(add(center(next), here, -1), add(here, center(previous), -1), -1)
      const dw = add(
        turnBetween(mount.rotation, next.rotation),
        turnBetween(previous.rotation, mount.rotation),
        -1,
      )
      const local = conjugate(next.rotation)
      // Ordinary structural offsets start at their static, loaded pose.
      // A passive hinge starts at its mechanical stop. Its weight can open it.
      const accelerationStep = p.hinge ? add(dv, [0, gravity * dt * dt, 0]) : dv
      const linear = scale(rotate(local, accelerationStep), -p.mass / dt)
      const alphaDt = scale(rotate(local, dw), 1 / dt)
      // Inertia is quoted about the mount. Do not count the tangential
      // acceleration of the offset mass a second time in the moment.
      const armLoad = add(linear, cross(alphaDt, lever), p.mass)
      const torque = add(cross(lever, armLoad), weight(alphaDt, p.inertia), -1)
      const angular = p.hinge ? angularLoad(rotation, torque) : torque
      const move = this.translation[i].integrate(
        displacement,
        s.velocity,
        add(s.impulse, linear),
        dt,
      )
      const spin = this.rotation[i].integrate(rotation, s.spin, add(s.twist, angular), dt)
      s.from = { link, displacement, rotation, velocity: s.velocity, spin: s.spin }
      s.displacement = move.position
      s.velocity = move.velocity
      s.rotation = spin.position
      s.spin = spin.velocity
      s.previous = mount
      s.previousOrigin = start
      s.mount = next
      s.impulse = s.twist = zero
    }
  }

  /** Give each roller the moving coordinates along its load path. Use a
   * new set per mechanism per tick so copies never share impulse history. */
  bearings(states: FlexState[], poses: readonly Pose[], dt: number) {
    if (!this.specs.some((p) => p.rollerFeedback)) return
    const local = states.map((state, i): Bearing[] => {
      const spec = this.specs[i]
      if (!spec.rollerFeedback) return []
      const pose = poses[this.links[i]]
      const { displacement, rotation, velocity, spin } = state
      const project = (at: Vec3, force: Vec3) => localLoad(pose, rotation, at, force)
      const gravityLoad = spec.hinge
        ? project(add(pose.position, rotate(pose.rotation, spec.center)), [
            0,
            -gravity * spec.mass * dt,
            0,
          ])
        : undefined
      return [
        {
          spring: this.translation[i],
          position: displacement,
          velocity,
          bias: add(state.impulse, gravityLoad?.linear ?? zero),
          project: (at, force) => project(at, force).linear,
        },
        {
          spring: this.rotation[i],
          position: rotation,
          velocity: spin,
          bias: add(state.twist, gravityLoad?.angular ?? zero),
          project: (at, force) => project(at, force).angular,
        },
      ]
    })
    return (link: number) => this.paths[link].flatMap((i) => local[i])
  }

  /** The collision solver may have shortened the requested base or joint motion. */
  settle(states: FlexState[], poses: readonly Pose[], repair?: Shove) {
    for (let i = 0; i < states.length; i++) {
      const s = states[i]
      s.mount = poses[this.links[i]]
      if (repair) {
        s.previous = projectMount(s.previous, s.previousOrigin, repair)
        s.previousOrigin = add(s.previousOrigin, [repair.x, 0, repair.z])
      }
    }
  }

  impulse(
    states: FlexState[],
    poses: readonly Pose[],
    link: number,
    at: Vec3,
    impulse: Vec3,
    twist?: Vec3,
  ) {
    for (const i of this.paths[link]) {
      const s = states[i]
      const load = localLoad(poses[this.links[i]], s.rotation, at, impulse, twist)
      s.impulse = add(s.impulse, load.linear)
      s.twist = add(s.twist, load.angular)
    }
  }

  /** Let the carried pieces bend their common supports. The chassis
   * support model already includes carried mass. */
  carry(states: FlexState[], poses: readonly Pose[], demands: GripDemand[], dt: number) {
    const supported = demands.filter((g) => this.paths[g.link].length)
    if (!supported.length) return
    const corrections = states.map(() => ({ velocity: zero, spin: zero }))
    flexGrips(
      supported,
      (g, force, moment) =>
        this.paths[g.link].map((i) => {
          const load = localLoad(poses[this.links[i]], states[i].rotation, g.at, force, moment)
          return {
            mount: i,
            force: load.linear,
            moment: load.angular,
            velocity: weight(load.linear, this.translation[i].mobility(dt)),
            spin: weight(load.angular, this.rotation[i].mobility(dt)),
          }
        }),
      (row, impulse) => {
        const c = corrections[row.mount]
        c.velocity = add(c.velocity, row.velocity, impulse)
        c.spin = add(c.spin, row.spin, impulse)
      },
    )
    for (const [i, s] of states.entries()) {
      const { velocity, spin } = corrections[i]
      if (velocity === zero) continue
      const linear = this.translation[i].stop(
        add(s.displacement, velocity, dt),
        add(s.velocity, velocity),
      )
      const angular = this.rotation[i].stop(add(s.rotation, spin, dt), add(s.spin, spin))
      s.displacement = linear.position
      s.velocity = linear.velocity
      s.rotation = angular.position
      s.spin = angular.velocity
    }
    // A collision can change the stroke after this solve. Undo only the
    // grip's impulse before replacing it. Leave the impact and any stop
    // reaction in the spring, including on a mount shared by two grips.
    const undo = () => {
      for (const [i, s] of states.entries()) {
        const { velocity, spin } = corrections[i]
        if (velocity === zero) continue
        s.displacement = add(s.displacement, velocity, -dt)
        s.velocity = add(s.velocity, velocity, -1)
        s.rotation = add(s.rotation, spin, -dt)
        s.spin = add(s.spin, spin, -1)
      }
    }
    return { supported, undo }
  }

  /** Pieces push back after the hardware has already swept through the
   * step. A braking reaction must not fund a second impact on the return.
   * Resolve the net wrench once across all descendants of each mount. */
  limitPieceReactions(
    states: FlexState[],
    dt: number,
    offeredWork: (mount: FlexState, carries: (link: number) => boolean) => number | undefined,
  ) {
    for (const [i, s] of states.entries()) {
      const linear = this.translation[i]
      const angular = this.rotation[i]
      const { displacement, velocity, rotation, spin, from, impulse, twist } = s
      // Preserve compression. A load can unwind the angular spring
      // while continuing to compress the linear one.
      if (dot(displacement, impulse) >= 0 && dot(rotation, twist) >= 0) continue
      // Work on the completed stroke, including travel into a hard stop.
      const work =
        (dot(impulse, add(displacement, from.displacement, -1)) +
          dot(twist, add(rotation, from.rotation, -1))) /
        dt
      if (work >= 0) continue
      // Require braking beyond both the current energy and a conservative
      // full-stroke unloading bound. Leave ordinary pressure alone.
      const bound = linear.releaseBound(displacement) + angular.releaseBound(rotation)
      const stored = linear.energy(displacement, velocity) + angular.energy(rotation, spin)
      if (-work <= Math.max(bound, stored)) continue

      // A braking impact arrests only the approaching component along J.
      // The elastic energy and all transverse momentum remain available.
      const along = dot(impulse, velocity) + dot(twist, spin)
      const norm = linear.impulseNormSquared(impulse) + angular.impulseNormSquared(twist)
      const arrested = Math.min(along, 0) ** 2 / (2 * norm)
      const sweep =
        linear.sweepKinetic(displacement, velocity, impulse, dt) +
        angular.sweepKinetic(rotation, spin, twist, dt)
      const available = stored - arrested
      if (sweep <= available) continue

      // Only these exceptional contacts need a second kinematic solve.
      const offered = offeredWork(s, (link) => this.paths[link].includes(i))
      if (offered === undefined) continue
      const incoming = Math.max(0, offered)
      if (sweep - available <= incoming || -work <= stored + incoming) continue

      // After fraction f, the speed along the mass-normalized wrench
      // is (J·v + f JᵀM⁻¹J) / sqrt(JᵀM⁻¹J). Only new work can reverse it.
      const fraction = clamp((Math.sqrt(2 * incoming * norm) - along) / norm, 0, 1)
      s.impulse = scale(impulse, fraction)
      s.twist = scale(twist, fraction)
    }
  }

  /** Append only springs with relative motion at this contact. */
  contact(
    responses: Response[],
    states: FlexState[],
    poses: readonly Pose[],
    link: number,
    other: number | undefined,
    at: Vec3,
    normal: Vec3,
    dt: number,
    u: number,
    tolerance: number,
  ) {
    const left = this.paths[link]
    const right = other === undefined ? this.paths[0] : this.paths[other]
    const append = (i: number, sign: number) => {
      const s = states[i]
      const rotation = u === 1 ? s.rotation : mix(s.from.rotation, s.rotation, u)
      const load = localLoad(poses[this.links[i]], rotation, at, scale(normal, sign))
      const linear = this.translation[i].response(s.displacement, load.linear, dt, tolerance)
      const angular = this.rotation[i].response(s.rotation, load.angular, dt, tolerance)
      const v = linear.speed
      const w = angular.speed
      // A tangent at the stop is only a local direction. Its tiny inverse
      // mass mustn't turn an unreachable separation into a huge impulse.
      // Bound the requested motion by the support of each travel sphere.
      const travel =
        (linear.blocked ? 0 : this.translation[i].reach(s.displacement, load.linear)) +
        (angular.blocked ? 0 : this.rotation[i].reach(s.rotation, load.angular))
      responses.push({
        inverseMass: linear.inverseMass + angular.inverseMass,
        body: s,
        linear: linear.jacobian,
        angular: angular.jacobian,
        free: linear.free,
        travel,
        blockedBy: linear.blocked
          ? (point, n) => {
              const other = localLoad(poses[this.links[i]], rotation, point, scale(n, sign))
              return dot(other.angular, w) <= 0
            }
          : undefined,
        position: () => dot(load.linear, s.displacement) + dot(load.angular, s.rotation),
        speedChange:
          dot(load.linear, add(s.velocity, s.from.velocity, -1)) +
          dot(load.angular, add(s.spin, s.from.spin, -1)),
        apply: (j) => {
          const move = this.translation[i].stop(
            add(s.displacement, v, dt * j),
            add(s.velocity, v, j),
          )
          const spin = this.rotation[i].stop(add(s.rotation, w, dt * j), add(s.spin, w, j))
          s.displacement = move.position
          s.velocity = move.velocity
          s.rotation = spin.position
          s.spin = spin.velocity
        },
      })
    }
    for (const i of left) if (!right.includes(i)) append(i, 1)
    for (const i of right) if (!left.includes(i)) append(i, -1)
  }

  readings(states: readonly FlexState[]): LinkDeflection[] {
    return states.map(({ link, displacement, rotation, velocity, spin }, i) => {
      const linear = this.translation[i].read(displacement, velocity)
      const angular = this.rotation[i].read(rotation, spin)
      return {
        link,
        displacement,
        rotation,
        velocity,
        spin,
        force: linear.force,
        moment: angular.force,
        kinetic: (linear.inertia + angular.inertia) / 2,
        elastic: (linear.strain + angular.strain) / 2,
      }
    })
  }
}
