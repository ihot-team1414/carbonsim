import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { MaterialId } from '../../materials'
import type { Joint, LinkCollider, RobotSpec, Vec3 } from '../../robot'
import { geometryOf } from '../shapes'
import { bumperBox, skirt } from './chassis'
import { origin, sides, turn, Y, Z, type Parts, type Fabrication } from './fabrication'
import { beacon, belt, camera, gear, motor, type Stock } from './hardware'
import { mandrels, wheelClearance } from './rollers'

type Beam = LinkCollider & { shape: { type: 'box'; half: Vec3 } }
const straight = (part: LinkCollider): part is Beam => part.shape.type === 'box' && !part.rotation

// Mill the broad intake backplates, with a solid edge around the openings.
// The plate is drawn across local X, front surface toward +Z.
function guard(p: Parts, m: Stock, w: number, h: number, d: number, finish = m.graphite) {
  const shape = new T.Shape()
  const c = Math.min(0.018, h * 0.28)
  shape.moveTo(-w, -h + c)
  shape.lineTo(-w + c, -h)
  shape.lineTo(w - c, -h)
  shape.lineTo(w, -h + c)
  shape.lineTo(w, h - c)
  shape.lineTo(w - c, h)
  shape.lineTo(-w + c, h)
  shape.lineTo(-w, h - c)
  shape.closePath()
  for (const s of sides) {
    const cut = new T.Path()
    cut.moveTo(s * w * 0.27, -h * 0.57)
    cut.lineTo(s * w * 0.68, -h * 0.57)
    cut.lineTo(s * w * 0.8, h * 0.57)
    cut.lineTo(s * w * 0.39, h * 0.57)
    cut.closePath()
    shape.holes.push(cut)
  }
  p.plate(finish, shape, 2 * d)
  for (const s of sides) {
    p.box(m.aluminum, [0, s * (h - 0.006), 0], [w * 1.74, 0.0125, 2 * d + 0.001])
    for (const end of sides) {
      p.cylinder(m.steel, [s * w * 0.88, end * h * 0.51, 0], 0.0045, 2 * d + 0.004, Z, 6)
      const face = d * end
      // A thin vinyl mark leaves the middle of the stop flush with the ball.
      p.beam(m.trim, [s * w * 0.19, -h * 0.42, face], [0, h * 0.31, face], 0.013, 0.0004)
    }
  }
}

const beltDeck = ([x, y, z]: Vec3) => x > 0.15 && z > 0.22 && y < 0.012
const backPlate = ([x, y, z]: Vec3) => x < 0.02 && y > 0.061 && z > 0.11
const sidePlate = ([x, y, z]: Vec3) => x > 0.11 && y > 0.045 && z < 0.014

// Declaring the stock on a shaft or rail must keep its moving hardware.
// Use the full textured material for sheets, pads and transparent guards.
function fabricated({ shape, surface, link }: LinkCollider) {
  if (!surface) return true
  if (surface === 'rubber' || surface === 'tread')
    return shape.type === 'cylinder' || (shape.type === 'box' && beltDeck(shape.half))
  if (surface !== 'aluminum' && surface !== 'steel' && surface !== 'uhmw' && surface !== 'acetal')
    return false
  if (shape.type === 'cylinder') return true
  if (shape.type !== 'box') return false
  const h = shape.half
  return h.filter((d) => d <= 0.06).length >= 2 || backPlate(h) || (link !== 'base' && sidePlate(h))
}

function stockOf(m: Stock, surface?: MaterialId) {
  if (surface === 'aluminum' || surface === 'steel' || surface === 'acetal') return m[surface]
  if (surface === 'uhmw') return m.slide
}

