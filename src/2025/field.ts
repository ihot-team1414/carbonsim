// REEFSCAPE field. X runs from the blue wall to the red wall and Z from the
// blue Barge half toward the scoring table. Metres, origin on the carpet.
// Dimensions come from FE-2025 STEP and section 5 of the game manual.
import type { Box } from '../../shared/planning'
import type { Center } from '../../shared/sim'
import { inch, reefSpec } from './design'

const { PI, cos, sin, hypot, abs, tan } = Math
export type XZ = Center
export type Alliance = 'blue' | 'red'
export const sides: Alliance[] = ['blue', 'red']
export const other = (side: Alliance): Alliance => (side === 'blue' ? 'red' : 'blue')

export const LENGTH = 690.875 * inch,
  WIDTH = 317 * inch
export const tape = 2 * inch
export const BOUNDS: Box = [0, LENGTH, 0, WIDTH]
export const sign = (side: Alliance) => (side === 'blue' ? 1 : -1)
// The two halves are related by a half turn, not by a mirror.
export function place(side: Alliance, x: number, z: number): XZ {
  return side === 'blue' ? { x, z } : { x: LENGTH - x, z: WIDTH - z }
}
export const heading = (side: Alliance, yaw: number) => (side === 'blue' ? yaw : yaw + PI)
const pair = <T>(make: (s: Alliance) => T) => ({ blue: make('blue'), red: make('red') })
const MID_X = LENGTH / 2,
  MID_Z = WIDTH / 2

// Game pieces
export const CORAL_LENGTH = 11.875 * inch,
  CORAL_RADIUS = 2.25 * inch,
  CORAL_BORE = 2 * inch,
  ALGAE_RADIUS = 8.125 * inch
export const PIPE_RADIUS = 0.83 * inch

// Reef
export const REEF_FACE = reefSpec.face,
  REEF_ZONE = (93.5 / 2) * inch,
  TROUGH = reefSpec.trough
export const REEFS = pair((side) => place(side, MID_X - 168.69 * inch, MID_Z))
export const levels = ['L1', 'L2', 'L3', 'L4'] as const
export type Level = (typeof levels)[number]
export type BranchLevel = Exclude<Level, 'L1'>
export const branchLevels: BranchLevel[] = ['L2', 'L3', 'L4']

export type Face = {
  id: number
  /** Outward normal in the field's X/Z plane. */
  angle: number
  n: XZ
  /** Along the face, toward the nose of a robot scoring from its left side. */
  t: XZ
  staged: 'low' | 'high'
}
// Face 0 looks at the Barge. Index increases toward +Z for blue.
export const FACES = pair((side) =>
  Array.from({ length: 6 }, (_, id): Face => {
    const angle = heading(side, (id * PI) / 3)
    return {
      id,
      angle,
      n: { x: cos(angle), z: sin(angle) },
      t: { x: sin(angle), z: -cos(angle) },
      // Figure 6-3 and the staged balls in the STEP. The face toward the
      // drivers and its two neighbours but one hold the upper Algae.
      staged: id % 2 ? 'high' : 'low',
    }
  }),
)
export type Branch = {
  id: number
  letter: string
  face: number
  /** -1 or +1 along the face tangent. */
  hand: -1 | 1
  level: BranchLevel
  tip: { x: number; y: number; z: number }
  /** Unit vector from the root toward the tip. */
  dir: { x: number; y: number; z: number }
  /** Centre and axis of a Coral at rest. */
  seat: { x: number; y: number; z: number }
}
const slope = 35 * (PI / 180)
// FMS letters start left of the drivers' view and run around the Reef.
const letters: Record<string, string> = {
  '3:-1': 'A',
  '3:1': 'B',
  '2:-1': 'C',
  '2:1': 'D',
  '1:-1': 'E',
  '1:1': 'F',
  '0:-1': 'G',
  '0:1': 'H',
  '5:-1': 'I',
  '5:1': 'J',
  '4:-1': 'K',
  '4:1': 'L',
}
export const BRANCHES = pair((side) => {
  const list: Branch[] = []
  const c = REEFS[side]
  for (const face of FACES[side])
    for (const hand of [-1, 1] as const)
      for (const level of branchLevels) {
        const lat = hand * reefSpec.branch
        const spot = (r: number, y: number) => ({
          x: c.x + face.n.x * r + face.t.x * lat,
          y,
          z: c.z + face.n.z * r + face.t.z * lat,
        })
        const { r, y } = reefSpec.tips[level]
        const straight = level === 'L4'
        // An angled Branch carries the bore on its upper surface until the
        // lower rim meets the vertical pipe. L4 rests on the bend at 61 in.
        const gap = CORAL_BORE - PIPE_RADIUS
        const seat = straight
          ? spot(r + 0.2 * inch, 67.2 * inch)
          : spot(27.72 * inch, y - (r - 27.72 * inch) * tan(slope) - gap / cos(slope))
        list.push({
          id: list.length,
          letter: letters[face.id + ':' + hand],
          face: face.id,
          hand,
          level,
          tip: spot(r, y),
          dir: straight
            ? { x: 0, y: 1, z: 0 }
            : { x: face.n.x * cos(slope), y: sin(slope), z: face.n.z * cos(slope) },
          seat,
        })
      }
  return list
})
export function stagedAlgae(side: Alliance, face: Face) {
  const { r, y } = reefSpec.algae[face.staged]
  const c = REEFS[side]
  return { x: c.x + face.n.x * r, y, z: c.z + face.n.z * r }
}
// Distance outside the hexagonal base, negative over the Reef.
export function reefGap(side: Alliance, p: XZ) {
  const c = REEFS[side]
  let gap = -Infinity
  for (const { n } of FACES[side]) gap = Math.max(gap, (p.x - c.x) * n.x + (p.z - c.z) * n.z)
  return gap - REEF_FACE
}

