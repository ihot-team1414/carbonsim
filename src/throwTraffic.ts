import { Euler, Quaternion, Vector3 } from 'three'
import type { Forecast } from './avoidance'
import { cubeBumpers } from './cubeBumpers'
import { cubeTumble } from './cubeTumble'
import { deflectedThrow, restoreDeflection, type DeflectedThrow } from './cubeThrow'
import { clamp, fk, grip, thrown, type Phase, type Plan, type PrintFrame, type Request } from './motion'
import { acquired, firstExposure, localExposure, nearby, seesPass } from './playerRelease'
import { measuredBrake } from './braking'
import { dynamics } from './physics'
import { framePeriod, latency, type CameraMemory } from './perception'

const { abs, max, min } = Math
const printed = (frame?: PrintFrame) => (frame ? new Quaternion(...frame) : new Quaternion())
function coast(t: number, duration: number) {
  const u = clamp(t / duration, 0, 1)
  return duration * u * (1 - u / 2)
}

// In the worker, transfer these arrays alongside the original drive and
// contact data. A newer impact may be visible to physics but not the driver.
type PocketRelease = {
  start: number
  continuing?: boolean
  impact: number
  state: number[]
  previous: DeflectedThrow['hits']
}
type PassImage = {
  time: number
  observed: Float64Array<ArrayBuffer>
  found?: true
}
export type ThrowRecord = PassImage & {
  following?: PassImage
  withheld?: number
  missing?: true
  searchEnd?: true
  pocket?: PocketRelease
  knownHits: number
  seen: number
  physical?: Float64Array<ArrayBuffer>
}
export type ThrowHistory = {
  at?: Forecast
  pending: boolean
  knownHits: number
  // A sustained push can change the physical trajectory without a
  // new onset. Keep the earliest next eligible exposure across cuts.
  recheckAt?: number
  pocket?: PocketRelease
  // Only the completed trace and frames already in the camera pipeline
  // may cross a field edit. Neither is part of the issued command.
  terminal?: Float64Array
  ready?: number
  sightedAt?: number
  track?: { tick: number; centers: number[][] }
  exposure?: PassImage & { following?: PassImage }
  // Relative to the new stage. An offer without a release is still queued.
  player?: { cue: number; release?: number; searching?: true }
}

// A landing estimate can be against a rail, beyond a divider, or under
// another robot. Brake from the encoders and keep watching the same cube.
// A new blow can open an approach while the chassis is stopping.
export function trackCube(p: Plan, request: Request): Plan {
  const incoming = request.deflection
  if (!incoming) return trackEmpty(p, request, Infinity, 0)
  const feedStart = -request.throwElapsed!
  // The camera has already confirmed the strike. Allow just one fresh
  // exposure after rest, overlapping observation with the withdrawal.
  return trackEmpty(p, request, feedStart, feedStart + incoming.duration + latency + framePeriod)
}

// A side impact can take the empty wrist out of the path of a chute
// delivery. Follow the same ungripped body until it is safe to retry.
export function trackMiss(p: Plan): Plan {
  const body = p.capture!
  const { q, yaw } = p.sample(p.total)
  const request: Request = {
    mode: p.req.mode, x: q[3], z: q[4], yaw, exitSpeed: p.req.exitSpeed,
    brake: measuredBrake(p, p.total, false),
  }
  const capture = {
    ...body,
    drop: body.drop - p.total,
    impact: body.impact - p.total,
    settled: body.settled - p.total,
    at: (t: number) => body.at(t + p.total),
  }
  return trackEmpty(p, request, p.feedStart - p.total, capture.settled, capture)
}

