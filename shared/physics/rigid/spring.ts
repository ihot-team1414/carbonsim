// Three local spring coordinates with independent diagonal rates and a
// shared spherical travel stop. The same implicit mobility is used both
// to integrate external loads and to solve a contact within the step.
import type { Axes, LinkFlex } from '../../robot'
import { add, dot, length, type Vec3 } from './math'

const zero: Vec3 = [0, 0, 0]
const axis = (a: Axes, i: number) => (typeof a === 'number' ? a : a[i])
const components = (f: (i: number) => number): Vec3 => [f(0), f(1), f(2)]
export const weight = (v: Vec3, k: Axes): Vec3 =>
  typeof k === 'number' ? [v[0] * k, v[1] * k, v[2] * k] : [v[0] * k[0], v[1] * k[1], v[2] * k[2]]
const form = (v: Vec3, k: Axes) => (typeof k === 'number' ? k * dot(v, v) : dot(v, weight(v, k)))

export class Spring {
  constructor(
    readonly mass: Axes,
    readonly damping: Axes,
    readonly stiffness: Axes,
    readonly travel: number,
    readonly hinge?: LinkFlex['hinge'],
  ) {}

  /** Remove the part of a vector pointing through the home stop. */
  private opening(v: Vec3) {
    const h = this.hinge
    if (!h || h.opens * v[h.axis] >= 0) return v
    return components((i) => (i === h.axis ? 0 : v[i]))
  }

  private preloadWork(position: Vec3) {
    const h = this.hinge
    return h ? h.preload * h.opens * position[h.axis] : 0
  }

  /** Furthest point in the allowed ball or half-ball projected on a load. */
  reach(position: Vec3, load: Vec3) {
    return this.travel * length(...this.opening(load)) - dot(position, load)
  }

  /** Velocity change per unit impulse in the implicit step. */
  mobility(dt: number): Axes {
    const { mass, damping, stiffness } = this
    if (typeof mass === 'number' && typeof damping === 'number' && typeof stiffness === 'number')
      return 1 / (mass + dt * (damping + dt * stiffness))
    return components(
      (i) => 1 / (axis(mass, i) + dt * (axis(damping, i) + dt * axis(stiffness, i))),
    )
  }

  /** Upper bound on current strain energy. The actual spring force
   * unloads linearly to zero over at most the travel radius. */
  releaseBound(position: Vec3) {
    const force = weight(position, this.stiffness)
    return (length(...force) * this.travel) / 2 + this.preloadWork(position)
  }

  energy(position: Vec3, velocity: Vec3) {
    return (
      (form(position, this.stiffness) + form(velocity, this.mass)) / 2 + this.preloadWork(position)
    )
  }

  /** Kinetic energy of the sweep the collider would actually execute.
   * A stop can erase outward speed after the collider reaches it. */
  sweepKinetic(position: Vec3, velocity: Vec3, impulse: Vec3, dt: number) {
    const next = this.integrate(position, velocity, impulse, dt)
    return form(add(next.position, position, -1), this.mass) / (2 * dt * dt)
  }

  /** JᵀM⁻¹J in local coordinates, twice the free impulse energy. */
  impulseNormSquared(impulse: Vec3) {
    const { mass } = this
    if (typeof mass === 'number') return dot(impulse, impulse) / mass
    return impulse.reduce((sum, j, i) => sum + (j * j) / mass[i], 0)
  }

  // Remove only outward velocity. The normal impulse is proportional to
  // M^-1 x, so even a diagonal inertia can never gain energy at a stop.
  stop(position: Vec3, velocity: Vec3) {
    if (this.hinge && this.hinge.opens * position[this.hinge.axis] <= 0) {
      position = this.opening(position)
      velocity = this.opening(velocity)
    }
    const size = dot(position, position)
    if (size <= this.travel * this.travel) return { position, velocity }
    const mass = this.mass
    const direction = typeof mass === 'number' ? position : components((i) => position[i] / mass[i])
    const out = Math.max(0, dot(position, velocity) / dot(position, direction))
    return {
      position: weight(position, this.travel / Math.sqrt(size)),
      velocity: add(velocity, direction, -out),
    }
  }

  /** Momentum before dividing by the implicit spring mass. */
  momentum(position: Vec3, velocity: Vec3, impulse: Vec3, dt: number) {
    const { mass, stiffness, hinge } = this
    if (hinge)
      impulse = components((i) =>
        i === hinge.axis ? impulse[i] - dt * hinge.opens * hinge.preload : impulse[i],
      )
    return typeof mass === 'number' && typeof stiffness === 'number'
      ? add(add(impulse, velocity, mass), position, -dt * stiffness)
      : components(
          (i) => impulse[i] + axis(mass, i) * velocity[i] - dt * axis(stiffness, i) * position[i],
        )
  }

  integrate(position: Vec3, velocity: Vec3, impulse: Vec3, dt: number) {
    const speed = weight(this.momentum(position, velocity, impulse, dt), this.mobility(dt))
    return this.stop(add(position, speed, dt), speed)
  }

  /** Jacobian in mass-weighted coordinates and speed per unit impulse.
   * Coupled contacts use the dot product of two such Jacobians. */
  response(position: Vec3, load: Vec3, dt: number, tolerance: number) {
    const mobility = this.mobility(dt)
    const scalar = typeof mobility === 'number'
    const root = scalar ? Math.sqrt(mobility) : components((i) => Math.sqrt(mobility[i]))
    const free = scalar ? mobility : form(load, mobility)
    if (this.hinge && this.hinge.opens * position[this.hinge.axis] <= 0) {
      load = this.opening(load)
      if (dot(load, load) === 0)
        return { jacobian: zero, speed: zero, free, inverseMass: 0, blocked: true }
    }
    const limit = dot(position, position) >= this.travel * this.travel * (1 - 1e-10)
    const speed = weight(load, mobility)
    // With unequal rates the outward speed need not have the same sign
    // as the outward force. Project the constraint in the mobility metric.
    if (limit && dot(position, speed) > 0) {
      const along = dot(position, load)
      // If even the farthest point on the stop cannot resolve the gap,
      // dividing by a tiny tangential mobility would create a large shove.
      if (this.reach(position, load) <= tolerance)
        return { jacobian: zero, speed: zero, free, inverseMass: 0, blocked: true }
      if (scalar) {
        const tangent = add(load, position, -along / dot(position, position))
        const projected = weight(tangent, mobility)
        return {
          jacobian: weight(tangent, root),
          speed: projected,
          free,
          inverseMass: dot(tangent, projected),
        }
      }
      const n = weight(position, root)
      const j = weight(load, root)
      const jacobian = add(j, n, -dot(j, n) / dot(n, n))
      return { jacobian, speed: weight(jacobian, root), free, inverseMass: dot(jacobian, jacobian) }
    }
    return { jacobian: weight(load, root), speed, free, inverseMass: dot(load, speed) }
  }

  read(position: Vec3, velocity: Vec3) {
    const force = add(weight(position, this.stiffness), weight(velocity, this.damping))
    const h = this.hinge
    return {
      force: h
        ? components((i) => (i === h.axis ? force[i] + h.opens * h.preload : force[i]))
        : force,
      inertia: form(velocity, this.mass),
      strain: form(position, this.stiffness) + 2 * this.preloadWork(position),
    }
  }
}