// Coral stations. `a` and `b` bound the panel. The lip of the chute is 37 in up.
export type StationBay = 0 | 1
export const STATIONS = pair((side) =>
  ([-1, 1] as const).map((hand) => {
    const tilt = 36.05 * (PI / 180)
    // Panel centre from the STEP, half an inch proud where the bumper lands.
    const flip = (x: number, z: number) => place(side, MID_X + x * inch, MID_Z + hand * z * inch)
    const center = flip(-312.15, 133.05)
    const n0 = { x: sin(tilt), z: -hand * cos(tilt) },
      t0 = { x: cos(tilt), z: hand * sin(tilt) }
    const s = sign(side)
    const inward = { x: s * n0.x, z: s * n0.z },
      along = { x: s * t0.x, z: s * t0.z }
    const face = { x: center.x + inward.x * 0.6 * inch, z: center.z + inward.z * 0.6 * inch }
    const reach = 41.4 * inch
    return {
      hand,
      center: face,
      inward,
      along,
      width: 76 * inch,
      lip: 37 * inch,
      slope: 35 * (PI / 180),
      a: { x: face.x - along.x * reach, z: face.z - along.z * reach },
      b: { x: face.x + along.x * reach, z: face.z + along.z * reach },
      // A robot facing the panel drives against the inward normal.
      yaw: Math.atan2(-inward.z, -inward.x),
    }
  }),
)
export type StationSpec = (typeof STATIONS)['blue'][number]

// The opening sits in the guardrail beside the alliance's own Reef Zone.
export const PROCESSORS = pair((side) => {
  const p = place(side, MID_X - 109.7 * inch, WIDTH)
  return {
    ...p,
    width: 28 * inch,
    bottom: 7 * inch,
    top: 27 * inch,
    /** Into the field. */
    inward: { x: 0, z: -sign(side) },
  }
})

export const NET = {
  half: 20 * inch,
  rim: 87.6 * inch,
  low: 76 * inch,
}
const across = (side: Alliance, d: number) => MID_Z - sign(side) * d * inch
export const NETS = pair((side) => ({
  z: [across(side, 6.3), across(side, 150.7)].sort((a, b) => a - b) as [number, number],
}))
export const CAGE = { half: 3.7 * inch, bottom: 3.13 * inch, top: 27.1 * inch, hang: 62 * inch }
export const CAGES = pair((side) =>
  [41.44, 84.37, 127.31].map((d) => ({ x: MID_X, z: across(side, d) })),
)
// Measured to the outside of the alliance tape.
export const BARGE_ZONES = pair((side) => {
  const z = [across(side, 12), across(side, 158.5)].sort((a, b) => a - b)
  return [MID_X - 23 * inch, MID_X + 23 * inch, z[0], z[1]] as Box
})
export const START_LINE = pair((side) => place(side, MID_X - 46.9 * inch, 0).x)
export const MARKS = pair((side) =>
  [-72, 0, 72].map((z) => place(side, MID_X - 297.4 * inch, MID_Z + z * inch)),
)

