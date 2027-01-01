// Team 1414's 2023 robot as data. Boxes are bounds of parts in its STEP file.
import type { LinkCollider, RobotSpec, Roller, Vec3 } from '../../../shared/robot'
import {
  BUMPER,
  H,
  HAND,
  L1,
  L2,
  RAD,
  REAR_RADIUS,
  REAR_ROLLER,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
  folded,
  ik,
  limits,
  type Piece,
} from '../kinematics'
import { REAR_HALF_SPACING } from '../intake'
import { gearing } from '../physics'
import { tray } from './field'

const box = (link: string, from: Vec3, to: Vec3): LinkCollider => ({
  link,
  at: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2],
  shape: {
    type: 'box',
    half: [(to[0] - from[0]) / 2, (to[1] - from[1]) / 2, (to[2] - from[2]) / 2],
  },
})
const joint = (
  id: string,
  i: number,
  origin: Vec3,
  rate: number,
  acceleration: number,
  parent?: string,
) =>
  ({
    id,
    parent,
    type: 'revolute',
    origin,
    axis: [0, 0, 1],
    min: limits[i][0] * RAD,
    max: limits[i][1] * RAD,
    rate: rate * RAD,
    acceleration,
  }) as const

// Two pairs of rollers across the hand. A cone goes in point first between the
// pairs. A cube goes against the lower two, which then turn toward each other.
const wheels = [-3, -2, -1, 0, 1, 2, 3].map((i) => i * 0.063)
function roller(id: string, x: number, y: number, radius: number, cube: number): Roller {
  return {
    id,
    link: 'wrist',
    at: [x, y, 0],
    axis: [0, 0, 1],
    radius,
    wheels,
    width: 0.058,
    stiffness: 3000, // estimate for a soft tread on a tube
    friction: 0.9, // estimate for a 40A tread on PVC or vinyl
    inward: y > 0 ? -1 : 1,
    speed: 2.1, // m/s, estimate for these wheels at 11 V
    // To let a cube go, every wheel turns so as to push it out below. If the upper two
    // pushed up instead, a cube that sits deep or twisted would stay where it is.
    strokes: { cone: 1, cube, 'cube out': y > 0 ? -cube : cube },
  }
}
// Rounded so every engine reads the same joint angles out of the inverse
// kinematics, which leans on the built-in trigonometry.
const degrees = (q: readonly number[]) => q.slice(0, 3).map((v) => Math.round(v * RAD * 1e4) / 1e4)
/** Joints that put a seated piece's origin at a height and distance out. */
function reach(piece: Piece, x: number, y: number, pitch: number) {
  const q = ik(x, y, pitch, -1, piece)
  if (!q) throw new Error(`Carbon cannot reach ${x}, ${y}`)
  return degrees(q)
}
/** How the hand comes down on a piece to pick it up, off the carpet or a tray.
 *  `pitch` is the hand's, in degrees. `height` is where `kinematics.ts` puts the
 *  piece's origin above the surface at the bottom of the stroke, and `ahead` is
 *  how far past the piece to aim, metres. The cube sinks further in than
 *  `kinematics.ts` seats it, so the hand has to go down onto it. Found by trials
 *  in tests/rigid with the contact constants above. */
export const pickup = {
  cone: { pitch: -90, height: 0.02, ahead: 0 },
  cube: { pitch: 3, height: 0.112, ahead: -0.01 },
} as const
const above = (piece: Piece, x: number, surface: number) =>
  reach(piece, x + pickup[piece].ahead, surface + pickup[piece].height, pickup[piece].pitch)

/** Where the hand lets go over a high, middle and low node: metres in from the
 *  front edge of the grid, height of the piece's origin as `kinematics.ts` seats
 *  it, and pitch of the hand. A cube has to go into the low node close to the
 *  floor, or it bounces back out unless a bumper is in the way. The arm only
 *  gets down there from `stand` metres further back than for the other nodes. */
export const placing: Record<
  Piece,
  readonly { x: number; y: number; pitch: number; stand?: number }[]
> = {
  cone: [
    // A cone off the chute sits 13° nose down in the hand. This serves both.
    { x: 0.88, y: 1.32, pitch: -37 },
    { x: 0.4, y: 1.088, pitch: -34 },
    { x: 0.066, y: 0.326, pitch: -64 },
  ],
  cube: [
    { x: 0.831, y: 1.172, pitch: 26 },
    { x: 0.435, y: 0.893, pitch: 26 },
    { x: 0.185, y: 0.225, pitch: 10, stand: 0.1 },
  ],
}
// From the chassis centre at the dock to the front edge of the grid.
const dock = BUMPER + 0.04
const place = (piece: Piece, row: 0 | 1 | 2) => {
  const { x, y, pitch, stand = 0 } = placing[piece][row]
  return reach(piece, dock + stand + x, y, pitch)
}

