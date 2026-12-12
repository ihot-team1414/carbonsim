import { contactReplay } from './contacts'
import * as Inline from './trafficWorker.ts?worker&inline'
import type { Job, Reply, Result } from './trafficWorker'
import { resumeSource } from './recovery'
import { replayDetours } from './avoidance'
import { Match, departure, endBase, idOf } from './match'
import { plan, type Plan } from './motion'
import { pathGap, yieldBrake, type Traffic } from './traffic'

type Pending = { handoff: number; cycle: Plan; traffic: Traffic; job: Job; ready?: Plan }

function restore({ cycle, traffic, job, handoff }: Pending, result: Result) {
  if (!Number.isFinite(result.gap) || job.scores.has(idOf(result.config))) return
  let brake = departure(cycle, handoff)
  if (result.yieldEnd !== undefined) {
    const { q, yaw } = cycle.sample(handoff)
    brake = yieldBrake(brake, q, yaw, result.yieldEnd)
  }
  const p = plan(result.config, {
    mode: 'cycle',
    ...job.base,
    brake,
    lanes: result.lanes,
    predict: (t) => traffic.replay.at(job.epoch + t),
    coordinate: replayDetours((t) => traffic.replay.at(job.epoch + t), result.routes),
  })
  if (p.total !== result.total || p.settled !== result.settled) return
  const gap = pathGap(p, traffic.replay.at, job.epoch).min
  if (Math.abs(gap - result.gap) >= 1e-8) return
  if (gap < 0.015 && contactReplay(p, (t) => traffic.replay.at(job.epoch + t))?.aligned === false)
    return
  return p
}

export class Lookahead {
  private worker?: Worker
  private pending?: Pending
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
  }

  prefetch(cycle: Plan, traffic: Traffic, match: Match, handoff = cycle.settled) {
    if (
      this.pending?.cycle === cycle &&
      this.pending.traffic === traffic &&
      this.pending.handoff === handoff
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
    const projected = new Match()
    projected.scores = new Map(match.scores)
    projected.record(cycle)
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
          if (!pending || data.id !== pending.job.id) return
          this.running = false
          if (!data.result) return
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
    if (job.scores.size !== match.scores.size) return
    for (const id of match.scores.keys()) if (!job.scores.has(id)) return
    traffic.startPrepared()
    return ready
  }
}
