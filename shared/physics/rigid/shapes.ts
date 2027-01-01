// Distance to a shape's surface, for contacts softer than a rigid solver allows.
import type { ShapeSpec } from '../../robot'
import { conjugate, identity, type Quat, type Vec3 } from './math'

/** Convex solids and a ring. Axes of revolution run along local Y. */
export type Shape =
  | ShapeSpec
  | { type: 'capsule'; halfHeight: number; radius: number }
  /** A cone cut short, `bottom` and `top` being its end radii. */
  | { type: 'taper'; halfHeight: number; bottom: number; top: number }
  /** `radius` runs to the middle of a tube of radius `tube`. */
  | { type: 'torus'; radius: number; tube: number }

/** A shape on a body. Box half extents include the rounded edge. */
export type Solid = { shape: Shape; at?: Vec3; rotation?: Quat }

/** Signed distance, negative inside, and the outward normal there. `part` is
 *  the solid it belongs to. */
export type Surface = { d: number; x: number; y: number; z: number; part: number }
type Field = (x: number, y: number, z: number, out: Surface) => void

const { abs, max, min, sqrt } = Math

function box(half: Vec3, round = 0): Field {
  const cx = half[0] - round,
    cy = half[1] - round,
    cz = half[2] - round
  return (x, y, z, out) => {
    const qx = abs(x) - cx,
      qy = abs(y) - cy,
      qz = abs(z) - cz
    const ox = max(qx, 0),
      oy = max(qy, 0),
      oz = max(qz, 0)
    const l = sqrt(ox * ox + oy * oy + oz * oz)
    if (l > 0) {
      out.d = l - round
      out.x = (x < 0 ? -ox : ox) / l
      out.y = (y < 0 ? -oy : oy) / l
      out.z = (z < 0 ? -oz : oz) / l
      return
    }
    const face = max(qx, qy, qz)
    out.d = face - round
    out.x = face === qx ? (x < 0 ? -1 : 1) : 0
    out.y = !out.x && face === qy ? (y < 0 ? -1 : 1) : 0
    out.z = !out.x && !out.y ? (z < 0 ? -1 : 1) : 0
  }
}

// Revolve a planar normal about Y. The axis itself has no radial direction.
function revolve(out: Surface, x: number, z: number, r: number, across: number, along: number) {
  out.x = r > 0 ? (across * x) / r : across
  out.y = along
  out.z = r > 0 ? (across * z) / r : 0
}

function capsule(h: number, radius: number): Field {
  return (x, y, z, out) => {
    const v = y - max(-h, min(h, y))
    const l = sqrt(x * x + v * v + z * z)
    out.d = l - radius
    out.x = l > 0 ? x / l : 1
    out.y = l > 0 ? v / l : 0
    out.z = l > 0 ? z / l : 0
  }
}

function taper(h: number, bottom: number, top: number): Field {
  const slant = sqrt((bottom - top) ** 2 + 4 * h * h)
  const er = (top - bottom) / slant,
    ey = (2 * h) / slant
  return (x, y, z, out) => {
    const r = sqrt(x * x + z * z)
    const side = (r - bottom) * ey - (y + h) * er
    const over = y - h,
      under = -h - y
    if (side <= 0 && over <= 0 && under <= 0) {
      out.d = max(side, over, under)
      if (out.d === side) revolve(out, x, z, r, ey, -er)
      else revolve(out, x, z, r, 0, out.d === over ? 1 : -1)
      return
    }
    // Nearest of the slanted side and the two flat ends.
    const u = max(0, min(slant, (r - bottom) * er + (y + h) * ey))
    let dr = r - bottom - u * er,
      dy = y + h - u * ey
    let best = dr * dr + dy * dy
    for (const end of [-1, 1]) {
      const a = r - min(r, end < 0 ? bottom : top),
        b = y - end * h
      if (a * a + b * b >= best) continue
      best = a * a + b * b
      dr = a
      dy = b
    }
    const l = sqrt(best)
    out.d = l
    if (l > 1e-9) revolve(out, x, z, r, dr / l, dy / l)
    else revolve(out, x, z, r, ey, -er)
  }
}

function torus(radius: number, tube: number): Field {
  return (x, y, z, out) => {
    const r = sqrt(x * x + z * z)
    const a = r - radius,
      l = sqrt(a * a + y * y)
    out.d = l - tube
    if (l > 0) revolve(out, x, z, r, a / l, y / l)
    else revolve(out, x, z, r, 0, 1)
  }
}

// Every face of a small convex hull. Past an edge or corner the largest face
// distance falls a little short of the true one, which only softens a contact.
function hull(points: readonly Vec3[]): Field {
  const faces: number[] = []
  const n = points.length
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      for (let k = j + 1; k < n; k++) {
        const [ax, ay, az] = points[i]
        const ux = points[j][0] - ax,
          uy = points[j][1] - ay,
          uz = points[j][2] - az
        const vx = points[k][0] - ax,
          vy = points[k][1] - ay,
          vz = points[k][2] - az
        let nx = uy * vz - uz * vy,
          ny = uz * vx - ux * vz,
          nz = ux * vy - uy * vx
        const l = sqrt(nx * nx + ny * ny + nz * nz)
        if (l < 1e-12) continue
        nx /= l
        ny /= l
        nz /= l
        let above = 0,
          below = 0
        for (const [x, y, z] of points) {
          const d = (x - ax) * nx + (y - ay) * ny + (z - az) * nz
          above = max(above, d)
          below = min(below, d)
        }
        if (above > 1e-7 && below < -1e-7) continue
        const s = above > 1e-7 ? -1 : 1
        const offset = s * (ax * nx + ay * ny + az * nz)
        let known = false
        for (let f = 0; f < faces.length && !known; f += 4)
          known =
            faces[f] * s * nx + faces[f + 1] * s * ny + faces[f + 2] * s * nz > 1 - 1e-9 &&
            abs(faces[f + 3] - offset) < 1e-7
        if (!known) faces.push(s * nx, s * ny, s * nz, offset)
      }
  if (faces.length < 16) throw new Error('A hull needs four points that are not in one plane')
  return (x, y, z, out) => {
    out.d = -Infinity
    for (let f = 0; f < faces.length; f += 4) {
      const d = faces[f] * x + faces[f + 1] * y + faces[f + 2] * z - faces[f + 3]
      if (d <= out.d) continue
      out.d = d
      out.x = faces[f]
      out.y = faces[f + 1]
      out.z = faces[f + 2]
    }
  }
}

