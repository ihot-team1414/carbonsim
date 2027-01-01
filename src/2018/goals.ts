import type { Alliance, Detail } from '../../shared/game'
import { cos, sin, type FieldJointSpec, type Vec3 } from '../../shared/physics/rigid'
import {
  center,
  fenceHalfX,
  fenceHalfZ,
  fenceHeight,
  forward,
  fromWall,
  inch,
  mid,
  outrigger,
  platformDepth,
  platformHalf,
  platformHeight,
  ramp,
  rim,
  rungD,
  rungRadius,
  rungTop,
  scaleEdge,
  scaleHeight,
  sides,
  signs,
  switchEdge,
  switchHeight,
  switchX,
  towerFace,
  trayHalfX,
  trayHalfZ,
} from './dimensions'
import {
  barX,
  barZ,
  box,
  brace,
  chalk,
  gold,
  graphite,
  lit,
  paint,
  type Parts,
  tube,
} from './parts'

export const beamIds = ['blue', 'scale', 'red'] as const
export type BeamId = (typeof beamIds)[number]
export function geometry(id: BeamId) {
  const high = id === 'scale'
  return {
    id,
    x: high ? mid : fromWall(id, switchX),
    y: high ? scaleHeight : switchHeight,
    radius: high ? scaleEdge : switchEdge,
    travel: inch * (high ? 12 : 6),
    threshold: inch * (high ? 4 : 3),
  }
}

// The bare arm: inertia about its shaft (kg m²), damper (N m s/rad), rebound off
// its stops, and a mass centre far enough below the shaft to level it again.
// See docs/kickoff/observations/2018.md.
const arms = {
  scale: { mass: 80, low: 0.115, inertia: 170, damping: 30, restitution: 0.79 },
  switch: { mass: 55, low: 0.158, inertia: 85, damping: 35, restitution: 0.36 },
}
// GE-18013/14 shaft centre 2.5 in below the top of the 12 in arm, with
// the basket floor about 2 in above the bottom rail (GE-18007/21).
const shaft = 7.5 * inch

function swing(id: BeamId): FieldJointSpec {
  const { low, ...arm } = arms[id === 'scale' ? id : 'switch']
  const { x, y, radius, travel } = geometry(id)
  // The edge drops r sin(θ) − h(1 − cos(θ)). Starting at the small-angle
  // estimate, three Newton steps with the replay-safe trig reach the stop.
  let stop = travel / radius
  for (let i = 0; i < 3; i++) {
    const s = sin(stop)
    const c = cos(stop)
    stop += (travel - radius * s + shaft * (1 - c)) / (radius * c - shaft * s)
  }
  return {
    ...arm,
    type: 'hinge',
    axis: [1, 0, 0],
    pivot: [x, y + shaft, center],
    center: [0, shaft - low, 0],
    min: -stop,
    max: stop,
  }
}

