import type { Forecast } from './avoidance'
import { observedDrive, restoreContact, type ContactData, type Continuation } from './contacts'
import { endBase, idOf, nodeInfo, type Match } from './match'
import { Scoring, scoreOptions, scoreRequest } from './scoring'
import { framePeriod, latency } from './perception'
import { alternateAim } from './variation'
import { measuredBrake } from './braking'
import { brakeTail, plan, withdrawFrom, type Plan, type Phase, type Request } from './motion'
import {
  reactToThrow,
  restoreThrow,
  trackCube,
  type ThrowRecord,
  type ThrowHistory,
} from './throwTraffic'

type Response = ReturnType<typeof observedDrive>
export type Stage = { start: number; command: Plan; plan: Plan; response: Response }
export type Run = { plan: Plan; impacts: Response; stages: Stage[] }
export type Recording<T = ContactData> = {
  contact?: T
  reaction?: ThrowRecord
  target?: number
  lanes?: Request['lanes']
  next?: Plan['prepared']
  tracking?: boolean
}

function resumePickup(p: Plan, change: ReturnType<typeof restoreThrow>, item: Recording) {
  if (change.request.deflection?.lost) item.tracking = true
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

// Join the measured attempts on a single scrub clock. A shove can change
// the visible cube immediately. Its new target can only become a command
// once a later exposure has made that displacement observable.
export function playback(stages: Stage[]): Run {
  const end = stages.at(-1)!
  if (stages.length === 1) return { plan: end.plan, impacts: end.response, stages }
  const first = stages[0].plan
  const feed = stages.find((s) => s.plan.feedStart <= s.plan.total) ?? end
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
        p.drop,
        p.intakeStart,
        p.deploy,
        p.free,
        p.settled,
        p.stowed,
        p.total,
        ...p.phases.map((ph) => ph.start),
      ].map((t) => [t + start, t]),
    )
  const events = new Map(stages.map((s) => [s, eventTimes(s)]))
  const local = (s: Stage, t: number) => events.get(s)!.get(t) ?? t - s.start
  const capture = pickup.plan.capture
  const combined: Plan = {
    ...p,
    initial: first.initial,
    phases,
    req: { ...first.req, deflection: pickup.plan.req.deflection },
    incoming: pickup.plan.incoming,
    pick: pickup.plan.pick,
    total: start + p.total,
    feedStart: feed.start + feed.plan.feedStart,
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
      drop: capture.drop + pickup.start,
      impact: capture.impact + pickup.start,
      settled: capture.settled + pickup.start,
      at: (t) => capture.at(t - pickup.start),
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
    observedAt(t) {
      const s = active(t)
      return (
        s.plan.observedAt?.(local(s, t)) ?? {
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

// Run a single attempt in time order. Only an Auto assignment supplies
// open nodes. A driver-selected destination stays fixed.
export function checkRoute(
  p: Plan,
  worldAt: Forecast,
  cursor = 0,
  assist = true,
  sink?: (recording: Recording[]) => void,
  initial?: Continuation,
  board?: Match,
): Run {
  const recording: Recording[] = []
  const stages: Stage[] = []
  const floorCube = p.c.source === 'floor' && p.c.piece === 'cube' && p.req.mode !== 'score'
  let history: ThrowHistory | undefined =
    (p.incoming || floorCube) && p.feedStart <= 0 && initial?.cube
      ? { ...initial.cube, at: () => [] }
      : undefined
  let switches = 0
  let command = p,
    elapsed = 0
  for (;;) {
    const start = elapsed
    const world: Forecast = (t) => worldAt(start + t)
    const item: Recording = {}
    // A second collision during camera latency already guarantees a new
    // exposure. Integrate just this interval, keeping the intended path
    // intact for the controller and route ribbon.
    const until = history?.pending ? framePeriod + latency : Infinity
    const scoring =
      assist && board && switches < 2 && !command.req.roundTrip && command.req.mode !== 'pickup'
        ? new Scoring(board, switches > 0)
        : undefined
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
    )
    const run = response?.plan ?? command
    const peers: Forecast = (t) => {
      const frame = response?.sample(t)
      return frame ? [...frame.peers, frame.own] : world(t)
    }
    const change = reactToThrow(run, peers, history)
    recording.push(item)
    if (!change) {
      stages.push({ start, command, plan: run, response })
      if (scoring?.chosen && response) {
        item.target = idOf(scoring.chosen.c)
        item.lanes = scoring.chosen.req.lanes
        item.next = scoring.chosen.prepared
        elapsed += run.total
        initial = { ...run.historyAt!(run.total)!, own: response.sample(run.total)!.own }
        command = scoring.chosen
        history = undefined
        cursor = 0
        // After choosing a new route, allow only a short step across
        // the grid face if that approach also becomes blocked.
        switches++
        continue
      }
      break
    }
    const cut = change.record.time
    if (item.contact && response) {
      // The next tick interpolates pose at the exposure. It cannot
      // contribute a later decision, impact, or error to this stage.
      const data = item.contact
      const count = Math.ceil((cut - data.start) * 180) + 1
      item.contact = {
        ...data,
        frames: data.frames.slice(0, count),
        times: data.times.slice(0, count),
        changes: data.changes?.filter((c) => c.time <= cut),
        intents: data.intents?.filter((i) => i.time <= cut),
        strikes: data.strikes?.filter((hit) => hit.time <= cut),
        last: response.sample(cut)?.last,
        maxOffset: response.offsetAt(cut),
        unaligned: Infinity,
      }
      response = restoreContact(command, item.contact)
    }
    item.reaction = change.record
    const kept = response?.plan ?? command
    const observed = restoreThrow(kept, item.reaction)
    stages.push({ start, command, plan: observed.interrupted, response })
    elapsed += cut
    history = change.history
    initial = kept.historyAt?.(cut)
    command = resumePickup(kept, observed, item)
    cursor = 0
  }
  sink?.(recording)
  return playback(stages)
}

// Replay the exact commands chosen by the worker. No traffic recording
// or sensor input is available to this reconstruction.
export function restoreRun(p: Plan, recording: Recording[]): Run {
  const stages: Stage[] = []
  let command = p,
    start = 0
  for (const item of recording) {
    const response = item.contact && restoreContact(command, item.contact)
    const run = response?.plan ?? command
    const change = item.reaction && restoreThrow(run, item.reaction)
    stages.push({ start, command, plan: change?.interrupted ?? run, response })
    if (item.target !== undefined) {
      start += run.total
      command = plan(
        { ...run.c, ...nodeInfo(item.target) },
        { ...scoreRequest(run), lanes: item.lanes },
        item.next,
      )
      continue
    }
    if (!change) break
    start += change.record.time
    command = resumePickup(run, change, item)
  }
  return playback(stages)
}

// An unreachable or out-of-field throw cannot grant a grip. Keep the
// assignment and the seed of the next delivery intact. Only after the
// failed attempt ends can the player feed a different cube.
export function retryThrow(p: Plan) {
  if (!p.lostThrow || p.sample(p.total).held) throw Error('The current throw is still in play.')
  const request: Request = {
    mode: p.req.mode,
    ...endBase(p),
    brake: measuredBrake(p, p.total, false),
    exitSpeed: p.req.exitSpeed,
  }
  // A shove during braking can leave a previously blocked face accessible.
  if (p.req.deflection && !p.req.deflection.lost) {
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
  const seed = p.req.throwSeed ?? p.c.seed ?? 0
  for (let i = 0; i < 6; i++) {
    try {
      return plan(p.c, { ...request, throwSeed: alternateAim(seed, i) })
    } catch {
      /* Keep the current assignment and try another reachable feed. */
    }
  }
  return plan({ ...p.c, source: 'high', resumeChute: true }, request)
}

export function rejoin(p: Plan, board?: Match) {
  const end = p.sample(p.total)
  const x = end.q[3],
    z = end.q[4],
    yaw = end.yaw
  const before = p.sample(p.total - 0.01)
  const brake =
    withdrawFrom(end.q, yaw, p.c, end.held) ??
    brakeTail(p.c, x, z, yaw, (x - before.q[3]) * 100, (z - before.q[4]) * 100, end.held)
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
  if (board && !end.held && !released && !p.c.loose && req.mode === 'cycle')
    return board.auto(p.c, { x, z, yaw }, brake) ?? plan(p.c, req)
  if (board && end.held) {
    const view = p.estimateAt?.(p.total) ?? { time: 0, tracks: [], predict: () => [] }
    const own = { x, z, yaw, vx: (x - before.q[3]) * 100, vz: (z - before.q[4]) * 100 }
    for (const { id } of scoreOptions(board, p, own, view)) {
      if (id === idOf(p.c)) continue
      try {
        return plan({ ...p.c, ...nodeInfo(id) }, req)
      } catch {
        /* Try the next compatible node. */
      }
    }
  }
  return plan(p.c, req)
}