function trackEmpty(
  p: Plan,
  request: Request,
  feedStart: number,
  until: number,
  capture?: Plan['capture'],
): Plan {
  const incoming = request.deflection ?? (capture ? undefined : p.incoming)
  const brake = request.brake!.phase
  const total = max(brake.end + framePeriod, until)
  const track: Phase = {
    ...brake,
    name: capture ? 'Locate' : 'Tracking',
    start: brake.end,
    end: total,
    speed: () => 0,
    yaw: () => brake.yaw(brake.end),
    at: () => request.brake!.final,
  }
  function sample(t: number) {
    const phase = t < brake.end ? brake : track
    const q = phase.at(max(0, t))
    const { cargo, cargoYaw, bank = 0, roll } =
      capture ? capture.at(t) : incoming!.at(feedStart === Infinity ? 0 : t - feedStart)
    return {
      phase,
      q,
      f: fk(q, p.c.piece),
      cargo,
      cargoYaw,
      bank,
      roll,
      face: 0,
      yaw: phase.yaw(t),
      held: false,
      insertion: 0,
      drawForce: 0,
      rollerAngle: capture ? angle : 0,
      speed: phase.speed(t),
    }
  }
  const angle = capture ? p.sample(p.total).rollerAngle : 0
  const roller = p.forces(0).roller
  return {
    ...p,
    req: request,
    // This is a new withdrawal command. The old pickup's measured
    // callbacks and scoring events belong only to its played prefix.
    observedAt: undefined,
    historyAt: undefined,
    estimateAt: undefined,
    alliesAt: undefined,
    teammateScores: undefined,
    queuedAt: undefined,
    withheld: undefined,
    sightedAt: undefined,
    passNotice: undefined,
    incoming,
    feedStart,
    initial: brake.at(0),
    total,
    phases: [brake, track],
    printFrame: incoming?.printFrame(0),
    capture,
    unclaimed: undefined,
    flight: { ...p.flight, scored: false },
    grab: Infinity,
    driveStart: Infinity,
    intakeStart: Infinity,
    deploy: Infinity,
    drop: Infinity,
    stowed: Infinity,
    free: Infinity,
    settled: Infinity,
    missed: !!capture,
    lostThrow: !capture,
    sample,
    forces(t) {
      const h = 0.01,
        a = sample(max(h, t) - h),
        b = sample(max(h, t)),
        c = sample(max(h, t) + h)
      return {
        ...dynamics(
          p.c,
          false,
          a.q,
          b.q,
          c.q,
          h,
          b.yaw,
          (c.yaw - a.yaw) / (2 * h),
          (a.yaw + c.yaw - 2 * b.yaw) / h ** 2,
        ),
        roller,
      }
    },
  }
}

function redirect(p: Plan, time: number, flight?: DeflectedThrow, found = false): Request {
  const { q, yaw } = p.sample(time)
  return {
    mode: p.req.mode,
    x: q[3],
    z: q[4],
    yaw,
    brake: measuredBrake(p, time, false),
    throwElapsed: flight || found ? time - p.feedStart : undefined,
    throwSeed: p.req.throwSeed,
    exitSpeed: p.req.exitSpeed,
    deflection: flight,
  }
}

// A prefix is for playback only. Even a strike inside the old intake
// window must not award a grip, a lift, a released score or a new delivery.
function interrupt(p: Plan, total: number, incoming?: DeflectedThrow, airborne = false): Plan {
  // Keep the original local face through the interruption. The solver
  // may label a different side as "up" after the rebound.
  const print = incoming && new Quaternion(...incoming.printFrame(0))
    .multiply(printed(p.printFrame).invert())
  const phases =
    total === p.total
      ? p.phases
      : p.phases
          .filter((s) => s.start < total)
          .map((s) => ({
            ...s,
            end: min(s.end, total),
            loaded: false,
            at: (t: number) => s.at(min(total, t)),
            yaw: (t: number) => s.yaw(min(total, t)),
            speed: (t: number) => s.speed(min(total, t)),
          }))
  return {
    ...p,
    total,
    phases,
    incoming: incoming ?? p.incoming,
    feedStart: incoming || airborne ? p.feedStart : Infinity,
    req: { ...p.req, deflection: incoming },
    grab: Infinity,
    driveStart: Infinity,
    drop: Infinity,
    free: Infinity,
    settled: Infinity,
    deploy: Infinity,
    stowed: Infinity,
    capture: undefined,
    missed: false,
    flight: { ...p.flight, scored: false },
    intakeStart: p.intakeStart < total ? p.intakeStart : Infinity,
    sample(t) {
      t = clamp(t, 0, total)
      const s = p.sample(t)
      const phase = phases.find((ph) => t < ph.end) ?? phases.at(-1)!
      const age = t - p.feedStart
      if (!incoming) {
        if (airborne) return { ...s, phase, held: false }
        const { cargo, cargoYaw, bank, roll } = p.incoming!.at(0)
        return { ...s, phase, cargo, cargoYaw, bank, roll, face: 0, held: false }
      }
      if (age < max(incoming.data[2 + 2 * incoming.hits.length], incoming.hits[0].time))
        return { ...s, phase }
      const { cargo, quaternion } = incoming.at(age)
      const q = new Quaternion(...quaternion).multiply(print!)
      const { x: bank, y, z: roll } = new Euler().setFromQuaternion(q, 'YZX')
      const cargoYaw = -y
      return {
        ...s,
        phase,
        held: false,
        cargo,
        cargoYaw,
        bank,
        roll,
        face: 0,
        insertion: 0,
        drawForce: 0,
      }
    },
    forces: (t) => p.forces(clamp(t, 0, total)),
  }
}

