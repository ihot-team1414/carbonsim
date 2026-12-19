import { Quaternion, Vector3 } from 'three'
import type { Forecast } from './avoidance'
import { BUMPER } from './kinematics'
import { core, radius, reach, support } from './cubeTumble'

const { abs, min, max, sqrt, cos, sin } = Math
const axes = ['x', 'y', 'z'] as const
type Segment = { a: Vector3; b: Vector3; radius: number }

function box(x: number, y: number, z: number, w: number, h: number, d: number, r: number) {
  const center = new Vector3(x, y, z)
  const half = new Vector3(w / 2 - r, h / 2 - r, d / 2 - r)
  const edges: Segment[] = []
  for (const axis of axes) {
    const i = axes.indexOf(axis)
    for (const u of [-1, 1])
      for (const v of [-1, 1]) {
        const a = half.clone()
        a[axes[(i + 1) % 3]] *= u
        a[axes[(i + 2) % 3]] *= v
        const b = a.clone()
        b[axis] *= -1
        edges.push({ a: a.add(center), b: b.add(center), radius: r })
      }
  }
  return { center, half, edges }
}

// The four individually wrapped pads in trafficModel. Short end pads fit
// between the long ones. The bumper band spans 63–190 mm above carpet.
const cube = box(0, 0, 0, 2 * core, 2 * core, 2 * core, 0)
function wrappedPads(half: number) {
  const span = 2 * half
  const center = half - 0.042
  return [-1, 1].flatMap((s) => [
    box(0, 0.1265, s * center, span, 0.127, 0.084, 0.015),
    box(s * center, 0.1265, 0, 0.084, 0.127, span - 0.168, 0.015),
  ])
}
const pads = wrappedPads(0.41),
  ownPads = wrappedPads(BUMPER)

// Open, folded mechanisms. Use the same roster slots and joint centres
// as the renderer. Narrow rails, cross-shafts and roller pairs leave the
// space between and above the arms open to an airborne cube.
type Point = [number, number]
function folded(slot: number) {
  const rods: Segment[] = []
  function rod(a: Point, b: Point, z: number, r: number) {
    for (const side of [-z, z])
      rods.push({ a: new Vector3(...a, side), b: new Vector3(...b, side), radius: r })
  }
  function shaft(a: Point, z: number, r: number) {
    rods.push({ a: new Vector3(...a, -z), b: new Vector3(...a, z), radius: r })
  }
  const span = [0.145, 0.133, 0.185, 0.18, 0.133][slot]
  const wrist: Point = [
    [0.04, 0.39],
    [0.136, 0.443],
    [0.131, 0.51],
    [0.086, 0.5],
    [0.105, 0.415],
  ][slot] as Point
  const lift = slot === 0 || slot === 3
  if (lift) {
    const top: Point = slot === 0 ? [-0.22, 1.055] : [0.11, 0.94]
    rod([-0.22, 0.17], top, 0.216, 0.024)
    rod([0.116, 0.17], top, 0.263, 0.013)
    shaft(top, 0.264, 0.012)
    rod(top, top, 0.24, 0.036) // exposed upper pulleys
    shaft([top[0], top[1] + 0.046], 0.202, 0.018)
    const carriage: Point = [slot === 0 ? -0.22 : -0.079, wrist[1]]
    rod(carriage, wrist, span, 0.022)
    shaft(carriage, 0.19, 0.023)
  } else {
    const shoulder: Point =
      slot === 1 ? [-0.175, 0.51] : slot === 2 ? [-0.205, 0.775] : [-0.207, 0.905]
    rod([-0.264, 0.17], shoulder, 0.218, 0.022)
    rod([0.128, 0.17], shoulder, 0.218, 0.016)
    shaft(shoulder, 0.241, 0.016)
    rod(shoulder, shoulder, 0.225, 0.047)
    if (slot === 1) {
      const elbow: Point = [-0.014, 0.972]
      rod(shoulder, elbow, 0.178, 0.029)
      rod(elbow, wrist, span, 0.021)
      shaft(elbow, 0.19, 0.012)
      rod(elbow, elbow, 0.178, 0.045)
    } else {
      rod(shoulder, wrist, span, slot === 2 ? 0.024 : 0.038)
      if (slot === 2) rod([-0.205, 0.59], [0.131, 0.325], span, 0.016)
    }
  }
  shaft(wrist, span, 0.012)
  rod(wrist, wrist, span, 0.045)
  const bottom: Point = lift ? [0.292, 0.279] : [0.311, 0.275]
  const top: Point =
    slot === 0 ? [0.238, 0.463] : slot === 3 ? [0.31, 0.497] : [0.298, slot === 2 ? 0.536 : 0.466]
  for (const roller of [bottom, top]) {
    rod(wrist, roller, span, 0.014)
    shaft(roller, 0.75 * span, 0.042)
  }
  return rods
}
const mechanisms = [0, 1, 2, 3, 4].map(folded)

