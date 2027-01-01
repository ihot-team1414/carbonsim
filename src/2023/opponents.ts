// The drivers of the other five robots. Each wants to be where the recording of its
// match had that robot, and has the same motors, tyres and obstacles as anybody else
// to get there with. Pushed off the line or held up, it finds its own way back.
import type { Body } from '../../shared/physics'
import type { Robot } from './avoidance'
import { chase, offDeck, ontoRamp } from './chassis'
import { stations } from './fieldLayout'
import type { Point } from '../../shared/planning'
import { slice, type Twist } from './physics'
import { route } from './team/routes'

const { abs, cos, hypot, max, min, sin, sqrt } = Math
/** Where a recording has a robot, and how fast it goes there. */
export type Line = Robot & {
  omega: number
  /** Where it is off to, half a second apart. Its own driver knows, and nobody else. */
  ahead?: readonly Point[]
}
/** What one driver has in mind. Plain data, so that it goes along with the field. */
export type Errand = {
  before?: Line
  lost?: boolean
  stuck?: number
  way?: Point
  meet?: Point
  look: number
  ahead?: readonly Point[]
  /** What the driver asked for last. */
  asked?: Twist
}
/** The accelerations at which the wheels of a robot would begin to lift, m/s². */
export type Footing = { ahead: number; back: number; aside: number }
// The line itself leads around everything. Only a driver who is stuck some way off it,
// or a long way off, has to look for another way back.
const astray = 2.2 // m
const held = { off: 0.7, slow: 0.35, patience: 0.4 } // m, m/s, s
const found = 0.3 // m
const rearing = { from: 0.42, speed: 2 } // sine of the lean, m/s
const climb = 1.5 // m/s over a ramp
const fastest = 4.5 // m/s back to the line
const steady = 0.75 // of its footing that a driver uses
const grip = 11 // m/s² that the tyres give at most
const stiffness = 25 // m/s² for each m/s that the wheels are behind

export class Opponents {
  constructor(readonly errands: Errand[] = []) {}

  /** Velocity that each of them asks for. Our robot comes first in `bodies`, as it
   *  does on the field, and nobody makes way for it. */
  ask(
    bodies: readonly Readonly<Body>[],
    line: readonly Line[],
    /** Where the top of each robot leans to. */
    leans: readonly Point[] = [],
    footings: readonly Footing[] = [],
  ): Twist[] {
    return line.slice(0, bodies.length - 1).map((goal, i) => {
      const own = bodies[i + 1]
      const errand = (this.errands[i] ??= { look: 0 })
      const wanted = this.steer(own, goal, errand, i, bodies)
      errand.before = goal
      // Whoever feels the robot go over drives the wheels back under it.
      const [x, z] = leans[i + 1] ?? [0, 0]
      const steep = hypot(x, z)
      const save = rearing.speed / steep
      if (steep > rearing.from) return { vx: x * save, vz: z * save, omega: 0 }
      // Much faster, and a tall robot goes over as it comes off the deck.
      const eased = ease(own, errand.asked, wanted, footings[i + 1])
      const slow = ontoRamp(own, eased, climb, own.half)
      return (errand.asked = { ...wanted, ...offDeck(own, slow, bodies) })
    })
  }
  private steer(
    own: Readonly<Body>,
    goal: Line,
    errand: Errand,
    i: number,
    bodies: readonly Readonly<Body>[],
  ): Twist {
    const off = hypot(goal.x - own.x, goal.z - own.z)
    const stuck = off > held.off && hypot(own.vx, own.vz) < held.slow
    errand.stuck = stuck ? (errand.stuck ?? 0) + slice : 0
    errand.lost = off > (errand.lost ? found : astray) || errand.stuck > held.patience
    const direct = chase(own, goal, errand.before)
    errand.ahead = goal.ahead ?? errand.ahead
    if (!errand.lost) {
      errand.way = undefined
      return direct
    }
    // The seat decides which charge station the route finder looks out for, so take one
    // whose station is at the end of the field where the robot is going.
    if (!errand.way || --errand.look <= 0) {
      errand.look = attention + i
      errand.meet = this.meet(own, goal, errand)
      const [x, z] = errand.meet
      const all = bodies.filter((b) => b !== own)
      const seat = x < (stations[0].x + stations[1].x) / 2 && all.length > 2 ? 3 : 0
      all.splice(seat, 0, own)
      errand.way = route(seat, all, { x, z })
    }
    const [x, z] = errand.way
    const dx = x - own.x,
      dz = z - own.z,
      distance = max(0.001, hypot(dx, dz))
    const [u, v] = errand.meet!
    const parked = abs(x - u) + abs(z - v) < 0.01 && hypot(u - goal.x, v - goal.z) < 0.3
    const speed = min(fastest, max(parked ? 0 : 2, sqrt(7 * distance)))
    const asked = { vx: (dx / distance) * speed, vz: (dz / distance) * speed }
    return { ...asked, omega: direct.omega }
  }
  /** The first place on its way where it can be in time. */
  private meet(own: Readonly<Body>, goal: Line, { ahead = [] }: Errand): Point {
    const late = ahead.findIndex(
      ([x, z], k) => hypot(x - own.x, z - own.z) < 0.8 * fastest * (k + 1) * stride,
    )
    if (hypot(goal.x - own.x, goal.z - own.z) < 1 || !ahead.length) return [goal.x, goal.z]
    return ahead[late < 0 ? ahead.length - 1 : late]
  }
}
/** Ask for no more acceleration than the robot can take without lifting its wheels: the
 *  request changes slowly, and never runs far ahead of what the wheels are doing. */
function ease(own: Readonly<Body>, last: Twist | undefined, wanted: Twist, footing?: Footing) {
  if (!footing) return wanted
  const c = cos(own.yaw),
    s = sin(own.yaw)
  const limit = (v: Pick<Twist, 'vx' | 'vz'>, room: (a: number) => number) => {
    const along = v.vx * c + v.vz * s,
      across = v.vz * c - v.vx * s
    const a = room(along > 0 ? footing.ahead : footing.back) / max(1e-6, abs(along))
    const k = min(1, a, room(footing.aside) / max(1e-6, abs(across)))
    return { vx: v.vx * k, vz: v.vz * k }
  }
  // How far the wheel loops may trail. Held up or shoved, the robot is not doing what
  // was asked last.
  const lead = (a: number) => min(0.6, (steady * a) / stiffness + 0.1)
  const off = limit({ vx: (last ?? own).vx - own.vx, vz: (last ?? own).vz - own.vz }, lead)
  const from = { vx: own.vx + off.vx, vz: own.vz + off.vz }
  const step = limit(
    { vx: wanted.vx - from.vx, vz: wanted.vz - from.vz },
    (a) => slice * min(grip, steady * a),
  )
  return { ...wanted, vx: from.vx + step.vx, vz: from.vz + step.vz }
}
/** Seconds between the places that a driver has in mind, and how many of them. */
export const stride = 0.5
export const foresight = 10
/** Slices between two looks around. */
export const attention = Math.round(0.2 / slice)
