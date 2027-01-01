// Fast spheres require different contact timing in flight and on moving
// hardware. This step-local pass predicts missed contacts and isolates
// simple two-body impacts. Crowded contacts stay in the ordinary solver.
import { ballImpact, wallImpact } from './ballImpact'
import type { Compiled } from './dents'
import { add, clamp, conjugate, dot, length, rotate, type Vec3 } from './math'
import { R, vector } from './rapier'
import type { Contact, Party, PieceState } from './types'

type Collider = InstanceType<typeof R.Collider>
const rest: Vec3 = [0, 0, 0]

type BallBody = {
  state: PieceState
  handles: readonly number[]
  impact?: Contact | Contact[]
  plates?: readonly Contact[]
}

type FlightBall = {
  record: BallBody
  radius: number
  stride: number
  x: number
  y: number
  z: number
  driven?: boolean
  needed: boolean
  together: boolean
}
export type AirHit = { a: BallBody } & (
  | (NonNullable<ReturnType<typeof ballImpact>> & { b: BallBody })
  | (NonNullable<ReturnType<typeof wallImpact>> & { wall: number })
)

export function looseBall(state: PieceState, { body }: Compiled) {
  return (
    state.holder === undefined &&
    state.gate === undefined &&
    body.length === 1 &&
    body[0].shape.type === 'ball'
  )
}

type Scene = {
  world: InstanceType<typeof R.World>
  gravity: number
  ahead: number
  dt: number
  owners: ReadonlyMap<number, number>
  parties: readonly Party[]
  excludedPairs: Map<number, Set<number>>
  live: {
    pieces: ReadonlyMap<number, BallBody>
    robots: readonly unknown[]
    steps: number
    touches: ReadonlyMap<number, ReadonlyMap<number, number>>
    variants?: ReadonlyMap<number, unknown>
  }
  piece: (id: number) => Compiled
  robotOn: (id: number) => boolean
  velocityAt: (party: Party, point: Vec3) => Vec3
}

