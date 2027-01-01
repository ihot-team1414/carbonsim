// FIRST FE-2026 rev B, welded perimeter, sheets 3, 4 and 11. Metres on the
// carpet. +X from Blue to Red, +Z to a Blue driver's right. The drawing's
// horizontal Y runs the opposite way, so the blue outpost is at high Z.
import type { Alliance } from '../../shared/game'
import { wheelRadius, type Base } from '../../shared/physics'
import { atan2 } from '../../shared/physics/rigid/math'
import { cos, sin, type Vec3 } from '../../shared/physics/rigid'

export const inch = 0.0254
export const length = 651.22 * inch
export const width = 317.688 * inch
export const center = width / 2
export const hub = 182.11 * inch
export const halfHub = 23.5 * inch
export const line = hub - halfHub
export const rim = 72 * inch
export const opening = 20.863618 * inch // GE-26329, inside apothem of the top hexagon
export const throat = 56.440945 * inch // GE-26315-01 deck, top face
export const trench = 50.34 * inch
export const bumpStart = center - halfHub - 73 * inch
export const run = 22.2 * inch
export const peak = 6.513 * inch
export const depot = center - 75.93 * inch
export const outpost = width - 26.22 * inch
export const tower = center + 11.38 * inch
// The 40" dimension is to the near face of the upright (GE-26500, sheet 2).
export const barX = (40 + 3.51 / 2) * inch
export const barRadius = 0.83 * inch
export const rungs = [27 * inch, 45 * inch, 63 * inch]
export const ends = ['blue', 'red'] as const
export const color = { blue: 0x225bd4, red: 0xcf2630 }
export const other = (side: Alliance): Alliance => (side === 'blue' ? 'red' : 'blue')
export const sign = (side: Alliance) => (side === 'blue' ? 1 : -1)
// Both functions are involutions. Also use them to read a pose in home coordinates.
export const along = (side: Alliance, x: number) => (side === 'blue' ? x : length - x)
export const across = (side: Alliance, z: number) => (side === 'blue' ? z : width - z)
export const homeYaw = (side: Alliance) => (side === 'blue' ? 0 : Math.PI)

export const wheelbase = 0.269
export const grade = sin(Math.PI / 12) / cos(Math.PI / 12)

/** Centre of the top in Blue coordinates. */
export type Plate = { at: Vec3; length: number; width: number }
export const towerBase: Plate = { at: [0.574, 0.006, tower], length: 1.148, width: 39 * inch }
export const depotRails: Plate[] = [
  ...[-1, 1].map((k) => ({
    at: [12 * inch, 0.0286, depot + k * 19.5 * inch] as const,
    length: 24 * inch,
    width: 3 * inch,
  })),
  { at: [25.5 * inch, 0.0286, depot], length: 3 * inch, width: 42 * inch },
]
const plates = ends.flatMap((side) =>
  [towerBase, ...depotRails].map(({ at: [x, y, z], length, width }) => ({
    x: along(side, x),
    y,
    z: across(side, z),
    length,
    width,
  })),
)

export function carpetAt(x: number, z: number) {
  const end = x < length / 2 ? 'blue' : 'red'
  const u = along(end, x),
    v = across(end, z)
  const dz = Math.abs(v - center)
  if (dz >= halfHub && dz <= center - bumpStart && Math.abs(u - hub) <= run)
    return peak - grade * Math.abs(u - hub)
  let top = 0
  for (const p of plates)
    if (Math.abs(x - p.x) <= p.length / 2 && Math.abs(z - p.z) <= p.width / 2)
      top = Math.max(top, p.y)
  return top
}