// Pass the restored lap's immutable physical peer clock to continue
// checking for later hits. Playback and rebuilding the request need no clock.
export function restoreThrow(
  p: Plan,
  record: ThrowRecord,
  played?: Forecast,
  prior?: ThrowHistory,
) {
  // An unlaunched floor piece is already on the field at lap time zero.
  // Its nominal feedStart is the later instant the rollers start drawing.
  if (!p.incoming && p.feedStart > 0) p = { ...p, feedStart: 0 }
  const observed = record.observed.length ? restoreDeflection(record.observed) : undefined
  const physical = record.physical ? restoreDeflection(record.physical) : observed
  const interrupted = interrupt(p, record.time, physical, !!(record.missing || record.found || record.searchEnd))
  if (!record.searchEnd) interrupted.passNotice = { time: record.time, flight: observed }
  if (observed || record.found) interrupted.sightedAt ??= record.time
  if (record.withheld !== undefined) interrupted.withheld = { cue: record.withheld, time: record.time }
  if (p.historyAt && !record.searchEnd) {
    const before = p.historyAt
    interrupted.historyAt = (t) => {
      const memory = before(t)
      if (!memory || t >= record.time) return memory
      const recheckAt = prior?.recheckAt === undefined ? undefined : prior.recheckAt - t
      const cube = { pending: true, knownHits: record.knownHits, recheckAt, pocket: prior?.pocket }
      // A stage offset can round an exact camera time down by one ulp.
      if (t + 1e-12 < record.seen) return recheckAt === undefined ? memory : { ...memory, cube }
      // At 20 Hz with 80 ms latency the next frame can already be
      // exposed, even though neither observation has been delivered.
      const next = record.following
      const following = next && t + 1e-12 >= next.time - latency
        ? { ...next, time: next.time - t } : undefined
      const exposure = { time: record.time - t, observed: record.observed, found: record.found, following }
      return { ...memory, cube: { ...cube, exposure } }
    }
  }
  return {
    record,
    newHits: observed?.hits.slice(record.knownHits) ?? [],
    history: observed && {
      pocket: record.pocket,
      knownHits: observed.hits.length,
      pending: !!record.physical,
      recheckAt: physical !== observed && physical?.hits.length === observed.hits.length ? 0.02 : undefined,
      exposure: record.following && { ...record.following, time: record.following.time - record.time },
      at: played && ((age: number) => {
        const t = age + p.feedStart
        return t < 0 ? (prior?.at?.(age) ?? []) : t <= record.time ? played(t) : []
      }),
    },
    interrupted,
    request: redirect(p, record.time, observed, record.found),
    // Apply to the new drive before checking its world. The planned aim
    // cannot react to an impact still in transit through the camera.
    resume(next: Plan) {
      const angle = p.sample(record.time).rollerAngle
      const speed = (angle - p.sample(record.time - 0.001).rollerAngle) * 1000
      // Keep planning against the last observation during sensor latency.
      // Only the displayed cube can move before the next exposure arrives.
      const visible = physical === observed || record.missing ? next : interrupt(next, next.total, physical)
      return {
        ...next,
        sample(t: number) {
          const s = visible.sample(t)
          // The world computes twist with a centred difference. Supply
          // actual pre-handoff motion instead of a clamped first frame.
          if (t < 0) {
            const { q, f, yaw, speed, rollerAngle } = p.sample(max(0, record.time + t))
            return { ...s, q, f, yaw, speed, rollerAngle }
          }
          return !angle && !speed
            ? s
            : { ...s, rollerAngle: s.rollerAngle + angle + speed * coast(t, 0.08) }
        },
      }
    },
  }
}

