import type { Base, Twist } from './drive'

// SI units. A positive yaw rotates +x toward +z. The square extends to the
// outside of the cloth, with its mass centered on the chassis.
export type Body = Base & Twist & { mass: number; half: number }
// Normal points from the first body to the second, even if the solver
// used the second body's face. It is independent of the patch location.
export type Hit = { impulse: number; closing: number; x: number; z: number; nx: number; nz: number }
export type Rebound = (closing: number) => number
export type ContactMaterial = {
  give: number // depth of cloth/foam sharing the impact, m
  resetGap: number // separation before a new strike, m
  wallFriction: number
}

// The first compression can return stored energy. A drive pressing back
// into the same face must settle, even across solver passes and substeps.
export class ContactPatches<T> {
  private active = new WeakMap<object, Set<T>>()
  constructor(readonly material: ContactMaterial) {}
  release(body: object, gap: (other: T) => number) {
    const set = this.active.get(body)
    if (set) for (const other of set) if (gap(other) > this.material.resetGap) set.delete(other)
  }
  begin(body: object, other: T) {
    let set = this.active.get(body)
    if (!set) this.active.set(body, (set = new Set()))
    if (set.has(other)) return false
    set.add(other)
    return true
  }
}

const { abs, cos, sin, max, min } = Math
// Signed distance on the most separated bumper axis (negative for overlap).
export function bumperClearance(a: Base, b: Base, half: number, otherHalf: number) {
  const dx = b.x - a.x,
    dz = b.z - a.z
  const overlap = abs(cos(a.yaw - b.yaw)) + abs(sin(a.yaw - b.yaw))
  const axis = (yaw: number) =>
    max(abs(dx * cos(yaw) + dz * sin(yaw)), abs(dx * sin(yaw) - dz * cos(yaw)))
  return max(axis(a.yaw) - half - otherHalf * overlap, axis(b.yaw) - otherHalf - half * overlap)
}

// Estimates for cloth over foam FRC bumpers. Suppress bounce in slow pushes
// and let 2 mm of give spread the load on nearly parallel faces.
const restitution = 0.15,
  reboundSpeed = 0.3,
  friction = 0.4,
  give = 0.002

// Both face axes of A give the same projected radius for B. Pick the axis
// with greater center separation to get the shallower overlap.
function face(a: Body, b: Body, projection: number) {
  const c = cos(a.yaw),
    s = sin(a.yaw)
  const dx = b.x - a.x,
    dz = b.z - a.z
  const u = dx * c + dz * s,
    v = dz * c - dx * s
  const along = abs(u) >= abs(v)
  const sign = (along ? u : v) < 0 ? -1 : 1
  const reach = b.half * projection
  return {
    nx: sign * (along ? c : -s),
    nz: sign * (along ? s : c),
    depth: a.half + reach - max(abs(u), abs(v)),
    reach,
  }
}

// Report the normal impulse (N s), pre-impact closing speed (m/s) and
// center of pressure. Touching or separating pairs can have zero impulse.
export function collide(a: Body, b: Body, rebound?: Rebound, compression = give): Hit | undefined {
  const dx = b.x - a.x,
    dz = b.z - a.z
  if (dx * dx + dz * dz > 2 * (a.half + b.half) ** 2 + 1e-10) return
  const angle = b.yaw - a.yaw
  const projection = abs(cos(angle)) + abs(sin(angle))
  const first = face(a, b, projection)
  if (first.depth < -1e-10) return
  const second = face(b, a, projection)
  if (second.depth < -1e-10) return
  if (first.depth <= second.depth) return resolve(a, b, first, rebound, compression)
  const hit = resolve(b, a, second, rebound, compression)
  hit.nx = -hit.nx
  hit.nz = -hit.nz
  return hit
}

