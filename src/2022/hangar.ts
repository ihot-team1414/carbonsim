import type { Alliance, Detail, GameFixture } from '../../shared/game'
import type { Field } from '../../shared/physics'
import { turn, type Vec3 } from '../../shared/physics/rigid'
import {
  endX,
  endZ,
  frontLeg,
  hangarAxis,
  hangarDepth,
  hangarWidth,
  inch,
  innerLeg,
  mat,
  outerLeg,
  pipe,
  rearLeg,
  rungs,
  teams,
  truss,
} from './layout'
import { beam, box, cylinder, paint, tape } from './parts'

const { black, plate, dark, bright } = paint
const edges = [-1, 1]
const cap = 74 * inch
const strut = 0.13
const rungRotation = turn([1, 0, 0], Math.PI / 2)
export const rungId = (side: Alliance, id: string) => side + '-' + id

export function buildHangars(fixtures: GameFixture[], details: Detail[], walls: Field) {
  const obstacles: NonNullable<Field['obstacles']>[number][] = []
  for (const side of teams) {
    const parts: Detail[] = []
    const color = paint[side]
    const xyz = (x: number, y: number, z: number): Vec3 => [endX(side, x), y, endZ(side, z)]
    const floor = (x: number, z: number) => ({ x: endX(side, x), z: endZ(side, z) })
    const finish = hangarDepth - 0.032
    const inside = hangarWidth - 0.032
    parts.push(box(xyz(finish / 2, mat / 2, inside / 2), [finish, mat, inside], 'carpet', 0x414345))
    details.push(
      tape(
        floor(hangarDepth - 0.0254, 0),
        floor(hangarDepth - 0.0254, hangarWidth),
        color,
        mat + 0.002,
      ),
      tape(
        floor(0, hangarWidth - 0.0254),
        floor(hangarDepth, hangarWidth - 0.0254),
        color,
        mat + 0.002,
      ),
      tape(floor(rungs.mid.x, outerLeg), floor(rungs.mid.x, innerLeg), black, mat + 0.002),
    )
    for (const z of [outerLeg, innerLeg]) {
      for (const x of [rearLeg, frontLeg]) {
        const [X, , Z] = xyz(x, 0, z)
        obstacles.push([X - truss / 2, X + truss / 2, Z - truss / 2, Z + truss / 2])
        details.push(box(xyz(x, mat + 0.003, z), [0.592, 0.006, 0.592], 'steel', black))
        for (const s of edges) {
          for (const q of edges) {
            parts.push(
              cylinder(xyz(x + s * strut, cap / 2, z + q * strut), 0.022, cap, 'aluminum', bright),
            )
          }
          for (let i = 0; i < 5; i++) {
            const v = (i % 2 ? -1 : 1) * strut
            const y0 = 0.045 + 0.307 * i,
              y1 = y0 + 0.307
            details.push(
              beam(
                xyz(x + s * strut, y0, z + v),
                xyz(x + s * strut, y1, z - v),
                0.022,
                0.021,
                'aluminum',
                plate,
              ),
              beam(
                xyz(x + v, y0, z + s * strut),
                xyz(x - v, y1, z + s * strut),
                0.022,
                0.021,
                'aluminum',
                plate,
              ),
            )
          }
        }
        for (const y of [0.035, cap - truss]) {
          parts.push(box(xyz(x, y, z), [truss, 0.038, truss], 'steel', dark))
        }
        if (x === frontLeg)
          parts.push(
            box(
              xyz(x + truss / 2, mat + 0.221, z),
              [0.012, 17.25 * inch, 10 * inch],
              'hdpe',
              color,
            ),
          )
      }

      const x0 = rearLeg - strut,
        x1 = frontLeg + strut
      for (const s of edges) {
        for (const y of [cap - 0.023, cap - truss + 0.023]) {
          parts.push(
            beam(
              xyz(x0, y, z + s * strut),
              xyz(x1, y, z + s * strut),
              0.042,
              0.042,
              'aluminum',
              bright,
            ),
          )
        }
        for (let i = 0; i < 10; i++) {
          const start = x0 + (i * (x1 - x0)) / 10,
            end = start + (x1 - x0) / 10
          const low = cap - truss + 0.023,
            high = cap - 0.023
          details.push(
            beam(
              xyz(start, i % 2 ? low : high, z + s * strut),
              xyz(end, i % 2 ? high : low, z + s * strut),
              0.022,
              0.022,
              'aluminum',
              plate,
            ),
          )
        }
      }
      details.push(
        box(xyz((x0 + x1) / 2, 66 * inch + mat + 0.025, z), [0.315, 0.05, 0.31], 'vinyl', black),
      )
      for (const r of Object.values(rungs)) {
        const y = r.top - pipe
        const top = y > cap ? cap - 0.01 : cap - truss / 2
        parts.push(
          beam(xyz(Math.min(frontLeg, r.x), top, z), xyz(r.x, y, z), 0.044, 0.173, 'steel', dark),
        )
        if (y > cap + 0.1) {
          for (const s of edges)
            details.push(
              beam(xyz(r.x + s * 0.225, top, z), xyz(r.x, y, z), 0.045, 0.154, 'steel', plate),
            )
        }
        details.push(
          cylinder(xyz(r.x, y, z), 0.057, 0.307, 'steel', plate, rungRotation),
          cylinder(xyz(r.x, y, z), 0.028, 0.324, 'steel', color, rungRotation),
        )
      }
    }
    for (const [id, r] of Object.entries(rungs)) {
      fixtures.push({
        id: rungId(side, id),
        parts: [
          cylinder(
            xyz(r.x, r.top - pipe, hangarAxis),
            pipe,
            84 * inch,
            'steel',
            color,
            rungRotation,
          ),
        ],
      })
    }
    fixtures.push({ id: side + 'Hangar', parts })
  }
  walls.obstacles = obstacles
}
