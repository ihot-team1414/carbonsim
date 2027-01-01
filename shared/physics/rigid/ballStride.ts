import { add, dot, length, multiply, normalize, sin, turn, turnBetween, type Vec3 } from './math'
import { quaternion, R, vector } from './rapier'
import type { PieceState } from './types'

const asVector = (v: { x: number; y: number; z: number }): Vec3 => [v.x, v.y, v.z]
const zero: Vec3 = [0, 0, 0]

// Rapier 0.20 can stop a spinning sphere at first contact even when its
// individual CCD flag is off. The solver still integrates both velocities
// for the whole tick. Only complete a truncated glide over a fixed plane.
// Preserve the normal travel and both impulses.
export function completeGlide(
  world: InstanceType<typeof R.World>,
  body: InstanceType<typeof R.RigidBody>,
  state: PieceState,
  radius: number,
  inertia: number,
  gravity: number,
) {
  const dt = world.timestep
  const share = (1 + 1 / world.numSolverIterations) / 2
  const slop = world.lengthUnit * world.integrationParameters.normalizedAllowedLinearError
  const mean = (a: Vec3, b: Vec3) => add(a, add(b, a, -1), share)
  const outgoingSpin = asVector(body.angvel())
  const spin = mean(state.spin, outgoingSpin)
  const angle = dt * length(...spin)
  if (angle * radius <= slop || angle > Math.PI / 4) return
  const q = body.rotation()
  const arc = length(...turnBetween(state.rotation, [q.x, q.y, q.z, q.w]))
  if ((2 * sin(angle / 2) - arc) * radius <= slop) return

  const position = asVector(body.translation())
  const travel = add(position, state.position, -1)
  const velocity = asVector(body.linvel())
  const stride = add(zero, mean(state.velocity, velocity), dt)
  if (dot(stride, stride) > radius * radius) return
  const own = body.collider(0)
  let face: Vec3 | undefined
  let linear = 0,
    angular = 0,
    blocked = false
  world.contactPairsWith(own, (other) => {
    const friction = own.friction() * other.friction()
    world.contactPair(own, other, (m, flipped) => {
      if (!m.numSolverContacts()) return
      for (let i = 0; i < m.numContacts(); i++) {
        const j = m.contactImpulse(i)
        linear += j * Math.sqrt(1 + friction * friction)
        angular += j * friction * radius
      }
      if (m.numContacts() !== 1 || m.contactDist(0) <= 0 || !other.parent()?.isFixed()) return
      if (
        other.shapeType() !== R.ShapeType.Cuboid &&
        other.shapeType() !== R.ShapeType.ConvexPolyhedron
      )
        return
      const hit = own.contactCollider(other, 0)
      if (!hit) return
      const n = asVector(hit.normal1)
      if (dot(n, asVector(m.normal())) * (flipped ? -1 : 1) < 1 - 1e-6) return
      if (face) blocked = true
      face = n
    })
  })
  if (!face || blocked) return
  const n: Vec3 = face
  const tangent = (x: Vec3) => add(x, n, -dot(x, n))
  const full = tangent(stride)
  const distance = length(...full)
  if (distance <= slop) return
  const fraction = dot(full, travel) / (distance * distance)
  // A kick in any one of the n solver iterations can shift travel by at
  // most (n-1)/(2n) dt times the speed change from that kick. Bound every
  // contact, including opposing friction, before diagnosing a lost stride.
  const shift = (1 - share) * dt
  const dx = slop + (shift * linear) / body.mass()
  const da = slop / radius + (shift * angular) / inertia
  if (fraction <= 0 || (1 - fraction) * distance <= dx || 2 * sin(angle / 2) - arc <= da) return
  // CCD must have truncated the centre and orientation at the same time.
  if (Math.abs(arc - 2 * sin((fraction * angle) / 2)) > da + (angle * dx) / distance) return
  const extra = add(full, tangent(travel), -1)
  if (dot(extra, travel) <= 0) return
  // An upward completion needs a corresponding loss of kinetic energy.
  // A different contact may also have done work, so decline ambiguous cases.
  if (extra[1] > 1e-7) {
    const spent =
      (dot(state.velocity, state.velocity) -
        dot(velocity, velocity) +
        (inertia / body.mass()) * (dot(state.spin, state.spin) - dot(outgoingSpin, outgoingSpin))) /
      2
    if (gravity * (travel[1] + extra[1]) > spent) return
  }
  // Each convex neighbour stays on its own side of its nearest supporting
  // plane through the entire remaining sweep. Reserve half a free gap for
  // a moving neighbour. An existing compression may only be relieved.
  const reach = length(...extra)
  const room = radius + 2 * reach
  world.collidersWithAabbIntersectingAabb(
    vector(position),
    { x: room, y: room, z: room },
    (other) => {
      if (other.handle === own.handle || other.isSensor()) return true
      const fixed = other.parent()?.isFixed()
      const hit = own.contactCollider(other, fixed ? reach : 2 * reach)
      if (!hit) return true
      const closing = dot(extra, asVector(hit.normal1))
      if (closing > Math.max(0, hit.distance) * (fixed ? 1 : 0.5) + 1e-7) blocked = true
      return !blocked
    },
  )
  if (blocked) return
  body.setTranslation(vector(add(position, extra)), false)
  const delta = turn(add(zero, spin, dt / angle), angle)
  body.setRotation(quaternion(normalize(multiply(delta, state.rotation))), false)
  world.propagateModifiedBodyPositionsToColliders()
}
