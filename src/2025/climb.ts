import { CAGE } from './field'
import { design, inch } from './design'

const { atan2, cos, min, sin } = Math

// Statics of a robot hanging from one deep Cage. Two arms hold the near pipes
// at a fixed height on the Cage. As the arms return, the Cage leans over the
// rear saddle. The chain runs straight up from the eyebolt, so the mass centre
// settles under that eye. All coordinates are in the robot frame, x and height.
export const EYE = 29.37 * inch
const spacing = 3 * inch // near pipes to the axis of the Cage
const [pivotX, pivotZ] = design.climberPivot
// Pin at the end of an arm that has swung `angle` out from home.
export const armPin = (angle: number) => {
  const a = design.climberHome + angle
  return [pivotX - design.climberArm * sin(a), pivotZ - design.climberArm * cos(a)] as const
}
// Near pipe held by the swivel head, which stays square to a leaning Cage.
export const heldPipe = (angle: number, lean = 0) => {
  const [x, z] = armPin(angle)
  return [x - design.pinToPipe * cos(lean), z + design.pinToPipe * sin(lean)] as const
}

// Cage centre behind the robot when its near face touches the rear bumper.
export const LATCH_X = -(design.nose + CAGE.half)
const grip = armPin(design.climberOut)[1]

export type Hang = {
  /** Robot displacement along its own nose while the hooks return. */
  slide: number
  lift: number
  /** Nose-down rotation about the robot's origin on the carpet. */
  pitch: number
  clearance: number
  eye: readonly [number, number]
}
export function hang(progress = 1, cg: readonly [number, number] = design.cg): Hang {
  // Position of the eye for a Cage that has leaned by a share of its angle.
  const lean = design.cageLean * progress
  const angle = design.climberOut * (1 - progress)
  const hook = heldPipe(angle, lean)
  const run = EYE - grip
  const eye = [
    hook[0] - spacing * cos(lean) + run * sin(lean),
    hook[1] + spacing * sin(lean) + run * cos(lean),
  ] as const
  // Until the wheels leave the carpet the robot stays level. After that the
  // pitch grows to the free equilibrium in proportion to the lift.
  const free = atan2(cg[0] - eye[0], eye[1] - cg[1])
  const level = EYE - eye[1]
  const solve = (pitch: number) => {
    const height = (x: number, z: number) =>
      EYE - (x - eye[0]) * sin(pitch) + (z - eye[1]) * cos(pitch)
    const r = 2 * inch
    const contact = min(
      height(design.nose, design.bumperZ[0]),
      height(-design.nose, design.bumperZ[0]),
      ...design.wheels.map(([x]) => height(x, r) - r),
    )
    return { contact, lift: height(0, 0) }
  }
  let pitch = level <= 0 ? 0 : free * smooth(progress)
  let state = solve(pitch)
  // The carpet holds the nose up while the chain is still coming tight.
  if (state.contact < 0 && progress < 1) {
    let lo = 0,
      hi = pitch
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2
      if (solve(mid).contact < 0) hi = mid
      else lo = mid
    }
    pitch = lo
    state = solve(pitch)
  }
  // The chain sits over the Barge centreline. Report how far the robot's
  // origin has moved relative to the latched position.
  const slide = -LATCH_X - eyeOffset(eye, pitch)
  return {
    slide: progress ? -slide : 0,
    lift: Math.max(0, state.lift),
    pitch,
    clearance: state.contact,
    eye,
  }
}
const eyeOffset = (eye: readonly [number, number], pitch: number) =>
  -(eye[0] * cos(pitch) + eye[1] * sin(pitch))
const smooth = (p: number) => p * p * (3 - 2 * p)
