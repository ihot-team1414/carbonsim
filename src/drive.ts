import { offset } from './variation'
import { steer, type Forecast } from './avoidance'
import { FIELD_MIN_Z, FIELD_MAX_Z } from './fieldLayout'
import { fieldClear } from './navigation'
import {
  DRIVE_SPEED,
  DRIVE_ACCEL,
  HIGH_X,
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
import { swerve, chassis, stop, origin, weights, type Twist } from './physics'
const { abs, sin, cos, min, max, hypot } = Math
export const INCH = 0.0254
export { extent }
export class Driver {
  pose = { ...origin }
  twist = { ...stop }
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
  ) {
    const value = (k: string) => Number(keys.has(k))
    const fine = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const x = value('KeyD') - value('KeyA'),
      z = value('KeyS') - value('KeyW')
    const v = (fine ? 0.4 : DRIVE_SPEED) / max(1, hypot(x, z))
    const goal = {
      vx: x * v,
      vz: z * v,
      omega: (fine ? 0.45 : 3.3) * (value('KeyE') - value('KeyQ')),
    }
    const resting = !this.twist.vx && !this.twist.vz && !this.twist.omega
    if (!contact && resting && !traffic && !x && !z && !goal.omega) return false
    const mass = weights(c, this.held).reduce((a, b) => a + b)
    const accel = min(DRIVE_ACCEL, 300 / mass)
    const target = traffic ? steer(this.pose, this.twist, goal, traffic, accel) : goal
    const commanded = target.vx || target.vz || target.omega
    if (resting && !commanded && !contact) return false
    const count = Math.ceil(seconds * (contact ? 180 : 100))
    const start = this.pose
    for (let i = 0; i < count; i++) {
      const dt = seconds / count
      if (commanded || this.twist.vx || this.twist.vz || this.twist.omega)
        this.integrate(c, target, dt, mass, accel)
      contact?.((i + 1) * dt, dt)
    }
    return this.pose !== start
  }
  private integrate(c: Config, goal: Twist, dt: number, mass: number, accel: number) {
    const { x, z, yaw } = this.pose,
      old = this.twist
    const dx = goal.vx - old.vx,
      dz = goal.vz - old.vz
    const s = min(1, (accel * dt) / max(1e-8, hypot(dx, dz)))
    // Solve for a feasible acceleration. Scaling the entire velocity when
    // voltage saturates would also undo speed the robot already built up.
    const dw = clamp(goal.omega - old.omega, -8 * dt, 8 * dt)
    const demand = (fraction: number) => {
      const dvx = dx * s * fraction,
        dvz = dz * s * fraction,
        domega = dw * fraction
      return swerve(
        { vx: old.vx + dvx, vz: old.vz + dvz, omega: old.omega + domega },
        yaw,
        dvx / dt,
        dvz / dt,
        mass,
        domega / dt,
      )
    }
    let motors = demand(1)
    if (motors.some((w) => w.usage > 1)) {
      let lo = 0,
        hi = 1
      for (let i = 0; i < 10; i++) {
        const mid = (lo + hi) / 2
        if (demand(mid).some((w) => w.usage > 1)) hi = mid
        else lo = mid
      }
      motors = demand(lo)
    }
    const actual = chassis(motors, yaw)
    let heading = yaw + actual.omega * dt
    const back = HIGH_X
    if (!fieldClear(x, z, extent(heading))) heading = yaw
    const edge = extent(heading)
    let nx = clamp(x + actual.vx * dt, back + edge, GRID - edge)
    let nz = clamp(z + actual.vz * dt, FIELD_MIN_Z + edge, FIELD_MAX_Z - edge)
    if (!fieldClear(nx, nz, edge)) {
      if (fieldClear(x, nz, edge)) nx = x
      else if (fieldClear(nx, z, edge)) nz = z
      else {
        nx = x
        nz = z
      }
    }
    if (!this.held && !this.placed && c.source === 'floor') {
      if (!floorClear(c, nx, nz, heading)) {
        if (floorClear(c, x, nz, heading)) nx = x
        else if (floorClear(c, nx, z, heading)) nz = z
        else {
          nx = x
          nz = z
          heading = yaw
        }
      }
    }
    const clean = (d: number) => (abs(d) < 1e-6 ? 0 : d)
    this.twist = {
      vx: clean((nx - x) / dt),
      vz: clean((nz - z) / dt),
      omega: clean((heading - yaw) / dt),
    }
    this.wheels = swerve(
      this.twist,
      yaw,
      (this.twist.vx - old.vx) / dt,
      (this.twist.vz - old.vz) / dt,
      mass,
      (this.twist.omega - old.omega) / dt,
    )
    this.moved = true
    this.pose = { x: nx, z: nz, yaw: Math.atan2(sin(heading), cos(heading)) }
  }
  sample(c: Config) {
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
      cargo,
      cargoYaw: this.held ? yaw : this.placed ? 0 : startingYaw(c),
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
