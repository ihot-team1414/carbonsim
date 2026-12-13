import { Euler, Quaternion, Vector3 } from 'three'
import type { Forecast } from './avoidance'
import { cubeBumpers } from './cubeBumpers'
import { cubeTumble } from './cubeTumble'
import { deflectedThrow, restoreDeflection, type DeflectedThrow } from './cubeThrow'
import { clamp, fk, grip, type Phase, type Plan, type PrintFrame, type Request } from './motion'
import { measuredBrake } from './braking'
import { dynamics } from './physics'
import { framePeriod, latency } from './perception'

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
export type ThrowRecord = {
  pocket?: PocketRelease
  knownHits: number
  seen: number
  time: number
  observed: Float64Array<ArrayBuffer>
  physical?: Float64Array<ArrayBuffer>
}
export type ThrowHistory = {
  at: Forecast
  pending: boolean
  knownHits: number
  pocket?: PocketRelease
}

// A landing estimate can be against a rail, beyond a divider, or under
// another robot. Brake from the encoders and keep watching the same cube.
// A new blow can open an approach while the chassis is stopping.
export function trackCube(p: Plan, request: Request): Plan {
  const incoming = request.deflection!
  const feedStart = -request.throwElapsed!
  const brake = request.brake!.phase
  const total = max(brake.end + 0.4, feedStart + incoming.duration + 0.15)
  const track: Phase = {
    ...brake,
    name: 'Tracking',
    start: brake.end,
    end: total,
    speed: () => 0,
    yaw: () => brake.yaw(brake.end),
    at: () => request.brake!.final,
  }
  function sample(t: number) {
    const phase = t < brake.end ? brake : track
    const q = phase.at(max(0, t))
    const { cargo, cargoYaw, bank, roll } = incoming.at(t - feedStart)
    return {
      phase,
      q,
      f: fk(q, 'cube'),
      cargo,
      cargoYaw,
      bank,
      roll,
      face: 0,
      yaw: phase.yaw(t),
      held: false,
      insertion: 0,
      drawForce: 0,
      rollerAngle: 0,
      speed: phase.speed(t),
    }
  }
  const roller = p.forces(0).roller
  return {
    ...p,
    req: request,
    incoming,
    feedStart,
    initial: brake.at(0),
    total,
    phases: [brake, track],
    printFrame: incoming.printFrame(0),
    capture: undefined,
    flight: { ...p.flight, scored: false },
    grab: Infinity,
    driveStart: Infinity,
    intakeStart: Infinity,
    deploy: Infinity,
    drop: Infinity,
    stowed: Infinity,
    free: Infinity,
    settled: Infinity,
    missed: false,
    lostThrow: true,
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

function redirect(p: Plan, time: number, flight: DeflectedThrow): Request {
  const { q, yaw } = p.sample(time)
  return {
    mode: p.req.mode,
    x: q[3],
    z: q[4],
    yaw,
    brake: measuredBrake(p, time, false),
    throwElapsed: time - p.feedStart,
    throwSeed: p.req.throwSeed,
    exitSpeed: p.req.exitSpeed,
    deflection: flight,
  }
}

// A prefix is for playback only. Even a strike inside the old intake
// window must not award a grip, a lift, a released score or a new delivery.
function interrupt(p: Plan, total: number, incoming: DeflectedThrow): Plan {
  // Keep the original local face through the interruption. The solver
  // may label a different side as "up" after the rebound.
  const print = new Quaternion(...incoming.printFrame(0)).multiply(printed(p.printFrame).invert())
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
    incoming,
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
      if (age < max(incoming.data[2 + 2 * incoming.hits.length], incoming.hits[0].time))
        return { ...s, phase }
      const { cargo, quaternion } = incoming.at(age)
      const q = new Quaternion(...quaternion).multiply(print)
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
  const observed = restoreDeflection(record.observed)
  const physical = record.physical ? restoreDeflection(record.physical) : observed
  return {
    record,
    newHits: observed.hits.slice(record.knownHits),
    history: played && {
      pocket: record.pocket,
      knownHits: observed.hits.length,
      pending: !!record.physical,
      at(age: number) {
        const t = age + p.feedStart
        return t < 0 ? (prior?.at(age) ?? []) : t <= record.time ? played(t) : []
      },
    },
    interrupted: interrupt(p, record.time, physical),
    request: redirect(p, record.time, observed),
    // Apply to the new drive before checking its world. The planned aim
    // cannot react to an impact still in transit through the camera.
    resume(next: Plan) {
      const angle = p.sample(record.time).rollerAngle
      const speed = (angle - p.sample(record.time - 0.001).rollerAngle) * 1000
      // Keep planning against the last observation during sensor latency.
      // Only the displayed cube can move before the next exposure arrives.
      const visible = physical === observed ? next : interrupt(next, next.total, physical)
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

function releaseAt(
  p: Plan,
  time: number,
  print: Quaternion,
  previous: DeflectedThrow['hits'],
): PocketRelease {
  const { center, q } = poseAt(p, time, print)
  const before = poseAt(p, time - 0.0001, print)
  const v = center.clone().sub(before.center).multiplyScalar(1e4)
  const spin = q.clone().multiply(before.q.invert())
  const scale = spin.w < 0 ? -2e4 : 2e4
  return {
    start: time - p.feedStart,
    impact: p.incoming?.impact ?? 0,
    previous,
    state: [
      ...center.toArray(),
      ...q.toArray(),
      ...v.toArray(),
      spin.x * scale,
      spin.y * scale,
      spin.z * scale,
    ],
  }
}

// A field switch or manual redirect can fall between a strike and the
// next image. Carry only the executed physical state and the strikes that
// have already happened. The pending image stays out of the driver's plan.
export function pendingThrow(p: Plan, time: number): Omit<ThrowHistory, 'at'> | undefined {
  if (!p.incoming || time < p.feedStart || time >= p.grab || !p.req.deflection) return
  const view = p.observedAt?.(time)
  const knownHits = view?.plan.req.deflection?.hits.length ?? 0
  const hits = p.req.deflection.hits.filter((h) => h.time <= time - p.feedStart)
  if (hits.length <= knownHits) return
  const print = printed(view ? view.printed : p.printFrame)
  const pocket = releaseAt(p, time, print, hits)
  pocket.continuing = true
  return { pocket, knownHits, pending: true }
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
    if (hits.length === previous.length) hits.push({ time: start, index: -1 })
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

// Physics sees actual world frames in lap seconds. A decision sees only
// the delayed exposure. After its cutoff the tumble solver projects free
// motion, with no other vehicles, even if the cube takes seconds to rest.
export function reactToThrow(p: Plan, peers: Forecast, history?: ThrowHistory) {
  const seed = p.req.throwSeed ?? p.c.seed ?? 0
  const floor = p.c.source === 'floor' && p.c.piece === 'cube' && p.req.mode !== 'score'
  if (!floor && !p.incoming) return
  if (!p.incoming && p.feedStart > 0) p = { ...p, feedStart: 0 }
  if (p.req.deflection?.lost && -p.feedStart >= p.req.deflection.duration && !history?.pending)
    return
  const release = p.feedStart
  const end = min(30, (p.missed ? p.total : min(p.grab, p.total)) - release)
  if (end <= 0 || !Number.isFinite(end)) return
  const past = new Map<number, ReturnType<Forecast>>()
  const world: Forecast = (age) => {
    if (age + release < 0) return history?.at(age) ?? []
    let frame = past.get(age)
    if (!frame) {
      frame = peers(release + age)
      past.set(age, frame)
    }
    return frame
  }
  const contact = history?.pending
    ? { age: -release, pocket: history.pocket }
    : // The fixed overhead launch has no seeded 3D trajectory to replay.
      // Preserve that calibration up to contact, then use the measured
      // position, spin and velocity, just as for a cube at the intake.
      firstContact(p, world, end, history?.pocket, !seed || (!!p.req.deflection && !history))
  if (!contact) return
  const { age, pocket } = contact
  // Leave 20 ms for displacement, then expose on the driver's camera tick.
  const seen = Math.ceil((release + age + 0.02) / framePeriod) * framePeriod
  const time = seen + latency
  const trace = (until: number) => {
    const bounded: Forecast = (age) => (age + release <= until ? world(age) : [])
    return pocket
      ? fromPocket(pocket, bounded)
      : deflectedThrow(seed, bounded, min(30, until - release), true)
  }
  const observed = trace(seen)
  const physical = trace(time)
  // An exact tangent can touch the conservative skin without an impulse.
  if (!observed || !physical) return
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
  }
  // Reuse the immutable physics samples. The caller's replay clock may
  // already have advanced by the time the next observation is processed.
  return {
    ...restoreThrow(p, record),
    history: {
      pocket,
      knownHits: observed.hits.length,
      pending: changed,
      at: (age: number) => (age + release < 0 ? (history?.at(age) ?? []) : (past.get(age) ?? [])),
    },
  }
}
