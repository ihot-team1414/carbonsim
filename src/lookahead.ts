import { restoreContact } from './contacts'
import * as Inline from './trafficWorker.ts?worker&inline'
import { unpackContact, type Job, type Reply, type Result } from './trafficWorker'
import { resumeSource } from './recovery'
import type { checkRoute } from './rejoin'
import { replayDetours } from './avoidance'
import { departure, endBase, idOf, type Match } from './match'
import { plan, type Plan } from './motion'
import { pathGap, yieldBrake, type Traffic } from './traffic'

type Ready = { plan: Plan; checked?: ReturnType<typeof checkRoute> }
type Pending = { handoff: number; cycle: Plan; traffic: Traffic; job: Job; ready?: Ready }

// During the approach the current node is reserved. At launch it may
// already be recorded, or still be part of the outgoing piece's flight.
function sameBoard(job: Job, match: Match, cycle?: Plan) {
  const reserve = cycle?.flight.scored && !match.scores.has(idOf(cycle.c))
  if (job.scores.size !== match.scores.size + (reserve ? 1 : 0)) return false
  for (const id of match.scores.keys()) if (!job.scores.has(id)) return false
  return true
}

function restore({ cycle, traffic, job, handoff }: Pending, result: Result): Ready | undefined {
  if (!Number.isFinite(result.gap) || job.scores.has(idOf(result.config))) return
  let brake = departure(cycle, handoff)
  if (result.yieldEnd !== undefined) {
    const { q, yaw } = cycle.sample(handoff)
    brake = yieldBrake(brake, q, yaw, result.yieldEnd)
  }
  const predict = (t: number) => traffic.replay.at(job.epoch + t)
  const p = plan(
    result.config,
    {
      mode: 'cycle',
      ...job.base,
      brake,
      lanes: result.lanes,
      predict,
      coordinate: replayDetours(predict, result.routes),
    },
    result.prepared,
  )
  if (p.total !== result.total || p.settled !== result.settled) return
  const gap = pathGap(p, traffic.replay.at, job.epoch).min
  if (Math.abs(gap - result.gap) >= 1e-8) return
  if (result.contact === undefined || p.prepared.key !== result.prepared.key) return { plan: p }
  const impacts = result.contact ? restoreContact(p, unpackContact(result.contact)) : undefined
  return { plan: p, checked: { plan: impacts?.plan ?? p, impacts } }
}

export class Lookahead {
  private worker?: Worker
  private pending?: Pending
  private accepted?: Ready & { traffic: Traffic; epoch: number }
  private running = false
  private serial = 0
  private disabled = false

  constructor(private create = () => new Inline.default()) {}

  clear() {
    // An obsolete, long-running search must not queue ahead of a new lap.
    if (this.running) {
      this.worker?.terminate()
      this.worker = undefined
      this.running = false
    }
    this.pending = undefined
    this.accepted = undefined
  }

  prefetch(cycle: Plan, traffic: Traffic, match: Match, handoff = cycle.settled) {
    if (
      this.pending?.cycle === cycle &&
      this.pending.traffic === traffic &&
      this.pending.handoff === handoff &&
      this.pending.job.epoch === traffic.timeAt(handoff) &&
      sameBoard(this.pending.job, match, cycle)
    )
      return
    this.clear()
    if (
      this.disabled ||
      !traffic.enabled ||
      !Number.isFinite(cycle.settled) ||
      match.scores.size >= 26
    )
      return
    const projected = match.projected(cycle)
    const job: Job = {
      id: ++this.serial,
      config: resumeSource(cycle.c),
      base: endBase(cycle),
      retract: departure(cycle, handoff)?.phase.end,
      scores: projected.scores,
      recording: traffic.replay.match.match,
      replace: traffic.replay.replace,
      epoch: traffic.timeAt(handoff),
    }
    this.pending = { cycle, traffic, job, handoff }
    try {
      if (!this.worker) {
        const worker = (this.worker = this.create())
        worker.onmessage = ({ data }: MessageEvent<Reply>) => {
          const pending = this.pending
          if (!this.running || !pending || data.id !== pending.job.id) return
          this.running = false
          if (!data.result || pending.job.epoch !== pending.traffic.timeAt(pending.handoff)) return
          try {
            pending.ready = restore(pending, data.result)
          } catch {
            /* Use the synchronous fallback. */
          }
        }
        worker.onerror = worker.onmessageerror = () => {
          if (this.worker === worker) this.disable()
        }
      }
      this.running = true
      this.worker.postMessage(job)
    } catch {
      this.disable()
    }
  }

  private disable() {
    this.disabled = true
    this.running = false
    this.worker?.terminate()
    this.worker = undefined
    this.clear()
  }

  take(cycle: Plan, traffic: Traffic, match: Match) {
    const pending = this.pending
    if (!pending || pending.cycle !== cycle || pending.traffic !== traffic) return
    this.clear()
    const { ready, job } = pending
    if (!ready || job.epoch !== traffic.now || job.epoch !== traffic.timeAt(pending.handoff)) return
    if (!sameBoard(job, match)) return
    traffic.startPrepared()
    this.accepted = { ...ready, traffic, epoch: job.epoch }
    return ready.plan
  }

  // Only the newly adopted, unmodified route owns this collision clock.
  // A redirect, a different recording or a later seek needs a fresh check.
  checked(plan: Plan, traffic: Traffic) {
    const accepted = this.accepted
    if (!accepted || accepted.plan !== plan || accepted.traffic !== traffic) return
    this.accepted = undefined
    if (accepted.epoch !== traffic.now || accepted.epoch !== traffic.timeAt(0)) return
    return accepted.checked
  }
}
