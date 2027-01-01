import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { driveProfile } from '../../physics/drive'
import { solveLinks, type LinkCollider, type RobotSpec } from '../../robot'
import { clothPrint } from '../traffic'
import { origin, sides, turn, vector, Y, Z, type Parts } from './fabrication'
import { motor, type Stock } from './hardware'
import { shaftAxis } from './rollers'
import { treadBounds } from '../../robot/treadGeometry'

export const hardware = (spec: RobotSpec) => driveProfile(spec.drivetrain).drive

/** A single broad bumper collider represents the whole chassis. Keep its
 * outside faces exact and leave the interior available for the mechanics. */
export function bumperBox(spec: RobotSpec) {
  const x = spec.halfLength ?? spec.half,
    z = spec.half
  return spec.colliders.find(
    (c) =>
      c.link === 'base' &&
      c.shape.type === 'box' &&
      c.at[1] < 0.2 &&
      c.shape.half[0] >= x * 0.9 &&
      c.shape.half[2] >= z * 0.9,
  )
}

/** Some descriptions add thin fixed riser contacts to the bottom of the
 * bumper. They are under the same wrap as the primary collision volume. */
export function skirt(spec: RobotSpec, c: LinkCollider) {
  if (c.shape.type !== 'box' || c.at[1] > 0.12 || c.rotation) return false
  const [x, , z] = c.shape.half
  const half = spec.halfLength ?? spec.half
  if (!(
    (x < 0.015 && z > spec.half * 0.9 && Math.abs(c.at[0]) > half - 0.02) ||
    (z < 0.015 && x > half * 0.9 && Math.abs(c.at[2]) > spec.half - 0.02)
  ))
    return false
  return (
    c.link === 'base' ||
    spec.joints.some(
      (j) =>
        j.id === c.link &&
        !j.parent &&
        j.min === 0 &&
        j.max === 0 &&
        j.origin.every((v) => v === 0),
    )
  )
}

// A low fork can have a backstop just inside the front face, or two thin
// slide rails that have to pass through the bumper on their way to the floor.
// Leave the corners on the frame perimeter and keep the print on the centre pad.
function frontPad(spec: RobotSpec, half: number, bottom: number, top: number) {
  let reach = half
  let width = 2 * (spec.half - clothPrint.depth)
  let edge = 0
  const back = half - clothPrint.depth
  let inside = top,
    outside = top,
    railTop = 0.1685
  const upright = spec.rollers.filter((r) => Math.abs(shaftAxis(r).y) > 0.999)
  for (const q of Object.values(spec.poses)) {
    const links = solveLinks(spec, q)
    // A retracted gripper can sit over the front frame rail when the
    // neighbouring scoop is on the floor. Relieve the inside of the pad.
    for (const r of upright) {
      const link = links.get(r.link)!
      const at = vector(r.at).applyQuaternion(link.rotation).add(link.position)
      if (at.x >= back || at.x + r.radius <= back || Math.abs(at.z) > width / 2) continue
      const low = at.y + treadBounds(r).low
      if (low >= top) continue
      inside = Math.min(inside, low - 0.016)
      railTop = Math.min(railTop, low - 0.017)
    }
    for (const c of spec.colliders) {
      if (c.link === 'base' || c.shape.type !== 'box' || c.rotation || skirt(spec, c)) continue
      const { position, rotation } = links.get(c.link)!
      if (Math.abs(rotation.w) < 0.99999) continue
      const x = position.x + c.at[0],
        y = position.y + c.at[1],
        z = Math.abs(position.z + c.at[2])
      const [a, b, d] = c.shape.half
      if (y - b >= top || y + b <= bottom || x - a >= half || x + a <= half - clothPrint.depth)
        continue
      if (z < 0.01 && d > 0.085 && x - a > half - clothPrint.depth / 2)
        reach = Math.min(reach, x - a - 0.003)
      if (z > 0.16 && a > 0.08 && d < 0.06 && x + a > half && x - a < half - clothPrint.depth) {
        width = Math.min(width, 2 * (z - d - 0.01))
        edge = Math.max(edge, z + d + 0.01)
      }
    }
  }
  // A transverse roller can clear the bumper at both endpoints but sweep
  // through its upper edge on the way down. The underside of its full sweep
  // is parallel to the slide, offset by the tire radius along the normal.
  for (const r of spec.rollers) {
    const slide = spec.joints.find((j) => j.id === r.link)
    if (!slide || slide.parent || slide.type !== 'prismatic' || slide.axis[0] < 0.8) continue
    if (Math.abs(shaftAxis(r).z) < 0.999) continue
    const x = slide.origin[0] + r.at[0]
    if (x + slide.min * slide.axis[0] > back || x + slide.max * slide.axis[0] < reach) continue
    const slope = slide.axis[1] / slide.axis[0]
    const intercept =
      slide.origin[1] + r.at[1] - x * slope - (r.radius + 0.002) * Math.hypot(1, slope)
    inside = Math.min(inside, intercept + back * slope)
    outside = Math.min(outside, intercept + reach * slope)
  }
  const height = top - bottom
  return {
    reach,
    width,
    edge,
    railTop,
    inside: Math.max(0.5, (inside - bottom) / height),
    outside: Math.max(0.5, (outside - bottom) / height),
  }
}

