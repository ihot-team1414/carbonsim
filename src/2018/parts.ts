// Solid dimensions here are full lengths. Parts are local to the fixture's
// origin, including its cosmetic fasteners and wiring.
import type { FieldJointSpec } from '../../shared/physics/rigid'
import type { Detail, GameFixture } from '../../shared/game'
import type { MaterialId } from '../../shared/materials'
import { turn, type Quat, type Vec3 } from '../../shared/physics/rigid'
import { atan2, hypot } from '../../shared/physics/rigid/math'

export const paint = { blue: 0x1354cc, red: 0xd51c34 }
export const lit = { blue: 0x2585ff, red: 0xff2434 }
export const gold = 0xffb219
export const graphite = 0x202332
export const chalk = 0xe9ecec
export const barZ = turn([1, 0, 0], Math.PI / 2)
export const barX = turn([0, 0, 1], Math.PI / 2)

export function box(
  surface: MaterialId,
  at: Vec3,
  x: number,
  y: number,
  z: number,
  color?: number,
  rotation?: Quat,
): Detail {
  return { surface, at, shape: { type: 'box', half: [x / 2, y / 2, z / 2] }, color, rotation }
}
export function tube(
  surface: MaterialId,
  at: Vec3,
  radius: number,
  length: number,
  rotation: Quat,
  color?: number,
): Detail {
  return {
    surface,
    at,
    shape: { type: 'cylinder', radius, halfHeight: length / 2 },
    rotation,
    color,
  }
}
// A straight rail in the local YZ plane.
export function brace(
  x: number,
  y: number,
  z: number,
  y2: number,
  z2: number,
  size: number,
  color: number,
): Detail {
  return box(
    'printed',
    [x, (y + y2) / 2, (z + z2) / 2],
    size,
    size,
    hypot(y2 - y, z2 - z),
    color,
    turn([1, 0, 0], atan2(y - y2, z2 - z)),
  )
}
export class Parts {
  fixtures: GameFixture[] = []
  details: Detail[] = []
  assembly(
    id: string,
    at: Vec3,
    parts: Detail[],
    trim: Detail[] = [],
    rotation?: Quat,
    joint?: FieldJointSpec,
  ) {
    this.fixtures.push({ id, at, parts, rotation, moving: !!joint, ...(joint && { joint }) })
    for (const part of trim) this.details.push({ ...part, fixture: id })
  }
}
