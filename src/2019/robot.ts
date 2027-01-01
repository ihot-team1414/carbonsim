// Original dual-purpose end effector. Small compliant fingers grip the inside
// of a panel. Retract their slide to expose the larger Cargo wheels.
import type { MaterialId } from '../../shared/materials'
import { turn, type Vec3 } from '../../shared/physics/rigid'
import type { Joint, LinkCollider, RobotSpec, Roller } from '../../shared/robot'
import { ballRadius, hatchHeight, pitch, portHeight, wings } from './layout'

export const panelReach = 0.708
export const panelPress = 0.008
export const cargoReach = 0.605
export const wheelbase = 0.297
export const half = 0.408
export const casters = { front: 0.138, rear: -0.36, half: 0.274, radius: 0.041 }
// The feet clear the carpet by this much with the jacks folded.
export const footClearance = 0.012
// 10–90% of the 495.6 mm Level 3 stroke in about 0.83 s. The 0.20 s
// acceleration ramp is a design estimate. See docs/kickoff/hatch.md.
export const jackSpeed = 0.48
const jackAcceleration = jackSpeed / 0.2
export const deployed = 0.395
export const poses = [
  'Hatch 1',
  'Hatch 2',
  'Hatch 3',
  'Cargo ship',
  'Port 1',
  'Port 2',
  'Port 3',
  'Chute',
  'Floor',
] as const
export type Preset = (typeof poses)[number]
export const closed = 0.054
export const open = 0.033
export const panelPose = (height: number, fingers = closed) => [
  height,
  deployed,
  fingers,
  0,
  0,
  0,
  0,
]
export const ballPose = (height: number) => [height, 0, open, 0, 0, 0, 0]
const horizontal: Vec3 = [1, 0, 0],
  vertical: Vec3 = [0, 1, 0]

const joints: Joint[] = [
  {
    id: 'lift',
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: vertical,
    min: 0.148,
    max: 2.23,
    rate: 1.75,
    acceleration: 5.7,
  },
  {
    id: 'stage',
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: vertical,
    min: 0,
    max: 1.23,
    rate: 1,
    acceleration: 3.3,
    follows: { joint: 'lift', ratio: 0.55 },
  },
  {
    id: 'plunger',
    parent: 'lift',
    type: 'prismatic',
    origin: [panelReach - deployed, 0, 0],
    axis: horizontal,
    min: 0,
    max: deployed,
    rate: 1.35,
    acceleration: 7.2,
  },
  // A single 395 mm rod would run into the mast when stowed. The sleeve
  // takes half the travel, keeping both stages engaged at full extension.
  {
    id: 'sleeve',
    parent: 'lift',
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: horizontal,
    min: 0,
    max: deployed / 2,
    rate: 1.35 / 2,
    acceleration: 7.2 / 2,
    follows: { joint: 'plunger', ratio: 0.5 },
  },
  {
    id: 'finger',
    parent: 'plunger',
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: [0, 0, 1],
    min: open,
    max: closed,
    rate: 0.32,
    acceleration: 5,
  },
  {
    id: 'opposite',
    parent: 'plunger',
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: [0, 0, -1],
    min: open,
    max: closed,
    rate: 0.32,
    acceleration: 5,
    follows: { joint: 'finger', ratio: 1 },
  },
  {
    id: 'jack',
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: [0, -1, 0],
    min: 0,
    max: 0.53,
    rate: jackSpeed,
    acceleration: jackAcceleration,
  },
  {
    id: 'frontJack',
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: [0, -1, 0],
    min: 0,
    max: 0.53,
    rate: jackSpeed,
    acceleration: jackAcceleration,
  },
  // The receiving wheels and their crossbar slide behind the mandrel for the start.
  {
    id: 'scoop',
    parent: 'lift',
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: horizontal,
    min: -0.376,
    max: 0,
    rate: 1.35,
    acceleration: 7.2,
  },
  // A fixed bumper skirt lets the mechanism solver meet raised HAB risers.
  {
    id: 'skirt',
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: vertical,
    min: 0,
    max: 0,
    rate: 1,
    acceleration: 1,
  },
]

