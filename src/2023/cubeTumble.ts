import { Quaternion, Vector3 } from 'three'
import type { cubeBumpers, Surface } from './cubeBumpers'
import { FIELD_MAX_Z, FIELD_MIN_Z, GRID, HIGH_X } from './fieldLayout'
import { grip } from './kinematics'

const { abs, min, max, sqrt, sin, cos } = Math
export const gravity = 9.80665,
  quietFrames = 20
const dt = 0.001
// Same rounded core as cubeSkin. The inertia per unit mass of a thin
// hollow cube is isotropic, so angular velocity is fixed in free flight.
const half = grip('cube'),
  inertia = (10 / 9) * half ** 2
export const core = 0.082,
  radius = half - core,
  reach = radius + sqrt(3) * core
const floor = new Vector3(0, 1, 0),
  rail = new Vector3(0, 0, -1),
  nearRail = new Vector3(0, 0, 1),
  grid = new Vector3(-1, 0, 0),
  back = new Vector3(1, 0, 0)
const corners: Vector3[] = []
for (const x of [-core, core])
  for (const y of [-core, core]) for (const z of [-core, core]) corners.push(new Vector3(x, y, z))

// Project the three core axes onto the floor or rail normal.
export function support({ x, y, z, w }: Quaternion, side = false) {
  const axes = side
    ? abs(2 * (x * z - w * y)) + abs(2 * (y * z + w * x)) + abs(1 - 2 * (x * x + y * y))
    : abs(2 * (x * y + w * z)) + abs(1 - 2 * (x * x + z * z)) + abs(2 * (y * z - w * x))
  return radius + core * axes
}

type State = { time: number; p: Vector3; q: Quaternion; v: Vector3; spin: Vector3 }
type Contact = {
  n: Vector3
  r: Vector3
  arm: Vector3
  target: number
  patch: number
  load: number
  friction: Vector3
  rolling: Vector3
  surface?: Surface
}

// Exact free rotation about a world-space axis. Preserve the quaternion
// sign even through several revolutions between consecutive impacts.
function rotate(q: Quaternion, spin: Vector3, seconds: number) {
  const speed = spin.length()
  if (!speed) return q
  const a = 0.5 * speed * seconds,
    scale = sin(a) / speed
  return q
    .premultiply(new Quaternion(spin.x * scale, spin.y * scale, spin.z * scale, cos(a)))
    .normalize()
}

const slip = new Vector3(),
  impulse = new Vector3(),
  torque = new Vector3()
// Accumulated normal and two-axis Coulomb impulses. Simultaneous vertices
// on an edge or a face share the load, including the torque from sliding.
function solve(c: Contact, v: Vector3, spin: Vector3) {
  const { r, n, arm } = c
  const vn = v.dot(n) + spin.dot(arm)
  const normal = max(-c.load, (c.target - vn) / (1 + arm.lengthSq() / inertia))
  c.load += normal
  v.addScaledVector(n, normal)
  spin.addScaledVector(arm, normal / inertia)

  // Invert the contact's 2D effective mass in the tangent plane. Isotropic
  // inertia leaves just one correction along the projected lever arm.
  slip.crossVectors(spin, r).add(v)
  if (c.surface) slip.sub(c.surface.velocity)
  slip.addScaledVector(n, -slip.dot(n))
  const offset = r.dot(n)
  const tangent = torque.copy(r).addScaledVector(n, -offset)
  slip.addScaledVector(tangent, tangent.dot(slip) / (inertia + offset * offset))
  impulse.copy(c.friction).addScaledVector(slip, -inertia / (inertia + r.lengthSq()))
  impulse.clampLength(0, (n === floor ? 0.52 : c.surface ? 0.225 : 0.25) * c.load)
  slip.subVectors(impulse, c.friction)
  c.friction.copy(impulse)
  v.add(slip)
  spin.addScaledVector(torque.crossVectors(r, slip), 1 / inertia)

  torque.copy(spin)
  if (c.surface) torque.y += c.surface.yawRate
  torque.addScaledVector(n, -torque.dot(n)).multiplyScalar(-inertia)
  torque.add(c.rolling).clampLength(0, c.patch * c.load)
  spin.addScaledVector(impulse.subVectors(torque, c.rolling), 1 / inertia)
  c.rolling.copy(torque)
}

type Release = Omit<State, 'time'> & { restitution: number }

