import * as Inline from './trafficWorker.ts?worker&inline'
import { unpackContact, type Job, type Reply, type Result, type Retry } from './trafficWorker'
import { brakeReading, measuredBrake } from './braking'
import { replacementCue, resumeSource } from './recovery'
import { restoreRun, type checkRoute } from './rejoin'
import { departure, endBase, idOf, launchTime, Match, sameAgreement } from './match'
import { plan, thrown, type Plan } from './motion'
import type { Traffic } from './traffic'

type Ready = { plan: Plan; checked?: ReturnType<typeof checkRoute> }
type Pending = { handoff: number; cycle: Plan; traffic: Traffic; job: Job; ready?: Ready }

// During the approach the current node is reserved. At launch it may
// already be recorded, or still be part of the outgoing piece's flight.
function sameBoard(job: Job, match: Match, cycle?: Plan, through = 0) {
  if (!sameAgreement(job.agreement, match.agreement)) return false
  if (cycle?.teammateScores?.length) match = match.withTeammates(cycle, through)
  const reserve = cycle?.flight.scored && !match.scores.has(idOf(cycle.c))
  if (job.scores.size !== match.scores.size + (reserve ? 1 : 0)) return false
  if (reserve && !job.scores.has(idOf(cycle.c))) return false
  for (const [id, p] of match.scores) {
    const saved = job.scores.get(id)
    if (saved?.piece !== p.piece || saved.teammate?.team !== p.teammate?.team) return false
  }
  return true
}

function restore({ cycle, job, handoff }: Pending, result: Result): Ready | undefined {
  const board = new Match(job.agreement)
  if (job.scores.has(idOf(result.config)) || !board.canScore(idOf(result.config))) return
  if (job.retry) {
    const { cue, auto } = job.retry
    if (
      !thrown(result.config) ||
      result.config.seed !== job.config.seed ||
      idOf(result.config) !== idOf(job.config) ||
      !cue.aims.includes(result.throwSeed) ||
      result.signal === undefined ||
      result.signal < cue.signal ||
      result.recording.some(
        (r) => (r.target !== undefined && auto !== 'both') || (r.pickup && !auto),
      )
    ) return
  }
  const p: Plan = plan(
    result.config,
    {
      mode: 'cycle',
      ...job.base,
      brake: job.retry ? measuredBrake(cycle, handoff, false) : departure(cycle, handoff),
      exitSpeed: job.retry?.exitSpeed,
      lanes: result.lanes,
      parked: result.parked,
      signal: result.signal,
      throwSeed: result.throwSeed,
    },
    result.prepared,
  )
  if (
    p.total !== result.total ||
    p.settled !== result.settled ||
    p.prepared.key !== result.prepared.key
  )
    return
  if (job.agreement) p.agreement = job.agreement
  const checked = restoreRun(
    p,
    result.recording.map(({ contact, ...rest }) => ({
      ...rest,
      contact: contact && unpackContact(contact),
    })),
  )
  for (const { plan } of checked.stages)
    if (!board.canScore(idOf(plan.c)) || job.scores.has(idOf(plan.c))) return
  const taken = new Set(job.scores.keys())
  for (const { placement } of checked.plan.teammateScores ?? []) {
    const id = idOf(placement)
    if (!placement.teammate || !board.canScore(id, placement.teammate.team) || taken.has(id)) return
    taken.add(id)
  }
  return { plan: p, checked }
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

  prefetch(
    cycle: Plan,
    traffic: Traffic,
    match: Match,
    handoff = cycle.lostThrow ? cycle.total : cycle.settled,
    auto?: Retry['auto'],
  ) {
    if (this.disabled) return
    const current = this.pending
    let epoch = traffic.timeAt(handoff)
    const continuing =
      current?.cycle === cycle &&
      current.traffic === traffic &&
      current.handoff === handoff &&
      (!current.job.retry || current.job.retry.auto === auto) &&
      current.job.epoch === epoch &&
      sameBoard(current.job, match, cycle, handoff)
    if (continuing) {
      // Only a playing lap can request one more search. Wait until halfway
      // and use the actual post-contact plan, including its delayed stow.
      const checked = current.ready?.checked
      const next = checked?.plan
      if (
        current.job.retry ||
        this.following ||
        !next?.c.seed ||
        checked?.impacts?.aligned === false ||
        !next.flight.scored ||
        next.missed ||
        traffic.now < traffic.timeAt(handoff / 2) ||
        traffic.now >= epoch ||
        handoff !== launchTime(cycle)
      )
        return
      cycle = next
      handoff = launchTime(next)
      epoch += handoff
      match = new Match(current.job.agreement)
      match.scores = current.job.scores
    } else this.clear()
    if (
      !traffic.enabled ||
      !Number.isFinite(handoff) ||
      !sameAgreement(match.agreement, traffic.agreement) ||
      !sameAgreement(cycle.agreement, match.agreement) ||
      !match.canScore(idOf(cycle.c)) ||
      (!cycle.lostThrow && (!Number.isFinite(cycle.settled) || match.remaining <= 1))
    ) return
    let retry: Retry | undefined
    if (cycle.lostThrow) {
      // Floor recoveries can resume the original throw. Only prepare a
      // new low pass after the recorded withdrawal ends with an empty grip.
      if (
        !thrown(cycle.c) ||
        cycle.req.mode !== 'cycle' ||
        handoff !== cycle.total ||
        cycle.sample(handoff).held ||
        match.scores.has(idOf(cycle.c))
      ) return
      const reading = brakeReading(cycle, handoff)
      if (reading.folding) return // The prior arm trajectory cannot be cloned.
      const cue = replacementCue(cycle, reading.speed)
      retry = { auto, reading, cue, exitSpeed: cycle.req.exitSpeed }
    }
    const projected = match.projected(cycle, handoff)
    if (projected.full) return
    const initial = cycle.historyAt?.(handoff)
    if (retry && !initial) return
    const brake = retry ? undefined : departure(cycle, handoff)
    const job: Job = {
      id: ++this.serial,
      config: retry ? cycle.c : resumeSource(cycle.c),
      retry,
      base: endBase(cycle, handoff),
      initial,
      retract: brake?.phase.end,
      retractFinal: brake?.final,
      scores: projected.scores,
      recording: traffic.replay.match.match,
      replace: traffic.replay.replace,
      teammateScoring: traffic.teammateScoring,
      agreement: projected.agreement,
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

  take(cycle: Plan, traffic: Traffic, match: Match, auto?: Retry['auto']) {
    const pending = this.pending
    if (!pending || pending.cycle !== cycle || pending.traffic !== traffic) return
    const { ready, job } = pending
    if (
      !ready ||
      !!job.retry !== !!cycle.lostThrow ||
      (job.retry && (job.retry.auto !== auto || cycle.total !== pending.handoff)) ||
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
