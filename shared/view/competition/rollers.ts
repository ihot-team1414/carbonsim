import * as T from 'three'
import type { LinkCollider, RobotSpec, Roller, Vec3 } from '../../robot'
import { treadShape, treadBounds } from '../../robot/treadGeometry'
import { along, origin, sides, turn, vector, X, Y, Z, type Parts } from './fabrication'
import { belt, motor, type Stock } from './hardware'

export function shaftRotation(roller: Roller) {
  const mount = roller.rotation ? new T.Quaternion(...roller.rotation) : new T.Quaternion()
  return mount.multiply(along(roller.axis))
}

export function shaftAxis(roller: Roller) {
  return vector(Y).applyQuaternion(shaftRotation(roller))
}

// A collision box can describe the outside of an entire bearing block.
// Keep its four edges, with a window through the middle for the sliding part.
function aperture(p: Parts, m: Stock, half: Vec3, height: number, span: number) {
  const [x, y, z] = half
  for (const s of sides) {
    const row = (s * (y + height)) / 2
    const end = (s * (z + span)) / 2
    p.box(m.aluminum, [0, row, 0], [2 * x, y - height, 2 * span])
    p.box(m.graphite, [0, 0, end], [2 * x, 2 * y, z - span])
    p.box(m.trim, [x, row, 0], [0.001, (y - height) * 0.56, 2 * span])
    for (const side of sides) p.cylinder(m.steel, [0, side * row, end], 0.004, 2 * x + 0.003, X, 6)
  }
}

/** Opposed mandrels reach through the main intake. Their small rollers are
 * held between two prongs so the wheel faces can turn without cutting into
 * the support or the crossbar behind them. */
export function mandrels(spec: RobotSpec, parts: Map<string, Parts>, m: Stock) {
  const made = new Set<LinkCollider>()
  for (const r of spec.rollers) {
    if (r.radius >= 0.03 || shaftAxis(r).y < 0.99) continue
    const jaw = spec.joints.find((j) => j.id === r.link)
    if (!jaw?.parent || jaw.type !== 'prismatic' || Math.abs(jaw.axis[2]) < 0.99) continue
    const plunger = spec.joints.find((j) => j.id === jaw.parent)
    if (!plunger || plunger.type !== 'prismatic' || plunger.axis[0] < 0.99) continue
    const { low, high } = treadBounds(r)
    const clearance = Math.max(-low, high) + 0.004
    const width = jaw.max + r.radius + 0.005
    const plate = spec.colliders.find(
      (c) =>
        c.link === jaw.parent &&
        c.shape.type === 'box' &&
        c.shape.half[2] > width &&
        c.shape.half[1] > clearance,
    )
    if (plate?.shape.type !== 'box') continue
    const seat = parts.get(jaw.id)!.at(r.at)
    const x = -r.radius - 0.006
    for (const c of spec.colliders)
      if (c.link === jaw.id && c.shape.type === 'box' && c.shape.half[0] < r.radius) made.add(c)
    seat.box(m.graphite, [x, 0, 0], [0.008, 2 * clearance + 0.014, 0.016])
    for (const end of sides)
      seat.box(m.trim, [x / 2, end * (clearance + 0.004), 0], [-x + 0.008, 0.006, 0.013])
    if (made.has(plate)) continue
    made.add(plate)
    const head = parts.get(plunger.id)!
    aperture(head.at(plate.at), m, plate.shape.half, clearance, width)
    head.box(m.graphite, [x - 0.005, 0, 0], [0.014, 2 * clearance, 2 * width])
    for (const c of spec.colliders) {
      if (c.shape.type !== 'box' || c.rotation) continue
      const [a, b, d] = c.shape.half
      if (c.link === plunger.id && a > 0.08 && d < width) {
        // Keep the tail of the inner tube in the receiver at full extension.
        const end = plunger.origin[0] + plunger.min + x - 0.026
        const start = Math.min(c.at[0] - a, end - plunger.origin[0] - plunger.max - 0.06)
        head.box(m.aluminum, [(start + x) / 2, c.at[1], c.at[2]], [x - start, 2 * b, 2 * d])
        const receiver = parts.get(plunger.parent ?? 'base')!
        const y = plunger.origin[1] + c.at[1],
          z = plunger.origin[2] + c.at[2]
        receiver.box(m.graphite, [end - 0.072, y, z], [0.144, 2 * b + 0.014, 2 * d + 0.014])
        for (const dx of [0.012, 0.094]) {
          receiver.box(m.trim, [end - dx, y, z], [0.014, 2 * b + 0.018, 2 * d + 0.018])
          receiver.cylinder(m.steel, [end - dx, y + b + 0.011, z], 0.004, 0.005, Y, 6)
        }
        made.add(c)
      }
      const slide = spec.joints.find((j) => j.id === c.link)
      if (
        !slide ||
        slide.parent !== plunger.parent ||
        slide.axis[0] < 0.99 ||
        a > 0.025 ||
        b <= plate.shape.half[1] + 0.005 ||
        d <= plate.shape.half[2] + 0.01
      )
        continue
      aperture(
        parts.get(c.link)!.at(c.at),
        m,
        c.shape.half,
        plate.shape.half[1] + 0.004,
        plate.shape.half[2] + 0.005,
      )
      made.add(c)
    }
  }
  return made
}