// Additional fixed surfaces can test each rounded core vertex in world
// coordinates. Their impulses share the floor's iterative contact solve.
export type CubeSurfaces = {
  vertex: (x: number, y: number, z: number, hit: (normal: Vector3, depth: number) => void) => void
  edges: (center: Vector3, hit: (x: number, y: number, z: number, skin: number) => void) => void
}

type Moving = {
  start: number
  continuing?: boolean
  probe: ReturnType<typeof cubeBumpers>
  hits: { time: number; index: number }[]
  // The simulator still needs the measured portion of a failed throw.
  lost?: (frames: State[], impact: number) => void
}

// Shared by cached flights and by independent cubes left on the field.
// One step evaluates only the supplied physical poses at the end of that
// interval. Callers choose when to sample, record, sleep or wake the body.
export function cubeBody(input: Release, quiet = 0, surfaces?: CubeSurfaces) {
  const p = input.p.clone(),
    v = input.v.clone(),
    q = input.q.clone(),
    spin = input.spin.clone()
  const contacts: Contact[] = []
  const vertex = new Vector3()
  // A panel edge can strike the middle of a face without touching any
  // core corner. Project its points onto the rounded box in the body frame.
  const inverse = new Quaternion(),
    offset = new Vector3()
  function edge(x: number, y: number, z: number, skin: number) {
    offset.set(x, y, z).sub(p).applyQuaternion(inverse)
    vertex.copy(offset).clampScalar(-core, core)
    offset.subVectors(vertex, offset)
    const d = offset.lengthSq(),
      r = radius + skin
    if (!d || d >= r * r) return
    vertex.applyQuaternion(q)
    contact(offset.clone().normalize().applyQuaternion(q), r - sqrt(d))
  }
  function contact(n: Vector3, depth: number, surface?: Surface) {
    if (depth < 0) return
    const r = vertex.clone().addScaledVector(n, -radius)
    const arm = new Vector3().crossVectors(r, n)
    const speed = surface ? surface.velocity.dot(n) : 0
    const vn = v.dot(n) + spin.dot(arm) - speed
    // Estimate rebound against a cloth-covered foam pad. Work in its
    // moving frame for both restitution and the friction constraint.
    const bounce = vn < -0.4 ? -(surface ? 0.34 : input.restitution) * vn : 0
    const target = speed + max(bounce, min(0.2, (0.15 * depth) / dt))
    // The soft vinyl spreads a hard face hit across a broader patch than a
    // glancing corner hit. Let slow rocking decay without sticking on an edge.
    const flat = arm.lengthSq() / (2 * core ** 2)
    const patch =
      0.01 * min(1, spin.length() / 3) + (0.016 + 0.044 * flat) * min(1, max(0, -vn / 1.1))
    contacts.push({
      r,
      n,
      arm,
      target,
      // The narrow wrap supplies less rolling resistance than a full
      // carpet patch. The remaining torque comes from the actual lever arm.
      patch: surface ? 0.015 : patch,
      load: 0,
      friction: new Vector3(),
      rolling: new Vector3(),
      surface,
    })
  }
  function pad(surface: Surface) {
    // Adjacent edges of the rounded core often report the same corner.
    for (const c of contacts)
      if (
        c.surface?.index === surface.index &&
        c.surface.vertex.distanceToSquared(surface.vertex) < 1e-8 &&
        c.n.dot(surface.normal) > 0.9999
      )
        return
    vertex.copy(surface.vertex)
    contact(surface.normal, surface.depth, surface)
  }
  function advance(
    time: number,
    step: number,
    probe?: Moving['probe'],
    inBounds?: (from: Vector3, to: Vector3) => boolean,
    previous?: Vector3,
  ) {
    p.addScaledVector(v, step)
    p.y -= (gravity * step ** 2) / 2
    if (inBounds && !inBounds(previous!, p)) return -Infinity
    v.y -= gravity * step
    rotate(q, spin, step)
    contacts.length = 0
    for (const corner of corners) {
      vertex.copy(corner).applyQuaternion(q)
      contact(floor, radius - p.y - vertex.y)
      surfaces?.vertex(p.x + vertex.x, p.y + vertex.y, p.z + vertex.z, contact)
      if (probe) {
        const near = FIELD_MIN_Z - (p.z + vertex.z - radius)
        const front = p.x + vertex.x + radius - GRID
        const rear = HIGH_X - (p.x + vertex.x - radius)
        if (max(near, front, rear) > 0.012 || (near >= 0 && p.y + vertex.y > 0.508))
          return -Infinity
        contact(nearRail, near)
        contact(grid, front)
        contact(back, rear)
      }
      if (!surfaces && p.z + vertex.z + radius >= FIELD_MAX_Z) {
        // Reject a throw over the 20-inch rail instead of bouncing off air.
        if (p.y + vertex.y > 0.508) return -Infinity
        contact(rail, p.z + vertex.z + radius - FIELD_MAX_Z)
      }
    }
    if (surfaces) {
      inverse.copy(q).conjugate()
      surfaces.edges(p, edge)
    }
    const gap = probe?.(time, p, q, pad) ?? Infinity
    // A cube pinned between two prescribed bodies can have no rigid
    // solution. Reject incompatible constraints before they add energy.
    if (
      probe &&
      (gap < -0.015 ||
        p.z + support(q, true) > FIELD_MAX_Z + 0.012 ||
        p.y < support(q) - 0.012 ||
        (!step && !contacts.some((c) => c.surface)))
    )
      return -Infinity
    for (let pass = 0; pass < 8; pass++) for (const c of contacts) solve(c, v, spin)
    if (probe && v.lengthSq() + inertia * spin.lengthSq() > 16 ** 2) return -Infinity
    // A temporary balance on one shoulder is not a sleeping cube.
    quiet =
      contacts.length &&
      v.lengthSq() + spin.lengthSq() * half ** 2 < 0.0001 &&
      support(q) - half < 0.0001 &&
      (!probe || p.y < half + 0.0002)
        ? quiet + 1
        : 0
    return gap
  }
  return {
    p,
    q,
    v,
    spin,
    contacts,
    advance,
    get quiet() {
      return quiet
    },
    get sleeping() {
      return quiet >= quietFrames
    },
  }
}

