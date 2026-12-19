import { type Body, type Twist } from '../../../shared/physics'
import type { Point } from '../../../shared/planning'
import { stations, levelLimit, halfWidth } from '../terrain'
import { modules } from '../physics'
import { clamp } from '../kinematics'
import { delta } from './alignment'
import { route } from './routes'

const { abs, hypot, sin, cos, PI } = Math
export const endgame = 30
export const returnTime = 15

// Each wheel must be supported by our platform or a ramp at the horn.
// A bumper touching the station while the rear axle is on carpet doesn't count.
export function docked(b: Body, station: (typeof stations)[number]) {
  const c = cos(b.yaw),
    s = sin(b.yaw)
  return modules.every(
    ([x, z]) =>
      abs(b.x - station.x + c * x - s * z) < station.halfLength &&
      abs(b.z - station.z + s * x + c * z) < halfWidth,
  )
}

type Berth = { x: number; z: number; entry: number }
function allocate(ids: number[], robots: Body[], station: (typeof stations)[number]) {
  // Three 35.5-inch bumpers won't fit abreast between 96-inch guards.
  // Put two nose to nose across the pivot and center the third alongside.
  const team = ids.map((i) => robots[i])
  let best = Infinity
  let assignment: Berth[] = []
  function tryOrder(order: Berth[], choices: Berth[], cost: number) {
    if (!choices.length) {
      if (cost >= best) return
      best = cost
      assignment = order
      return
    }
    const b = team[order.length]
    for (const berth of choices) {
      const dx = b.x - station.x
      const wrongEnd = berth.entry && dx * berth.entry < -0.6
      const distance = hypot(b.x - berth.x, b.z - berth.z)
      tryOrder(
        [...order, berth],
        choices.filter((v) => v !== berth),
        cost + distance + (wrongEnd ? 5 : 0) + (distance < 0.16 ? -3 : 0),
      )
    }
  }
  const bay = (x: number, z: number) => ({
    x: station.x + x,
    z: station.z + z,
    entry: Math.sign(x),
  })
  if (ids.length === 1) return [bay(0, 0)]
  if (ids.length === 2) tryOrder([], [bay(0, 0.51), bay(0, -0.51)], 0)
  if (ids.length === 3)
    for (const z of [0.51, -0.51]) tryOrder([], [bay(0, z), bay(-0.47, -z), bay(0.47, -z)], 0)
  return assignment
}

export class Docking {
  private members = ''
  private plans = new Map<number, { target: Berth; point?: Point; next: number }>()
  constructor(private index: number) {}
  update(ids: number[], robots: Body[]) {
    const key = ids.join()
    if (key === this.members) return
    this.members = key
    this.plans.clear()
    const berths = allocate(ids, robots, stations[this.index])
    ids.forEach((i, k) => this.plans.set(i, { target: berths[k], next: 0 }))
  }
  drive(
    i: number,
    robots: Body[],
    time: number,
    tilt: number,
  ): { cmd: Twist; status: string } | undefined {
    const plan = this.plans.get(i)
    if (!plan) return
    const b = robots[i],
      s = stations[this.index],
      g = plan.target
    const dx = b.x - s.x
    const straight = abs(b.z - s.z) < 0.79 && abs(dx) < 1.18
    // Approach parallel to the guards. Either end can take a centered robot.
    const end = g.entry || Math.sign(dx) || 1
    const linedUp = straight || (abs(b.z - g.z) < 0.08 && abs(dx) < 1.65 && dx * end > 0)
    const yaw = Math.round(b.yaw / (PI / 2)) * (PI / 2)
    const turn = clamp(delta(yaw - b.yaw) * 5, -2.8, 2.8)
    if (!linedUp) {
      const stage = { x: s.x + 1.42 * end, z: g.z }
      if (
        !plan.point ||
        plan.next <= time ||
        hypot(plan.point[0] - b.x, plan.point[1] - b.z) < 0.06
      ) {
        plan.next = time + 0.15
        plan.point = route(i, robots, stage)
      }
      const x = plan.point[0] - b.x,
        z = plan.point[1] - b.z
      const gain = Math.min(4, 2.05 / Math.max(0.01, hypot(x, z)))
      let vx = x * gain,
        vz = z * gain
      // Yield to crossing traffic on the return trip. Use a consistent
      // passing side for head-on approaches, then replan from the new pose.
      for (const other of robots) {
        if (b === other || hypot(x, z) < 0.25) continue
        const u = other.x - b.x,
          v = other.z - b.z
        const d = hypot(u, v)
        if (d > 1.8 || u * vx + v * vz <= 0 || (abs(dx) < 2 && abs(other.x - s.x) < 0.65)) continue
        const push = clamp((1.7 - d) * 1.6, 0, 1)
        const pass = u * vz - v * vx >= 0 ? 1 : -1
        vx -= push * (u + pass * v)
        vz -= push * (v - pass * u)
      }
      return { cmd: { vx, vz, omega: turn }, status: 'Returning to station' }
    }
    plan.point = undefined
    const error = g.x - b.x
    const trimming = abs(error) < 0.16 && abs(b.z - g.z) < 0.12
    // Drive up the high side when the deck rocks. Limit trim so a late
    // arrival cannot push its partners off the other end.
    const level = abs(tilt) <= levelLimit
    const trim = trimming && !level ? clamp(tilt * 0.6, -0.09, 0.09) : 0
    const vx = clamp(error * 3.6 - b.vx * 0.36 + trim, -1.3, 1.3)
    const vz = clamp((g.z - b.z) * 4, -0.8, 0.8)
    const steady = level && trimming && hypot(b.vx, b.vz) < 0.1 && abs(error) < 0.035
    return {
      cmd: { vx, vz, omega: turn },
      status: steady ? 'Balanced' : trimming ? 'Balancing' : 'Climbing',
    }
  }
}
