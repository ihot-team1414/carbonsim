// A floor and a nearby edge can both enter the speculative manifold before
// either is touched. Two independent restitution targets can then launch the
// ball twice. Advance to the first touch, update the flight and sweep again.
import { ballFlight, dragLoss } from './ballFlight'
import { centred, jointResponse, response, type wallImpact } from './ballImpact'
import { add, cross, dot, identity, length, turnBetween, type Vec3 } from './math'
import { quaternion, R, vector } from './rapier'
import type { PieceSpec, PieceState } from './types'

type Collider = InstanceType<typeof R.Collider>
type Hit = NonNullable<ReturnType<typeof wallImpact>> & { face: Collider }
type Approach = { face: Collider; normal: Vec3; imminent: boolean; distance: number }
type Touch = { face: Collider; normal: Vec3; time: number; speed: number; centre: Vec3 }

const zero: Vec3 = [0, 0, 0]
// Float32 closest points can be a few micrometres apart across a field.
const tolerance = 3e-6

function surface({ face, normal }: Touch) {
  return { normal, friction: face.friction(), restitution: face.restitution() }
}

function supports(a: Vec3, b: Vec3) {
  // A level floor or two slopes whose reactions can together support weight.
  if (a[1] <= -1 + 1e-6 || b[1] <= -1 + 1e-6) return true
  return a[0] * b[0] + a[2] * b[2] < 0 && Math.abs(a[0] * b[2] - a[2] * b[0]) < 1e-5
}

// A fast neighbour or a newly added piece may be outside the broad phase.
// Bound the sphere's relative motion in each moving body's frame.
function movingContact(
  world: InstanceType<typeof R.World>,
  body: InstanceType<typeof R.RigidBody>,
  position: Vec3,
  reach: number,
) {
  const ball = body.collider(0)
  let blocked = false
  world.forEachRigidBody((other) => {
    if (blocked || other.handle === body.handle || other.isFixed()) return
    const p = other.translation()
    const lever = length(position[0] - p.x, position[1] - p.y, position[2] - p.z)
    let travel: number, chord: number
    if (other.isKinematic()) {
      const q = other.nextTranslation(),
        a = other.rotation(),
        b = other.nextRotation()
      travel = length(q.x - p.x, q.y - p.y, q.z - p.z)
      chord = length(...turnBetween([a.x, a.y, a.z, a.w], [b.x, b.y, b.z, b.w]))
    } else {
      const v = other.linvel(),
        w = other.angvel()
      travel = world.timestep * length(v.x, v.y, v.z)
      chord = world.timestep * length(w.x, w.y, w.z)
    }
    for (let i = 0; i < other.numColliders(); i++) {
      const c = other.collider(i)
      if (c.isSensor()) continue
      // A spinning sphere only sweeps its offset about the body's origin.
      const centre = c.translation()
      const arm =
        c.shapeType() === R.ShapeType.Ball
          ? length(centre.x - p.x, centre.y - p.y, centre.z - p.z)
          : lever
      if (ball.contactCollider(c, reach + travel + chord * arm)) blocked = true
    }
  })
  return blocked
}

