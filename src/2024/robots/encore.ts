// Team 1414's 2024 robot as data, measured from the mesh in public/2024. Encore
// itself does not use this. It keeps its own Note handling in notes.ts.
import { cos, sin, turn } from '../../../shared/physics/rigid/math'
import type { LinkCollider, Quat, RobotSpec, Roller, Vec3 } from '../../../shared/robot'
import { robot2024 as cad } from '../calibration'
import { SHOOTER } from '../notes'

const pivot = cad.shooterPivot
/** A point in the robot frame, seen from the shooter's pivot. */
const onShooter = ([x, y, z]: Vec3): Vec3 => [
  +(x - pivot[0]).toFixed(5),
  +(y - pivot[1]).toFixed(5),
  z,
]
const place = (link: string, at: Vec3) => (link === 'shooter' ? onShooter(at) : at)
const box = (link: string, at: Vec3, half: Vec3, rotation?: Quat): LinkCollider => ({
  link,
  at: place(link, at),
  rotation,
  shape: { type: 'box', half },
})
/** A flat part drawn as [x, y] corners and given a thickness across the robot. */
const plate = (
  corners: readonly (readonly [number, number])[],
  from: number,
  to: number,
  link = 'base',
) =>
  [1, -1].map((side): LinkCollider => ({
    link,
    at: place(link, [0, 0, 0]),
    shape: {
      type: 'hull',
      points: [from, to].flatMap((z) => corners.map(([x, y]): Vec3 => [x, y, side * z])),
    },
  }))

// Every shaft is a tube of about 32 mm with a grippy sleeve.
const tube = 0.0163
function shaft(id: string, link: 'base' | 'shooter', x: number, y: number, side: 'over' | 'under') {
  return (half: number, count: number, more: Partial<Roller> = {}): Roller => {
    const pitch = (2 * half) / count
    return {
      id,
      link,
      at: place(link, [x, y, 0]),
      axis: [0, 0, 1],
      radius: tube,
      wheels: Array.from({ length: count }, (_, i) => +((i - (count - 1) / 2) * pitch).toFixed(4)),
      width: +pitch.toFixed(4),
      // Estimate. A sleeve 2 mm thick on metal hardly gives, so the foam does.
      stiffness: 60000,
      friction: 1.1, // estimate, grip tape on foam
      inward: side === 'over' ? -1 : 1,
      speed: 3, // m/s, estimate. SHOOTER.intakeSeconds needs at least 1.6.
      pull: 150, // N, estimate for a Kraken
      strokes: { note: 1, shoot: -1 },
      ...more,
    }
  }
}
// Four shafts of compliant wheels throw the Note. They wait while it loads.
const flywheel = (id: string, x: number, y: number, side: 'over' | 'under') =>
  shaft(
    id,
    'shooter',
    x,
    y,
    side,
  )(0.05, 8, {
    radius: 0.0254,
    wheels: [-133, -121, -108, -95, 95, 108, 121, 133].map((mm) => mm / 1000),
    width: 0.011,
    stiffness: 600, // estimate. Two-inch wheels, soft enough to give 7 mm each.
    speed: 14, // m/s, estimate
    pull: 400, // N, mostly from the energy already in the wheels
    strokes: { note: 0, shoot: -1 },
  })

// The shooter's channel leans this far up toward the back in the CAD pose. Digits
// past these depend on whose arctangent measured it.
const pitch = +cad.pitch.toFixed(6)
const lean = turn([0, 0, 1], -pitch)
// Its sides squeeze a 356 mm ring into an oval 280 mm wide. They start 178 mm from
// the middle and close to 140 mm over the first 5 cm, as in the mesh. `along`
// runs toward the flywheels from the middle of the channel and `up` is square to it.
const channel = [1, -1].map((side): LinkCollider => {
  const c = cos(pitch),
    s = sin(pitch)
  const outline = [
    [-0.205, 0.183],
    [-0.15, 0.14],
    [0.17, 0.14],
    [0.17, 0.183],
  ]
  return {
    link: 'shooter',
    at: onShooter([0.092, 0.2755, 0]),
    shape: {
      type: 'hull',
      points: [-0.03, 0.02].flatMap((up) =>
        outline.map(([along, z]): Vec3 => [
          +(-along * c + up * s).toFixed(5),
          +(along * s + up * c).toFixed(5),
          side * z,
        ]),
      ),
    },
  }
})
const travel = (angle: number) => +(angle - cad.pitch).toFixed(4)