function beam(field: Parts, id: BeamId) {
  const { x, y, radius } = geometry(id)
  const span = radius - 2 * trayHalfZ
  const parts: Detail[] = [box('polycarbonate', [0, 0.162, 0], 0.338, 0.29, 2 * span)]
  const trim: Detail[] = []
  for (const s of signs) {
    const z = s * (radius - trayHalfZ)
    const light = id + s
    const lamp = (p: Detail, suffix = '') =>
      trim.push({ ...p, light: light + suffix, color: lit[s > 0 ? 'blue' : 'red'] })
    parts.push(
      box('hdpe', [0, -0.031, z], 2 * trayHalfX, 0.062, 2 * trayHalfZ, 0x2a2a32),
      box('polycarbonate', [0, 0.1905, s * (span + 0.006)], 2 * trayHalfX, 0.381, 0.012),
      box('polycarbonate', [0, rim / 2, s * (radius - 0.006)], 2 * trayHalfX, rim, 0.012),
    )
    lamp(box('printed', [0, 0.064, s * radius], 2 * trayHalfX - 0.174, 0.045, 0.015), '0')
    lamp(box('printed', [0, 0.358, s * span], 2 * trayHalfX - 0.174, 0.044, 0.015), '2')
    lamp(box('printed', [0, 0.0008, s * (radius - 0.05)], 2 * trayHalfX - 0.07, 0.0015, 0.06))
    trim.push(box('aluminum', [0, -0.038, s * radius], 2 * trayHalfX, 0.045, 0.018))
    for (const side of signs) {
      parts.push(
        box('polycarbonate', [side * (trayHalfX - 0.006), rim / 2, z], 0.012, rim, 2 * trayHalfZ),
      )
      lamp(
        box('printed', [side * trayHalfX, 0.064, z], 0.015, 0.045, 2 * trayHalfZ - 0.182),
        side === s ? '1' : '3',
      )
      // Table 3-1. The four corners stay the opposite color during Force.
      for (const end of signs) {
        const inside = end < 0
        const endZ = s * (inside ? span : radius)
        lamp(
          box(
            'printed',
            [side * (trayHalfX - 0.0435), inside ? 0.358 : 0.064, endZ],
            0.087,
            0.044,
            0.015,
          ),
          'Corner',
        )
        lamp(
          box('printed', [side * trayHalfX, 0.064, endZ - s * end * 0.0455], 0.015, 0.045, 0.091),
          'Corner',
        )
      }
      lamp(
        box('printed', [side * (trayHalfX - 0.05), 0.0008, z], 0.06, 0.0015, 2 * trayHalfZ - 0.162),
      )
      trim.push(
        box('aluminum', [side * trayHalfX, -0.038, z], 0.018, 0.045, 2 * trayHalfZ),
        box('steel', [side * (trayHalfX - 0.012), 0.138, s * span], 0.028, 0.46, 0.026),
      )
      for (const bolt of [-0.35, 0, 0.35]) {
        trim.push(
          tube(
            'steel',
            [side * (trayHalfX + 0.012), -0.033, z + bolt],
            0.009,
            0.01,
            barX,
            graphite,
          ),
        )
      }
    }
    for (const end of signs) {
      const tone = id === 'scale' ? 0x7037bc : 0xaebed3
      const railX = end * 0.148
      for (const h of [0.036, 0.289]) {
        trim.push(box('printed', [railX, h, (s * span) / 2], 0.042, 0.04, span, tone))
      }
      const bays = id === 'scale' ? 6 : 4
      for (let n = 0; n < bays; n++) {
        const up = n % 2 === 0
        trim.push(
          brace(
            railX,
            up ? 0.036 : 0.289,
            (s * span * n) / bays,
            up ? 0.289 : 0.036,
            (s * span * (n + 1)) / bays,
            0.032,
            tone,
          ),
        )
      }
      trim.push(box('aluminum', [railX, 0.162, s * (span - 0.021)], 0.045, 0.295, 0.042))
    }
  }
  field.assembly(id, [x, y, center], parts, trim, undefined, swing(id))
}

