import type { Detail } from '../../shared/game'
import type { MaterialId } from '../../shared/materials'
import type { FieldRoller, Quat, Vec3 } from '../../shared/physics/rigid'
import type { RollerDrive } from '../../shared/robot'
import { add, length, mix, normalize } from '../../shared/physics/rigid/math'

export type Assembly = {
  parts: (Detail & { coreOf?: string })[]
  detail: Detail[]
  rollers?: FieldRoller[]
  rollerDrives?: RollerDrive[]
}

export const box = (
  at: Vec3,
  [x, y, z]: Vec3,
  surface: MaterialId,
  color?: number,
  rotation?: Quat,
): Detail => ({ at, shape: { type: 'box', half: [x / 2, y / 2, z / 2] }, surface, color, rotation })
export function rod(
  a: Vec3,
  b: Vec3,
  radius: number,
  surface: MaterialId = 'aluminum',
  color?: number,
): Detail {
  const [x, y, z] = add(b, a, -1)
  const l = length(x, y, z)
  const rotation: Quat = l + y < 1e-9 ? [1, 0, 0, 0] : normalize([z, 0, -x, l + y])
  return {
    at: mix(a, b, 0.5),
    shape: { type: 'cylinder', radius, halfHeight: l / 2 },
    surface,
    color,
    rotation,
  }
}
export const plate = (
  points: Vec3[],
  delta: Vec3,
  surface: MaterialId,
  color?: number,
): Detail => ({
  shape: { type: 'hull', points: [...points, ...points.map((p) => add(p, delta))] },
  surface,
  color,
})