/** The rigid box around a guard can overlap a compliant wheel by a few
 * millimetres. Mill its inner face, keeping the outer silhouette fixed. */
export function wheelClearance(c: LinkCollider, spec: RobotSpec): LinkCollider {
  if (c.shape.type !== 'box' || c.shape.half[2] > 0.02) return c
  const [x, y, z] = c.at
  const [w, h, d] = c.shape.half
  let cutZ = 0,
    cutX = 0
  for (const r of spec.rollers) {
    const side = Math.sign(z)
    const across = r.rotation ? shaftAxis(r).z : r.axis[2]
    if (
      r.link === c.link &&
      side &&
      Math.abs(x - r.at[0]) < w + r.radius &&
      Math.abs(y - r.at[1]) < h + r.radius
    ) {
      const end =
        Math.abs(across) > 0.99
          ? Math.max(...r.wheels.map((t, i) => t * side * across + treadShape(r, i).halfHeight))
          : r.radius
      const trim = end + 0.002 + d - side * (z - r.at[2])
      if (trim < d) cutZ = Math.max(cutZ, trim)
    } else if (c.link === 'base' && !c.rotation && Math.abs(across) > 0.99) {
      const slide = spec.joints.find((j) => j.id === r.link)
      if (!slide || slide.parent || slide.type !== 'prismatic' || slide.axis[0] < 0.8) continue
      const start = vector(slide.origin)
        .add(vector(r.at))
        .addScaledVector(vector(slide.axis), slide.min)
      const radius = Math.max(
        ...r.wheels.map((t, i) => {
          const band = treadShape(r, i)
          return Math.abs(start.z + t * across - z) < d + band.halfHeight ? band.radius : 0
        }),
      )
      if (!radius || Math.abs(start.y - y) > h + radius) continue
      const trim = x + w + radius + 0.002 - start.x
      if (trim < w) cutX = Math.max(cutX, trim)
    }
  }
  if (!cutX && !cutZ) return c
  return {
    ...c,
    at: [x - cutX / 2, y, z + (Math.sign(z) * cutZ) / 2],
    shape: { ...c.shape, half: [w - cutX / 2, h, d - cutZ / 2] },
  }
}

function tireGeometry(radius: number, half: number) {
  const bevel = Math.min(radius * 0.08, half * 0.23)
  const section = [
    [radius * 0.73, -half],
    [radius - bevel, -half],
    [radius, -half + bevel],
    [radius, half - bevel],
    [radius - bevel, half],
    [radius * 0.73, half],
    [radius * 0.73, -half],
  ].map(([x, y]) => new T.Vector2(x, y))
  return new T.LatheGeometry(section, 20)
}

