import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Vec3 } from '../../robot'
import { draw } from '../../sim/random'

// Wrap an indexed cloth grid around the hard crate. Keep samples across the
// panels for wheel dents and leave enough slack to sag inside the top straps.
function canvas(x: number, y: number, z: number, r: number, unit: number) {
  const cover = new T.BoxGeometry(2, 2, 2, 12, 12, 12)
  const { position, normal } = cover.attributes
  const core = new T.Vector3(x - r, y - r, z - r)
  const p = new T.Vector3(),
    c = new T.Vector3(),
    n = new T.Vector3()
  const width = x - 0.375 * unit,
    depth = z - 0.375 * unit,
    sag = 0.038 * unit
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i)
    // Two strips at each edge round over to meet the adjacent face.
    c.copy(p).clampScalar(-2 / 3, 2 / 3)
    n.subVectors(p, c).normalize()
    p.copy(c).multiplyScalar(1.5).multiply(core).addScaledVector(n, r)
    const u = p.x / width,
      v = p.z / depth
    if (n.y === 1 && Math.abs(u) < 1 && Math.abs(v) < 1) {
      const a = 1 - u * u,
        b = 1 - v * v
      p.y -= sag * (a * b) ** 2
      n.set((-4 * sag * u * a * b * b) / width, 1, (-4 * sag * v * b * a * a) / depth).normalize()
    }
    position.setXYZ(i, p.x, p.y, p.z)
    normal.setXYZ(i, n.x, n.y, n.z)
  }
  return cover
}

/** A flattened cord following the four rounded corners of a crate in XY.
 * Put a vertex at each end of every straight run so its normals stay flat. */
function wrap(x: number, y: number, radius: number, width: number, rise: number) {
  const band = new T.PlaneGeometry(1, 1, 20, 4)
  const { position, normal } = band.attributes
  const n = new T.Vector3()
  for (let i = 0; i <= 20; i++) {
    const corner = Math.floor(i / 5) % 4
    const a = ((corner + (i % 5) / 4) * Math.PI) / 2
    const cx = (x - radius) * (corner === 1 || corner === 2 ? -1 : 1)
    const cy = (y - radius) * (corner < 2 ? 1 : -1)
    for (let j = 0; j <= 4; j++) {
      const at = j * 21 + i
      const b = ((2 - j) * Math.PI) / 4
      const r = radius + rise * Math.cos(b)
      position.setXYZ(at, cx + r * Math.cos(a), cy + r * Math.sin(a), width * 0.5 * Math.sin(b))
      n.set(
        Math.cos(a) * Math.cos(b),
        Math.sin(a) * Math.cos(b),
        ((2 * rise) / width) * Math.sin(b),
      ).normalize()
      normal.setXYZ(at, n.x, n.y, n.z)
    }
  }
  return band
}

export function powerCube(half: Vec3, round: number | undefined) {
  // Reserve the top of the measured cover for the reinforcement. Adjacent
  // crates should touch at their bindings, even when they're stacked.
  const unit = Math.min(...half)
  const relief = 0.018 * unit
  const [x, y, z] = half.map((v) => v - relief)
  const r = T.MathUtils.clamp((round ?? 0.086 * unit) - relief, relief, 0.09 * unit)
  const cover = canvas(x, y, z, r, unit)
  const webbing: T.BufferGeometry[] = []
  const trim: T.BufferGeometry[] = []
  const thread: T.BufferGeometry[] = []
  const hem = y - 0.2 * unit
  for (const sign of [-1, 1]) {
    // Crossed, overlapping lengths of webbing go under the bottom, up the
    // sides and over the lid. The binding turns the corners at both hems.
    webbing.push(
      wrap(x, y, r, 0.13 * unit, 0.68 * relief).translate(0, 0, sign * (z - 0.31 * unit)),
      wrap(z, y, r, 0.13 * unit, relief)
        .rotateY(Math.PI / 2)
        .translate(sign * (x - 0.31 * unit), 0, 0),
      wrap(x, z, r, 0.17 * unit, 0.78 * relief)
        .rotateX(Math.PI / 2)
        .translate(0, sign * hem, 0),
    )
    const width = sign === 1 ? 0.05 * unit : 0.018 * unit
    trim.push(
      wrap(x, z, r, width, relief)
        .rotateX(Math.PI / 2)
        .translate(0, sign * hem, 0),
    )
  }

  // A short folded pull on the zipper. Keep the tab and its slider in the
  // same batch as the dark cord.
  trim.push(
    new T.BoxGeometry(0.093 * unit, 0.069 * unit, relief).translate(
      0.45 * x,
      hem,
      z + 0.5 * relief,
    ),
    new T.BoxGeometry(0.064 * unit, 0.19 * unit, 0.32 * relief)
      .rotateZ(-0.29)
      .translate(0.45 * x - 0.026 * unit, hem - 0.09 * unit, z + 0.78 * relief),
  )

  for (let face = 0; face < 4; face++) {
    const span = face % 2 ? z : x
    const depth = face % 2 ? x : z
    function strand(
      u: number,
      v: number,
      length: number,
      width: number,
      angle: number,
      lift: number,
    ) {
      thread.push(
        new T.PlaneGeometry(length, width)
          .rotateZ(angle)
          .translate(u, v, depth + lift)
          .rotateY((face * Math.PI) / 2),
      )
    }
    // Broken lockstitch on the hems. The same pale yarn shows through in
    // small scuffed patches where rollers tend to catch the fabric.
    for (const sign of [-1, 1]) {
      for (let i = 0; i < 32; i++) {
        strand(
          ((i - 15.5) * (span - r)) / 16,
          sign * (hem + 0.047 * unit),
          0.043 * unit,
          0.007 * unit,
          0,
          0.78 * relief,
        )
      }
      const seed = face * 2 + (sign > 0 ? 1 : 0)
      const offset = sign * (span - unit * (0.53 + 0.15 * draw(seed, 1)))
      const height = unit * (0.7 * draw(seed, 2) - 0.55)
      for (let i = 0; i < 8; i++) {
        const t = draw(seed, i * 4 + 3) - 0.5
        strand(
          offset + t * 0.15 * unit,
          height + (sign * t * 0.05 + 0.062 * draw(seed, i * 4 + 4)) * unit,
          (0.009 + 0.088 * draw(seed, i * 4 + 5) ** 2) * unit,
          (0.003 + 0.011 * draw(seed, i * 4 + 6)) * unit,
          sign * 0.34 + 0.29 * t,
          0.09 * relief,
        )
      }
    }
  }
  return {
    cover,
    webbing: mergeGeometries(webbing),
    trim: mergeGeometries(trim),
    thread: mergeGeometries(thread),
  }
}