function boxStock(p: Parts, m: Stock, part: LinkCollider, h: Vec3, shell: boolean) {
  const [x, y, z] = h
  const upright = y > 0.2 && y > 3 * Math.max(x, z)
  const face = part.at[2] < 0 ? -1 : 1
  const stock = stockOf(m, part.surface)
  if (beltDeck(h) && !stock) {
    // Low-profile indexer belts over the top of the electronics enclosure.
    p.box(m.graphite, origin, [2 * x, 2 * y, 2 * z])
    for (let lane = 0; lane < 4; lane++) {
      const center = ((lane - 1.5) * z) / 2
      p.box(
        part.surface === 'tread' ? m.tread : m.rubber,
        [0, y + 0.001, center],
        [2 * x - 0.032, 0.002, 0.067],
      )
      for (let i = 0; i < 6; i++)
        p.box(m.gray, [(i - 2.5) * x * 0.29, y + 0.002, center], [0.005, 0.002, 0.064])
      for (const s of sides)
        p.box(m.aluminum, [0, y + 0.001, center + s * 0.046], [2 * x - 0.02, 0.003, 0.006])
    }
    return
  }
  if (backPlate(h)) {
    guard(p.at(origin, turn(Y, Math.PI / 2)), m, z, y, x, stock)
    return
  }
  if (sidePlate(h) && part.link !== 'base') {
    guard(p, m, x, y, z, stock)
    return
  }
  const moving = part.link !== 'base'
  const metal = stock ?? (shell ? m.gray : moving ? m.graphite : m.aluminum)
  p.box(metal, origin, [2 * x, 2 * y, 2 * z], Math.max(x, y, z) > 0.1 ? 0.002 : 0)
  if (upright) {
    // Extrusion grooves, wear strip and the cap screws at each rail end.
    for (const s of sides) {
      p.box(m.black, [s * x, 0, 0], [0.0015, 2 * y - 0.014, 0.009])
      p.box(m.graphite, [0, 0, s * z], [0.009, 2 * y - 0.014, 0.0015])
      p.box(m.trim, [0, s * (y - 0.025), face * z], [x * 1.86, 0.041, 0.003])
      p.cylinder(m.steel, [0, s * (y - 0.025), face * (z + 0.003)], 0.005, 0.005, Z, 6)
    }
    p.box(moving ? m.trim : m.slide, [x * 0.55, 0, face * z], [0.007, 2 * y - 0.102, 0.002])
  } else if (x > 0.078 && Math.max(y, z) < x * 0.6) {
    p.box(m.aluminum, [0, y, 0], [2 * x - 0.01, 0.0018, z * 1.35])
    p.box(m.trim, [0, y * 0.54, face * z], [2 * x - 0.018, y * 0.47, 0.002])
    const count = Math.max(2, Math.floor((2 * x) / 0.041))
    for (let i = 0; i < count; i++) {
      const position = ((2 * i) / (count - 1) - 1) * (x - 0.017)
      p.cylinder(
        i === 0 || i === count - 1 ? m.steel : m.black,
        [position, -y * 0.21, face * z],
        Math.min(0.005, y * 0.39),
        0.003,
        Z,
        6,
      )
    }
  } else if (z > 0.074 && z > Math.max(x, y) * 1.8) {
    p.box(m.trim, [0, y, 0], [x * 1.1, 0.002, 2 * z - 0.034])
    for (const s of sides) {
      p.box(m.graphite, [0, 0, s * (z - 0.018)], [2 * x + 0.003, 2 * y + 0.003, 0.034])
      p.cylinder(m.aluminum, [0, y + 0.002, s * (z - 0.018)], 0.004, 0.005, Y, 6)
    }
  } else if (Math.max(x, y, z) > 0.03) {
    p.box(m.trim, [0, 0, face * z], [1.88 * x, Math.min(0.018, y), 0.002])
    p.cylinder(m.steel, [0, 0, face * z], Math.min(0.005, x * 0.4, y * 0.4), 0.007, Z, 6)
  }
}