function fence(field: Parts, side: Alliance) {
  const x = fromWall(side, switchX)
  const h = fenceHeight
  const parts: Detail[] = [],
    trim: Detail[] = []
  for (const s of signs) {
    parts.push(
      box('polycarbonate', [s * (fenceHalfX - 0.012), h / 2, 0], 0.024, h, 2 * fenceHalfZ),
      box('polycarbonate', [0, h / 2, s * (fenceHalfZ - 0.012)], 2 * fenceHalfX, h, 0.024),
    )
    for (const y of [0.02, h - 0.02]) {
      trim.push(
        box('aluminum', [s * (fenceHalfX - 0.02), y, 0], 0.043, 0.04, 2 * fenceHalfZ),
        box('aluminum', [0, y, s * (fenceHalfZ - 0.02)], 2 * fenceHalfX - 0.08, 0.04, 0.043),
      )
    }
    for (let n = -4; n <= 4; n++) {
      const z = (n * (fenceHalfZ - 0.02)) / 4
      trim.push(box('aluminum', [s * (fenceHalfX - 0.02), h / 2, z], 0.041, h - 0.08, 0.037))
      for (const y of [0.062, h - 0.062])
        trim.push(tube('steel', [s * fenceHalfX, y, z], 0.008, 0.011, barX, graphite))
    }
    const face = -forward(side) * (fenceHalfX + 0.005)
    for (const offset of signs)
      trim.push(
        box(
          'gaffer',
          [face, h / 2, s * 51.875 * inch + offset * 3 * inch],
          0.007,
          0.388,
          2 * inch,
          chalk,
        ),
      )
    parts.push(box('aluminum', [s * 0.245, 0.217, 0], 0.07, 0.434, 0.125))
    trim.push(
      tube('steel', [s * 0.264, 0.369, 0], 0.066, 0.118, barX, graphite),
      tube('aluminum', [s * 0.321, 0.369, 0], 0.036, 0.02, barX),
      box('printed', [s * 0.32, 0.096, 0], 0.04, 0.192, 1.32, graphite),
    )
    for (let k = -4; k <= 4; k++)
      trim.push(box('printed', [s * 0.344, 0.096, k * 0.144], 0.01, 0.155, 0.131, paint[side]))
  }
  field.assembly(side + 'Fence', [x, 0, center], parts, trim)
}

function platform(field: Parts, side: Alliance) {
  // The bevels share an edge. Each ramp is a closed convex wedge. Cubes roll
  // or slide on exactly the slope sampled by the chassis suspension.
  const d = platformDepth + outrigger,
    a = platformHalf,
    h = platformHeight
  const p = (x: number, y: number, z: number): Vec3 => [-forward(side) * x, y, z]
  const wedge = (points: Vec3[]): Detail => ({
    shape: { type: 'hull', points },
    surface: 'hdpe',
    color: paint[side],
  })
  const parts = [
    box('hdpe', p(d - platformDepth / 2, h / 2, 0), platformDepth, h, 2 * a, paint[side]),
    wedge(signs.flatMap((s) => [p(d, 0, s * a), p(d, h, s * a), p(d + ramp, 0, s * (a + ramp))])),
  ]
  const trim: Detail[] = []
  for (const s of signs) {
    parts.push(
      wedge([
        p(0, h, s * a),
        p(d, h, s * a),
        p(d, 0, s * a),
        p(0, 0, s * a),
        p(0, 0, s * (a + ramp)),
        p(d + ramp, 0, s * (a + ramp)),
      ]),
    )
    trim.push(
      box(
        'printed',
        p(d - platformDepth / 2, h + 0.001, (s * a) / 2),
        platformDepth,
        0.002,
        0.008,
        graphite,
      ),
    )
    for (const dz of [0.058, 0.604, 0.71, 1.252]) {
      for (const dx of [d - 0.045, d - platformDepth + 0.06]) {
        trim.push(tube('steel', p(dx, h + 0.001, s * dz), 0.012, 0.003, [0, 0, 0, 1]))
      }
    }
    trim.push(
      box(
        'printed',
        p((d + ramp + outrigger) / 2, 0.002, s * (a + ramp + inch)),
        platformDepth + ramp,
        0.003,
        2 * inch,
        paint[side],
      ),
    )
  }
  trim.push(
    box(
      'printed',
      p(d + ramp + inch, 0.002, 0),
      2 * inch,
      0.003,
      2 * (a + ramp) + 4 * inch,
      paint[side],
    ),
  )
  field.assembly(side + 'Platform', [mid, 0, center], parts, trim)
}

