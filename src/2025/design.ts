// The robot contract, converted once to SI. Robot frame: x forward (intake),
// y left (scoring side), z up, origin on the carpet under the frame centre.
import contract from '../../tools/2025/design.json'

const { cos, sin, PI } = Math
export const inch = 0.0254
export const degree = PI / 180

const at = ([x, z]: number[]) => [x * inch, z * inch] as const

const { chassis, arm, joints, poses: table, reef } = contract
export type PoseName = keyof typeof table
export type Pose = { lift: number; arm: number }

export type JointSpec = { home: number; min: number; max: number; v: number; a: number }
const spec = (
  j: { home: number; v: number; a: number },
  unit: number,
  min: number,
  max: number,
): JointSpec => ({
  home: j.home * unit,
  min: min * unit,
  max: max * unit,
  v: j.v * unit,
  a: j.a * unit,
})

export const design = {
  name: contract.name,
  length: chassis.length_x * inch,
  width: chassis.width_y * inch,
  bumper: chassis.bumper * inch,
  bumperZ: chassis.bumper_z.map((z) => z * inch) as [number, number],
  // The shared solver collides squares. Use the scoring side, because that
  // face sets the distance to the Reef. The nose overhangs by `nose - half`.
  half: (chassis.width_y / 2 + chassis.bumper) * inch,
  nose: (chassis.length_x / 2 + chassis.bumper) * inch,
  driveRatio: chassis.drive.ratio,
  planeX: arm.plane_x * inch,
  pivotY: arm.pivot_y * inch,
  armLength: arm.length * inch,
  coralOffset: arm.coral_axis_offset * degree,
  algaeReach: arm.algae_centre_from_slot * inch,
  elevator: spec(joints.elevator, inch, joints.elevator.stop, joints.elevator.max),
  arm: spec(joints.arm, degree, joints.arm.min, joints.arm.max),
  intake: spec(joints.intake, degree, joints.intake.floor, joints.intake.home),
  intakeFloor: joints.intake.floor * degree,
  coralExit: joints.wheels.surface_fps_coral_out * 12 * inch,
  algaeExit: joints.wheels.surface_fps_algae_net * 12 * inch,
  pullSeconds: joints.climber.pull_seconds,
  wheels: chassis.wheel_centres.map(([x, y]) => [x * inch, y * inch] as const),
  intakePivot: at(joints.intake.pivot),
  /** Moving rollers in the floor pose, the sprung front one first. */
  rollers: (['A', 'B', 'C', 'K1', 'K2', 'K3'] as const).map((n) => at(joints.intake.rollers[n])),
  coralPath: joints.intake.coral_path.map(at),
  /** Lift of the front roller arm at each point of the path. */
  frontLift: joints.intake.coral_path.map((p) => p[2] * degree),
  /** The rollers centre a tube here, right of the robot's middle, under the tool. */
  mouthCentre: joints.intake.centre_y * inch,
  odds: joints.intake.odds,
  /** Turn rate allowed while a tube climbs the wall, see docs/2025/design.md. */
  mouthTurn: 90 * degree,
  coralSpeed: joints.intake.coral_speed * inch,
  climberPivot: at(joints.climber.pivot),
  climberOut: joints.climber.out * degree,
  // Two arms end in swivel heads that snap onto the near Cage pipes.
  climberArm: joints.climber.arm * inch,
  climberHome: joints.climber.home_from_vertical * degree,
  pinToPipe: joints.climber.pin_to_pipe * inch,
  cageLean: joints.climber.cage_lean_deg * degree,
  /** Mass centre with every joint at home, x and height. */
  cg: [contract.cg[0] * inch, contract.cg[2] * inch] as const,
  /** Robot, battery and bumpers. */
  mass: contract.mass_lb * 0.4536,
  // Estimates that the contract does not carry.
  /** Largest measured offset of a tube. The odds fall to nothing beyond it. */
  mouth: joints.intake.odds.offset_in.at(-1)! * inch,
  rollerRadius: 1 * inch,
  climberSwing: 0.45,
  /** Every simulated try latched inside this offset and angle, see physics/latch.py. */
  hookLateral: 1 * inch,
  hookSquare: 4 * degree,
} as const

export const poses = Object.fromEntries(
  Object.entries(table).map(([name, p]) => [name, { lift: p.Pz * inch, arm: p.arm * degree }]),
) as Record<PoseName, Pose>