function hardware(p: Parts, m: Stock, c: LinkCollider, shell: boolean) {
  const frame = p.at(c.at, c.rotation ? new T.Quaternion(...c.rotation) : undefined)
  const s = c.shape
  switch (s.type) {
    case 'box':
      boxStock(frame, m, c, s.half, shell)
      break
    case 'cylinder': {
      const stock = stockOf(m, c.surface)
      if (stock || (!c.surface && s.halfHeight > 4 * s.radius)) {
        frame.cylinder(stock ?? m.aluminum, origin, s.radius, 2 * s.halfHeight, Y, 16)
        if (s.halfHeight <= 4 * s.radius) {
          frame.cylinder(m.steel, origin, s.radius * 0.32, 2 * s.halfHeight + 0.004, Y, 6)
          break
        }
        for (const end of sides)
          frame.cylinder(m.graphite, [0, end * (s.halfHeight - 0.005), 0], s.radius * 1.45, 0.01)
        break
      }
      frame.cylinder(
        c.surface === 'rubber' ? m.rubber : m.tread,
        origin,
        s.radius,
        2 * s.halfHeight,
        Y,
        24,
      )
      frame.cylinder(m.graphite, origin, s.radius * 0.7, 2 * s.halfHeight + 0.002, Y, 16)
      frame.cylinder(m.steel, origin, s.radius * 0.24, 2 * s.halfHeight + 0.006, Y, 6)
      for (let i = 0; i < 3; i++)
        frame
          .at(origin, turn(Y, (i * Math.PI) / 3))
          .box(m.aluminum, origin, [s.radius * 1.28, 2 * s.halfHeight + 0.003, s.radius * 0.14])
      break
    }
    case 'ball':
      frame.add(m.black, new T.SphereGeometry(s.radius, 16, 10))
      break
    case 'hull':
      frame.add(m.graphite, geometryOf(s))
      break
  }
}

