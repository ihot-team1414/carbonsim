import { swerveDrive, type DriveLimits } from '../../shared/physics'

// SDS MK5i R2, 14T pinion and 4-inch tire. Use the unrounded endpoints
// of CTR's Kraken X60 FOC dyno CSV. See README for the links and assumptions.
const power = { grip: 1.15, supplyLimit: 70, openVolts: 12.6, resistance: 0.015 }
export const teamDrive = swerveDrive({
  driveRatio: (54 / 14) * (25 / 32) * (30 / 15),
  wheelRadius: 0.0508,
  driveMotor: {
    rpm: 5784.648111182809,
    stall: 9.361526464,
    amps: 476.0982479,
    idle: 3.4958424205207166,
  },
  currentLimit: 120,
  voltageLimit: 12,
  power,
})

// The joystick retains the team's software speed limits. Force, voltage
// and tire saturation are evaluated for each twist at each physics substep.
const traction = power.grip * 9.80665
const { driveMotor: m, currentLimit, driveRatio, efficiency, wheelRadius } = teamDrive
const launchTorque = (m.stall * (currentLimit - m.idle)) / (m.amps - m.idle)
export const teamLimits: DriveLimits = {
  maxSpeed: 4.8,
  maxOmega: 2 * Math.PI,
  acceleration: traction,
  angularAcceleration: traction / (Math.SQRT2 * teamDrive.wheelbase),
  maxForce: (4 * launchTorque * driveRatio * efficiency) / wheelRadius,
}
