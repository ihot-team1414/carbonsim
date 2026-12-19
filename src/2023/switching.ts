import type { AllianceWorld } from './alliance'
import type { Body } from './bumperContact'
import { timedThrow, type Phase, type Plan } from './motion'
import { Match, sameAgreement, type AutoTargets } from './match'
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
  // A player's cue is on the simulation clock, even if the previous
  // recording held the chassis before release. Keep just the time left.
  const timed = timedThrow(base) && Number.isFinite(base.feedStart)
  // The nominal command keeps the agreed cue until the camera confirms
  // another clock. The player's actual release travels in physical history.
  const cue = p.queuedAt ?? p.withheld?.cue ?? p.feedStart
  const searching = base.lostThrow && base.feedStart === Infinity
  const feedStart = searching ? Infinity : timed
    ? ((p.sightedAt ?? Infinity) <= cursor ? p.feedStart : cue) - cursor
    : event(p.feedStart, base.feedStart)
  const slideStart = base.unclaimed && feedStart <= 0 && cursor < p.grab
    ? (base.slideStart ?? base.feedStart) - from
    : undefined
  const release = base.incoming && feedStart <= 0
  const capture = base.capture
  const brake = base.req.brake
  const original = (t: number) => offsets.get(t) ?? t + from
  const cargoTime = (t: number) =>
    (release || timed) && original(t) < base.intakeStart
      ? Math.min(base.intakeStart, t - feedStart + base.feedStart)
      : original(t)
  return {
    ...base,
    withheld: undefined,
    queuedAt: undefined,
    agreement: p.agreement,
    teammateScores: undefined,
    alliesAt: undefined,
    phases,
    req: {
      ...base.req,
      signal: timed && !release ? feedStart : base.req.signal,
      throwElapsed: release ? -feedStart : undefined,
      brake: brake && brake.phase.end > from ? { ...brake, phase: shift(brake.phase) } : undefined,
    },
    feedStart,
    slideStart,
    initial: p.sample(cursor).q,
    intakeStart: slideStart === undefined ? event(p.intakeStart, base.intakeStart) : base.intakeStart - from,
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
      contact: event(p.capture?.contact ?? Infinity, capture.contact),
      drop: capture.drop - from,
      impact: capture.impact - from,
      settled: capture.settled - from,
      at: (t, q, yaw, touch) => capture.at(cargoTime(t), q, yaw, touch === undefined ? undefined : touch + from),
    },
    sample(t) {
      // The dynamics stencil also needs the incoming joint velocity at
      // the cut. Clamping a lookback to the first pose invents a stop.
      const arm = t < 0 ? original(t) : Math.max(progress, original(t))
      const s = base.sample(arm)
      s.phase = phases[rest.indexOf(s.phase)] ?? phases[0]
      if (cargoTime(t) !== arm) {
        const { cargo, bank, roll, face, cargoYaw, rollerAngle } = base.sample(cargoTime(t))
        Object.assign(s, { cargo, bank, roll, face, cargoYaw, rollerAngle })
      }
      return s
    },
    forces: (t) => base.forces(original(t)),
  }
}

function measured(p: Plan, t: number, twist = p.observedAt?.(t, true).twist): Body {
  // Restored plans retain the measured twist even without a separate
  // contact tape. Estimate it only for paths without that reading.
  const h = Math.min(t, 0.001)
  const s = p.sample(t),
    a = p.sample(t - h)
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
  const base = remaining(p, cursor, replacement)
  const memory = p.historyAt?.(cursor)
  const prior = sameRecording ? memory : undefined
  const own = previous?.sample(cursor)?.own ?? measured(p, cursor)
  // Replacing the lineup discards peer identities, not the camera phase.
  const camera = prior?.camera ?? new Perception(p.c.seed).memory(memory?.camera.elapsed ?? cursor)
  const clocks = p.observedAt?.(cursor)
  const previousArm = base.slideStart !== undefined ? p.observedAt?.(cursor - 1 / 180)?.arm : undefined
  const suffix: AllianceWorld = (t) => world(cursor + t)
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
  // Only the collision solver may replay earlier impulses. A measured
  // pocket starts partway through a flight, so it cannot be regenerated
  // from the release seed even if there are earlier bumper samples.
  const flight = base.req.deflection
  const origin = p.feedStart
  const cube = pendingThrow(p, cursor)
  const past = (t: number) => {
    if (t >= cursor) return
    const frame = previous?.sample(t)
    if (frame || !sameRecording || cube?.recheckAt === undefined) return frame
    // A restored stage can still supply the measured world when the
    // caller has no separate contact tape. Never sample past the cut.
    const twist = p.observedAt?.(t, true).twist
    const peers = twist && p.historyAt?.(t)?.peers
    if (peers) return { own: measured(p, t, twist), peers }
  }
  const replay = flight && origin >= 0 && cursor < p.grab && past(origin) &&
    flight.data[2 + 2 * flight.hits.length] === 0 &&
    flight.hits.every((hit) => past(origin + hit.time))
  // Continue an uninterrupted push from its real origin. Replaying a
  // measured restart from the release seed would erase the earlier edit.
  if (sameRecording && replay && cube?.recheckAt !== undefined) cube.pocket = memory?.cube?.pocket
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
      armRate: previousArm === undefined || clocks?.arm === undefined ? undefined : (clocks.arm - previousArm) * 180,
      lead:
        clocks?.drive !== undefined && clocks?.arm !== undefined
          ? clocks.drive - clocks.arm
          : undefined,
      cube,
    },
    activeTargets,
    replay ? (age) => {
      const frame = past(origin + age)
      return frame ? [...frame.peers, frame.own] : []
    } : undefined,
  )
  const prefix: Plan = {
    ...p,
    teammateScores: p.teammateScores?.filter((event) => event.time <= cursor),
    total: cursor,
    phases: p.phases
      .filter((s) => s.start < cursor)
      .map((s) => ({ ...s, end: Math.min(cursor, s.end) })),
  }
  const result = playback([
    { start: 0, plan: prefix, command: p, response: sameRecording ? previous : undefined },
    ...run.stages.map((s) => ({ ...s, start: cursor + s.start })),
  ], p.historyAt?.(0)?.cube?.ready)
  // Preserve the measured tape for earlier scrubs, including older
  // switches. A collision on a different recording must not appear as
  // the last hit of a robot in the new lineup.
  const next = result.impacts
  if (previous && next && !sameRecording)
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
