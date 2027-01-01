// Team 1414, Main Assembly (2024). Metres from the MAXSwerve footprint
// centre at floor level. +X is intake, +Y is up, +Z is robot right.
export const robot2024 = {
  frameHalfLength: 0.31115,
  frameHalfWidth: 0.37465,
  // Nominal 3.5" padding on the sides and back. The open front includes
  // the intake plates. Use the larger fore/aft extent for symmetric contact.
  halfLength: 0.42545,
  halfWidth: 0.46355,
  height: 0.4719,
  wheelX: 0.26035,
  wheelZ: 0.32385,
  wheelRadius: 0.0381,
  intakeX: 0.38735,
  intakeY: 0.073025,
  intakeHalfWidth: 0.36195,
  // Sector-gear through shaft and centre of the last pair of REV compliant wheels.
  // Pitch is in radians up from -X. Increase it by rotating around -Z.
  shooterPivot: [0.33507013, 0.21680699, 0],
  hookPivot: [0.02118, 0.2867, 0],
  exit: [-0.10395, 0.35002, 0],
  pitch: Math.atan2(0.028104, 0.070828),
  // Approximate parked note centre in the feeder.
  held: [0.17, 0.241, 0],
} as const

const degree = Math.PI / 180
/** How the robot's own software runs the shooter. The STEP fixes the pivots and
 *  wheel positions, but not the stops, motor settings or flywheel speed. */
export const SHOOTER = {
  low: 10 * degree,
  high: 68 * degree,
  ampHigh: 113 * degree,
  slew: 110 * degree,
  /** Flywheel tread speeds the pilot uses, m/s. Measured up to there by
   *  tools/2024/shots.ts. */
  minSpeed: 3,
  maxSpeed: 12,
  /** m/s², an estimate for two Krakens and the wheels they turn. */
  spinUp: 28,
  /** Seconds from the feed command until the Note leaves the last flywheels, and
   *  from the front roller to the seat. Both are measured, not enforced. */
  feedSeconds: 0.13,
  /** Until a slow pass is out of the robot, where a referee sees it leave. */
  clearSeconds: 0.2,
  intakeSeconds: 0.38,
}

/** m to take off the square that planners use for a robot when they look for a way
 *  out. Encore's nose is 4 cm shorter than that, and a bumper gives. */
export const bumperGive = 0.065