export function pads(spec: RobotSpec) {
  const bumper = bumperBox(spec)
  const height = bumper?.shape.type === 'box' ? bumper.shape.half[1] * 2 : clothPrint.height
  const y = bumper?.at[1] ?? 0.127
  const half = spec.halfLength ?? spec.half
  const { depth, band } = clothPrint
  const front = frontPad(spec, half, y - height / 2, y + height / 2)
  // A jack near the rear edge passes through the inside of the pad. Keep a
  // continuous printed face and relieve just the two ends around its legs.
  let rearEdge = spec.half - depth,
    rearDepth = depth
  for (const c of spec.colliders) {
    if (c.shape.type !== 'box' || c.rotation || c.shape.half[1] < 0.2) continue
    const [x, , z] = c.at
    const [a, , d] = c.shape.half
    if (x - a >= depth - half || Math.abs(z) <= d + 0.1 || Math.abs(z) >= spec.half - depth)
      continue
    if (!spec.joints.some((j) => j.id === c.link && j.type === 'prismatic' && j.axis[1] < -0.99))
      continue
    rearEdge = Math.min(rearEdge, Math.abs(z) - d - 0.014)
    rearDepth = Math.min(rearDepth, Math.max(0.012, half + x - a - 0.009))
  }
  let flareX = 0,
    flareZ = 0
  for (const c of spec.colliders)
    if (c.shape.type === 'box' && skirt(spec, c)) {
      flareX = Math.max(flareX, Math.abs(c.at[0]) + c.shape.half[0] - half)
      flareZ = Math.max(flareZ, Math.abs(c.at[2]) + c.shape.half[2] - spec.half)
    }
  const wraps: T.BufferGeometry[] = []
  // Cloth print runs left to right seen from outside each pad, including the
  // two inset end pieces. The lower UV strip puts stitching on the top seam.
  function wrap(w: number, thickness: number, margin = 0) {
    const span = margin ? Math.max(clothPrint.width, w / 0.18) : Math.min(clothPrint.width, w * 1.5)
    const g = new RoundedBoxGeometry(w, height, thickness, margin ? 1 : 2, 0.014)
    const { position, uv } = g.attributes
    for (const { start, count, materialIndex } of g.groups) {
      for (let j = start; j < start + count; j++) {
        const u = 0.5 + margin + position.getX(j) / span
        if (materialIndex === 4)
          uv.setXY(j, u, band + (0.5 + position.getY(j) / height) * (1 - band))
        else if (materialIndex === 2) uv.setXY(j, u, (0.5 + position.getZ(j) / thickness) * band)
        else uv.setXY(j, 0.5, band / 2)
      }
    }
    return g
  }
  for (let i = 0; i < 4; i++) {
    const reach = i === 1 ? front.reach : i % 2 ? half : spec.half
    const w = i === 1 ? front.width : i === 3 ? 2 * rearEdge : 2 * half
    const thickness = depth + (i === 1 ? reach - half : 0)
    const g = wrap(w, thickness)
    const { position, normal } = g.attributes
    // Taper the wrap and its normals together. Keep the original UVs so a
    // print and both rows of stitching still fit on the shorter front face.
    if (i === 1 && (front.inside < 1 || front.outside < 1)) {
      const slope = (front.outside - front.inside) / thickness
      const n = new T.Vector3()
      for (let j = 0; j < position.count; j++) {
        const scale = front.inside + slope * (position.getZ(j) + thickness / 2)
        const h = position.getY(j) + height / 2
        position.setY(j, h * scale - height / 2)
        n.fromBufferAttribute(normal, j)
        n.y /= scale
        n.z -= n.y * h * slope
        n.normalize()
        normal.setXYZ(j, n.x, n.y, n.z)
      }
    }
    wraps.push(g.translate(0, y, reach - thickness / 2).rotateY((i * Math.PI) / 2))
  }
  // Wrap the corners with the unprinted ends of the same piece of cloth.
  for (const end of sides) {
    const edge = end > 0 ? front.edge : rearEdge
    const thickness = end > 0 ? depth : rearDepth
    const wing = spec.half - depth - edge
    if (!edge || wing <= 0 || (end > 0 && wing <= 0.036)) continue
    for (const side of sides) {
      const g = wrap(wing, thickness, end * side * 0.394)
      wraps.push(
        g
          .rotateY((end * Math.PI) / 2)
          .translate(end * (half - thickness / 2), y, -side * (edge + wing / 2)),
      )
    }
  }
  const cover = mergeGeometries(wraps)
  if (flareX || flareZ) {
    const p = cover.attributes.position
    for (let i = 0; i < p.count; i++)
      if (p.getY(i) < y) {
        p.setX(i, p.getX(i) * (1 + flareX / half))
        p.setZ(i, p.getZ(i) * (1 + flareZ / spec.half))
      }
  }
  return { cover, railTop: front.railTop }
}