const hexagon = (c: XZ, apothem: number) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = ((i + 0.5) * PI) / 3,
      r = apothem / cos(PI / 6)
    return { x: c.x + r * cos(a), z: c.z + r * sin(a) }
  })
export const REEF_OUTLINES = pair((side) => hexagon(REEFS[side], REEF_FACE))
export const ZONE_OUTLINES = pair((side) => hexagon(REEFS[side], REEF_ZONE))
const loop = (p: XZ[]) =>
  p.map((a, i) => {
    const b = p[(i + 1) % p.length]
    return [a.x, a.z, b.x, b.z] as const
  })
const post = 6.2 * inch
// Contact geometry at bumper height. Cages swing on their chains, so they are
// kept out of this list. The referee and the planners handle them instead.
export const FIELD = {
  bounds: BOUNDS,
  obstacles: [[MID_X - post, MID_X + post, MID_Z - post, MID_Z + post]] as Box[],
  segments: sides.flatMap((side) => [
    ...loop(REEF_OUTLINES[side]),
    ...STATIONS[side].map(({ a, b }) => [a.x, a.z, b.x, b.z] as const),
  ]),
}

// Fast rejection for the wall solver. `r` bounds the bumpers along X and Z.
const rim = REEF_FACE / cos(PI / 6)
export function openCarpet(x: number, z: number, r: number) {
  if (x < r || x > LENGTH - r || z < r || z > WIDTH - r) return false
  const far = r * Math.SQRT2
  if (abs(x - MID_X) < post + r && abs(z - MID_Z) < post + r) return false
  for (const side of sides) {
    const c = REEFS[side]
    if (hypot(x - c.x, z - c.z) < rim + far) return false
    for (const { center, inward } of STATIONS[side])
      if ((x - center.x) * inward.x + (z - center.z) * inward.z < far) return false
  }
  return true
}

// Projected half extent of a square bumper along a direction.
export const reach = (b: { yaw: number; half: number }, nx = 1, nz = 0) =>
  b.half * (abs(nx * cos(b.yaw) + nz * sin(b.yaw)) + abs(nz * cos(b.yaw) - nx * sin(b.yaw)))
type Square = XZ & { yaw: number; half: number }
export function corners(b: Square) {
  const c = cos(b.yaw) * b.half,
    s = sin(b.yaw) * b.half
  return [
    { x: b.x + c - s, z: b.z + s + c },
    { x: b.x - c - s, z: b.z - s + c },
    { x: b.x - c + s, z: b.z - s - c },
    { x: b.x + c + s, z: b.z + s - c },
  ]
}
// Separating axes of two convex outlines.
export function overlaps(p: readonly XZ[], q: readonly XZ[]) {
  for (const shape of [p, q])
    for (let i = 0; i < shape.length; i++) {
      const a = shape[i],
        b = shape[(i + 1) % shape.length]
      const nx = b.z - a.z,
        nz = a.x - b.x
      const range = (pts: readonly XZ[]) => {
        let lo = Infinity,
          hi = -Infinity
        for (const v of pts) {
          const d = v.x * nx + v.z * nz
          lo = Math.min(lo, d)
          hi = Math.max(hi, d)
        }
        return [lo, hi]
      }
      const [a0, a1] = range(p),
        [b0, b1] = range(q)
      if (a1 <= b0 || b1 <= a0) return false
    }
  return true
}
const outline = ([x0, x1, z0, z1]: Box) => [
  { x: x0, z: z0 },
  { x: x1, z: z0 },
  { x: x1, z: z1 },
  { x: x0, z: z1 },
]
export const BARGE_OUTLINES = pair((side) => outline(BARGE_ZONES[side]))
export const inReefZone = (side: Alliance, b: Square) =>
  hypot(b.x - REEFS[side].x, b.z - REEFS[side].z) < 2.3 && overlaps(corners(b), ZONE_OUTLINES[side])
export const inBargeZone = (side: Alliance, b: Square) => overlaps(corners(b), BARGE_OUTLINES[side])
