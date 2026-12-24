// The robot in SI units. Sizes, mass and gearing come from tools/__YEAR__/design.json.
import { defaultDrive, defaultLimits, swerveDrive } from '../../shared/physics'
import design from '../../tools/__YEAR__/design.json'

const { chassis } = design
const inch = 0.0254
const radius = (chassis.wheel_diameter / 2) * inch
const freeSpeed = chassis.drive.free_speed_fps * 12 * inch

export const robot = {
  length: (chassis.length_x + 2 * chassis.bumper) * inch,
  width: (chassis.width_y + 2 * chassis.bumper) * inch,
  /** Bottom and top of the bumpers. */
  bumper: chassis.bumper_z.map((z) => z * inch),
  /** The solver collides squares, so use the longer side of the bumpers. */
  half: (Math.max(chassis.length_x, chassis.width_y) / 2 + chassis.bumper) * inch,
  mass: design.mass_lb * 0.4536,
}

const drive = swerveDrive({
  // The shared swerve is square. Average the two half spacings.
  wheelbase:
    (inch * chassis.wheel_centres.reduce((n, [x, y]) => n + Math.abs(x) + Math.abs(y), 0)) /
    (2 * chassis.wheel_centres.length),
  wheelRadius: radius,
  driveRatio: chassis.drive.ratio,
  // The motor speed that gives the design's free speed. Torque and current are the
  // shared defaults. Put your motor's curve here, see src/2025/drivetrain.ts.
  driveMotor: {
    ...defaultDrive.driveMotor,
    rpm: (freeSpeed / (2 * Math.PI * radius)) * 60 * chassis.drive.ratio,
  },
})
export const limits = {
  ...defaultLimits,
  maxSpeed: freeSpeed,
  // Most of the turn rate the wheels could reach with no translation.
  maxOmega: (0.7 * freeSpeed) / (drive.wheelbase * Math.SQRT2),
  angularAcceleration: 20,
}
/** Other teams' robots share the hardware and drive at a fraction of its pace. */
export const paced = (pace: number) => ({
  drive,
  limits: {
    ...limits,
    maxSpeed: limits.maxSpeed * pace,
    maxOmega: limits.maxOmega * pace,
    acceleration: limits.acceleration * pace,
    angularAcceleration: limits.angularAcceleration * pace,
  },
})
