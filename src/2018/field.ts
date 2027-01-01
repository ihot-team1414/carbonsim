import type { Vec3 } from '../../shared/physics/rigid'
import type { GameField, Detail } from '../../shared/game'
import { surfaces } from '../../shared/materials'
import { addGoals } from './goals'
import { Platform } from './climb'
import { box, chalk, paint, Parts } from './parts'
import {
  autoLine,
  cableHalf,
  cableHeight,
  cableSide,
  cableStart,
  center,
  fenceHalfX,
  fenceHalfZ,
  forward,
  fromWall,
  inch,
  length,
  mid,
  outrigger,
  platformHalf,
  portalX,
  portalZ,
  ramp,
  sides,
  signs,
  switchX,
  towerFace,
  width,
} from './dimensions'
import { stations } from './stations'

// Approximate the domed cross section of the three-inch FloorTrak with a
// convex extrusion. The widest points touch the carpet.
function protector(x: number, z: number, span: number, alongX: boolean): Detail {
  const points: Vec3[] = []
  for (const end of signs)
    for (const s of signs)
      for (const [t, h] of [
        [1, 0],
        [0.68, 0.7],
        [0.36, 1],
      ]) {
        const distance = (span / 2) * end,
          side = t * s * cableHalf
        points.push([
          x + (alongX ? distance : side),
          h * cableHeight,
          z + (alongX ? side : distance),
        ])
      }
  return { surface: 'rubber', color: 0x1c1c21, shape: { type: 'hull', points } }
}
function carpet(field: Parts) {
  field.assembly(
    'carpet',
    [0, 0, 0],
    [box('carpet', [mid, -0.035, center], length, 0.07, width, 0x53545b)],
  )
  // The hall floor continues outside the guardrails. A cube knocked out
  // can come to rest there and stays out of play (§4.6).
  const apron = 120 * inch
  field.assembly(
    'aisles',
    [0, 0, 0],
    signs.flatMap((s) => [
      box('carpet', [mid, -0.035, center + s * (center + 1.53)], length, 0.07, 3.06),
      box('carpet', [mid, -0.035, center + s * (center + 4.59)], length + 12.2, 0.07, 3.06),
      box('carpet', [mid + s * (mid + apron + 1.5), -0.035, center], 3, 0.07, width + 6.12),
      ...signs.map((t) =>
        box(
          'carpet',
          [mid + s * (mid + apron / 2), -0.035, center + t * (180 * inch + 1.3)],
          apron,
          0.07,
          2.6,
        ),
      ),
    ]),
  )
  const tape = (x: number, z: number, w: number, d: number, color: number) =>
    field.details.push(box('gaffer', [x, 0.002, z], w, 0.003, d, color))
  const t = 2 * inch
  for (const side of sides) {
    const f = forward(side)
    const x = (d: number) => fromWall(side, d)
    field.assembly(
      side + 'Apron',
      [0, 0, 0],
      [box('carpet', [x(-60 * inch), -0.035, center], 120 * inch, 0.07, 360 * inch, 0x464851)],
    )
    tape(x(autoLine + inch), center, t, width, 0x15151b)
    tape(x(-30 * inch), center, t, 360 * inch, chalk)
    tape(x(-119 * inch), center, t, 360 * inch, paint[side])
    const end = switchX - fenceHalfX,
      zoneZ = center - f * 36 * inch
    for (const s of signs) {
      tape(x(-60 * inch), center + s * 132 * inch, 120 * inch, t, paint[side])
      tape(x(18 * inch), zoneZ + s * 23 * inch, 36 * inch, t, paint[side])
      tape(x(end - 21 * inch), center + s * 21.5 * inch, 42 * inch, t, paint[side])
      const run = mid - outrigger - switchX - fenceHalfX
      tape(x(switchX + fenceHalfX + run / 2), center + s * 65.75 * inch, run, t, paint[side])
      const d = 95.25 * inch
      const z = s < 0 ? d / 2 : width - d / 2
      tape(mid + f * 35 * inch, z, t, d, chalk)
      if (side === 'blue') tape(mid, s < 0 ? d - inch : width - d + inch, 68 * inch, t, chalk)
    }
    tape(x(35 * inch), zoneZ, t, 44 * inch, paint[side])
    tape(x(end - 41 * inch), center, t, 41 * inch, paint[side])
    const a = switchX + fenceHalfX
    field.assembly(
      side + 'Cable',
      [0, 0, 0],
      [
        protector(x((a + cableStart) / 2), center, cableStart - a, true),
        protector(mid, side === 'blue' ? cableSide / 2 : width - cableSide / 2, cableSide, false),
      ],
    )
  }
}

export function makeField(): GameField {
  const field = new Parts()
  carpet(field)
  addGoals(field)
  const stationsAndGoals = stations(field)
  return {
    rate: 120,
    surfaces,
    ...stationsAndGoals,
    fixtures: field.fixtures,
    details: field.details,
    walls: {
      bounds: [0, length, 0, width],
      segments: sides.flatMap((side) => [
        [fromWall(side, 0), portalZ, fromWall(side, portalX), 0] as const,
        [fromWall(side, 0), width - portalZ, fromWall(side, portalX), width] as const,
      ]),
      obstacles: [
        ...sides.map((side) => {
          const x = fromWall(side, switchX)
          return [x - fenceHalfX, x + fenceHalfX, center - fenceHalfZ, center + fenceHalfZ] as const
        }),
        [
          mid - outrigger,
          mid + outrigger,
          center - platformHalf - ramp,
          center + platformHalf + ramp,
        ],
        [mid - towerFace, mid + towerFace, center - 8.5 * inch, center + 8.5 * inch],
      ],
    },
  }
}

export const field = makeField()
