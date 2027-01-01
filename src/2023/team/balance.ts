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

/** Where a robot ends up on the deck. `along` counts from the middle toward the end
 *  that the crew drives on from, and `lane` across the field. */
type Berth = { along: number; lane: number }
type Station = (typeof stations)[number]
type Plan = {
  berth: Berth
  point?: Point
  next: number
  /** Closest it has come to the ramp, and when. */
  left: number
  since: number
}
/** Where robots line up for the ramp, metres from the middle, and where the last one
 *  waits its turn with room for the others to get past. */
const entry = 1.75
const line = 2.9

function allocate(team: Body[], station: Station, end: number) {
  // Three 35.5-inch bumpers won't fit abreast between 96-inch guards.
  // Put two nose to nose across the pivot and center the third alongside.
  let best = Infinity
  let assignment: Berth[] = []
  const spots = team.map((b) => ({ dx: (b.x - station.x) * end, dz: b.z - station.z }))
  const away = ({ dx, dz }: (typeof spots)[number], lane: number) => hypot(dx - entry, dz - lane)
  /** Somebody who comes later would have to get past somebody who already lines up. */
  const crossings = (order: Berth[]) =>
    order.reduce((sum, p, k) => {
      const late = order.filter((q, n) => {
        const from = spots[n].dz - p.lane
        const after = away(spots[n], q.lane) > away(spots[k], p.lane)
        return n !== k && after && abs(from) > 0.5 && (p.lane - q.lane) * from > 0
      })
      return sum + late.length
    }, 0)
  function tryOrder(order: Berth[], choices: Berth[], cost: number) {
    if (!choices.length) {
      cost += 2 * crossings(order)
      if (cost >= best) return
      best = cost
      assignment = order
      return
    }
    const at = spots[order.length]
    for (const berth of choices) {
      // Whoever drives on last has time to come from further away. In a lane that
      // somebody already stands in, that one goes ahead.
      const last = berth.along > 0
      const inLane = abs(at.dx) < 1 && abs(at.dz - berth.lane) < 0.2
      const way = inLane ? (last ? 3 : -3) : away(at, berth.lane) * (last ? 0.5 : 1)
      tryOrder(
        [...order, berth],
        choices.filter((v) => v !== berth),
        cost + way,
      )
    }
  }
  const middle = (lane: number): Berth => ({ along: 0, lane })
  if (team.length === 1) return [middle(0)]
  if (team.length === 2) tryOrder([], [middle(0.51), middle(-0.51)], 0)
  if (team.length === 3)
    for (const lane of [0.51, -0.51]) {
      const pair = [-0.45, 0.45].map((along): Berth => ({ along, lane: -lane }))
      tryOrder([], [middle(lane), ...pair], 0)
    }
  // Two in one lane hang over both edges of the deck, so they lean on each other.
  return assignment.map(({ along, lane }, k) => ({
    along: Math.sign(along) * (team[k].half - 0.012),
    lane,
  }))
}
/** The end of the station that the crew reaches soonest. */
function nearestEnd(team: Body[], station: Station) {
  const way = (end: number) =>
    team.reduce((sum, b) => {
      const dx = (b.x - station.x) * end
      return sum + hypot(dx - entry, b.z - station.z) + (dx < -1 ? 2 : 0)
    }, 0)
  return way(1) < way(-1) ? 1 : -1
}

/** How far short of their places a crew waits until everybody is aboard, metres. That
 *  holds the end they drive on from down. Nobody can climb the ramp at the end that
 *  stands up. */
const queue = 0.34
/** The same for the one alongside a pair, who has to outweigh whoever goes first. */
const counterweight = 0.42
/** How far past the middle the first of a pair waits for the other one. */
const ahead = 0.1
/** Seconds to level the station once everybody is aboard. */
const levelling = 5
/** Within this of the middle a robot has all its wheels on the ramps, metres. */
const boarded = 0.94

