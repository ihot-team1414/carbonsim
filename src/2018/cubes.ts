import type { Alliance, GamePiece } from '../../shared/game'
import { pieceMaterial } from '../../shared/materials'
import { turn, type RigidWorld } from '../../shared/physics/rigid'
import {
  center,
  cubeHeight as h,
  cubeMass as mass,
  cubeWidth as w,
  fenceHalfX,
  forward,
  fromWall,
  inch,
  sides,
  switchX,
} from './dimensions'
import { pocket, preload } from './robot'

// Rectangular milk crate. Approximate the inertia with a uniform solid, and the
// cover rounding with a 12 mm edge. §3.8 dimensions include that edge.
const inertia = (mass * (w * w + h * h)) / 12
export const pieces = {
  powerCube: {
    name: 'Power Cube',
    style: 'powerCube',
    material: 'powerCube',
    // AndyMark crate + cover extrema. Fit and grip of the nylon are estimates.
    tolerance: {
      mass: [1.456 / mass, 1.492 / mass],
      size: [0.997, 1.003],
      friction: [0.95, 1.05],
    },
    limits: {
      mass: [1.456 / mass, 1.492 / mass],
      size: [0.992, 1.008],
      friction: [0.9, 1.1],
    },
    spec: {
      body: [{ shape: { type: 'box', half: [w / 2, h / 2, w / 2], round: 0.012 } }],
      mass,
      inertia: [inertia, (mass * w * w) / 6, inertia],
      drag: 0.053,
      ...pieceMaterial('powerCube'),
    },
  },
} satisfies Record<string, GamePiece>

export function stageCubes(world: RigidWorld) {
  for (const side of sides) {
    for (let row = 0; row < 6; row++) {
      world.add('powerCube', {
        position: [
          fromWall(side, switchX + fenceHalfX + w / 2 + 0.004),
          h / 2,
          center + (row - 2.5) * 28 * inch,
        ],
      })
    }
    // Three triangular layers of 6, 3 and 1, all justified at the switch.
    for (let layer = 0; layer < 3; layer++) {
      for (let file = 0; file < 3 - layer; file++) {
        const count = 3 - layer - file
        for (let row = 0; row < count; row++) {
          world.add('powerCube', {
            position: [
              fromWall(side, switchX - fenceHalfX - (file + 0.5) * (w + 0.003)),
              (layer + 0.5) * h,
              center + (row - (count - 1) / 2) * (w + 0.003),
            ],
          })
        }
      }
    }
  }
}

export function loadRobot(world: RigidWorld, side: Alliance, slot: number) {
  const r = world.robots[slot],
    { x, z, yaw } = r.chassis
  world.add('powerCube', {
    position: [x + forward(side) * pocket, preload, z],
    rotation: turn([0, 1, 0], -yaw),
  })
  r.intake()
}
