import type { Forecast } from './avoidance'
import type { AllianceWorld } from './alliance'
import { issuedTicks, observedDrive, restoreContact, type ContactData, type Continuation } from './contacts'
import { endBase, idOf, nodeInfo, sameAgreement, type AutoTargets, Match } from './match'
import { Loading, pickupRequest } from './loading'
import { Scoring, scoreOptions, scoreRequest } from './scoring'
import { decisionPeriod, framePeriod, latency, Perception } from './perception'
import { delayedRelease, localExposure, playerRelease, reloadInterval, seesPass } from './playerRelease'
import { replacementCube } from './recovery'
import { measuredBrake } from './braking'
import { brakeTail, extent, plan, thrown, withdrawFrom, type Plan, type Phase, type Request } from './motion'
import { fieldClear } from './navigation'
import {
  reactToThrow,
  restoreThrow,
  trackCube,
  trackMiss,
  type ThrowRecord,
  type ThrowHistory,
} from './throwTraffic'

type Response = ReturnType<typeof observedDrive>
export type Stage = { start: number; command: Plan; plan: Plan; response: Response }
export type Run = { plan: Plan; impacts: Response; stages: Stage[] }
export type Recording<T = ContactData> = {
  contact?: T
  empty?: { from: number; camera: Continuation['camera']; ready?: number }
  reaction?: ThrowRecord
  release?: number
  sightedAt?: number
  target?: number
  pickup?: Plan['c']
  throwSeed?: number
  parked?: Request['parked']
  lanes?: Request['lanes']
  next?: Plan['prepared']
  tracking?: boolean
  abandoned?: boolean
}

// With no contacts or steering changes the drive stays on its exact
// analytic path. Keep the issued clock and camera even on that shortcut.
function clearField(p: Plan, empty?: Recording['empty']): Plan {
  if (!empty) return p
  const { from, camera } = empty
  return {
    ...p,
    observedAt(t) {
      return { plan: p, elapsed: t, arm: t, drive: t, printed: p.printFrame }
    },
    estimateAt(t) {
      if (t < from) return
      const tick = Math.floor((t - from) / decisionPeriod + 1e-9)
      return new Perception(p.c.seed, camera).snapshot(from + tick * decisionPeriod)
    },
    historyAt(t) {
      if (t < from) return
      const sensor = new Perception(p.c.seed, camera)
      const end = Math.floor((t - from) * 180 + 1e-9)
      // A blank camera tick still counts as captured across an edit.
      const { q, yaw } = p.sample(t)
      const view = { own: { x: q[3], z: q[4], yaw }, peers: [] }
      for (let i = Math.max(0, end - 155); i <= end; i++) sensor.record(from + i / 180, view)
      return { camera: sensor.memory(t), peers: [] }
    },
  }
}

// An occupied grip or a pinned cube ends the attempt empty. The original
// body still belongs to the executed throw, including during a replay.
function abandon(p: Plan): Plan {
  return {
    ...p,
    lostThrow: true,
    missed: false,
    grab: Infinity,
    driveStart: Infinity,
    deploy: Infinity,
    drop: Infinity,
    free: Infinity,
    settled: Infinity,
    stowed: Infinity,
    capture: undefined,
    flight: { ...p.flight, scored: false },
  }
}

function resumePickup(p: Plan, change: ReturnType<typeof restoreThrow>, item: Recording) {
  if (change.record.withheld !== undefined || change.record.missing || change.request.deflection?.lost)
    item.tracking = true
  if (item.tracking) return change.resume(trackCube(p, change.request))
  try {
    const next = plan(p.c, change.request, item.next)
    item.next = next.prepared
    return change.resume(next)
  } catch (error) {
    if (
      item.next ||
      !(error instanceof Error) ||
      !/(clear|obstruct|room to turn|divider blocks|approach)/i.test(error.message)
    )
      throw error
    item.tracking = true
    return change.resume(trackCube(p, change.request))
  }
}

