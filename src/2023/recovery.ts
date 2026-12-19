import { reachGap, toolFront } from './approach'
import { occupancy, pathCost } from './availability'
import { clearance, otherHalf, type Robot } from './avoidance'
import { measuredBrake } from './braking'
import { coneFootprint, turnSpace } from './coneClearance'
import { freeThrowClear } from './cubeThrow'
import {
  BUMPER,
  extent,
  folded,
  minReach,
  plan,
  plannedBumperClear,
  startingBase,
  thrown,
  type Config,
  type Plan,
  type Request,
} from './motion'
import { forecast, framePeriod, horizon, latency } from './perception'
import { alternateAim, alternatePickups, draw, preferredPickup } from './variation'

const { abs, cos, sin, hypot } = Math
const tipReach = 1.34
const samplesPerSecond = 180
const cameraStride = Math.round(framePeriod * samplesPerSecond)
const trafficMargin = 0.02

// A missed piece stays in field coordinates. A truncated worker recording
// can end before the drop, even if its original command predicted a miss.
function settledMiss(p: Plan) {
  if (!p.missed || !p.capture || p.capture.caught) throw Error('No missed feed to recover.')
  if (!Number.isFinite(p.capture.settled) || p.capture.settled > p.total)
    throw Error('The missed feed has not settled.')
  if (p.phases.at(-1)!.end > p.total + 1e-9) throw Error('The empty withdrawal has not finished.')
  const end = p.sample(p.total)
  if (end.held) throw Error('The piece is still held.')
  const {
    cargo: [x, y, z],
    roll,
    cargoYaw,
  } = end
  const tipped = p.c.piece === 'cone' && abs(roll) > 0.6
  const fallen = {
    ...p.c,
    source: 'floor',
    feedError: 0,
    distance: tipped
      ? tipReach
      : p.c.source === 'high'
        ? 1.08
        : p.c.piece === 'cube'
          ? 1.02
          : minReach('cone'),
    loose: {
      x,
      y: Math.max(0, y),
      z,
      yaw: cargoYaw,
      roll,
      ...(p.c.piece === 'cube' && end.bank ? { bank: end.bank } : {}),
      printFrame: p.printFrame,
      origin: p.c.loose?.origin ?? p.c.source,
    },
  } satisfies Config
  return { end, fallen }
}

export function recoverPiece(p: Plan): Config {
  return settledMiss(p).fallen
}

export function resumeSource(c: Config): Config {
  if (!c.loose) return c.feedError ? { ...c, feedError: 0 } : c
  return {
    ...c,
    source: c.loose?.origin ?? c.source,
    loose: undefined,
    feedError: 0,
    distance: minReach(c.piece),
  }
}

// When another robot is driving us along with a pinned cube the stop
// predicted by our brakes alone is optimistic. Give the shove one
// observation horizon to clear while driving to the next pickup.
function movingPin(p: Plan, speed: number, flight?: Request['deflection']) {
  if (!flight || speed < 0.65) return false
  const seen = p.passNotice ? p.passNotice.time - latency : Math.floor((p.total - latency) / framePeriod) * framePeriod
  if (seen < p.feedStart || seen - p.feedStart >= flight.duration) return false
  const { q } = p.sample(seen)
  const { cargo } = flight.at(seen - p.feedStart)
  return hypot(q[3] - cargo[0], q[4] - cargo[2]) < 0.8
}

function replacementFeeds(source: Config) {
  if (!thrown(source)) {
    const preferred = preferredPickup(source)
    return [preferred, ...alternatePickups(preferred)].filter((c) => c.source !== 'floor')
  }
  // A failed rail pass can also be replaced by an ordinary pass. Keep
  // the original station preference for the next assignment.
  const alternate: Config = {
    ...source,
    preferredPickup: source.preferredPickup ?? { source: source.source, toss: source.toss },
    pickupVariant: source.pickupVariant === 'railPass' ? undefined : 'railPass',
  }
  return [source, alternate]
}