export const reefSpec = {
  face: reef.face_from_centre * inch,
  branch: reef.branch_y * inch,
  tips: Object.fromEntries(
    Object.entries(reef.tips_from_centre).map(([k, [r, y]]) => [k, { r: r * inch, y: y * inch }]),
  ) as Record<'L2' | 'L3' | 'L4', { r: number; y: number }>,
  trough: reef.trough_front_z * inch,
  algae: Object.fromEntries(
    Object.entries(reef.algae_centre).map(([k, [r, y]]) => [k, { r: r * inch, y: y * inch }]),
  ) as Record<'low' | 'high', { r: number; y: number }>,
}

export type Local = readonly [x: number, y: number, z: number]
export type Point3 = { x: number; y: number; z: number }
type Frame = { x: number; z: number; yaw: number }

// Robot frame to field frame. Field X/Z lie on the carpet and Y points up.
export function toField(b: Frame, [x, y, z]: Local, rise = 0): Point3 {
  const c = cos(b.yaw),
    s = sin(b.yaw)
  return { x: b.x + x * c + y * s, y: z + rise, z: b.z + x * s - y * c }
}
export function turnToField(yaw: number, [x, y, z]: Local): Point3 {
  const c = cos(yaw),
    s = sin(yaw)
  return { x: x * c + y * s, y: z, z: x * s - y * c }
}

// Forward kinematics of the slot that holds one Coral.
export function slot(q: Pose) {
  const y = design.pivotY + design.armLength * cos(q.arm),
    z = q.lift + design.armLength * sin(q.arm)
  const pitch = q.arm + design.coralOffset
  return { y, z, pitch, dir: [0, cos(pitch), sin(pitch)] as Local }
}
export function coralInSlot(q: Pose, travel = 0): { at: Local; dir: Local } {
  const { y, z, dir } = slot(q)
  return { at: [design.planeX, y + dir[1] * travel, z + dir[2] * travel], dir }
}
export function algaeOnArm(q: Pose, travel = 0): { at: Local; dir: Local } {
  const { y, z, dir } = slot(q)
  const d = design.algaeReach + travel
  return { at: [design.planeX, y + dir[1] * d, z + dir[2] * d], dir }
}

// The dock holds one Coral crosswise, exactly where the load pose meets it.
export const dock = coralInSlot(poses.load)

// Path of a crosswise tube from the carpet to the dock, by distance travelled.
const path = design.coralPath
const legs = path.slice(1).map(([x, z], i) => Math.hypot(x - path[i][0], z - path[i][1]))
export const pathLength = legs.reduce((n, l) => n + l, 0)
export function onPath(travel: number): readonly [x: number, z: number] {
  let left = Math.max(0, travel)
  for (let i = 0; i < legs.length; i++) {
    if (left <= legs[i] || i === legs.length - 1) {
      const u = Math.min(1, left / legs[i])
      return [
        path[i][0] + (path[i + 1][0] - path[i][0]) * u,
        path[i][1] + (path[i + 1][1] - path[i][1]) * u,
      ]
    }
    left -= legs[i]
  }
  return path[path.length - 1]
}
/** How far the tube has pushed the sprung front roller up at this point of the path. */
export function frontLift(travel: number) {
  let left = Math.max(0, travel)
  for (let i = 0; i < legs.length; i++) {
    if (left <= legs[i]) {
      const u = left / legs[i]
      return Math.max(0, design.frontLift[i] * (1 - u) + design.frontLift[i + 1] * u)
    }
    left -= legs[i]
  }
  return 0
}
/** Travel at which the tube reaches a given distance ahead of the frame centre. */
export function travelAt(x: number) {
  let sum = 0
  for (let i = 0; i < legs.length; i++) {
    const a = path[i][0],
      b = path[i + 1][0]
    if (b <= x && x <= a) return sum + legs[i] * ((a - x) / Math.max(1e-9, a - b))
    sum += legs[i]
  }
  return x > path[0][0] ? 0 : pathLength
}
// Front roller, where a tube on the carpet first meets the intake.
export const contactX = path[0][0]

// How far the tool reaches past the frame, for the G415 check. The plates
// and wheels stay inside a circle around the slot. The rollers swing about
// the intake pivot.
export const toolRadius = 5.2 * inch
const [pivotX, pivotZ] = design.intakePivot
export function extension(q: Pose, intake: number) {
  const s = slot(q)
  const left = s.y + toolRadius - design.width / 2,
    right = -(s.y - toolRadius) - design.width / 2
  let front = 0
  for (const [x, z] of design.rollers)
    front = Math.max(
      front,
      pivotX +
        (x - pivotX) * cos(intake) -
        (z - pivotZ) * sin(intake) +
        design.rollerRadius -
        design.length / 2,
    )
  return Math.max(0, left, right, front)
}
