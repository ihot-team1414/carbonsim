import type { RobotSpec } from '../../../shared/robot'
import {
  makePrototype,
  prototypeDefaults,
  prototypeRanges,
  type PrototypeOptions,
} from '../../../shared/robot/prototype'
import type { Piece } from '../pieces'

export const fields = {
  gap: ['Roller gap', 'mm'],
  rollerDiameter: ['Roller diameter', 'mm'],
  frameLength: ['Frame length', 'mm'],
  frameWidth: ['Frame width', 'mm'],
  mass: ['Robot mass', 'kg'],
  driveRatio: ['Drive ratio', ':1'],
  reach: ['Arm reach', 'mm'],
  lift: ['Lift travel', 'mm'],
  angle: ['Shot angle', '°'],
  intakeSpeed: ['Intake speed', 'm/s'],
  ejectSpeed: ['Eject speed', 'm/s'],
  pull: ['Pull per shaft', 'N'],
  team: ['Team number', ''],
} as const

export type Field = keyof typeof fields
export const scale = (field: Field) => (fields[field][1] === 'mm' ? 1000 : 1)
export const display = (v: number) => +v.toPrecision(12)

export function inRange(key: keyof typeof prototypeRanges, value: number) {
  const [min, max] = prototypeRanges[key]
  return value >= min && value <= max
}

/** The pickup starts with no rotation and the origin half a thickness above the floor.
 * A cone's origin is at its base, and a noodle lies across the intake. */
export function fitsIntake({ draft: { base, size }, stand }: Piece) {
  return (
    base !== 'cone' &&
    base !== 'noodle' &&
    base !== 'custom' &&
    inRange('diameter', size.width / 1000) &&
    inRange('diameter', size.depth / 1000) &&
    inRange('thickness', size.height / 1000) &&
    Math.abs(stand * 2000 - size.height) < 1e-6
  )
}

export function forPiece(
  piece: Piece,
  previous: PrototypeOptions = prototypeDefaults,
): PrototypeOptions {
  const { width, height, depth } = piece.draft.size
  // In the starting orientation X (width) sets the backstop and Z (depth)
  // spans the rollers. They can differ for a box made in the piece editor.
  const gap = (depth * prototypeDefaults.gap) / prototypeDefaults.diameter
  return {
    ...previous,
    piece: piece.id,
    diameter: width / 1000,
    thickness: height / 1000,
    gap: Math.round(gap * 10) / 10000,
  }
}

export function checkDesign(design: PrototypeOptions) {
  if (!design.name.trim()) return { error: 'Enter a robot name.', field: 'name' }
  for (const field of Object.keys(fields) as Field[]) {
    if (!inRange(field, design[field])) {
      const [label, unit] = fields[field]
      const [min, max] = prototypeRanges[field].map((v) => display(v * scale(field)))
      const suffix = unit && unit !== ':1' ? ' ' + unit : ''
      return { error: `${label} must be between ${min} and ${max}${suffix}.`, field }
    }
  }
  if (!Number.isInteger(design.team)) return { error: 'Use a whole team number.', field: 'team' }
  try {
    return { spec: makePrototype({ ...design, name: design.name.trim() }) }
  } catch (error) {
    const text = error instanceof Error ? error.message : 'Check the robot dimensions.'
    return { error: text, field: text.includes('reach') ? 'reach' : undefined }
  }
}

export function robotFile(spec: RobotSpec) {
  return new File([JSON.stringify(spec, null, 2) + '\n'], spec.id + '.json', {
    type: 'application/json',
  })
}
