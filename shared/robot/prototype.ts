// A two-axis manipulator on a four-module swerve. SI, except for the
// user-facing shot angle. The floor pose is also the construction datum.
import { materials, wheelMaterial, type MaterialId, type WheelMaterialId } from '../materials'
import { readRobotSpec } from './validate'
import type { LinkCollider, RobotSpec, Roller, Vec3 } from './index'

export const prototypeRanges = {
  team: [0, 99999],
  frameLength: [0.5, 1.1],
  frameWidth: [0.5, 1.1],
  mass: [20, 100],
  driveRatio: [3, 15],
  diameter: [0.05, 0.56],
  thickness: [0.04, 0.56],
  gap: [0.025, 0.64],
  rollerDiameter: [0.04, 0.15],
  intakeSpeed: [0.05, 20],
  ejectSpeed: [0.05, 40],
  pull: [2, 250],
  lift: [0.2, 1.6],
  reach: [0.32, 0.9],
  angle: [0, 80],
} as const

export type PrototypeOptions = Record<keyof typeof prototypeRanges, number> & {
  id: string
  name: string
  piece: string
  rollerMaterial: WheelMaterialId
}

export const prototypeDefaults: Readonly<PrototypeOptions> = Object.freeze({
  id: 'kickoff-1',
  name: 'Kickoff prototype',
  team: 0,
  frameLength: 0.76,
  frameWidth: 0.68,
  mass: 52,
  driveRatio: 6.12,
  piece: 'fuel',
  diameter: 0.15,
  thickness: 0.15,
  gap: 0.13,
  rollerDiameter: 0.0762,
  rollerMaterial: 'compliantWheel',
  intakeSpeed: 2,
  ejectSpeed: 6,
  pull: 60,
  lift: 0.9,
  reach: 0.48,
  angle: 32,
})

function dimensions(options: Partial<PrototypeOptions>) {
  if (!options || typeof options !== 'object' || Array.isArray(options))
    throw new TypeError('Robot options must be an object')
  for (const key of Object.keys(options))
    if (!Object.hasOwn(prototypeDefaults, key)) throw new RangeError(`Unknown robot option ${key}`)
  const d = { ...prototypeDefaults, ...options }
  if (options.diameter !== undefined) {
    if (options.thickness === undefined) d.thickness = d.diameter
    if (options.gap === undefined)
      d.gap = d.diameter * (prototypeDefaults.gap / prototypeDefaults.diameter)
  }
  for (const key of Object.keys(prototypeRanges) as (keyof typeof prototypeRanges)[]) {
    const [min, max] = prototypeRanges[key]
    if (!Number.isFinite(d[key]) || d[key] < min || d[key] > max)
      throw new RangeError(`${key} must be between ${min} and ${max}`)
  }
  if (
    typeof d.rollerMaterial !== 'string' ||
    !Object.hasOwn(materials, d.rollerMaterial) ||
    !materials[d.rollerMaterial].wheel
  )
    throw new RangeError('rollerMaterial must name a wheel material')
  // Bench recordings keep 40 characters of a program name. The mechanism
  // reserves a trailing " out" for the reverse of an intake stroke.
  if (typeof d.piece !== 'string' || d.piece.length > 40 || d.piece.endsWith(' out'))
    throw new RangeError('piece must be an ID of at most 40 characters without a trailing " out"')
  return d
}

const box = (
  link: string,
  at: Vec3,
  half: Vec3,
  surface: MaterialId = 'aluminum',
): LinkCollider => ({ link, at, shape: { type: 'box', half }, surface })

/** Frame dimensions exclude pads. Reach is the forward offset from the pivot
 * to the two shafts at floor. Gap measures the air between unloaded treads. */
