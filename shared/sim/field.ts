// X and Z are field coordinates in metres. Positive yaw turns from +X
// toward +Z in radians. Velocity components are in the same axes, in m/s.
export type Center = { x: number; z: number }
export type Pose = Center & { yaw: number }
export type Odometry = Pose & { vx: number; vz: number }

// Take only the measured chassis state into a steering decision. The gyro
// supplies heading directly. Position can lead by one encoder interval.
export function odometry(body: Odometry, lead = 0): Odometry {
  return {
    x: body.x + body.vx * lead,
    z: body.z + body.vz * lead,
    yaw: body.yaw,
    vx: body.vx,
    vz: body.vz,
  }
}
