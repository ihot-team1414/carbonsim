import { defaultLimits, stop, type Body, type Twist } from '../../shared/physics'
import { draw } from '../../shared/sim'
import { LENGTH, SOURCES, X, sign, type Alliance, type XZ } from './field'
import { carried, capture, release, SHOOTER, solveShot, stagingArea, stagingSpots } from './notes'
import type { Note } from './types'

// Practice roles informed by the 2024 Einstein finals. These are simulated
// chassis with their own commands and contact response, not recorded tracks.
const { sin, cos, atan2, min, max, hypot, abs, sqrt, PI } = Math
const distance = (a: XZ, b: XZ) => hypot(a.x - b.x, a.z - b.z)
const wrap = (a: number) => atan2(sin(a), cos(a))
const turn = (error: number) => Math.sign(error) * min(abs(error) * 7, sqrt(13 * abs(error)))
function follow(b: Body, p: XZ, yaw: number, cap = defaultLimits.maxSpeed): Twist {
  const d = distance(b, p)
  const k = min(4.5, cap / max(d, 0.001), sqrt(9 / max(0.001, d)))
  return { vx: (p.x - b.x) * k, vz: (p.z - b.z) * k, omega: turn(wrap(yaw - b.yaw)) }
}

type Passer = { held?: Note; aim?: XZ; readyAt: number; load: number; pitch: number; speed: number }
export class Traffic {
  readonly bodies: Body[]
  private allies: Passer[]
  private spots
  private next = 0
  private routes
  private waypoint = [0, 0, 0]
  private pause = [0, 0, 0]
  passes = 0
  constructor(
    private side: Alliance,
    private seed: number,
  ) {
    const point = (x: number, z: number) => ({ x: X(side, x), z })
    this.spots = stagingSpots(side)
    this.allies = [0, 1].map((i) => ({
      readyAt: 15 + i * 3.3,
      load: 0,
      pitch: SHOOTER.low,
      speed: 0,
    }))
    this.bodies = [
      [1.2, 5.4],
      [1.3, 1.03],
      [LENGTH - 1.53, 2.78],
      [LENGTH - 1.3, 5.1],
      [LENGTH - 1.2, 6.68],
    ].map(([x, z], i) => ({
      ...point(x, z),
      ...stop,
      yaw: i < 2 ? (side === 'blue' ? 0 : PI) : side === 'red' ? 0 : PI,
      mass: 53,
      half: 0.425,
    }))
    // A short-cycle opponent and two cross-field runs. Put oncoming
    // traffic in the same open lane, with a second route along the amps.
    this.routes = [
      [
        [14.34, 1.1],
        [14.5, 3.6],
        [12.7, 2.08],
        [14.18, 2.6],
        [14.64, 4.48],
      ],
      [
        [12.1, 6.27],
        [7.75, 6.44],
        [1.92, 6.46],
        [8.6, 7.3],
        [13.79, 6.2],
      ],
      [
        [14.34, 1.22],
        [8.2, 1.2],
        [6.86, 2.4],
        [7.1, 6.52],
        [2.6, 7.14],
        [8.23, 6.36],
        [13.9, 6.6],
      ],
    ].map((route) => route.map(([x, z]) => point(x, z)))
  }
  private receiver(i: number) {
    const feed = SOURCES[this.side].feed
    return { x: feed.x - sign(this.side) * (i ? 1.05 : 0.25), z: feed.z + (i ? 0.74 : -0.36) }
  }
  // One source chute. A second passer may wait in a separate lane.
  delivery(time: number, notes: Note[]) {
    if (time < 15 || time > 140) return
    for (let i = 0; i < 2; i++) {
      const a = this.allies[i],
        p = this.receiver(i)
      if (
        a.held ||
        time < a.readyAt ||
        distance(this.bodies[i], p) > 0.72 ||
        hypot(this.bodies[i].vx, this.bodies[i].vz) > 0.3
      )
        continue
      if (!notes.some((n) => n.state === 'floor' && distance(n, p) < 0.88)) return p
    }
  }
  requests(time: number, notes: Note[]) {
    return this.bodies.map((b, i) => {
      const x = X(this.side, b.x)
      if (i < 2) {
        const a = this.allies[i],
          pad = this.receiver(i)
        const yaw = this.side === 'blue' ? 0 : PI
        if (time < 15) {
          // Stay on our side in Auto and leave the wing clear for cleanup.
          const z = i ? 1.05 : 6.6
          return follow(b, { x: X(this.side, !i && b.z < 6.2 ? 2 : 7.23), z }, yaw)
        }
        const lane = i ? 7.36 : 6.26
        if (!a.held) {
          if (x < 8.5 && b.z < 5.9) return follow(b, { x: X(this.side, 7.26), z: lane }, yaw)
          if (x < 12.9) return follow(b, { x: X(this.side, 13.65), z: lane }, yaw)
          const n = notes.find((n) => n.state === 'floor' && distance(n, pad) < 0.96)
          // Approach the loose Note from the feed side with the intake open.
          if (n && time >= a.readyAt) {
            const angle = atan2(n.z - b.z, n.x - b.x)
            const d = distance(n, b)
            return follow(
              b,
              n,
              angle,
              abs(wrap(angle - b.yaw)) > 0.36 ? 0 : min(1.45, max(0, d - 0.44) * 5),
            )
          }
          return follow(b, { x: pad.x - sign(this.side) * 0.62, z: pad.z }, yaw)
        }
        const point = { x: X(this.side, i ? 7.43 : 9.46), z: lane }
        const sol = solveShot(b, this.side, 'pass', a.aim)
        return follow(b, point, sol.yaw)
      }
      const j = i - 2,
        route = this.routes[j],
        k = this.waypoint[j],
        p = route[k % route.length]
      if (time < 15 && j > 0)
        return follow(
          b,
          { x: X(this.side, 9.18), z: j === 1 ? 6.6 : 1.02 },
          this.side === 'blue' ? PI : 0,
        )
      if (distance(b, p) < 0.48 && this.pause[j] === 0)
        this.pause[j] = time + 0.33 + draw(this.seed, 100 * j + k) * 1.55
      if (this.pause[j] && time > this.pause[j]) {
        this.pause[j] = 0
        this.waypoint[j]++
      }
      return follow(
        b,
        p,
        j === 0 ? atan2(b.z - 2.66, b.x - X(this.side, LENGTH)) : atan2(p.z - b.z, p.x - b.x),
        4.55,
      )
    })
  }
  advance(time: number, dt: number, notes: Note[]) {
    this.allies.forEach((a, i) => {
      const b = this.bodies[i]
      if (!a.held && time >= a.readyAt && time > 15) {
        const n = notes.find(
          (n) => n.state === 'floor' && distance(n, this.receiver(i)) < 1.7 && capture(n, b),
        )
        if (n) {
          a.held = n
          n.state = 'intake'
          n.progress = 0
          a.aim = this.spots[this.next++ % this.spots.length]
          a.load = time
        }
      }
      const n = a.held
      if (!n) return
      const sol = solveShot(b, this.side, 'pass', a.aim)
      a.pitch += max(-dt * SHOOTER.slew, min(dt * SHOOTER.slew, sol.pitch - a.pitch))
      a.speed += max(-dt * SHOOTER.spinUp, min(dt * SHOOTER.spinUp, sol.speed - a.speed))
      if (n.state === 'intake') {
        n.progress = min(1, n.progress + dt / SHOOTER.intakeSeconds)
        if (n.progress === 1) n.state = 'held'
      }
      const loaded = notes.filter((p) => p.state === 'floor' && stagingArea(p, this.side)).length
      if (
        n.state === 'held' &&
        loaded < 5 &&
        sol.reachable &&
        abs(wrap(b.yaw - sol.yaw)) < 0.015 &&
        hypot(b.vx, b.vz) < 0.16 &&
        abs(a.pitch - sol.pitch) < 0.015 &&
        abs(a.speed - sol.speed) < 0.1 &&
        X(this.side, b.x) < 10
      ) {
        n.state = 'feed'
        n.progress = 0
      }
      carried(n, b, a.pitch)
      if (n.state === 'feed') {
        n.progress = min(1, n.progress + dt / SHOOTER.feedSeconds)
        if (n.progress === 1) {
          release(n, b, a.pitch, a.speed)
          this.passes++
          a.held = undefined
          a.readyAt = max(time, a.load + 7.9 + draw(this.seed, 480 + this.passes) * 3.2)
        }
      }
    })
  }
}