/** A steering yoke rotates separately from its tread. The steering bearing,
 * motor pair and the wire terminations stay on the chassis. */
export function moduleParts(
  base: Parts,
  yoke: Parts,
  wheel: Parts,
  m: Stock,
  x: number,
  z: number,
  r: number,
  ceiling: number,
) {
  const sx = Math.sign(x),
    sz = Math.sign(z)
  const inset = 0.064
  const mount = base.at([x, 2 * r + 0.026, z])
  const height = Math.min(0.061, Math.max(0.023, ceiling - 2 * r - 0.069))
  mount.box(m.graphite, [-sx * inset * 0.56, 0, 0], [0.153, 0.014, 0.088], 0.006)
  mount.box(m.trim, [-sx * inset * 0.56, 0.008, 0], [0.147, 0.004, 0.083])
  mount.cylinder(m.aluminum, [0, -0.012, 0], 0.049, 0.012, Y, 16)
  for (const s of sides) {
    mount.cylinder(m.steel, [-sx * 0.098, 0.011, s * 0.032], 0.005, 0.006, Y, 6)
    motor(mount, m, [(-sx * inset * (s + 1)) / 2, 0.01, 0], Y, 0.028, height)
  }
  const reach = z - sz * 0.066
  const terminal = 2 * r + 0.04 + height
  const bus = 0.035 + sx * 0.033
  base.cable(
    m.black,
    [x, terminal, z],
    [x, Math.min(terminal + 0.038, ceiling - 0.006), reach],
    [bus + sx * 0.019, 0.172, reach],
    [bus + 0.007, 0.128, sz * 0.099],
    0.0055,
  )
  base.cable(
    m.lead,
    [x - sx * inset, terminal, z],
    [x - sx * 0.087, Math.min(terminal + 0.03, ceiling - 0.006), reach],
    [bus - sx * 0.014, 0.176, reach],
    [bus - 0.007, 0.128, sz * 0.099],
  )
  yoke.cylinder(m.graphite, [0, r + 0.005, 0], 0.045, 0.012, Y, 16)
  yoke.cylinder(m.steel, origin, r * 0.13, 0.079, Z, 6)
  for (const s of sides) {
    yoke.box(m.aluminum, [0, r * 0.41, s * 0.029], [0.034, r * 1.36, 0.009])
    yoke.cylinder(m.graphite, [0, 0, s * 0.034], 0.012, 0.005, Z, 8)
  }
  wheel.cylinder(m.tread, origin, r, 0.04, Z, 24)
  wheel.cylinder(m.aluminum, origin, r * 0.66, 0.042, Z, 16)
  wheel.cylinder(m.black, origin, r * 0.53, 0.043, Z, 16)
  for (let i = 0; i < 3; i++) {
    wheel.at(origin, turn(Z, (i * Math.PI) / 3)).box(m.aluminum, origin, [r * 1.15, 0.006, 0.044])
  }
  // A paint mark on the sidewall makes even slow rolling perceptible.
  wheel.box(m.white, [0, r * 0.79, 0], [0.006, r * 0.2, 0.041])
}