function elevator(spec: RobotSpec, parts: Map<string, Parts>, m: Stock, rails: Beam[]) {
  const base = parts.get('base')!
  const towers = rails.filter(
    (c) => c.link === 'base' && Math.abs(c.at[2]) > 0.09 && c.shape.half[1] > 0.22,
  )
  const tall = towers
    .slice()
    .sort((a, b) => b.shape.half[1] - a.shape.half[1])
    .slice(0, 2)
  const lift = spec.joints.find(
    (j) => j.type === 'prismatic' && j.axis[1] > 0.99 && !j.parent && !j.follows && j.min < 0.5,
  )
  if (!lift || tall.length < 2) return false
  const stage = spec.joints.find((j) => j.follows?.joint === lift.id && j.axis[1] > 0.99)
  const carrier = parts.get(lift.id)!
  const [x, y, z] = tall[0].at
  const top = y + tall[0].shape.half[1]
  const span = Math.abs(z)
  const cap = rails.find(
    (c) => c.link === 'base' && Math.abs(c.at[1] - top) < 0.05 && c.shape.half[2] > span * 0.6,
  )
  if (!cap) {
    // Leave the top of a front-mounted shooter open for its shot.
    const tie = x - 0.198
    base.box(m.graphite, [tie, top - 0.055, 0], [0.028, 0.032, 2 * span])
    for (const s of sides)
      base.beam(m.aluminum, [x, top - 0.014, s * span], [tie, top - 0.055, s * span], 0.025)
    camera(base, m, [tie, top - 0.004, -0.077])
    beacon(base, m, [tie, top - 0.039, 0.11])
  } else {
    const [cx, cy] = cap.at
    camera(base, m, [cx, cy + cap.shape.half[1] + 0.031, -0.128])
    beacon(base, m, [cx, cy + cap.shape.half[1], 0.13])
  }

  for (const rail of tall) {
    const [x, y, z] = rail.at,
      side = Math.sign(z)
    const [rx, ry, rz] = rail.shape.half
    const y0 = y - ry,
      top = y + ry
    const rear = Math.max(-(spec.halfLength ?? spec.half) + 0.128, x - 0.36)
    const foot: Vec3 = [rear, 0.19, z]
    // Triangulate the tower to the chassis. Two tubes meet a pierced gusset
    // at the mast foot, above the motor plates and outboard of the carriage.
    base.beam(m.graphite, foot, [x, top - 0.081, z], 0.024, 0.023)
    base.beam(m.aluminum, foot, [x, 0.206, z], 0.032, 0.027)
    const plate = base.at([x, 0.182, z + side * (rz + 0.003)])
    const web = new T.Shape()
    web.moveTo(-0.118, 0)
    web.lineTo(rx, 0)
    web.lineTo(rx, 0.158)
    web.lineTo(-0.009, 0.158)
    web.closePath()
    const slot = new T.Path()
    slot.absarc(-0.033, 0.044, 0.021, 0, 2 * Math.PI, true)
    web.holes.push(slot)
    plate.plate(m.trim, web, 0.005)
    for (const point of [
      [-0.086, 0.014, 0],
      [0, 0.014, 0],
      [0, 0.133, 0],
    ] as const)
      plate.cylinder(m.steel, point, 0.005, 0.009, Z, 6)
    const pulley = z + side * (rz + 0.014)
    const from: Vec3 = [x, y0 + 0.071, pulley]
    belt(base, m, from, [x, top - 0.03, pulley], Z, 0.017)
    motor(base, m, [x, from[1], z - side * rz], [0, 0, -side], 0.029, 0.074)
    const runner =
      stage &&
      rails.find((c) => c.link === stage.id && c.shape.half[1] > 0.2 && c.at[2] * side > 0.1)
    if (runner) {
      const [tx, ty, tz] = runner.at
      const [dx, dy, dz] = runner.shape.half
      const sliding = parts.get(runner.link)!
      const offset = tz + side * (dz + 0.007)
      belt(sliding, m, [tx, ty - dy + 0.028, offset], [tx, ty + dy - 0.026, offset], Z, 0.013)
      // Leave the lower pair of bearings engaged even at full extension.
      const shoe = ty - dy - Math.max(0, ty - dy + stage.max - top) - 0.012
      const extent = ty - dy + 0.08 - shoe
      sliding.box(
        m.trim,
        [(x + tx) / 2, shoe + extent / 2, offset],
        [Math.abs(x - tx) + 0.031, extent, 0.006],
      )
      for (const h of [shoe + 0.012, ty - dy + 0.052])
        sliding.cylinder(m.steel, [tx - dx, h, offset], 0.013, 0.016, Z, 10)
    }
    const railLink = runner ?? rail
    const [gx, , gz] = railLink.at
    const arm = rails.find(
      (c) =>
        c.link === lift.id &&
        c.at[2] * side > 0.1 &&
        Math.max(c.shape.half[0], c.shape.half[1]) > 0.06,
    )
    if (arm) {
      const [ax, ay, az] = arm.at
      const tx = ax - arm.shape.half[0] + 0.021
      const offset = gz + side * (railLink.shape.half[2] + 0.016)
      const low = ay - Math.min(0.158, ay + lift.min - 0.048)
      carrier.box(m.trim, [gx, (low + ay) / 2, offset], [0.058, ay - low + 0.066, 0.008], 0.003)
      carrier.beam(m.graphite, [gx, ay, offset], [tx, ay, az], 0.038)
      carrier.beam(m.graphite, [gx, low, offset], [tx + 0.049, ay, az], 0.019)
      for (const h of [low, ay]) {
        carrier.cylinder(m.steel, [gx, h, offset], 0.018, 0.016, Z)
        carrier.cylinder(m.black, [gx, h, offset], 0.006, 0.019, Z, 6)
      }
      // A retractable scoop runs through bearing blocks on a short,
      // upright carriage, with the entire intake sliding underneath it.
      if (arm.shape.half[1] > arm.shape.half[0]) {
        const at = ax + arm.shape.half[0]
        for (const s of sides) {
          carrier.box(m.aluminum, [at, ay + s * 0.039, az - side * 0.01], [0.074, 0.014, 0.059])
          carrier.cylinder(m.steel, [at, ay + s * 0.039, az + side * 0.022], 0.006, 0.008, Z, 6)
        }
      }
      // The end of a telescoping fork can travel past the end of the
      // supporting rail. Put an overlapping slide on its inboard face.
      const slider = spec.joints.find(
        (j) => j.parent === lift.id && j.type === 'prismatic' && j.axis[0] > 0.99,
      )
      const inner =
        slider &&
        rails.find((c) => c.link === slider.id && c.at[2] * side > 0.1 && c.shape.half[0] > 0.064)
      if (inner && slider) {
        const [, iy, iz] = inner.at
        const end = ax + arm.shape.half[0]
        const reach = inner.at[0] - inner.shape.half[0] + slider.origin[0] + slider.max
        const overlap = Math.max(0.081, reach - end + 0.09)
        const height = Math.max(ay + arm.shape.half[1], iy + inner.shape.half[1]) + 0.006
        carrier.box(m.aluminum, [end - 0.033, ay, (az + iz) / 2], [0.066, 0.032, Math.abs(az - iz)])
        carrier.box(
          m.trim,
          [end - 0.037, height, (az + iz) / 2],
          [0.084, 0.009, Math.abs(az - iz) + 0.024],
        )
        const extension = parts.get(inner.link)!
        extension.box(
          m.slide,
          [inner.at[0] - inner.shape.half[0] - overlap / 2 + 0.026, iy, iz],
          [overlap, 0.018, 0.015],
        )
        for (const k of [0.014, 0.063])
          carrier.cylinder(m.steel, [end - k, height + 0.005, az], 0.004, 0.004, Y, 6)
      }
    }
    base.cable(
      m.black,
      [rear, 0.168, z],
      [rear + 0.03, 0.392, z],
      [x - 0.038, 0.286, z],
      [x, from[1], z - side * 0.078],
      0.005,
    )
  }
  return true
}

