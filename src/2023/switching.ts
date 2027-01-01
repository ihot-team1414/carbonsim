import type { AllianceWorld } from './alliance'
import type { Body } from './bumperContact'
import { timedThrow, type Phase, type Plan } from './motion'
import { Match, sameAgreement, type AutoTargets } from './match'
import { BUMPER } from './kinematics'
import { passAt } from './handling'
import { onSlice, slice, weights } from './physics'
import { Perception } from './perception'
import { checkRoute, playback, type Run } from './rejoin'

// Changing the field or the assist switch invalidates all unplayed
// decisions. Keep the issued command on its local clock and the measured
// prefix on the scrub clock. The pieces carry on in the same world.
function remaining(p: Plan, cursor: number, replacement?: Plan): Plan {
  const observed = p.observedAt?.(cursor)
  const base = replacement ?? observed?.plan ?? p
  const from = observed?.arm ?? observed?.elapsed ?? cursor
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
  // The robot goes by its own call and by what it has seen. A cube that the
  // player has quietly thrown late is in the world, not in this command.
  const pass = passAt(p, cursor)
  const timed = timedThrow(base) && Number.isFinite(base.feedStart)
  const feedStart = pass && timed ? -pass.age : event(p.feedStart, base.feedStart)
  const called = pass && timed && pass.age >= 0
  const brake = base.req.brake
  const original = (t: number) => offsets.get(t) ?? t + from
  function robot(t: number) {
    // The dynamics stencil also needs the incoming joint velocity at
    // the cut. Clamping a lookback to the first pose invents a stop.
    const s = base.robot(t < 0 ? original(t) : Math.max(from, original(t)))
    return { ...s, phase: phases[rest.indexOf(s.phase)] ?? phases[0] }
  }
  const at = (time: number) => event(time, time)
  return {
    ...base,
    agreement: p.agreement,
    teammateScores: undefined,
    alliesAt: undefined,
    cue: undefined,
    sightedAt: undefined,
    landed: undefined,
    pieces: undefined,
    follow: p.pieces?.piece.id,
    phases,
    req: {
      ...base.req,
      signal: timed && !called ? feedStart : base.req.signal,
      throwElapsed: called ? pass.age : undefined,
      deflection: pass?.seen?.flight ?? base.req.deflection,
      brake: brake && brake.phase.end > from ? { ...brake, phase: shift(brake.phase) } : undefined,
    },
    feedStart,
    initial: p.robot(cursor).q,
    intakeStart: event(p.intakeStart, base.intakeStart),
    reachStart: base.reachStart - from,
    bottom: base.bottom - from,
    grab: event(p.grab, base.grab),
    drop: event(p.drop, base.drop),
    deploy: event(p.deploy, base.deploy),
    driveStart: event(p.driveStart, base.driveStart),
    free: event(p.free, base.free),
    stowed: event(p.stowed, base.stowed),
    settled: p.settled <= cursor ? p.settled - cursor : at(base.settled),
    total: base.total - from,
    expected: (t) => base.expected(original(t)),
    robot,
    sample: (t) => ({ ...base.sample(original(t)), ...robot(t) }),
    forces: (t) => base.forces(original(t)),
  }
}

function measured(p: Plan, t: number, twist = p.observedAt?.(t, true).twist): Body {
  // Restored plans retain the measured twist even without a separate
  // contact tape. Estimate it only for paths without that reading.
  const h = Math.min(t, 0.001)
  const s = p.robot(t),
    a = p.robot(t - h)
  const delta = s.yaw - a.yaw
  return {
    x: s.q[3],
    z: s.q[4],
    yaw: s.yaw,
    vx: twist?.vx ?? (s.q[3] - a.q[3]) / h,
    vz: twist?.vz ?? (s.q[4] - a.q[4]) / h,
    omega: twist?.omega ?? Math.atan2(Math.sin(delta), Math.cos(delta)) / h,
    mass: weights(p.c, s.held).reduce((n, x) => n + x, 0),
    half: BUMPER,
  }
}

export function switchField(
  p: Plan,
  cursor: number,
  world: AllianceWorld,
  assist: boolean,
  sameRecording = false,
  previous?: Run['impacts'],
  replacement?: Plan,
  targets?: AutoTargets,
): Run {
  if (!(cursor > 0 && cursor < p.total)) throw Error('Choose a point inside the current delivery.')
  if (p.pieces) cursor = Math.max(slice, onSlice(cursor))
  const base = remaining(p, cursor, replacement)
  const memory = p.historyAt?.(cursor)
  const prior = sameRecording ? memory : undefined
  const own = previous?.sample(cursor)?.own ?? measured(p, cursor)
  // Replacing the lineup discards peer identities, not the camera phase.
  const camera = prior?.camera ?? new Perception(p.c.seed).memory(memory?.camera.elapsed ?? cursor)
  const clocks = p.observedAt?.(cursor)
  const suffix: AllianceWorld = (t) => world(cursor + t)
  suffix.robots = world.robots
  // A field switch cannot rewrite an issued command. The next delivery
  // adopts the new agreement. Do not apply a different lineup's visits
  // to this board, or manufacture a pickup from a disabled interval.
  function played(board?: Match) {
    const active = board?.copy() ?? new Match()
    active.agreement = p.agreement
    active.recordTeammates(p, cursor)
    return active
  }
  const activeTargets = targets && targets !== 'pickup' ? played(targets) : targets
  if (world.alliance && sameAgreement(world.alliance.agreement, p.agreement))
    suffix.alliance = {
      roster: world.alliance.roster,
      agreement: p.agreement,
      board: played(world.alliance.board ?? (targets === 'pickup' ? undefined : targets)),
    }
  const run = checkRoute(
    base,
    suffix,
    0,
    assist,
    undefined,
    {
      camera,
      peers: prior?.peers ?? [],
      allies: suffix.alliance && prior?.allies,
      own,
      lead:
        clocks?.drive !== undefined && clocks?.arm !== undefined
          ? clocks.drive - clocks.arm
          : undefined,
      field: memory?.field,
    },
    activeTargets,
  )
  const cut = previous?.sample(cursor)
  const prefix: Plan = {
    ...p,
    teammateScores: p.teammateScores?.filter((event) => event.time <= cursor),
    total: cursor,
    phases: p.phases
      .filter((s) => s.start < cursor)
      .map((s) => ({ ...s, end: Math.min(cursor, s.end) })),
  }
  const [first] = run.stages
  // Hits belong to the robots of their own recording.
  const past = !sameRecording &&
    previous && {
      first: undefined,
      last: undefined,
      sample(t: number) {
        const frame = previous.sample(t)
        return frame && { ...frame, last: undefined }
      },
    }
  const response = previous && cut ? { ...previous, ...past, news: undefined } : first.response
  const result = playback([
    { start: 0, plan: prefix, command: p, response },
    ...run.stages.map((s) => ({ ...s, start: cursor + s.start })),
  ])
  // Preserve the measured tape for earlier scrubs, including older
  // switches. A collision on a different recording must not appear as
  // the last hit of a robot in the new lineup.
  const next = result.impacts
  if (previous && !sameRecording)
    result.impacts = {
      ...next,
      sample: (t) => (t < cursor ? previous : next).sample(t),
      clock: (t) => (t < cursor ? previous : next).clock(t),
      offsetAt: (t) => (t < cursor ? previous : next).offsetAt(t),
    }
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
