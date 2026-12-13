import { restoreContact } from './contacts'
import { restoreDeflection } from './cubeThrow'
import * as Inline from './trafficWorker.ts?worker&inline'
import { unpackContact, type Job, type Reply, type Result } from './trafficWorker'
import { resumeSource } from './recovery'
import type { checkRoute } from './rejoin'
import { replayDetours } from './avoidance'
import { departure, endBase, idOf, launchTime, Match } from './match'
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
      throwSeed: result.throwSeed,
      throwElapsed: result.throwElapsed,
      deflection: result.deflection && restoreDeflection(result.deflection),
      lanes: result.lanes,
      predict,
      coordinate: replayDetours(predict, result.routes),
    },
    result.prepared,
  )
  if (p.total !== result.total || p.settled !== result.settled) return
  const gap = pathGap(p, traffic.replay.at, job.epoch).min
  if (Math.abs(gap - result.gap) >= 1e-8) return
  if (p.prepared.key !== result.prepared.key) return { plan: p }
  const impacts = result.contact ? restoreContact(p, unpackContact(result.contact)) : undefined
  return { plan: p, checked: { plan: impacts?.plan ?? p, impacts } }
}

export class Lookahead {
  private worker?: Worker
  private pending?: Pending
  private following?: Pending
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
    this.following = undefined
    this.accepted = undefined
  }

  prefetch(cycle: Plan, traffic: Traffic, match: Match, handoff = cycle.settled) {
    if (this.disabled) return
    const current = this.pending
    let epoch = traffic.timeAt(handoff)
    const continuing =
      current?.cycle === cycle &&
      current.traffic === traffic &&
      current.handoff === handoff &&
      current.job.epoch === epoch &&
      sameBoard(current.job, match, cycle)
    if (continuing) {
      // Only a playing lap can request one more search. Wait until halfway
      // and use the actual post-contact plan, including its delayed stow.
      const checked = current.ready?.checked
      const next = checked?.plan
      if (
        this.following ||
        !next?.c.seed ||
        checked?.impacts?.aligned === false ||
        !next.flight.scored ||
        next.missed ||
        current.job.scores.size >= 26 ||
        traffic.now < traffic.timeAt(handoff / 2) ||
        traffic.now >= epoch ||
        handoff !== launchTime(cycle)
      )
        return
      cycle = next
      handoff = launchTime(next)
      epoch += handoff
      match = new Match()
      match.scores = current.job.scores
    } else this.clear()
    if (!traffic.enabled || !Number.isFinite(cycle.settled) || match.scores.size >= 26) return
    const projected = match.projected(cycle)
    const brake = departure(cycle, handoff)
    const job: Job = {
      id: ++this.serial,
      config: resumeSource(cycle.c),
      base: endBase(cycle),
      retract: brake?.phase.end,
      retractFinal: brake?.final,
      scores: projected.scores,
      recording: traffic.replay.match.match,
      replace: traffic.replay.replace,
      epoch,
    }
    const task = { cycle, traffic, job, handoff }
    if (continuing) this.following = task
    else this.pending = task
    try {
      if (!this.worker) {
        const worker = (this.worker = this.create())
        worker.onmessage = ({ data }: MessageEvent<Reply>) => {
          const current = this.pending
          if (!this.running || !current) return
          const target = this.following ?? current
          if (data.id !== target.job.id) return
          this.running = false
          if (!data.result || current.job.epoch !== current.traffic.timeAt(current.handoff)) return
          try {
            target.ready = restore(target, data.result)
          } catch {
            /* Use the synchronous fallback. */
          }
        }
        worker.onerror = worker.onmessageerror = () => {
          if (this.worker === worker) this.workerFailed()
        }
      }
      this.running = true
      this.worker.postMessage(job)
    } catch {
      this.workerFailed()
    }
  }

  private workerFailed() {
    this.running = false
    this.worker?.terminate()
    this.worker = undefined
    // Leave a failed extra slot occupied until the checked departure.
    // The next immediate search can then start on a fresh worker.
    if (this.following) return
    this.disabled = true
    if (!this.pending?.ready) this.pending = undefined
  }

  take(cycle: Plan, traffic: Traffic, match: Match) {
    const pending = this.pending
    if (!pending || pending.cycle !== cycle || pending.traffic !== traffic) return
    const { ready, job } = pending
    if (
      !ready ||
      job.epoch !== traffic.now ||
      job.epoch !== traffic.timeAt(pending.handoff) ||
      !sameBoard(job, match)
    ) {
      this.clear()
      return
    }
    // Promote the one queued search even if the worker is still solving.
    // A redirect or changed clock will replace it on the next prefetch.
    this.pending = this.running || this.following?.ready ? this.following : undefined
    this.following = undefined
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
