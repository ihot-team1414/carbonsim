import { swerveDrive, type DriveLimits } from '../../shared/physics'
import { design } from './design'

// SDS MK5n at the contract's ratio with a 4-inch tread. Kraken X60 FOC lines
// come from CTR's 12 V dynamometer table. Pack resistance, gear efficiency and
// tread grip are estimates, the same ones the 2023 multiplayer drive uses
// except for a slightly lower grip on match-worn carpet.
const power = { grip: 1.1, supplyLimit: 70, openVolts: 12.6, resistance: 0.015 }
const motor = { rpm: 5784.65, stall: 9.3615, amps: 476.1, idle: 3.496 }
const base = {
  // The shared model has a square wheelbase. Average the two half spacings.
  wheelbase: design.wheels.reduce((n, [x, y]) => n + (Math.abs(x) + Math.abs(y)) / 8, 0),
  driveRatio: design.driveRatio,
  wheelRadius: 0.0508,
  driveMotor: motor,
  currentLimit: 120,
  voltageLimit: 12,
  power,
}
export const atollDrive = swerveDrive(base)
const force = (drive: typeof atollDrive) =>
  (4 *
    ((drive.driveMotor.stall * (drive.currentLimit - drive.driveMotor.idle)) /
      (drive.driveMotor.amps - drive.driveMotor.idle)) *
    drive.driveRatio *
    drive.efficiency) /
  drive.wheelRadius

export const MASS = design.mass
// Code caps acceleration below the slip limit to protect the tread. The solver
// still reduces it further whenever voltage, current or grip run out.
export const atollLimits: DriveLimits = {
  maxSpeed: 5.0,
  maxOmega: 9,
  acceleration: 8,
  angularAcceleration: 24,
  maxForce: force(atollDrive),
}
// Partner and rival drives. `pace` scales the motors and the limits together.
export function peerDrive(pace: number) {
  return {
    drive: swerveDrive({
      ...base,
      driveMotor: { ...motor, rpm: motor.rpm * pace, stall: motor.stall * pace },
    }),
    limits: {
      ...atollLimits,
      maxSpeed: atollLimits.maxSpeed * pace,
      maxOmega: 6 * pace,
      acceleration: 7 * pace,
      angularAcceleration: 18 * pace,
    } as DriveLimits,
  }
}
export const bumperMaterial = { give: 0.024, resetGap: 0.11, wallFriction: 0.21 }
export const bumperRebound = (speed: number) =>
  0.225 * Math.min(1, Math.max(0, (speed - 0.45) / 1.85))
