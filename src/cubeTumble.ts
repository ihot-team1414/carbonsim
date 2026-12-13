import { Quaternion, Vector3 } from 'three'
import { FIELD_MAX_Z } from './fieldLayout'
import { grip } from './kinematics'

const { abs, min, max, sqrt, sin, cos } = Math
const gravity = 9.80665,
  dt = 0.001
// Same rounded core as cubeSkin. The inertia per unit mass of a thin
// hollow cube is isotropic, so angular velocity is fixed in free flight.
const half = grip('cube'),
  core = 0.082,
  radius = half - core,
  inertia = (10 / 9) * half ** 2
export const reach = radius + sqrt(3) * core
const floor = new Vector3(0, 1, 0),
  rail = new Vector3(0, 0, -1)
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
  slip.addScaledVector(n, -slip.dot(n))
  const offset = r.dot(n)
  const tangent = torque.copy(r).addScaledVector(n, -offset)
  slip.addScaledVector(tangent, tangent.dot(slip) / (inertia + offset * offset))
  impulse.copy(c.friction).addScaledVector(slip, -inertia / (inertia + r.lengthSq()))
  impulse.clampLength(0, (n === floor ? 0.52 : 0.25) * c.load)
  slip.subVectors(impulse, c.friction)
  c.friction.copy(impulse)
  v.add(slip)
  spin.addScaledVector(torque.crossVectors(r, slip), 1 / inertia)

  torque.copy(spin).addScaledVector(n, -spin.dot(n)).multiplyScalar(-inertia)
  torque.add(c.rolling).clampLength(0, c.patch * c.load)
  spin.addScaledVector(impulse.subVectors(torque, c.rolling), 1 / inertia)
  c.rolling.copy(torque)
}

type Release = Omit<State, 'time'> & { restitution: number }

export function cubeTumble(input: Release, inBounds?: (from: Vector3, to: Vector3) => boolean) {
  const p = input.p.clone(),
    v = input.v.clone(),
    q = input.q.clone(),
    spin = input.spin.clone()
  let time = 0,
    impact = Infinity,
    quiet = 0
  const frames: State[] = []
  function save() {
    frames.push({ time, p: p.clone(), q: q.clone(), v: v.clone(), spin: spin.clone() })
  }
  save()
  const contacts: Contact[] = []
  const vertex = new Vector3()
  function contact(n: Vector3, depth: number) {
    if (depth < 0) return
    const r = vertex.clone().addScaledVector(n, -radius)
    const arm = new Vector3().crossVectors(r, n)
    const vn = v.dot(n) + spin.dot(arm)
    const bounce = vn < -0.4 ? -input.restitution * vn : 0
    const target = max(bounce, min(0.2, (0.15 * depth) / dt))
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
      patch,
      load: 0,
      friction: new Vector3(),
      rolling: new Vector3(),
    })
  }
  while (time < 4) {
    // Advance directly to the bounding sphere's first possible contact.
    // Only the last few centimetres need the millisecond solver.
    const fall = p.y > reach ? (v.y + sqrt(v.y ** 2 + 2 * gravity * (p.y - reach))) / gravity : 0
    const side = v.z > 0 ? (FIELD_MAX_Z - reach - p.z) / v.z : Infinity
    const step = max(dt, min(fall, side))
    time += step
    p.addScaledVector(v, step)
    p.y -= (gravity * step ** 2) / 2
    if (inBounds && !inBounds(frames[frames.length - 1].p, p)) return
    v.y -= gravity * step
    rotate(q, spin, step)
    contacts.length = 0
    for (const corner of corners) {
      vertex.copy(corner).applyQuaternion(q)
      contact(floor, radius - p.y - vertex.y)
      if (p.z + vertex.z + radius >= FIELD_MAX_Z) {
        // Reject a throw over the 20-inch rail instead of bouncing off air.
        if (p.y + vertex.y > 0.508) return
        contact(rail, p.z + vertex.z + radius - FIELD_MAX_Z)
      }
    }
    if (!contacts.length) {
      quiet = 0
      continue
    }
    if (impact === Infinity && contacts.some((c) => c.n === floor)) impact = time
    for (let pass = 0; pass < 8; pass++) for (const c of contacts) solve(c, v, spin)

    // A temporary balance on one shoulder is not a sleeping cube.
    quiet =
      v.lengthSq() + spin.lengthSq() * half ** 2 < 0.0001 && support(q) - half < 0.0001
        ? quiet + 1
        : 0
    save()
    if (quiet >= 20) break
  }
  if (quiet < 20) return
  const duration = time,
    quietStart = frames[frames.length - quiet].time
  function at(seconds: number) {
    const t = min(duration, max(0, seconds))
    let lo = 0,
      hi = frames.length
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (frames[mid].time <= t) lo = mid
      else hi = mid
    }
    const frame = frames[lo]
    const elapsed = t - frame.time
    const center = frame.p.clone().addScaledVector(frame.v, elapsed)
    center.y -= (gravity * elapsed ** 2) / 2
    return { center, orientation: rotate(frame.q.clone(), frame.spin, elapsed) }
  }
  return { frames, duration, impact, quietStart, at }
}
