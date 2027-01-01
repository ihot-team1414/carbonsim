// Break off a shoving match. Robots with the same grip can lean on each other
// for ever, so a driver who gets nowhere backs off and tries another line. It
// needs only the robot's own request and wheel odometry.
import type { Twist } from '../physics/drive'
import { hypot } from '../physics/rigid/math'

const pushing = 0.35 // m/s asked for
const progress = 0.12 // m/s gained on average. Pushing robots also rock to and fro.
const patience = 1.2 // s
const retreat = 0.75 // s
const aside = 1.5 // s, far enough for another robot to come past
const speed = 1.5 // m/s

export class Escape {
  private since?: number
  private last = 0
  private way = { x: 0, z: 0 }
  private until = -Infinity
  private out = { vx: 0, vz: 0, omega: 0 }
  /** Alternate the side it peels off to, starting from this one. */
  constructor(private side: 1 | -1 = 1) {}
  /** `yields` is for a driver with nothing to deliver, who clears the lane. */
  drive(now: number, request: Twist, velocity: Readonly<Twist>, yields = false): Twist {
    if (now < this.until) return this.out
    const want = hypot(request.vx, request.vz)
    if (want < pushing) {
      this.since = undefined
      return request
    }
    // Time that its driver spent on something else does not count.
    if (this.since === undefined || now - this.last > 0.1) {
      this.since = this.last = now
      this.way = { x: 0, z: 0 }
    }
    this.way.x += velocity.vx * (now - this.last)
    this.way.z += velocity.vz * (now - this.last)
    this.last = now
    const spent = now - this.since
    if (spent < patience) return request
    this.since = undefined
    if (hypot(this.way.x, this.way.z) > progress * spent) return request
    // Straight back would only meet the same obstacle again.
    const x = -request.vx / want,
      z = -request.vz / want
    const [back, across] = yields ? [0.35, 0.94] : [0.8, 0.6]
    this.out = {
      vx: speed * (back * x - across * this.side * z),
      vz: speed * (back * z + across * this.side * x),
      omega: 0,
    }
    this.side = this.side === 1 ? -1 : 1
    this.until = now + (yields ? aside : retreat)
    return this.out
  }
}
