import { reachGap, toolFront } from './approach'
import { occupancy, pathCost } from './availability'
import { clearance, otherHalf, type Robot } from './avoidance'
import { measuredBrake } from './braking'
import { coneFootprint, slide, turnSpace } from './coneClearance'
import { passAt } from './handling'
import {
  BUMPER,
  extent,
  folded,
  minReach,
  plan,
  standing,
  plannedBumperClear,
  restingYaw,
  startingBase,
  thrown,
  type Body,
  type Config,
  type Plan,
  type Request,
} from './motion'
import { forecast, framePeriod, horizon, latency } from './perception'
import { throwClear } from './search'
import { alternateAim, alternatePickups, draw, preferredPickup } from './variation'

const { abs, cos, sin, hypot, max } = Math
/** From the chassis to the base of a cone on its side, and at the closest. */
const tipReach = { usual: 1.36, least: 1.31 }
const samplesPerSecond = 180
const cameraStride = Math.round(framePeriod * samplesPerSecond)
const trafficMargin = 0.02
/** Near side of the divider beside the loading lane. */
const laneEdge = 2.739

/** A piece on the carpet as something to collect, from the way it lies there. */
export function lying(c: Config, body: Body, id: number): Config {
  const {
    cargo: [x, y, z],
    roll,
    cargoYaw,
    rotation,
  } = body
  const cube = c.piece === 'cube'
  const tipped = !cube && abs(roll) > 0.6
  const near = cube ? 1.02 : minReach('cone')
  return {
    ...c,
    source: 'floor',
    feedError: 0,
    distance: tipped ? tipReach.usual : c.source === 'high' ? 1.08 : near,
    loose: {
      x,
      y: Math.max(0, y),
      z,
      yaw: cube ? restingYaw(rotation) : cargoYaw,
      roll: cube ? 0 : roll,
      rotation,
      id,
      origin: c.loose?.origin ?? c.source,
    },
  }
}

// A missed piece stays where it came to rest. The run that missed it ends once
// the arm is folded and the piece lies still.
function settledMiss(p: Plan) {
  const id = p.pieces?.piece.id
  if (!p.missed || id === undefined) throw Error('No missed feed to recover.')
  const end = standing(p)
  if (end.held) throw Error('The piece is still held.')
  const fallen = lying(p.c, end, id)
  return { end, fallen: { ...fallen, loose: fallen.loose! } }
}

/** Whoever has lost the piece on the way to the grid has to get one first. */
const fetching = ({ req: { mode } }: Plan) => (mode === 'score' ? 'cycle' : mode)

/** There is nothing to go back for. The wheels closed on nothing at all, because nobody
 *  had set a piece out yet, or it is caught somewhere on the folded arm. */
function nothingThere(p: Plan) {
  if (!p.missed || p.pieces === undefined) return false
  if (p.pieces.piece.id === undefined) return true
  const { held, cargo, q } = p.sample(p.total)
  return held || (cargo[1] > 0.3 && hypot(cargo[0] - q[3], cargo[2] - q[4]) < 0.6)
}