// For a separated pair of box cores the closest feature is an edge
// against the opposite box, in one direction or the other. Along an
// edge the squared distance is quadratic between box-plane crossings.
// Return the nearest points too, for the normal and the angular impulse.
const cuts = new Float64Array(8)
function cut(coord: number, d: number, h: number, count: number) {
  if (!d) return count
  for (let sign = -1; sign <= 1; sign += 2) {
    const t = (sign * h - coord) / d
    if (t <= 0 || t >= 1) continue
    let j = count++
    while (cuts[j - 1] > t) {
      cuts[j] = cuts[j - 1]
      j--
    }
    cuts[j] = t
  }
  return count
}
function closest(a: Vector3, b: Vector3, h: Vector3, edge: Vector3, face: Vector3, r: number) {
  const sep = max(
    min(a.x, b.x) - h.x,
    -max(a.x, b.x) - h.x,
    min(a.y, b.y) - h.y,
    -max(a.y, b.y) - h.y,
    min(a.z, b.z) - h.z,
    -max(a.z, b.z) - h.z,
  )
  if (sep > r) return sep
  cuts[0] = 0
  cuts[1] = 1
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dz = b.z - a.z
  let count = cut(a.x, dx, h.x, 2)
  count = cut(a.y, dy, h.y, count)
  count = cut(a.z, dz, h.z, count)
  let best = Infinity,
    at = 0
  for (let j = 1; j < count; j++) {
    const lo = cuts[j - 1],
      hi = cuts[j],
      mid = (lo + hi) / 2
    const x = a.x + mid * dx,
      y = a.y + mid * dy,
      z = a.z + mid * dz
    const cx = x > h.x ? a.x - h.x : x < -h.x ? a.x + h.x : 0
    const cy = y > h.y ? a.y - h.y : y < -h.y ? a.y + h.y : 0
    const cz = z > h.z ? a.z - h.z : z < -h.z ? a.z + h.z : 0
    const A =
      (abs(x) > h.x ? dx * dx : 0) + (abs(y) > h.y ? dy * dy : 0) + (abs(z) > h.z ? dz * dz : 0)
    const B = dx * cx + dy * cy + dz * cz
    const C = cx * cx + cy * cy + cz * cz
    // A flat interval of this convex distance is a global minimum.
    // Use its centre so roundoff cannot turn a flush hit into a corner hit.
    if (A < 1e-24) {
      best = C + mid * (2 * B + A * mid)
      at = mid
      break
    }
    const t = min(hi, max(lo, -B / A))
    const d2 = C + t * (2 * B + A * t)
    if (d2 < best) {
      best = d2
      at = t
    }
  }
  edge.lerpVectors(a, b, at)
  face.set(min(h.x, max(-h.x, edge.x)), min(h.y, max(-h.y, edge.y)), min(h.z, max(-h.z, edge.z)))
  return sqrt(max(0, best))
}

export type Surface = {
  index: number
  normal: Vector3
  vertex: Vector3
  velocity: Vector3
  yawRate: number
  depth: number
}

