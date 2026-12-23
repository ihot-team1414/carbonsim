import { loadPhysics } from '../../shared/physics/rigid'
import { packTape, unpackTape, type PackedTape, type Tape } from './pieceField'
import { nextDelivery } from './variation'
import { brakeFrom, type brakeReading } from './braking'
import { planReplacement, type replacementCue } from './recovery'
import type { GridAgreement } from './agreement'
import type { ContactData, Continuation } from './contacts'
import { Match, departure, sameAgreement, type Placement } from './match'
import { plan, type Config, type Plan, type Pose } from './motion'
import { type Base } from './physics'
import { checkRoute, type Recording } from './rejoin'
import { Traffic } from './traffic'
import { zebraMatches } from './zebra'

export type Retry = {
  auto?: 'pickup' | 'both'
  reading: ReturnType<typeof brakeReading>
  cue: ReturnType<typeof replacementCue>
  exitSpeed?: number
}
export type Job = {
  id: number
  config: Config
  base: Base
  retract?: number
  retractFinal?: Pose
  scores: Map<number, Placement>
  /** False on an empty field. */
  traffic: boolean
  recording: string
  replace: number
  teammateScoring?: boolean
  agreement?: GridAgreement
  epoch: number
  initial?: Continuation
  retry?: Retry
}
export type Result = {
  config: Config
  prepared: Plan['prepared']
  lanes?: Record<string, number>
  parked?: Plan['req']['parked']
  signal?: number
  throwSeed?: number
  total: number
  settled: number
  recording: Recording<PackedContact>[]
}
export type Reply = { id: number; result?: Result }

type Frame = ContactData['frames'][number]
type PackedContact = Omit<ContactData, 'times' | 'frames' | 'intents' | 'tape'> & {
  tape: PackedTape
  splitReach?: boolean
  steering?: Float64Array<ArrayBuffer>
  peers: number
  samples: Float64Array<ArrayBuffer>
  events: { index: number; motor?: Frame['motor']; last: Frame['last']; split: Frame['split'] }[]
}

// Transfer the 180 Hz clock and all six rigid bodies in one buffer. Only
// new impulses and split corner contacts need structured-cloned objects.
// Every stage of a run shares one tape. Pack it once, so that a structured
// clone carries it once and all of them still share it on the other side.
const packed = new WeakMap<Tape, PackedTape>()
const unpacked = new WeakMap<PackedTape, Tape>()
function once<A extends object, B>(cache: WeakMap<A, B>, key: A, make: (key: A) => B) {
  let value = cache.get(key)
  if (value === undefined) cache.set(key, (value = make(key)))
  return value
}

export function packContact({ frames, times, intents, ...rest }: ContactData): PackedContact {
  const data = { ...rest, tape: once(packed, rest.tape, packTape) }
  const peers = frames[0].peers.length
  const splitReach = frames.some((f) => f.reach)
  const samples = new Float64Array(frames.length * ((splitReach ? 4 : 2) + 8 * (1 + peers)))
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
    const { own, peers, last, split, motor } = frames[i]
    samples[offset++] = times[i]
    samples[offset++] = frames[i].maxOffset
    if (splitReach) {
      samples[offset++] = frames[i].reach?.drive ?? NaN
      samples[offset++] = frames[i].reach?.arm ?? NaN
    }
    write(own)
    for (const peer of peers) write(peer)
    if (motor || split || last !== frames[i - 1]?.last)
      events.push({ index: i, last, split, motor })
  }
  if (!intents) return { ...data, peers, samples, events, splitReach }
  // A traffic decision also carries its then-visible trajectory for
  // scrubbing. Avoid structured cloning thousands of little knot objects.
  const steering = new Float64Array(intents.reduce((n, i) => n + 5 + 6 * i.knots.length, 0))
  offset = 0
  for (const { time, progress, goal, passage, knots } of intents) {
    steering[offset++] = time
    steering[offset++] = progress
    steering[offset++] = goal
    steering[offset++] = passage ?? 0
    steering[offset++] = knots.length
    for (const k of knots) {
      steering[offset++] = k.x
      steering[offset++] = k.z
      steering[offset++] = k.vx
      steering[offset++] = k.vz
      steering[offset++] = k.t
      steering[offset++] = k.rate
    }
  }
  return { ...data, peers, samples, events, steering, splitReach }
}