/** What to go after once a run has missed: that piece where it lies now. */
export function recoverPiece(p: Plan): Config {
  return nothingThere(p) ? resumeSource(p.c) : settledMiss(p).fallen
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
function movingPin(p: Plan, speed: number) {
  const last = passAt(p, p.total)?.seen
  if (!last || speed < 0.65 || p.total - last.time >= last.flight.duration) return false
  const { q } = p.robot(max(0, last.time))
  const { cargo } = last.flight.at(0)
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
  const last = passAt(p, p.total)?.seen
  const pin = retry && movingPin(p, speed)
  const cue = p.cue ?? p.feedStart
  const waited = Number.isFinite(cue) ? p.total - cue : reload
  const signal = Math.max(pin ? horizon : 0, reload - waited)
  const previous =
    last && p.total - last.time >= last.flight.duration + latency ? last.flight.landing : undefined
  const camera = p.estimateAt?.(p.total)
  return {
    source,
    aims,
    signal,
    previous,
    camera: camera && { time: camera.time, tracks: camera.tracks },
  }
}

export function replacementCube(p: Plan, request: Request) {
  const speed = request.brake ? hypot(request.brake.vx, request.brake.vz) : 0
  return planReplacement(replacementCue(p, speed), request)
}

export function planReplacement(cue: ReturnType<typeof replacementCue>, request: Request): Plan {
  const { source, aims, signal, previous, camera } = cue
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
  let inTheWay = false
  for (const c of feeds) {
    const pass = thrown(c)
    for (const aim of aims) {
      try {
        const next = plan(c, retry ? { ...request, throwSeed: aim, signal } : request)
        if (request.mode === 'cycle' && !next.flight.scored) continue
        const landing = next.incoming?.landing
        if (previous && landing && hypot(previous.x - landing.x, previous.z - landing.z) < 0.38) {
          blocked ??= next
          continue
        }
        if (pass && !clearOfUs(next)) {
          inTheWay = true
          continue
        }
        if (!view?.tracks.length) return next
        const until = Math.min(next.grab, horizon) - next.feedStart
        const crossing = (t: number) => view.predict(view.time + next.feedStart + t)
        const flight = pass ? next.incoming : undefined
        if (
          flight &&
          (!throwClear(flight, crossing, Math.min(until, flight.duration)) ||
            (fixed.length && !throwClear(flight, () => fixed)))
        ) {
          blocked ??= next
          continue
        }
        const { q, yaw } = next.robot(next.grab)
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
  // Every pass would hit our own robot. Call once it has moved on.
  if (inTheWay && signal < 2) return planReplacement({ ...cue, signal: signal + 0.5 }, request)
  // When every line crosses the same moving bumper, start driving and
  // give the player a few camera frames to let it pass. The forecast can
  // be wrong. A fresh physical strike still requires another real throw.
  if (blocked) return plan(blocked.c, { ...blocked.req, signal: Math.max(signal, 0.45) })
  const aside = clearLane(source, request)
  for (const c of aside ? feeds : [])
    for (const aim of aims)
      try {
        return plan(c, { ...aside!, throwSeed: aim, signal: Math.max(signal, 0.45) })
      } catch {
        // Another aim lands somewhere else.
      }
  throw Error('No substation is reachable for a replacement cube.')
}

/** Whether our own robot is out of the way of the cube that it calls for. */
function clearOfUs(p: Plan) {
  const ours = (t: number) => {
    const { q, yaw } = p.robot(Math.min(p.feedStart + t, p.total))
    return [{ x: q[3], z: q[4], yaw, vx: 0, vz: 0 }]
  }
  return !p.incoming || throwClear(p.incoming, ours)
}

// A robot that stops in the middle of the loading lane cannot turn to any cube a
// player could throw there. Slide over beside the divider first, without turning.
function clearLane(c: Config, req: Request): Request | undefined {
  const { x, z, yaw, brake } = req
  if (!thrown(c) || x === undefined || z === undefined || yaw === undefined) return
  const [from, heading] = brake
    ? [brake.final, brake.phase.yaw(brake.phase.end)]
    : [folded(x, z), yaw]
  // Below the divider it is only the divider that is in the way of a turn.
  const room = BUMPER * Math.SQRT2 + 0.04
  const edge = from[4] > laneEdge ? laneEdge + room : laneEdge - room
  if (abs(from[4] - edge) < 0.02) return
  const move = slide(c, from[3], from[4], heading, 0, edge - from[4])
  if (!move) return
  const start = brake?.phase.end ?? 0
  const part = <T>(t: number, before: ((t: number) => T) | undefined, after: (t: number) => T) =>
    before && t < start ? before(t) : after(t - start)
  const phase = {
    ...move,
    end: start + move.end,
    peak: max(move.peak, brake?.phase.peak ?? 0),
    at: (t: number) => part(t, brake?.phase.at, move.at),
    yaw: (t: number) => part(t, brake?.phase.yaw, move.yaw),
    speed: (t: number) => part(t, brake?.phase.speed, move.speed),
  }
  const { vx = 0, vz = 0, omega = 0 } = brake ?? {}
  return { ...req, brake: { phase, final: move.at(move.end), vx, vz, omega } }
}

export function retryMiss(p: Plan, saved?: Config): Plan {
  if (nothingThere(p)) {
    const { q, yaw } = p.robot(p.total)
    const brake = measuredBrake(p, p.total, false)
    const { exitSpeed } = p.req
    const request: Request = { mode: fetching(p), x: q[3], z: q[4], yaw, brake, exitSpeed }
    if (p.c.piece === 'cube') return replacementCube(p, request)
    // A cone that lies across the front of the robot stops the next one as well. Drive
    // to another player, and it drops off on the way.
    return freshCone(p.c, request, p.c.source)
  }
  if (p.c.piece === 'cone') return retryCone(p, saved)
  const { end, fallen } = settledMiss(p)
  const loose: Config['loose'] = saved ? saved.loose : fallen.loose
  if (
    !loose ||
    (saved && (saved.piece !== 'cube' || saved.source !== 'floor' || saved.seed !== p.c.seed)) ||
    !sameLanding(loose, fallen.loose)
  )
    throw Error('The retry must use the settled cube.')
  const request: Request = {
    mode: fetching(p),
    x: end.q[3],
    z: end.q[4],
    yaw: end.yaw,
    brake: measuredBrake(p, p.total, false),
    exitSpeed: p.req.exitSpeed,
  }
  // Whatever way it came, a cube that got away lies right here now.
  if (!p.c.loose && hypot(loose.x - end.q[3], loose.z - end.q[4]) < 3) {
    const cube = { ...fallen, loose, passage: saved?.passage ?? fallen.passage }
    try {
      return plan(cube, request)
    } catch {
      // A cube against the glass may have no reachable face.
    }
  }
  return replacementCube(p, request)
}

// The same piece, still lying where the failed run left it.
const sameLanding = (a: NonNullable<Config['loose']>, b: NonNullable<Config['loose']>) =>
  a.id === b.id && a.x === b.x && a.y === b.y && a.z === b.z && a.origin === b.origin

// A stationary neighbour can already be inside the camera safety margin.
// Allow a departure only while the bumper gap holds or grows, restoring
// the full margin as soon as there is room. The exposed arm must stay clear.
function trafficConflict(
  { q, yaw, held, f }: ReturnType<Plan['robot']>,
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
  end: ReturnType<Plan['robot']>,
  loose: NonNullable<Config['loose']>,
) {
  const { q, yaw } = end
  const x = q[3],
    z = q[4]
  // A solved run never ends quite at rest.
  const still = p.pieces ? 0.05 : 1e-5
  const moving = end.speed > still || abs(p.robot(p.total - 0.001).yaw - yaw) > still * 0.001
  const tucked = folded(x, z).every((a, i) => abs(a - q[i]) < 1e-7)
  const req: Request = {
    mode: fetching(p),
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
      pushing = false,
      priorGap = brakingGap(0),
      priorTime = 0
    for (let i = 0; i <= steps; i++) {
      const t = (i * until) / steps
      const s = next.robot(t)
      const { q, yaw } = s
      const x = q[3],
        z = q[4]
      if (!plannedBumperClear(q, yaw, s.phase)) return
      if (trafficConflict(s, c, parked, limits)) return
      if (c.loose && s.held) continue
      const gap = body.gap(x, z, yaw)
      if (gap <= 0) {
        if (c.loose) return
        if (!struck || t >= next.grab) pushing = true
        // During measured runout permit only what braking cannot avoid.
        // The rest of the maneuver must separate without recontact.
        // Use the exact stop between samples as the start of retreat.
        const limit = priorTime < stop ? brakingGap(Math.min(t, stop)) : priorGap
        if (gap < limit - 1e-7) pushing = true
      }
      priorGap = gap
      priorTime = t
      // The camera runs at 20 Hz. Check the expected crossing on that
      // clock, using only tracks already available at the handoff.
      if (view && !crossing && t <= horizon && i % cameraStride === 0)
        crossing = trafficConflict(s, c, view.predict(view.time + t))
    }
    return pushing ? 'pushing' : crossing ? 'crossing' : 'clear'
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
    !sameLanding(loose, fallen.loose)
  )
    throw Error('The retry must use the settled cone.')
  const goal: Config = { ...fallen, loose, passage: saved?.passage ?? fallen.passage }
  const { req, x, z, body, struck, check } = recoveryRoutes(p, end, loose)
  let yielding: Plan | undefined, pushing: Plan | undefined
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
    // The bumpers can shove a cone out of the way if nothing leads around it.
    if (status === 'pushing') {
      pushing ??= next
      return
    }
    if (status === 'clear') return next
  }

  // A tight stop can fit between the tip and a parked bumper. Never loop
  // on an already failed floor grip or chase a cone across the field.
  const nearby = hypot(loose.x - x, loose.z - z) <= goal.distance + 2 * BUMPER
  if (!p.c.loose && !struck && nearby && body.inField()) {
    const tighter = abs(loose.roll) > 0.6 ? tipReach.least : minReach('cone')
    const same =
      attempt(goal) ?? (tighter < goal.distance && attempt({ ...goal, distance: tighter }))
    if (same) return same
  }

  // Ask a player for a fresh feed. A floor preference is a future
  // assignment, never permission to create a second centre-field cone.
  const feeds = coneFeeds(goal, req)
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
  if (pushing) return pushing
  // A robot parked at our node closes the way back for now. Leave anyway. It
  // has several seconds to move, and until then the controller waits for it.
  return freshCone(goal, { ...req, parked: undefined })
}

/** The nearest substations first. */
function coneFeeds(c: Config, { x = 0, z = 0 }: Request) {
  const original = preferredPickup(resumeSource(c))
  const distance = (c: Config) => {
    const b = startingBase(c)
    return hypot(b.x - x, b.z - z)
  }
  return [original, ...alternatePickups(original)]
    .filter((c) => c.source !== 'floor')
    .sort((a, b) => distance(a) - distance(b))
}
/** Something else of the same kind, from the first player the robot can get to. */
export function freshPiece(c: Config, request: Request): Plan {
  if (c.piece === 'cone') return freshCone(c, request)
  for (const feed of replacementFeeds(preferredPickup(resumeSource(c))))
    try {
      return plan(feed, request)
    } catch {
      // Try the next one.
    }
  throw Error('No substation is reachable for a replacement cube.')
}
function freshCone(c: Config, request: Request, last?: Config['source']) {
  const feeds = coneFeeds(c, request)
  const others = feeds.filter((f) => f.source !== last)
  for (const feed of [...others, ...feeds.filter((f) => f.source === last)])
    try {
      return plan(feed, request)
    } catch {
      // Nothing leads to this one even on an open field.
    }
  throw Error('No substation is reachable for a replacement cone.')
}
