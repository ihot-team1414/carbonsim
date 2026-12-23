import { defaultLimits } from '../../shared/physics/drive'
// Metres, seconds, degrees. Joint angles are RELATIVE to the previous link.
// x points toward the grid, y is up, z runs across the scoring lanes.
export type Piece = 'cone' | 'cube'
// Rotation of the original printed panels in the local roller frame.
export type PrintFrame = readonly [number, number, number, number]
export type Config = {
  // Disable only the scheduled overlap for a paired timing comparison.
  // Collision response and the independent reach guard stay active.
  moveArmWhileDriving?: boolean
  piece: Piece
  row: number
  col: number
  section: number
  side: 1 | -1 // Field side of a loose floor piece, independent of the elbow branch
  distance: number
  limit: number
  source: 'floor' | 'high' | 'low'
  gap: number
  lateral: number
  ballast: number
  seed?: number
  // Older saved requests included a feed switch. It never changes a
  // delivery now. Low cubes always leave the player's hand in flight.
  toss?: boolean
  // Only set while Auto is using a different feed for this delivery.
  preferredPickup?: { source: Config['source']; toss?: boolean }
  pickupVariant?: 'otherShelf' | 'railPass'
  feedError?: number
  loose?: {
    x: number
    y: number
    z: number
    yaw: number
    roll: number
    bank?: number
    /** Exact orientation, and which piece of the match this is. */
    rotation?: PieceTurn
    id?: number
    origin: 'floor' | 'high' | 'low'
  }
  /** Heading of a pickup off the carpet, for keeping the arm out of the rail. Only
   *  set while the arm's path is worked out. */
  facing?: number
  passage?: 'auto' | 'bump' | 'clear' | 'station'
  reserve?: number
  massScale: number
}
export const thrown = (c: Config) => c.source === 'low' && c.piece === 'cube'
export type Pose = [number, number, number, number, number] // shoulder, elbow, wrist, base X, base Z
export const H = 0.14605,
  L1 = 1.09041,
  L2 = 0.81418,
  HAND = 0.3861,
  BUMPER = 0.45085,
  STEP = 0.5588
// Translation in m/s². Reserve room for smoothing and steering
// before checking the finished spline against the chassis limit.
export const DRIVE_ACCEL = defaultLimits.acceleration
export const PATH_ACCEL = DRIVE_ACCEL - 0.45
export function extent(yaw: number) {
  return BUMPER * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
}
export const RAD = Math.PI / 180,
  clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
export const names = ['Shoulder', 'Elbow', 'Wrist']
export const limits = [
  [24, 156],
  [-159, -1],
  [-143, 143],
]
const { cos, sin, acos, atan2, abs, max, min } = Math
// Joint rates in degrees per second. The motor, current and stability
// checks further constrain these ceilings under the actual load.
const jointRates = [78, 290, 510]
export function jointTime(a: Pose, b: Pose) {
  return max(
    abs(a[0] - b[0]) / jointRates[0],
    abs(a[1] - b[1]) / jointRates[1],
    abs(a[2] - b[2]) / jointRates[2],
  )
}
export const grip = (piece: Piece) => (piece === 'cone' ? 0 : 0.121)
export const ROLLER_HALF_SPACING = 0.0413,
  ROLLER_RADIUS = 0.0227,
  // CAD half spans including the front axle hardware and the wider
  // wrist drive. The roller ends must clear the glass during a pickup.
  ROLLER_HALF_WIDTH = 0.263,
  WRIST_HALF_WIDTH = 0.28,
  REAR_ROLLER = 0.166,
  CONE_HEIGHT = 0.326,
  CONE_REACH = REAR_ROLLER + CONE_HEIGHT,
  FEED = HAND - REAR_ROLLER + 0.028
// Cube contact is on one broad face of the intake, between the rear
// roller and the larger front roller. The other face is its mirror image.
export const REAR_RADIUS = 0.01585,
  CUBE_GAP = HAND - ROLLER_RADIUS - REAR_ROLLER - REAR_RADIUS
export const CUBE_REACH = REAR_ROLLER + REAR_RADIUS + CUBE_GAP / 2,
  CUBE_OFFSET = 0.116,
  CUBE_FEED = 0.092
export function tool(p: Piece) {
  return p === 'cone' ? [CONE_REACH, 0] : [CUBE_REACH, -CUBE_OFFSET]
}
export const feedLength = (p: Piece) => (p === 'cone' ? FEED : CUBE_FEED)
export function objectRoll(p: Piece, pitch: number) {
  return (((pitch + (p === 'cone' ? 90 : 0) + 900) % 360) - 180) * RAD
}
/** A cube is a box of this half size, rounded by this radius. */
export const cubeCore = 0.082,
  cubeRadius = 0.039
