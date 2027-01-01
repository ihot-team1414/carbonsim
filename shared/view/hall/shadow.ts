import type { Detail, GameField, GameFixture } from '../../game'
import type { Shape, Vec3 } from '../../physics/rigid'
import { add, compose, identity, rotate } from '../../physics/rigid/math'
import { carpetSize } from '../ground'
import type { Lamp } from '../rig'

// Each solid projects to the convex hull of its corners. Use coarser rings
// than the visible meshes and split a torus so its centre stays open.
function corners(shape: Shape): Vec3[][] {
  if (shape.type === 'hull') return [[...shape.points]]
  if (shape.type === 'box') {
    const [x, y, z] = shape.half
    return [Array.from({ length: 8 }, (_, i) => [i & 1 ? x : -x, i & 2 ? y : -y, i & 4 ? z : -z])]
  }
  const ring = (r: number, y: number) =>
    Array.from({ length: 12 }, (_, i): Vec3 => [
      r * Math.cos((i * Math.PI) / 6),
      y,
      r * Math.sin((i * Math.PI) / 6),
    ])
  if (shape.type === 'torus') {
    const { radius: r, tube: t } = shape
    const rims = [ring(r - t, 0), ring(r + t, 0), ring(r, -t), ring(r, t)]
    return rims[0].map((_, i) =>
      rims.flatMap((points) => [points[i], points[(i + 1) % points.length]]),
    )
  }
  const h = shape.type === 'ball' ? 0 : shape.halfHeight
  if (shape.type === 'taper') return [[...ring(shape.bottom, -h), ...ring(shape.top, h)]]
  const r = shape.radius
  if (shape.type === 'cylinder') return [[...ring(r, -h), ...ring(r, h)]]
  return [
    [
      ...(h ? ring(r, -h) : []),
      ...ring(r, h),
      ...ring(0.7 * r, -h - 0.7 * r),
      ...ring(0.7 * r, h + 0.7 * r),
      [0, -h - r, 0],
      [0, h + r, 0],
    ],
  ]
}

type Corner = { x: number; y: number; z: number; u: number; v: number }
type Blocker = { points: Corner[]; opacity: number; reach: number }

function blockers(field: GameField) {
  const [x0, x1, z0, z1] = field.walls.bounds
  const centre: Vec3 = [(x0 + x1) / 2, 0, (z0 + z1) / 2]
  const list: Blocker[] = []
  const fixtures = new Map(field.fixtures.map((f) => [f.id, f]))
  function place(part: Detail, fixture?: GameFixture) {
    if (fixture?.moving || part.hidden) return
    const { shape, surface } = part
    const pose = compose(
      {
        position: add(fixture?.at ?? [0, 0, 0], centre, -1),
        rotation: fixture?.rotation ?? identity,
      },
      { position: part.at ?? [0, 0, 0], rotation: part.rotation ?? identity },
    )
    // Neglect elevated screws and net strands thinner than a shadow texel.
    if (
      pose.position[1] > 0.06 &&
      ((shape.type === 'box' &&
        (Math.max(...shape.half) < 0.036 || shape.half.filter((h) => h < 0.006).length >= 2)) ||
        (shape.type === 'cylinder' && Math.max(shape.halfHeight, shape.radius) < 0.036))
    )
      return
    const opacity =
      surface === 'polycarbonate' || surface === 'acrylic' ? 0.12 : surface === 'net' ? 0.25 : 1
    for (const group of corners(shape)) {
      // Bound the part by a sphere about its first corner, even for a hull
      // whose local origin is nowhere near the part.
      let rr = 0
      const first = group[0]
      const points = group.map((point) => {
        const u = point[0] - first[0],
          v = point[1] - first[1],
          w = point[2] - first[2]
        rr = Math.max(rr, u * u + v * v + w * w)
        const [x, y, z] = add(pose.position, rotate(pose.rotation, point))
        return { x, y: Math.max(y, 0), z, u: 0, v: 0 }
      })
      // The floor itself and flat tape cannot shadow the carpet.
      if (points.some((p) => p.y > 0.006)) list.push({ points, opacity, reach: Math.sqrt(rr) })
    }
  }
  for (const fixture of field.fixtures) for (const part of fixture.parts) place(part, fixture)
  for (const part of field.details ?? [])
    place(part, part.fixture ? fixtures.get(part.fixture) : undefined)
  return list
}

// Walk one side of the projected convex hull from its top pixel downwards.
// The next corner is the steepest outward edge to any lower point.
function edge(
  points: Corner[],
  tip: Corner,
  side: number,
  row: number,
  end: number,
  spans: Float32Array,
) {
  while (row < end) {
    let next = tip,
      slope = -Infinity
    for (let i = 0; i < points.length; i++) {
      const p = points[i]
      if (p.v <= tip.v) continue
      const k = (side * (p.u - tip.u)) / (p.v - tip.v)
      if (k > slope) {
        slope = k
        next = p
      }
    }
    for (; row < next.v && row < end; row++) spans[row] = tip.u + side * slope * (row - tip.v)
    tip = next
  }
}

/** One visibility mask per lamp. Overlapping faces can hide it only once. */
export function shadowMask(field: GameField, width: number, height: number) {
  const solids = blockers(field)
  const left = new Float32Array(height),
    right = new Float32Array(height)
  const mask = new Float32Array(width * height)
  const sx = width / carpetSize.x,
    sz = height / carpetSize.y
  return (lamp: Lamp, [ax, ay, az]: Vec3, cosine: number, step: number) => {
    const sine = Math.sqrt(1 - cosine * cosine)
    mask.fill(0)
    function cast({ points, opacity, reach }: Blocker) {
      let a = points[0],
        b = a,
        bottom = -Infinity
      // Skip spheres outside the beam. Allow an extra sample interval for
      // light interpolated across the rim of the cone.
      const u = a.x - lamp.x,
        v = a.z - lamp.z,
        h = a.y - lamp.y
      const along = u * ax + v * az + h * ay
      const across2 = u * u + v * v + h * h - along * along
      const margin = sine * along + reach + step
      if (across2 * cosine * cosine > margin * margin) return
      for (let j = 0; j < points.length; j++) {
        const p = points[j]
        const scale = p.y / Math.max(0.01, lamp.y - p.y)
        const x = p.x + (p.x - lamp.x) * scale
        const z = p.z + (p.z - lamp.z) * scale
        p.u = 0.5 * width - 0.5 + x * sx
        p.v = 0.5 * height - 0.5 - z * sz
        if (p.v < a.v || (p.v === a.v && p.u < a.u)) a = p
        if (p.v < b.v || (p.v === b.v && p.u > b.u)) b = p
        bottom = Math.max(bottom, p.v)
      }
      const start = Math.max(0, Math.ceil(a.v)),
        end = Math.min(height, Math.ceil(bottom))
      if (start >= end) return
      edge(points, a, -1, start, end, left)
      edge(points, b, 1, start, end, right)
      for (let row = start; row < end; row++) {
        const lo = Math.max(0, Math.ceil(left[row])),
          hi = Math.min(width, Math.ceil(right[row]))
        const offset = row * width
        for (let i = lo + offset; i < hi + offset; i++) mask[i] = Math.max(mask[i], opacity)
      }
    }
    for (const solid of solids) cast(solid)
    return mask
  }
}
