import { Quaternion, Vector3 } from 'three'
import type { Forecast } from './avoidance'
import { cubeBumpers } from './cubeBumpers'
import { grip, thrown } from './kinematics'
import type { Plan } from './motion'
import { draw } from './variation'
import { framePeriod, latency, visible } from './perception'

function inView(p: Plan, peers: Forecast, t: number, [x, , z]: number[]) {
  const { q, yaw } = p.sample(t)
  const view = { own: { x: q[3], z: q[4], yaw }, peers: peers(t) }
  return visible(view, { x, z }, Math.hypot(x - q[3], z - q[4]))
}

// Two disjoint cubes cannot both have their centers strictly within
// one cube inradius of a point. Fall back for larger or ambiguous jumps.
export function nearby(a: number[], b: number[]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < grip('cube')
}

export function acquired(p: Plan, peers: Forecast, t: number, center: number[]) {
  const age = t - (p.queuedAt ?? p.feedStart)
  if (age < 0.02 || !inView(p, peers, t, center)) return
  const expected = (p.observedAt?.(t).plan.incoming ?? p.incoming)!.at(age).cargo
  if (inView(p, peers, t, expected) && nearby(center, expected)) return center
}

export function seesPass(p: Plan, peers: Forecast, t: number, flight: NonNullable<Plan['incoming']> & { lost?: boolean }) {
  const age = t - p.feedStart
  return age >= 0 && !(flight.lost && age >= flight.duration) && inView(p, peers, t, flight.at(age).cargo)
}

// The wrist can confirm an empty pickup even if nothing was seen on
// approach. Use the existing camera's range, occlusion and exposure clock
// for an earlier view of the expected cube. Never inspect the next frame.
export function firstExposure(from: number, elapsed: number, previous?: number) {
  // An edit can fall between the nominal tick and its first physics
  // sample. Expose at the cut only if that tick was still outstanding.
  const tick = !from && previous !== undefined
    ? previous + 1 : Math.ceil((elapsed + from) / framePeriod - 1e-9)
  if (!from && tick * framePeriod <= elapsed) return 0
  return Math.ceil((tick * framePeriod - elapsed) * 180 - 1e-9) / 180
}

function exposures(
  p: Plan, peers: Forecast, cue: number, from: number, elapsed: number, previous?: number,
) {
  let tick = 0
  const start = firstExposure(from, elapsed, previous)
  const at = () => (Math.round(start * 180) + tick * Math.round(framePeriod * 180)) / 180
  return {
    get next() { return at() },
    see() {
      const t = at()
      tick++
      return inView(p, peers, t, p.incoming!.at(t - cue).cargo)
    },
  }
}

function stop(p: Plan) {
  return Math.min(p.total, p.capture?.contact ?? p.grab)
}

// Only a visible expected spot, a continuously tracked cube, or the
// empty wrist can change the command. A blind frame breaks the track.
export function localExposure(
  p: Plan, peers: Forecast, from: number, tracked?: (t: number) => boolean, previous?: number,
) {
  const camera = exposures(p, peers, p.queuedAt ?? p.feedStart, from, p.historyAt?.(0)?.camera.elapsed ?? 0, previous)
  if (p.lostThrow) return camera.next
  const until = stop(p) - latency
  while (camera.next < until) {
    const t = camera.next
    if (camera.see() || tracked?.(t)) return t
    tracked = undefined
  }
  return Math.max(from, until)
}

export function reloadInterval(p: Plan) {
  return 1.35 + 0.3 * draw(p.req.throwSeed ?? p.c.seed!, 89)
}

// Only the player feels an obstructed opening. Keep offering the same
// pass at the normal refeed cadence. The robot still follows
// its issued command. Its first possible response is a locally visible
// missing cube plus normal latency, or an empty contact at the wrist.
export function playerRelease(
  command: Plan,
  p: Plan,
  peers: Forecast,
  elapsed: number,
  waiting?: number,
  seen?: number,
  ready?: number,
  previous?: number,
) {
  const incoming = command.incoming
  if (!incoming || !thrown(command.c) || !Number.isFinite(p.feedStart) ||
      (command.req.throwElapsed !== undefined && waiting === undefined) || command.req.deflection ||
      !(command.req.throwSeed ?? command.c.seed) || command.lostThrow) return
  const cue = waiting ?? p.feedStart
  const start = incoming.at(0)
  const [x, y, z] = start.cargo
  const center = new Vector3(x, y + grip('cube'), z)
  const q = new Quaternion(...start.quaternion).multiply(new Quaternion(...incoming.printFrame(0)))
  const probe = cubeBumpers(peers)
  const interval = reloadInterval(command)
  const first = Math.max(cue, ready ?? -Infinity)
  let i = waiting === undefined || first > 0 ? 0 : Math.floor(-first / interval + 1e-9) + 1
  let check = first + interval * i
  const last = Math.max(cue, command.intakeStart - incoming.duration)
  const camera = exposures(p, peers, cue, Math.max(0, cue + 0.02), elapsed, previous)
  let end = Math.min(stop(p), seen === undefined ? Infinity : seen + latency)
  for (;;) {
    // Once the empty exposure is in transit the drive will brake before
    // the old intake. A player who is now ready may still release.
    const attempt = check <= last || (seen !== undefined && check >= seen) ? check : Infinity
    const exposure = seen === undefined ? camera.next : Infinity
    if (Math.min(attempt, exposure) >= end) break
    if (attempt <= exposure) {
      if (probe(attempt, center, q) > 0)
        return attempt === cue ? undefined : { cue, release: attempt }
      check = first + interval * ++i
    } else if (camera.see()) {
      seen = exposure
      end = Math.min(end, exposure + latency)
    }
  }
  return { cue, time: end }
}

// A late pass has the same ballistic trajectory, print and resting pose.
// It must have settled before the original intake window to use this path.
export function delayedRelease(p: Plan, release?: number): Plan {
  if (release === undefined) return p
  return {
    ...p,
    queuedAt: Number.isFinite(p.feedStart) ? p.feedStart : undefined,
    feedStart: release,
    sample(t) {
      const s = p.sample(t)
      if (t >= p.intakeStart) return s
      const { cargo, bank, roll, cargoYaw } = p.incoming!.at(t - release)
      return { ...s, cargo, bank, roll, cargoYaw: cargoYaw + s.face }
    },
  }
}
