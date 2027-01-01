import { add, cross, dot, length, type Vec3 } from './math'
import type { Material, PieceSpec, PieceState } from './types'

const zero: Vec3 = [0, 0, 0]

/** Restrict the scalar inertia calculation to centred, isotropic spheres. */
export function centred({ body, center, inertia: [x, y, z], cavity }: PieceSpec) {
  const { shape, at } = body[0]
  if (cavity || (center && dot(center, center)) || (at && dot(at, at))) return
  if (body.length === 1 && shape.type === 'ball' && x === y && y === z) return shape.radius
}

/** First glancing impact in free flight. Gravity cancels in relative motion.
 *  Normal and impulse point from the first sphere towards the second. */
export function ballImpact(
  a: PieceState,
  b: PieceState,
  first: PieceSpec,
  second: PieceSpec,
  dt: number,
  v: Vec3 = add(a.velocity, b.velocity, -1),
) {
  const ra = centred(first)
  const rb = centred(second)
  if (!ra || !rb || a.asleep || b.asleep) return
  const d = add(b.position, a.position, -1)
  const closing = dot(d, v)
  const speed2 = dot(v, v)
  const size = ra + rb
  if (closing <= 0 || dot(d, d) <= size * size) return
  const offset2 = dot(d, d) - (closing * closing) / speed2
  if (offset2 >= size * size) return
  const time = closing / speed2 - Math.sqrt((size * size - offset2) / speed2)
  if (time < 0 || time > dt) return
  const normal = add(zero, add(d, v, -time), 1 / size)
  const speed = dot(v, normal)
  const spin = add(add(zero, a.spin, ra), b.spin, rb)
  const slip = add(add(v, normal, -speed), cross(spin, normal))
  // A central collision without slip already has the right normal in Rapier.
  if (offset2 <= 0.001 ** 2 && dot(slip, slip) < 1e-8) return
  const inverseMass = 1 / first.mass + 1 / second.mass
  const mobility = inverseMass + (ra * ra) / first.inertia[0] + (rb * rb) / second.inertia[0]
  const impulse = response(
    first.material,
    second.material,
    inverseMass,
    mobility,
    normal,
    speed,
    slip,
  )
  return { time, normal, ...impulse, ra, rb }
}

/** A vertical face has infinite mass. Use the speed and slip at first contact. */
export function wallImpact(
  a: PieceState,
  piece: PieceSpec,
  surface: Material,
  dt: number,
  normal: Vec3,
  gap: number,
  acceleration: Vec3,
  torque: Vec3,
) {
  const ra = centred(piece)
  if (!ra || gap <= 0) return
  const incoming = dot(a.velocity, normal)
  const discriminant = incoming ** 2 + 2 * gap * dot(acceleration, normal)
  if (incoming <= 0 || discriminant <= 0) return
  const speed = Math.sqrt(discriminant)
  const time = (2 * gap) / (incoming + speed)
  if (time > dt) return
  const velocity = add(a.velocity, acceleration, time)
  const spin = add(a.spin, torque, time / piece.inertia[0])
  const slip = add(add(velocity, normal, -speed), cross(spin, normal), ra)
  const inverseMass = 1 / piece.mass
  const mobility = inverseMass + (ra * ra) / piece.inertia[0]
  const impulse = response(piece.material, surface, inverseMass, mobility, normal, speed, slip)
  const centre = add(add(a.position, a.velocity, time), acceleration, (time * time) / 2)
  return { time, normal, ...impulse, ra, rb: 0, point: add(centre, normal, ra) }
}

// Stop slip at the two contact points, up to the Coulomb limit.
export function response(
  first: Material,
  second: Material,
  inverseMass: number,
  mobility: number,
  normal: Vec3,
  speed: number,
  slip: Vec3,
) {
  const load = ((1 + first.restitution * second.restitution) * speed) / inverseMass
  const limit = first.friction * second.friction * load
  const impulse = add(
    add(zero, normal, load),
    slip,
    Math.min(1 / mobility, limit / (length(...slip) || 1)),
  )
  return { impulse, load }
}

type Face = Material & { normal: Vec3 }
/** Two fixed faces reached together. Solve the normal speeds simultaneously.
 * A negative load means only the dominant face is active. */
export function jointResponse(
  piece: PieceSpec,
  radius: number,
  v: Vec3,
  w: Vec3,
  a: Face,
  b: Face,
) {
  const {
    mass,
    material,
    inertia: [moment],
  } = piece
  const c = dot(a.normal, b.normal)
  const s2 = 1 - c * c
  if (s2 <= 1e-8) return
  const required = (p: Face) => mass * (1 + material.restitution * p.restitution) * dot(v, p.normal)
  const ja = required(a),
    jb = required(b)
  // The 2×2 normal inverse-mass matrix is [1, c; c, 1] / mass.
  const na = (ja - c * jb) / s2,
    nb = (jb - c * ja) / s2
  if (na <= 0 || nb <= 0) return

  if (!material.friction || (!a.friction && !b.friction))
    return [
      { load: na, impulse: add(zero, a.normal, na) },
      { load: nb, impulse: add(zero, b.normal, nb) },
    ]

  // Edgewise friction couples the two slips through translation and spin.
  const sin = Math.sqrt(s2)
  const edge = add(zero, cross(a.normal, b.normal), 1 / sin)
  const slip = (p: Face) => dot(add(v, cross(w, p.normal), radius), edge)
  const k = 1 / mass + (radius * radius) / moment,
    l = 1 / mass + (c * radius * radius) / moment
  const fa = slip(a),
    fb = slip(b)
  const shared = (fa + fb) / (2 * (k + l)),
    opposed = (fa - fb) / (2 * (k - l))
  let za = shared + opposed,
    zb = shared - opposed
  // When one contact would have to drive its own slip, let the other stop alone.
  if (za * fa < 0 || !a.friction) {
    za = 0
    zb = fb / k
  }
  if (zb * fb < 0 || !b.friction) {
    zb = 0
    za = fa / k
  }

  // The only free in-plane motion is spin around the edge. Each contact
  // can remove half. Use it only where mean slip resists that traction.
  const spin = dot(w, edge)
  const v2 = add(add(add(zero, v, 2), a.normal, -na / mass), b.normal, -nb / mass)
  const turn = (p: Face) =>
    p.friction && spin * (dot(cross(edge, p.normal), v2) + radius * spin) > 0
      ? (spin * moment) / (2 * radius)
      : 0
  const ta = turn(a),
    tb = turn(b)
  // Shift normal load to cancel the in-plane shear and preserve both rebounds.
  const da = (c * ta + tb) / sin,
    db = -(ta + c * tb) / sin
  function bound(p: Face, load: number, axial: number, twist: number, change: number) {
    const mu = p.friction * material.friction
    // Keep both loads compressive and |shear| <= mu * (load + change).
    if (!mu) return change < -load ? -load / change : 1
    const needed = Math.sqrt(axial * axial + twist * twist) - mu * change
    return needed > mu * load ? (mu * load) / needed : 1
  }
  const share = Math.min(bound(a, na, za, ta, da), bound(b, nb, zb, tb, db))
  function impulse({ normal }: Face, load: number, axial: number, twist: number) {
    const shear = add(add(zero, edge, axial), cross(edge, normal), twist)
    return { load, impulse: add(add(zero, normal, load), shear, share) }
  }
  return [impulse(a, na + da * share, za, ta), impulse(b, nb + db * share, zb, tb)]
}
