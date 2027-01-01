import { cos, sin, type Vec3 } from './math'
import type { Solid } from './shapes'

/** Panels for a pipe's cavity, centred on the Y axis. Radii and half-length
 *  are in metres, measured to the faces of the panels. */
export function pipe(outer: number, inner: number, half: number): Solid[] {
  const sides = 12
  const reach = 1 / cos(Math.PI / sides)
  return Array.from({ length: sides }, (_, i) => {
    const points = [i, i + 1].flatMap((j) => {
      const c = cos((2 * Math.PI * j) / sides) * reach,
        s = sin((2 * Math.PI * j) / sides) * reach
      return [-half, half].flatMap((y) => [inner, outer].map((r): Vec3 => [r * c, y, r * s]))
    })
    return { shape: { type: 'hull', points } }
  })
}
