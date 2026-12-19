import type { Base, Twist } from '../../../shared/physics'
import { stations, terrainPose } from '../terrain'

// Sample the four wheel patches, not the station's bounding rectangle.
// The adjacent cable and the open lane retain normal drive authority.
export function stationContact(b: Base, tilts: number[]) {
  const s = stations.find(
    (s) => Math.abs(b.x - s.x) < 1.6 && Math.abs(b.z - s.z) < s.halfWidth + 0.5,
  )
  if (!s) return
  const pose = terrainPose(b.x, b.z, b.yaw, tilts)
  if (pose.surface !== 'charge station') return
  return { end: b.x < s.x ? -1 : 1, slope: Math.hypot(pose.pitch, pose.roll) }
}

// A conservative crossing speed for both manual and automatic commands.
// Leave momentum, grade, traction and current-limited braking to DriveWorld.
export function stationRequest(
  cmd: Twist,
  contact: NonNullable<ReturnType<typeof stationContact>>,
) {
  const limit = 2.12 - Math.min(0.24, contact.slope * 0.92)
  const scale = limit / Math.max(limit, Math.hypot(cmd.vx, cmd.vz))
  return { vx: cmd.vx * scale, vz: cmd.vz * scale, omega: Math.max(-3, Math.min(3, cmd.omega)) }
}