function poseAt(p: Plan, time: number, print: Quaternion) {
  const {
    cargo: [x, h, z],
    face,
    bank,
    cargoYaw,
    roll,
  } = p.sample(time)
  const q = new Quaternion()
    .setFromEuler(new Euler(0, face - cargoYaw, 0))
    .multiply(new Quaternion().setFromEuler(new Euler(bank, -face, roll, 'ZXY')))
    .multiply(print)
  return { center: new Vector3(x, h + grip('cube'), z), q }
}

// Use only the played side of the handoff. The next command may already
// have a different grip face or be following a different cube entirely.
export function releasedCube(p: Plan, time: number, print = printed(p.printFrame)) {
  const { center, q } = poseAt(p, time, print)
  const before = poseAt(p, time - 0.0001, print)
  const v = center.clone().sub(before.center).multiplyScalar(1e4)
  const delta = q.clone().multiply(before.q.invert())
  const spin = new Vector3(delta.x, delta.y, delta.z).multiplyScalar(delta.w < 0 ? -2e4 : 2e4)
  return { p: center, q, v, spin, restitution: 0.35 }
}

function releaseAt(
  p: Plan,
  time: number,
  print: Quaternion,
  previous: DeflectedThrow['hits'],
): PocketRelease {
  const { p: center, q, v, spin } = releasedCube(p, time, print)
  return {
    start: time - p.feedStart,
    impact: p.incoming?.impact ?? 0,
    previous,
    state: [...center.toArray(), ...q.toArray(), ...v.toArray(), ...spin.toArray()],
  }
}

// A camera tick can be reused at a cut. Its first sample is the only
// exposure, even if the new integration grid also starts in that tick.
function capturedAt(camera: CameraMemory | undefined, t: number, tick: number) {
  if (!camera) return tick * framePeriod
  const sample = camera.frames.find(([i]) => i === tick)?.[1].find((r) => r)
  if (sample) return t + sample.time
}

// Keep a blind tick as a break in the track, never fill it from a later
// pose. A frame with no timestamp cannot establish an association.
function recentTrack(p: Plan, time: number) {
  const camera = p.historyAt?.(time)?.camera
  const tick = camera?.frames.at(-1)?.[0]
  if (tick === undefined) return
  const centers: number[][] = []
  for (let i = 0; i < 2; i++) {
    const t = capturedAt(camera, time, tick - i)
    if (t === undefined || t < 0 || t > time + 1e-9) break
    const memory = p.historyAt?.(t)
    if (!memory) break
    const center = acquired(p, () => memory.peers, t, p.sample(t).cargo)
    if (!center) break
    centers.push(center)
  }
  return { tick, centers }
}

// A field switch or manual redirect can fall between a strike and the
// next image. Carry only the executed physical state and the strikes that
// have already happened. The pending image stays out of the driver's plan.
export function pendingThrow(p: Plan, time: number): Omit<ThrowHistory, 'at'> | undefined {
  if (!p.incoming || time >= p.grab) return
  const cue = p.queuedAt ?? p.withheld?.cue ?? p.feedStart
  const saved = thrown(p.c) ? p.historyAt?.(time) : undefined
  const memory = saved?.cube
  const ready = memory?.ready
  if (time < cue) return ready === undefined ? undefined : { pending: false, knownHits: 0, ready }
  const view = p.observedAt?.(time)
  const knownHits = view?.plan.req.deflection?.hits.length ?? 0
  const searching = view?.plan.lostThrow && view.plan.feedStart === Infinity
  const exposure = memory?.exposure
  const queued = (p.queuedAt !== undefined || p.withheld) && time < (p.sightedAt ?? Infinity)
  const player: ThrowHistory['player'] = searching && time >= p.feedStart
    ? { cue: cue - time, release: p.feedStart - time, searching: true }
    : queued && !searching
      ? { cue: cue - time, release: time >= p.feedStart ? p.feedStart - time : undefined }
      : undefined
  const sightedAt = p.sightedAt !== undefined && time >= p.sightedAt - latency
    ? p.sightedAt - time : undefined
  const tick = saved?.camera.frames.at(-1)?.[0]
  const track = sightedAt !== undefined && !exposure ? recentTrack(p, time)
    : tick === undefined ? undefined : { tick, centers: [] }
  const waiting = player || exposure || ready !== undefined || sightedAt !== undefined
    ? { knownHits, pending: false, player, exposure, ready, sightedAt, track } : undefined
  if (time < p.feedStart || !p.req.deflection) return waiting
  const hits = p.req.deflection.hits.filter((h) => h.time <= time - p.feedStart)
  const recheckAt = memory?.recheckAt
  if (hits.length <= knownHits && recheckAt === undefined) return waiting
  const prior = { knownHits, pending: true, recheckAt, exposure, player, ready, sightedAt, track }
  if (p.req.deflection.lost && time >= p.feedStart + p.req.deflection.duration)
    return { ...prior, terminal: p.req.deflection.data }
  const print = printed(view ? view.printed : p.printFrame)
  const pocket = releaseAt(p, time, print, hits)
  pocket.continuing = true
  return { ...prior, pocket }
}