export function cubeExtent(pitch: number) {
  return cubeRadius + cubeCore * (abs(cos(pitch * RAD)) + abs(sin(pitch * RAD)))
}
export function fk(q: Pose, p: Piece) {
  const a = q[0] * RAD,
    b = a + q[1] * RAD,
    t = b + q[2] * RAD
  const ex = q[3] + L1 * cos(a),
    ey = H + L1 * sin(a),
    wx = ex + L2 * cos(b),
    wy = ey + L2 * sin(b)
  const dx = cos(t),
    dy = sin(t),
    mx = wx + HAND * dx,
    my = wy + HAND * dy
  // With the cone fully seated, its narrow end is at the inner pair. Track the open base.
  const [reach, normal] = tool(p)
  const x = wx + reach * dx - normal * dy,
    y = wy + reach * dy + normal * dx
  return { ex, ey, wx, wy, mx, my, x, y, z: q[4], pitch: t / RAD }
}
export function ik(
  x: number,
  y: number,
  pitch: number,
  branch: number,
  p: Piece,
  bx = 0,
  bz = 0,
): Pose | null {
  const t = pitch * RAD,
    [reach, normal] = tool(p)
  const u = x - bx - reach * cos(t) + normal * sin(t),
    v = y - H - reach * sin(t) - normal * cos(t)
  const c = (u * u + v * v - L1 * L1 - L2 * L2) / (2 * L1 * L2)
  if (abs(c) > 1 + 1e-8) return null
  const e = branch * acos(clamp(c, -1, 1)),
    s = atan2(v, u) - atan2(L2 * sin(e), L1 + L2 * cos(e))
  const a = (s / RAD + 360) % 360,
    b = e / RAD,
    w = ((pitch - a - b + 540) % 360) - 180
  return [a, b, w, bx, bz]
}
/** A rigid pose in the terms the planner uses. */
export type Body = {
  /** Middle of the side a piece stands on when it is upright. */
  cargo: number[]
  /** Tilt about a level axis square to `cargoYaw`, then about the piece's own. */
  roll: number
  cargoYaw: number
  bank: number
  rotation: PieceTurn
}
export type PieceTurn = readonly [number, number, number, number]
type Rigid = { position: readonly [number, number, number]; rotation: PieceTurn }
export function bodyOf(piece: Piece, { position: [px, py, pz], rotation }: Rigid): Body {
  const [x, y, z, w] = rotation
  const cargo = [px, py - grip(piece), pz]
  if (piece === 'cone') {
    // A cone looks the same all the way round. Face it along its lean, as the
    // hand that holds it does, with the tip pointing back.
    const ax = 2 * (x * y - w * z),
      ay = 1 - 2 * (x * x + z * z),
      az = 2 * (y * z + w * x)
    const lean = Math.hypot(ax, az)
    const cargoYaw =
      lean > 0.02 ? atan2(-az, -ax) : atan2(2 * (x * z - w * y), 1 - 2 * (y * y + z * z))
    return { cargo, roll: atan2(lean, ay), cargoYaw, bank: 0, rotation }
  }
  // THREE.Euler(bank, -cargoYaw, roll, 'YZX').
  return {
    cargo,
    roll: Math.asin(clamp(2 * (x * y + w * z), -1, 1)),
    cargoYaw: -atan2(2 * (w * y - x * z), 1 - 2 * (y * y + z * z)),
    bank: atan2(2 * (x * w - y * z), 1 - 2 * (x * x + z * z)),
    rotation,
  }
}
/** Heading of a level side of a piece at rest, whichever way up it lies. */
export function restingYaw([x, y, z, w]: PieceTurn) {
  const axes = [
    [1 - 2 * (y * y + z * z), 2 * (x * z - w * y)],
    [2 * (x * y - w * z), 2 * (y * z + w * x)],
    [2 * (x * z + w * y), 1 - 2 * (x * x + y * y)],
  ]
  const [u, v] = axes.sort((a, b) => Math.hypot(b[0], b[1]) - Math.hypot(a[0], a[1]))[0]
  return atan2(v, u)
}
export function lerp(a: Pose, b: Pose, t: number): Pose {
  return a.map((v, i) => v + (b[i] - v) * t) as Pose
}
export const smooth = (t: number) => t * t * t * (10 + t * (-15 + 6 * t))
export function frontViolation(q: Pose, pose = fk(q, 'cone')) {
  return q[1] > limits[1][1] || min(pose.wx, pose.mx) < q[3] - 1e-6
}
export function folded(x = 0, z = 0): Pose {
  return [106, -157, 142.5, x, z]
}
export function inside(q: Pose, p: Piece, held: boolean) {
  const f = fk(q, p),
    x = q[3]
  return (
    max(
      abs(f.ex - x) + 0.065,
      abs(f.wx - x) + 0.081,
      abs(f.mx - x) + 0.074,
      held ? abs(f.x - x) + (p === 'cone' ? 0.122 : cubeExtent(f.pitch)) : 0,
    ) <= BUMPER
  )
}