/** Hollow, radiused urethane tire with compliant swept spokes. Its contact
 * band, axle and both sidewalls follow the actual tread speed of this shaft. */
export function roller(p: Parts, m: Stock, r: Roller) {
  const { low, high } = treadBounds(r)
  const smallest = r.treads ? Math.min(...r.treads.map((t) => t.radius)) : r.radius
  const rim = r.speed >= 7 ? m.shooter : r.stiffness >= 10000 || r.radius < 0.03 ? m.hard : m.green
  const tires = new Map<string, T.LatheGeometry>()
  p.cylinder(
    m.steel,
    [0, (low + high) / 2, 0],
    Math.min(0.0064, smallest * 0.18),
    high - low + 0.043,
    Y,
    6,
  )
  for (const [index, y] of r.wheels.entries()) {
    const { radius, halfHeight: half } = treadShape(r, index)
    const hub = Math.min(0.013, radius * 0.36)
    const key = radius + '/' + half
    let tire = tires.get(key)
    if (!tire) tires.set(key, (tire = tireGeometry(radius, half)))
    const wheel = p.at([0, y, 0])
    wheel.add(rim, tire)
    wheel.cylinder(m.graphite, origin, hub, half * 2, Y, 12)
    for (let i = 0; i < 6; i++) {
      const spoke = wheel.at(origin, turn(Y, (i * Math.PI) / 3))
      spoke.beam(
        rim,
        [hub * 0.75, 0, 0],
        [radius * 0.69, 0, radius * 0.32],
        half * 1.78,
        radius * 0.105,
      )
    }
    wheel.box(m.white, [0, 0, radius * 0.869], [radius * 0.13, 2 * half + 0.0004, radius * 0.115])
  }
  const cap = Math.min(0.013, smallest * 0.36)
  for (const y of [low - 0.002, high + 0.002]) p.cylinder(m.aluminum, [0, y, 0], cap, 0.004)
}

function crossShaft(spec: RobotSpec, parts: Map<string, Parts>, r: Roller, m: Stock) {
  const pivot = parts.get(r.link)!
  const rail = spec.joints.find((j) => j.id === r.link)
  const axle = spec.colliders.find(
    (c) =>
      c.link === r.link &&
      c.shape.type === 'cylinder' &&
      vector(c.at).distanceToSquared(vector(r.at)) < 1e-7,
  )
  if (!rail || axle?.shape.type !== 'cylinder') return
  const span = axle.shape.halfHeight
  for (const s of sides) {
    const pin: Vec3 = [r.at[0], r.at[1], s * span]
    pivot.cylinder(m.trim, pin, 0.019, 0.011, Z)
    pivot.cylinder(m.steel, pin, 0.011, 0.017, Z, 8)
    if (rail.type === 'revolute' && s === Math.sign(r.at[1])) {
      motor(pivot, m, pin, [0, 0, s], 0.026, 0.066)
      pivot.cable(
        m.black,
        [pin[0] + 0.009, pin[1], pin[2] + s * 0.067],
        [0.051, pin[1], pin[2] + s * 0.108],
        [0.038, pin[1] * 0.36, pin[2] + s * 0.027],
        [0, 0, pin[2]],
        0.003,
      )
    }
    if (rail.type === 'prismatic' && rail.axis[0] > 0.8) {
      const base = parts.get(rail.parent ?? 'base')!
      const angle = Math.atan2(rail.axis[1], rail.axis[0])
      const guide = base.at([rail.origin[0], rail.origin[1], s * (span + 0.013)], turn(Z, angle))
      const reach = rail.max
      guide.box(m.aluminum, [-reach * 0.24, 0, 0], [reach * 0.77, 0.025, 0.017])
      guide.box(m.graphite, [-reach * 0.24, 0, s * 0.009], [reach * 0.735, 0.009, 0.003])
      for (const end of [-0.51, 0.064]) {
        guide.box(m.trim, [reach * end, 0, -s * 0.008], [0.036, 0.043, 0.021])
        guide.cylinder(m.steel, [reach * end, 0, s * 0.006], 0.007, 0.009, Z, 6)
      }
      const slide = pivot.at([r.at[0], r.at[1], s * (span + 0.029)], turn(Z, angle))
      belt(slide, m, origin, [-reach * 0.67, 0, 0], Z, 0.015)
      slide.cylinder(m.steel, [0, 0, -s * 0.016], 0.007, 0.036, Z)
      motor(slide, m, [-reach * 0.67, 0, s * 0.009], [0, 0, s], 0.019, 0.041)
    }
  }
}

