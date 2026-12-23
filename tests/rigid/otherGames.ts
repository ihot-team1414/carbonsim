// Two games the engine has never heard of. Nothing here comes from Carbon.
import { note } from '../../src/2024/pieces'
import { cos, sin, type PieceSpec, type WorldSpec } from '../../shared/physics/rigid'
import type { RobotSpec, Roller, Vec3 } from '../../shared/robot'

// 2024 -------------------------------------------------------------------

const ring = { tube: 0.0254 }
export const encoreFloor: WorldSpec = {
  pieces: { note },
  fixtures: [
    {
      id: 'carpet',
      parts: [{ shape: { type: 'box', half: [8, 0.5, 8] }, at: [0, -0.5, 0] }],
    },
    { id: 'wall', parts: [{ shape: { type: 'box', half: [0.2, 1, 8] }, at: [4.2, 1, 0] }] },
  ],
}

// Rollers under the front bumper drag a Note onto a ramp through the chassis.
const slope = 0.25 // rad
const rampFoot: Vec3 = [0.34, 0.001, 0]
/** A point along the ramp and a distance square to it, in the robot's frame. */
const up = (along: number, off: number): Vec3 => [
  rampFoot[0] - along * cos(slope) + off * sin(slope),
  rampFoot[1] + along * sin(slope) + off * cos(slope),
  0,
]
const lean = [0, 0, -sin(slope / 2), cos(slope / 2)] as const
const over = (id: string, at: Vec3): Roller => ({
  id,
  link: 'base',
  at,
  axis: [0, 0, 1],
  radius: 0.025,
  wheels: [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((i) => i * 0.045),
  width: 0.04,
  stiffness: 1200,
  friction: 1.2,
  inward: -1,
  speed: 4,
})
export const underBumper: RobotSpec = {
  id: 'under-bumper',
  team: 0,
  name: 'Under-bumper intake',
  credit: { url: '', terms: '' },
  half: 0.45,
  mass: 55,
  joints: [],
  colliders: [
    // Bumpers clear a Note lying flat. The sides are closed.
    { link: 'base', at: [0.41, 0.135, 0], shape: { type: 'box', half: [0.04, 0.065, 0.45] } },
    { link: 'base', at: [0, 0.11, 0.38], shape: { type: 'box', half: [0.45, 0.09, 0.07] } },
    { link: 'base', at: [0, 0.11, -0.38], shape: { type: 'box', half: [0.45, 0.09, 0.07] } },
    {
      link: 'base',
      at: up(0.28, -0.004),
      rotation: lean,
      shape: { type: 'box', half: [0.28, 0.004, 0.3] },
    },
    {
      link: 'base',
      at: up(0.56, 0.05),
      rotation: lean,
      shape: { type: 'box', half: [0.004, 0.06, 0.3] },
    },
  ],
  rollers: [
    over('front', [0.4, 0.062, 0]),
    over('ramp 1', up(0.05, 0.062)),
    over('ramp 2', up(0.2, 0.062)),
    over('ramp 3', up(0.4, 0.062)),
  ],
  pockets: [{ piece: 'note', link: 'base', at: up(0.36, ring.tube), rotation: lean, within: 0.04 }],
  poses: { stow: [] },
  handles: { note: ['stow'] },
}

// A game that does not exist ------------------------------------------------

// Two discs joined by a thin core, picked up by wheels on upright shafts and
// dropped into an open bucket.
const spoolMass = 0.4
export const spool: PieceSpec = {
  body: [
    { shape: { type: 'cylinder', halfHeight: 0.012, radius: 0.11 }, at: [0, 0.012, 0] },
    { shape: { type: 'cylinder', halfHeight: 0.07, radius: 0.045 }, at: [0, 0.094, 0] },
    { shape: { type: 'cylinder', halfHeight: 0.012, radius: 0.11 }, at: [0, 0.176, 0] },
  ],
  mass: spoolMass,
  center: [0, 0.094, 0],
  inertia: [spoolMass * 0.0082, spoolMass * 0.0052, spoolMass * 0.0082],
  material: { friction: 0.4, restitution: 0.3 },
  skin: { stiffness: 20000 },
  axis: [0, 1, 0],
}
const bucket = { x: 2, half: 0.3, wall: 0.01, height: 0.5 }
const side = (x: number, z: number, hx: number, hz: number) =>
  ({
    shape: { type: 'box', half: [hx, bucket.height / 2, hz] },
    at: [bucket.x + x, bucket.height / 2, z],
  }) as const
export const yard: WorldSpec = {
  pieces: { spool },
  surfaces: { ice: { friction: 0.2, restitution: 1 } },
  fixtures: [
    {
      id: 'floor',
      parts: [{ shape: { type: 'box', half: [6, 0.5, 6] }, at: [0, -0.5, 0], surface: 'ice' }],
    },
    {
      id: 'bucket',
      parts: [
        side(-bucket.half, 0, bucket.wall, bucket.half),
        side(bucket.half, 0, bucket.wall, bucket.half),
        side(0, -bucket.half, bucket.half, bucket.wall),
        side(0, bucket.half, bucket.half, bucket.wall),
      ],
    },
  ],
  regions: [
    {
      id: 'bucket',
      volume: {
        shape: { type: 'box', half: [bucket.half, bucket.height / 2, bucket.half] },
        at: [bucket.x, bucket.height / 2, 0],
      },
      clear: true,
    },
  ],
}
const upright = (id: string, z: number): Roller => ({
  id,
  link: 'lift',
  at: [0.62, 0, z],
  axis: [0, 1, 0],
  radius: 0.05,
  wheels: [-0.03, 0.03],
  width: 0.025,
  stiffness: 2500,
  friction: 1,
  // Seen from above, the two shafts turn against each other.
  inward: z > 0 ? 1 : -1,
  speed: 1.5,
})
export const forklift: RobotSpec = {
  id: 'forklift',
  team: 0,
  name: 'Lift with upright wheels',
  credit: { url: '', terms: '' },
  half: 0.4,
  mass: 50,
  joints: [
    {
      id: 'lift',
      type: 'prismatic',
      origin: [0, 0.094, 0],
      axis: [0, 1, 0],
      min: 0,
      max: 0.9,
      rate: 1.2,
      acceleration: 6,
    },
  ],
  colliders: [
    { link: 'base', at: [0, 0.12, 0], shape: { type: 'box', half: [0.4, 0.07, 0.4] } },
    { link: 'lift', at: [0.495, 0, 0], shape: { type: 'box', half: [0.01, 0.095, 0.2] } },
  ],
  rollers: [upright('left', -0.087), upright('right', 0.087)],
  pockets: [],
  poses: { low: [0], high: [0.75] },
  handles: { spool: ['low', 'high'] },
}