// Only the final, stationary part of an empty withdrawal can be held.
// Keep the brake and the already issued arm motion on their own clocks.
function trackingThrough(p: Plan, time: number): Plan {
  const last = p.phases.at(-1)
  if (!p.lostThrow || time <= p.total || last?.name !== 'Tracking') return p
  const track = { ...last, end: time }
  return {
    ...p,
    total: time,
    phases: [...p.phases.slice(0, -1), track],
    sample(t) {
      const s = p.sample(t)
      return t < track.start ? s : { ...s, phase: track }
    },
  }
}

// Join the measured attempts on a single scrub clock. A shove can change
// the visible cube immediately. Its new target can only become a command
// once a later exposure has made that displacement observable.
export function playback(stages: Stage[], ready?: number): Run {
  const run = joined(stages)
  const p = run.plan, history = p.historyAt
  if (!history) return run
  // Keep the player's cooldown with the physical tape. The next issued
  // request and the driver's retry estimate cannot consult this clock.
  // A loaded score or another source can inherit a deadline, never start one.
  const release = p.incoming && thrown(p.c) ? p.feedStart : Infinity
  const cue = p.queuedAt ?? p.withheld?.cue ?? release
  const due = Number.isFinite(release) ? release + reloadInterval(p) : Infinity
  const plan: Plan = {
    ...p,
    historyAt(t) {
      const memory = history(t)
      if (!memory) return
      const next = t >= release ? due : ready
      if (next === undefined || (next <= t && !(t < release && t < p.total && next > cue)))
        return memory
      return { ...memory, cube: { knownHits: 0, pending: false, ...memory.cube, ready: next - t } }
    },
  }
  return { ...run, plan, impacts: run.impacts && { ...run.impacts, plan } }
}

