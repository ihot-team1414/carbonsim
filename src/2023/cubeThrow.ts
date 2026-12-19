import { Euler, Quaternion, Vector3 } from 'three'
import type { Forecast } from './avoidance'
import { cubeBumpers } from './cubeBumpers'
import { cubeContact } from './cubeContact'
import { cubeTumble, gravity, quietFrames, reach, support } from './cubeTumble'
import {
  FIELD_CENTER_X,
  FIELD_MAX_Z,
  FIELD_MIN_Z,
  GRID,
  HIGH_X,
  LOW_X,
  stations,
} from './fieldLayout'
import { clamp, cubeExtent, grip, RAD, smooth, type PrintFrame } from './kinematics'
import { draw } from './variation'

const half = grip('cube')
const quarter = Math.PI / 2
const farEdge = -6.8812
const corner = { x: -10.234, z: 3.9856 }
// Bound a blocked approach even if an unusable grip clock reaches us.
const maxExposure = 30

function tuple(q: Quaternion): [number, number, number, number] {
  return [q.x, q.y, q.z, q.w]
}

// The local roller axes label the nearest flat side as the grip face.
// Undo both relabelings for the print so a redirection or a top-up
// landing cannot teleport the logo onto a different side of the cube.
export function turnPrintFrame(offset: number, frame?: PrintFrame): PrintFrame {
  const turn = new Quaternion(0, Math.sin(offset / 2), 0, Math.cos(offset / 2))
  if (frame) turn.multiply(new Quaternion(...frame))
  return Object.freeze(tuple(turn))
}
function printFrame(face = new Quaternion()) {
  const inverse = tuple(face.clone().invert())
  return (offset: number) => turnPrintFrame(offset, inverse)
}

// Preserve the original planar seed-zero experiment and its exact timing.
function calibration() {
  const flight = cubeContact({
    row: 2,
    goalX: GRID + 0.154,
    goalY: 0.004,
    rest: 0,
    x: 0,
    y: 2.3,
    vx: -6.09,
    vy: 2,
    roll: 0.45 - 2 * Math.PI,
    omega: 6.5,
  })
  const { duration } = flight
  const end = flight.at(duration)
  const landing: Readonly<{ x: number; z: number }> = Object.freeze({ x: HIGH_X - end.x, z: 4.48 })
  const face = Math.round(end.roll / quarter) * quarter
  let impact = Infinity
  for (let ms = 1; ms <= duration * 1000; ms++) {
    const { y, roll } = flight.at(ms / 1000)
    if (y <= cubeExtent(roll / RAD)) {
      impact = ms / 1000
      break
    }
  }

  function at(seconds: number) {
    const p = flight.at(seconds)
    const roll = seconds >= duration ? 0 : p.roll - face
    const height = seconds >= duration ? 0 : Math.max(p.y, cubeExtent(roll / RAD)) - half
    return {
      cargo: [HIGH_X - p.x, height, landing.z],
      roll,
      bank: 0,
      cargoYaw: Math.PI,
      quaternion: tuple(new Quaternion().setFromEuler(new Euler(0, -Math.PI, roll, 'YZX'))),
    }
  }
  return Object.freeze({ landing, duration, impact, at, printFrame: printFrame() })
}
export const cubeThrow = calibration()
export const cubeLanding = cubeThrow.landing

