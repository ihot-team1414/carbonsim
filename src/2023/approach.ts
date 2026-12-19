import { CUBE_ENTRY, FLOOR_CUBE_INTAKE, SHELF_CLEARANCE } from './intake'
import { type Base, dynamics, wheelbase } from './physics'
import {
  RAD,
  thrown,
  type Config,
  type Pose,
  BUMPER,
  extent,
  fk,
  cubeExtent,
  CUBE_FEED,
  clamp,
  ik,
  jointTime,
  smooth,
  ROLLER_HALF_WIDTH,
  WRIST_HALF_WIDTH,
} from './kinematics'
import { FIELD_CENTER_X, FIELD_MIN_Z, FIELD_MAX_Z, GRID, HIGH_X, LOW_X } from './fieldLayout'
import { terrainPose } from './terrain'
import { otherHalf, type Robot } from './avoidance'
import type { Phase, Request } from './motion'

const { abs, cos, sin, max, min, hypot, tan } = Math
type Ground = ReturnType<typeof terrainPose>
// An approach has a known heading, stopping point and forecast. Manual
// handoffs and departures still use the lower, tucked-arm speed.
export const EXTEND_SPEED = 4.55
export const BUMPER_EXIT_SPEED = 2.75
// Reserve the final brake for lining up the tool. Before this point
// steering and contact tracking can overlap a moving shoulder.
export const FINAL_ALIGNMENT = 0.6

// Outer edges of 2023 field tape (NAUO11–14) and divider faces.
export const community = (x: number, z: number, r = 0) =>
  (x + r >= -1.9574 && z - r <= 1.2748) || (x + r >= -0.4112 && z - r <= 2.739274)
export const loading = (x: number, z: number, r = 0) =>
  (x - r <= -6.8812 && z + r >= 3.9856) || (x - r <= -10.234 && z + r >= 2.751974)

// Project the load point down the grade in the same local axes as the
// wheel contacts. Retain the 28 mm margin used by the flat-ground model.
export function reachUsage(load: ReturnType<typeof dynamics>, ground: Ground) {
  if (ground.surface === 'carpet') return load.usage
  const fore = load.pressure - load.cy * tan(ground.pitch)
  const side = load.roll + load.cy * tan(ground.roll)
  return max(load.usage, max(abs(fore), abs(side)) / (wheelbase - 0.028))
}

// Forward edge measured from the swerve centre, including the seated piece.
export function toolFront(q: Pose, c: Config, loaded: boolean, f = fk(q, c.piece)) {
  const cargo = c.piece === 'cone' ? 0.122 : cubeExtent(f.pitch)
  return max(f.wx + 0.081, f.mx + 0.074, f.ex + 0.065, loaded ? f.x + cargo : q[3]) - q[3]
}

// Signed separation of the exposed rectangle and a peer's oriented body.
// Test both axes of each rectangle. A narrow miss with the chassis can
// still be a direct strike on the roller axle or the carried game piece.
function toolGap(x: number, z: number, yaw: number, reach: number, width: number, b: Base) {
  const dx = b.x - x,
    dz = b.z - z
  const half = (reach - BUMPER) / 2
  const along = dx * cos(yaw) + dz * sin(yaw) - (BUMPER + half)
  const side = dz * cos(yaw) - dx * sin(yaw)
  const c = cos(b.yaw - yaw),
    s = sin(b.yaw - yaw)
  const r = otherHalf * (abs(c) + abs(s))
  return max(
    abs(along) - half - r,
    abs(side) - width - r,
    abs(c * along + s * side) - otherHalf - half * abs(c) - width * abs(s),
    abs(c * side - s * along) - otherHalf - half * abs(s) - width * abs(c),
  )
}

export function reachGap(x: number, z: number, yaw: number, front: number, peers: Robot[]) {
  let gap = Infinity
  if (front <= BUMPER) return gap
  for (const b of peers) {
    if (abs(x - b.x) > front + 1.5 || abs(z - b.z) > front + 1.5) continue
    gap = min(gap, toolGap(x, z, yaw, front, WRIST_HALF_WIDTH, b) - (b.uncertainty ?? 0))
  }
  return gap
}