export class Docking {
  private members = ''
  private plans = new Map<number, Plan>()
  /** The end that everyone drives on from, seen from the middle. */
  private end = 1
  /** Everybody is aboard, or those who are not will not make it. */
  private closed = false
  /** How far everybody but a pair in one lane still stands short of their places. */
  private short = 0
  private centred = true
  private seen = 0
  constructor(private index: number) {}
  private get station() {
    return stations[this.index]
  }
  /** Chassis seen from the middle of the station, toward the end they drive on from. */
  private along(b: Body) {
    return (b.x - this.station.x) * this.end
  }
  private on(b: Body, { lane }: Berth) {
    return abs(b.z - this.station.z - lane) < 0.15 && abs(this.along(b)) < boarded
  }

  update(ids: number[], robots: Body[]) {
    const key = ids.join()
    if (key === this.members) return
    this.members = key
    this.plans.clear()
    this.end = nearestEnd(
      ids.map((i) => robots[i]),
      this.station,
    )
    this.assign(ids, robots)
  }
  /** Give everybody a place, and hold the near end down until they are all there. */
  private assign(ids: readonly number[], robots: Body[]) {
    this.closed = false
    this.short = [0, 0, queue, counterweight][ids.length]
    this.centred = !this.short
    const team = ids.map((i) => robots[i])
    const berths = allocate(team, this.station, this.end)
    ids.forEach((i, k) =>
      this.plans.set(i, { berth: berths[k], next: 0, left: Infinity, since: this.seen }),
    )
  }
  /** Where a robot should stand now. */
  private spot(i: number, robots: Body[]) {
    const { berth } = this.plans.get(i)!
    if (!berth.along) return this.short
    if (berth.along > 0) return berth.along
    const crew = [...this.plans].filter(([j]) => j !== i)
    const [mate] = crew.filter(([, other]) => other.berth.lane === berth.lane)
    const b = robots[mate[0]]
    if (this.closed || (abs(b.z - this.station.z - berth.lane) < 0.15 && this.along(b) < 1.1)) {
      // Make way for the other one of the pair as it comes up behind.
      const room = this.along(b) - b.half - robots[i].half - 0.03
      return clamp(room, berth.along, -ahead)
    }
    // Past the middle it pulls the far end down. Let somebody hold the near one first.
    const held = crew.some(
      ([j, other]) => this.on(robots[j], other.berth) && this.along(robots[j]) > 0.15,
    )
    return held ? -ahead : queue
  }
  /** Look at the whole crew once a tick, before anybody drives. `left` is the time to
   *  the horn. */
  watch(robots: Body[], time: number, left: number, tilt: number) {
    const dt = Math.min(0.1, time - this.seen)
    this.seen = time
    const crew = [...this.plans].map(([i, { berth }]) => ({ b: robots[i], berth }))
    const there = crew.filter(({ b, berth }) => this.on(b, berth))
    this.closed ||= left < levelling || there.length === crew.length
    // Two that want to get past each other lock bumpers. Let them change places.
    const stuck = !this.closed && [...this.plans.values()].some(({ since }) => time - since > 1.2)
    // Somebody fell off again, and there is time for another go.
    const missing = this.closed && there.length < crew.length && left > levelling + 5
    if (stuck || missing) this.assign([...this.plans.keys()], robots)
    if (!this.closed || !there.length) return
    // The pair hangs over both edges of the deck. It has to be in its place before the
    // deck comes up under it, so only then does the one alongside let go.
    const near = (spot: number, b: Body, room: number) => abs(spot - this.along(b)) < room
    const pair = there.filter(({ berth }) => berth.along)
    const waiting = pair.length > 1 && left > levelling - 1.5
    if (waiting && !pair.every(({ b, berth }) => near(berth.along, b, 0.05))) return
    const rest = there.filter(({ berth }) => !berth.along)
    if (!rest.every(({ b }) => near(this.short, b, 0.12))) return
    if (!this.centred) {
      this.short = Math.max(0, this.short - 0.4 * dt)
      this.centred = !this.short
    } else if (abs(tilt) > levelLimit && there.every(({ b }) => abs(b.vx) < 0.15))
      // The deck comes level once nearly no weight is off centre. No robot carries its
      // weight exactly in the middle, so creep up the slope until it does.
      this.short = clamp(this.short + Math.sign(tilt) * this.end * 0.07 * dt, -0.5, 0.5)
  }
  drive(
    i: number,
    robots: Body[],
    time: number,
    tilt: number,
    /** Pieces on the carpet. One that comes along onto the deck ends up in the way. */
    loose: readonly { x: number; z: number }[] = [],
  ): { cmd: Twist; status: string } | undefined {
    const plan = this.plans.get(i)
    if (!plan) return
    const b = robots[i]
    const { end, station: s, plans, closed } = this
    const { berth } = plan
    const lane = s.z + berth.lane
    const along = this.along(b)
    const aboard = abs(b.z - s.z) < 0.79 && abs(along) < 1.12
    // Let a partner with a berth further along this lane go first.
    const behind = [...plans].some(([j, { berth: other }]) => {
      if (j === i || other.lane !== berth.lane || other.along >= berth.along) return false
      return !this.on(robots[j], other) || this.along(robots[j]) > 0.15
    })
    // A ramp that stands up is a wall. It comes down by itself once nobody leans on it.
    const open = tilt * end < levelLimit && !behind && !closed
    const yaw = Math.round(b.yaw / (PI / 2)) * (PI / 2)
    const turn = clamp(delta(yaw - b.yaw) * 5, -2.8, 2.8)
    // There are 12 cm between the lanes, and more toward the guards.
    const aside = (b.z - lane) * Math.sign(berth.lane || 1)
    const linedUp = aside > -0.08 && aside < 0.16 && along > 0 && along < entry + 0.15
    const left = hypot(along - entry, b.z - lane)
    if (left < plan.left - 0.15 || aboard || behind || !open)
      Object.assign(plan, { left, since: time })
    if (!aboard && !(linedUp && open)) {
      const stage = { x: s.x + (behind ? line : entry) * end, z: lane }
      if (
        !plan.point ||
        plan.next <= time ||
        hypot(plan.point[0] - b.x, plan.point[1] - b.z) < 0.06
      ) {
        plan.next = time + 0.15
        plan.point = route(i, robots, stage, false, loose)
      }
      const x = plan.point[0] - b.x,
        z = plan.point[1] - b.z
      const distance = hypot(x, z)
      const gain = Math.min(4, Math.min(3.4, 0.9 + 1.5 * distance) / Math.max(0.01, distance))
      let vx = x * gain,
        vz = z * gain
      // Yield to crossing traffic on the return trip. Use a consistent
      // passing side for head-on approaches, then replan from the new pose.
      for (const other of robots) {
        if (b === other || distance < 0.25) continue
        const u = other.x - b.x,
          v = other.z - b.z
        const d = hypot(u, v)
        if (d > 1.8 || u * vx + v * vz <= 0 || (along < 2 && abs(other.x - s.x) < 0.65)) continue
        const push = clamp((1.7 - d) * 1.6, 0, 1)
        const pass = u * vz - v * vx >= 0 ? 1 : -1
        vx -= push * (u + pass * v)
        vz -= push * (v - pass * u)
      }
      return { cmd: { vx, vz, omega: turn }, status: 'Returning to station' }
    }
    plan.point = undefined
    const level = abs(tilt) <= levelLimit
    const error = (this.spot(i, robots) - along) * end
    const trimming = abs(error) < 0.16 && abs(b.z - lane) < 0.12
    const vx = clamp(error * 3.6 - b.vx * 0.36, -1.3, 1.3)
    const vz = clamp((lane - b.z) * 4, -0.8, 0.8)
    const steady = level && closed && trimming && hypot(b.vx, b.vz) < 0.1 && abs(error) < 0.05
    return {
      cmd: { vx, vz, omega: turn },
      status: steady ? 'Balanced' : trimming ? 'Balancing' : 'Climbing',
    }
  }
}
