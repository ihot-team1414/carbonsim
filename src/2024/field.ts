// Crescendo practice field. X runs blue to red, Z from the amps toward
// the scoring table. Coordinates in metres, with the origin on the carpet.
import type { Box } from '../../shared/planning'
import type { Center } from '../../shared/sim'
export type XZ = Center
export type Alliance = 'blue' | 'red'
export const sides: Alliance[] = ['blue', 'red']
const inch = 0.0254
export const LENGTH = 651.223 * inch,
  WIDTH = 323.277 * inch
export const NOTE_RADIUS = 7 * inch,
  NOTE_HEIGHT = 2 * inch,
  NOTE_INNER_RADIUS = 5 * inch
export const WING_X = 229.201 * inch,
  START_X = 76.125 * inch
export const BOUNDS: Box = [0, LENGTH, 0, WIDTH]
export const X = (side: Alliance, x: number) => (side === 'blue' ? x : LENGTH - x)
export const sign = (side: Alliance) => (side === 'blue' ? 1 : -1)
const pair = <T>(make: (s: Alliance) => T) => ({ blue: make('blue'), red: make('red') })
export const SPEAKERS = pair((side) => ({
  x: X(side, 9 * inch),
  y: ((78 + 82.875) / 2) * inch,
  z: WIDTH / 2 - 57 * inch,
  width: 41.375 * inch,
  depth: 18 * inch,
  height: 4.875 * inch,
}))
export const AMPS = pair((side) => ({
  x: X(side, 72.5 * inch),
  y: 35 * inch,
  z: 0,
  width: 24 * inch,
  height: 18 * inch,
  depth: 3.875 * inch,
}))
export const SOURCES = pair((side) => ({
  a: { x: X(side, LENGTH), z: WIDTH - 1.03 },
  b: { x: X(side, LENGTH - 1.785), z: WIDTH },
  feed: { x: X(side, LENGTH - 1.62), z: WIDTH - 1.78 },
}))
export const START_NOTES = [
  ...sides.flatMap((side) =>
    [0, 1, 2].map((i) => ({ x: X(side, 114 * inch), z: WIDTH / 2 - (2 - i) * 57 * inch })),
  ),
  ...[-2, -1, 0, 1, 2].map((i) => ({ x: LENGTH / 2, z: WIDTH / 2 + i * 66 * inch })),
]
export const STAGES = pair((side) => {
  const center = { x: X(side, 4.89), z: WIDTH / 2 }
  const posts = [
    [-1.47, 0],
    [0.735, -1.273],
    [0.735, 1.273],
  ].map(([x, z]) => ({ x: center.x + sign(side) * x, z: center.z + z }))
  // The tape trims the three corners of the triangle.
  const zone = posts.flatMap((p, i) =>
    [0.09, 0.91].map((t) => {
      const q = posts[(i + 1) % 3]
      return {
        x: center.x + 1.25 * ((1 - t) * p.x + t * q.x - center.x),
        z: center.z + 1.25 * ((1 - t) * p.z + t * q.z - center.z),
      }
    }),
  )
  return { center, posts, zone }
})
export function inStage(side: Alliance, p: XZ, margin = 0) {
  const zone = STAGES[side].zone
  return zone.every((a, i) => {
    const b = zone[(i + 1) % zone.length],
      x = b.x - a.x,
      z = b.z - a.z
    return sign(side) * (x * (p.z - a.z) - z * (p.x - a.x)) >= -margin * Math.hypot(x, z)
  })
}
export const SOLIDS: Box[] = sides.flatMap((side) => {
  const { z } = SPEAKERS[side]
  const base: Box =
    side === 'blue' ? [0, 0.91, z - 0.95, z + 0.95] : [LENGTH - 0.91, LENGTH, z - 0.95, z + 0.95]
  return [
    base,
    ...STAGES[side].posts.map(({ x, z }): Box => [x - 0.155, x + 0.155, z - 0.155, z + 0.155]),
  ]
})
export const FIELD = {
  bounds: BOUNDS,
  obstacles: SOLIDS,
  segments: sides.map((side) => {
    const { a, b } = SOURCES[side]
    return [a.x, a.z, b.x, b.z] as const
  }),
}
export const OBSTACLES: Box[] = [
  ...SOLIDS,
  ...sides.flatMap((side) =>
    [1, 2, 3, 4].map((i): Box => {
      const x = X(side, LENGTH - (1.785 * i) / 4)
      return [
        side === 'blue' ? x : 0,
        side === 'blue' ? LENGTH : x,
        WIDTH - (1.03 * (5 - i)) / 4,
        WIDTH,
      ]
    }),
  ),
]