export function makePrototype(options: Partial<PrototypeOptions> = {}): RobotSpec {
  const d = dimensions(options)
  const { piece, lift, reach, thickness, diameter, gap } = d
  const pad = 0.084
  const half = d.frameWidth / 2 + pad
  const halfLength = d.frameLength / 2 + pad
  const pivot = d.frameLength / 2 - 0.11
  const shoulder = Math.max(0.32, thickness / 2 + 0.12)
  const mast = pivot - 0.17
  const side = d.frameWidth / 2 - 0.075
  const top = shoulder + lift + 0.12
  const radius = d.rollerDiameter / 2
  const shaft = gap / 2 + radius
  const cheek = shaft + radius + 0.016
  const seat = thickness / 2 - shoulder
  // Clear the lower shaft bearing on a thin disc. Use a single wheel where
  // there isn't room for a pair of treads and the spacer between them.
  const band = Math.max(0.031, thickness / 2)
  const wheelY = band - shoulder
  const width = Math.min(0.038, 2 * (band - 0.024))
  const wheels = thickness >= 0.14 ? [-0.024, 0.024] : [0]
  const speed = Math.max(d.intakeSpeed, d.ejectSpeed)
  const stop = reach - Math.max(diameter / 2, radius) - 0.01
  // Leave 12 mm behind the plate for the straight-path clearance check.
  const clearance = pivot + stop - 0.008 - halfLength
  if (clearance < 0.012 - 1e-9) {
    const minimum = Math.ceil((reach + 0.012 - clearance) * 1000 - 1e-6)
    throw new RangeError(`Increase reach to at least ${minimum} mm to clear the front bumper`)
  }

  const colliders: LinkCollider[] = [
    box('base', [0, 0.127, 0], [halfLength, 0.0635, half], 'bumper'),
    box('base', [mast, top, 0], [0.022, 0.013, side + 0.019]),
    box('lift', [pivot - 0.1, shoulder, 0], [0.016, 0.021, Math.max(side, cheek + 0.04)]),
    box('arm', [stop, seat, 0], [0.008, Math.min(0.07, thickness * 0.38), cheek], 'uhmw'),
  ]
  const rollers: Roller[] = []
  for (const s of [-1, 1] as const) {
    const z = s * cheek
    // Twin rails, moving carriage, pivoted beams and the dropped forks.
    colliders.push(
      box('base', [mast, (top + 0.18) / 2, s * side], [0.022, (top - 0.18) / 2, 0.019]),
      box('lift', [pivot - 0.052, shoulder, s * (cheek + 0.027)], [0.073, 0.025, 0.012]),
      box('arm', [reach / 2, 0, z], [reach / 2, 0.021, 0.012]),
      box('arm', [reach, seat / 2, z], [0.012, -seat / 2 + 0.012, 0.008]),
      box('arm', [(reach + stop) / 2, seat, z], [(reach - stop) / 2, 0.012, 0.008]),
    )
    rollers.push({
      id: s < 0 ? 'left' : 'right',
      link: 'arm',
      at: [reach, wheelY, s * shaft],
      axis: [0, 1, 0],
      inward: s,
      radius,
      width,
      wheels,
      ...wheelMaterial(d.rollerMaterial),
      speed,
      pull: d.pull,
      strokes: {
        [piece]: d.intakeSpeed / speed,
        [`${piece} out`]: d.ejectSpeed / speed,
        // A separate throw program exposes the full-speed button on the
        // Bench even with only one kind of piece in the feed selector.
        [piece === 'shoot' ? 'launch' : 'shoot']: d.ejectSpeed / speed,
      },
    })
  }
  // The outer end must stay in front of the mast even on a long arm.
  // sin(a) <= a leaves at least 33 mm behind the top edge of the beam.
  const stow = Math.PI / 2 + Math.min(Math.PI / 18, 0.094 / reach)
  const robot: RobotSpec = {
    id: d.id,
    name: d.name,
    team: d.team,
    appearance: 'competition',
    credit: { url: '', terms: '' },
    half,
    halfLength,
    mass: d.mass,
    // Design estimates. Keep the battery and drive low and move the carriage
    // and intake with their actual links, even during a blocked travel.
    balance: {
      base: [-0.045, 0.2, 0],
      height: top + 0.013,
      moving: [
        { link: 'lift', mass: d.mass * 0.08, at: [pivot - 0.1, shoulder, 0] },
        { link: 'arm', mass: d.mass * 0.1, at: [0.64 * reach, 0.4 * seat, 0] },
      ],
    },
    flex: [
      {
        link: 'arm',
        mass: d.mass * 0.1,
        center: [0.64 * reach, 0.4 * seat, 0],
        inertia: (d.mass * 0.1 * (reach ** 2 + seat ** 2)) / 3,
        stiffness: 18000,
        damping: 220,
        travel: 0.026,
        angularStiffness: 1000,
        angularDamping: 16,
        angularTravel: 0.065,
      },
    ],
    drivetrain: {
      hardware: {
        wheelbase: d.frameLength / 2 - 0.07,
        trackwidth: d.frameWidth / 2 - 0.07,
        wheelRadius: 0.0508,
        driveRatio: d.driveRatio,
        power: { grip: 1.05, openVolts: 12.6, resistance: 0.016, supplyLimit: 50 },
      },
    },
    joints: [
      {
        id: 'lift',
        type: 'prismatic',
        origin: [0, 0, 0],
        axis: [0, 1, 0],
        min: 0,
        max: lift,
        rate: 1.4,
        acceleration: 5,
      },
      {
        id: 'arm',
        parent: 'lift',
        type: 'revolute',
        origin: [pivot, shoulder, 0],
        axis: [0, 0, 1],
        min: 0,
        max: stow,
        rate: 2.8,
        acceleration: 9,
      },
    ],
    colliders,
    selfCollisions: [
      ['arm', 'base'],
      ['lift', 'base'],
    ],
    rollers,
    pockets: [{ piece, link: 'arm', at: [reach, seat, 0] }],
    poses: {
      stow: [0, stow],
      floor: [0, 0],
      carry: [Math.min(0.28, lift / 2), 0],
      high: [lift, 0],
      shoot: [lift, (d.angle * Math.PI) / 180],
    },
    handles: { [piece]: ['floor', 'carry', 'high', 'shoot'] },
  }
  // Rebuild through the same public boundary as a file opened in the bench.
  const { spec, problems } = readRobotSpec(robot)
  if (!spec) throw new RangeError(problems.join('\n'))
  return spec
}
