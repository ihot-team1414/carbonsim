import type { Detail } from '../../shared/game'
import type { MaterialId } from '../../shared/materials'
import { cos, sin, turn, type Vec3, type Quat } from '../../shared/physics/rigid'
import { atan2, hypot, length as length3 } from '../../shared/physics/rigid/math'
import type { Center } from '../../shared/sim'
import { radial } from './layout'

export const paint = {
  blue: 0x1658fa,
  red: 0xf32e38,
  white: 0xf6f5e8,
  black: 0x141822,
  yellow: 0xffc824,
  plate: 0x8c9bad,
  bright: 0xd7e1e6,
  dark: 0x354252,
  purple: 0xae57e6,
  clear: 0xb9d7e7,
}

export const at = ({ x, z }: Center, y: number): Vec3 => [x, y, z]
export const polar = (yaw: number, radius: number, y: number, side = 0) =>
  at(radial(yaw, radius, side), y)
export const heading = (yaw: number) => turn([0, 1, 0], -yaw)

// Stock lengths use full dimensions in metres.
export function box(
  at: Vec3,
  [x, y, z]: Vec3,
  surface: MaterialId,
  color: number,
  rotation?: Quat,
): Detail {
  return { at, shape: { type: 'box', half: [x / 2, y / 2, z / 2] }, surface, color, rotation }
}
export function cylinder(
  at: Vec3,
  radius: number,
  length: number,
  surface: MaterialId,
  color: number,
  rotation?: Quat,
): Detail {
  return {
    at,
    shape: { type: 'cylinder', radius, halfHeight: length / 2 },
    surface,
    color,
    rotation,
  }
}
export function torus(
  at: Vec3,
  radius: number,
  tube: number,
  surface: MaterialId,
  color: number,
): Detail {
  return { at, shape: { type: 'torus', radius, tube }, surface, color }
}
export function tube(a: Vec3, b: Vec3, r: number, surface: MaterialId, color: number): Detail {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2]
  const d = length3(dx, dy, dz),
    n = length3(dx, dz, d + dy)
  const q: Quat = n < 1e-9 ? [1, 0, 0, 0] : [dz / n, 0, -dx / n, (d + dy) / n]
  return cylinder(
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    r,
    d,
    surface,
    color,
    q,
  )
}
export function beam(
  a: Vec3,
  b: Vec3,
  depth: number,
  width: number,
  surface: MaterialId,
  color: number,
): Detail {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    dz = b[2] - a[2]
  const pitch = atan2(dy, hypot(dx, dz)) / 2,
    yaw = -atan2(dz, dx) / 2
  const q: Quat = [
    sin(yaw) * sin(pitch),
    sin(yaw) * cos(pitch),
    cos(yaw) * sin(pitch),
    cos(yaw) * cos(pitch),
  ]
  return box(
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    [length3(dx, dy, dz), depth, width],
    surface,
    color,
    q,
  )
}
export function tape(a: Center, b: Center, color: number, height = 0.0015, width = 0.0508) {
  return beam(at(a, height), at(b, height), 0.0018, width, 'gaffer', color)
}