export function predictBallPairs(scene: Scene, rolling: ReadonlySet<BallBody>, impacts: AirHit[]) {
  const {
    world,
    dt,
    gravity,
    ahead,
    owners,
    parties,
    excludedPairs,
    live,
    piece: specOf,
    robotOn,
    velocityAt,
  } = scene
  const bodyOf = (record: BallBody) => world.getRigidBody(record.handles[0])
  const balls: FlightBall[] = []
  let largest = 0
  for (const record of live.pieces.values()) {
    const { state } = record
    const stock = specOf(state.id)
    if (!looseBall(state, stock)) continue
    const stride = state.asleep ? 0 : Math.sqrt(dot(state.velocity, state.velocity)) * dt
    const radius = stock.reach
    largest = Math.max(largest, radius)
    const [x, y, z] = state.position
    balls.push({
      record,
      radius,
      stride,
      x,
      y,
      z,
      driven: undefined,
      needed: false,
      together: false,
    })
  }

  // Robot loads are fixed during prediction. Each ball may occur in many pairs.
  const onRobot = (ball: FlightBall) =>
    (ball.driven ??= live.robots.length > 0 && robotOn(ball.record.state.id))

  // Sweep a short interval on X for each fast ball, including sleeping targets.
  balls.sort((a, b) => a.x - b.x)
  for (let i = 0; i < balls.length; i++) {
    const a = balls[i]
    if (a.stride <= ahead / 2 || rolling.has(a.record)) continue
    const { velocity: u, id } = a.record.state
    // Arm on the preceding tick too. Rapier may already have built the
    // broad phase for a pair that has been moving for several ticks.
    const bound = largest + a.radius + 4 * a.stride + ahead
    // Find the same inclusive left edge as a backward scan. Subtract
    // the coordinates before comparing so a rounded boundary stays put.
    let j = 0,
      hi = i
    while (j < hi) {
      const mid = Math.floor((j + hi) / 2)
      if (a.x - balls[mid].x <= bound) hi = mid
      else j = mid + 1
    }
    for (; j < balls.length && balls[j].x - a.x <= bound; j++) {
      const b = balls[j]
      if (a === b || b.stride > a.stride) continue
      const size = a.radius + b.radius
      const range = size + 2 * (a.stride + b.stride) + ahead
      const limit = range * range
      const dz = a.z - b.z
      if (dz * dz > limit) continue
      const dx = a.x - b.x
      const dy = a.y - b.y
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 > limit) continue
      const { velocity: v, id: other } = b.record.state
      const relative = length(u[0] - v[0], u[1] - v[1], u[2] - v[2]) * dt
      // A wheel can be driving one or both of these balls. Keep the
      // ordinary prediction distance beyond one step of relative travel.
      if (d2 <= (size + ahead + relative) ** 2 && dot(u, v) > 0) a.together = b.together = true
      if (relative <= ahead) continue
      // No flight prediction for pairs already in contact.
      if (d2 <= (size + ahead) ** 2 && live.touches.get(id)?.size && live.touches.get(other)?.size)
        continue
      // At a robot, an approaching pair can close more than the ordinary
      // prediction in one tick. Only extend the speculative range for
      // a crossing and leave all impulses to the multi-contact solver.
      const supported = onRobot(a) || onRobot(b)
      if (supported && (d2 <= (size + ahead) ** 2 || d2 > (size + relative) ** 2)) continue
      // A speculative contact can act on the initial line of centres
      // even if two free spheres pass clear. Test their closest approach
      // this tick, allowing half a millimetre for integration error.
      if (
        supported ||
        (!a.record.plates &&
          !b.record.plates &&
          !live.touches.get(id)?.size &&
          !live.touches.get(other)?.size)
      ) {
        const x = (u[0] - v[0]) * dt
        const y = (u[1] - v[1]) * dt
        const z = (u[2] - v[2]) * dt
        const approach = -(dx * x + dy * y + dz * z) / (relative * relative)
        const t = clamp(approach, 0, 1)
        const closest = length(dx + t * x, dy + t * y, dz + t * z)
        if (supported) {
          if (closest < size) a.needed = b.needed = true
          continue
        }
        const margin = 0.0005
        let skip = closest > size + margin
        if (!skip && (a.stride > b.stride || id < other)) {
          // At a grazing angle even lift can turn a hit into a miss.
          // Use mean relative velocity up to closest approach. The two
          // balls share gravity, so only their applied forces matter.
          let flight: Vec3 | undefined
          let clear = closest > size
          if (t > 0 && d2 - (approach * relative) ** 2 >= (size - margin) ** 2) {
            const acceleration = ({ record }: FlightBall) => {
              const f = bodyOf(record).userForce()
              return add(rest, [f.x, f.y, f.z], 1 / specOf(record.state.id).mass)
            }
            const change = add(acceleration(a), acceleration(b), -1)
            flight = add(add(u, v, -1), change, 0.5 * t * dt)
            const delta: Vec3 = [dx, dy, dz]
            const at = clamp(-dot(delta, flight) / (dot(flight, flight) || 1), 0, dt)
            clear = length(...add(delta, flight, at)) > size
          }
          const hit = ballImpact(
            a.record.state,
            b.record.state,
            specOf(id),
            specOf(other),
            dt,
            flight,
          )
          // An isolated pair has no third body to redirect a near miss.
          if ((hit || clear) && freePair(a, b, balls, hit?.impulse)) {
            if (hit) impacts.push({ a: a.record, b: b.record, ...hit })
            skip = true
          }
        }
        if (skip) {
          const collider = bodyOf(a.record).collider(0)
          let passes = excludedPairs.get(collider.handle)
          if (!passes) {
            passes = new Set()
            excludedPairs.set(collider.handle, passes)
            collider.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS)
          }
          passes.add(bodyOf(b.record).collider(0).handle)
        }
      }
      a.needed = b.needed = true
    }
  }
  const predicted: InstanceType<typeof R.RigidBody>[] = []
  // Rapier applies a constant force in n semi-implicit updates. The mean
  // velocity over the step gains (n + 1)/(2n) of the final velocity change.
  const n = world.numSolverIterations
  const mean = (n + 1) / (2 * n)
  for (const ball of balls) {
    const { record, stride, needed, together, radius } = ball
    if (
      !needed &&
      !together &&
      stride > ahead &&
      !rolling.has(record) &&
      !record.plates &&
      !live.touches.get(record.state.id)?.size &&
      !onRobot(ball)
    ) {
      const hit = freeWall(ball, balls)
      if (hit) impacts.push(hit)
    }
    // A lone ball can ride a moving robot even between tread loads.
    // Keep hard CCD unless nearby links share most of its travel.
    const carried = !together && stride > ahead && onRobot(ball)
    const short = (together || carried) && stride < radius + ahead && !rolling.has(record)
    if ((!needed && !short) || record.state.asleep) continue
    const body = bodyOf(record)
    let distance = needed ? stride + ahead : 0
    // Hard CCD can clip one ball's common tangential travel without
    // changing its velocity. Above one radius of travel, check the
    // displacement relative to nearby moving supports before switching.
    if (short) {
      const { id, velocity } = record.state
      const [x, y, z] = velocity
      const piece = specOf(id)
      const { at } = piece.body[0]
      if ((!at || !dot(at, at)) && !dot(piece.center, piece.center)) {
        const f = body.userForce()
        const h = dt / piece.mass
        const dx = h * f.x
        const dy = h * f.y - gravity * dt
        const dz = h * f.z
        const u = x + mean * dx
        const v = y + mean * dy
        const w = z + mean * dz
        const reach = Math.max(stride, length(u, v, w) * dt)
        const kick = length(dx, dy, dz) * dt
        // Keep hard CCD for a launch that changes the stride by a radius.
        if (together && reach < radius && kick < radius) {
          body.enableCcd(false)
          // Spin can trigger a clamp even within the ordinary prediction.
          if (reach > ahead) distance = reach + ahead
        } else if (reach < radius + ahead && kick < radius) {
          const travel = relativeTravel(record.state, [u, v, w], radius + reach + ahead, carried)
          if (travel !== undefined && travel < radius && (!carried || travel < reach / 2)) {
            body.enableCcd(false)
            if (travel >= ahead || kick >= ahead) distance = reach + ahead
          }
        }
      }
    }
    if (!distance && body.isCcdEnabled()) continue
    // Soft CCD predicts closure with the incoming velocity alone. A
    // roller can reverse a separating sphere inside this step. Retain
    // the normal hard contact prediction when it needs fixed backing.
    if (distance && live.touches.get(record.state.id)?.size) {
      const stock = specOf(record.state.id)
      const f = body.userForce()
      const change = (mean * dt * dt) / stock.mass
      const firm = stock.parts[0].firm
      if (change * length(f.x, f.y, f.z) > firm) {
        const own = body.collider(0)
        let backed = false
        world.contactPairsWith(own, (other) => {
          if (backed || !other.parent()?.isFixed()) return
          const hit = own.contactCollider(other, ahead)
          if (!hit || hit.distance <= 0) return
          const { x, y, z } = hit.normal1
          const approach = dot(record.state.velocity, [x, y, z]) * dt
          const kick = (x * f.x + y * f.y + z * f.z) * change
          if (approach < hit.distance && approach + kick > hit.distance + firm) backed = true
        })
        if (backed) {
          if (!body.isCcdEnabled()) body.enableCcd(true)
          continue
        }
      }
    }
    body.setSoftCcdPrediction(distance)
    predicted.push(body)
  }
  return predicted

  // Use the plane only on the interior of a fixed vertical box face.
  // Curved edges, rolling contacts and competing loads stay in Rapier.
  function freeWall(a: FlightBall, balls: FlightBall[]): AirHit | undefined {
    const { record, stride, radius } = a
    const { state } = record
    const { position, velocity, id } = state
    // Resolve a fast shot only when a tick of rebound would carry
    // it beyond the ordinary contact prediction distance.
    if (length(velocity[0], 0, velocity[2]) * dt <= ahead) return
    const body = bodyOf(record)
    const ball = body.collider(0)
    const reach = stride + ahead
    const room = radius + reach
    let hit: NonNullable<ReturnType<typeof wallImpact>> | undefined
    let face: Collider | undefined
    const check = (c: Collider) => {
      if (
        face ||
        live.variants?.has(c.handle) ||
        parties[owners.get(c.handle)!]?.type !== 'fixture' ||
        c.shapeType() !== R.ShapeType.Cuboid ||
        !c.parent()?.isFixed()
      )
        return !face
      const contact = ball.contactCollider(c, reach)
      if (!contact || contact.distance <= 0) return true
      const { x, y, z } = contact.normal1
      const normal: Vec3 = [x, y, z]
      if (Math.abs(y) > 1e-6) return true
      const piece = specOf(id)
      const restitution = c.restitution()
      if (dot(velocity, normal) * dt * piece.material.restitution * restitution <= ahead)
        return true
      const f = body.userForce(),
        t = body.userTorque()
      const acceleration = add([0, -gravity, 0], [f.x, f.y, f.z], 1 / piece.mass)
      const surface = { friction: c.friction(), restitution }
      const candidate = wallImpact(
        state,
        piece,
        surface,
        dt,
        normal,
        contact.distance,
        acceleration,
        [t.x, t.y, t.z],
      )
      if (!candidate) return true
      const p = c.translation(),
        q = c.rotation(),
        h = c.halfExtents()!
      const inverse = conjugate([q.x, q.y, q.z, q.w])
      const local = rotate(inverse, add(candidate.point, [p.x, p.y, p.z], -1))
      const axes = rotate(inverse, normal)
      if (
        ![h.x, h.y, h.z].every(
          (half, i) =>
            Math.abs(axes[i]) > 1 - 1e-6 ||
            (Math.abs(axes[i]) < 1e-6 && Math.abs(local[i]) + ahead < half),
        )
      )
        return true
      hit = candidate
      face = c
      return false
    }
    if (!live.steps) world.forEachCollider(check)
    else
      world.collidersWithAabbIntersectingAabb(
        vector(position),
        { x: room, y: room, z: room },
        check,
      )
    if (!face || !hit || !freePair(a, face, balls, hit.impulse)) return
    ball.setActiveHooks(R.ActiveHooks.FILTER_CONTACT_PAIRS)
    excludedPairs.set(ball.handle, new Set([face.handle]))
    return { a: record, wall: owners.get(face.handle)!, ...hit }
  }

  /** Leave nearby walls, robots and multi-ball contacts to Rapier.
   *  Include newly added balls before the broad phase sees them. */
  function freePair(
    a: FlightBall,
    other: FlightBall | Collider,
    balls: FlightBall[],
    impulse: Vec3 = rest,
  ) {
    const b = 'record' in other ? other : undefined
    const p = a.record.state.position
    const q = b?.record.state.position ?? p
    const middle = add(p, add(q, p, -1), 0.5)
    // Reserve the same two-tick neighbourhood used by the X sweep.
    const motion = a.radius + (b?.radius ?? 0) + 2 * (a.stride + (b?.stride ?? 0)) + ahead
    const room = length(...add(p, middle, -1)) + Math.max(a.radius, b?.radius ?? 0) + motion
    for (const c of balls) {
      if (c === a || c === b) continue
      const reach = room + c.radius + c.stride
      if (Math.abs(c.x - middle[0]) > reach) continue
      const offset = add(c.record.state.position, middle, -1)
      if (dot(offset, offset) <= reach * reach) return false
    }
    const first = bodyOf(a.record).collider(0)
    const second = 'record' in other ? bodyOf(other.record).collider(0) : other
    // Every fixture collider is convex. A fixed one cannot intervene if
    // the ball stays on this side of its nearest supporting plane. Count
    // all acceleration and impulse towards it for the entire tick.
    const blocked = (c: Collider, own: Collider, { record }: FlightBall, sign: number) => {
      const contact = own.contactCollider(c, motion)
      if (!contact) return false
      if (contact.distance <= ahead || !c.parent()?.isFixed()) return true
      const { x, y, z } = contact.normal1
      const n: Vec3 = [x, y, z]
      const { id, velocity } = record.state
      const f = bodyOf(record).userForce()
      const mass = specOf(id).mass
      const speed = dot(velocity, n) + Math.max(0, (sign * dot(impulse, n)) / mass)
      const acceleration = (f.x * x + f.y * y + f.z * z) / mass - gravity * y
      return contact.distance <= ahead + dt * (speed + dt * Math.max(0, acceleration))
    }
    let clear = true
    const check = (c: Collider) => {
      if (!clear || c.handle === first.handle || c.handle === second.handle) return clear
      if (blocked(c, first, a, -1) || (b && blocked(c, second, b, 1))) clear = false
      return clear
    }
    // Rapier has no broad-phase entries before the first step.
    if (!live.steps) world.forEachCollider(check)
    else
      world.collidersWithAabbIntersectingAabb(vector(middle), { x: room, y: room, z: room }, check)
    return clear
  }

  // A ball in the upper layer may be touching only other balls. In a
  // moving stack the sweep against each nearby link is relative to that
  // link. Keep hard CCD around fixtures or beyond one radius of travel.
  function relativeTravel(
    { id, position, velocity }: PieceState,
    mean: Vec3,
    room: number,
    carried: boolean,
  ) {
    const contacts = live.touches.get(id)!
    // A powered tread can engage before the first rigid contact.
    if (!contacts.size && !carried) return
    for (const i of contacts.keys()) if (parties[i].type === 'fixture') return
    let travel = -1
    world.collidersWithAabbIntersectingAabb(
      vector(position),
      { x: room, y: room, z: room },
      (c) => {
        const p = parties[owners.get(c.handle)!]
        if (p?.type === 'piece') return true
        if (p?.type !== 'robot') {
          travel = -1
          return false
        }
        const v = velocityAt(p, position)
        travel = Math.max(
          travel,
          length(...add(velocity, v, -1)) * dt,
          length(...add(mean, v, -1)) * dt,
        )
        return true
      },
    )
    if (travel >= 0) return travel
  }
}