function joined(stages: Stage[]): Run {
  const end = stages.at(-1)!
  if (stages.length === 1) return { plan: end.plan, impacts: end.response, stages }
  const first = stages[0].plan
  const hold = stages.find((s) => s.plan.withheld && s.plan.withheld.time <= s.plan.total)
  const feed = stages.find((s) => s.plan.feedStart <= s.plan.total) ?? end
  const sighting = stages.find((s) => s.plan.sightedAt !== undefined && s.plan.sightedAt <= s.plan.total)
  const image = stages.findLast((s) => s.plan.passNotice && s.plan.passNotice.time <= s.plan.total)
  // A change of scoring node starts with a loaded arm. Keep the real
  // pickup, including its capture and any earlier cube deflections.
  const pickup = stages.find((s) => s.plan.grab <= s.plan.total) ?? end
  const { plan: p, start } = end
  const phases: Phase[] = []
  for (const stage of stages) {
    const shift = stage.start
    for (const ph of stage.plan.phases)
      phases.push({
        ...ph,
        start: shift + ph.start,
        end: shift + ph.end,
        approach: ph.approach && { ...ph.approach, stop: shift + ph.approach.stop },
        at: (t) => ph.at(t - shift),
        yaw: (t) => ph.yaw(t - shift),
        speed: (t) => ph.speed(t - shift),
      })
  }
  const active = (t: number) => stages.findLast((s) => s.start <= t) ?? stages[0]
  // Subtracting a long approach from an exact grip timestamp can round
  // one ulp below it. Preserve the right-hand state of every handoff.
  const eventTimes = ({ plan: p, start }: Stage) =>
    new Map(
      [
        p.grab,
        p.capture?.contact ?? Infinity,
        p.drop,
        p.intakeStart,
        p.deploy,
        p.free,
        p.settled,
        p.stowed,
        p.total,
        ...(p.teammateScores?.map((s) => s.time) ?? []),
        ...p.phases.map((ph) => ph.start),
      ].map((t) => [t + start, t]),
    )
  const events = new Map(stages.map((s) => [s, eventTimes(s)]))
  const local = (s: Stage, t: number) => events.get(s)!.get(t) ?? t - s.start
  const capture = pickup.plan.capture
  const combined: Plan = {
    ...p,
    teammateScores: stages.some((s) => s.plan.teammateScores)
      ? stages.flatMap(({ start, plan }) =>
          (plan.teammateScores ?? [])
            .filter((e) => e.time <= plan.total)
            .map(({ time, placement }) => ({ time: start + time, placement })),
        )
      : undefined,
    alliesAt(t) {
      const s = active(t)
      return s.plan.alliesAt?.(local(s, t))
    },
    initial: first.initial,
    phases,
    req: {
      ...first.req,
      throwSeed: pickup.plan.req.throwSeed,
      deflection: pickup.plan.req.deflection,
    },
    incoming: pickup.plan.incoming,
    pick: pickup.plan.pick,
    total: start + p.total,
    feedStart: feed.start + feed.plan.feedStart,
    queuedAt: feed.plan.queuedAt === undefined ? undefined : feed.start + feed.plan.queuedAt,
    sightedAt: sighting && sighting.start + sighting.plan.sightedAt!,
    passNotice: image && {
      ...image.plan.passNotice!, time: image.start + image.plan.passNotice!.time,
    },
    withheld: hold && {
      cue: hold.start + hold.plan.withheld!.cue,
      time: hold.start + hold.plan.withheld!.time,
    },
    grab: pickup.start + pickup.plan.grab,
    intakeStart: pickup.start + pickup.plan.intakeStart,
    driveStart: pickup.start + pickup.plan.driveStart,
    deploy: start + p.deploy,
    drop: start + p.drop,
    free: start + p.free,
    settled: start + p.settled,
    stowed: start + p.stowed,
    capture: capture && {
      ...capture,
      contact: capture.contact + pickup.start,
      drop: capture.drop + pickup.start,
      impact: capture.impact + pickup.start,
      settled: capture.settled + pickup.start,
      at: (t, q, yaw) => capture.at(local(pickup, t), q, yaw),
    },
    sample(t) {
      const s = active(t)
      const current = s.plan.sample(local(s, t))
      const phase = phases.find((ph) => t < ph.end) ?? phases.at(-1)!
      return { ...current, phase }
    },
    forces(t) {
      const s = active(t)
      return s.plan.forces(local(s, t))
    },
    observedAt(t, readTwist) {
      const s = active(t)
      return (
        s.plan.observedAt?.(local(s, t), readTwist, readTwist ? { start: s.start, time: t } : undefined) ?? {
          plan: s.command,
          elapsed: local(s, t),
          printed: s.plan.printFrame,
        }
      )
    },
    historyAt(t) {
      const s = active(t)
      return s.plan.historyAt?.(local(s, t))
    },
    estimateAt(t, smooth) {
      const s = active(t)
      return s.plan.estimateAt?.(local(s, t), smooth)
    },
  }
  const source = stages.findLast((s) => s.response)?.response
  const firstHit = stages.find((s) => s.response?.first && s.response.first.time <= s.plan.total)
  // A camera update can split an impact and its HUD readout across two
  // commands. Keep the last impact and peak error at each actual cut.
  type Hit = NonNullable<typeof source>['last']
  const history = new Map<Stage, { last: Hit; peak: number }>()
  let last: Hit,
    peak = 0
  for (const stage of stages) {
    history.set(stage, { last, peak })
    const { response, plan, start } = stage
    if (!response) continue
    const hit = response.sample(plan.total)?.last
    if (hit) last = { ...hit, time: hit.time + start }
    peak = Math.max(peak, response.offsetAt(plan.total))
  }
  const impacts = source && {
    ...source,
    plan: combined,
    clock(t: number) {
      const stage = active(t)
      const u = local(stage, t)
      return stage.start + (stage.response?.clock(u) ?? u)
    },
    aligned: end.response?.aligned ?? true,
    unaligned: start + (end.response?.unaligned ?? Infinity),
    maxOffset: peak,
    offsetAt(t: number) {
      const s = active(t)
      return Math.max(history.get(s)!.peak, s.response?.offsetAt(local(s, t)) ?? 0)
    },
    first: firstHit && {
      ...firstHit.response!.first!,
      time: firstHit.start + firstHit.response!.first!.time,
    },
    last,
    sample(t: number) {
      const s = active(t)
      const b = s.response?.sample(local(s, t))
      if (!b || !s.start) return b
      const last = b.last ? { ...b.last, time: b.last.time + s.start } : history.get(s)!.last
      return { ...b, last }
    },
  }
  return { plan: combined, impacts, stages }
}