// The exposed section of the arm sweeps a rectangle from the bumper to
// the furthest joint, roller or cargo edge. Project it into field space
// before checking the two dividers, rails and moving bumper footprints.
export function sweptClear(
  q: Pose,
  c: Config,
  loaded: boolean,
  heading: number,
  yaw: number,
  speed: number,
  ground: Ground,
  peers?: Base[],
  onPeerBlock?: () => void,
) {
  const f = fk(q, c.piece)
  const cargo = loaded ? (c.piece === 'cone' ? 0.122 : cubeExtent(f.pitch)) : 0
  const front = toolFront(q, c, loaded, f)
  const out = front - BUMPER
  if (out <= 0) return true
  const error = abs(yaw - heading)
  // Open part way at speed. Limit the lateral sweep still needed to
  // square up, and reserve the long reach for the slower part of the run.
  if (error > 0.4 || out * sin(error) > 0.085 || out > 0.18 + 0.61 * (EXTEND_SPEED - speed))
    return false

  let width = WRIST_HALF_WIDTH,
    reach = front
  let safeHeight = Infinity
  if (ground.surface !== 'carpet') {
    const top = max(f.ey, f.wy, f.my, loaded ? f.y : 0)
    const low = min(f.wy - 0.081, f.my - 0.074, loaded ? f.y - cargo : Infinity)
    const side = abs(sin(ground.roll))
    width += top * side
    reach += max(0, -sin(ground.pitch)) * (top + width * side)
    // Keep low tools clear of the deck while the front wheels drop.
    safeHeight =
      ground.height +
      low * cos(ground.roll) * cos(ground.pitch) -
      WRIST_HALF_WIDTH * side +
      min(0, sin(ground.pitch)) * front
    if (safeHeight < 0.33) return false
  }
  const half = (reach - BUMPER) / 2
  const x = q[3] + (BUMPER + half) * cos(yaw)
  const z = q[4] + (BUMPER + half) * sin(yaw)
  const dx = half * abs(cos(yaw)) + width * abs(sin(yaw))
  const dz = half * abs(sin(yaw)) + width * abs(cos(yaw))
  if (z - dz < FIELD_MIN_Z) return false
  // The wide part is at the wrist. Use the narrower axle at the nose
  // for oblique grips beside the rail. The chute has its own aperture.
  const atChute =
    !loaded && c.source === 'low' && !thrown(c) && abs(q[3] - LOW_X) < 0.42 && error < 0.01
  if (z + dz > FIELD_MAX_Z && !atChute) {
    if (loaded) return false
    const wrist = q[4] + (f.wx - q[3]) * sin(yaw)
    const roller = q[4] + (f.mx - q[3]) * sin(yaw)
    const end = 0.024 + 0.067 * abs(sin(f.pitch * RAD))
    if (
      wrist + WRIST_HALF_WIDTH * abs(cos(yaw)) + 0.081 > FIELD_MAX_Z ||
      roller + ROLLER_HALF_WIDTH * abs(cos(yaw)) + end * abs(sin(yaw)) > FIELD_MAX_Z
    )
      return false
  }
  if (z + dz > 2.739 && z - dz < 2.752 && (x + dx > -0.411 || x - dx < -10.234)) return false
  // While descending, only sweep above the front shelf and stop short
  // of the first post. The planar grid checks take over on level carpet.
  if (
    x + dx > GRID &&
    (error > 0.025 || (ground.surface !== 'carpet' && (x + dx > GRID + 0.54 || safeHeight < 0.68)))
  )
    return false
  if (x - dx < HIGH_X && error > 0.01) return false
  if (!peers) return true
  for (const b of peers) {
    if (toolGap(q[3], q[4], yaw, reach, width, b) <= 0.02) {
      onPeerBlock?.()
      return false
    }
  }
  return true
}