function hinge(
  j: Joint,
  parts: Map<string, Parts>,
  m: Stock,
  rails: Beam[],
  spec: RobotSpec,
  model: Fabrication,
) {
  const pivot = parts.get(j.id)!
  const parent = parts.get(j.parent ?? 'base')!.at(j.origin)
  const span = Math.max(
    0,
    ...rails.filter((c) => c.link === j.id).map((c) => Math.abs(c.at[2]) + c.shape.half[2]),
  )
  if (Math.abs(j.axis[1]) > 0.99) {
    const r = Math.min(spec.half * 0.67, Math.max(0.11, span * 0.78))
    parent.cylinder(m.graphite, origin, r, 0.026, Y, 40)
    pivot.cylinder(m.aluminum, [0, 0.019, 0], r * 0.95, 0.013, Y, 40)
    pivot.cylinder(m.trim, [0, 0.028, 0], r * 0.86, 0.01, Y, 40)
    for (let i = 0; i < 16; i++)
      pivot
        .at(origin, turn(Y, (i * Math.PI) / 8))
        .cylinder(m.steel, [r * 0.91, 0.028, 0], 0.005, 0.006, Y, 6)
    return
  }
  if (Math.abs(j.axis[2]) < 0.99) {
    gear(pivot, m, origin, j.axis, 0.045)
    return
  }
  // Two short trunnions leave the throat open. A through axle here would
  // bisect a ball held between the two banks of wheels.
  const pinion = model.frame()
  const offset = 0.069
  for (const s of sides) {
    const side: Vec3 = [0, 0, s]
    const z = s * Math.max(0.055, span - 0.009)
    parent.cylinder(m.graphite, [0, 0, z + s * 0.022], 0.035, 0.048, Z, 18)
    pivot.cylinder(m.steel, [0, 0, z + s * 0.032], 0.016, 0.064, Z, 12)
    const center: Vec3 = [0, 0, z + s * 0.052]
    gear(pivot, m, center, side, 0.049, 22)
    // At zero angle the pinion's tooth faces a valley on the output.
    gear(pinion.at(center, turn(side, Math.PI / 22)), m, origin, side, 0.024, 11)
    parent.box(m.trim, [-0.036, 0, z + s * 0.04], [0.119, 0.048, 0.006], 0.003)
    motor(parent, m, [-offset, 0, z + s * 0.057], side, 0.023, 0.048)
  }
  const at: Vec3 = [j.origin[0] - offset, j.origin[1], j.origin[2]]
  return { bone: pinion.bone, driven: pivot.bone, parent: parent.bone, at }
}