function assigned(command: Plan, board?: Match): Plan {
  if (!board?.agreement) return command
  if (command.req.mode !== 'pickup' && !board.canScore(idOf(command.c)))
    throw Error('The selected column belongs to another robot.')
  return command.agreement === board.agreement ? command : { ...command, agreement: board.agreement }
}

// Run a single attempt in time order. Only an Auto assignment supplies
// open nodes. A driver-selected destination stays fixed.
export function checkRoute(
  p: Plan,
  worldAt: AllianceWorld,
  cursor = 0,
  assist = true,
  sink?: (recording: Recording[]) => void,
  initial?: Continuation,
  targets?: AutoTargets,
  prior?: Forecast,
): Run {
  const ready = initial?.cube?.ready
  let board = targets === 'pickup' ? undefined : targets
  if (board && !board.agreement && p.agreement) {
    board = board.copy()
    board.agreement = p.agreement
  }
  const field = worldAt.alliance
  const played = field && ((field.board ?? board)?.copy() ?? new Match())
  if (played) played.agreement = field?.agreement ?? played.agreement ?? p.agreement
  // A pinned delivery can outlive a field switch. Its column lock must
  // survive every subsequent revision even when scoring is switched off.
  const assignment = played ?? board ?? (p.agreement && new Match(p.agreement))
  const recording: Recording[] = []
  const stages: Stage[] = []
  const floorCube = p.c.source === 'floor' && p.c.piece === 'cube' && p.req.mode !== 'score'
  let history: ThrowHistory | undefined =
    (p.incoming || floorCube) && initial?.cube && (p.feedStart <= 0 || initial.cube.player?.searching)
      ? { ...initial.cube, at: prior }
      : undefined
  let switches = 0
  // Keep the player's private clock out of the driver's command.
  let command = p,
    elapsed = 0
  for (;;) {
    const start = elapsed
    command = assigned(command, assignment)
    const world: Forecast = (t) => worldAt(start + t)
    // A throw can interrupt a fully integrated trial. Only let the next
    // stage see the scores through that cut, never the discarded suffix.
    const previous = stages.at(-1)?.plan
    if (previous) played?.recordTeammates(previous, previous.total)
    const shared = field && { roster: field.roster, board: played!.copy() }
    const item: Recording = {}
    // A second collision during camera latency already guarantees a new
    // exposure. Integrate just this interval, keeping the intended path
    // intact for the controller and route ribbon.
    const player = history?.player
    const until = history?.pending && !thrown(command.c) ? framePeriod + latency : Infinity
    const scoring =
      assist && board && switches < 3 && !command.req.roundTrip && command.req.mode !== 'pickup'
        ? new Scoring((shared?.board ?? board).scoreboard(), switches)
        : undefined
    const canChange = !!targets && !command.req.deflection && command.req.throwElapsed === undefined &&
      command.req.mode === 'cycle' && !command.c.preferredPickup
    const watchPass = command.incoming && thrown(command.c) && !command.lostThrow
    const loading = assist && (canChange || watchPass) ? new Loading(canChange) : undefined
    let response = observedDrive(
      command,
      world,
      cursor,
      assist,
      (d) => {
        item.contact = d
      },
      initial,
      until,
      scoring,
      loading,
      shared,
    )
    if (!response && (initial || (command.incoming && thrown(command.c)))) {
      const camera = initial?.camera ?? new Perception(command.c.seed).memory(0)
      item.empty = { from: cursor, camera, ready: initial?.cube?.ready }
    }
    let run = response?.plan ?? clearField(command, item.empty)
    if (item.contact?.chuteMiss && response) {
      recording.push(item)
      stages.push({ start, command, plan: run, response })
      elapsed += run.total
      initial = { ...run.historyAt!(run.total)!, own: response.sample(run.total)!.own }
      command = trackMiss(run)
      cursor = 0
      continue
    }
    let extension: { command: Plan; response: Response; contact?: ContactData } | undefined
    const peers: Forecast = (t) => {
      const frame = (extension?.response ?? response)?.sample(t)
      return frame ? [...frame.peers, frame.own] : world(t)
    }
    const offer = player?.release === undefined ? playerRelease(
      command, run, peers, initial?.camera.elapsed ?? 0,
      player?.cue, history?.exposure && history.exposure.time - latency,
      // A pickup revision resets the command clock, not the player's reload.
      ready === undefined ? undefined : ready - start,
      history?.track?.tick,
    ) : undefined
    item.release = player?.release ?? offer?.release
    if (item.release !== undefined) {
      run = delayedRelease(run, item.release)
      if (response) response = { ...response, plan: run }
    }
    const physical = offer?.time === undefined ? run : { ...run, withheld: offer }
    const change = reactToThrow(physical, peers, history, (time) => {
      // Re-solve only a short Tracking stage when the image is due
      // after its stop. Clamping to the old final frame freezes all six
      // robots. Keep an extra interpolation sample without reading ahead.
      const held = trackingThrough(command, time)
      if (held === command) return run
      const through: Forecast = (t) => t <= time ? world(t) : world(time).map((b) => ({
        ...b, x: b.x + b.vx * (t - time), z: b.z + b.vz * (t - time),
      }))
      let contact: ContactData | undefined
      const measured = observedDrive(
        held, through, cursor, assist, (d) => { contact = d }, initial, time,
        undefined, undefined, field && { roster: field.roster, board: played!.copy() },
      )
      extension = { command: held, response: measured, contact }
      return measured?.plan ?? clearField(held, item.empty)
    })
    // Keep the earliest confirmation independently of later strikes.
    // A future diversion must not change which earlier edits were legal.
    if (thrown(run.c) && run.incoming && !run.lostThrow && offer?.time === undefined && Number.isFinite(run.feedStart)) {
      const from = Math.max(0, (run.queuedAt ?? run.feedStart) + 0.02)
      const seen = localExposure(run, peers, from, undefined, history?.track?.tick)
      const actual = change?.interrupted.req.deflection
      const flight = actual && actual.hits[0].time <= seen - run.feedStart ? actual : run.incoming
      item.sightedAt = history?.sightedAt
      if (item.sightedAt === undefined && seen + latency <= (change?.record.time ?? run.total) &&
          seesPass(run, peers, seen, flight)) item.sightedAt = seen + latency
      if (item.sightedAt !== undefined) run = { ...run, sightedAt: item.sightedAt }
    }
    recording.push(item)
    if (!change) {
      if (loading?.blocked) {
        item.abandoned = true
        const plan = abandon(run)
        stages.push({ start, command, plan, response: response && { ...response, plan } })
        break
      }
      stages.push({ start, command, plan: run, response })
      const chosen = loading?.chosen ?? scoring?.chosen
      if (chosen && response) {
        if (loading?.chosen) {
          item.pickup = chosen.c
          item.throwSeed = chosen.req.throwSeed
          item.parked = chosen.req.parked
        } else {
          item.target = idOf(chosen.c)
          item.parked = chosen.req.parked
          item.lanes = chosen.req.lanes
          // Subsequent corrections stay on the grid face. The last
          // one requires a sustained stall beside an open column.
          switches++
        }
        item.next = chosen.prepared
        elapsed += run.total
        initial = { ...run.historyAt!(run.total)!, own: response.sample(run.total)!.own }
        command = chosen
        history = undefined
        cursor = 0
        continue
      }
      break
    }
    if (extension) {
      command = extension.command
      response = extension.response
      item.contact = extension.contact
    }
    const cut = change.record.time
    if (item.contact && response) {
      // The next tick interpolates pose at the exposure. It cannot
      // contribute a later decision, impact, or error to this stage.
      const data = item.contact
      const count = Math.ceil((cut - data.start) * 180) + 1
      const issued = issuedTicks(data.start, cut)
      item.contact = {
        ...data,
        frames: data.frames.slice(0, count),
        wheelRequests: data.wheelRequests?.slice(0, 2 * issued),
        trackingErrors: data.trackingErrors?.slice(0, issued),
        times: data.times.slice(0, count),
        changes: data.changes?.filter((c) => c.time <= cut),
        intents: data.intents?.filter((i) => i.time <= cut),
        strikes: data.strikes?.filter((hit) => hit.time <= cut),
        teammateScores: data.teammateScores?.filter((event) => event.time <= cut),
        last: response.sample(cut)?.last,
        maxOffset: response.offsetAt(cut),
        unaligned: Infinity,
      }
      response = restoreContact(command, item.contact)
    }
    item.reaction = change.record
    let kept = delayedRelease(response?.plan ?? clearField(command, item.empty), item.release)
    if (item.sightedAt !== undefined) kept = { ...kept, sightedAt: item.sightedAt }
    const observed = restoreThrow(kept, item.reaction, undefined, history)
    if (item.reaction.searchEnd) {
      item.abandoned = true
      const plan = abandon(observed.interrupted)
      stages.push({ start, command, plan, response: response && { ...response, plan } })
      break
    }
    const next = resumePickup(kept, observed, item)
    // A bumper can tow an unreachable cube along the rail for seconds.
    // Keep a playable deflection, but release a pin instead of restarting
    // the same empty withdrawal on every incoming camera image.
    const flight = observed.request.deflection
    if (
      thrown(command.c) && next.lostThrow && flight && !flight.lost &&
      (command.lostThrow || flight.hits.at(-1)?.index === response?.sample(cut)?.peers.length)
    ) {
      item.abandoned = true
      const plan = abandon(observed.interrupted)
      stages.push({ start, command, plan, response: response && { ...response, plan } })
      break
    }
    stages.push({ start, command, plan: observed.interrupted, response })
    elapsed += cut
    history = change.history
    initial = kept.historyAt?.(cut)
    // A camera update starts at the measured pose and twist. A second
    // contact solve at zero elapsed time would apply the same shove twice.
    const own = response?.sample(cut)?.own
    if (initial && own) initial = { ...initial, own }
    command = next
    cursor = 0
  }
  sink?.(recording)
  return playback(stages, ready)
}

