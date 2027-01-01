// Solids common to mechanisms, field fixtures and pieces.
import { Vector3 } from 'three'
import type { ShapeSpec, Vec3 } from './index'
import { Reader } from './reader'

// A valid hull spans three dimensions at the precision used by the contact
// solver. Its first few points can be identical or on the same face.
function hasVolume(points: readonly Vec3[]) {
  if (points.length < 4) return false
  const vertices = points.map(
    ([x, y, z]) => new Vector3(Math.fround(x), Math.fround(y), Math.fround(z)),
  )
  const [origin, ...offsets] = vertices
  for (const v of offsets) v.sub(origin)
  const longest = (vectors: Vector3[]) =>
    vectors.reduce((a, b) => (a.lengthSq() > b.lengthSq() ? a : b))
  const line = longest(offsets)
  const normal = longest(offsets.map((v) => v.clone().cross(line)))
  // Check distance to the line before using a plane normal. Normalizing a
  // cross product that is only rounding error can invent a third dimension.
  const area = normal.length()
  if (area <= 1e-6 * line.length()) return false
  return offsets.some((v) => Math.abs(v.dot(normal)) > 1e-6 * area)
}

export function readShape(r: Reader, value: unknown, path: string): ShapeSpec {
  const s = r.object(value, path)
  const min = r.importing ? 0.0001 : 1e-6
  const max = r.importing ? 5 : 1000
  switch (s.type) {
    case 'box': {
      const half = r.vector(s.half, `${path}.half`, min, max)
      const shape: ShapeSpec = { type: 'box', half }
      if (s.round !== undefined)
        shape.round = r.number(s.round, `${path}.round`, 0, Math.min(...half))
      return shape
    }
    case 'ball':
      return { type: 'ball', radius: r.number(s.radius, `${path}.radius`, min, max) }
    case 'cylinder':
      return {
        type: 'cylinder',
        halfHeight: r.number(s.halfHeight, `${path}.halfHeight`, min, max),
        radius: r.number(s.radius, `${path}.radius`, min, max),
      }
    case 'hull': {
      const points = r.list(s.points, `${path}.points`, 64, (point, key) =>
        r.vector(point, key, -max, max),
      )
      if (!hasVolume(points)) r.say(`${path}.points needs four points that are not in one plane`)
      return { type: 'hull', points }
    }
    default:
      r.say(`${path}.type should be box, cylinder, ball or hull`)
      return { type: 'ball', radius: 0 }
  }
}

/** Check any of the convex solids shared by robots, pieces and fixtures. */
export function checkShape(value: unknown, path = 'shape'): string[] {
  const r = new Reader()
  readShape(r, value, path)
  return r.problems
}