export function mechanisms(
  spec: RobotSpec,
  parts: Map<string, Parts>,
  m: Stock,
  model: Fabrication,
) {
  const bumper = bumperBox(spec)
  const solids = spec.colliders.filter((c) => c !== bumper && !skirt(spec, c))
  const rails = solids.filter(straight)
  // Named contact stock follows the exact solid in link coordinates. Merge
  // equal surfaces on a moving part so each finish needs just one draw.
  const stock = new Map<string, { bone: number; surface: MaterialId; plates: T.BufferGeometry[] }>()
  function panel(c: LinkCollider, bone: number, surface: MaterialId) {
    const key = bone + '/' + surface
    let group = stock.get(key)
    if (!group) stock.set(key, (group = { bone, surface, plates: [] }))
    const g = geometryOf(c.shape)
    if (c.rotation) g.applyQuaternion(new T.Quaternion(...c.rotation))
    g.translate(...c.at)
    group.plates.push(g.index ? g.toNonIndexed() : g)
  }
  const machined = mandrels(spec, parts, m)
  const casters: { bone: number; link: number; at: Vec3; r: number }[] = []
  for (const c of solids) {
    if (machined.has(c)) continue
    const link = parts.get(c.link)!
    if (c.surface && !fabricated(c)) {
      panel(c, link.bone, c.surface)
      continue
    }
    // A wheel at the foot of a downward jack keeps its contact height and
    // can roll along the step even with the drive wheels off the ground.
    if (
      c.shape.type === 'cylinder' &&
      (!c.surface || c.surface === 'rubber' || c.surface === 'tread') &&
      c.rotation &&
      Math.abs(c.at[1] - c.shape.radius) < 0.005 &&
      Math.abs(new T.Vector3(0, 1, 0).applyQuaternion(new T.Quaternion(...c.rotation)).z) > 0.999 &&
      spec.joints.some((j) => j.id === c.link && j.type === 'prismatic' && j.axis[1] < -0.99)
    ) {
      const wheel = model.frame()
      hardware(wheel, m, { ...c, at: origin }, false)
      casters.push({ bone: wheel.bone, link: link.bone, at: c.at, r: c.shape.radius })
    } else hardware(link, m, wheelClearance(c, spec), false)
  }
  for (const c of spec.shell ?? []) {
    const part = parts.get(c.link)!
    const thin =
      c.shape.type === 'box' &&
      Math.min(...c.shape.half) < 0.008 &&
      Math.max(...c.shape.half) > 0.065
    if (c.surface ? !fabricated(c) : thin) panel(c, part.bone, c.surface ?? 'polycarbonate')
    else hardware(part, m, c, true)
  }
  if (!elevator(spec, parts, m, rails)) {
    const base = parts.get('base')!
    const upper = rails.find(
      (c) =>
        c.link === 'base' && c.at[1] > 0.28 && c.shape.half[0] > 0.09 && Math.abs(c.at[2]) > 0.23,
    )
    if (upper) {
      const [x, y, z] = upper.at
      const top = y + upper.shape.half[1]
      const front = x + upper.shape.half[0] - 0.04
      camera(base, m, [front, top + 0.034, z])
      beacon(base, m, [front, top, -z])
      for (const s of sides) {
        const out = s * (Math.abs(z) + 0.011)
        base.beam(m.trim, [front, top - 0.01, out], [front + 0.045, top - 0.086, out], 0.022, 0.006)
        base.box(m.trim, [x, top - 0.025, out], [2 * upper.shape.half[0] - 0.036, 0.014, 0.005])
        for (const t of sides)
          base.cylinder(
            m.steel,
            [x + t * (upper.shape.half[0] - 0.035), top - 0.026, out],
            0.004,
            0.009,
            Z,
            6,
          )
      }
    } else {
      const x = -(spec.halfLength ?? spec.half) + 0.14
      base.box(m.graphite, [x, 0.186, 0], [0.031, 0.049, 0.29])
      camera(base, m, [x, 0.244, -0.091])
      beacon(base, m, [x, 0.21, 0.093])
    }
  }
  const pinions = spec.joints
    .filter((j) => j.type === 'revolute')
    .map((j) => hinge(j, parts, m, rails, spec, model))
    .filter((p) => p !== undefined)
  const panels = Array.from(stock.values(), ({ bone, surface, plates }) => ({
    bone,
    surface,
    geometry: mergeGeometries(plates),
  }))
  return { pinions, panels, casters }
}