// Replay the exact commands chosen by the worker. No traffic recording
// or sensor input is available to this reconstruction.
export function restoreRun(p: Plan, recording: Recording[]): Run {
  const stages: Stage[] = []
  let history: ThrowHistory | undefined = recording[0]?.contact?.initial?.cube
  // The transfer unfreezes arrays. Keep one immutable agreement across
  // every diversion, even if a subsequent stage has no contact samples.
  const assignment = new Match(
    p.agreement ?? recording.find((r) => r.contact?.agreement)?.contact?.agreement,
  )
  let command = p,
    start = 0
  for (const item of recording) {
    if (item.contact?.agreement && !sameAgreement(assignment.agreement, item.contact.agreement))
      throw Error('Replay does not match the active column assignment.')
    command = assigned(command, assignment)
    if (item.reaction) command = trackingThrough(command, item.reaction.time)
    let response = item.contact && restoreContact(command, item.contact)
    let run = delayedRelease(response?.plan ?? clearField(command, item.empty), item.release)
    if (item.sightedAt !== undefined) run = { ...run, sightedAt: item.sightedAt }
    if (response && item.release !== undefined) response = { ...response, plan: run }
    const change = item.reaction && restoreThrow(run, item.reaction, undefined, history)
    history = change?.history
    if (item.abandoned) {
      const plan = abandon(change?.interrupted ?? run)
      stages.push({ start, command, plan, response: response && { ...response, plan } })
      break
    }
    stages.push({ start, command, plan: change?.interrupted ?? run, response })
    if (item.contact?.chuteMiss) {
      start += run.total
      command = trackMiss(run)
      continue
    }
    if (item.pickup) {
      start += run.total
      const request = pickupRequest(run)
      if (item.throwSeed !== undefined) request.throwSeed = item.throwSeed
      command = plan(item.pickup, { ...request, parked: item.parked }, item.next)
      continue
    }
    if (item.target !== undefined) {
      start += run.total
      command = plan(
        { ...run.c, ...nodeInfo(item.target) },
        { ...scoreRequest(run), lanes: item.lanes, parked: item.parked },
        item.next,
      )
      continue
    }
    if (!change) break
    start += change.record.time
    command = resumePickup(run, change, item)
  }
  return playback(stages, recording[0]?.contact?.initial?.cube?.ready ?? recording[0]?.empty?.ready)
}

