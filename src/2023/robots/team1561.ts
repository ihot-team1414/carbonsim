import type { RobotSpec } from '../../../shared/robot'
import type { CadSource } from '../../../shared/robot/cad'
import { box, row, tilt } from './parts'

// Zero is the released CAD pose, with the shooter folded back at 45°.
export const team1561: RobotSpec = {
  id: '1561',
  team: 1561,
  name: 'Duck N’ Cover V2',
  credit: {
    url: 'https://www.chiefdelphi.com/t/1561-cad-release-and-season-overview/436896',
    terms: 'No licence stated',
  },
  half: 0.3908,
  mass: 39,
  joints: [
    {
      id: 'shooter',
      type: 'revolute',
      origin: [0.2023, 0.1961, 0],
      axis: [0, 0, 1],
      min: -2.5,
      max: 0,
      rate: 5,
      acceleration: 30,
    },
  ],
  colliders: [
    box('base', [0, 0.107, 0], [0.3908, 0.0635, 0.3908]),
    box('base', [0.101, 0.17, 0.117], [0.127, 0.126, 0.002]),
    box('base', [0.101, 0.17, -0.117], [0.127, 0.126, 0.002]),
    box('base', [-0.241, 0.127, 0], [0.038, 0.084, 0.09]),
    box('base', [0.085, 0.156, 0], [0.031, 0.06, 0.252], -7),
    box('shooter', [-0.216, 0.216, 0.22], [0.203, 0.025, 0.013], -45),
    box('shooter', [-0.216, 0.216, -0.212], [0.203, 0.025, 0.013], -45),
    box('shooter', [-0.043, 0.043, 0.144], [0.092, 0.025, 0.013], -45),
    box('shooter', [-0.043, 0.043, -0.136], [0.092, 0.025, 0.013], -45),
    box('shooter', [-0.396, 0.101, 0.006], [0.133, 0.003, 0.17], -45),
  ],
  rollers: [
    {
      id: 'outer',
      link: 'shooter',
      at: [-0.3413, 0.3413, 0],
      axis: [0, 0, 1],
      radius: 0.0381,
      wheels: row(7, 0.0508, 0.003),
      width: 0.0254,
      stiffness: 2400,
      friction: 1.1,
      inward: -1,
      speed: 9,
    },
    {
      id: 'inner',
      link: 'shooter',
      at: [-0.1617, 0.1617, 0],
      axis: [0, 0, 1],
      radius: 0.0381,
      wheels: row(7, 0.0508, 0.004),
      width: 0.0254,
      stiffness: 2400,
      friction: 1.1,
      inward: 1,
      speed: 9,
    },
  ],
  pockets: [{ piece: 'cube', link: 'shooter', at: [-0.3541, 0.1489, 0], rotation: tilt(45) }],
  poses: {
    stow: [0],
    'ground:cube': [-2.356],
    'high:cube': [0],
    'mid:cube': [0],
    'hybrid:cube': [-1],
  },
  // It lobs cubes from the stowed angle. Speeds are worked out for these arcs.
  shots: {
    'high:cube': { speed: 5.35, direction: [Math.SQRT1_2, Math.SQRT1_2, 0] },
    'mid:cube': { speed: 4.06, direction: [Math.SQRT1_2, Math.SQRT1_2, 0] },
    'hybrid:cube': { speed: 2.2, direction: [Math.SQRT1_2, Math.SQRT1_2, 0] },
  },
  standoff: { 'high:cube': 0.3 },
  handles: { cube: ['ground:cube', 'high:cube', 'mid:cube', 'hybrid:cube'] },
  mesh: 'robots/1561.bin',
}

export const cad: CadSource = {
  file: 'cad/2023-public/1561.step',
  front: '+y',
  up: '+z',
  bumpers: '^Bumper',
  treads: 'Tread, Blue',
  links: [['^Shooter Assembly', 'shooter']],
  drop: 'Cube|M3 BHTS|PCB',
  inner: 'Swerve Module|Falcon|REV-11|roboRIO|Battery|SW-005|Limelight|Pigeon',
  finishes: [
    ['^Bumper', 'bumper#'],
    ['hex wheel|Tread', 'rubber#26272a'],
    // Smoked polycarbonate in the team's release render.
    ['Polycarbonate Back Curve', 'clear#6b5644'],
    ['Polycarbonate Plate|Swerve Cover', 'plastic#4a3a2f'],
    ['RSL', 'light#ff8a1a'],
    ['Motor, Falcon', 'metal#2b2d31'],
  ],
}
