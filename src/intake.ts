import { Euler, Quaternion, Vector3 } from 'three'
import { core, radius } from './cubeTumble'
import {
  clamp,
  CONE_HEIGHT,
  CUBE_OFFSET,
  CUBE_REACH,
  fk,
  grip,
  HAND,
  CONE_REACH,
  FEED,
  RAD,
  REAR_ROLLER,
  REAR_RADIUS,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
  type Piece,
  type Pose,
} from './kinematics'

export const REAR_HALF_SPACING = 0.0254
// Clearance at approach and after the short push into the soft shell.
// The first rounded shoulder touches about 60 mm above the seated height.
export const CUBE_ENTRY = 0.061
export const CUBE_STOP = 0.034
export const FLOOR_CUBE_INTAKE = 0.23
export const SHELF_CLEARANCE = 0.008
const { abs, cos, sin, hypot, max, sqrt } = Math
// Seven 58 mm tread bands on 63 mm centers. A glancing contact outside
// the side plates cannot feed a piece into the pocket.
const tread = 3 * 0.063 + 0.029,
  plate = 0.255 - 0.003
export type IncomingBody = {
  cargo: number[]
  roll: number
  cargoYaw: number
  bank?: number
  face?: number
}

// Signed displacement from the seated pose, in the moving hand frame.
export function gripFrame(piece: Piece, q: Pose, yaw: number, body: IncomingBody) {
  const f = fk(q, piece)
  const x = body.cargo[0] - q[3],
    z = body.cargo[2] - q[4]
  const u = cos(yaw),
    v = sin(yaw),
    pitch = f.pitch * RAD
  const forward = x * u + z * v - (f.x - q[3]),
    up = body.cargo[1] + grip(piece) - f.y
  return {
    along: forward * cos(pitch) + up * sin(pitch),
    normal: up * cos(pitch) - forward * sin(pitch),
    across: z * u - x * v,
    pitch,
  }
}

// Minimum distance from the finite roller axle to the rounded cube's
// inner box. In box coordinates the squared distance is convex along
// the axle. Its derivative points to the nearest point, including ends.
function cubeDent(
  along: number,
  normal: number,
  across: number,
  pitch = 0,
  turn = 0,
  roll = 0,
  bank = 0,
) {
  const aligned = abs(pitch) + abs(roll) + abs(bank) + abs(sin(2 * turn)) < 1e-9
  const inverse = aligned
    ? undefined
    : new Quaternion()
        .setFromEuler(new Euler(0, turn, -pitch, 'ZYX'))
        .multiply(new Quaternion().setFromEuler(new Euler(bank, 0, roll, 'ZXY')))
        .invert()
  const axis = inverse && new Vector3(0, 0, 1).applyQuaternion(inverse)
  function distance(dx: number, dy: number) {
    if (!inverse || !axis)
      return hypot(
        max(0, abs(dx) - core),
        max(0, abs(dy) - core),
        max(0, abs(across) - core - tread),
      )
    const center = new Vector3(dx, dy, -across).applyQuaternion(inverse)
    const delta = new Vector3(),
      nearest = new Vector3()
    let low = -tread,
      high = tread
    for (let i = 0; i < 16; i++) {
      const mid = (low + high) / 2
      delta.copy(center).addScaledVector(axis, mid)
      delta.sub(nearest.copy(delta).clampScalar(-core, core))
      const slope = delta.dot(axis)
      if (abs(slope) < 1e-12) break
      if (slope > 0) high = mid
      else low = mid
    }
    return delta.length()
  }
  const x = CUBE_REACH + along,
    y = normal - CUBE_OFFSET
  return (
    radius +
    max(
      ROLLER_RADIUS - distance(HAND - x, -ROLLER_HALF_SPACING - y),
      REAR_RADIUS - distance(REAR_ROLLER - x, -REAR_HALF_SPACING - y),
    )
  )
}

export function cubeCompression(gap: number) {
  return cubeDent(0, -gap, 0)
}

// An inward-running roller can start a draw on just one shoulder or one
// side of a tip. A touch on the back of the wheel pushes the other way.
export function rollerContact(piece: Piece, q: Pose, yaw: number, body: IncomingBody) {
  const frame = gripFrame(piece, q, yaw, body)
  const { along, normal, across, pitch } = frame
  let dent: number, overlap: number
  if (piece === 'cube') {
    const center = CUBE_REACH + along
    if (
      center < REAR_ROLLER ||
      center > HAND ||
      normal > CUBE_OFFSET - ROLLER_HALF_SPACING ||
      abs(across) > plate
    )
      return
    const turn = yaw + (body.face ?? 0) - body.cargoYaw
    dent = cubeDent(along, normal, across, pitch, turn, body.roll, body.bank)
    overlap = clamp((tread + core - abs(across)) / (2 * core), 0, 1)
  } else {
    // Trace the cone from its tip back to the section at the front
    // rollers. The leading ring is flat, so a positive axial gap counts.
    const forward = sin(body.roll) * cos(body.cargoYaw - yaw),
      up = -cos(body.roll)
    const ax = forward * cos(pitch) + up * sin(pitch),
      ay = up * cos(pitch) - forward * sin(pitch),
      az = sin(body.roll) * sin(body.cargoYaw - yaw)
    if (ax <= 0) return
    const base = CONE_REACH + along - HAND
    const tip = across - CONE_HEIGHT * az
    if (abs(tip) > tread + 0.019 || abs(normal - CONE_HEIGHT * ay) > ROLLER_HALF_SPACING + 0.019)
      return
    const ring = clamp(base / ax, 0.036, CONE_HEIGHT)
    const r = clamp(0.078 - ((ring - 0.036) * 0.058) / 0.27, 0.019, 0.078)
    const edge = abs(across - ring * az),
      over = max(0, edge - tread)
    if (over > r) return
    const clearance = abs(abs(normal - ring * ay) - ROLLER_HALF_SPACING) - sqrt(r * r - over * over)
    dent = ROLLER_RADIUS - hypot(base - ring * ax, max(0, clearance))
    overlap = clamp((tread + r - edge) / (2 * r), 0, 1)
  }
  if (dent >= 0 && overlap > 0) return { ...frame, dent, overlap }
}

// Follow the circular contact patch, then leave on its tangent. Blend back
// into the unstressed taper over the last few mm to avoid a kink in the wall.
export function squeeze(y: number, radius: number, insertion: number) {
  const axial = CONE_REACH + FEED * (1 - insertion) - y
  function gap(center: number, half: number, r: number) {
    const d = Math.abs(axial - center)
    const u = Math.min(d / r, 0.8)
    return half - r * Math.sqrt(1 - u * u) + Math.max(0, d - r * 0.8) * (4 / 3)
  }
  const clearance = Math.min(
    gap(HAND, ROLLER_HALF_SPACING, ROLLER_RADIUS),
    gap(REAR_ROLLER, REAR_HALF_SPACING, REAR_RADIUS),
  )
  const depth = radius - clearance
  const blend = Math.min(0.012, radius * 0.4)
  const dent = depth >= blend ? depth : Math.max(0, depth + blend) ** 2 / (4 * blend)
  // A round tube becomes two flats joined by semicircles. Each quarter
  // gives up pi/2 times its lost radius to the straight section.
  return [1 - dent / radius, 1 + ((Math.PI / 2 - 1) * dent) / radius]
}