/** Tie neighbouring vertical shafts on one jaw together. The back of each
 * jaw carries the drive motor. Keep both bearings outside the working width,
 * and the support stays on the far side of the roller, clear of the pocket. */
export function rollerSupports(parts: Map<string, Parts>, spec: RobotSpec, m: Stock) {
  const rows = new Map<string, Roller[]>()
  for (const r of spec.rollers) {
    const { low, high } = treadBounds(r)
    const joint = parts.get(r.link)!
    const rotation = shaftRotation(r)
    const bearing = joint.at(r.at, rotation)
    // A small expanding finger also has to pass its bearing through the bore.
    const size = Math.min(0.016, r.radius * 0.34)
    const length = Math.min(0.011, r.radius * 0.22)
    for (const end of [low - length, high + length]) {
      bearing.cylinder(m.graphite, [0, end, 0], size, length * 1.27)
      bearing.cylinder(m.steel, [0, end, 0], size * 0.72, length * 1.55)
      bearing.cylinder(m.black, [0, end, 0], size * 0.39, length * 2, Y, 6)
    }
    const axis = vector(Y).applyQuaternion(rotation)
    if (Math.abs(axis.z) > 0.999) crossShaft(spec, parts, r, m)
    const side = Math.sign(r.at[2])
    if (axis.y < 0.999 || !side || r.radius < 0.03) continue
    const key = JSON.stringify([r.link, side, low, high, r.at[1]])
    if (!rows.has(key)) rows.set(key, [])
    rows.get(key)!.push(r)
  }

  for (const row of rows.values()) {
    row.sort((a, b) => a.at[0] - b.at[0])
    const lead = row[0]
    const joint = parts.get(lead.link)!
    const { low, high } = treadBounds(lead)
    const side = Math.sign(lead.at[2])
    const pin = (r: Roller, d: number): Vec3 => [r.at[0], r.at[1] + d, r.at[2]]
    const rear = pin(lead, high + 0.037)
    motor(joint, m, rear, Y, 0.022, 0.048)
    joint.cylinder(m.steel, pin(lead, high + 0.026), 0.008, 0.025, Y, 6)
    if (row.length === 1) joint.cylinder(m.graphite, pin(lead, high + 0.028), 0.016, 0.016)
    for (const [i, r] of row.entries()) {
      const previous = row[i - 1]
      if (previous) {
        belt(joint, m, pin(previous, high + 0.028), pin(r, high + 0.028), Y, 0.014)
        for (const end of [low - 0.011, high + 0.011]) {
          joint.beam(m.graphite, pin(previous, end), pin(r, end), 0.01, 0.022)
        }
      }
      if (i !== 0 && i !== row.length - 1) continue
      const reach = r.at[2] + side * (r.radius + 0.008)
      for (const end of [low - 0.011, high + 0.011]) {
        const a = pin(r, end)
        joint.box(m.trim, [a[0], a[1], (reach + a[2]) / 2], [0.021, 0.009, Math.abs(reach - a[2])])
      }
      joint.box(
        m.aluminum,
        [r.at[0], r.at[1] + (low + high) / 2, reach],
        [0.018, high - low + 0.03, 0.01],
      )
      for (const s of sides) {
        joint.cylinder(
          m.graphite,
          [r.at[0], r.at[1] + (s === 1 ? high : low), reach],
          0.004,
          0.014,
          [0, 0, 1],
          6,
        )
      }
    }
  }
}