export const carbon: RobotSpec = {
  id: 'carbon',
  team: 1414,
  name: 'Carbon',
  credit: { url: 'https://www.thebluealliance.com/team/1414/2023', terms: 'Team 1414' },
  half: BUMPER,
  mass: 52,
  // The same estimated masses and gear trains as physics.ts.
  balance: {
    base: [0, 0.103, 0],
    height: 0.24,
    moving: [
      { link: 'shoulder', mass: 3.4, at: [L1 / 2, 0, 0] },
      { link: 'elbow', mass: 2.45, at: [L2 / 2, 0, 0] },
      { link: 'wrist', mass: 2.1, at: [0.55 * HAND, 0, 0] },
    ],
  },
  motors: {
    shoulder: { motor: 'neo', ratio: gearing[0], count: 2, efficiency: 0.78, currentLimit: 60 },
    elbow: { motor: 'neo', ratio: gearing[1], count: 2, efficiency: 0.78, currentLimit: 60 },
    wrist: { motor: 'neo550', ratio: gearing[2], count: 2, efficiency: 0.78, currentLimit: 30 },
  },
  joints: [
    // Rates from kinematics.ts. Accelerations are estimates that the motors can keep up.
    joint('shoulder', 0, [0, H, 0], 78, 8),
    joint('elbow', 1, [L1, 0, 0], 290, 40, 'shoulder'),
    joint('wrist', 2, [L2, 0, 0], 510, 32, 'elbow'),
  ],
  colliders: [
    box('base', [-BUMPER, 0.062, -BUMPER], [BUMPER, 0.189, BUMPER]),
    box('base', [-0.318, 0.189, 0.025], [0.096, 0.242, 0.146]),
    box('shoulder', [-0.029, -0.03, 0.058], [1.121, 0.03, 0.122]),
    box('elbow', [-0.03, -0.03, -0.028], [0.755, 0.03, 0.028]),
    // Side plates, wrist plates and the cross rods a cone tip stops against.
    box('wrist', [0.092, -0.065, -0.259], [0.394, 0.051, -0.253]),
    box('wrist', [0.092, -0.065, 0.255], [0.394, 0.051, 0.261]),
    box('wrist', [-0.013, -0.056, -0.034], [0.147, 0.056, -0.027]),
    box('wrist', [-0.013, -0.056, 0.03], [0.147, 0.056, 0.036]),
    box('wrist', [0.133, -0.048, -0.253], [0.143, -0.038, 0.255]),
    box('wrist', [0.129, 0.027, -0.253], [0.139, 0.036, 0.255]),
  ],
  rollers: [
    roller('front upper', HAND, ROLLER_HALF_SPACING, ROLLER_RADIUS, -0.4),
    roller('front lower', HAND, -ROLLER_HALF_SPACING, ROLLER_RADIUS, -0.4),
    roller('rear upper', REAR_ROLLER, REAR_HALF_SPACING, REAR_RADIUS, 0.4),
    roller('rear lower', REAR_ROLLER, -REAR_HALF_SPACING, REAR_RADIUS, 0.4),
  ],
  // Where the wheels leave a piece when nothing else tells it where to sit. The
  // cone's flange stops on the front pair. Off centre by more than 4 mm, its tip
  // meets the wrist plates first and it stays 4 cm further out.
  pockets: [
    {
      piece: 'cone',
      link: 'wrist',
      at: [0.427, 0, 0],
      rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
    },
    { piece: 'cube', link: 'wrist', at: [0.29, -0.04, 0] },
  ],
  poses: {
    stow: degrees(folded()),
    chute: reach('cone', 0.85, 0.7, 49),
    'shelf cone': above('cone', 1.095, tray.top),
    'shelf cube': above('cube', 1.085, tray.top),
    'floor cone': above('cone', 0.62, 0),
    'fallen cone': reach('cone', 1.05, 0.08, -3),
    'floor cube': above('cube', 0.85, 0),
    'high cone': place('cone', 0),
    'mid cone': place('cone', 1),
    'low cone': place('cone', 2),
    'high cube': place('cube', 0),
    'mid cube': place('cube', 1),
    'low cube': place('cube', 2),
  },
  standoff: { 'low cube': placing.cube[2].stand! },
  handles: {
    cone: ['chute', 'shelf cone', 'floor cone', 'fallen cone', 'high cone', 'mid cone', 'low cone'],
    cube: ['shelf cube', 'floor cube', 'high cube', 'mid cube', 'low cube'],
  },
}
