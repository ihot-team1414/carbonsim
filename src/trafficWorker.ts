import { nextDelivery } from './variation'
import { type Detour } from './avoidance'
import type { ContactData } from './contacts'
import { Match, departure, type Placement } from './match'
import { plan, type Config, type Plan, type Pose } from './motion'
import { type Base } from './physics'
import { checkRoute } from './rejoin'
import { Traffic, pathGap } from './traffic'
import { zebraMatches } from './zebra'

export type Job = {
  id: number
  config: Config
  base: Base
  retract?: number
  retractFinal?: Pose
  scores: Map<number, Placement>
  recording: string
  replace: number
  epoch: number
}
export type Result = {
  config: Config
  prepared: Plan['prepared']
  throwSeed?: number
  throwElapsed?: number
  deflection?: Float64Array<ArrayBuffer>
  lanes?: Record<string, number>
  routes: Record<string, Detour>
  yieldEnd?: number
  total: number
  settled: number
  gap: number
  // null is a checked, clear route.
  contact: PackedContact | null
}
export type Reply = { id: number; result?: Result }

type Frame = ContactData['frames'][number]
type PackedContact = Omit<ContactData, 'times' | 'frames'> & {
  peers: number
  samples: Float64Array<ArrayBuffer>
  events: { index: number; last: Frame['last']; split: Frame['split'] }[]
}

// Transfer the 180 Hz clock and all six rigid bodies in one buffer. Only
// new impulses and split corner contacts need structured-cloned objects.
export function packContact({ frames, times, ...data }: ContactData): PackedContact {
  const peers = frames[0].peers.length
  const samples = new Float64Array(frames.length * (1 + 8 * (1 + peers)))
  const events: PackedContact['events'] = []
  let offset = 0
  function write(b: Frame['own']) {
    samples[offset++] = b.x
    samples[offset++] = b.z
    samples[offset++] = b.yaw
    samples[offset++] = b.vx
    samples[offset++] = b.vz
    samples[offset++] = b.omega
    samples[offset++] = b.mass
    samples[offset++] = b.half
  }
  for (let i = 0; i < frames.length; i++) {
    const { own, peers, last, split } = frames[i]
    samples[offset++] = times[i]
    write(own)
    for (const peer of peers) write(peer)
    if (split || last !== frames[i - 1]?.last) events.push({ index: i, last, split })
  }
  return { ...data, peers, samples, events }
}

export function unpackContact({ peers, samples, events, ...data }: PackedContact): ContactData {
  let offset = 0,
    event = 0,
    last: Frame['last']
  function read() {
    return {
      x: samples[offset++],
      z: samples[offset++],
      yaw: samples[offset++],
      vx: samples[offset++],
      vz: samples[offset++],
      omega: samples[offset++],
      mass: samples[offset++],
      half: samples[offset++],
    }
  }
  const frames: Frame[] = [],
    times: number[] = []
  while (offset < samples.length) {
    const mark = events[event]?.index === frames.length ? events[event++] : undefined
    if (mark) last = mark.last
    times.push(samples[offset++])
    const frame: Frame = { own: read(), peers: [], last }
    for (let j = 0; j < peers; j++) frame.peers.push(read())
    if (mark?.split) frame.split = mark.split
    frames.push(frame)
  }
  return { ...data, frames, times }
}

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
    // Contact interpolation can move the final dock by one ulp. Keep
    // the measured endpoint for the spline and the exact preparation key.
    if (job.retractFinal) {
      const { at, end } = brake.phase
      const final = (brake.final = job.retractFinal)
      brake.phase.at = (t) => (t >= end ? final : at(t))
    }
  }
  const raw = match.auto(nextDelivery(job.config), job.base, brake)
  if (!raw) return
  const routed = traffic.start(raw, 0, match)
  // A blocked dock can require a second lane or node. Do that search
  // against this same projected grid before publishing a departure.
  let p = routed
  let contact: Result['contact'] = null
  checkRoute(routed, traffic.predict, 0, match, (base, data) => {
    p = base
    if (data) contact = packContact(data)
  })
  const routes: Record<string, Detour> = {}
  for (const phase of p.phases) if (phase.detour) routes[phase.name] = phase.detour
  return {
    config: p.c,
    prepared: p.prepared,
    throwSeed: p.req.throwSeed,
    throwElapsed: p.req.throwElapsed,
    deflection: p.req.deflection?.data.slice(),
    lanes: p.req.lanes,
    routes,
    yieldEnd: p.req.brake?.phase.name === 'Yield' ? p.req.brake.phase.end : undefined,
    total: p.total,
    settled: p.settled,
    gap: pathGap(p, traffic.replay.at, job.epoch).min,
    contact,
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
    const transfer: ArrayBuffer[] = []
    if (result?.contact) transfer.push(result.contact.samples.buffer)
    if (result?.deflection) transfer.push(result.deflection.buffer)
    self.postMessage({ id: data.id, result } satisfies Reply, { transfer })
  }
}
