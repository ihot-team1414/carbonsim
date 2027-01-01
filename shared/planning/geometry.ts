// Coordinates are metres in the horizontal field plane.
export type Point = [x: number, z: number]
export type Box = [minX: number, maxX: number, minZ: number, maxZ: number]
export type Obstacles = readonly Readonly<Box>[]

export function expandBox([x0, x1, z0, z1]: Readonly<Box>, margin: number): Box {
  return [x0 - margin, x1 + margin, z0 - margin, z1 + margin]
}

// Squared distance to a finite link in any two-dimensional plane.
export function segmentDistanceSquared(
  x: number,
  y: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
) {
  const u = x1 - x0,
    v = y1 - y0
  const d = u * u + v * v
  const t = d ? Math.max(0, Math.min(1, ((x - x0) * u + (y - y0) * v) / d)) : 0
  return (x - x0 - u * t) ** 2 + (y - y0 - v * t) ** 2
}

// Use physical walls and unexpanded obstacles. The projected bumper
// half-width can change with heading. clearSegment tests the interior
// obstacles only, so check both endpoints with fieldClear as well.
export function createField([minX, maxX, minZ, maxZ]: Readonly<Box>, fixed: Obstacles) {
  if (!(minX < maxX && minZ < maxZ)) throw new RangeError('Invalid field bounds.')
  function boxClear(x0: number, x1: number, z0: number, z1: number) {
    if (!(minX <= x0 && x0 <= x1 && x1 <= maxX && minZ <= z0 && z0 <= z1 && z1 <= maxZ))
      return false
    return !fixed.some(([a, b, c, d]) => x1 > a && x0 < b && z1 > c && z0 < d)
  }
  function fieldClear(x: number, z: number, r: number) {
    if (r < 0) return false
    const e = Math.max(0, r - 1e-6)
    return boxClear(x - e, x + e, z - e, z + e)
  }
  // Intersect the four moving sides of the bumper envelope with each
  // obstacle. The centre and projection both change through a swerve turn.
  function clearSegment(x: number, z: number, r: number, u: number, v: number, s: number) {
    if (r < 0 || s < 0 || ![x, z, r, u, v, s].every(Number.isFinite)) return false
    for (const [a, b, c, d] of fixed) {
      if (
        (x + r <= a && u + s <= a) ||
        (x - r >= b && u - s >= b) ||
        (z + r <= c && v + s <= c) ||
        (z - r >= d && v - s >= d)
      )
        continue
      let lo = 0,
        hi = 1
      for (let i = 0; i < 4; i++) {
        const p = i === 0 ? x + r - a : i === 1 ? b - x + r : i === 2 ? z + r - c : d - z + r
        const q = i === 0 ? u + s - a : i === 1 ? b - u + s : i === 2 ? v + s - c : d - v + s
        if (p <= 0) lo = Math.max(lo, p / (p - q))
        else if (q <= 0) hi = Math.min(hi, p / (p - q))
      }
      if (lo < hi) return false
    }
    return true
  }
  // Nearest valid centre for a swerve chassis beside a wall or rail.
  function fitField(p: { x: number; z: number }, r: number) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z))
      throw new RangeError('Invalid field position.')
    if (!(r >= 0 && 2 * r <= maxX - minX && 2 * r <= maxZ - minZ))
      throw new RangeError('The chassis does not fit inside the field.')
    p.x = Math.max(minX + r, Math.min(maxX - r, p.x))
    p.z = Math.max(minZ + r, Math.min(maxZ - r, p.z))
    const { x, z } = p
    let moved = false
    for (const [a, b, c, d] of fixed) {
      if (p.x <= a - r || p.x >= b + r || p.z <= c - r || p.z >= d + r) continue
      moved = true
      // Round an outside corner by distributing corrections across both
      // faces. A hard nearest-face switch can jump across the corner.
      const u = Math.min(p.x - a + r, b + r - p.x),
        v = Math.min(p.z - c + r, d + r - p.z)
      const wx = Math.min(1, Math.exp((v - u) * 22)),
        wz = Math.min(1, Math.exp((u - v) * 22))
      const dist = Math.min(u, v)
      p.x += (p.x < (a + b) / 2 ? -1 : 1) * dist * wx
      p.z += (p.z < (c + d) / 2 ? -1 : 1) * dist * wz
    }
    // A corner correction can push us through an adjacent wall. This
    // can also happen to extrapolated positions. Find the nearest jointly
    // feasible face or corner.
    if (!moved || fieldClear(p.x, p.z, r)) return
    const xs = [x, minX + r, maxX - r]
    const zs = [z, minZ + r, maxZ - r]
    for (const [a, b, c, d] of fixed) {
      xs.push(a - r, b + r)
      zs.push(c - r, d + r)
    }
    let best = Infinity
    for (const u of xs)
      for (const v of zs) {
        const distance = (x - u) ** 2 + (z - v) ** 2
        if (distance >= best || !fieldClear(u, v, r)) continue
        best = distance
        p.x = u
        p.z = v
      }
    if (!Number.isFinite(best)) throw new RangeError('No clear position on the field.')
  }
  return { boxClear, fieldClear, clearSegment, fitField }
}

export const distanceXZ = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

// Clip against the open interior. A route can touch a corner or follow a face.
export function intersects(p: Point, q: Point, box: Readonly<Box>) {
  let lo = 0,
    hi = 1
  for (let k = 0; k < 2; k++) {
    const diff = q[k] - p[k],
      a = box[2 * k] + 1e-7,
      b = box[2 * k + 1] - 1e-7
    if (Math.abs(diff) < 1e-8) {
      if (p[k] <= a || p[k] >= b) return false
    } else {
      const u = (a - p[k]) / diff,
        v = (b - p[k]) / diff
      lo = Math.max(lo, Math.min(u, v))
      hi = Math.min(hi, Math.max(u, v))
    }
  }
  return lo < hi
}

// Dijkstra on the visibility graph of already expanded obstacles. The
// caller supplies legal endpoints. Filter corners against field edges or
// other centre constraints here, never against future traffic observations.
export function shortestPath(
  a: Point,
  b: Point,
  blocks: Obstacles,
  cornerAllowed?: (x: number, z: number) => boolean,
): Point[] | undefined {
  if (!a.every(Number.isFinite) || !b.every(Number.isFinite)) return
  const visible = (u: Point, v: Point) => blocks.every((o) => !intersects(u, v, o))
  if (visible(a, b)) return [a, b]
  const pts: Point[] = [a, b]
  for (const [x, y, z, w] of blocks)
    for (const i of [x, y])
      for (const j of [z, w]) {
        const p: Point = [i, j]
        if ((!cornerAllowed || cornerAllowed(i, j)) && visible(p, p)) pts.push(p)
      }
  const dist = pts.map(() => Infinity),
    prev = pts.map(() => -1),
    todo = new Set(pts.keys())
  dist[0] = 0
  while (todo.size) {
    let i = -1
    for (const k of todo) if (i < 0 || dist[k] < dist[i]) i = k
    if (i === 1 || dist[i] === Infinity) break
    todo.delete(i)
    for (const j of todo) {
      const d = dist[i] + distanceXZ(pts[i], pts[j])
      if (d < dist[j] && visible(pts[i], pts[j])) {
        dist[j] = d
        prev[j] = i
      }
    }
  }
  if (prev[1] === -1) return
  const result: Point[] = []
  for (let j = 1; j >= 0; j = prev[j]) result.unshift(pts[j])
  return result
}
