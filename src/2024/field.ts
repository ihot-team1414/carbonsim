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
export const tape = 2 * inch
export const WING_X = 230.201 * inch,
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
  // FE-2024 STEP, FE-01003-01 truss centers relative to the home
  // alliance wall and carpet seam. Both rear posts are rotated 30°.
  const center = { x: X(side, ((133 + 2 * 220.955) / 3) * inch), z: WIDTH / 2 }
  const posts = [
    [133, 0],
    [220.955, -50.781],
    [220.955, 50.781],
  ].map(([x, z]) => ({ x: X(side, x * inch), z: center.z + z * inch }))
  // Approximate the outer edge of the six tape runs (manual Fig. 5-5)
  // from the truss feet. The long rear edge meets the Wing boundary.
  const front = X(side, 125.01 * inch)
  const back = X(side, WING_X + tape / 2)
  const bevel = back - sign(side) * 12 * inch
  const zone = [
    { x: front, z: center.z - 0.19 },
    { x: bevel, z: center.z - 61.31 * inch },
    { x: back, z: center.z - 55.31 * inch },
    { x: back, z: center.z + 55.31 * inch },
    { x: bevel, z: center.z + 61.31 * inch },
    { x: front, z: center.z + 0.19 },
  ]
  return { center, posts, zone }
})
// Measured physical faces. Keep the planner's axis-aligned reservations
// separate from the rotated feet and the three kick plates on each goal.
export const POST_HALF = 6.25 * inch
export const TRUSS_FEET = sides.flatMap((side) => {
  const { center, posts } = STAGES[side]
  return posts.map(({ x, z }, i) => {
    const yaw = i === 0 ? 0 : Math.atan2(z - center.z, x - center.x)
    return { x, z, yaw, half: POST_HALF, c: Math.cos(yaw), s: Math.sin(yaw) }
  })
})
export const SUBWOOFER = {
  depth: 36.125 * inch,
  front: 20.5 * inch,
  lip: 8.375 * inch,
  top: 37 * inch,
  back: (20.5 + 36.125 / Math.sqrt(3)) * inch,
}
const KICK_PLATES = sides.flatMap((side) => {
  const { z } = SPEAKERS[side]
  const { depth, front, back } = SUBWOOFER
  const face = X(side, depth),
    wall = X(side, 0)
  return [
    [face, z - front, face, z + front],
    [wall, z - back, face, z - front],
    [wall, z + back, face, z + front],
  ] as const
})
export const FIELD = {
  bounds: BOUNDS,
  oriented: TRUSS_FEET,
  segments: [
    ...sides.map((side) => {
      const { a, b } = SOURCES[side]
      return [a.x, a.z, b.x, b.z] as const
    }),
    ...KICK_PLATES,
  ],
}
export const OBSTACLES: Box[] = [
  ...TRUSS_FEET.map(({ x, z, half, c, s }): Box => {
    const r = half * (Math.abs(c) + Math.abs(s))
    return [x - r, x + r, z - r, z + r]
  }),
  ...sides.map((side): Box => {
    const { depth, back } = SUBWOOFER
    const { z } = SPEAKERS[side]
    return side === 'blue'
      ? [0, depth, z - back, z + back]
      : [LENGTH - depth, LENGTH, z - back, z + back]
  }),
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
