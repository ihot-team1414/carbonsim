import { defaultLimits } from '../../shared/physics/drive'
import { BumperRoll } from './glance'
import { steer, type Forecast } from './avoidance'
import {
  DRIVE_SPEED,
  DRIVE_ACCEL,
  extent,
  startingBase,
  BUMPER,
  GRID,
  clamp,
  folded,
  type Config,
  type Pose,
} from './motion'
import { fitField } from './navigation'
import { swerve, slice, stop, origin, weights, type Base, type Twist } from './physics'
const { abs, sin, cos, min, max, hypot } = Math
export const INCH = 0.0254
export { extent }
export class Driver {
  pose = { ...origin }
  twist = { ...stop }
  roll?: BumperRoll
  private heading?: number
  moved = false
  held = false
  /** How far to its right the hand holds the piece, metres. */
  across = 0
  wheels = swerve(stop, 0)
  reset(c: Config) {
    this.moved = false
    this.pose = startingBase(c)
    this.held = false
    this.across = 0
    this.halt()
  }
  halt() {
    this.asked = { ...stop }
    this.roll = undefined
    this.heading = undefined
    this.twist = { ...stop }
    this.wheels = swerve(stop, this.pose.yaw)
  }
  get gap() {
    return GRID - this.pose.x - BUMPER
  }
  /** What the sticks ask of the chassis for the next slice, field axes. */
  ask(
    c: Config,
    keys: Set<string>,
    {
      traffic,
      pad,
      aid,
      ease,
    }: {
      /** Where the camera expects the others, if the driver wants help around them. */
      traffic?: Forecast
      pad?: { forward: number; right: number; turn: number; lock: boolean; fine: boolean }
      /** Steering that lines the robot up, in place of the driver's own. */
      aid?: Twist
      /** What the arm makes of where the chassis is going. */
      ease?: (goal: Twist) => Twist
    } = {},
  ): Twist {
    const value = (k: string) => Number(keys.has(k))
    const fine = pad?.fine || keys.has('ShiftLeft') || keys.has('ShiftRight')
    const x = pad?.lock ? 0 : value('KeyD') - value('KeyA') || pad?.right || 0,
      z = pad?.lock ? 0 : value('KeyS') - value('KeyW') || -(pad?.forward ?? 0),
      turn = pad?.lock ? 0 : value('KeyE') - value('KeyQ') || pad?.turn || 0
    const v = (fine ? 0.4 : DRIVE_SPEED) / max(1, hypot(x, z))
    const asked = aid ?? { vx: x * v, vz: z * v, omega: (fine ? 0.45 : 3.3) * turn }
    const goal = { ...(ease?.(asked) ?? asked) }
    // Live keeps the arm folded. Releasing the keys, selecting fine
    // control or disabling assist cancels any pending bumper response.
    this.roll = traffic && !fine && (x || z) ? (this.roll ?? new BumperRoll()) : undefined
    // Keep the driver's field heading through a side impact. A deliberate
    // turn takes over until the wheels finish decelerating from that turn.
    if (!this.roll || goal.omega) this.heading = undefined
    else if (this.heading === undefined && abs(this.twist.omega) < 0.05)
      this.heading = this.pose.yaw
    if (this.heading !== undefined) {
      const delta = this.heading - this.pose.yaw
      const error = Math.atan2(sin(delta), cos(delta))
      const limit = min(3.3, Math.sqrt(13 * abs(error)))
      goal.omega = clamp(5 * error, -limit, limit)
    }
    const mass = weights(c, this.held).reduce((a, b) => a + b)
    // About 31 A per module at full thrust. Heavier setups stay force-limited.
    const accel = min(DRIVE_ACCEL, defaultLimits.maxForce / mass)
    const target = traffic ? steer(this.pose, this.twist, goal, traffic, accel) : goal
    if (target.vx || target.vz || target.omega) this.moved = true
    const { vx, vz, omega } =
      this.roll?.steer({ ...this.pose, ...this.twist }, target, DRIVE_SPEED) ?? target
    // Ramp the request, or an arm that is out would throw the robot over. Folded, the
    // tyres have grip to spare, which makes up for the moment the wheels take to answer.
    const last = this.asked
    const most = (this.out ? 1 : 1.5) * accel * slice
    const gain = min(1, most / max(1e-9, hypot(vx - last.vx, vz - last.vz)))
    this.asked = { vx: last.vx + (vx - last.vx) * gain, vz: last.vz + (vz - last.vz) * gain, omega }
    return this.asked
  }
  private asked: Twist = { ...stop }
  /** Some of the arm hangs over the bumpers. */
  out = false
  /** Read odometry and the gyro, and what the modules are doing. */
  read(
    { x, z, yaw, vx, vz, omega }: Base & Twist,
    modules?: readonly { angle: number; speed: number }[],
  ) {
    if (hypot(x - this.pose.x, z - this.pose.z) > 0.02) this.moved = true
    // A bumper that leans on a wall gives a little. No driver believes to be in the wall.
    const at = { x, z }
    fitField(at, extent(yaw))
    const near = hypot(at.x - x, at.z - z) < 0.02 ? at : { x, z }
    this.pose = { ...near, yaw: Math.atan2(sin(yaw), cos(yaw)) }
    // The encoders of a robot that stands read nothing, however its springs still move.
    const still = hypot(vx, vz) < 0.015 && abs(omega) < 0.02
    this.twist = still ? { ...stop } : { vx, vz, omega }
    this.wheels = swerve(this.twist, yaw).map((w, i) => ({ ...w, ...modules?.[i] }))
    // Whatever holds the robot up, the request must not run away from it.
    const { asked } = this
    const off = hypot(asked.vx - vx, asked.vz - vz)
    const keep = min(1, 1.2 / max(1e-9, off))
    this.asked = { ...asked, vx: vx + (asked.vx - vx) * keep, vz: vz + (asked.vz - vz) * keep }
  }
  /** The robot as it stands, folded unless the operator has it reaching. */
  sample(joints: readonly number[] = folded()) {
    const { x, z, yaw } = this.pose
    return {
      q: [joints[0], joints[1], joints[2], x, z] as Pose,
      yaw,
      speed: hypot(this.twist.vx, this.twist.vz),
      moved: this.moved,
      wheels: this.wheels,
      held: this.held,
    }
  }
}