function controls(p: Parts, m: Stock) {
  // AGM battery, terminal boots and hold-down straps.
  const battery = p.at([-0.145, 0.149, 0])
  battery.box(m.black, origin, [0.089, 0.099, 0.178], 0.004)
  battery.box(m.gray, [0, 0.046, 0], [0.092, 0.011, 0.181])
  for (const s of sides) {
    battery.box(m.aluminum, [0, 0.054, s * 0.038], [0.103, 0.005, 0.012])
    for (const end of sides)
      battery.box(m.aluminum, [end * 0.049, 0, s * 0.038], [0.005, 0.104, 0.012])
    battery.box(s < 0 ? m.lead : m.black, [0.031, 0.055, s * 0.066], [0.025, 0.017, 0.022])
    battery.cylinder(m.steel, [0.031, 0.066, s * 0.066], 0.006, 0.006, Y, 6)
  }
  // Main breaker, power distribution and separate rows of blade fuses.
  p.box(m.gray, [-0.066, 0.128, -0.096], [0.052, 0.059, 0.102], 0.004)
  p.box(m.lead, [-0.066, 0.163, -0.096], [0.028, 0.014, 0.041])
  p.box(m.gray, [0.035, 0.126, 0], [0.108, 0.054, 0.201], 0.007)
  p.box(m.black, [0.035, 0.155, 0], [0.102, 0.006, 0.19])
  for (const s of sides) {
    p.box(m.graphite, [0.035 + s * 0.033, 0.162, 0], [0.02, 0.008, 0.172])
    for (let i = 0; i < 9; i++) {
      p.box(
        i < 2 ? m.lead : i < 4 ? m.trim : m.green,
        [0.035 + s * 0.033, 0.168, i * 0.018 - 0.072],
        [0.016, 0.007, 0.011],
      )
    }
    p.cylinder(m.steel, [0.035, 0.16, s * 0.068], 0.008, 0.009, Y, 6)
  }
  p.cable(
    m.lead,
    [-0.115, 0.209, -0.066],
    [-0.106, 0.232, -0.153],
    [-0.063, 0.216, -0.166],
    [-0.066, 0.154, -0.131],
    0.006,
  )
  p.cable(
    m.lead,
    [-0.066, 0.153, -0.06],
    [-0.052, 0.209, -0.04],
    [0.035, 0.209, -0.03],
    [0.035, 0.163, -0.068],
    0.006,
  )
  p.cable(
    m.rubber,
    [-0.115, 0.209, 0.066],
    [-0.098, 0.232, 0.154],
    [0.035, 0.222, 0.141],
    [0.035, 0.163, 0.068],
    0.006,
  )
  // Controller with recessed vents, CAN headers and status lamps.
  const rio = p.at([0.169, 0.124, 0])
  rio.box(m.graphite, origin, [0.126, 0.049, 0.144], 0.005)
  rio.box(m.gray, [0, 0.026, 0], [0.11, 0.008, 0.136])
  for (let i = 0; i < 7; i++)
    rio.box(m.black, [0.014, 0.03, i * 0.01 - 0.042], [0.048, 0.002, 0.004])
  for (const s of sides) {
    rio.box(m.black, [s * 0.049, 0.031, 0], [0.012, 0.011, 0.119])
    for (let i = 0; i < 5; i++)
      rio.box(m.bronze, [s * 0.049, 0.037, i * 0.021 - 0.044], [0.007, 0.002, 0.01])
    rio.box(m.led, [-0.027, 0.031, 0.029 + s * 0.007], [0.007, 0.002, 0.004])
  }
  rio.box(m.aluminum, [-0.011, 0.034, -0.05], [0.024, 0.012, 0.016])
  for (const s of sides) {
    p.cable(
      s < 0 ? m.signal : m.green,
      [0.159, 0.162, -0.05 + s * 0.004],
      [0.159, 0.201, -0.14],
      [0.039, 0.18, -0.176 + s * 0.009],
      [0.036, 0.139, -0.1 + s * 0.004],
      0.0026,
    )
    p.cable(
      m.black,
      [0.12, 0.16, 0.047 + s * 0.006],
      [0.168, 0.184, 0.112],
      [0.11, 0.176, 0.12 + s * 0.018],
      [0.088, 0.127, 0.073 + s * 0.011],
      0.003,
    )
  }
}