const bar = (link: string, at: Vec3, half: Vec3, surface: MaterialId): LinkCollider => ({
  link,
  at,
  shape: { type: 'box', half },
  surface,
})

// The shaft passes through the lift crossbar. The wider opening on the
// scoop also has to clear the backing plate and the open fingers.
function guide(link: string, x: number, [dx, dy, dz]: Vec3, [h, w]: [number, number]) {
  return wings.flatMap((sign) => [
    bar(link, [x, (sign * (dy + h)) / 2, 0], [dx, (dy - h) / 2, dz], 'aluminum'),
    bar(link, [x, 0, (sign * (dz + w)) / 2], [dx, h, (dz - w) / 2], 'aluminum'),
  ])
}

// Nothing else touches the ground with both jacks out, so motors drive the
// rear pair. The front pair are free casters.
const foot = (link: 'jack' | 'frontJack', x: number, z: number): LinkCollider => ({
  link,
  at: [x, casters.radius + footClearance, z],
  rotation: turn(horizontal, Math.PI / 2),
  shape: { type: 'cylinder', radius: casters.radius, halfHeight: 0.022 },
  surface: 'rubber',
  wheel:
    link === 'jack' ? { motor: 'neo550', ratio: 48, efficiency: 0.8, currentLimit: 20 } : 'caster',
})
const colliders: LinkCollider[] = [
  bar('base', [0, 0.127, 0], [half, 0.0635, half], 'bumper'),
  bar('base', [-0.04, 1.178, 0], [0.025, 0.022, 0.273], 'aluminum'),
  bar('stage', [0.017, 0.924, 0], [0.022, 0.02, 0.24], 'aluminum'),
  ...guide('lift', 0.12, [0.03, 0.048, 0.222], [0.034, 0.039]),
  ...guide('sleeve', 0.156, [0.11, 0.03, 0.036], [0.027, 0.033]),
  ...guide('scoop', 0.416, [0.015, 0.073, 0.19], [0.042, 0.139]),
  bar('plunger', [-0.145, 0, 0], [0.125, 0.023, 0.029], 'aluminum'),
  // Leave 8 mm from the bore centre to the plate at full strip pressure.
  bar('plunger', [-0.02 - panelPress, 0, 0], [0.012, 0.036, 0.135], 'aluminum'),
]
const rollers: Roller[] = []
for (const sign of wings) {
  const finger = sign > 0 ? 'finger' : 'opposite'
  const z = sign * casters.half
  colliders.push(
    bar('base', [-0.04, 0.694, sign * 0.255], [0.026, 0.484, 0.021], 'aluminum'),
    bar('base', [-0.22, 0.48, sign * 0.255], [0.019, 0.261, 0.019], 'aluminum'),
    bar('stage', [0.018, 0.442, sign * 0.226], [0.021, 0.482, 0.017], 'aluminum'),
    bar('lift', [0.098, 0, sign * 0.205], [0.032, 0.109, 0.025], 'aluminum'),
    bar('lift', [0.178, 0, sign * 0.042], [0.088, 0.027, 0.003], 'aluminum'),
    bar('scoop', [0.292, 0, sign * 0.186], [0.157, 0.031, 0.017], 'aluminum'),
    bar('scoop', [0.523, 0, sign * 0.212], [0.097, 0.022, 0.012], 'aluminum'),
    bar(finger, [-0.024, 0, 0], [0.013, 0.009, 0.009], 'steel'),
    bar('jack', [casters.rear, 0.297, z], [0.018, 0.255, 0.019], 'steel'),
    bar('frontJack', [casters.front, 0.297, z], [0.018, 0.255, 0.019], 'steel'),
    foot('frontJack', casters.front, z),
    bar('skirt', [sign * 0.413, 0.087, 0], [0.006, 0.023, 0.402], 'bumper'),
    bar('skirt', [0, 0.087, sign * 0.413], [0.402, 0.023, 0.006], 'bumper'),
    foot('jack', casters.rear, z),
  )
  rollers.push(
    {
      id: 'mandrel' + sign,
      link: finger,
      at: [0, 0, 0],
      axis: vertical,
      radius: 0.027,
      wheels: [-0.012, 0.012],
      width: 0.021,
      stiffness: 2800,
      friction: 1.2,
      inward: sign > 0 ? -1 : 1,
      speed: 0.6,
      strokes: { hatch: 0.4, cargo2019: 0 },
    },
    {
      id: 'cargo' + sign,
      link: 'scoop',
      at: [cargoReach, 0, sign * 0.187],
      axis: vertical,
      radius: 0.046,
      wheels: [-0.045, 0.045],
      width: 0.042,
      stiffness: 4400,
      friction: 1.19,
      inward: sign,
      speed: 4.5,
      strokes: { hatch: 0, cargo2019: 1 },
    },
  )
}

