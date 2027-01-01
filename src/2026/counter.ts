// FIRST 2026 GE-26300 and GE-26400, with the outer deflectors removed
// per Team Update 15. Work in the drawing's inches in this module only.
// Coordinates are Blue-local. Red rotates the entire assembly about Y.
import { materials, type MaterialId } from '../../shared/materials'
import { cos, sin, turn, type FieldRoller, type Vec3 } from '../../shared/physics/rigid'
import { center, halfHub, hub, inch } from './measurements'
import { box, plate, rod, type Assembly } from './stock'

export const counterNeck = 11.664689 * inch
const angle = (21 * Math.PI) / 180
const c = cos(angle),
  a = sin(angle)
const frame = turn([0, 0, 1], -angle)
const normal: Vec3 = [a, c, 0]
const axis: Vec3 = [0, 0, 1]
const x0 = 12.123300831,
  y0 = 34.506866026
export const lanes = [
  { z: [12.1315, 19.463], beam: [12.5827, 20.6438], h: 1.33 },
  { z: [1.6, 8.9315], beam: [2.0512, 8.8003], h: 1.33 },
  { z: [-8.9315, -1.6], beam: [-8.4803, -1.7312], h: 1.33 },
  { z: [-19.463, -12.1315], beam: [-20.6438, -12.5827], h: 5.17 },
] as const
export const beamS = 4.125
const point = (x: number, y: number, z: number): Vec3 => [
  hub + x * inch,
  y * inch,
  center + z * inch,
]
// s increases downhill. h is normal to the running surface.
export const deckPoint = (s: number, h: number, z: number): Vec3 =>
  point(x0 + c * s + a * h, y0 - a * s + c * h, z)
export function deckIn([x, y, z]: Vec3): Vec3 {
  const u = (x - hub) / inch - x0,
    v = y / inch - y0
  return [c * u - a * v, a * u + c * v, (z - center) / inch]
}

export type CounterSettings = {
  drumDuty?: number
  wheelDuty?: number
  drumGrip?: number
  /** Tire pair only. Exposed spacers use their own material. */
  wheelGrip?: number
  wheelStiffness?: number
  drumStiffness?: number
  limit?: number
  rotorInertia?: number
}

