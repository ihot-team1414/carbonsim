import type { Alliance } from '../../shared/game'
import type { Body } from '../../shared/physics'
import { hypot } from '../../shared/physics/rigid/math'
import { cos, sin, type PieceState, type Vec3 } from '../../shared/physics/rigid'
import type { Center } from '../../shared/sim'
import { colorOf } from './cargo'
import { hub, mouths, rungs, type Goal, type Rung } from './layout'

export const autoSeconds = 15
export const duration = 150
export const endgame = duration - 30

// Test all separating axes of the bumper rectangle and the taped polygon.
// Touching the starting tarmac still counts as on it (FIRST §6.4.1).
export function cleared(
  body: Pick<Body, 'x' | 'z' | 'yaw' | 'half' | 'halfLength'>,
  corners: readonly Center[],
) {
  const c = cos(body.yaw),
    s = sin(body.yaw)
  function separate(nx: number, nz: number) {
    const half =
      Math.abs(c * nx + s * nz) * (body.halfLength ?? body.half) +
      Math.abs(c * nz - s * nx) * body.half
    let left = true,
      right = true
    for (const p of corners) {
      const d = (p.x - body.x) * nx + (p.z - body.z) * nz
      if (d <= half) right = false
      if (d >= -half) left = false
      if (!left && !right) return false
    }
    return true
  }
  if (separate(c, s) || separate(-s, c)) return true
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i],
      b = corners[(i + 1) % corners.length]
    if (separate(a.z - b.z, b.x - a.x)) return true
  }
  return false
}

export type ScoredCargo = { id: number; side: Alliance; goal: Goal; time: number; points: number }
type Transit = { previous: Vec3; armed?: Goal; scored?: boolean }

// A beam alone can be hit from underneath a return. Require a downwards
// crossing of the mouth first. Interpolate both crossings within the tick.
function crosses(a: Vec3, b: Vec3, y: number, r: number) {
  if (a[1] <= y || b[1] > y) return false
  const t = (a[1] - y) / (a[1] - b[1])
  const x = a[0] + t * (b[0] - a[0]) - hub.x
  const z = a[2] + t * (b[2] - a[2]) - hub.z
  return x * x + z * z <= r * r
}

const counts = () => ({
  upper: 0,
  lower: 0,
  auto: 0,
  points: 0,
  taxis: 0,
  hangar: 0,
  bonusAt: Infinity,
})
export class Referee {
  readonly blue = counts()
  readonly red = counts()
  readonly events: ScoredCargo[] = []
  private tracks = new Map<number, Transit>()
  private taxis = new Set<number>()

  observe(p: Readonly<PieceState>, time: number) {
    const track = this.tracks.get(p.id)
    if (!track) {
      this.tracks.set(p.id, { previous: p.position })
      return
    }
    const a = track.previous,
      b = p.position
    if (a === b) return
    track.previous = b
    // A lively rebound can cross the same beam again within one trip.
    // A fresh grip also ends the trip. A ball deflected over a guide
    // can be collected against a fender, inside the radius of the exits.
    if (track.scored) {
      if (p.holder === undefined && hypot(b[0] - hub.x, b[2] - hub.z) < 1.37) return
      track.scored = false
    }
    if (p.gate !== undefined || p.holder !== undefined) {
      track.armed = undefined
      return
    }
    const upper = mouths.upper,
      lower = mouths.lower
    if (crosses(a, b, upper.rim, upper.radius)) track.armed = 'upper'
    if (crosses(a, b, lower.rim, lower.radius)) track.armed = 'lower'
    if (!track.armed) return
    const goal = track.armed
    const { sensor, rim, radius } = mouths[goal]
    if (b[1] > rim || hypot(b[0] - hub.x, b[2] - hub.z) > radius + 0.03) {
      track.armed = undefined
      return
    }
    if (!crosses(a, b, sensor, goal === 'upper' ? 0.385 : 0.5)) return
    track.armed = undefined
    track.scored = true
    const side = colorOf(p.kind)
    const auto = time <= autoSeconds + 5
    const points = (goal === 'upper' ? 2 : 1) * (auto ? 2 : 1)
    const tally = this[side]
    tally.points += points
    tally[goal]++
    if (auto) tally.auto++
    if (tally.upper + tally.lower === (tally.auto >= 5 ? 18 : 20)) tally.bonusAt = time
    this.events.push({ id: p.id, goal, side, time, points })
  }

  taxi(id: number, side: Alliance, body: Readonly<Body>, corners: readonly Center[], time: number) {
    if (time <= autoSeconds && !this.taxis.has(id) && cleared(body, corners)) {
      this.taxis.add(id)
      this[side].taxis++
    }
  }
  hanging(sides: readonly Alliance[], seats: readonly (Rung | undefined)[]) {
    this.blue.hangar = this.red.hangar = 0
    seats.forEach((r, i) => {
      if (r) this[sides[i]].hangar += rungs[r].points
    })
  }
  total(side: Alliance) {
    const { points, taxis, hangar } = this[side]
    return points + 2 * taxis + hangar
  }
}
