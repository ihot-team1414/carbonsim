// One face of the Reef on a practice carpet. X along the face, Y up, +Z
// towards the robot. The bumper face is at Z=0. Dimensions below are inches.
import type { Detail, GameField, GameFixture } from '../../shared/game'
import { surfaces } from '../../shared/materials'
import { cos, sin, turn, type Pose, type Vec3 } from '../../shared/physics/rigid'
import { add, dot, length, rotate } from '../../shared/physics/rigid/math'
import design from './design.json'
import { coralInner, pieces } from './pieces'

const inch = 0.0254
const {
  face_from_centre: face,
  branch_y: spacing,
  tips_from_centre: tips,
  trough_front_z: lip,
} = design.reef
export type BranchLevel = keyof typeof tips
const point = (x: number, y: number, radius: number): Vec3 => [
  x * inch,
  y * inch,
  (radius - face) * inch,
]

// GE-25301 in the FIRST FE-2025 STEP, measured in the reef/pipe batch of
// reefscape-2025:public/2025/field.bin (tools/2025/field.py). The top is a
// continuous tube with two 4-inch bends. L2/L3 are welded to the upright.
const radius = 0.83 * inch
// The flat bore panels circumscribe a circle. At a corner the centre of
// a pin can get slightly farther out. Rapier also permits 1 mm at rest.
const clearance = (coralInner - radius) / cos(Math.PI / pieces.coral.spec.cavity.length) + 0.001
const post = 20.69
const upperTangent = 65.083
const angle = (55 * Math.PI) / 180 // 35° above horizontal
const bend = 4
const offset = bend * (1 - cos(angle))
const diagonal = (tips.L4[0] - post - 2 * offset) / sin(angle)
const lowerTangent = upperTangent - 2 * bend * sin(angle) - diagonal * cos(angle)

export function reefBranch(level: BranchLevel, side: -1 | 1 = 1) {
  const [r, height] = tips[level]
  const vertical = level === 'L4'
  const tilt = vertical ? 0 : angle
  const axis: Vec3 = [0, cos(tilt), sin(tilt)]
  const length = (vertical ? height - upperTangent : (r - post) / sin(angle)) * inch
  const tip = point(side * spacing, height, r)
  const id = level + (side === 1 ? ' right' : ' left')
  return { id, tip, axis, length, rotation: turn([1, 0, 0], tilt) }
}

/** Does the finite branch pass through the bore halfway along the Coral?
 * Either end can go on first. This is a measurement, never a constraint. */
export function threaded(coral: Pose, branch: ReturnType<typeof reefBranch>) {
  const axis = rotate(coral.rotation, [0, 1, 0])
  const alignment = dot(axis, branch.axis)
  if (Math.abs(alignment) < radius / coralInner) return false
  const delta = add(branch.tip, coral.position, -1)
  const depth = dot(delta, axis) / alignment
  if (depth < 0 || depth > branch.length) return false
  const crossing = add(delta, branch.axis, -depth)
  return length(...crossing) <= clearance
}

const stock = { pin: true, surface: 'steel', color: 0x8d2ba6 } as const
const tube = (at: Vec3, length: number, tilt: number) => ({
  ...stock,
  at,
  rotation: turn([1, 0, 0], tilt),
  shape: { type: 'capsule' as const, halfHeight: (length * inch) / 2, radius },
})

// Four chords per bend stay within 0.8 mm of the curved centreline. Join
// them with rounded ends, but keep the actual three tips flat.
function elbow(x: number, upper: boolean) {
  const sign = upper ? -1 : 1
  const height = upper ? upperTangent : lowerTangent
  const r = upper ? tips.L4[0] : post
  const step = angle / 4
  const reach = bend * cos(step / 2)
  return Array.from({ length: 4 }, (_, i) => {
    const tilt = (i + 0.5) * step
    const at = point(x, height + sign * reach * sin(tilt), r + sign * (bend - reach * cos(tilt)))
    return tube(at, 2 * bend * sin(step / 2), tilt)
  })
}

const sides = [-1, 1] as const
const levels = ['L2', 'L3', 'L4'] as const
const branches = sides.flatMap((side) => levels.map((level) => reefBranch(level, side)))
const pins: GameFixture[] = branches.map(({ id, tip, axis, length, rotation }) => ({
  id,
  parts: [
    {
      ...stock,
      at: add(tip, axis, -length / 2),
      rotation,
      shape: { type: 'cylinder', radius, halfHeight: length / 2 },
    },
  ],
}))

// Simplify the black panels and tray of the same STEP to a freestanding
// rectangular base. Preserve the hexagon's face width and 18-inch front lip.
const half = (face * inch) / Math.sqrt(3)
const back = 17.75
const dark = 0x202126
function panel(r: number, depth: number, height: number, bottom = 0): Detail {
  return {
    at: point(0, bottom + height / 2, r - depth / 2),
    surface: 'hdpe',
    color: dark,
    shape: { type: 'box', half: [half, (height * inch) / 2, (depth * inch) / 2] },
  }
}
const deck = (15 * Math.PI) / 180
const base: GameFixture = {
  id: 'reef',
  parts: [
    panel(face, 0.5, lip),
    panel(face - 0.5, face - 0.5 - back, 15.75),
    panel(22.75, 22.75 - back, 20.375 - 15.75, 15.75),
    {
      surface: 'hdpe',
      color: dark,
      at: point(0, 17.25, 27.5),
      rotation: turn([1, 0, 0], deck),
      shape: { type: 'box', half: [half, 0.125 * inch, (4.8 * inch) / cos(deck)] },
    },
    ...sides.flatMap((side) => {
      const x = side * spacing
      return [
        tube(point(x, (20 + lowerTangent) / 2, post), lowerTangent - 20, 0),
        ...elbow(x, false),
        tube(point(x, (lowerTangent + upperTangent) / 2, (post + tips.L4[0]) / 2), diagonal, angle),
        ...elbow(x, true),
      ]
    }),
  ],
}

export const reefStand: GameField = {
  walls: { bounds: [-3, 3, -3, 3], obstacles: [[-half, half, (back - face) * inch, 0]] },
  surfaces,
  fixtures: [
    {
      id: 'carpet',
      parts: [{ at: [0, -0.05, 0], surface: 'carpet', shape: { type: 'box', half: [3, 0.05, 3] } }],
    },
    base,
    ...pins,
  ],
  details: [
    { ...panel(18.8, 0.875, 0.625, 20.375), color: 0x2759a9 },
    ...sides.map((side): Detail => ({
      at: point(side * spacing, 20.5, post),
      surface: 'aluminum',
      shape: { type: 'cylinder', radius: 1.375 * inch, halfHeight: 0.125 * inch },
    })),
  ],
  // The bench reports a resting centre inside the pin clearance, at
  // least one radius past the tip. The L4 seat is right at the bend.
  regions: branches.map(({ id, tip, axis, length, rotation }) => ({
    id,
    accepts: ['coral'],
    clear: true,
    dwell: 0.35,
    volume: {
      at: add(tip, axis, -(length + radius) / 2),
      rotation,
      shape: { type: 'cylinder', radius: clearance, halfHeight: (length - radius) / 2 },
    },
  })),
}
