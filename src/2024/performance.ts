// The three drive packages in a match and how well each robot's software aims.
// All of it is an estimate. Real alliances never bring six equal robots.
import { defaultLimits, type DriveLimits } from '../../shared/physics'
import type { RobotSpec } from '../../shared/robot'
import { encore, maxSwerve } from './robots/encore'

export type Kit = {
  robot: RobotSpec
  /** Speed its drivers ask for, as a share of the reference robot's. */
  pace: number
  /** One over the relative size of its aiming error. */
  precision: number
  limits: DriveLimits
}
function kit(drivetrain: RobotSpec['drivetrain'], pace: number, precision: number): Kit {
  // Software limits. Motors, tyres and the battery decide what a robot reaches.
  const limits = {
    maxSpeed: defaultLimits.maxSpeed * pace,
    maxOmega: defaultLimits.maxOmega * pace,
    acceleration: defaultLimits.acceleration * pace,
    angularAcceleration: defaultLimits.angularAcceleration * pace,
    maxForce: defaultLimits.maxForce * pace,
  }
  return {
    robot: { ...encore, drivetrain: { ...drivetrain, limits } },
    pace,
    precision,
    limits,
  }
}
const regular = kit(encore.drivetrain, 1, 1)
// NEOs on the common 5.50:1 pinion run out of speed at 4.1 m/s.
const partner = kit(maxSwerve('neo', 5.5), 0.8, 0.8)
// A Vortex on 4.50:1 is good for 6 m/s.
const rival = kit(maxSwerve('neoVortex', 4.5), 1.12, 1 / 0.75)

// Permanent jersey order. Jobs and colors can change without moving a drive to
// a different chassis.
export const roster = [regular, regular, partner, rival, rival, rival] as const