// A new cube uses a different aim while preserving the next delivery's
// seed. Count observation and withdrawal toward the player's reload.
export function replacementCue(p: Plan, speed: number) {
  const seed = p.req.throwSeed ?? p.c.seed ?? 0
  const reload = 1.35 + 0.3 * draw(seed, 89)
  const source = resumeSource(p.c)
  const retry = thrown(source)
  const aims = retry ? Array.from({ length: 6 }, (_, i) => alternateAim(seed, i)) : [source.seed]
  // Both the worker and direct retry use this cue. Only a delivered
  // observation can reserve a previous landing or indicate a pin.
  const pass = thrown(p.c)
  const observed = pass ? p.passNotice?.flight : p.req.deflection
  const pin = retry && movingPin(p, speed, observed)
  const cue = p.withheld?.cue ?? (!observed && p.queuedAt !== undefined ? p.queuedAt : p.feedStart)
  const signal = Math.max(pin ? horizon : 0, reload - (p.total - cue))
  const flight = pass ? observed : p.incoming
  const previous = flight && !observed?.lost && p.total - p.feedStart >= flight.duration + latency
    ? flight.landing : undefined
  const camera = p.estimateAt?.(p.total)
  return { source, aims, signal, previous, camera: camera && { time: camera.time, tracks: camera.tracks } }
}

export function replacementCube(p: Plan, request: Request) {
  const speed = request.brake ? hypot(request.brake.vx, request.brake.vz) : 0
  return planReplacement(replacementCue(p, speed), request)
}

export function planReplacement(
  { source, aims, signal, previous, camera }: ReturnType<typeof replacementCue>,
  request: Request,
) {
  const retry = thrown(source)
  const feeds = replacementFeeds(source)
  // Freeze a confirmed parked bumper at its measured pose. Extrapolating
  // the noise in its last image can close an open lane or hide a real pin.
  const tracks = (camera?.tracks ?? []).map((b) =>
    retry && b.stationary ? { ...b, ...b.stationary, vx: 0, vz: 0, omega: 0 } : b,
  )
  const fixed = tracks.filter((b) => retry && b.stationary)
  const view = camera && { time: camera.time, tracks, predict: forecast(tracks, camera.time) }
  let fallback: Plan | undefined
  let room = -Infinity
  let blocked: Plan | undefined
  for (const c of feeds) {
    const pass = thrown(c)
    for (const aim of aims) {
      try {
        const next = plan(c, retry ? { ...request, throwSeed: aim, signal } : request)
        if (next.missed || (request.mode === 'cycle' && !next.flight.scored)) continue
        const landing = next.incoming?.landing
        if (previous && landing && hypot(previous.x - landing.x, previous.z - landing.z) < 0.38) {
          blocked ??= next
          continue
        }
        if (!view?.tracks.length) return next
        const until = Math.min(next.grab, horizon) - next.feedStart
        const rail = c.pickupVariant === 'railPass'
        const crossing = (t: number) => view.predict(view.time + next.feedStart + t)
        if (pass && aim && (
          !freeThrowClear(aim, crossing, until, rail) ||
          (fixed.length && !freeThrowClear(aim, () => fixed, next.incoming!.duration, rail))
        )) {
          blocked ??= next
          continue
        }
        const { q, yaw } = next.sample(next.grab)
        const gap = occupancy(view, q[3], q[4], next.intakeStart, yaw)
        const reach = reachGap(q[3], q[4], yaw, toolFront(q, c, true), fixed)
        // A legal but tight dock can repeatedly trip the reach guard.
        // Prefer room for both the chassis and the fully extended wrist.
        const space = Math.min(gap, reach)
        if (!fallback || space > room) {
          fallback = next
          room = space
        }
        if (gap < 0.04 || reach < 0.28) continue
        if (Number.isFinite(pathCost(next, view, next.grab))) return next
      } catch {
        // The brake may close the turn to this face or substation.
      }
    }
  }
  if (fallback) return fallback
  // When every line crosses the same moving bumper, start driving and
  // give the player a few camera frames to let it pass. The forecast can
  // be wrong. A fresh physical strike still requires another real throw.
  if (blocked) return plan(blocked.c, { ...blocked.req, signal: Math.max(signal, 0.45) })
  throw Error('No substation is reachable for a replacement cube.')
}