export function resolveEdges(
  world: InstanceType<typeof R.World>,
  ball: Collider,
  state: PieceState,
  piece: PieceSpec,
  fresh: boolean,
  gravity: number,
  ahead: number,
  variants?: ReadonlyMap<number, ReadonlySet<string>>,
) {
  const radius = centred(piece)
  if (!radius) return
  const {
    mass,
    inertia: [moment],
  } = piece
  const dt = world.timestep
  let { position, velocity, spin } = state
  // Bound travel even if a friction impulse converts spin into translation.
  const speed = Math.sqrt(dot(velocity, velocity) + (moment * dot(spin, spin)) / mass)
  const travel = (speed + gravity * dt) * dt
  const reach = travel + ahead
  const room = radius + reach
  // Most shots are nowhere near two surfaces. Collect broad-phase
  // candidates before crossing into the solver for force and gap queries.
  const nearby: Collider[] = []
  const gather = (c: Collider) => {
    if (c.handle !== ball.handle && !variants?.has(c.handle)) nearby.push(c)
    return true
  }
  if (fresh) world.forEachCollider(gather)
  else
    world.collidersWithAabbIntersectingAabb(vector(position), { x: room, y: room, z: room }, gather)
  // A new stock can add a calibrated face after the last broad phase.
  if (variants)
    for (const [handle, kinds] of variants)
      if (kinds.has(state.kind)) nearby.push(world.getCollider(handle))
  if (nearby.length < 2) return
  const slop = world.lengthUnit * world.integrationParameters.normalizedAllowedLinearError
  // Within the band a slow fall can be an existing support. Require
  // separated faces and a simultaneous touch before taking it over.
  const slow = state.velocity[1] ** 2 < 2 * gravity * ahead || -state.velocity[1] * dt < slop
  const close: Approach[] = []
  const faces: Collider[] = []
  const body = ball.parent()!
  const force = body.userForce(),
    torque = body.userTorque()
  let acceleration = add([0, -gravity, 0], [force.x, force.y, force.z], 1 / mass)
  let angular = add(zero, [torque.x, torque.y, torque.z], 1 / moment)
  // Speculative contacts may act one solver substep before the crossing.
  const horizon = dt * (1 + 1 / world.numSolverIterations)
  for (const face of nearby) {
    if (face.isSensor()) continue
    const hit = ball.contactCollider(face, reach)
    if (!hit) continue
    if (!face.parent()?.isFixed() || hit.distance < -slop - tolerance) return
    const { x, y, z } = hit.normal1
    const normal: Vec3 = [x, y, z]
    const speed = dot(normal, velocity)
    const gap = hit.distance - horizon * (speed + Math.max(0, dot(acceleration, normal)) * horizon)
    if (
      y <= 1e-5 &&
      speed > 1e-6 &&
      (speed * dt > slop || hit.distance > tolerance) &&
      gap <= ahead
    )
      close.push({ face, normal, imminent: gap <= 0, distance: hit.distance })
    faces.push(face)
  }
  if (close.length < 2) return
  let blocked = false
  // A parallel backing plane can lie behind the actual floor. Keep it in
  // the sweep, but decline a third independent approach.
  const leading = close.filter(
    (a) => !close.some((b) => a.distance > b.distance + slop && dot(a.normal, b.normal) > 1 - 1e-6),
  )
  if (leading.length !== 2) return
  const [a, b] = leading
  if (!supports(a.normal, b.normal) || (slow && leading.some((q) => q.distance <= tolerance)))
    return
  if (leading.some((q) => piece.material.restitution * q.face.restitution() > 1 + 1e-6)) return
  // Once both faces are in the predictive manifold, either can trigger
  // restitution. Otherwise require both to approach this step, or a CCD
  // crossing from outside the prediction band.
  const inBand = a.distance <= ahead && b.distance <= ahead
  const imminent = inBand ? a.imminent || b.imminent : a.imminent && b.imminent
  if (!imminent && leading.some((q) => q.distance <= ahead)) return
  if (movingContact(world, body, position, reach)) return
  // Two caps of depth slop that overlap can be one tessellated surface.
  // In that case only a simultaneous hit warrants two support directions.
  const distinct = (x: Vec3, y: Vec3) =>
    radius * (1 - dot(x, y)) >= 4 * slop - (2 * slop ** 2) / radius
  const shape = ball.shape
  let now = 0
  const orientation = quaternion(identity)
  function nearest(face: Collider, centre: Vec3) {
    const hit = face.contactShape(shape, vector(centre), orientation, reach)
    if (!hit) return
    const { x, y, z } = hit.normal2
    return { distance: hit.distance, normal: add(zero, [x, y, z], 1 / length(x, y, z)) }
  }
  // Each fixed part is convex. Repeatedly intersect its closest supporting
  // plane with the accelerated path. This also follows a rounded sweep around
  // the corner of a box or a hull without using the initial normal at impact.
  function incident(face: Collider): Touch | undefined {
    let time = 0
    for (let i = 0; i < 8; i++) {
      const centre = add(add(position, velocity, time), acceleration, (time * time) / 2)
      const hit = nearest(face, centre)
      if (!hit) return
      const { distance, normal } = hit
      const speed = dot(normal, add(velocity, acceleration, time))
      if (distance <= tolerance)
        return speed > 1e-6 ? { face, time, normal, speed, centre } : undefined
      const closing = dot(acceleration, normal)
      const d2 = speed * speed + 2 * distance * closing
      if (d2 <= 0 || (speed <= 0 && closing <= 0)) return
      time +=
        speed > 0 ? (2 * distance) / (speed + Math.sqrt(d2)) : (Math.sqrt(d2) - speed) / closing
      if (time > dt - now) return
    }
    blocked = true
  }

  let correction = zero,
    twist = zero
  const hits: Hit[] = []
  let ordinary = false
  for (;;) {
    const options = faces
      .flatMap((face) => incident(face) ?? [])
      .sort(
        (a, b) =>
          a.time - b.time ||
          b.speed - a.speed ||
          a.normal[1] - b.normal[1] ||
          a.normal[0] - b.normal[0] ||
          a.normal[2] - b.normal[2],
      )
    if (blocked) return
    if (!options.length) {
      if (!hits.length && (slow || !imminent || !distinct(a.normal, b.normal))) return
      break
    }
    const [first, second] = options
    const { centre, time } = first
    const simultaneous = second && (second.time - time) * second.speed <= tolerance
    if (hits.length === 2 || !leading.some((q) => q.face === first.face)) return
    if (!hits.length) {
      const other = first.face === a.face ? b : a
      // Compare the two spherical contact patches at the first touch.
      // The initial normals can be almost parallel high above a lip.
      const nearby = nearest(other.face, centre)
      if (!nearby || Math.abs(dot(first.normal, nearby.normal)) >= 1 - 1e-6) return
      if (!simultaneous && (slow || !distinct(first.normal, nearby.normal))) return
      if (!second && inBand && travel <= ahead) {
        // Trust a separated single impact only within the prediction band.
        // A longer CCD sweep can stop at the first face and load it again.
        // Allow one solver substep for the other predicted contact.
        const projected = other.distance - dot(add(centre, position, -1), other.normal)
        const speed = Math.max(dot(velocity, other.normal), first.speed)
        ordinary = projected > slop + (speed * dt) / world.numSolverIterations
      }
    }
    position = centre
    velocity = add(velocity, acceleration, time)
    spin = add(spin, angular, time)
    now += time
    const apply = ({ face, normal }: Touch, value: ReturnType<typeof response>) => {
      hits.push({
        face,
        time: now,
        point: add(centre, normal, radius),
        normal,
        ...value,
        ra: radius,
        rb: 0,
      })
      velocity = add(velocity, value.impulse, -1 / mass)
      spin = add(spin, cross(value.impulse, normal), radius / moment)
    }
    let primary: Touch | undefined = first
    if (simultaneous) {
      if (hits.length || !leading.some((x) => x.face === second.face)) return
      const pair = jointResponse(piece, radius, velocity, spin, surface(first), surface(second))
      if (pair) {
        apply(first, pair[0])
        apply(second, pair[1])
        primary = undefined
      } else {
        const required = (q: Touch) =>
          (1 + piece.material.restitution * q.face.restitution()) * q.speed
        if (required(second) > required(first)) primary = second
      }
    }
    if (primary) {
      const { normal } = primary
      const speed = dot(velocity, normal)
      const slip = add(add(velocity, normal, -speed), cross(spin, normal), radius)
      apply(
        primary,
        response(
          piece.material,
          surface(primary),
          1 / mass,
          1 / mass + radius ** 2 / moment,
          normal,
          speed,
          slip,
        ),
      )
    }

    // drag() already supplied an air force for this entire step. Replace its
    // remaining impulse with one evaluated on the outgoing flight. Drag must
    // reverse with the rebound even on a perfectly elastic, frictionless face.
    const left = dt - now
    if (left > 0 && (piece.drag || piece.magnus || piece.spinDecay)) {
      const speed = length(...velocity)
      const loss = piece.drag && speed >= 0.05 ? dragLoss(piece.drag, mass, speed, left) : 0
      const air = ballFlight(piece, { velocity, spin }, left, gravity, loss, zero)
      const delta = add(air?.impulse ?? zero, add(acceleration, [0, gravity, 0]), -left * mass)
      const turn = add(air?.twist ?? zero, angular, -left * moment)
      correction = add(correction, delta)
      twist = add(twist, turn)
      acceleration = add(acceleration, delta, 1 / (left * mass))
      angular = add(angular, turn, 1 / (left * moment))
    }
  }
  if (ordinary && hits.length === 1) return
  return { faces, hits, correction, twist }
}
