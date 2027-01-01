import { gravity, type PieceState, type RigidWorld, type Vec3 } from '../physics/rigid'
import { mix } from '../physics/rigid/math'

export type PieceTravel = {
  id: number
  kind: string
  firstStep: number
  lastStep: number
  start: Vec3
  end: Vec3
  samples: number
  heldSamples: number
  gatedSamples: number
  activeSamples: number
  peakSpeedMps: number
  pathM: number
  maxDisplacementM: number
  maxStepM: number
}

/** Constant space per observed body. Sample the initial frame and each
 * solved tick. An edit or missing frame breaks the path, so a jump across
 * missing data never counts as travel. PieceState replaces moved vectors. */
export class PieceMotion {
  readonly bodies = new Map<number, PieceTravel>()

  sample(
    step: number,
    {
      id,
      kind,
      position,
      velocity,
      holder,
      gate,
    }: Pick<PieceState, 'id' | 'kind' | 'position' | 'velocity' | 'holder' | 'gate'>,
  ) {
    let row = this.bodies.get(id)
    if (!row) {
      row = {
        id,
        kind,
        firstStep: step,
        lastStep: step,
        start: position,
        end: position,
        samples: 0,
        heldSamples: 0,
        gatedSamples: 0,
        activeSamples: 0,
        peakSpeedMps: 0,
        pathM: 0,
        maxDisplacementM: 0,
        maxStepM: 0,
      }
      this.bodies.set(id, row)
    } else if (row.kind !== kind || step <= row.lastStep) {
      throw new Error('Repeated or inconsistent piece ' + id + ' at step ' + step)
    }
    const previous = row.end
    if (position !== previous) {
      const [x, y, z] = position
      const start = row.start
      const distance = Math.hypot(x - start[0], y - start[1], z - start[2])
      row.maxDisplacementM = Math.max(row.maxDisplacementM, distance)
      if (step === row.lastStep + 1) {
        const travel = Math.hypot(x - previous[0], y - previous[1], z - previous[2])
        row.pathM += travel
        row.maxStepM = Math.max(row.maxStepM, travel)
      }
      row.end = position
    }
    const speed = Math.hypot(...velocity)
    if (!Number.isFinite(speed + position[0] + position[1] + position[2]))
      throw new Error('Invalid motion of piece ' + id + ' at step ' + step)
    row.samples++
    if (speed > 0.05) row.activeSamples++
    if (holder !== undefined) row.heldSamples++
    if (gate !== undefined) row.gatedSamples++
    row.peakSpeedMps = Math.max(row.peakSpeedMps, speed)
    row.lastStep = step
    return previous
  }
}

/** Linear interpolation between adjacent order statistics (type 7). */
export function distribution(samples: readonly number[]) {
  if (!samples.every(Number.isFinite)) throw new Error('Expected finite samples')
  const sorted = [...samples].sort((a, b) => a - b)
  const n = sorted.length
  const at = (q: number) => {
    if (!n) return null
    const x = q * (n - 1)
    const low = sorted[Math.floor(x)]
    return low + (sorted[Math.ceil(x)] - low) * (x - Math.floor(x))
  }
  return {
    n,
    mean: n ? sorted.reduce((sum, v) => sum + v, 0) / n : null,
    min: at(0),
    p10: at(0.1),
    median: at(0.5),
    p90: at(0.9),
    p95: at(0.95),
    max: at(1),
  }
}

/** Estimate a witnessed landing from the last incoming velocity and
 * centre. No extrapolation past the contact tick. The final fraction of a
 * tick is ballistic, ignoring drag and spin until impact. */
export function landing(
  from: Vec3,
  incoming: Vec3,
  centerHeight: number,
  timeS: number,
  dt: number,
) {
  const [x, y, z] = from
  const [vx, vy, vz] = incoming
  const fall = Math.max(0, y - centerHeight)
  const root = Math.sqrt(vy * vy + 2 * gravity * fall)
  const t = Math.min(dt, vy < 0 ? (2 * fall) / (root - vy) : (root + vy) / gravity)
  const position: Vec3 = [x + t * vx, centerHeight, z + t * vz]
  return { timeS: timeS - (dt - t), position }
}

/** Cross a horizontal plane between two solved centres. A sample exactly on
 * the plane belongs to the upper half so a descent cannot be counted twice. */
export function descent(before: Vec3, after: Vec3, height: number, timeS: number, dt: number) {
  if (before[1] < height || after[1] >= height) return
  const t = (height - before[1]) / (after[1] - before[1])
  return { timeS: timeS - (1 - t) * dt, position: mix(before, after, t) }
}

export type Encounter = {
  pair: [number, number]
  firstS: number
  lastS: number
  peakS: number
  peakNs: number
  /** Lowest centre of either body at either endpoint of the peak tick. */
  heightM: number
  confirmed: boolean
}

/** One encounter per unordered pair over consecutive eligible steps.
 * Proximity alone can open an encounter. Only a solver impulse can confirm it. */
export class AirbornePairs {
  readonly encounters: Encounter[] = []
  private previous = new Map<string, Encounter>()

  constructor(readonly minImpulseNs: number) {
    if (!(minImpulseNs > 0 && Number.isFinite(minImpulseNs)))
      throw new Error('Expected a positive minimum impulse')
  }

  /** Call once per physics step, including empty steps. The caller supplies
   * the lower of the two sampled heights for each eligible, loose piece. */
  sample(
    world: Pick<RigidWorld, 'knocks' | 'time' | 'touching'>,
    heights: ReadonlyMap<number, number>,
  ) {
    const next = new Map<string, Encounter>()
    const { time, knocks } = world
    const neighbors = new Map<number, number[]>()
    for (const id of heights.keys()) {
      const touching = world.touching(id)
      if (touching.every((p) => p.type === 'piece'))
        neighbors.set(
          id,
          touching.map((p) => p.id),
        )
    }
    // A contact may have ended within the step. Exclude simultaneous field
    // or robot forces even when the broad contact list no longer shows them.
    for (const { piece, other } of knocks) if (other.type !== 'piece') neighbors.delete(piece)

    const observe = (a: number, b: number, impulse: number) => {
      if (a === b || !neighbors.has(a) || !neighbors.has(b)) return
      const lo = Math.min(a, b)
      const hi = Math.max(a, b)
      const key = lo + '/' + hi
      const heightM = Math.min(heights.get(lo)!, heights.get(hi)!)
      let event = next.get(key) ?? this.previous.get(key)
      if (!event) {
        event = {
          pair: [lo, hi],
          firstS: time,
          lastS: time,
          peakS: time,
          peakNs: 0,
          heightM,
          confirmed: false,
        }
        this.encounters.push(event)
      }
      event.lastS = time
      if (impulse > event.peakNs) {
        event.peakS = time
        event.peakNs = impulse
        event.heightM = heightM
        event.confirmed = impulse >= this.minImpulseNs
      }
      next.set(key, event)
    }
    for (const [id, near] of neighbors) for (const other of near) observe(id, other, 0)
    for (const { piece, other, impulse } of knocks)
      if (other.type === 'piece') observe(piece, other.id, impulse)
    this.previous = next
  }
}
