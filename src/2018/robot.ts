import type { MaterialId } from '../../shared/materials'
import type { LinkCollider, RobotSpec, Roller, Vec3 } from '../../shared/robot'
import { cubeHeight, signs } from './dimensions'

// Original competition-style design. A two-stage elevator carries a horizontal
// slide, so the preloaded crate starts over the deck and can clear the bumper
// on the way to the floor. The separate rear telescoping hook faces the tower.
export const chassisHardware = { wheelbase: 0.299, trackwidth: 0.272 }
export const half = 0.418
export const halfLength = 0.458
export const pocket = 0.164
export const slide = 0.465
export const reach = pocket + slide
export const jawTravel = 0.091
export const hookTravel = 0.181
export const hookReach = 0.445
export const hookRise = 0.016
export const preload = 0.376
export const liftHigh = 2.15
export const floor = cubeHeight / 2
export const portalHeight = 0.643
export const portalDistance = 0.874
const rail = (link: string, surface: MaterialId, at: Vec3, half: Vec3): LinkCollider => ({
  link,
  surface,
  at,
  shape: { type: 'box', half },
})
const neo = { motor: 'neo', efficiency: 0.85, currentLimit: 40, drumRadius: 0.0225 } as const
const jaw = (side: number) => (side < 0 ? 'leftJaw' : 'rightJaw')
// The closed jaws allow 6.1 mm of compression per side on a square 13-inch
// cube. A tighter grip can shake the sprung fork against the carpet.
const shafts: Roller[] = signs.flatMap((side) =>
  [-1, 1].map((end) => ({
    id: (side < 0 ? 'left' : 'right') + (end < 0 ? 'Back' : 'Front'),
    link: jaw(side),
    at: [pocket + end * 0.092, 0, side * 0.217] as Vec3,
    axis: [0, 1, 0] as Vec3,
    wheels: [-0.075, 0, 0.075],
    radius: 0.058,
    width: 0.043,
    stiffness: 1050,
    friction: 1.03,
    inward: side,
    speed: 3.6,
    pull: 76,
  })),
)
const dock = [0.209, slide, 1.15, 0, 0]
export const robot: RobotSpec = {
  id: 'relay-18',
  name: 'Relay',
  team: 0,
  mass: 61,
  balance: {
    base: [-0.047, 0.27, 0],
    height: 1.205,
    moving: [
      { link: 'lift', mass: 3.5, at: [0.09, 0.08, 0] },
      { link: 'stage', mass: 2.7, at: [-0.072, 0.633, 0] },
      { link: 'fork', mass: 3, at: [0.05, 0.071, 0] },
      { link: 'leftJaw', mass: 0.7, at: [0.15, 0.05, -0.23] },
      { link: 'rightJaw', mass: 0.7, at: [0.15, 0.05, 0.23] },
      { link: 'winch', mass: 1.8, at: [-0.264, -0.5, 0] },
      { link: 'hook', mass: 0.6, at: [hookTravel - hookReach, 0, 0] },
    ],
  },
  flex: [
    {
      link: 'fork',
      mass: 4,
      center: [0.103, 0.071, 0],
      inertia: 0.25,
      stiffness: 24000,
      damping: 245,
      travel: 0.028,
      angularStiffness: 1300,
      angularDamping: 17,
      angularTravel: 0.08,
    },
  ],
  half,
  halfLength,
  credit: { url: '', terms: 'Original simulator design' },
  drivetrain: { hardware: chassisHardware, limits: { maxSpeed: 4.35, acceleration: 5.45 } },
  joints: [
    {
      id: 'lift',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 1, 0],
      min: floor,
      max: 2.25,
      rate: 1.93,
      acceleration: 5.4,
    },
    {
      id: 'stage',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 1, 0],
      min: 0,
      max: 1.125,
      rate: 1,
      acceleration: 3,
      follows: { joint: 'lift', ratio: 0.5 },
    },
    {
      id: 'fork',
      parent: 'lift',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [1, 0, 0],
      min: 0,
      max: slide,
      rate: 1.17,
      acceleration: 5.6,
    },
    {
      id: 'winch',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 1, 0],
      min: 1.15,
      max: 2.21,
      rate: 0.94,
      acceleration: 3.1,
    },
    {
      id: 'hook',
      parent: 'winch',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [-1, 0, 0],
      min: 0,
      max: hookTravel,
      rate: 0.65,
      acceleration: 2.8,
    },
    {
      id: 'leftJaw',
      parent: 'fork',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 0, -1],
      min: 0,
      max: jawTravel,
      rate: 0.8,
      acceleration: 9,
    },
    {
      id: 'rightJaw',
      parent: 'fork',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 0, 1],
      min: 0,
      max: jawTravel,
      rate: 0.8,
      acceleration: 9,
      follows: { joint: 'leftJaw', ratio: 1 },
    },
  ],
  hooks: ['hook'],
  // Estimates for this original design. The winch has to carry the robot, so it
  // runs a reduction three times deeper than the elevator.
  motors: {
    lift: { ...neo, count: 2, ratio: 6.5, currentLimit: 50 },
    fork: { ...neo, ratio: 10 },
    winch: { ...neo, count: 2, ratio: 24, currentLimit: 60 },
    hook: { ...neo, ratio: 18, currentLimit: 20 },
    leftJaw: { ...neo, ratio: 14, currentLimit: 20 },
  },
  colliders: [
    rail('base', 'bumper', [0, 0.127, 0], [halfLength, 0.0635, half]),
    rail('base', 'aluminum', [-0.134, 1.182, 0], [0.026, 0.023, 0.323]),
    rail('base', 'aluminum', [-0.263, 0.678, 0], [0.036, 0.485, 0.055]),
    rail('winch', 'aluminum', [-0.264, -0.541, 0], [0.024, 0.541, 0.037]),
    rail('winch', 'aluminum', [-0.303, 0, 0], [0.063, 0.02, 0.04]),
    rail('hook', 'steel', [hookTravel - hookReach, 0, 0], [0.101, hookRise, 0.056]),
    rail('hook', 'steel', [hookTravel - hookReach - 0.091, -0.037, 0], [0.01, 0.032, 0.056]),
    // At full extension the plate stops a seated cube 2 mm ahead of the bumper.
    rail('fork', 'aluminum', [pocket - 0.18, 0, 0], [0.011, 0.084, 0.224]),
    ...signs.flatMap((s) => [
      rail('base', 'aluminum', [-0.134, 0.683, s * 0.298], [0.025, 0.493, 0.025]),
      rail('stage', 'aluminum', [-0.072, 0.633, s * 0.298], [0.024, 0.49, 0.019]),
      rail('lift', 'aluminum', [0.124, 0.11, s * 0.295], [0.176, 0.016, 0.018]),
      rail(jaw(s), 'aluminum', [0.079, 0.11, s * 0.258], [0.201, 0.012, 0.017]),
      rail(jaw(s), 'aluminum', [-0.056, 0.11, s * 0.205], [0.016, 0.014, 0.069]),
      rail(jaw(s), 'aluminum', [0.256, 0.11, s * 0.224], [0.018, 0.012, 0.037]),
    ]),
  ],
  rollers: shafts,
  pockets: [{ piece: 'powerCube', link: 'fork', at: [pocket, 0, 0], within: 0.054 }],
  poses: {
    stow: [preload, 0, 1.15, 0, 0],
    floor: [floor, slide, 1.15, 0, 0],
    switch: [0.69, slide, 1.15, 0, 0],
    scale: [liftHigh, slide, 1.15, 0, 0],
    exchange: dock,
    carry: [0.524, 0, 1.15, 0, 0],
    force: dock,
    levitate: dock,
    boost: dock,
    climb: [preload, 0, 2.21, hookTravel, 0],
  },
  handles: { powerCube: ['floor', 'switch', 'scale', 'exchange', 'carry'] },
}