export function chassis(base: Parts, spec: RobotSpec, m: Stock, railTop: number) {
  const x = (spec.halfLength ?? spec.half) - clothPrint.depth
  const z = spec.half - clothPrint.depth
  const { wheelbase, trackwidth, wheelRadius } = hardware(spec)
  // A belly pan with the four corners relieved for the steering sweep.
  const cx = Math.min(x - 0.022, wheelbase - wheelRadius - 0.012)
  const cz = Math.min(z - 0.022, trackwidth - wheelRadius - 0.012)
  base.box(m.graphite, [0, 0.095, 0], [2 * x - 0.002, 0.009, 2 * cz])
  for (const s of sides) {
    base.box(m.graphite, [0, 0.095, (s * (z + cz)) / 2], [2 * cx, 0.009, z - cz])
    const top = s > 0 ? Math.max(0.12, railTop) : 0.1685
    base.box(m.aluminum, [s * (x - 0.013), top - 0.0255, 0], [0.026, 0.051, 2 * cz])
    base.box(m.aluminum, [0, 0.143, s * (z - 0.013)], [2 * cx, 0.051, 0.026])
    base.box(m.graphite, [0, 0.112, s * (cz - 0.011)], [x * 2, 0.026, 0.022])
    for (const end of sides) {
      base.box(m.graphite, [(s * (x + cx)) / 2, 0.156, end * (z - 0.007)], [x - cx, 0.02, 0.014])
      base.box(m.graphite, [s * (x - 0.007), 0.156, (end * (z + cz)) / 2], [0.014, 0.02, z - cz])
      base.box(m.steel, [s * x * 0.53, 0.165, end * (z - 0.012)], [0.038, 0.015, 0.037])
      base.cylinder(m.black, [s * x * 0.53, 0.174, end * (z - 0.012)], 0.005, 0.005, Y, 6)
    }
  }
  const cover = spec.colliders.find(
    (c) =>
      c.link === 'base' &&
      c.shape.type === 'box' &&
      c.shape.half[1] < 0.02 &&
      c.shape.half[0] > 0.17 &&
      c.shape.half[2] > 0.23 &&
      c.at[1] > 0.164,
  )
  const ceiling = cover?.shape.type === 'box' ? cover.at[1] - cover.shape.half[1] : Infinity
  const scale = Math.min(1, (ceiling - 0.105) / 0.137)
  controls(base.at([0, 0.0995 * (1 - scale), 0]).scaled([1, scale, 1]), m)
  return ceiling
}
