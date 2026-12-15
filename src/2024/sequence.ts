import type { AutoView, Goal } from './types'
import { createField } from '../../shared/planning'
import { defaultLimits } from '../../shared/physics'
import { BOUNDS, OBSTACLES, X, type XZ } from './field'
import { ampDock } from './notes'

type Pickup = AutoView['notes'][number]
export type Sequence = {
  goal: Goal
  release: XZ
  via?: XZ
  next?: Pickup
  speed: number
  adjustment: number
}

const { hypot, max, min, sqrt } = Math
const field = createField(BOUNDS, OBSTACLES)
const distance = (p: XZ, q: XZ) => hypot(p.x - q.x, p.z - q.z)
const clear = (a: XZ, b: XZ) =>
  field.fieldClear(b.x, b.z, 0.56) && field.clearSegment(a.x, a.z, 0.56, b.x, b.z, 0.56)

// Swerve translation can continue while the intake turns. Carry speed
// along the shared tangent, reducing it ahead of a reversal or short dock.
function through(a: XZ, b: XZ, c: XZ) {
  const d = distance(b, c)
  const dot =
    ((b.x - a.x) * (c.x - b.x) + (b.z - a.z) * (c.z - b.z)) / max(0.001, distance(a, b) * d)
  return min(2.9, sqrt(2 * 4.4 * max(0, d - 0.12))) * max(0, (1 + dot) / 2)
}
const travel = (d: number) => max(d / defaultLimits.maxSpeed + 0.42, sqrt((2 * d) / 5.7))

// Bounded two-pickup search. The first Note must be released before
// reaching the next intake. Every leg is rechecked at the next decision.
export function sequences(
  v: AutoView,
  ranked: readonly Pickup[],
  lanes: XZ[],
  risk: (p: XZ) => number,
) {
  const plans = new Map<number, Sequence>()
  const b = v.robot,
    m = v.match
  const goal =
    m.phase !== 'auto' && !m.amplified && m.charge < 2 && m.remaining > 9 ? 'amp' : 'speaker'
  const releases = goal === 'amp' ? [ampDock(v.side)] : lanes
  const nearby = ranked.filter((p) => X(v.side, p.x) < 6 && distance(p, b) < 5).slice(0, 6)
  for (const n of nearby) {
    const d = distance(b, n)
    if (d < 0.36) continue
    const intake = { x: n.x + ((b.x - n.x) * 0.46) / d, z: n.z + ((b.z - n.z) * 0.46) / d }
    if (!clear(b, intake)) continue
    let best = Infinity
    for (const release of releases) {
      if (!clear(intake, release)) continue
      let speed = through(b, intake, release)
      // A nearby second ring can be knocked into the Subwoofer by the
      // outside corner. Reserve turning room for the loaded chassis.
      if (goal === 'amp' && nearby.some((q) => q !== n && distance(n, q) < 1.05))
        speed = min(speed, 1.35)
      else if (goal === 'amp') speed = min(speed, 2.15)
      const toward = ((n.x - b.x) * b.vx + (n.z - b.z) * b.vz) / d
      const first =
        travel(distance(intake, release)) + risk(release) * 0.48 - speed * 0.17 - toward * 0.08
      const choices = nearby.filter((p) => p.id !== n.id && clear(release, p))
      const options = choices.length ? choices : [undefined]
      for (const next of options) {
        const second = next
          ? travel(distance(release, next)) + risk(next) * 0.42
          : nearby.length > 1
            ? 2.3
            : 0
        // Give the saved pickup room on the inside of a tight turn.
        // Cross toward the Amp wall before cutting in to the dock.
        const wide =
          next &&
          goal === 'amp' &&
          next.z > 1.82 &&
          next.z < intake.z + 0.4 &&
          next.z > intake.z - 0.75 &&
          X(v.side, next.x) < X(v.side, intake.x) &&
          distance(next, n) < 1.15
        const turn = wide
          ? { x: X(v.side, X(v.side, next.x) + 0.98), z: Math.max(0.82, next.z - 0.83) }
          : undefined
        const via = turn && clear(intake, turn) && clear(turn, release) ? turn : undefined
        const cost = first + 0.45 * second + (via ? 0.25 : 0)
        if (cost < best) {
          best = cost
          plans.set(n.id, {
            goal,
            release,
            next,
            via,
            speed: via ? min(1.05, speed) : speed,
            adjustment: cost,
          })
        }
      }
    }
  }
  return plans
}

// Use the full-field value ranking as the prior, then compare the
// projected time and traffic of the short routes. Prefer an existing
// second choice when it still offers a competitive cycle.
export function rankSequences(
  v: AutoView,
  ranked: Pickup[],
  plans: ReadonlyMap<number, Sequence>,
  preferred: Pickup | undefined,
  risk: (p: XZ) => number,
) {
  const cost = new Map<number, number>()
  ranked.forEach((n, i) => {
    const plan = plans.get(n.id)
    const prior = preferred?.id === n.id ? 0.36 : 0
    cost.set(
      n.id,
      !plan || i > 5
        ? i + 2
        : 0.36 * i + distance(n, v.robot) / 3 + plan.adjustment + risk(n) * 0.6 - prior,
    )
  })
  ranked.sort((a, b) => cost.get(a.id)! - cost.get(b.id)!)
}
