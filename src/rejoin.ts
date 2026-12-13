import type { Forecast } from './avoidance'
import { observedDrive, restoreContact, type ContactData, type Continuation } from './contacts'
import { endBase, idOf, type Match } from './match'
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
      !/(clear|obstruct|room to turn|clearance|approach)/i.test(error.message)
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
  const events = new Map(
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
  const local = (s: Stage, t: number) => (s === end ? (events.get(t) ?? t - s.start) : t - s.start)
  const capture = p.capture
  const combined: Plan = {
    ...p,
    initial: first.initial,
    phases,
    req: { ...first.req, deflection: p.req.deflection },
    total: start + p.total,
    feedStart: feed.start + feed.plan.feedStart,
    grab: start + p.grab,
    intakeStart: start + p.intakeStart,
    driveStart: start + p.driveStart,
    deploy: start + p.deploy,
    drop: start + p.drop,
    free: start + p.free,
    settled: start + p.settled,
    stowed: start + p.stowed,
    capture: capture && {
      ...capture,
      drop: capture.drop + start,
      impact: capture.impact + start,
      settled: capture.settled + start,
      at: (t) => capture.at(t - start),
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
    estimateAt(t) {
      const s = active(t)
      return s.plan.estimateAt?.(local(s, t))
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

// Run a single attempt in time order. A later bump is never a reason to
// swap the original assignment, delay a past release or change a driven turn.
export function checkRoute(
  p: Plan,
  worldAt: Forecast,
  cursor = 0,
  assist = true,
  sink?: (recording: Recording[]) => void,
  initial?: Continuation,
): Run {
  const recording: Recording[] = []
  const stages: Stage[] = []
  let history: ThrowHistory | undefined =
    p.incoming && p.feedStart <= 0 && initial?.cube ? { ...initial.cube, at: () => [] } : undefined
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
  const seed = p.req.throwSeed ?? p.c.seed!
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
    const candidates = board.choices(p.c, { x, z, yaw }, false)
    for (const { config } of candidates) {
      if (idOf(config) === idOf(p.c)) continue
      try {
        return plan(config, req)
      } catch {
        /* Try the next compatible node. */
      }
    }
  }
  return plan(p.c, req)
}
