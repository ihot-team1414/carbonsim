import { defaultDrive, defaultLimits, swerveDrive } from '../../shared/physics'

// Fictional practice handicaps. Scale the wheel envelope and motor torque
// together so back EMF and current limiting still apply at the new speeds.
function profile(pace: number, precision: number) {
  const motor = defaultDrive.driveMotor
  return {
    pace,
    precision,
    limits: {
      maxSpeed: defaultLimits.maxSpeed * pace,
      maxOmega: defaultLimits.maxOmega * pace,
      acceleration: defaultLimits.acceleration * pace,
      angularAcceleration: defaultLimits.angularAcceleration * pace,
      maxForce: defaultLimits.maxForce * pace,
    },
    drive: swerveDrive({
      driveMotor: { ...motor, rpm: motor.rpm * pace, stall: motor.stall * pace },
    }),
  }
}
const regular = profile(1, 1)
const partner = profile(0.8, 0.8)
const rival = profile(1.12, 1 / 0.75)

// Permanent jersey order. Jobs and colors can change without transferring
// the handicap to a different chassis.
export const roster = [regular, regular, partner, rival, rival, rival] as const
