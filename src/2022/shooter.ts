import type { RigidRobot } from '../../shared/physics/rigid'
import type { Goal } from './layout'
import { parked } from './climb'
import { ground, reach, elevation, setback } from './robot'

// Chassis centre to Hub centre (m), hood angle (rad), fraction of full tread
// speed. The upper settings aim for the ~1.05 s flight seen on Einstein.
// The two settings were measured together with the hood free to flex.
// Across 3.6–3.75 m more tread speed is needed to hold the same launch speed.
const settings = {
  upper: [
    [1.4, 1.393, 0.632],
    [1.9, 1.326, 0.634],
    [2.4, 1.262, 0.641],
    [2.9, 1.2, 0.649],
    [3.4, 1.14, 0.659],
    [3.6, 1.119, 0.665],
    [3.75, 1.107, 0.688],
    [4.15, 1.065, 0.697],
    [4.4, 1.04, 0.707],
    [4.65, 1.016, 0.715],
  ],
  lower: [
    [1.33, 0.834, 0.22],
    [1.68, 0.834, 0.26],
    [1.89, 0.834, 0.28],
    [2.16, 0.834, 0.3],
    [2.53, 0.834, 0.34],
    [3.03, 0.834, 0.4],
  ],
} as const

export function rangeCard(range: number, goal: Goal) {
  const table = settings[goal]
  for (let i = 1; i < table.length; i++) {
    const [a, pitch, power] = table[i - 1],
      [b, nextPitch, nextPower] = table[i]
    if (range > b) continue
    const f = Math.max(0, (range - a) / (b - a))
    return { pitch: pitch + f * (nextPitch - pitch), power: power + f * (nextPower - power) }
  }
  const [, pitch, power] = table[table.length - 1]
  return { pitch, power }
}

export function loadedPose(range: number, goal: Goal) {
  return [elevation, setback, rangeCard(range, goal).pitch, ...parked]
}

export class Shooter {
  private until = 0
  private mode: 'idle' | 'intake' | 'shoot' = 'idle'
  constructor(readonly robot: RigidRobot) {}

  following(time: number) {
    if (this.mode !== 'shoot') return false
    if (time < this.until) return true
    this.brake()
    return false
  }
  private brake() {
    if (this.mode !== 'idle') this.robot.stop()
    this.mode = 'idle'
  }
  private raise() {
    const [lift, slide] = this.robot.joints
    if (lift > 0.365 || slide < 0.46) return true
    this.robot.aim([0.45, reach, 0, ...parked])
    return false
  }
  idle() {
    this.brake()
    if (this.raise()) this.robot.aim('stow')
  }
  intake() {
    const [lift, slide] = this.robot.joints
    if (slide < reach - 0.015) this.robot.aim([0.44, reach, 0, ...parked])
    else this.robot.aim('intake')
    if (this.mode !== 'intake' && lift < ground + 0.075) {
      this.robot.intake('collect')
      this.mode = 'intake'
    }
  }
  fire(time: number, power: number) {
    this.robot.eject(power, 'shoot')
    this.mode = 'shoot'
    this.until = time + 0.2
  }
  aim(range: number, goal: Goal) {
    this.brake()
    if (!this.raise()) return false
    const q = loadedPose(range, goal)
    this.robot.aim(q)
    const [h, x, a] = this.robot.joints
    return (
      Math.abs(h - elevation) < 0.003 && Math.abs(x - setback) < 0.002 && Math.abs(a - q[2]) < 0.002
    )
  }
}
