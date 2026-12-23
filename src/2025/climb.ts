import { CAGE } from './field'
import { design, inch } from './design'

const { asin, atan2, cos, hypot, max, min, sin } = Math

// Statics of a robot hanging from one deep Cage, as in physics/cage.py. Two arms
// hold the near pipes just under the top plate. As the arms pull in, the Cage
// leans over the rear saddle. The chain runs straight up from the eyebolt, so
// robot and Cage settle with their common mass centre under that eye. All
// coordinates are in the robot frame, x and height.
export const EYE = 29.37 * inch
const spacing = 3 * inch, // near pipes to the axis of the Cage
  pipe = 0.6575 * inch,
  base = 3.13 * inch, // underside of a hanging Cage above the carpet
  cage = { mass: 21 * 0.4536, height: 13 * inch }
const [pivotX, pivotZ] = design.climberPivot
/** Pin at the end of the arms, `angle` out from the pulled-in pose. */
export const armPin = (angle: number) => {
  const a = design.climberHome + angle
  return [pivotX - design.climberArm * sin(a), pivotZ - design.climberArm * cos(a)] as const
}
const grip = armPin(design.climberOut)[1] - base // height of the latch on the Cage

// What the near pipes can lean on: the saddle, and the rounded top edge of the
// rear bumper, which they meet first.
const props = [
  { x: design.saddle[0], z: design.saddle[1], r: design.saddleRadius },
  { x: -design.nose + 1 * inch, z: design.bumperZ[1] - 1 * inch, r: 1 * inch },
]

/** Lean of a held Cage. It stands upright until its pipes meet the robot. */
export function cageLean(angle: number) {
  const [x, z] = armPin(angle)
  return props.reduce((lean, p) => {
    const dx = x - p.x,
      dz = z - p.z
    const reach = (pipe + p.r - design.pinToPipe) / hypot(dx, dz)
    return max(lean, atan2(dx, dz) + asin(max(-1, min(1, reach))))
  }, 0)
}

// Cage centre behind the robot when its near face touches the rear bumper.
export const LATCH_X = -(design.nose + CAGE.half)

export type Hang = {
  /** Robot displacement along its own nose while the arms pull in. */
  slide: number
  lift: number
  /** Nose-down rotation about the robot's origin on the carpet. */
  pitch: number
  /** Lean of the Cage in the robot's frame. */
  lean: number
  clearance: number
  eye: readonly [number, number]
}
export function hang(progress = 1, cg: readonly [number, number] = design.cg): Hang {
  const angle = design.climberOut * (1 - progress)
  const lean = cageLean(angle)
  const [px, pz] = armPin(angle)
  // A point of the Cage, by height above its base and distance behind the near pipes.
  const at = (up: number, across: number) =>
    [
      px - (design.pinToPipe + across) * cos(lean) + (up - grip) * sin(lean),
      pz + (design.pinToPipe + across) * sin(lean) + (up - grip) * cos(lean),
    ] as const
  const eye = at(EYE - base, spacing),
    middle = at(cage.height, spacing)
  const share = cage.mass / (cage.mass + design.mass)
  const x = cg[0] * (1 - share) + middle[0] * share,
    z = cg[1] * (1 - share) + middle[1] * share
  // Until the wheels leave the carpet the robot stays level. After that the
  // pitch grows to the free equilibrium in proportion to the lift.
  const free = atan2(x - eye[0], eye[1] - z)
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
  // The carpet holds the robot level while the chain is still coming tight.
  if (state.contact < 0 && progress < 1) {
    let lo = 0,
      hi = 1
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2
      if (solve(pitch * mid).contact < 0) hi = mid
      else lo = mid
    }
    pitch *= lo
    state = solve(pitch)
  }
  // The chain sits over the Barge centreline. Report how far the robot's
  // origin has moved relative to the latched position.
  const slide = -LATCH_X - eyeOffset(eye, pitch)
  return {
    slide: progress ? -slide : 0,
    lift: max(0, state.lift),
    pitch,
    lean,
    clearance: state.contact,
    eye,
  }
}
const eyeOffset = (eye: readonly [number, number], pitch: number) =>
  -(eye[0] * cos(pitch) + eye[1] * sin(pitch))
const smooth = (p: number) => p * p * (3 - 2 * p)
