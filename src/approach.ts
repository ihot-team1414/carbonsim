import { type Base, dynamics } from './physics'
import {
  thrown,
  type Config,
  type Pose,
  BUMPER,
  extent,
  fk,
  inside,
  cubeExtent,
} from './kinematics'
import { FIELD_CENTER_X } from './fieldLayout'
import { terrainPose } from './terrain'
import { otherHalf } from './avoidance'
import type { Phase, Request } from './motion'

const { abs, cos, sin, max, min, hypot } = Math
// Shoulder preparation may begin at speed. The intake and its load must
// stay inside the bumper until we have slowed down and finished turning.
export const EXTEND_SPEED = 3.8
export const BUMPER_EXIT_SPEED = 2.75

// Outer edges of 2023 field tape (NAUO11–14) and divider faces. A centre
// crossing is a planning cue, not permission to reach across a barrier.
export const community = (x: number, z: number, r = 0) =>
  (x + r >= -1.9574 && z - r <= 1.2748) || (x + r >= -0.4112 && z - r <= 2.739274)
export const loading = (x: number, z: number, r = 0) =>
  (x - r <= -6.8812 && z + r >= 3.9856) || (x - r <= -10.234 && z + r >= 2.751974)

// Project the exposed intake, links and cargo onto the field. Test the
// resulting oriented rectangle against each recorded robot on both sets
// of separating axes. Do not assume the space above a bumper is clear.
function sweptClear(q: Pose, c: Config, loaded: boolean, yaw: number, peers: Base[]) {
  const f = fk(q, c.piece)
  const front =
    max(
      f.wx + 0.081,
      f.mx + 0.074,
      f.ex + 0.065,
      loaded ? f.x + (c.piece === 'cone' ? 0.122 : cubeExtent(f.pitch)) : q[3],
    ) - q[3]
  const half = (front - BUMPER) / 2
  if (half <= 0) return true
  const x = q[3] + (BUMPER + half) * cos(yaw)
  const z = q[4] + (BUMPER + half) * sin(yaw)
  for (const b of peers) {
    const dx = b.x - x,
      dz = b.z - z
    const separated = (a: number) =>
      abs(dx * cos(a) + dz * sin(a)) >
      half * abs(cos(a - yaw)) +
        0.27 * abs(sin(a - yaw)) +
        otherHalf * (abs(cos(a - b.yaw)) + abs(sin(a - b.yaw))) +
        0.02
    if (![yaw, yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2].some(separated)) return false
  }
  return true
}

// Walk backwards along the final, traffic-adjusted drive. The arm can
// start a little early and stretch its checked, rest-to-rest profile to
// meet the chassis at the stop. Never compress the arm or retime the base.
export function approachPhase(
  c: Config,
  drive: Phase,
  reach: Phase,
  clear: (q: Pose) => boolean,
  predict?: Request['predict'],
): Phase | undefined {
  const stop = drive.end,
    duration = reach.end - reach.start
  const heading = drive.yaw(stop)
  const grid = reach.name === 'Deploy',
    floor = !grid && (c.source === 'floor' || thrown(c))
  const dt = 0.005
  const window = min(1.45, 1.24 * duration, stop - drive.start - dt)
  const distances = [0]
  let prev = drive.at(stop)
  const origin = drive.at(drive.start)
  // For a local alignment correction, finish squaring up first.
  const local = hypot(origin[3] - prev[3], origin[4] - prev[4]) < 2 * BUMPER
  for (let i = 1; i * dt <= window; i++) {
    const t = stop - i * dt,
      q = drive.at(t),
      x = q[3],
      z = q[4]
    const remaining = distances[i - 1] + hypot(x - prev[3], z - prev[4])
    const yaw = drive.yaw(t),
      mirror = 2 * FIELD_CENTER_X - x,
      radius = extent(yaw)
    if (
      remaining > (floor ? 0.9 : 2.4) ||
      (grid ? !community(x, z) : !floor && !loading(x, z)) ||
      community(mirror, z, radius) ||
      loading(mirror, z, radius) ||
      terrainPose(x, z, yaw).surface !== 'carpet' ||
      drive.speed(t) > EXTEND_SPEED ||
      (local && abs(yaw - heading) > 1e-9) ||
      drive.speed(t) + 1e-7 < drive.speed(t + dt)
    )
      break
    distances.push(remaining)
    prev = q
  }
  const peers: Base[][] = []
  for (let steps = distances.length - 1; steps >= 6; steps -= max(2, Math.ceil(steps * 0.06))) {
    const overlap = steps * dt,
      start = stop - overlap
    const span = max(duration, overlap)
    const at = (t: number): Pose => {
      const arm = reach.at(reach.start + ((t - start) * duration) / span)
      const base = drive.at(min(t, stop))
      return [arm[0], arm[1], arm[2], base[3], base[4]]
    }
    let peak = 0
    for (let i = steps; i >= 0; i--) {
      const t = stop - i * dt,
        q = at(t),
        yaw = drive.yaw(t)
      if (
        !clear(q) ||
        (!inside(q, c.piece, reach.loaded) &&
          (abs(yaw - heading) > 1e-9 ||
            drive.speed(t) > BUMPER_EXIT_SPEED - 0.02 ||
            (predict && !sweptClear(q, c, reach.loaded, yaw, (peers[i] ??= predict(t))))))
      ) {
        peak = Infinity
        break
      }
      const left = drive.yaw(t - dt),
        right = drive.yaw(min(stop, t + dt))
      const load = dynamics(
        c,
        reach.loaded,
        at(t - dt),
        q,
        at(t + dt),
        dt,
        yaw,
        (right - left) / (2 * dt),
        (right + left - 2 * yaw) / dt ** 2,
      )
      peak = max(peak, load.usage)
      if (peak > 0.986) break
    }
    if (peak <= 0.986)
      return {
        ...reach,
        start,
        end: max(stop, start + duration),
        at,
        yaw: (t) => drive.yaw(min(t, stop)),
        speed: (t) => (t >= stop ? 0 : drive.speed(t)),
        peak: max(peak, reach.peak),
        approach: { distance: distances[steps], stop },
      }
  }
}