export function retryMiss(p: Plan, saved?: Config): Plan {
  if (p.c.piece === 'cone') return retryCone(p, saved)
  const { end, fallen } = settledMiss(p)
  const loose: Config['loose'] = saved ? saved.loose : fallen.loose
  const body = fallen.loose
  if (
    !loose ||
    (saved && (saved.piece !== 'cube' || saved.source !== 'floor' || saved.seed !== p.c.seed)) ||
    loose.x !== body.x || loose.z !== body.z || loose.y !== body.y ||
    loose.yaw !== body.yaw || loose.roll !== body.roll || (loose.bank ?? 0) !== (body.bank ?? 0) ||
    loose.origin !== body.origin ||
    loose.printFrame?.length !== body.printFrame?.length ||
    loose.printFrame?.some((value, i) => value !== body.printFrame?.[i])
  ) throw Error('The retry must use the settled cube.')
  const request: Request = {
    mode: p.req.mode, x: end.q[3], z: end.q[4], yaw: end.yaw,
    brake: measuredBrake(p, p.total, false), exitSpeed: p.req.exitSpeed,
  }
  if (!p.c.loose && !thrown(p.c)) {
    const cube = { ...fallen, loose, passage: saved?.passage ?? fallen.passage }
    try {
      const next = plan(cube, request)
      if (!next.missed) return next
    } catch {
      // A cube against the glass may have no reachable face.
    }
  }
  return replacementCube(p, request)
}

// A stationary neighbour can already be inside the camera safety margin.
// Allow a departure only while the bumper gap holds or grows, restoring
// the full margin as soon as there is room. The exposed arm must stay clear.
function trafficConflict(
  { q, yaw, held, f }: ReturnType<Plan['sample']>,
  c: Config,
  others: Robot[],
  prior?: number[],
) {
  if (!others.length) return false
  const x = q[3],
    z = q[4]
  for (const [i, b] of others.entries()) {
    const gap = clearance({ x, z, yaw }, b)
    const limit = prior?.[i] ?? trafficMargin
    if (gap < limit - 1e-7) return true
    if (prior) prior[i] = Math.min(trafficMargin, Math.max(limit, gap))
  }
  return reachGap(x, z, yaw, toolFront(q, c, held, f), others) < trafficMargin
}

// Freeze the camera history and measured brake once for all candidates.
function recoveryRoutes(
  p: Plan,
  end: ReturnType<Plan['sample']>,
  loose: NonNullable<Config['loose']>,
) {
  const { q, yaw } = end
  const x = q[3],
    z = q[4]
  const moving = end.speed > 1e-5 || abs(p.sample(p.total - 0.001).yaw - yaw) > 1e-7
  const tucked = folded(x, z).every((a, i) => abs(a - q[i]) < 1e-7)
  const req: Request = {
    mode: p.req.mode,
    x,
    z,
    yaw,
    brake: moving || !tucked ? measuredBrake(p, p.total, false) : undefined,
    exitSpeed: p.req.exitSpeed,
  }
  // A passing robot can clear during the reach. Only reserve a footprint
  // confirmed stationary by several exposures at this end of the field.
  const view = p.estimateAt?.(p.total)
  const parked = (view?.tracks ?? []).flatMap(({ stationary: b }) =>
    b && hypot(b.x - x, b.z - z) < 3 ? [{ ...b, vx: 0, vz: 0 }] : [],
  )
  const margins = parked.map((b) => Math.min(trafficMargin, clearance({ x, z, yaw }, b)))
  if (parked.length)
    req.parked = parked.map((b) => {
      // Project only as far as the initial pose for the lane search.
      // Verify the full oriented bumpers separately on the actual path.
      const space = Math.max(abs(b.x - x), abs(b.z - z)) - extent(yaw) - trafficMargin
      const radius = otherHalf * (abs(cos(b.yaw)) + abs(sin(b.yaw)))
      return { x: b.x, z: b.z, radius: Math.min(radius, Math.max(0, space - 1e-7)) }
    })

  const body = coneFootprint(loose)
  const brake = req.brake?.phase
  // A rear impact late in Tuck can already put a bumper on the tip.
  // Once struck, the old resting pose is no longer a reliable grip.
  function brakingGap(t: number) {
    if (!brake) return body.gap(x, z, yaw)
    const q = brake.at(t)
    return body.gap(q[3], q[4], brake.yaw(t))
  }
  // A rotating corner may pass over the tip and finish clear again.
  const stop = brake?.end ?? 0
  let struck = brakingGap(stop) <= 0
  for (let i = 0; !struck && i / samplesPerSecond < stop; i++)
    struck = brakingGap(i / samplesPerSecond) <= 0
  function check(next: Plan) {
    const { c } = next
    // The original body stays put on a replacement run. Check the turn
    // back toward the grid too, until the bumper has passed the cone.
    const limits = margins.slice()
    const leave = (!c.loose || parked.length) && next.phases.find((ph) => ph.name === 'Drive')
    const until = leave ? leave.end : next.grab
    const steps = Math.ceil(until * samplesPerSecond)
    let crossing = false,
      priorGap = brakingGap(0),
      priorTime = 0
    for (let i = 0; i <= steps; i++) {
      const t = (i * until) / steps
      const s = next.sample(t)
      const { q, yaw } = s
      const x = q[3],
        z = q[4]
      if (!plannedBumperClear(q, yaw, s.phase)) return
      if (trafficConflict(s, c, parked, limits)) return
      if (c.loose && s.held) continue
      const gap = body.gap(x, z, yaw)
      if (gap <= 0) {
        if (!struck || c.loose || t >= next.grab) return
        // During measured runout permit only what braking cannot avoid.
        // The rest of the maneuver must separate without recontact.
        // Use the exact stop between samples as the start of retreat.
        const limit = priorTime < stop ? brakingGap(Math.min(t, stop)) : priorGap
        if (gap < limit - 1e-7) return
      }
      priorGap = gap
      priorTime = t
      // The camera runs at 20 Hz. Check the expected crossing on that
      // clock, using only tracks already available at the handoff.
      if (view && !crossing && t <= horizon && i % cameraStride === 0)
        crossing = trafficConflict(s, c, view.predict(view.time + t))
    }
    return crossing ? 'crossing' : 'clear'
  }
  return { req, x, z, body, struck, check }
}

