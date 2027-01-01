// Procedural field stock. Callers work in full dimensions, in the local frame
// of the assembly they are constructing. Only bolted-on trim skips contact.
import type { Detail, GameFixture } from '../../shared/game'
import type { MaterialId } from '../../shared/materials'
import type { FieldJointSpec, Quat, Vec3 } from '../../shared/physics/rigid'
import { normalize } from '../../shared/physics/rigid/math'
import { heading, type Face } from './layout'

export const paint = { blue: 0x2254c1, red: 0xd92e3a }
export const stripe = { blue: 0x4c97ff, red: 0xff6554 }
export const black = 0x151920,
  charcoal = 0x303846,
  white = 0xe7e8dc,
  silver = 0xb9c3cd
export const box = (
  at: Vec3,
  [x, y, z]: Vec3,
  surface: MaterialId,
  color?: number,
  rotation?: Quat,
): Detail => ({ at, shape: { type: 'box', half: [x / 2, y / 2, z / 2] }, surface, color, rotation })
export const tube = (
  at: Vec3,
  radius: number,
  height: number,
  surface: MaterialId,
  color?: number,
  rotation?: Quat,
): Detail => ({
  at,
  shape: { type: 'cylinder', radius, halfHeight: height / 2 },
  surface,
  color,
  rotation,
})
export const hull = (points: Vec3[], surface: MaterialId, color?: number): Detail => ({
  shape: { type: 'hull', points },
  surface,
  color,
})
/** Extruded profile in the local YZ plane. */
export function profile(
  x: number,
  depth: number,
  outline: readonly [number, number][],
  surface: MaterialId,
  color?: number,
) {
  return hull(
    outline.flatMap(([y, z]): Vec3[] => [
      [x - depth / 2, y, z],
      [x + depth / 2, y, z],
    ]),
    surface,
    color,
  )
}
export function rail(
  a: Vec3,
  b: Vec3,
  gauge: number,
  surface: MaterialId = 'aluminum',
  color = silver,
) {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2]
  const length = Math.sqrt(x * x + y * y + z * z)
  const rotation: Quat = length + y < 1e-8 ? [1, 0, 0, 0] : normalize([z, 0, -x, length + y])
  return box(
    [a[0] + x / 2, a[1] + y / 2, a[2] + z / 2],
    [gauge, length, gauge],
    surface,
    color,
    rotation,
  )
}

export function assembly(fixtures: GameFixture[], details: Detail[]) {
  return (
    id: string,
    at: Vec3 = [0, 0, 0],
    rotation?: Quat,
    motion: boolean | FieldJointSpec = false,
  ) => {
    const parts: Detail[] = []
    const joint = typeof motion === 'object' ? { joint: motion } : {}
    fixtures.push({ id, at, rotation, parts, moving: !!motion, ...joint })
    return {
      add: (...stock: Detail[]) => parts.push(...stock),
      trim: (...stock: Detail[]) => {
        for (const part of stock) details.push({ ...part, fixture: id })
      },
    }
  }
}
export type Build = ReturnType<typeof assembly>
export type Assembly = ReturnType<Build>
export function face(build: Build, id: string, f: Face, height = 0) {
  return build(id, [f.x, height, f.z], heading(f.yaw))
}
