import type { Forecast } from './avoidance'
import type { Body } from './bumperContact'
import type { Phase, Plan } from './motion'
import type { Match } from './match'
import { BUMPER } from './kinematics'
import { weights } from './physics'
import { Perception } from './perception'
import { pendingThrow } from './throwTraffic'
import { checkRoute, playback, type Run } from './rejoin'

// Changing the field or the assist switch invalidates all unplayed
// decisions. Keep the issued command on its local clock and the measured
// prefix on the scrub clock, including a throw that has already left.
function remaining(p: Plan, cursor: number, replacement?: Plan): Plan {
  const observed = p.observedAt?.(cursor)
  const base = replacement ?? observed?.plan ?? p
  const progress = observed?.arm ?? observed?.elapsed ?? cursor
  // If a late chute call held the arm at the roller mouth, preserve
  // that pose and the elapsed gravity slide independently.
  const from =
    !base.incoming && base.c.source === 'low' && cursor < p.grab && progress >= base.feedStart
      ? Math.min(progress, base.feedStart + Math.max(0, cursor - p.feedStart))
      : progress
  const shift = (s: Phase): Phase => ({
    ...s,
    start: Math.max(0, s.start - from),
    end: s.end - from,
    approach: s.approach && { ...s.approach, stop: s.approach.stop - from },
    at: (t) => s.at(t + from),
    yaw: (t) => s.yaw(t + from),
    speed: (t) => s.speed(t + from),
  })
  const rest = base.phases.filter((s) => s.end > from)
  const phases = rest.map(shift)
  const offsets = new Map<number, number>()
  function event(played: number, nominal: number) {
    const local = played <= cursor ? played - cursor : Math.max(0, nominal - from)
    if (played >= cursor) offsets.set(local, nominal)
    return local
  }
  const feedStart = event(p.feedStart, base.feedStart)
  const release = base.incoming && feedStart <= 0
  const capture = base.capture
  const brake = base.req.brake
  const original = (t: number) => offsets.get(t) ?? t + from
  const cargoTime = (t: number) =>
    release && original(t) < base.intakeStart
      ? Math.min(base.intakeStart, t - feedStart + base.feedStart)
      : original(t)
  return {
    ...base,
    phases,
    req: {
      ...base.req,
      throwElapsed: release ? -feedStart : undefined,
      brake: brake && brake.phase.end > from ? { ...brake, phase: shift(brake.phase) } : undefined,
    },
    feedStart,
    initial: p.sample(cursor).q,
    intakeStart: event(p.intakeStart, base.intakeStart),
    grab: event(p.grab, base.grab),
    drop: event(p.drop, base.drop),
    deploy: event(p.deploy, base.deploy),
    driveStart: event(p.driveStart, base.driveStart),
    free: event(p.free, base.free),
    stowed: event(p.stowed, base.stowed),
    settled: event(p.settled, base.settled),
    total: base.total - from,
    capture: capture && {
      ...capture,
      drop: capture.drop - from,
      impact: capture.impact - from,
      settled: capture.settled - from,
      at: (t) => capture.at(cargoTime(t)),
    },
    sample(t) {
      const s = base.sample(Math.max(progress, original(t)))
      s.phase = phases[rest.indexOf(s.phase)] ?? phases[0]
      if (cargoTime(t) !== Math.max(progress, original(t))) {
        const { cargo, bank, roll, face, cargoYaw, rollerAngle } = base.sample(cargoTime(t))
        Object.assign(s, { cargo, bank, roll, face, cargoYaw, rollerAngle })
      }
      return s
    },
    forces: (t) => base.forces(original(t)),
  }
}

function measured(p: Plan, t: number): Body {
  const h = Math.min(t, 0.001)
  const s = p.sample(t),
    a = p.sample(t - h)
  const delta = s.yaw - a.yaw
  return {
    x: s.q[3],
    z: s.q[4],
    yaw: s.yaw,
    vx: (s.q[3] - a.q[3]) / h,
    vz: (s.q[4] - a.q[4]) / h,
    omega: Math.atan2(Math.sin(delta), Math.cos(delta)) / h,
    mass: weights(p.c, s.held).reduce((n, x) => n + x, 0),
    half: BUMPER,
  }
}

export function switchField(
  p: Plan,
  cursor: number,
  world: Forecast,
  assist: boolean,
  sameRecording = false,
  previous?: Run['impacts'],
  replacement?: Plan,
  board?: Match,
): Run {
  if (!(cursor > 0 && cursor < p.total)) throw Error('Choose a point inside the current delivery.')
  const base = remaining(p, cursor, replacement)
  const prior = sameRecording ? p.historyAt?.(cursor) : undefined
  const own = previous?.sample(cursor)?.own ?? measured(p, cursor)
  const camera = prior?.camera ?? new Perception(p.c.seed).memory(0)
  const clocks = p.observedAt?.(cursor)
  const run = checkRoute(
    base,
    (t) => world(cursor + t),
    0,
    assist,
    undefined,
    {
      camera,
      peers: prior?.peers ?? [],
      own,
      lead:
        clocks?.drive !== undefined && clocks?.arm !== undefined
          ? clocks.drive - clocks.arm
          : undefined,
      cube: pendingThrow(p, cursor),
    },
    board,
  )
  const prefix: Plan = {
    ...p,
    total: cursor,
    phases: p.phases
      .filter((s) => s.start < cursor)
      .map((s) => ({ ...s, end: Math.min(cursor, s.end) })),
  }
  const result = playback([
    { start: 0, plan: prefix, command: p, response: sameRecording ? previous : undefined },
    ...run.stages.map((s) => ({ ...s, start: cursor + s.start })),
  ])
  // Preserve exact timestamps for events already played, including
  // events before a long stop, which need not be representable as a sum.
  for (const key of [
    'grab',
    'drop',
    'free',
    'deploy',
    'driveStart',
    'stowed',
    'feedStart',
    'intakeStart',
    'settled',
  ] as const)
    if (p[key] <= cursor) result.plan[key] = p[key]
  return result
}