function resolve(
  a: Body,
  b: Body,
  { nx, nz, depth, reach }: ReturnType<typeof face>,
  rebound: Rebound | undefined,
  give: number,
) {
  const ma = 1 / a.mass,
    mb = 1 / b.mass
  // Uniform square estimate I = m (2h)² / 6. Split position correction by
  // inverse mass separately from the impulse so overlap cannot launch a robot.
  const ia = (1.5 * ma) / a.half ** 2,
    ib = (1.5 * mb) / b.half ** 2
  const shift = max(0, depth) / (ma + mb)
  a.x -= nx * shift * ma
  a.z -= nz * shift * ma
  b.x += nx * shift * mb
  b.z += nz * shift * mb

  // Measure offsets along the tangent (-nz, nx) from A's center. Clip B's
  // incident edge to A's face and the strip within the cloth's give. Using
  // step penetration here would make the lever arm depend on the timestep.
  const offset = (b.z - a.z) * nx - (b.x - a.x) * nz
  const c = cos(b.yaw),
    s = sin(b.yaw)
  // Rotate B's local basis by quarter turns to align its first axis with
  // the normal as closely as possible. Its components are (p, q).
  let p = c * nx + s * nz,
    q = s * nx - c * nz
  if (abs(q) > abs(p)) [p, q] = [q, -p]
  if (p < 0) [p, q] = [-p, -q]
  const center = offset - b.half * q
  let lo = center - b.half * p,
    hi = center + b.half * p
  if (q > 0) lo = max(lo, hi - (give * p) / q)
  if (q < 0) hi = min(hi, lo - (give * p) / q)
  lo = max(-a.half, lo)
  hi = min(a.half, hi)

  // Solve the whole patch at once. A normal impulse through 'neutral'
  // changes both yaw rates equally. Moving it along the face also cancels
  // relative spin, up to the point where one end would have to pull.
  const neutral = (offset * ib) / (ia + ib)
  const spin = a.omega - b.omega
  const speed = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz - b.omega * offset
  const inverseMass = (t: number) => ma + mb + ia * t * t + ib * (offset - t) ** 2
  const load = (speed - spin * neutral) / inverseMass(neutral)
  let t = load > 0 ? neutral - spin / ((ia + ib) * load) : spin > 0 ? lo : hi
  t = max(lo, min(hi, t))
  const closing = max(0, speed - spin * t)
  if (!closing) t = (lo + hi) / 2
  const x = a.x + nx * a.half - nz * t,
    z = a.z + nz * a.half + nx * t
  if (!closing) return { impulse: 0, closing, x, z, nx, nz }

  const bounce = rebound
    ? min(1, max(0, rebound(closing)))
    : closing > reboundSpeed
      ? restitution
      : 0
  const impulse = ((1 + bounce) * closing) / inverseMass(t)
  a.omega += ia * t * impulse
  b.omega += ib * (offset - t) * impulse

  // Solve slip after the normal impulse, including the new yaw rates.
  // Cap friction by both Coulomb's limit and the impulse that stops slip.
  const slip = (a.vz - b.vz) * nx - (a.vx - b.vx) * nz + a.omega * a.half + b.omega * reach
  const stop = slip / (ma + mb + ia * a.half ** 2 + ib * reach ** 2)
  const limit = friction * impulse
  const drag = max(-limit, min(limit, stop))
  a.omega -= ia * a.half * drag
  b.omega -= ib * reach * drag
  const jx = nx * impulse - nz * drag,
    jz = nz * impulse + nx * drag
  a.vx -= ma * jx
  a.vz -= ma * jz
  b.vx += mb * jx
  b.vz += mb * jz
  return { impulse, closing, x, z, nx, nz }
}

// Keep pair order stable and reapply walls after every round of shoves.
// A replay can spend the extra passes for wedged stacks only on its tracked
// robot. In a fully simulated game every pair gets the same treatment.
export function resolveContacts(
  bodies: Body[],
  constrain: (b: Body, index: number) => void,
  onImpact?: (i: number, j: number, hit: Hit, vx: number, vz: number) => void,
  tracked?: number,
  rebound?: Rebound,
  patches?: ContactPatches<Body>,
) {
  function gap(a: Body, b: Body) {
    return bumperClearance(a, b, a.half, b.half)
  }
  function wedged() {
    if (tracked !== undefined)
      return bodies.some((b, i) => i !== tracked && gap(bodies[tracked], b) < -0.001)
    for (let i = 0; i < bodies.length; i++)
      for (let j = i + 1; j < bodies.length; j++)
        if (gap(bodies[i], bodies[j]) < -0.001) return true
    return false
  }
  if (patches) for (const a of bodies) patches.release(a, (b) => gap(a, b))
  for (let pass = 0; pass < 36; pass++) {
    let touched = false
    for (let i = 0; i < bodies.length; i++) {
      const a = bodies[i]
      const { x, z, yaw } = a
      constrain(a, i)
      // Earlier pairs were checked before this chassis met the wall.
      // A divider can push it back into them, even on a split tick.
      if (!touched && i && (x !== a.x || z !== a.z || yaw !== a.yaw))
        for (let j = 0; j < i; j++) if (gap(bodies[j], a) < 0) touched = true
      for (let j = i + 1; j < bodies.length; j++) {
        const { vx, vz } = a
        const b = bodies[j]
        let fresh = true
        const response =
          patches && rebound
            ? (speed: number) => {
                fresh = patches.begin(a, b)
                return fresh ? rebound(speed) : 0
              }
            : rebound
        const hit = collide(a, b, response, patches?.material.give)
        if (!hit) continue
        touched = true
        if (fresh && hit.impulse > 0) onImpact?.(i, j, hit, vx, vz)
      }
    }
    if (!touched) break
    for (let i = 0; i < bodies.length; i++) constrain(bodies[i], i)
    if (pass >= 5 && !wedged()) break
  }
}