export const robot: RobotSpec = {
  id: 'meridian-19',
  team: 1901,
  name: 'Meridian',
  credit: { url: '', terms: 'Original simulator design' },
  mass: 59,
  balance: {
    base: [-0.052, 0.239, 0],
    height: 1.178,
    moving: [
      { link: 'lift', mass: 3.7, at: [0.113, 0, 0] },
      { link: 'stage', mass: 2.1, at: [0.018, 0.442, 0] },
      { link: 'scoop', mass: 3.2, at: [0.39, 0, 0] },
      { link: 'plunger', mass: 1.45, at: [-0.081, 0, 0] },
    ],
  },
  flex: [
    {
      link: 'scoop',
      mass: 3.2,
      center: [0.39, 0, 0],
      inertia: 0.59,
      stiffness: 21500,
      damping: 222,
      travel: 0.027,
      angularStiffness: 1700,
      angularDamping: 34,
      angularTravel: 0.063,
    },
    {
      link: 'plunger',
      mass: 1.45,
      center: [-0.081, 0, 0],
      inertia: 0.035,
      stiffness: 34000,
      damping: 242,
      travel: 0.014,
      angularStiffness: 780,
      angularDamping: 6,
      angularTravel: 0.05,
    },
  ],
  half,
  drivetrain: {
    hardware: { wheelbase, driveRatio: 6.75 },
    limits: { maxSpeed: 4.45, maxOmega: 4.3, angularAcceleration: 11 },
  },
  // Estimates. Each jack carries half the robot on a rack.
  motors: {
    jack: { motor: 'neo', ratio: 18, efficiency: 0.85, currentLimit: 40, drumRadius: 0.019 },
    frontJack: { motor: 'neo', ratio: 18, efficiency: 0.85, currentLimit: 40, drumRadius: 0.019 },
  },
  joints,
  colliders,
  selfCollisions: [
    ['plunger', 'sleeve'],
    ['plunger', 'scoop'],
    ['finger', 'scoop'],
    ['opposite', 'scoop'],
  ],
  rollers,
  pockets: [
    {
      piece: 'hatch',
      link: 'plunger',
      at: [0, 0, 0],
      rotation: turn([0, 0, 1], Math.PI / 2),
      within: 0.035,
    },
    { piece: 'cargo2019', link: 'scoop', at: [cargoReach, 0, 0], within: 0.062 },
  ],
  poses: {
    stow: ballPose(0.55),
    preload: [hatchHeight, 0, closed, 0, 0, -0.376, 0],
    defense: [hatchHeight, 0, open, 0, 0, -0.376, 0],
    'Hatch 1': panelPose(hatchHeight),
    'Hatch 2': panelPose(hatchHeight + pitch),
    'Hatch 3': panelPose(hatchHeight + 2 * pitch),
    'Cargo ship': ballPose(1.086),
    'Port 1': ballPose(portHeight + 0.027),
    'Port 2': ballPose(portHeight + pitch + 0.027),
    'Port 3': ballPose(portHeight + 2 * pitch + 0.027),
    Chute: ballPose(1.118),
    Floor: ballPose(ballRadius),
  },
  handles: { hatch: poses.slice(0, 3), cargo2019: poses.slice(3) },
}