// Keep the physical miss on its own clock. Only the settled body and the
// observations available at the empty handoff may affect this decision.
export function retryCone(p: Plan, saved?: Config): Plan {
  const { end, fallen } = settledMiss(p)
  // The simulator holds the loose object as a map key. Accept that exact
  // body and the current lane choice, keeping the original Auto assignment.
  const loose = saved ? saved.loose : fallen.loose
  if (
    p.c.piece !== 'cone' ||
    !loose ||
    (saved && saved.piece !== 'cone') ||
    loose.x !== fallen.loose.x ||
    loose.z !== fallen.loose.z ||
    loose.y !== fallen.loose.y ||
    loose.yaw !== fallen.loose.yaw ||
    loose.roll !== fallen.loose.roll ||
    loose.origin !== fallen.loose.origin
  )
    throw Error('The retry must use the settled cone.')
  const goal: Config = { ...fallen, loose, passage: saved?.passage ?? fallen.passage }
  const { req, x, z, body, struck, check } = recoveryRoutes(p, end, loose)
  let yielding: Plan | undefined
  function attempt(c: Config, request = req) {
    let next: Plan
    try {
      next = plan(c, request)
    } catch {
      // A tighter stop or the other shelf can still be reachable.
      return
    }
    const status = check(next)
    // A stationary obstruction closes an approach. If every clear route
    // has a transient crossing, let the normal controller yield for it.
    if (status === 'crossing') {
      yielding ??= next
      return
    }
    if (status === 'clear') return next
  }

  // A tight stop can fit between the tip and a parked bumper. Never loop
  // on an already failed floor grip or chase a cone across the field.
  const nearby = hypot(loose.x - x, loose.z - z) <= goal.distance + 2 * BUMPER
  if (!p.c.loose && !struck && nearby && body.inField()) {
    const tighter = abs(loose.roll) > 0.6 ? 1.24 : minReach('cone')
    const same =
      attempt(goal) ?? (tighter < goal.distance && attempt({ ...goal, distance: tighter }))
    if (same) return same
  }

  // Ask a player for a fresh feed. A floor preference is a future
  // assignment, never permission to create a second centre-field cone.
  const original = preferredPickup(resumeSource(goal))
  const distance = (c: Config) => {
    const b = startingBase(c)
    return hypot(b.x - x, b.z - z)
  }
  const feeds = [original, ...alternatePickups(original)]
    .filter((c) => c.source !== 'floor')
    .sort((a, b) => distance(a) - distance(b))
  function replacement(request: Request) {
    for (const feed of feeds) {
      const next = attempt(feed, request)
      if (next) return next
    }
  }
  const fresh = replacement(req) ?? yielding
  if (fresh) return fresh
  const retreat = turnSpace(goal, loose, req)
  if (retreat) {
    const clear = replacement(retreat) ?? yielding
    if (clear) return clear
  }
  throw Error('No substation is reachable for a replacement cone.')
}