// Choose one of the 24 proper rotations of a cube for the entire replay.
// Maximize |dot(q, [0,-1,0,0])| to label the upper face and the pickup face
// closest to yaw π. This never changes the actual world-space heading.
const symmetries: Quaternion[] = []
for (const [x, z] of [
  [0, 0],
  [2, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
])
  for (let i = 0; i < 4; i++)
    symmetries.push(
      new Quaternion().setFromEuler(new Euler(x * quarter, i * quarter, z * quarter, 'XZY')),
    )

function pickupFrame(q: Quaternion) {
  const adjusted = new Quaternion()
  let best = 0,
    face = symmetries[0]
  for (const candidate of symmetries) {
    adjusted.multiplyQuaternions(q, candidate)
    if (Math.abs(adjusted.y) > best) {
      best = Math.abs(adjusted.y)
      face = candidate
    }
  }
  if (adjusted.multiplyQuaternions(q, face).y > 0)
    face = new Quaternion(-face.x, -face.y, -face.z, -face.w)
  return face
}

export function restingFrame(q: Quaternion) {
  const face = pickupFrame(q)
  const rest = q.clone().multiply(face)
  rest.set(0, rest.y, 0, rest.w).normalize()
  return { face, rest }
}

// Remove the last sub-millimetre of compression and rocking on the
// same clock for a free throw, a sleeping hold and a restored deflection.
function settle(
  center: Vector3,
  orientation: Quaternion,
  rest: Quaternion,
  seconds: number,
  from: number,
  end: number,
) {
  const u = smooth(Math.min(1, (seconds - from) / (end - from)))
  orientation.slerp(rest, u)
  center.y += (half - center.y) * u
}

type Tumble = NonNullable<ReturnType<typeof cubeTumble>>
function replay(
  flight: Pick<Tumble, 'duration' | 'impact' | 'quietStart' | 'at'>,
  { p, q }: { p: Vector3; q: Quaternion },
): typeof cubeThrow {
  const { duration, impact, quietStart } = flight
  const landing = Object.freeze({ x: p.x, z: p.z })
  const { face, rest } = restingFrame(q)
  const restYaw = 2 * Math.atan2(-rest.y, rest.w)

  function at(seconds: number) {
    if (seconds >= duration)
      return {
        cargo: [landing.x, 0, landing.z],
        roll: 0,
        bank: 0,
        cargoYaw: restYaw,
        quaternion: tuple(rest),
      }
    const { center, orientation } = flight.at(seconds)
    orientation.multiply(face)
    if (seconds > quietStart) settle(center, orientation, rest, seconds, quietStart, duration)
    const height = Math.max(center.y, support(orientation)) - half
    const side = Math.min(center.z, FIELD_MAX_Z - support(orientation, true))
    // THREE.Euler(bank, -cargoYaw, roll, 'YZX'). Use the continuous unit
    // quaternion for interpolation through the Euler singularities.
    const { x, y, z, w } = orientation
    return {
      cargo: [center.x, height, side],
      bank: Math.atan2(2 * (x * w - y * z), 1 - 2 * (x * x + z * z)),
      cargoYaw: Math.PI + Math.atan2(2 * (w * y - x * z), 2 * (y * y + z * z) - 1),
      roll: Math.asin(clamp(2 * (x * y + w * z), -1, 1)),
      quaternion: tuple(orientation),
    }
  }
  return Object.freeze({ landing, duration, impact, at, printFrame: printFrame(face) })
}

// Between impulses the horizontal path is a straight line. Check its end
// and the crossing of the inside corner, even on a ricochet. Reject early
// so planning never simulates all the remaining bounces of an errant toss.
function insideLane(prev: Vector3, p: Vector3) {
  if (p.x + reach >= farEdge || (p.x >= corner.x && p.z < corner.z)) return false
  if ((p.x - corner.x) * (prev.x - corner.x) >= 0) return true
  const u = (corner.x - prev.x) / (p.x - prev.x)
  return prev.z + u * (p.z - prev.z) >= corner.z
}

// Deflections may cross the loading tape. Reject paths that leave
// the carpet, pass through a solid divider or require deck physics.
function onCarpet(_: Vector3, p: Vector3) {
  if (p.x - reach < HIGH_X || p.x + reach > GRID || p.z - reach < FIELD_MIN_Z) return false
  if (p.z - reach > 2.752) return true
  if (p.x - reach < 2 * FIELD_CENTER_X - GRID) return false
  if (p.z + reach > 2.739 && (p.x - reach < 2 * FIELD_CENTER_X + 0.411 || p.x + reach > -0.411))
    return false
  return !stations.some(
    (s) => Math.abs(p.x - s.x) < s.halfLength + reach && p.z - reach < s.z + s.halfWidth,
  )
}

function simulate(seed: number, railPass: boolean) {
  let channel = 100
  const range = (low: number, high: number) => low + (high - low) * draw(seed, channel++)
  for (let attempt = 0; attempt < 20; attempt++) {
    if (railPass) {
      // A flatter, low-spin pass through the same single substation.
      // Aim past the entrance along the rail. As with the normal feed,
      // generate one in-lane flight per seed without consulting traffic.
      const p = new Vector3(LOW_X + range(-0.07, 0.07), range(0.89, 0.95), range(5.035, 5.075))
      const q = new Quaternion().setFromEuler(
        new Euler(range(-0.025, 0.125), range(0.04, 0.2), range(0.05, 0.15), 'YZX'),
      )
      const spin = new Vector3(range(-0.25, 0.25), range(-0.5, 0.5), range(-0.75, 0.75))
      const v = new Vector3(range(5.3, 5.5), range(0.325, 0.475), range(-0.22, -0.12))
      const flight = cubeTumble({ p, q, v, spin, restitution: range(0.33, 0.39) }, insideLane)
      if (!flight) continue
      const end = flight.frames.at(-1)!.p
      if (end.x > -7.98 && end.z > 4.31 && end.z < 4.96) return flight
      continue
    }
    // Free motion starts just clear of the single chute. Leave room for
    // every corner inside the 0.58 × 0.46 m opening above the 0.69 m lip.
    const p = new Vector3(LOW_X + range(-0.09, 0.09), range(0.88, 0.96), range(5.02, 5.08))
    const q = new Quaternion().setFromEuler(
      new Euler(range(-0.75, 0.75), range(-Math.PI, Math.PI), range(-0.75, 0.75), 'YZX'),
    )
    const spin = new Vector3(range(-8, 8), range(-11, 11), range(-15, 9))
    const vy = range(-0.6, 1.6)
    // Aim the first bounce only. Friction, corner strikes and the rail
    // determine the remaining travel, lateral drift and final orientation.
    const airtime = (vy + Math.sqrt(vy ** 2 + 2 * 9.80665 * (p.y - 0.155))) / 9.80665
    const aim = range(0, 1) < 0.36 ? range(4.82, 5.06) : range(4.1, 5.04)
    // Even a throw almost parallel to the rail must exit into the field.
    const v = new Vector3(range(1.1, 3.2) / airtime, vy, -Math.abs(aim - p.z) / airtime)
    const flight = cubeTumble({ p, q, v, spin, restitution: range(0.29, 0.46) }, insideLane)
    if (!flight) continue
    const end = flight.frames.at(-1)!.p
    if (end.x >= -9.65 && end.z >= 4.04 && end.z <= 5.08) return flight
  }
  // Bound cold planning even on an unlucky sequence of releases. This
  // conservative in-lane delivery still spins and bounces in three axes.
  return cubeTumble({
    p: new Vector3(LOW_X + range(-0.09, 0.09), 0.92, range(5.02, 5.08)),
    q: new Quaternion().setFromEuler(new Euler(0.1, 0.4, 0.2, 'YZX')),
    v: new Vector3(3.7, 0.65, -0.9),
    spin: new Vector3(5, -4, -2),
    restitution: 0.39,
  })!
}

type CachedThrow = { flight: Tumble; toss: typeof cubeThrow }
const tosses = new Map<number, CachedThrow>()
const passes = new Map<number, CachedThrow>()
function original(seed: number, railPass: boolean) {
  const cache = railPass ? passes : tosses
  const cached = cache.get(seed)
  if (cached) return cached
  const flight = simulate(seed, railPass)
  const value = { flight, toss: replay(flight, flight.frames.at(-1)!) }
  if (cache.size >= 8) cache.delete(cache.keys().next().value!)
  cache.set(seed, value)
  return value
}

export function throwFor(seed = 0, railPass = false) {
  return seed ? original(seed, railPass).toss : cubeThrow
}

// Multiplayer integrates the throw against live robots. Hand it the
// initial conditions only, keeping the cached flight immutable.
export function playerToss(seed: number) {
  const { frames, restitution } = original(seed, false).flight
  const { p, q, v, spin } = frames[0]
  return { p: p.clone(), q: q.clone(), v: v.clone(), spin: spin.clone(), restitution }
}

export type DeflectedThrow = typeof cubeThrow & {
  hits: { time: number; index: number }[]
  data: Float64Array
  // No stable landing was reachable. The last key is the loss of contact
  // with the playable field, not an invitation to drive to that point.
  lost?: boolean
}

// Flatten the last few quiet steps in the original printed frame. A
// later blow can wake a cube on *any* face, long before the ultimate rest.
function settledOrientation(q: Quaternion) {
  const { face, rest } = restingFrame(q)
  return rest.multiply(face.clone().invert())
}

function world(flight: Tumble, time: number) {
  const { center, orientation } = flight.at(time)
  if (time > flight.quietStart) {
    const end = flight.frames.at(-1)!
    const rest = settledOrientation(end.q)
    settle(center, orientation, rest, time, flight.quietStart, flight.duration)
    center.z = Math.min(center.z, FIELD_MAX_Z - support(orientation, true))
  }
  return { center, orientation }
}

// Skip open space on the cached flight. Slow to 0.5 ms near the skin,
// then bracket the first contact to a microsecond. Include the endpoint
// even if the candidate grip is partway through the next step.
function firstHit(
  flight: Tumble,
  probe: ReturnType<typeof cubeBumpers>,
  start: number,
  until: number,
) {
  if (start >= until) return
  const rest = world(flight, flight.duration)
  function gap(t: number) {
    const { center, orientation } = t >= flight.duration ? rest : world(flight, t)
    center.y = Math.max(center.y, support(orientation))
    center.z = Math.min(center.z, FIELD_MAX_Z - support(orientation, true))
    return probe(t, center, orientation)
  }
  let t = start,
    last = start,
    next = start
  while (true) {
    const distance = gap(t)
    if (distance <= 0) {
      // Keep the same refinement grid if until clipped the last step.
      while (next - last > 0.000001) {
        const mid = (next + last) / 2
        if (mid >= t || gap(mid) <= 0) next = mid
        else last = mid
      }
      return Math.min(next, t)
    }
    if (t >= until) return
    last = t
    next = t + clamp(distance / (t >= flight.duration ? 10 : 24), 0.0005, 0.03)
    t = Math.min(until, next)
  }
}

// Screen candidate cues without paying for a redirected trajectory.
export function freeThrowClear(
  seed: number,
  peers: Forecast,
  until: number,
  railPass = false,
): boolean {
  if (!seed || until <= 0) return true
  if (!Number.isFinite(until) || until > maxExposure) return false
  return firstHit(original(seed, railPass).flight, cubeBumpers(peers), 0, until) === undefined
}

// Keyframes are the pose at each impulse, plus enough intermediate
// rotations that even a long free arc never takes the short way around.
// Negative times mark the start of a stationary interval. All times are
// relative to the initial chute release, including after a wake-up.
function appendFlight(values: number[], flight: Tumble, until: number) {
  const { frames, duration } = flight
  const prefix = values.length === 0
  function write(t: number, p: Vector3, q: Quaternion) {
    values.push(t, p.x, p.y, p.z, q.x, q.y, q.z, q.w)
  }
  for (let i = 0; i < frames.length; i++) {
    const { time, p, q, spin } = frames[i]
    if (time >= until) break
    if (time > flight.quietStart && until <= duration) {
      const { center, orientation } = world(flight, time)
      write(time, center, orientation)
    } else write(time === duration ? -time : time, p, q)
    // Keep every original impulse. After the first strike, coalesce
    // steady sliding over a few milliseconds, stopping at a change in
    // linear or angular velocity, a free arc or the start of sleep.
    if (!prefix) {
      const { v } = frames[i]
      while (i + 2 < frames.length) {
        const mid = frames[i + 1],
          end = frames[i + 2]
        if (
          end.time - time > 0.00601 ||
          end.time >= until ||
          end.time > flight.quietStart ||
          end.time - mid.time > 0.00101 ||
          mid.time - frames[i].time > 0.00101 ||
          mid.v.distanceToSquared(v) > 0.04 ** 2 ||
          mid.spin.distanceToSquared(spin) > 0.2 ** 2
        )
          break
        i++
      }
    }
    const span = Math.min(until, frames[i + 1]?.time ?? duration) - time
    const count = Math.ceil((spin.length() * span) / Math.PI)
    for (let j = 1; j < count; j++) {
      const t = time + (j * span) / count
      const { center, orientation } = flight.at(t)
      write(t, center, orientation)
    }
  }
}

// Store the first floor impact and strike count, then [time, index] pairs
// and [time, position xyz, quaternion xyzw] samples. Random seeks search
// this buffer directly, so restoring a worker result needs no physics solve.
export function restoreDeflection(data: Float64Array): DeflectedThrow {
  const impact = data[0]
  const hits = Array.from({ length: data[1] }, (_, i) => ({
    time: data[2 + 2 * i],
    index: data[3 + 2 * i],
  }))
  const start = 2 + 2 * hits.length
  const count = (data.length - start) / 8
  const duration = Math.abs(data[data.length - 8])
  const p = new Vector3().fromArray(data, data.length - 7)
  const q = new Quaternion().fromArray(data, data.length - 4)
  // The last 20 samples of each sleep are consecutive carpet steps.
  // Blend the residual rocking at read time just as on the free throw.
  const stops: { quietStart: number; end: number; rest: Quaternion }[] = []
  for (let i = start; i < data.length; i += 8) {
    if (data[i] >= 0) continue
    const rest = settledOrientation(new Quaternion().fromArray(data, i + 4))
    const quietStart = data[i - (quietFrames - 1) * 8]
    stops.push({ quietStart, end: -data[i], rest })
  }
  const lost = data[data.length - 8] >= 0
  if (!lost) p.z = Math.min(p.z, FIELD_MAX_Z - support(stops.at(-1)!.rest, true))
  function at(seconds: number) {
    const t = Math.max(0, seconds)
    let lo = 0,
      hi = count
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (Math.abs(data[start + mid * 8]) <= t) lo = mid
      else hi = mid
    }
    const i = start + 8 * lo
    const center = new Vector3().fromArray(data, i + 1)
    const orientation = new Quaternion().fromArray(data, i + 4)
    if (data[i] >= 0 && hi < count) {
      // The gravity term restores the ballistic arc between impulses.
      const a = data[i],
        b = Math.abs(data[i + 8])
      const u = (t - a) / (b - a)
      center.lerp(new Vector3().fromArray(data, i + 9), u)
      center.y += (gravity * (t - a) * (b - t)) / 2
      orientation.slerp(new Quaternion().fromArray(data, i + 12), u)
    }
    for (const stop of stops) {
      if (t <= stop.quietStart || Math.abs(data[i]) > stop.end) continue
      settle(center, orientation, stop.rest, t, stop.quietStart, stop.end)
      break
    }
    return { center, orientation }
  }
  const toss = replay(
    { impact, duration: lost ? Infinity : duration, quietStart: duration, at },
    { p, q },
  )
  if (lost) return Object.freeze({ ...toss, duration, hits, data, lost: true })
  return Object.freeze({ ...toss, hits, data })
}