function tower(field: Parts) {
  const structure: Detail[] = [box('polycarbonate', [0, 1.06, 0], 2 * towerFace, 2.12, 17 * inch)]
  const trim: Detail[] = [
    box('printed', [0, 2.028, 0], towerFace * 2 + 0.015, 0.226, 0.44, graphite),
    box('printed', [0, 0.96, 0], 2 * outrigger, 1.91, 0.4, 0x102d5b),
    box('steel', [0, 0.153, 0], 2 * outrigger, 0.306, 2 * platformHalf, graphite),
  ]
  for (const s of signs) {
    structure.push({
      surface: 'polycarbonate',
      shape: {
        type: 'hull',
        points: signs.flatMap((e) => [
          [e * outrigger, 0, s * 0.215] as Vec3,
          [e * outrigger, 1.308, s * 0.215] as Vec3,
          [e * outrigger, 0, s * (platformHalf + ramp)] as Vec3,
          [e * outrigger, 0.306, s * platformHalf] as Vec3,
        ]),
      },
    })
    for (const e of signs) {
      const x = e * (outrigger - 0.023)
      trim.push(
        {
          ...box(
            'printed',
            [e * (outrigger + 0.013), 0.055, s * 0.838],
            0.019,
            0.032,
            1.117,
            lit[s > 0 ? 'blue' : 'red'],
          ),
          light: 'scale' + s,
        },
        box('aluminum', [e * (towerFace - 0.024), 1.06, s * 0.186], 0.049, 2.12, 0.048),
        box('printed', [e * towerFace, 1.074, s * 0.186], 0.012, 1.72, 0.052, 0xf23a46),
        brace(x, 1.298, s * 0.217, 0.052, s * (platformHalf + ramp - 0.027), 0.044, 0xa3abba),
        brace(x, 0.29, s * 0.843, 0.958, s * 0.231, 0.063, 0x73b628),
        brace(x, 0.3, s * 0.218, 0.625, s * 0.48, 0.043, 0x5d9418),
      )
    }
    for (let k = 0; k < 5; k++) {
      const y = 0.408 + k * 0.301
      for (const e of signs)
        trim.push(
          brace(s * (towerFace - 0.009), y, e * 0.157, y + 0.301, -e * 0.157, 0.028, 0x1683e9),
        )
    }
    // Alternating shadow and highlights give the gold blocks their pixel edges.
    for (let row = 0; row < 2; row++) {
      const n = row ? 7 : 9
      for (let k = -n; k <= n; k++) {
        const x = s * (Math.abs(k) < 2 ? towerFace : outrigger)
        const z = k * 6 * inch,
          y = platformHeight + (row + 0.5) * 6 * inch
        trim.push(
          box('printed', [x, y, z], 0.012, 0.1524, 0.1524, graphite),
          box('printed', [x + s * 0.008, y, z], 0.008, 0.133, 0.132, gold),
          box('printed', [x + s * 0.013, y - 0.053, z], 0.004, 0.025, 0.132, 0xe56411),
          box('printed', [x + s * 0.013, y + 0.039, z - 0.035], 0.004, 0.031, 0.039, 0xffed89),
        )
      }
    }
    const side = s < 0 ? 'blue' : 'red'
    const arms = signs.map((e) =>
      box(
        'aluminum',
        [(s * (towerFace + rungD)) / 2, rungTop - inch, e * 7.5 * inch],
        rungD - towerFace + 0.062,
        2 * inch,
        2 * inch,
        0xf7c937,
      ),
    )
    field.assembly(
      side + 'Rung',
      [mid, 0, center],
      [tube('aluminum', [s * rungD, rungTop - rungRadius, 0], rungRadius, 13 * inch, barZ, gold)],
    )
    structure.push(...arms)
  }
  field.assembly('tower', [mid, 0, center], structure, trim)
}

export function addGoals(field: Parts) {
  for (const id of beamIds) beam(field, id)
  for (const side of sides) {
    fence(field, side)
    platform(field, side)
  }
  tower(field)
}
