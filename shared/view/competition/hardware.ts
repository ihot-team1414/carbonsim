import * as T from 'three'
import { materials, type MaterialId } from '../../materials'
import type { RobotSpec, Vec3 } from '../../robot'
import { along, origin, sides, turn, vector, X, Y, Z, type Finish, type Parts } from './fabrication'

export function finishes(spec: RobotSpec) {
  // The opaque batch stores the library's finish per vertex. Avoid generating
  // a texture tile and material for each wire colour just to read its values.
  function stock(id: MaterialId, rgb = materials[id].color): Finish {
    const { metalness, roughness } = materials[id]
    return { rgb, metalness, roughness }
  }

  const cascade = spec.joints.some(
    (j) =>
      j.follows && j.follows.ratio < 1 && !j.parent && j.type === 'prismatic' && j.axis[1] > 0.9,
  )
  const fingers = spec.joints.some(
    (j) => j.type === 'prismatic' && Math.abs(j.axis[2]) > 0.9 && j.max - j.min < 0.04,
  )
  const horizontal = spec.rollers.some((r) => r.wheels.length > 4)
  const shooter = spec.rollers.some((r) => r.speed > 7)
  const accent = fingers
    ? 0x26bda6
    : cascade
      ? 0xf1a525
      : horizontal
        ? 0xf06431
        : shooter
          ? 0x468cdb
          : 0x21ad9d
  return {
    aluminum: stock('aluminum'),
    steel: stock('steel'),
    slide: stock('uhmw'),
    acetal: stock('acetal'),
    black: stock('printed', 0x191b20),
    rubber: stock('rubber'),
    tread: stock('tread'),
    gray: stock('abs', 0x343940),
    white: stock('abs', 0xf1f1ea),
    trim: { ...stock('abs', accent), metalness: 0.24, roughness: 0.34 },
    graphite: { ...stock('aluminum', 0x414956), metalness: 0.56, roughness: 0.41 },
    bronze: stock('aluminum', 0xe7b467),
    green: stock('compliantWheel', 0x49ba65),
    shooter: stock('flywheel', horizontal ? 0x62b4cf : 0xff9841),
    hard: stock('hardWheel'),
    lead: stock('vinyl', 0xd94127),
    signal: stock('vinyl', 0xeac658),
    lamp: { ...stock('abs', 0xff9a10), glow: 1 },
    led: { ...stock('abs', 0x47e9b5), glow: 0.87 },
    lens: { ...stock('abs', 0x132438), roughness: 0.13, metalness: 0.5 },
  }
}
export type Stock = ReturnType<typeof finishes>

/** All round hardware is built along local Y, from its mounting face up. */
export function motor(p: Parts, m: Stock, at: Vec3, axis: Vec3, r = 0.029, height = 0.078) {
  const can = p.at(at, along(axis))
  can.cylinder(m.graphite, [0, height * 0.48, 0], r, height * 0.96, Y, 16)
  can.cylinder(m.aluminum, [0, height * 0.09, 0], r * 1.03, height * 0.12, Y, 16)
  can.cylinder(m.aluminum, [0, height * 0.82, 0], r * 1.03, height * 0.083, Y, 16)
  can.cylinder(m.black, [0, height * 0.96, 0], r * 0.94, height * 0.08)
  can.box(m.black, [r * 0.45, height + 0.003, 0], [r * 0.69, 0.012, r * 0.97])
  can.box(m.led, [r * 0.45, height + 0.0095, 0], [0.006, 0.002, 0.004])
  can.box(m.trim, [0, height * 0.49, r * 0.987], [r * 0.49, height * 0.38, 0.001])
}

export function gear(p: Parts, m: Stock, at: Vec3, axis: Vec3, r: number, teeth = 20) {
  const gear = p.at(at, along(axis))
  const shape = new T.Shape()
  for (let i = 0; i < teeth * 4; i++) {
    const a = (i * Math.PI * 0.5) / teeth
    const d = i % 4 < 2 ? r : r * 0.88
    if (i === 0) shape.moveTo(d, 0)
    else shape.lineTo(Math.cos(a) * d, Math.sin(a) * d)
  }
  shape.closePath()
  gear.at(origin, turn(X, -Math.PI / 2)).plate(m.bronze, shape, 0.009)
  gear.cylinder(m.graphite, origin, r * 0.68, 0.01)
  for (let i = 0; i < 3; i++)
    gear.at(origin, turn(Y, (i * Math.PI) / 3)).box(m.bronze, origin, [r * 1.44, 0.011, 0.006])
  gear.cylinder(m.steel, origin, r * 0.34, 0.014)
  gear.cylinder(m.black, origin, r * 0.2, 0.017, Y, 6)
}

export function belt(p: Parts, m: Stock, a: Vec3, b: Vec3, axis: Vec3, radius: number) {
  const tangent = vector(axis)
    .cross(vector(b).sub(vector(a)))
    .setLength(radius)
  if (!tangent.lengthSq()) return
  for (const end of [a, b]) {
    p.cylinder(m.rubber, end, radius + 0.001, 0.012, axis)
    p.cylinder(m.aluminum, end, radius * 0.84, 0.014, axis)
    p.cylinder(m.black, end, radius * 0.42, 0.017, axis, 6)
  }
  for (const s of sides) {
    const start = vector(a).addScaledVector(tangent, s)
    const delta = vector(b).sub(vector(a))
    const basis = new T.Matrix4().makeBasis(
      delta.clone().normalize(),
      tangent.clone().normalize(),
      vector(axis),
    )
    const mid = start.addScaledVector(delta, 0.5)
    p.at(mid.toArray(), new T.Quaternion().setFromRotationMatrix(basis)).box(m.rubber, origin, [
      delta.length(),
      0.003,
      0.011,
    ])
  }
}

export function camera(p: Parts, m: Stock, at: Vec3) {
  const body = p.at(at, turn(Z, -0.16))
  body.box(m.graphite, [0, -0.025, 0], [0.04, 0.024, 0.038])
  body.box(m.black, origin, [0.048, 0.041, 0.064], 0.004)
  body.cylinder(m.aluminum, [0.024, 0, 0], 0.016, 0.009, X, 16)
  body.cylinder(m.black, [0.03, 0, 0], 0.014, 0.01, X, 16)
  body.cylinder(m.lens, [0.035, 0, 0], 0.0115, 0.001, X, 16)
  body.cylinder(m.led, [0.024, 0, 0.024], 0.0025, 0.002, X, 6)
}

export function beacon(p: Parts, m: Stock, at: Vec3) {
  const mount = p.at(at)
  mount.box(m.black, [0, 0.005, 0], [0.048, 0.01, 0.046])
  mount.cylinder(m.aluminum, [0, 0.012, 0], 0.019, 0.006)
  mount.add(m.lamp, new T.CylinderGeometry(0.013, 0.018, 0.032, 12), [0, 0.031, 0])
  mount.cylinder(m.signal, [0, 0.047, 0], 0.013, 0.002)
}