export function cubeTumble(
  input: Release,
  inBounds?: (from: Vector3, to: Vector3) => boolean,
  moving?: Moving,
) {
  const body = cubeBody(input)
  const { p, v, q, spin, contacts } = body
  let time = moving?.start ?? 0,
    impact = Infinity
  const frames: State[] = []
  function save() {
    frames.push({ time, p: p.clone(), q: q.clone(), v: v.clone(), spin: spin.clone() })
  }
  function lost() {
    if (moving?.lost) {
      if (frames.at(-1)?.time !== time) save()
      moving.lost(frames, impact)
    }
    return undefined
  }
  // A replay edit may resume in free motion between impulses.
  if (!moving || moving.continuing) save()
  // A sustained push has many impulses but only one onset. Require
  // separation and a fresh impulse to count a second blow by the same peer.
  const last: number[] = []
  let horizon = 0
  while (time < (moving ? moving.start + 7 : 4)) {
    // Advance directly to the bounding sphere's first possible contact.
    // Only the last few centimetres need the millisecond solver.
    const fall = p.y > reach ? (v.y + sqrt(v.y ** 2 + 2 * gravity * (p.y - reach))) / gravity : 0
    const side = v.z > 0 ? (FIELD_MAX_Z - reach - p.z) / v.z : Infinity
    // Resume *at* the refined contact, before advancing another frame.
    const step =
      moving && !frames.length ? 0 : max(dt, min(fall, side, moving ? horizon : Infinity))
    time += step
    const gap = body.advance(time, step, moving?.probe, inBounds, frames.at(-1)?.p ?? input.p)
    if (gap === -Infinity) return lost()
    horizon = min(0.025, gap / 24)
    if (!contacts.length) continue
    if (impact === Infinity && contacts.some((c) => c.n === floor)) impact = time
    if (moving) {
      for (const c of contacts) {
        if (!c.surface || !c.load) continue
        const { index } = c.surface
        if (last[index] === undefined || (time - last[index] > 0.06 && c.load > 0.04))
          moving.hits.push({ time, index })
        last[index] = time
      }
    }
    save()
    if (body.sleeping) break
  }
  if (!body.sleeping) return lost()
  const duration = time,
    quietStart = frames[frames.length - quietFrames].time
  function before(t: number) {
    let lo = 0,
      hi = frames.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (frames[mid].time <= t) lo = mid
      else hi = mid
    }
    return frames[lo]
  }
  function at(seconds: number) {
    const t = min(duration, max(frames[0].time, seconds))
    const frame = before(t)
    const elapsed = t - frame.time
    const center = frame.p.clone().addScaledVector(frame.v, elapsed)
    center.y -= (gravity * elapsed ** 2) / 2
    return { center, orientation: rotate(frame.q.clone(), frame.spin, elapsed) }
  }
  return { frames, duration, impact, quietStart, at, before, restitution: input.restitution }
}
