// Feedback maneuvers use only local wheel odometry, mechanism encoders and
// surveyed field landmarks. Driving, turning, braking and contact all go
// through the same drivetrain as the human controls.
import type { Alliance } from '../../shared/game'
import { stop, type Base, type Twist } from '../../shared/physics/drive'
import { cos, sin, type RigidRobot } from '../../shared/physics/rigid'
import { atan2, hypot } from '../../shared/physics/rigid/math'
import { fromWall, hab, middle, type Point } from './layout'
import { closed, deployed, footClearance, open } from './robot'

export const error = (a: number, b: number) => atan2(sin(b - a), cos(b - a))
export const distance = (p: Point, q: Point) => hypot(p.x - q.x, p.z - q.z)
export const near = (p: Base, q: Base, tolerance: number) =>
  distance(p, q) < tolerance && Math.abs(error(p.yaw, q.yaw)) < tolerance * 1.6

export function approach(p: Base, q: Base, limit = 3.4): Twist {
  const d = distance(p, q),
    angle = error(p.yaw, q.yaw)
  const fraction = d > 1e-6 ? Math.min(7.5, limit / d, Math.sqrt(6.1 / d)) : 0
  return {
    vx: (q.x - p.x) * fraction,
    vz: (q.z - p.z) * fraction,
    omega: Math.sign(angle) * Math.min(3, 7.4 * Math.abs(angle), Math.sqrt(13 * Math.abs(angle))),
  }
}

export class Dock {
  private stage = 0
  constructor(
    readonly side: Alliance,
    readonly lane: number,
  ) {}
  get status() {
    return [
      'Line up on HAB 1',
      'Raise both jacks',
      'Set front wheels',
      'Fold front jack',
      'Drive on rear casters',
      'Fold rear jack',
      'Park on HAB',
    ][this.stage]
  }
  target(): Base {
    const x = [1.69, 1.69, 1.453, 1.453, 0.912, 0.912, 0.766][this.stage]
    return {
      x: fromWall(this.side, x),
      z: middle + hab.lane * this.lane,
      yaw: this.side === 'blue' ? Math.PI : 0,
    }
  }
  drive(r: RigidRobot) {
    const q = this.target()
    const rise = (this.lane === 0 ? hab.high : hab.mid) - hab.low
    const travel = rise + footClearance + 0.013
    const front = this.stage === 1 || this.stage === 2 ? travel : 0
    const rear = this.stage >= 1 && this.stage <= 4 ? travel : 0
    const holding = r.held[0]?.kind === 'hatch'
    r.aim([0.779, holding ? deployed : 0, holding ? closed : open, rear, front, 0, 0])
    r.stop()
    // Raised, it can only roll along its own length.
    const aligned =
      this.stage === 0 || this.stage > 5
        ? near(r.chassis, q, 0.007)
        : Math.abs(r.chassis.x - q.x) < 0.007
    if (this.stage < 6 && aligned && r.arrived) this.stage++
    if (aligned) return stop
    return approach(r.chassis, q, this.stage === 0 ? 2.1 : 0.42)
  }
}