// One probe owns its scratch space. With no callback the result is a
// conservative separation for advancing along the cached free flight.
export function cubeBumpers(peers: Forecast) {
  const center = new Vector3(),
    rotation = new Quaternion(),
    inverse = new Quaternion()
  const a = new Vector3(),
    b = new Vector3(),
    edge = new Vector3(),
    face = new Vector3()
  const n = new Vector3(),
    vertex = new Vector3()
  return (time: number, p: Vector3, q: Quaternion, emit?: (surface: Surface) => void) => {
    const robots = peers(time)
    let gap = Infinity
    for (let index = 0; index < robots.length; index++) {
      const robot = robots[index]
      if (!Number.isFinite(robot.x + robot.z + robot.yaw + robot.vx + robot.vz)) return -Infinity
      // A deflected cube can be swept into our own bumper while we
      // are braking. The active chassis has a wider frame and no folded
      // replay mechanism. Roller contacts belong to the capture solver.
      const own = 'half' in robot && robot.half === BUMPER
      const half = own ? BUMPER : 0.41
      const dx = p.x - robot.x,
        dz = p.z - robot.z
      const far = max(abs(dx), abs(dz)) - (Math.SQRT2 * half + reach)
      if (far > 0.02) {
        gap = min(gap, far)
        continue
      }
      const c = cos(robot.yaw),
        s = sin(robot.yaw)
      center.set(c * dx + s * dz, p.y, c * dz - s * dx)
      const side = max(abs(center.x), abs(center.z)) - (half + reach)
      if (side > 0) {
        gap = min(gap, side)
        continue
      }
      rotation.set(0, sin(robot.yaw / 2), 0, cos(robot.yaw / 2)).multiply(q)
      inverse.copy(rotation).invert()
      let yawRate = 'omega' in robot && typeof robot.omega === 'number' ? robot.omega : undefined
      // The surface point moves with both the centre and the heading.
      // The renderer rotates around world -Y for positive replay yaw.
      function contact(distance: number, skin: number) {
        const depth = radius + skin - distance
        gap = min(gap, -depth)
        if (depth < 0 || !emit || distance < 1e-10) return
        const normal = new Vector3(c * n.x - s * n.z, n.y, s * n.x + c * n.z).normalize()
        const r = new Vector3(c * vertex.x - s * vertex.z, vertex.y, s * vertex.x + c * vertex.z)
        if (yawRate === undefined) {
          const before = max(0, time - 0.001)
          const previous = peers(before)[index]
          const angle = previous ? robot.yaw - previous.yaw : 0
          yawRate = time > before ? Math.atan2(sin(angle), cos(angle)) / (time - before) : 0
        }
        const x = dx + r.x - radius * normal.x,
          z = dz + r.z - radius * normal.z
        const velocity = new Vector3(robot.vx - yawRate * z, 0, robot.vz + yawRate * x)
        emit({ index, normal, vertex: r, velocity, yawRate, depth })
      }
      function againstCube(rod: Segment) {
        a.subVectors(rod.a, center).applyQuaternion(inverse)
        b.subVectors(rod.b, center).applyQuaternion(inverse)
        const distance = closest(a, b, cube.half, edge, face, radius + rod.radius)
        if (emit && distance <= radius + rod.radius) {
          n.subVectors(face, edge).applyQuaternion(rotation)
          vertex.copy(face).applyQuaternion(rotation)
        }
        contact(distance, rod.radius)
      }
      // The solver spends most of a push close to the carpet. The
      // oriented envelope can often rule out all but one pad here.
      const { x, y, z, w } = rotation
      const tight = emit && p.y <= reach
      const ex = tight
        ? radius +
          core *
            (abs(1 - 2 * (y * y + z * z)) + abs(2 * (x * y - w * z)) + abs(2 * (x * z + w * y)))
        : reach
      const ey = tight ? support(rotation) : reach
      const ez = tight ? support(rotation, true) : reach
      for (const pad of own ? ownPads : pads) {
        const d =
          max(
            abs(center.x - pad.center.x) - pad.half.x - ex,
            abs(center.y - pad.center.y) - pad.half.y - ey,
            abs(center.z - pad.center.z) - pad.half.z - ez,
          ) - 0.015
        if (d > 0) {
          gap = min(gap, d)
          continue
        }
        for (const rod of pad.edges) againstCube(rod)
        for (const rod of cube.edges) {
          a.copy(rod.a).applyQuaternion(rotation).add(center).sub(pad.center)
          b.copy(rod.b).applyQuaternion(rotation).add(center).sub(pad.center)
          const distance = closest(a, b, pad.half, edge, face, radius + 0.015)
          if (emit && distance <= radius + 0.015) {
            n.subVectors(edge, face)
            vertex.copy(edge).add(pad.center).sub(center)
          }
          contact(distance, 0.015)
        }
      }
      if (own) continue
      for (const rod of mechanisms[index % 5]) {
        const d =
          max(
            min(rod.a.x, rod.b.x) - center.x,
            center.x - max(rod.a.x, rod.b.x),
            min(rod.a.y, rod.b.y) - center.y,
            center.y - max(rod.a.y, rod.b.y),
            min(rod.a.z, rod.b.z) - center.z,
            center.z - max(rod.a.z, rod.b.z),
          ) -
          (reach + rod.radius)
        if (d > 0) gap = min(gap, d)
        else againstCube(rod)
      }
    }
    return gap
  }
}