// undefined preserves the seed-only throw. null means the proposed
// release physically cannot be resolved against this prescribed traffic.
export function deflectedThrow(
  seed: number,
  peers: Forecast,
  until: number,
  recordLoss = false,
  railPass = false,
): DeflectedThrow | null | undefined {
  if (!seed || until <= 0) return
  if (!Number.isFinite(until) || until > maxExposure) return null
  const probe = cubeBumpers(peers)
  let { flight } = original(seed, railPass)
  let start = 0,
    impact = Infinity
  const hits: DeflectedThrow['hits'] = []
  const values: number[] = []
  function finish() {
    const data = new Float64Array(2 + 2 * hits.length + values.length)
    data[0] = impact
    data[1] = hits.length
    for (let i = 0; i < hits.length; i++) {
      data[2 + 2 * i] = hits[i].time
      data[3 + 2 * i] = hits[i].index
    }
    data.set(values, 2 + 2 * hits.length)
    return restoreDeflection(data)
  }
  while (true) {
    const t = firstHit(flight, probe, start, until)
    if (t === undefined) {
      if (!hits.length) return
      appendFlight(values, flight, Infinity)
      impact = Math.min(impact, flight.impact)
      return finish()
    }
    appendFlight(values, flight, t)
    if (flight.impact <= t) impact = Math.min(impact, flight.impact)
    const { center: p, orientation: q } = world(flight, t)
    if (t <= start || hits.length >= 32) {
      if (!recordLoss) return null
      if (!hits.length) hits.push({ time: t, index: -1 })
      values.push(t, p.x, p.y, p.z, q.x, q.y, q.z, q.w)
      return finish()
    }
    const frame = flight.before(t)
    const v = new Vector3(),
      spin = new Vector3()
    if (t < flight.duration) {
      v.copy(frame.v)
      v.y -= gravity * (t - frame.time)
      spin.copy(frame.spin)
    }
    // A strike can occur during the millisecond of vinyl compression
    // before a floor or rail impulse. End the incoming arc at its raw
    // centre, then start the outgoing arc at the visible support point.
    // The shared timestamp preserves both one-sided trajectories.
    const floor = support(q)
    const rail = FIELD_MAX_Z - support(q, true)
    if (t < flight.duration && (p.y < floor || p.z > rail))
      values.push(t, p.x, p.y, p.z, q.x, q.y, q.z, q.w)
    p.y = Math.max(p.y, floor)
    p.z = Math.min(p.z, rail)
    const next = cubeTumble({ p, q, v, spin, restitution: flight.restitution }, onCarpet, {
      start: t,
      hits,
      probe,
      lost: recordLoss
        ? (frames, impactTime) => {
            // A positive final timestamp terminates the physical trace without
            // flattening a still-airborne cube onto the carpet.
            impact = Math.min(impact, impactTime)
            for (const { time, p, q } of frames)
              values.push(time, p.x, p.y, p.z, q.x, q.y, q.z, q.w)
          }
        : undefined,
    })
    if (!next || !hits.length) {
      if (!recordLoss) return null
      if (!hits.length) hits.push({ time: t, index: -1 })
      if (next) values.push(t, p.x, p.y, p.z, q.x, q.y, q.z, q.w)
      return finish()
    }
    flight = next
    start = next.duration
  }
}
