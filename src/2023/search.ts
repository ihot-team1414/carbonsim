// Empty-handed commands. The robot brakes and folds from where it was measured,
// then waits and watches until it knows where its piece ended up.
import { otherHalf, type Forecast } from './avoidance'
import { measuredBrake } from './braking'
import { fk, type Phase, type Plan, type Request } from './motion'
import { dynamics, rollerMotor } from './physics'
import { framePeriod, latency } from './perception'
import { covers, type Flight } from './rollouts'

const { max } = Math

/** A pickup aimed at where a cube is now expected to stop. */
export function chase(p: Plan, flight?: Flight): Request {
  const { q, yaw } = p.robot(p.total)
  return {
    mode: p.req.mode,
    x: q[3],
    z: q[4],
    yaw,
    brake: measuredBrake(p, p.total, false),
    // A sighting is one camera delay old by the time it can change a command.
    throwElapsed: flight ? latency : undefined,
    throwSeed: p.req.throwSeed,
    exitSpeed: p.req.exitSpeed,
    deflection: flight,
  }
}

/** Whether the player would throw, and the cube would pass every robot, wherever
 *  each is expected. A folded robot is about half a metre tall. */
export function throwClear(flight: Flight, peers: Forecast, until = flight.duration) {
  if (peers(0).some((b) => covers(b, otherHalf, flight.at(0).cargo))) return false
  for (let t = 0; t <= until; t += 0.02) {
    const [x, y, z] = flight.at(t).cargo
    if (y > 0.55) continue
    for (const b of peers(t)) {
      const c = Math.cos(b.yaw),
        s = Math.sin(b.yaw)
      const u = Math.abs((x - b.x) * c + (z - b.z) * s),
        v = Math.abs((z - b.z) * c - (x - b.x) * s)
      if (max(u, v) < otherHalf + 0.13) return false
    }
  }
  return true
}

/** Nothing leads to the cube, or it was not where it should be. Stop and look.
 *  A later image can still show a way to it. */
export function trackCube(p: Plan, flight?: Flight): Plan {
  // Allow one fresh image after the cube should have stopped.
  const until = flight ? flight.duration + framePeriod : 0
  return empty(p, chase(p, flight), until, { incoming: flight ?? p.incoming, lostThrow: true })
}

/** The wheels came up empty. Watch where the piece goes until it lies still. */
export function trackMiss(p: Plan): Plan {
  const { q, yaw } = p.robot(p.total)
  const request: Request = {
    mode: p.req.mode,
    x: q[3],
    z: q[4],
    yaw,
    exitSpeed: p.req.exitSpeed,
    brake: measuredBrake(p, p.total, false),
  }
  return empty(p, request, 0, {
    incoming: undefined,
    lostThrow: false,
    missed: true,
    follow: p.pieces?.piece.id,
  })
}

function empty(p: Plan, request: Request, until: number, about: Partial<Plan>): Plan {
  const { phase: brake, final } = request.brake!
  const total = max(brake.end + framePeriod, until)
  const track: Phase = {
    ...brake,
    name: about.missed ? 'Locate' : 'Tracking',
    start: brake.end,
    end: total,
    speed: () => 0,
    yaw: () => brake.yaw(brake.end),
    at: () => final,
  }
  function robot(t: number) {
    const phase = t < brake.end ? brake : track
    const q = phase.at(max(0, t))
    return {
      phase,
      q,
      f: fk(q, p.c.piece),
      yaw: phase.yaw(t),
      held: false,
      speed: phase.speed(t),
    }
  }
  const roller = rollerMotor(0, 0, 0, 0.01, p.c.piece, 0)
  const never = Infinity
  const next: Plan = {
    ...p,
    ...about,
    req: request,
    // This is a new withdrawal command. The old pickup's measured
    // callbacks and scoring events belong only to its played prefix.
    observedAt: undefined,
    historyAt: undefined,
    estimateAt: undefined,
    alliesAt: undefined,
    teammateScores: undefined,
    sightedAt: undefined,
    cue: undefined,
    landed: undefined,
    pieces: undefined,
    feedStart: request.throwElapsed === undefined ? never : -request.throwElapsed,
    initial: brake.at(0),
    total,
    phases: [brake, track],
    flight: { ...p.flight, scored: false },
    grab: never,
    bottom: never,
    reachStart: never,
    driveStart: never,
    intakeStart: never,
    deploy: never,
    drop: never,
    stowed: never,
    free: never,
    settled: never,
    robot,
    sample: (t) => ({ ...p.sample(p.total), ...robot(t) }),
    forces(t) {
      const h = 0.01,
        a = robot(max(h, t) - h),
        b = robot(max(h, t)),
        c = robot(max(h, t) + h)
      const load = dynamics(
        p.c,
        false,
        a.q,
        b.q,
        c.q,
        h,
        b.yaw,
        (c.yaw - a.yaw) / (2 * h),
        (a.yaw + c.yaw - 2 * b.yaw) / h ** 2,
      )
      return { ...load, roller }
    },
  }
  return next
}
