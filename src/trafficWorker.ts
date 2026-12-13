import { nextDelivery } from './variation'
import { type Detour } from './avoidance'
import { Match, departure, type Placement } from './match'
import { plan, type Config } from './motion'
import { type Base } from './physics'
import { Traffic, pathGap } from './traffic'
import { zebraMatches } from './zebra'

export type Job = {
  id: number
  config: Config
  base: Base
  retract?: number
  scores: Map<number, Placement>
  recording: string
  replace: number
  epoch: number
}
export type Result = {
  config: Config
  lanes?: Record<string, number>
  routes: Record<string, Detour>
  yieldEnd?: number
  total: number
  settled: number
  gap: number
}
export type Reply = { id: number; result?: Result }

export function solve(job: Job): Result | undefined {
  const recording = zebraMatches.find((m) => m.match === job.recording)
  if (!recording) return
  const traffic = new Traffic(true, recording, job.replace)
  traffic.now = job.epoch
  const match = new Match()
  match.scores = job.scores
  // A retraction is a closure over the preceding Stow. Recreate that arm
  // movement from the scoring pose, without planning the previous drive.
  let brake
  if (job.retract !== undefined) {
    const previous = plan(job.config, { mode: 'score', ...job.base })
    brake = departure(previous, Math.max(previous.free, previous.stowed - job.retract))
    if (!brake || Math.abs(brake.phase.end - job.retract) > 1e-8) return
    brake.phase.end = job.retract
  }
  const raw = match.auto(nextDelivery(job.config), job.base, brake)
  if (!raw) return
  const p = traffic.start(raw, 0, match)
  const routes: Record<string, Detour> = {}
  for (const phase of p.phases) if (phase.detour) routes[phase.name] = phase.detour
  return {
    config: p.c,
    lanes: p.req.lanes,
    routes,
    yieldEnd: p.req.brake?.phase.name === 'Yield' ? p.req.brake.phase.end : undefined,
    total: p.total,
    settled: p.settled,
    gap: pathGap(p, traffic.replay.at, job.epoch).min,
  }
}

if (
  'WorkerGlobalScope' in globalThis ||
  (globalThis as { Bun?: { isMainThread: boolean } }).Bun?.isMainThread === false
) {
  self.onmessage = ({ data }: MessageEvent<Job>) => {
    let result
    try {
      result = solve(data)
    } catch {
      /* Auto will fall back to synchronous planning. */
    }
    self.postMessage({ id: data.id, result } satisfies Reply)
  }
}
