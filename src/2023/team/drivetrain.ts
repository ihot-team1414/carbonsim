import { swerveDrive, type Base, type DriveLimits, type DriveSpec } from '../../../shared/physics'
import type { RobotSpec } from '../../../shared/robot'
import { rigged } from '../pieces/technique'
import { terrainPose, stations } from '../terrain'

// SDS MK5i R2, 14T pinion and 4-inch tire. Use the unrounded endpoints
// of CTR's Kraken X60 FOC dyno CSV. See README for the links and assumptions.
const power = { grip: 1.15, supplyLimit: 70, openVolts: 12.6, resistance: 0.015 }
const hardware = {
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
}
export const teamDrive = swerveDrive(hardware)

// The joystick retains the team's software speed limits. Force, voltage
// and tire saturation are evaluated for each twist at each physics substep.
const traction = power.grip * 9.80665
const { driveMotor: m, currentLimit, driveRatio, efficiency, wheelRadius } = teamDrive
const launchTorque = (m.stall * (currentLimit - m.idle)) / (m.amps - m.idle)
export const teamLimits: DriveLimits = {
  maxSpeed: 4.8,
  maxOmega: 2.2 * Math.PI,
  acceleration: traction,
  angularAcceleration: traction / (Math.SQRT2 * teamDrive.wheelbase),
  maxForce: (4 * launchTorque * driveRatio * efficiency) / wheelRadius,
}

/** The same modules under every robot, whatever its arm. */
const teamDrivetrain: DriveSpec = { hardware, limits: teamLimits }
const kitted = new WeakMap<RobotSpec, RobotSpec>()
export function kit(design: RobotSpec) {
  const rig = rigged(design)
  let spec = kitted.get(rig)
  if (!spec) {
    spec = rig.drivetrain ? rig : { ...rig, drivetrain: teamDrivetrain }
    kitted.set(rig, spec).set(spec, spec)
  }
  return spec
}

// Recover only a fraction of the normal approach speed on fresh impacts.
// The cover, foam and carpet dissipate the rest. These are estimates.
export const bumperMaterial = { give: 0.024, resetGap: 0.11, wallFriction: 0.21 }
export const bumperRebound = (speed: number) =>
  0.225 * Math.min(1, Math.max(0, (speed - 0.45) / 1.85))

export function grade({ x, z, yaw }: Base, tilts?: number[]) {
  if (stations.every((s) => Math.abs(x - s.x) > 1.6)) return
  const { pitch, roll } = terrainPose(x, z, yaw, tilts)
  if (!pitch && !roll) return
  const along = -9.80665 * Math.sin(pitch)
  const across = 9.80665 * Math.sin(roll) * Math.cos(pitch)
  return {
    ax: along * Math.cos(yaw) - across * Math.sin(yaw),
    az: along * Math.sin(yaw) + across * Math.cos(yaw),
  }
}