/** Distance to one shape about its own middle. */
export function field(shape: Shape): Field {
  switch (shape.type) {
    case 'box':
      return box(shape.half, shape.round)
    case 'ball':
      return capsule(0, shape.radius)
    case 'capsule':
      return capsule(shape.halfHeight, shape.radius)
    case 'cylinder':
      return taper(shape.halfHeight, shape.radius, shape.radius)
    case 'taper':
      return taper(shape.halfHeight, shape.bottom, shape.top)
    case 'torus':
      return torus(shape.radius, shape.tube)
    case 'hull':
      return hull(shape.points)
  }
}

// A tube is a rectangular section revolved about Y. The closest side
// changes at the mid-wall. Keep the ordinary cylinder on the outside,
// including its rounded distance field beyond the outer corner.
function tubeWall(half: number, outer: number, bore: number): Field {
  const cylinder = taper(half, outer, outer)
  return (x, y, z, out) => {
    const r = sqrt(x * x + z * z)
    if (r >= (outer + bore) / 2) return cylinder(x, y, z, out)
    const radial = bore - r,
      end = abs(y) - half,
      sign = y < 0 ? -1 : 1
    if (radial > 0 && end > 0) {
      const distance = sqrt(radial * radial + end * end)
      out.d = distance
      revolve(out, x, z, r, -radial / distance, (sign * end) / distance)
    } else {
      out.d = max(radial, end)
      if (radial >= end) revolve(out, x, z, r, -1, 0)
      else revolve(out, x, z, r, 0, sign)
    }
  }
}

/** Distance to the nearest of several solids, all in the body's own frame. */
export function surfaceOf(solids: readonly Solid[], rollerBore?: number): Field {
  const parts = solids.map(({ shape, at = [0, 0, 0], rotation = identity }) => {
    const [x, y, z, w] = conjugate(rotation)
    const sample =
      rollerBore !== undefined && shape.type === 'cylinder'
        ? tubeWall(shape.halfHeight, shape.radius, rollerBore)
        : field(shape)
    return { at, x, y, z, w, plain: w === 1, sample }
  })
  const near: Surface = { d: 0, x: 0, y: 0, z: 0, part: 0 }
  return (px, py, pz, out) => {
    out.d = Infinity
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]
      let u = px - p.at[0],
        v = py - p.at[1],
        s = pz - p.at[2]
      if (!p.plain) {
        const tx = 2 * (p.y * s - p.z * v),
          ty = 2 * (p.z * u - p.x * s),
          tz = 2 * (p.x * v - p.y * u)
        const a = u + p.w * tx + p.y * tz - p.z * ty,
          b = v + p.w * ty + p.z * tx - p.x * tz
        s += p.w * tz + p.x * ty - p.y * tx
        u = a
        v = b
      }
      p.sample(u, v, s, near)
      if (near.d >= out.d) continue
      out.d = near.d
      out.part = i
      if (p.plain) {
        out.x = near.x
        out.y = near.y
        out.z = near.z
      } else {
        // Turn the normal back with the inverse of the rotation above.
        const { x, y, z } = near
        const tx = 2 * (-p.y * z + p.z * y),
          ty = 2 * (-p.z * x + p.x * z),
          tz = 2 * (-p.x * y + p.y * x)
        out.x = x + p.w * tx - p.y * tz + p.z * ty
        out.y = y + p.w * ty - p.z * tx + p.x * tz
        out.z = z + p.w * tz - p.x * ty + p.y * tx
      }
    }
  }
}

/** From the surface of a shape to its middle: half its thickness at the most. */
export function halfThickness(shape: Shape) {
  if (shape.type === 'torus') return shape.tube
  const middle = [0, 0, 0]
  if (shape.type === 'hull')
    for (const point of shape.points)
      point.forEach((v, i) => (middle[i] += v / shape.points.length))
  const out: Surface = { d: 0, x: 0, y: 0, z: 0, part: 0 }
  field(shape)(middle[0], middle[1], middle[2], out)
  return -out.d
}

/** Farthest any part of these solids reaches from the body's origin. */
export function reachOf(solids: readonly Solid[]) {
  let reach = 0
  for (const { shape: s, at = [0, 0, 0] } of solids) {
    const r =
      s.type === 'box'
        ? sqrt(s.half[0] ** 2 + s.half[1] ** 2 + s.half[2] ** 2)
        : s.type === 'ball'
          ? s.radius
          : s.type === 'capsule'
            ? s.halfHeight + s.radius
            : s.type === 'torus'
              ? s.radius + s.tube
              : s.type === 'hull'
                ? max(...s.points.map(([x, y, z]) => sqrt(x * x + y * y + z * z)))
                : sqrt(
                    s.halfHeight ** 2 + (s.type === 'taper' ? max(s.bottom, s.top) : s.radius) ** 2,
                  )
    reach = max(reach, r + sqrt(at[0] ** 2 + at[1] ** 2 + at[2] ** 2))
  }
  return reach
}
