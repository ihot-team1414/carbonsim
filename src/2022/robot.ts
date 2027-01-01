import type { MaterialId } from '../../shared/materials'
import { turn } from '../../shared/physics/rigid'
import type { Joint, LinkCollider, RobotSpec, Roller, Vec3 } from '../../shared/robot'
import { hookNames, parked } from './climb'

// The intake is also the shooter. Stow the carriage over the bumper, telescope
// it forward and lower it for collection. All three rows reverse for discharge.
export const ground = 0.121
export const reach = 0.568
export const setback = 0.18
export const elevation = 0.79

type SwiftCollider = LinkCollider & { surface: MaterialId }
const box = (link: string, at: Vec3, half: Vec3, surface: MaterialId): SwiftCollider => ({
  link,
  at,
  shape: { type: 'box', half },
  surface,
})
const colliders: SwiftCollider[] = [
  box('base', [0, 0.127, 0], [0.417, 0.0635, 0.417], 'bumper'),
  // A foam face arrests incoming Cargo just behind the rearmost wheels.
  box('hood', [-0.132, 0, 0], [0.011, 0.078, 0.17], 'foam'),
]
const rollers: Roller[] = []
for (const side of [-1, 1] as const) {
  colliders.push(
    box('base', [0.15, 0.563, side * 0.273], [0.022, 0.376, 0.016], 'aluminum'),
    // The fork runs above the bumper. A dogleg at the tip drops the
    // shooter pivot to ball height only when the fork has extended.
    box('lift', [0.23, 0.12, side * 0.273], [0.17, 0.019, 0.016], 'aluminum'),
    box('slide', [-0.12, 0.12, side * 0.238], [0.15, 0.018, 0.016], 'uhmw'),
    box('slide', [0, 0.06, side * 0.238], [0.018, 0.065, 0.014], 'aluminum'),
    {
      link: 'slide',
      at: [0, 0, side * 0.231],
      shape: { type: 'cylinder', radius: 0.022, halfHeight: 0.024 },
      rotation: turn([1, 0, 0], Math.PI / 2),
      surface: 'acetal',
    },
    box('hood', [0.037, 0, side * 0.211], [0.18, 0.073, 0.009], 'aluminum'),
  )
  for (const x of [-0.042, 0.061, 0.164]) {
    rollers.push({
      id: (side < 0 ? 'port' : 'starboard') + rollers.length,
      link: 'hood',
      at: [x, 0, 0.153 * side],
      axis: [0, 1, 0],
      wheels: [-0.028, 0.028],
      width: 0.042,
      radius: 0.05,
      inward: side,
      speed: 14,
      stiffness: 5500,
      friction: 1.25,
      pull: 80,
      strokes: { collect: 0.4, shoot: 1 },
    })
  }
}

const climbing: Joint[] = []
for (const [i, hook] of hookNames.entries()) {
  const carriage = 'carriage' + i,
    sleeve = 'sleeve' + i
  climbing.push(
    {
      id: carriage,
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [1, 0, 0],
      min: -0.25,
      max: 0.665,
      rate: 1.14,
      acceleration: 6,
    },
    {
      id: hook,
      parent: carriage,
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 1, 0],
      min: 0.68,
      max: 1.63,
      rate: 0.95,
      acceleration: 4.5,
    },
    {
      id: sleeve,
      parent: carriage,
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 1, 0],
      min: 0.34,
      max: 0.815,
      rate: 0.475,
      acceleration: 2.25,
      follows: { joint: hook, ratio: 0.5 },
    },
  )
  for (const side of [-1, 1]) {
    const z = side * (i === 0 ? 0.305 : 0.35)
    colliders.push(
      box('base', [0, 0.217, z], [0.348, 0.021, 0.015], 'aluminum'),
      box(carriage, [-0.198, 0.262, z], [0.135, 0.017, 0.014], 'aluminum'),
      box(carriage, [-0.108, 0.478, z], [0.015, 0.229, 0.014], 'aluminum'),
      box(sleeve, [-0.094, 0.102, z], [0.012, 0.222, 0.012], 'uhmw'),
      // A steel saddle and toe take the rung load at the end of the aluminum tube.
      box(hook, [-0.082, -0.269, z], [0.01, 0.269, 0.011], 'aluminum'),
      box(hook, [0, 0.011, z], [0.092, 0.011, 0.014], 'steel'),
      box(hook, [0.081, -0.021, z], [0.011, 0.021, 0.014], 'steel'),
    )
  }
}

const poses = {
  stow: [0.5, setback, 0, ...parked],
  intake: [ground, reach, 0, ...parked],
  upper: [elevation, setback, 1.18, ...parked],
  lower: [elevation, setback, 0.834, ...parked],
}

export const robot: RobotSpec = {
  id: 'swift',
  name: 'Swift',
  team: 2022,
  credit: { url: '', terms: 'Original open-frame ball shooter' },
  half: 0.417,
  mass: 55,
  balance: {
    base: [-0.024, 0.235, 0],
    height: 0.98,
    moving: [
      { link: 'lift', mass: 2.2, at: [0.23, 0.12, 0] },
      { link: 'slide', mass: 1.2, at: [-0.08, 0.104, 0] },
      { link: 'hood', mass: 3, at: [0.08, 0, 0] },
    ],
  },
  flex: [
    {
      link: 'hood',
      mass: 3,
      center: [0.08, 0, 0],
      inertia: 0.12,
      stiffness: 22500,
      damping: 215,
      travel: 0.058,
      angularStiffness: 750,
      angularDamping: 9,
      angularTravel: 0.18,
    },
  ],
  joints: [
    {
      id: 'lift',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 1, 0],
      min: ground,
      max: 0.84,
      rate: 1.6,
      acceleration: 9,
    },
    {
      id: 'slide',
      parent: 'lift',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [1, 0, 0],
      min: setback,
      max: reach,
      rate: 1.5,
      acceleration: 10,
    },
    {
      id: 'hood',
      parent: 'slide',
      type: 'revolute',
      origin: [0, 0, 0],
      axis: [0, 0, 1],
      min: 0,
      max: 1.48,
      rate: 4.5,
      acceleration: 25,
    },
    ...climbing,
  ],
  hooks: hookNames,
  rollers,
  colliders,
  poses,
  pockets: ['blueCargo', 'redCargo'].map((piece) => ({
    piece,
    link: 'hood',
    at: [0, 0, 0],
    within: 0.055,
  })),
  handles: { blueCargo: Object.keys(poses), redCargo: Object.keys(poses) },
}