// Search only unplayed time. Use the actual pose here because the
// rollers can already have moved the cube several cm before a late hit.
function firstContact(
  p: Plan,
  peers: Forecast,
  until: number,
  pocket?: PocketRelease,
  measuredOnly = false,
) {
  const from = max(0, -p.feedStart)
  const probe = cubeBumpers(peers)
  const print = printed(p.printFrame)
  const pose = (t: number) => poseAt(p, p.feedStart + t, print)
  function gap(t: number) {
    const { center, q } = pose(t)
    return probe(t, center, q)
  }
  let last = from
  for (let t = from; t < until;) {
    const d = gap(t)
    if (d <= 0) {
      while (t - last > 1e-7) {
        const mid = (t + last) / 2
        if (gap(mid) <= 0) t = mid
        else last = mid
      }
      // Free throws can replay the exact original seed and impulse history.
      if (
        p.incoming &&
        !measuredOnly &&
        t + p.feedStart < p.intakeStart &&
        (!pocket || t <= p.incoming.duration)
      )
        return { age: t, pocket }
      const release = releaseAt(p, p.feedStart + t, print, p.req.deflection?.hits ?? [])
      // Retain the precise intersection time even after a long drive.
      release.start = t
      return { age: t, pocket: release }
    }
    if (t >= until - 1e-7) break
    last = t
    t = min(until - 1e-7, t + clamp(d / 24, 0.0005, 0.03))
  }
}

// The original plan still owns the executed prefix. Only the states after
// contact need serialization. Estimate normal rebound for a carpet wake-up.
function fromPocket(
  { start, state, impact, previous, continuing }: PocketRelease,
  peers: Forecast,
) {
  const hits = previous.slice()
  const prefix: number[] = []
  const flight = cubeTumble(
    {
      p: new Vector3().fromArray(state),
      q: new Quaternion().fromArray(state, 3),
      v: new Vector3().fromArray(state, 7),
      spin: new Vector3().fromArray(state, 10),
      restitution: 0.35,
    },
    undefined,
    {
      start,
      hits,
      continuing,
      probe: cubeBumpers(peers),
      lost(frames) {
        for (const { time, p, q } of frames) prefix.push(time, p.x, p.y, p.z, q.x, q.y, q.z, q.w)
      },
    },
  )
  if (!flight) {
    if (hits.length === previous.length && !continuing) hits.push({ time: start, index: -1 })
    return restoreDeflection(
      new Float64Array([impact, hits.length, ...hits.flatMap((h) => [h.time, h.index]), ...prefix]),
    )
  }
  if (!continuing && hits.length === previous.length) return
  const data = [impact, hits.length, ...hits.flatMap((h) => [h.time, h.index])]
  for (const { time, p, q } of flight.frames)
    data.push(time === flight.duration ? -time : time, p.x, p.y, p.z, q.x, q.y, q.z, q.w)
  return restoreDeflection(new Float64Array(data))
}

function withheld(p: Plan, cue: number, time: number) {
  return restoreThrow(p, {
    withheld: cue, knownHits: 0, seen: time - latency, time, observed: new Float64Array(),
  })
}