export function unpackContact({
  peers,
  samples,
  events,
  steering,
  splitReach,
  ...rest
}: PackedContact): ContactData {
  const data = { ...rest, tape: once(unpacked, rest.tape, unpackTape) }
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
    const maxOffset = samples[offset++]
    const drive = splitReach ? samples[offset++] : NaN,
      arm = splitReach ? samples[offset++] : NaN
    const frame: Frame = { maxOffset, own: read(), peers: [], last }
    if (Number.isFinite(drive)) frame.reach = { drive, arm }
    for (let j = 0; j < peers; j++) frame.peers.push(read())
    if (mark?.split) frame.split = mark.split
    if (mark?.motor) frame.motor = mark.motor
    frames.push(frame)
  }
  if (!steering) return { ...data, frames, times }
  const intents: ContactData['intents'] = []
  offset = 0
  while (offset < steering.length) {
    const time = steering[offset++],
      progress = steering[offset++],
      goal = steering[offset++],
      passage = steering[offset++]
    const count = steering[offset++]
    const knots = []
    for (let i = 0; i < count; i++)
      knots.push({
        x: steering[offset++],
        z: steering[offset++],
        vx: steering[offset++],
        vz: steering[offset++],
        t: steering[offset++],
        rate: steering[offset++],
      })
    intents.push({ time, progress, goal, ...(passage ? { passage } : {}), knots })
  }
  return { ...data, frames, times, intents }
}

export function solve(job: Job): Result | undefined {
  const recording = zebraMatches.find((m) => m.match === job.recording)
  if (!recording) return
  const traffic = new Traffic(job.traffic, recording, job.replace, job.teammateScoring)
  traffic.now = job.epoch
  if (job.agreement && !sameAgreement(job.agreement, traffic.agreement)) return
  const match = new Match(traffic.agreement)
  match.scores = job.scores
  // A retraction is a closure over the preceding Stow. Recreate that arm
  // movement from the scoring pose, without planning the previous drive.
  let brake
  if (job.retract !== undefined) {
    const { retract, base } = job
    const previous = plan(job.config, { mode: 'score', ...base })
    brake = departure(previous, Math.max(previous.free, previous.stowed - retract))
    const tail = previous.phases.find((phase) => phase.name === 'Stow')?.tail
    if (!brake || !tail || Math.abs(brake.phase.end - retract) > 1e-8) return
    brake.phase.end = retract
    // That plan stops in the middle of the lane. The robot stopped where its
    // piece lined up, so carry the movement over to there.
    const at = (t: number): Pose => {
      const q = tail(retract - t)
      return [q[0], q[1], q[2], base.x, base.z]
    }
    brake.phase.at = at
    brake.final = at(retract)
    // Contact interpolation can move the final dock by one ulp. Keep
    // the measured endpoint for the spline and the exact preparation key.
    if (job.retractFinal) {
      const final = (brake.final = job.retractFinal)
      brake.phase.at = (t) => (t >= retract ? final : at(t))
    }
  }
  // A replacement uses the failed delivery's seed and the same freedom
  // to change targets. The player sees only the delayed camera estimate.
  const retry = job.retry
  const targets = !retry || retry.auto === 'both' ? match : retry.auto
  const raw = retry
    ? planReplacement(retry.cue, {
        mode: 'cycle',
        ...job.base,
        brake: brakeFrom(job.config, retry.reading, false),
        exitSpeed: retry.exitSpeed,
      })
    : match.auto(nextDelivery(job.config), job.base, brake)
  if (!raw) return
  const p = traffic.start(raw, 0, targets, true, job.initial?.camera)
  const attempts: Result['recording'] = []
  checkRoute(
    p,
    traffic.world(match),
    0,
    true,
    (data) => {
      for (const { contact, ...rest } of data)
        attempts.push({ ...rest, contact: packContact(contact) })
    },
    job.initial,
    targets,
  )
  return {
    config: p.c,
    prepared: p.prepared,
    lanes: p.req.lanes,
    parked: p.req.parked,
    signal: p.req.signal,
    throwSeed: p.req.throwSeed,
    total: p.total,
    settled: p.settled,
    recording: attempts,
  }
}

if (
  'WorkerGlobalScope' in globalThis ||
  (globalThis as { Bun?: { isMainThread: boolean } }).Bun?.isMainThread === false
) {
  self.onmessage = async ({ data }: MessageEvent<Job>) => {
    await loadPhysics()
    let result
    try {
      result = solve(data)
    } catch {
      /* Auto will fall back to synchronous planning. */
    }
    const transfer: ArrayBuffer[] = []
    for (const { contact } of result?.recording ?? []) {
      transfer.push(contact.samples.buffer)
      if (contact.steering) transfer.push(contact.steering.buffer)
      if (contact.wheelRequests) transfer.push(contact.wheelRequests.buffer)
      if (contact.trackingErrors) transfer.push(contact.trackingErrors.buffer)
    }
    self.postMessage({ id: data.id, result } satisfies Reply, { transfer })
  }
}