export const encore: RobotSpec = {
  id: 'encore',
  team: 1414,
  name: 'Encore',
  credit: { url: 'https://www.thebluealliance.com/team/1414/2024', terms: 'Team 1414' },
  half: cad.halfWidth,
  mass: 52,
  joints: [
    {
      id: 'shooter',
      type: 'revolute',
      origin: pivot,
      // Positive tips the rear of the shooter up.
      axis: [0, 0, -1],
      min: travel(SHOOTER.low),
      max: travel(SHOOTER.ampHigh),
      rate: SHOOTER.slew,
      acceleration: 20, // estimate
    },
  ],
  colliders: [
    // Bumpers on three sides. The front is open for the intake.
    box('base', [0.012, 0.131, 0.419], [0.4095, 0.0665, 0.0445]),
    box('base', [0.012, 0.131, -0.419], [0.4095, 0.0665, 0.0445]),
    box('base', [-0.355, 0.131, 0], [0.0445, 0.0665, 0.4]),
    box('base', [0.026, 0.07, 0.359], [0.336, 0.051, 0.0155]),
    box('base', [0.026, 0.07, -0.359], [0.336, 0.051, 0.0155]),
    box('base', [0.1525, 0.045, 0], [0.0125, 0.026, 0.343]),
    box('base', [0.413, 0.109, 0], [0.0127, 0.0127, 0.3685]),
    // Side plates of the feeder, then the guides that fill the wider intake.
    ...plate(
      [
        [0.108, 0.076],
        [0.267, 0.076],
        [0.426, 0.097],
        [0.426, 0.242],
        [0.276, 0.242],
        [0.108, 0.112],
      ],
      0.1905,
      0.2035,
    ),
    ...plate(
      [
        [0.305, 0.055],
        [0.318, 0.055],
        [0.376, 0.105],
        [0.365, 0.12],
        [0.305, 0.12],
      ],
      0.215,
      0.362,
    ),
    // Polycarbonate above and below the channel, and its sides.
    box('shooter', [0.075, 0.25, 0], [0.0945, 0.0015, 0.119], lean),
    box('shooter', [0.109, 0.301, 0], [0.081, 0.0015, 0.17], lean),
    ...channel,
    // Plates over the sides of the ring, past the ends of the front roller.
    ...plate(
      [
        [0.218, 0.319],
        [0.242, 0.276],
        [0.334, 0.242],
        [0.373, 0.257],
        [0.384, 0.289],
        [0.266, 0.338],
      ],
      0.143,
      0.152,
      'shooter',
    ),
  ],
  rollers: [
    shaft('front lower', 'base', 0.3272, 0.0254, 'under')(0.363, 12),
    shaft('front upper', 'base', 0.3874, 0.073, 'over')(0.363, 12),
    shaft('feeder lower', 'base', 0.301, 0.0972, 'under')(0.156, 6),
    shaft('feeder upper', 'base', 0.3612, 0.1449, 'over')(0.156, 6),
    shaft('ramp lower', 'base', 0.2849, 0.141, 'under')(0.156, 6),
    // Around the shooter's pivot. It turns the Note back into the channel.
    shaft('ramp upper', 'base', 0.3351, 0.2168, 'over')(0.156, 6),
    shaft('shooter lower', 'shooter', 0.1902, 0.1924, 'under')(0.1525, 6),
    shaft('shooter front', 'shooter', 0.2848, 0.2367, 'over')(0.117, 4),
    shaft('shooter upper', 'shooter', 0.2138, 0.265, 'over')(0.1175, 4),
    flywheel('flywheel rear lower', -0.1204, 0.3087, 'under'),
    flywheel('flywheel front lower', -0.0495, 0.2806, 'under'),
    flywheel('flywheel rear upper', -0.0875, 0.3914, 'over'),
    flywheel('flywheel front upper', -0.0167, 0.3633, 'over'),
  ],
  pockets: [
    {
      piece: 'note',
      link: 'shooter',
      at: onShooter(cad.held),
      rotation: lean,
      within: 0.04,
    },
  ],
  poses: {
    stow: [0],
    intake: [0],
    // Backed up to the Subwoofer, or to the Amp's wall at 17% power. The middle of
    // the angles that score in trials with a bending Note.
    subwoofer: [travel((50 * Math.PI) / 180)],
    podium: [travel((36 * Math.PI) / 180)],
    amp: [travel((104 * Math.PI) / 180)],
  },
  handles: { note: ['intake', 'subwoofer', 'podium', 'amp'] },
  rear: ['subwoofer', 'podium'],
}
