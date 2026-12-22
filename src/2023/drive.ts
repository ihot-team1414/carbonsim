import { defaultLimits } from '../../shared/physics/drive'
import { BumperRoll } from './glance'
import { chuteSkew, offset } from './variation'
import { steer, type Forecast } from './avoidance'
import { constrainField } from './fieldContact'
import {
  DRIVE_SPEED,
  DRIVE_ACCEL,
  extent,
  floorClear,
  waitingRoll,
  startingYaw,
  startingBase,
  feedLength,
  objectRoll,
  ROLLER_RADIUS,
  BUMPER,
  GRID,
  clamp,
  folded,
  grip,
  feedPoint,
  fk,
  type Config,
  type PrintFrame,
  thrown,
} from './motion'
import { swerve, driveDemand, chassis, stop, origin, weights, type Twist } from './physics'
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
  printFrame?: PrintFrame
  placed: number[] | null = null
  placedRoll = 0
  wheels = swerve(stop, 0)
  reset(c: Config) {
    this.moved = false
    this.pose = startingBase(c)
    this.held = false
    this.printFrame = undefined
    this.placed = null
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
  ) {
    const value = (k: string) => Number(keys.has(k))
    const fine = pad?.fine || keys.has('ShiftLeft') || keys.has('ShiftRight')
    const x = pad?.lock ? 0 : value('KeyD') - value('KeyA') || pad?.right || 0,
      z = pad?.lock ? 0 : value('KeyS') - value('KeyW') || -(pad?.forward ?? 0),
      turn = pad?.lock ? 0 : value('KeyE') - value('KeyQ') || pad?.turn || 0
    const v = (fine ? 0.4 : DRIVE_SPEED) / max(1, hypot(x, z))
    const goal = {
      vx: x * v,
      vz: z * v,
      omega: (fine ? 0.45 : 3.3) * turn,
    }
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
    let b = move(actual.vx, actual.vz)
    if (!this.held && !this.placed && c.source === 'floor' && c.piece === 'cone') {
      const clear = () => floorClear(c, b.x, b.z, b.yaw)
      if (!clear()) b = move(0, actual.vz)
      if (!clear()) b = move(actual.vx, 0)
      if (!clear()) b = { x, z, yaw, ...stop, half: BUMPER }
    }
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
  sample(c: Config, lost = false) {
    const { x, z, yaw } = this.pose
    const q = folded(x, z),
      f = fk(q, c.piece)
    const cargo = this.held
      ? [x + (f.x - x) * cos(yaw), f.y - grip(c.piece), z + (f.x - x) * sin(yaw)]
      : (this.placed ?? feedPoint(c, thrown(c) ? Infinity : 1))
    const error = offset(c)
    if (!this.held && !this.placed && error) {
      cargo[0] -= sin(startingYaw(c)) * error
      cargo[2] += cos(startingYaw(c)) * error
    }
    return {
      q,
      yaw,
      speed: hypot(this.twist.vx, this.twist.vz),
      moved: this.moved,
      placed: !!this.placed,
      awaitingThrow: thrown(c) && !this.held,
      lost: lost && !this.held,
      cargo,
      cargoYaw: this.held ? yaw : this.placed ? 0 : startingYaw(c) + chuteSkew(c),
      bank: !this.held && !this.placed ? (c.loose?.bank ?? 0) : 0,
      rollerAngle: this.held ? feedLength(c.piece) / ROLLER_RADIUS : 0,
      roll: this.held
        ? objectRoll(c.piece, f.pitch)
        : this.placed
          ? this.placedRoll
          : waitingRoll(c),
      insertion: this.held ? 1 : 0,
      wheels: this.wheels,
      held: this.held,
      printFrame: this.held ? this.printFrame : c.loose?.printFrame,
    }
  }
}