// Physics sees actual world frames in lap seconds. A decision sees only
// the delayed exposure. After its cutoff the tumble solver projects free
// motion, with no other vehicles, even if the cube takes seconds to rest.
export function reactToThrow(
  p: Plan,
  peers: Forecast,
  history?: ThrowHistory,
  extendTracking?: (time: number) => Plan,
) {
  const seed = p.req.throwSeed ?? p.c.seed ?? 0
  const floor = p.c.source === 'floor' && p.c.piece === 'cube' && p.req.mode !== 'score'
  if (!floor && !p.incoming) return
  if (!p.incoming && p.feedStart > 0) p = { ...p, feedStart: 0 }
  if (p.req.deflection?.lost && -p.feedStart >= p.req.deflection.duration && !history?.pending)
    return
  if (p.withheld && !p.lostThrow) return withheld(p, p.withheld.cue, p.withheld.time)
  const release = p.feedStart
  const end = min(30, (p.missed ? p.total : min(p.capture?.contact ?? Infinity, p.grab, p.total)) - release)
  if (end <= 0 || !Number.isFinite(end)) return
  const past = new Map<number, ReturnType<Forecast>>()
  const world: Forecast = (age) => {
    if (age + release < 0) return history?.at?.(age) ?? []
    let frame = past.get(age)
    if (!frame) {
      frame = peers(release + age)
      past.set(age, frame)
    }
    return frame
  }
  const exposure = history?.exposure
  const previousTick = history?.track?.tick
  const searching = history?.player?.searching
  // An expected-empty image can arrive during a later physical pass.
  // Check the agreed clock first, even if the actual pass is never hit.
  const expected = p.queuedAt !== undefined && !exposure
    ? localExposure(p, peers, max(0, p.queuedAt + 0.02), undefined, previousTick) : undefined
  const empty = expected !== undefined && !seesPass(p, peers, expected, p.incoming!)
    ? expected : undefined
  const limit = min(end, (exposure?.time ?? (empty ?? Infinity) + latency) - release)
  const contact = history?.pending
    ? { age: -release, pocket: history.pocket }
    : firstContact(p, world, limit, history?.pocket, !seed || (!!p.req.deflection && !history?.at))
  if (!contact && !searching && !exposure && empty === undefined) return
  const pocket = contact?.pocket
  const terminal = history?.terminal && restoreDeflection(history.terminal)
  const trace = (until: number) => {
    if (terminal) return terminal
    if (!contact || until < release + contact.age) return
    const bounded: Forecast = (age) => (age + release <= until ? world(age) : [])
    return pocket
      ? fromPocket(pocket, bounded)
      : deflectedThrow(
          seed,
          bounded,
          min(30, until - release),
          true,
          p.c.pickupVariant === 'railPass',
        )
  }
  const prior: Forecast = (age) =>
    age + release < 0 ? (history?.at?.(age) ?? []) : (past.get(age) ?? [])
  // While braking, only an actual image can bring the player back into
  // the plan. A strike or a loss behind the screen cannot end the brake.
  function find(from: number, through: number) {
    if (terminal) return
    const elapsed = p.historyAt?.(0)?.camera.elapsed ?? 0
    for (let t = firstExposure(from, elapsed, previousTick); t <= through; t = firstExposure(t + 0.001, elapsed)) {
      const flight = trace(t)
      if (!seesPass(p, peers, t, flight ?? p.incoming!)) continue
      return { time: t + latency, observed: flight?.data.slice() ?? new Float64Array(), found: true as const }
    }
  }
  const image: ThrowHistory['exposure'] = exposure ?? (searching ? find(0, p.total - latency) : undefined)
  if (searching && !image)
    return restoreThrow(p, {
      searchEnd: true, knownHits: 0, time: p.total, seen: Infinity,
      observed: new Float64Array(), physical: trace(p.total)?.data.slice(),
    })
  // Leave 20 ms for displacement, then expose on the driver's camera tick.
  const strike = history?.pending ? (terminal?.hits ?? pocket?.previous)?.[history.knownHits] : undefined
  const from = max(0, history?.recheckAt ?? (release + (strike?.time ?? contact?.age ?? Infinity) + 0.02))
  // A bumper can mask the predicted center while the nearby measured
  // cube stays in view. Require two consecutive, unambiguous acquisitions
  // and the next visible center, with no jump or intervening blind frame.
  const elapsed = p.historyAt?.(0)?.camera.elapsed ?? 0
  function tracked(t: number) {
    if (!contact) return false
    const flight = trace(t)
    if (!flight || !seesPass(p, peers, t, flight)) return false
    const tick = Math.floor((t + elapsed) / framePeriod + 1e-9)
    const camera = p.historyAt?.(t)?.camera
    const track = history?.track
    let last = flight.at(t - release).cargo
    for (let i = tick - 1; i >= tick - 2; i--) {
      let prev: number[] | undefined
      if (track && i <= track.tick) prev = track.centers[track.tick - i]
      else {
        const at = capturedAt(camera, t, i)
        if (at === undefined || at < 0 || at >= t) return false
        const center = at < release + contact.age ? p.sample(at).cargo : flight.at(at - release).cargo
        prev = acquired(p, peers, at, center)
      }
      if (!prev || !nearby(last, prev)) return false
      last = prev
    }
    return true
  }
  function capture() {
    if (!thrown(p.c)) return Math.ceil(from / framePeriod) * framePeriod
    return localExposure(p, peers, from, tracked, previousTick)
  }
  const seen = image ? image.time - latency : empty !== undefined && empty < from ? empty : capture()
  const time = image?.time ?? seen + latency
  // A last strike can arrive while the empty arm is waiting for the
  // previous landing. Integrate the wait before tracing that interval.
  if (p.lostThrow && time > p.total && extendTracking) p = extendTracking(time)
  const observed = image
    ? image.observed.length ? restoreDeflection(image.observed) : undefined
    : trace(seen)
  const physical = trace(time)
  // An exact tangent can touch the conservative skin without an impulse.
  if (!image && empty === undefined && (!physical || !observed)) return
  // A second blow can also be photographed during the first image's
  // transit. Check the next real exposure against the last projected
  // center. Keep this image out of the first delivered request.
  function following() {
    if (image?.following) return image.following
    if (!thrown(p.c) || !physical || (!observed && !image?.found)) return
    const hit = physical.hits[observed?.hits.length ?? 0]
    if (!hit) return
    const t = firstExposure(max(0, seen + 0.001, release + hit.time + 0.02), elapsed, previousTick)
    if (t > time || !seesPass(p, peers, t, observed ?? p.incoming!)) return
    const actual = trace(t)
    if (!actual) return
    return {
      time: t + latency,
      observed: seesPass(p, peers, t, actual) ? actual.data.slice() : new Float64Array(),
    }
  }
  const second = following()
  const queued = second && { ...second, time: second.time - time }
  if (image?.found && !observed) {
    const record: ThrowRecord = {
      found: true, seen, time, knownHits: 0, observed: new Float64Array(), following: second,
      physical: physical?.data.slice(),
    }
    return {
      ...restoreThrow(p, record, undefined, history),
      history: { knownHits: 0, pending: !!physical, at: prior, exposure: queued },
    }
  }
  // A missing observation is a real instruction to brake. Do not send
  // the physical flight to the driver, even when it is still moving.
  if (!observed || (!image && thrown(p.c) && !seesPass(p, peers, seen, observed))) {
    const record: ThrowRecord = {
      missing: true, seen, time, knownHits: 0,
      observed: new Float64Array(), physical: physical?.data.slice(),
    }
    const next = image?.following ?? find(max(0, seen + 0.001), time)
    record.following = next
    return {
      ...restoreThrow(p, record, undefined, history),
      history: {
        knownHits: 0, pending: !!physical, pocket, at: prior,
        terminal: physical?.lost && time >= release + physical.duration ? physical.data : undefined,
        player: { cue: (p.queuedAt ?? release) - time, release: release - time, searching: true as const },
        exposure: next && { ...next, time: next.time - time },
      },
    }
  }
  if (!physical) return
  // The free-flight solver may take different-sized ballistic steps if a
  // peer is nearby. Roundoff alone is not a second observed impact.
  const x = physical.at(time - release),
    y = observed.at(time - release)
  const orientation = (f: DeflectedThrow) =>
    new Quaternion(...f.at(time - release).quaternion).multiply(new Quaternion(...f.printFrame(0)))
  const changed =
    physical.lost !== observed.lost ||
    physical.hits.length !== observed.hits.length ||
    x.cargo.some((v, i) => abs(v - y.cargo[i]) > 1e-7) ||
    abs(orientation(physical).dot(orientation(observed))) < 1 - 1e-12
  const record: ThrowRecord = {
    pocket,
    knownHits: history?.knownHits ?? p.req.deflection?.hits.length ?? 0,
    seen,
    time,
    observed: observed.data.slice(),
    physical: changed ? physical.data.slice() : undefined,
    following: second,
  }
  // Reuse the immutable physics samples. The caller's replay clock may
  // already have advanced by the time the next observation is processed.
  const result = restoreThrow(p, record, undefined, history)
  return {
    ...result,
    history: { ...result.history!, terminal: history?.terminal, at: prior },
  }
}