// Look back from the predicted stop along the traffic-adjusted spline.
// Even a short wrist move starts several metres out when space permits.
// Stretch the checked arm profile without retiming the drive.
export function approachPhase(
  c: Config,
  drive: Phase,
  reach: Phase,
  clear: (q: Pose) => boolean,
  predict?: Request['predict'],
  cursor = 0,
): Phase | undefined {
  const stop = drive.end,
    duration = reach.end - reach.start
  const heading = drive.yaw(stop)
  const grid = reach.name === 'Deploy'
  const cubePickup = reach.name === 'Approach' && c.piece === 'cube'
  // Allow for the larger deflection under braking at shelf height.
  // Lower through the last 180 ms with the full horizontal reach.
  const shelf = c.source === 'high'
  const descent = shelf ? 0.18 : FLOOR_CUBE_INTAKE
  const height = CUBE_FEED - CUBE_ENTRY + (shelf ? SHELF_CLEARANCE : 0)
  const settle = grid ? 0.08 : c.piece === 'cube' ? 0.37 : 0.15
  const dt = 0.005
  const window = min(1.78, stop - drive.start - dt, stop - cursor)
  const distances = [0]
  let prev = drive.at(stop)
  const origin = drive.at(drive.start)
  // For a local alignment correction, finish squaring up first.
  const local = hypot(origin[3] - prev[3], origin[4] - prev[4]) < 2 * BUMPER
  const road: Ground[] = []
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
      remaining > (grid ? 4.2 : 3.8) ||
      community(mirror, z, radius) ||
      loading(mirror, z, radius) ||
      drive.speed(t) > EXTEND_SPEED ||
      // Start only after the last tire is clear of a ramp. Looking
      // backwards also excludes opening before a subsequent crossing.
      (road[i] = terrainPose(x, z, yaw)).surface === 'charge station' ||
      (local && abs(yaw - heading) > 1e-9)
    )
      break
    distances.push(remaining)
    prev = q
  }
  const peers: Base[][] = []
  const available = distances.length - 1
  const ramp = 0.18
  let yielding = false
  const onPeerBlock = () => {
    yielding = true
  }
  // Reject conflicting windows cheaply, then verify every 5 ms. The
  // chassis, terrain and peer clocks are common to every possible start.
  function check(steps: number, regular = steps, pivot = 0) {
    const start = stop - steps * dt,
      overlap = regular * dt,
      original = stop - overlap,
      extra = original - start
    // Finish the horizontal reach before the final brake. Keep the
    // original duration on short runs.
    const span = max(duration, overlap - settle)
    const raising = min(span, settle)
    // Stretch just the opening stroke. Integrating a smoothstep in rate
    // around the intersection of the two clocks rejoins the checked wrist
    // motion at the original position, velocity and acceleration.
    const rate = pivot ? pivot / (pivot + extra) : 1
    let unreachable = false
    const armAt = (t: number) => {
      let elapsed = t - original
      if (pivot && elapsed < pivot + ramp / 2) {
        const u = max(0, (elapsed - pivot) / ramp + 0.5)
        elapsed = rate * (t - start) + (1 - rate) * ramp * u ** 3 * (1 - u / 2)
      }
      const q = reach.at(reach.start + (elapsed * duration) / span)
      if (!cubePickup || elapsed <= span - raising || t >= stop) return q
      // The entry pose clears the rounded shoulder only when aligned.
      // Extend over the flat top first. Lower through the final brake
      // without changing horizontal reach, pitch or the intake clock.
      const rise = smooth(clamp(1 - (span - elapsed) / raising, 0, 1))
      const lower = smooth(clamp((stop - t) / descent, 0, 1))
      const lift = height * rise * lower
      const f = fk(q, c.piece)
      const raised = ik(f.x, f.y + lift, f.pitch, -1, c.piece, q[3], q[4])
      if (!raised) unreachable = true
      return raised ?? q
    }
    if (pivot) {
      const a = fk(armAt(start), c.piece)
      const b = fk(armAt(original), c.piece)
      if (hypot(b.mx - a.mx, b.my - a.my) < 0.05) return
    }
    const at = (t: number): Pose => {
      const arm = armAt(t)
      const base = drive.at(min(t, stop))
      return [arm[0], arm[1], arm[2], base[3], base[4]]
    }
    let peak = 0
    const valid = (i: number, q: Pose, t: number, yaw: number) =>
      clear(q) &&
      sweptClear(
        q,
        c,
        reach.loaded,
        heading,
        yaw,
        drive.speed(t),
        (road[i] ??= terrainPose(q[3], q[4], yaw)),
        predict && (peers[i] ??= predict(t)),
        onPeerBlock,
      )
    for (let i = 0; i <= steps; i += 8) {
      const t = stop - i * dt
      if (!valid(i, at(t), t, drive.yaw(t))) return
    }
    let before = at(start - dt),
      q = at(start)
    for (let i = steps; i >= 0; i--) {
      const t = stop - i * dt,
        yaw = drive.yaw(t)
      if (i % 8 && !valid(i, q, t, yaw)) return
      const left = drive.yaw(t - dt),
        right = drive.yaw(min(stop, t + dt))
      const after = at(stop - (i - 1) * dt)
      // A diagonal move can enter and leave the corner of a neighbouring
      // node between two drive samples. Resolve the lateral sweep at 1 ms
      // wherever the mechanism can already reach the grid.
      if (i && grid && q[3] > GRID - 1.8 && abs(after[4] - q[4]) > 0.0001) {
        for (let sub = 1; sub < 5; sub++) if (!clear(at(t + (dt * sub) / 5))) return
      }
      // The chassis can clear a divider or finish turning between ticks.
      // Leave room for one arm step at the current position and heading.
      if (i && pivot) {
        const ahead: Pose = [after[0], after[1], after[2], q[3], q[4]]
        if (!valid(i, ahead, t, yaw)) return
      }
      // The original fitter bounded joint speed before the raised arc.
      // Recheck it here. Dynamics below includes its new acceleration.
      // A cruise at the fitter's padded limit can round a few ulps above it
      // when differencing absolute poses. Allow one picosecond of roundoff.
      if (cubePickup && (unreachable || jointTime(before, q) * 1.001 > dt + 1e-12)) return
      const load = dynamics(
        c,
        reach.loaded,
        before,
        q,
        after,
        dt,
        yaw,
        (right - left) / (2 * dt),
        (right + left - 2 * yaw) / dt ** 2,
      )
      before = q
      q = after
      peak = max(peak, reachUsage(load, road[i]))
      if (peak > 0.986) break
    }
    if (peak <= 0.986)
      return {
        ...reach,
        start,
        end: max(stop, original + duration),
        at,
        yaw: (t: number) => drive.yaw(min(t, stop)),
        speed: (t: number) => (t >= stop ? 0 : drive.speed(t)),
        peak: max(peak, reach.peak),
        approach: {
          distance: distances[steps],
          stop,
          duration,
          // Do not skip the moving descent when a guard reverses the arm.
          span: (cubePickup ? max(span, overlap) : span) + extra,
          retryRate: span / duration,
          // Only the level interval between two strokes is at rest. Short
          // approaches can overlap the descent and have no pause at all.
          pause: cubePickup && span < overlap - descent
            ? { lead: overlap - span, descent: descent }
            : undefined,
        },
      }
  }
  for (let steps = available; steps >= 6; steps -= max(2, Math.ceil(steps * 0.075))) {
    const normal = check(steps)
    if (!normal) continue
    // Preserve ordinary reaches and waits for crossing robots. If the arm
    // is confined to the final metre, try progressively less early travel.
    if (distances[steps] >= 1 || (available - steps) * dt <= ramp) return normal
    const latest = min(normal.approach.span, steps * dt) - ramp
    for (let pivot = latest; !yielding && pivot >= ramp / 2; pivot *= 0.75) {
      const earlier = check(available, steps, pivot)
      if (earlier) return earlier
    }
    return normal
  }
}