// An unreachable or out-of-field throw cannot grant a grip. Keep the
// assignment and the seed of the next delivery intact. Only after the
// failed attempt ends can the player feed a different cube.
export function retryThrow(p: Plan) {
  const next = retryCube(p)
  if (p.agreement) next.agreement = p.agreement
  return next
}

function retryCube(p: Plan): Plan {
  if (!p.lostThrow || p.sample(p.total).held) throw Error('The current throw is still in play.')
  const request: Request = {
    mode: p.req.mode,
    ...endBase(p),
    brake: measuredBrake(p, p.total, false),
    exitSpeed: p.req.exitSpeed,
  }
  // A floor pickup can still gain a clear face during braking. For a
  // failed low pass, call for a new cube instead of chasing the old one.
  if (!thrown(p.c) && p.req.deflection && !p.req.deflection.lost) {
    try {
      return plan(p.c, {
        ...request,
        throwElapsed: p.total - p.feedStart,
        throwSeed: p.req.throwSeed,
        deflection: p.req.deflection,
      })
    } catch {
      /* No legal approach from the measured pose. */
    }
  }
  return replacementCube(p, request)
}

export function rejoin(p: Plan, board?: Match) {
  const end = p.sample(p.total)
  const x = end.q[3],
    z = end.q[4],
    yaw = end.yaw
  const before = p.sample(p.total - 0.01)
  const brake = !fieldClear(x, z, extent(yaw))
    ? measuredBrake(p, p.total, end.held)
    : (withdrawFrom(end.q, yaw, p.c, end.held) ??
      brakeTail(p.c, x, z, yaw, (x - before.q[3]) * 100, (z - before.q[4]) * 100, end.held))
  const released = !!p.incoming && !end.held && p.total >= p.feedStart
  const req: Request = {
    mode: end.held ? 'score' : p.req.mode,
    printFrame: end.held ? p.printFrame : undefined,
    x,
    z,
    yaw,
    brake,
    throwElapsed: released ? p.total - p.feedStart : undefined,
    throwSeed: released ? p.req.throwSeed : undefined,
    deflection: released ? p.req.deflection : undefined,
  }
  if (board && !end.held && !released && !p.c.loose && req.mode === 'cycle') {
    const next = board.auto(p.c, { x, z, yaw }, brake)
    if (next) return next
  }
  function retry(c: Plan['c']) {
    const next: Plan = plan(c, req)
    next.agreement = board ? board.agreement : p.agreement
    return next
  }
  if (board && end.held) {
    const view = p.estimateAt?.(p.total) ?? { time: 0, tracks: [], predict: () => [] }
    const own = { x, z, yaw, vx: (x - before.q[3]) * 100, vz: (z - before.q[4]) * 100 }
    for (const { id } of scoreOptions(board.scoreboard(), p, own, view)) {
      if (id === idOf(p.c)) continue
      try {
        return retry({ ...p.c, ...nodeInfo(id) })
      } catch {
        /* Try the next compatible node. */
      }
    }
  }
  const target = board?.agreement && req.mode !== 'pickup' ? board.next(p.c) : p.c
  if (!target) throw Error('No open node in 1414’s columns fits this piece.')
  return retry(target)
}
