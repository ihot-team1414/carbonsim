import { defaultLimits } from '../../shared/physics/drive'
import { BumperRoll } from './glance'
import { steer, type Forecast } from './avoidance'
import { constrainField } from './fieldContact'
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
import {
  swerve,
  driveDemand,
  chassis,
  stop,
  origin,
  weights,
  type Base,
  type Twist,
} from './physics'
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
    this.roll = undefined
    this.heading = undefined
    this.twist = { ...stop }
    this.wheels = swerve(stop, this.pose.yaw)
  }
  get gap() {
    return GRID - this.pose.x - BUMPER
  }
  step(
    c: Config,
    keys: Set<string>,
    seconds: number,
    traffic?: Forecast,
    contact?: (elapsed: number, dt: number) => void,
    pad?: { forward: number; right: number; turn: number; lock: boolean; fine: boolean },
    /** Steering that lines the robot up, in place of the driver's own. */
    aid?: Twist,
    /** What the arm makes of where the chassis is going. */
    ease?: (goal: Twist) => Twist,
  ) {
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
    this.roll =
      traffic && contact && !fine && (x || z) ? (this.roll ?? new BumperRoll()) : undefined
    // Keep the driver's field heading through a side impact. A deliberate
    // turn takes over until the wheels finish decelerating from that turn.
    if (!this.roll || goal.omega) this.heading = undefined
    else if (this.heading === undefined && !this.twist.omega) this.heading = this.pose.yaw
    if (this.heading !== undefined) {
      const delta = this.heading - this.pose.yaw
      const error = Math.atan2(sin(delta), cos(delta))
      const limit = min(3.3, Math.sqrt(13 * abs(error)))
      goal.omega = clamp(5 * error, -limit, limit)
    }
    const resting = !this.twist.vx && !this.twist.vz && !this.twist.omega
    if (!contact && resting && !traffic && !x && !z && !goal.omega) return false
    const mass = weights(c, this.held).reduce((a, b) => a + b)
    // About 31 A per module at full thrust. Heavier setups stay force-limited.
    const accel = min(DRIVE_ACCEL, defaultLimits.maxForce / mass)
    const target = traffic ? steer(this.pose, this.twist, goal, traffic, accel) : goal
    const commanded = target.vx || target.vz || target.omega
    if (resting && !commanded && !contact) return false
    const count = Math.ceil(seconds * (contact ? 180 : 100))
    const start = this.pose
    for (let i = 0; i < count; i++) {
      const dt = seconds / count
      if (commanded || this.twist.vx || this.twist.vz || this.twist.omega) {
        const aim = this.roll?.steer({ ...this.pose, ...this.twist }, target, DRIVE_SPEED)
        this.integrate(c, aim ?? target, dt, mass, accel)
      }
      contact?.((i + 1) * dt, dt)
    }
    return this.pose !== start
  }
  private integrate(c: Config, goal: Twist, dt: number, mass: number, accel: number) {
    const { x, z, yaw } = this.pose,
      old = this.twist
    const { motors } = driveDemand(old, goal, yaw, dt, mass, accel)
    const actual = chassis(motors, yaw)
    const move = (vx: number, vz: number) => {
      const b = {
        x: x + vx * dt,
        z: z + vz * dt,
        yaw: yaw + actual.omega * dt,
        vx,
        vz,
        omega: actual.omega,
        half: BUMPER,
      }
      constrainField(b, this.pose, false, 'own')
      return b
    }
    const b = move(actual.vx, actual.vz)
    const clean = (d: number) => (abs(d) < 1e-6 ? 0 : d)
    this.twist = { vx: clean(b.vx), vz: clean(b.vz), omega: clean(b.omega) }
    // A field impulse is independent of motor torque, as in LiveContact.
    this.wheels =
      b.vx === actual.vx && b.vz === actual.vz && b.omega === actual.omega
        ? motors
        : swerve(this.twist, b.yaw)
    this.moved = true
    this.pose = { x: b.x, z: b.z, yaw: Math.atan2(sin(b.yaw), cos(b.yaw)) }
  }
  /** Take over where a contact left the chassis, and how fast. */
  bump({ x, z, yaw, vx, vz, omega }: Base & Twist) {
    this.moved = true
    this.pose = { x, z, yaw: Math.atan2(sin(yaw), cos(yaw)) }
    this.twist = { vx, vz, omega }
    this.wheels = swerve(this.twist, yaw)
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
