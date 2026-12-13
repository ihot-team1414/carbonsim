import { replayDetours, routeTraffic, type Detour, type Forecast } from './avoidance'
import type { contactReplay, ContactData } from './contacts'
import { deflectedThrow, freeThrowClear, throwFor, type DeflectedThrow } from './cubeThrow'
import { reach } from './cubeTumble'
import { BUMPER, grip, plan, type Plan } from './motion'
import { alternateAim } from './variation'

type Trial = { base: Plan; impacts: ReturnType<typeof contactReplay>; data?: ContactData }
const physical = (trial: Trial) => trial.impacts?.plan ?? trial.base

// Test the actual peer clock, including motion caused by a chassis collision.
// The cube's clock starts at release and keeps running through any dock hold.
function trace(trial: Trial, at: Forecast) {
  const p = physical(trial)
  return deflectedThrow(
    p.req.throwSeed ?? p.c.seed!,
    (age) => {
      const t = p.feedStart + age
      return trial.impacts?.sample(t)?.peers ?? at(t)
    },
    p.grab - p.feedStart,
  )
}

// A crossing robot can kick the cube under our own bumper before it
// settles. The stationary endpoint check by itself cannot catch that.
function clearOfDriver(p: Plan) {
  for (let t = p.feedStart; t < p.intakeStart; t += 0.005) {
    const { q, yaw, cargo } = p.sample(t)
    if (cargo[1] + grip('cube') > 0.19 + reach) continue
    const dx = cargo[0] - q[3],
      dz = cargo[2] - q[4]
    if (Math.abs(dx) > 0.85 || Math.abs(dz) > 0.85) continue
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    const u = Math.max(0, Math.abs(dx * c + dz * s) - BUMPER)
    const v = Math.max(0, Math.abs(dz * c - dx * s) - BUMPER)
    if (Math.hypot(u, v) < reach + 0.01) return false
  }
  return true
}

function sameFlight(a?: DeflectedThrow | null, b?: DeflectedThrow) {
  if (a === b) return true
  if (!a || !b || a.data.length !== b.data.length) return false
  return a.data.every((v, i) => v === b.data[i])
}

// A throw is one delivery, even when it hits two machines or goes to
// sleep and is knocked loose again. Choose the feed before releasing it.
// Subsequent redirects carry the solved flight and elapsed time intact.
export function routeThrow(
  initial: Trial,
  at: Forecast,
  check: (p: Plan) => Trial,
  auto: boolean,
): Trial {
  const p = initial.base
  const seed = p.c.seed
  if (
    !p.incoming ||
    !seed ||
    p.req.roundTrip ||
    p.req.throwElapsed !== undefined ||
    initial.impacts?.aligned === false ||
    p.missed
  )
    return initial
  const original = physical(initial)
  const strike = trace(initial, at)
  const clear = strike === undefined && clearOfDriver(original)
  const slow = auto && (original.total - p.total > 2 || (initial.impacts?.maxOffset ?? 0) > 0.85)
  if (clear && !slow) return initial

  const routes: Record<string, Detour> = {}
  for (const phase of p.phases) if (phase.detour) routes[phase.name] = phase.detour

  function attempt(
    cue: number | undefined,
    deflection?: DeflectedThrow,
    throwSeed = p.req.throwSeed,
  ) {
    const flexible = cue === undefined
    // The timing or the turn into a new pickup can expose the cube to a
    // second hit. Solve again against the peers on the revised approach,
    // but abandon a window that keeps changing under us.
    for (let pass = 0; pass < 3; pass++) {
      const sameDock =
        !deflection && throwSeed === p.req.throwSeed && cue !== undefined && cue <= p.feedStart
      let candidate: Plan
      try {
        candidate = plan(p.c, {
          ...p.req,
          throwSeed,
          deflection,
          throwElapsed: cue === undefined ? undefined : -cue,
          lanes: clear ? undefined : p.req.lanes,
          coordinate: !p.req.coordinate
            ? undefined
            : sameDock
              ? replayDetours(at, routes)
              : routeTraffic(at, 0, 0, flexible ? Infinity : 2.15, 1.08),
        })
      } catch {
        // For example, a second strike can leave no reachable intake face.
        return
      }
      if (candidate.missed || (candidate.req.mode !== 'pickup' && !candidate.flight.scored)) return
      const result = check(candidate)
      const solution = physical(result)
      if (result.impacts?.aligned === false) return
      const observed = trace(result, at)
      if (observed === null) return
      if (sameFlight(observed, deflection)) {
        if (
          solution.total > original.total + (clear ? -0.5 : flexible ? 10 : 4) ||
          (result.impacts?.maxOffset ?? 0) > 0.65 ||
          !clearOfDriver(solution)
        )
          return
        return result
      }
      cue = candidate.feedStart
      deflection = observed
    }
  }
  if (strike) {
    const pursuit = attempt(p.feedStart, strike)
    if (pursuit) return pursuit
  }
  // The route search may already have picked one of the alternatives.
  // Keep that aim through a deflection and give its slot to the original.
  const alternate = (i: number) => {
    const aim = alternateAim(seed, i)
    return aim === p.req.throwSeed ? seed : aim
  }
  if (clear) {
    // The last open dock may close just before the return. See whether
    // an earlier intercept can beat the crossing. Try the shortest trips
    // first and retain the original physical response if none saves time.
    const aims = Array.from({ length: 10 }, (_, i) => alternate(i))
    const landings = aims.map((aim) => ({ aim, x: throwFor(aim).landing.x }))
    for (const { aim } of landings.sort((a, b) => b.x - a.x).slice(0, 4)) {
      const earlier = attempt(undefined, undefined, aim)
      if (earlier) return earlier
    }
    return initial
  }
  // Scout the release window before doing more route solves. A change
  // in feed time can avoid the crossing without delaying the drivetrain.
  // Then try other human-player aims, keeping the same delivery seed.
  const shifts = [0, 0.22, -0.24, 0.5, -0.54, 0.82, -0.86, 1.18, -1.22, 1.6, -1.66, 2.1, -2.2, 2.55]
  for (let i = -1; i < 8; i++) {
    const aim = i < 0 ? p.req.throwSeed : alternate(i)
    const flight = i < 0 ? p.incoming : throwFor(aim)
    let trials = 0
    for (const shift of shifts) {
      if (i < 0 && !shift) continue
      const cue = p.feedStart + shift
      if (cue < 0 || cue + flight.duration > p.grab + 1.6) continue
      const until = Math.max(p.grab - cue, flight.duration + 0.65)
      if (!freeThrowClear(aim ?? seed, (t) => at(cue + t), until)) continue
      const other = attempt(cue, undefined, aim)
      if (other) return other
      if (++trials >= 2) break
    }
  }
  // If all quick releases are blocked, let the driving line determine
  // the cue. A longer approach can keep both bumpers clear on the return.
  if (auto && p.req.coordinate) {
    for (let i = 0; i < 4; i++) {
      const later = attempt(undefined, undefined, alternate(i))
      if (later) return later
    }
  }
  // The mouth may remain obstructed for the whole delivery. Collect
  // the same piece from the shelf before returning to the requested
  // chute on the next trip. A blocked dock still has to run its normal
  // recovery, never play a throw known to go through another machine.
  return check(
    plan(
      { ...p.c, source: 'high', resumeChute: true },
      {
        ...p.req,
        throwSeed: undefined,
        lanes: undefined,
        coordinate: p.req.coordinate && routeTraffic(at, 0, 0, Infinity, 1.08),
      },
    ),
  )
}