// One CIM on the drum, another on eight geared shafts. Neither voltage,
// motor current limit nor grip is an identified field setpoint.
const speed = (5310 * 2 * Math.PI) / 60
const torque = 2.425
const black = 0x20252e
export function poweredReturn(assembly: Assembly, settings: CounterSettings = {}) {
  const { parts, detail } = assembly
  const rollers: FieldRoller[] = []
  assembly.rollers = rollers
  const panel = (
    s1: number,
    s2: number,
    h1: number,
    h2: number,
    z1: number,
    z2: number,
    surface: MaterialId,
  ) =>
    box(
      deckPoint((s1 + s2) / 2, (h1 + h2) / 2, (z1 + z2) / 2),
      [(s2 - s1) * inch, (h2 - h1) * inch, (z2 - z1) * inch],
      surface,
      undefined,
      frame,
    )
  const plateAt = (
    x1: number,
    x2: number,
    y1: number,
    y2: number,
    z1: number,
    z2: number,
    surface: MaterialId,
  ) =>
    box(
      point((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2),
      [(x2 - x1) * inch, (y2 - y1) * inch, (z2 - z1) * inch],
      surface,
    )

  // The shelf ends 0.126 in above a short lip. Join their top edges
  // in one convex running surface. Separate colliders let a speculative
  // contact hit the buried front corner of the lip through the shelf.
  // The physical face of the housing still reaches x = 23.5 in.
  const deck = plate(
    [
      point(-23.5, 27.6, -23.5),
      point(-23.5, 29.6, -23.5),
      deckPoint(-33.541, 0, -23.5),
      deckPoint(11.875, 0, -23.5),
      point(23.5, 30.125, -23.5),
      point(23.5, 27.6, -23.5),
    ],
    [0, 0, 2 * halfHub],
    'thinHdpe',
  )
  parts.push(
    {
      ...box([hub, 13.8 * inch, center], [2 * halfHub, 27.6 * inch, 2 * halfHub], 'hdpe'),
      hidden: true,
    },
    plateAt(-23.5, -23.26378, 29.6, 49.875, -23.5, 23.5, 'polycarbonate'),
    plateAt(23.26378, 23.5, 39, 49.875, -23.5, 23.5, 'polycarbonate'),
    { ...deck, hidden: true },
    panel(-2.75, 6.875, 6.5, 6.625, -20.75, 20.75, 'aluminum'),
    panel(-2.75, -2.625, 6.5, 10.5, -19.75, 19.75, 'aluminum'),
  )
  detail.push(
    box([hub, 14.8 * inch, center], [2 * halfHub, 29.6 * inch, 2 * halfHub], 'hdpe', black),
    plateAt(23.26378, 23.5, 29.6, 30.125, -23.5, 23.5, 'hdpe'),
    panel(-33.541, -6.875, -0.25, 0, -22, 22, 'hdpe'),
    panel(-6.625, 6.875, -0.125, 0, -20.75, 20.75, 'aluminum'),
    panel(7.125, 11.875, -0.25, 0, -21.26378, 21.26378, 'hdpe'),
  )
  for (const sign of [-1, 1]) {
    const span = (lo: number, hi: number): [number, number] => (sign > 0 ? [lo, hi] : [-hi, -lo])
    parts.push(
      plateAt(-23.5, 23.5, 29.6, 49.875, ...span(23.26378, 23.5), 'polycarbonate'),
      plateAt(23.26378, 23.5, 30.125, 39, ...span(21.51378, 23.5), 'polycarbonate'),
      // GE-26303/13. Bent ⅛ inch aluminium risers follow the 5° roof.
      // The light bar shields the back of the fold. Approximate the exposed
      // ¼ inch bend with two facets and omit the mounting tabs at the ends.
      plate(
        [
          point(-16.01378, 50.125, sign * 13.5),
          point(17.98622, 50.125, sign * 13.5),
          point(17.98622, 55.99352, sign * 13.5),
          point(-16.01378, 58.96813, sign * 13.5),
        ],
        [0, 0, sign * 0.125 * inch],
        'aluminum',
      ),
      plate(
        [
          point(-16.01378, 50.125, sign * 13.5),
          point(-16.01378, 49.94822, sign * 13.57322),
          point(-16.01378, 49.875, sign * 13.75),
          point(-16.01378, 49.875, sign * 14.75),
          point(-16.01378, 50, sign * 14.75),
          point(-16.01378, 50.125, sign * 13.625),
        ],
        [34 * inch, 0, 0],
        'aluminum',
      ),
      panel(-6.625, 6.875, 0, 6.5, ...span(20.75, 20.875), 'aluminum'),
      panel(-6.677, -2, 1.75, 4.25, ...span(19.25, 19.375), 'aluminum'),
      plate(
        [
          deckPoint(-10.463388, 1.75, sign * 23.036612),
          deckPoint(-10.463388, 4.25, sign * 23.036612),
          deckPoint(-6.676777, 4.25, sign * 19.25),
          deckPoint(-6.676777, 1.75, sign * 19.25),
        ],
        [0, 0, sign * 0.125 * inch],
        'aluminum',
      ),
    )
  }
  // GE-26331. Short wings continue outboard of the two risers.
  for (const [z, run] of [
    [13, 10.75],
    [21, 4.75],
  ]) {
    const t = run / 10.75
    const u = 13.318818 + 2.265455 * t,
      v = 45.294972 + 10.508578 * t
    parts.push(
      plateAt(-14.51378, -14.26378, 44.940945, 44.940945 + run, -z, z, 'hdpe'),
      plate(
        [
          point(13.318818, 45.294972, -z),
          point(13.318818, 45.294972, z),
          point(u, v, z),
          point(u, v, -z),
        ],
        [0.25 * inch, 0, 0],
        'hdpe',
      ),
    )
  }
  // GE-26404. The short nose admits the ball before the lane sides
  // reach floor and ceiling. A radius is approximated by a chamfer.
  for (const mid of [-10.5315, 0, 10.5315])
    for (const sign of [-1, 1]) {
      const z = mid + sign * 1.625
      const side = [
        [1.375, 1.25],
        [1.875, 0.75],
        [2.625, 0.75],
        [3.125, 0],
        [6.875, 0],
        [6.875, 6.5],
        [3.125, 6.5],
        [2.625, 5.75],
        [1.875, 5.75],
        [1.375, 5.25],
      ]
      parts.push(
        plate(
          side.map(([s, h]) => deckPoint(s, h, z)),
          [0, 0, -sign * 0.125 * inch],
          'aluminum',
        ),
      )
    }

  // A continuous 36 in polycarbonate tube on one shaft.
  const tube = 1.25 * inch,
    drumZ = -0.033464567
  rollers.push({
    id: 'drum',
    at: deckPoint(-4.425, 6.75, drumZ),
    axis,
    radius: tube,
    width: 36 * inch,
    wheels: [0],
    stiffness: settings.drumStiffness ?? 35000,
    friction: settings.drumGrip ?? 0.85,
    speed: ((speed * 12) / 40) * tube,
    duty: settings.drumDuty ?? 1,
    surface: 'polycarbonate',
  })
  // A reduced hard core leaves room for the compliant surface.
  parts.push({
    ...rod(
      deckPoint(-4.425, 6.75, drumZ - 20.625),
      deckPoint(-4.425, 6.75, drumZ + 20.625),
      0.55 * inch,
      'hdpe',
    ),
    coreOf: 'drum',
  })
  // GE-26400 items 8 and 33. Three 1-inch hex spacers and one half-inch
  // spacer fill h = 1.38–4.88 on the fast shaft. They turn at wheel RPM.
  // Acetal is an estimate. The drawing specifies the bore and stack.
  const sleeve = 0.4375 * inch
  const wheel = { radius: inch, width: inch }
  const spacer = {
    radius: sleeve,
    width: 3.5 * inch,
    crown: 0,
    stiffness: materials.acetal.skin.stiffness,
    friction: materials.fuel.material.friction * materials.acetal.surface.friction,
    surface: 'acetal' as const,
  }
  for (const [i, lane] of lanes.entries()) {
    for (const [side, z] of lane.z.entries()) {
      const gain = side === 0 ? 16 / 80 : 16 / 48
      const wheels = side === 0 ? [2.63, 3.63] : [0.88, 5.38, 3.13]
      const dir = side === 0 ? 1 : -1
      const id = 'lane-' + (i + 1) + (side === 0 ? '-slow' : '-fast')
      rollers.push({
        id,
        at: deckPoint(0, 3.13, z),
        axis: [dir * a, dir * c, 0],
        radius: inch,
        width: side === 0 ? inch : spacer.width,
        ...(side === 1 && { treads: [wheel, wheel, spacer] }),
        crown: 0.01746 * inch,
        wheels: wheels.map((h) => (h - 3.13) * inch * dir),
        stiffness: settings.wheelStiffness ?? 18000,
        friction: settings.wheelGrip ?? 0.65,
        speed: speed * gain * inch,
        duty: settings.wheelDuty ?? 1,
        surface: 'hardWheel',
      })
      // Under the exposed fast stack, let the foam press the spacer
      // down to the rounded shaft envelope (GE-26406/15/16, R6.875 mm).
      const bottom = deckPoint(0, 0.13, z)
      const top = deckPoint(0, 6.38, z)
      const core =
        side === 0 ? rod(bottom, top, sleeve, 'acetal') : rod(bottom, top, 0.006875, 'aluminum')
      parts.push({ ...core, coreOf: id })
      if (side === 1) {
        // The wheels shield the two short end collars.
        detail.push(
          rod(bottom, deckPoint(0, 0.38, z), sleeve, 'acetal'),
          rod(deckPoint(0, 5.88, z), top, sleeve, 'acetal'),
        )
      }
    }
    const [low, high] = lane.beam
    const eye = i === 3 ? high : low
    const d = i === 3 ? -1 : 1
    const target = i === 3 ? low : high
    detail.push(
      rod(
        deckPoint(beamS, lane.h + d * 0.5, target),
        deckPoint(beamS, lane.h + d * 0.5, target + 0.1 * d),
        0.7 * inch,
        'aluminum',
      ),
    )
    detail.push(
      rod(
        deckPoint(beamS, lane.h, eye - 0.425 * d),
        deckPoint(beamS, lane.h, eye),
        0.35 * inch,
        'abs',
        black,
      ),
    )
  }
  const cim = {
    freeSpeed: speed,
    stall: torque,
    limit: settings.limit ?? torque,
    brake: 0,
    inertia: settings.rotorInertia ?? 0.000055,
  }
  // Tube inertia for the 36 x 2.5 x 0.125 in PC annulus. Rotor,
  // gear and wheel inertias are estimates in the local shaft frames.
  const bore = 1.125 * inch
  const mass = Math.PI * (tube ** 2 - bore ** 2) * 36 * inch * 1200
  assembly.rollerDrives = [
    {
      ...cim,
      shafts: [{ roller: 'drum', ratio: 12 / 40, inertia: (mass * (tube ** 2 + bore ** 2)) / 2 }],
    },
    {
      ...cim,
      shafts: rollers.slice(1).map((r) => ({
        roller: r.id,
        ratio: r.id.endsWith('-slow') ? 16 / 80 : 16 / 48,
        inertia: 0.00008,
      })),
    },
  ]
}
