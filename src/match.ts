import { draw } from './variation'
import { measuredBrake } from './braking'
import { lanePath, preferredLane } from './navigation'
import {
  DRIVE_SPEED,
  DRIVE_ACCEL,
  matches,
  thrown,
  minReach,
  plan,
  GRID,
  BUMPER,
  laneZ,
  startingBase,
  floorApproach,
  folded,
  type Phase,
  type Config,
  type Plan,
  type Pose,
  type Request,
} from './motion'
import type { Base } from './physics'

type Node = Pick<Config, 'row' | 'col' | 'section'>
export const idOf = (c: Node) => c.row * 9 + (c.section + 1) * 3 + c.col
export function nodeInfo(n: number): Node {
  return { row: Math.floor(n / 9), col: n % 3, section: Math.floor((n % 9) / 3) - 1 }
}
export function sameSource(a: Config, b: Config) {
  return (
    thrown(a) === thrown(b) &&
    a.piece === b.piece &&
    a.source === b.source &&
    (a.source !== 'floor' || a.side === b.side)
  )
}
// FIRST 2023 manual §6.4.1 and Table 6-2. This continuous cycling drill
// uses TELEOP values. A run of six scores two links, four still scores one.
const values = [5, 3, 2]
export function linkCount(occupied: ReadonlySet<number>) {
  let links = 0
  for (let row = 0; row < 3; row++) {
    let run = 0
    for (let i = 0; i < 9; i++) {
      run = occupied.has(9 * row + i) ? run + 1 : 0
      if (run === 3) {
        links++
        run = 0
      }
    }
  }
  return links
}
function driveSeconds(a: Base, b: Base, passage: Config['passage']) {
  const d = Math.hypot(a.x - b.x, a.z - b.z)
  if (d < 0.001) return 0
  const path = lanePath(folded(a.x, a.z), folded(b.x, b.z), false, preferredLane(a.x, b.x, passage))
  return (
    path?.minTime ?? Math.max(0.35, (1.875 * d) / DRIVE_SPEED, Math.sqrt((d * 5.774) / DRIVE_ACCEL))
  )
}
export type Placement = Config & {
  landing?: { cargo: number[]; roll: number; printFrame?: Plan['printFrame'] }
}
export class Match {
  scores = new Map<number, Placement>()
  get links() {
    return linkCount(new Set(this.scores.keys()))
  }
  get points() {
    return [...this.scores.values()].reduce((total, c) => total + values[c.row], this.links * 5)
  }
  gain(c: Node) {
    const occupied = new Set(this.scores.keys())
    if (occupied.has(idOf(c))) return { place: 0, bonus: 0, total: 0 }
    occupied.add(idOf(c))
    const place = values[c.row],
      bonus = 5 * (linkCount(occupied) - this.links)
    return { place, bonus, total: place + bonus }
  }
  reset() {
    this.scores.clear()
  }
  record(p: Plan) {
    if (!Number.isFinite(p.settled) || !p.flight.scored) return
    if (this.scores.has(idOf(p.c))) return
    const { cargo, roll } = p.sample(p.settled)
    this.scores.set(idOf(p.c), { ...p.c, landing: { cargo, roll, printFrame: p.printFrame } })
  }
  // Reserve the target for the planner without awarding a point before
  // the free body has actually come to rest.
  projected(p: Plan) {
    const future = new Match()
    future.scores = new Map(this.scores)
    future.record(p)
    return future
  }
  // Compare legal next cycles by marginal points per estimated second.
  // Route costs include detours and the chosen loading station. Only the
  // winning goal needs the full IK, contact and motor timing pass.
  choices(c: Config, base: Base, allowSwap = true) {
    const routes = new Map<string, number>()
    const candidates = []
    for (const piece of ['cone', 'cube'] as const) {
      if ((!allowSwap || c.loose) && c.piece !== piece) continue
      const option = { ...c, piece, distance: piece === c.piece ? c.distance : minReach(piece) }
      const pick =
        c.source === 'floor'
          ? floorApproach(option, base.x, base.z, base.yaw)
          : startingBase(option)
      // Rounded times for the default mechanism at each station. These
      // estimates rank options only. Execution solves each joint anew.
      const pickupSeconds = {
        low: { cone: 1.31, cube: 1.66 },
        high: { cone: 3.29, cube: 1.84 },
        floor: { cone: 2.1, cube: 2.51 },
      }
      const pickup =
        driveSeconds(base, pick, c.passage) +
        (thrown(option) ? 2.17 : pickupSeconds[c.source][piece])
      for (let id = 0; id < 27; id++) {
        const node = nodeInfo(id)
        if (this.scores.has(id) || !matches(piece, node.row, node.col)) continue
        const here = { ...option, ...node }
        const dock = { x: GRID - BUMPER - c.gap, z: laneZ(node.section, node.col), yaw: 0 }
        const key = piece + ':' + dock.z
        if (!routes.has(key)) routes.set(key, driveSeconds(pick, dock, c.passage))
        const seconds =
          pickup +
          routes.get(key)! +
          (piece === 'cone' ? [2, 1.89, 1.85] : [1.63, 1.4, 1.41])[node.row]
        const gain = this.gain(node)
        // In a close call, a small difference in a driver's travel-time
        // estimate can change which open column looks best.
        const estimate = c.seed ? seconds * (0.974 + 0.052 * draw(c.seed, 10 + id)) : seconds
        candidates.push({ config: here, seconds: estimate, gain, rate: gain.total / estimate })
      }
    }
    return candidates.sort(
      (a, b) => b.rate - a.rate || b.gain.total - a.gain.total || a.seconds - b.seconds,
    )
  }
  nearestOpen(piece: Config['piece'], row: number, z: number) {
    let best: Node | undefined
    let dist = Infinity
    for (let i = 8; i >= 0; i--) {
      const n = nodeInfo(row * 9 + i)
      if (this.scores.has(idOf(n)) || !matches(piece, row, n.col)) continue
      const gap = Math.abs(z - laneZ(n.section, n.col))
      if (gap < dist) {
        best = n
        dist = gap
      }
    }
    return best
  }
  next(c: Config) {
    if (!this.scores.has(idOf(c)) && matches(c.piece, c.row, c.col)) return c
    return this.choices(c, startingBase(c), false)[0]?.config ?? null
  }
  auto(c: Config, base: Base, brake?: Request['brake']) {
    // Vary the grid standoff by a few centimetres. The scoring IK still
    // has to put the piece on the same post for each actual chassis stop.
    const stop = c.seed ? { ...c, gap: 0.064 * draw(c.seed, 4) ** 2 } : c
    for (const candidate of this.choices(stop, base)) {
      try {
        return plan(candidate.config, { mode: 'cycle', ...base, brake })
      } catch {
        continue
      }
    }
    if (this.scores.size < 27) throw Error('No remaining target is reachable with these limits.')
    return null
  }
}
export function fromBase(c: Config, base: Base, held = false, printFrame?: Plan['printFrame']) {
  return plan(c, {
    mode: held ? 'score' : 'cycle',
    ...base,
    printFrame: held ? printFrame : undefined,
  })
}
export function endBase(p: Plan, at = p.total): Base {
  const { q, yaw } = p.sample(at)
  return { x: q[3], z: q[4], yaw }
}
// The piece no longer touches the intake. The driver can back out while it
// bounces, provided the next path starts at the measured dock with no twist.
export function launchTime(p: Plan) {
  if (!Number.isFinite(p.free) || !p.flight.scored || p.req.roundTrip) return p.total
  const t = Math.min(p.free + 0.02, p.settled, p.stowed)
  const s = p.sample(t)
  const before = p.sample(t - 0.001)
  if (
    s.speed > 1e-5 ||
    Math.hypot(p.dock[3] - s.q[3], p.dock[4] - s.q[4]) > 1e-5 ||
    Math.abs(Math.atan2(Math.sin(s.yaw), Math.cos(s.yaw))) > 1e-5 ||
    Math.abs(before.yaw - s.yaw) > 1e-7
  )
    return p.total
  return t
}

// Carry the unfinished empty retraction into the next drive, preserving
// joint angles and speeds even if the old plan ends in a Settle phase.
export function departure(p: Plan, t: number): Request['brake'] {
  if (t < p.free || t >= p.stowed) return
  const observed = p.observedAt?.(t)
  const stow = (observed?.plan ?? p).phases.find((phase) => phase.name === 'Stow')
  const from = observed?.elapsed ?? t
  if (!stow || from < stow.start || from >= stow.end) return
  const { q, yaw } = p.sample(t)
  const at = (s: number): Pose => {
    const joints = stow.at(from + s)
    return [joints[0], joints[1], joints[2], q[3], q[4]]
  }
  const phase: Phase = {
    ...stow,
    name: 'Retract',
    start: 0,
    end: stow.end - from,
    at,
    yaw: () => yaw,
    speed: () => 0,
  }
  return { phase, final: at(phase.end), vx: 0, vz: 0, omega: 0 }
}
// Continue along the already checked route while shedding speed. The
// progress function starts with derivative one and ends with derivative
// zero. Reversing the reach on a stopped chassis clears an empty intake.
function stopBeforeRedirect(p: Plan, t: number): Request['brake'] {
  const now = p.sample(t)
  if (p.observedAt) return measuredBrake(p, t, now.held)
  const phase = now.phase
  const dt = 0.002
  const vx = (phase.at(t + dt)[3] - phase.at(t - dt)[3]) / (2 * dt)
  const vz = (phase.at(t + dt)[4] - phase.at(t - dt)[4]) / (2 * dt)
  const yawRate = (phase.yaw(t + dt) - phase.yaw(t - dt)) / (2 * dt)
  // A second request while braking keeps only the unused portion of
  // the first brake. Its terminal pose is already clear and folded.
  if (phase.name === 'Redirect' && phase.speed(phase.end) < 1e-5) {
    const remainder: Phase = {
      ...phase,
      start: 0,
      end: phase.end - t,
      at: (s) => phase.at(t + s),
      yaw: (s) => phase.yaw(t + s),
      speed: (s) => phase.speed(t + s),
    }
    return { phase: remainder, vx, vz, omega: yawRate, final: phase.at(phase.end) }
  }
  const reach = phase.name === 'Approach' || phase.name === 'Deploy'
  let end = phase.end
  const follow = p.phases[p.phases.indexOf(phase) + 1]
  // A phase boundary may already be inside the overlapping braking ramp.
  const seconds = Math.max(0.16, now.speed * 0.31, Math.abs(yawRate) * 0.22)
  if (
    end - t < seconds &&
    follow &&
    phase.speed(end) > 0 &&
    ['Drive', 'To pickup', 'Return', 'Strafe'].includes(follow.name)
  ) {
    end = follow.end
  }
  if (!reach && end - t < seconds && follow && ['Approach', 'Deploy'].includes(follow.name)) {
    while (end < follow.end && follow.speed(end) > 0.0001) end += 0.005
  }
  const runOut = reach || end - t < seconds
  const duration = runOut ? end - t : seconds
  function coast(s: number) {
    if (runOut) return t + s
    const u = s / seconds
    return t + seconds * (u - u ** 3 + 0.5 * u ** 4)
  }
  const finalTime = coast(duration),
    last = p.sample(finalTime)
  const retreat = reach ? phase : undefined
  const retreatTime = retreat ? retreat.end - retreat.start : 0
  const rest = folded(last.q[3], last.q[4])
  const at = (s: number): Pose => {
    if (s <= duration) {
      const q = p.sample(coast(Math.max(0, s))).q
      // Do not begin a cancelled reach just because the previous chassis
      // trajectory decelerated inside the overlapping arm phase.
      return !reach && finalTime > phase.end ? folded(q[3], q[4]) : q
    }
    if (!retreat) return rest
    const u = Math.min(1, (s - duration) / retreatTime)
    const r = retreat.at(retreat.end - u * retreatTime)
    return [r[0], r[1], r[2], rest[3], rest[4]]
  }
  const brake: Phase = {
    name: 'Redirect',
    loaded: now.held,
    start: 0,
    end: duration + retreatTime,
    peak: phase.peak,
    at,
    yaw: (s) => p.sample(coast(Math.max(0, Math.min(s, duration)))).yaw,
    speed: (s) => {
      if (s >= duration) return 0
      const u = Math.max(0, s / duration)
      return p.sample(coast(u * duration)).speed * (runOut ? 1 : 1 - u * u * (3 - 2 * u))
    },
  }
  return { phase: brake, vx, vz, omega: yawRate, final: rest }
}
export function redirect(p: Plan, t: number, c: Config, mode: Request['mode']): Plan | null {
  const state = p.sample(t)
  // Never swap a piece in the rollers or interrupt a release.
  if (state.held && !sameSource(p.c, c)) return null
  if (
    ![
      'Drive',
      'To pickup',
      'Return',
      'Approach',
      'Strafe',
      'Turn',
      'Square',
      'Brake',
      'Deploy',
      'Redirect',
      'Turn space',
    ].includes(state.phase.name)
  )
    return null
  if (state.held && state.phase.name === 'Deploy') return null
  const released = !!p.incoming && t >= p.feedStart && t < p.grab
  if (released && !sameSource(p.c, c)) return null
  const brake = stopBeforeRedirect(p, t)
  const observed = p.observedAt?.(t).plan ?? p
  return plan(c, {
    mode: state.held ? 'score' : mode,
    printFrame: state.held ? p.printFrame : undefined,
    throwElapsed: released ? t - p.feedStart : undefined,
    throwSeed: released ? p.req.throwSeed : undefined,
    deflection: released ? observed.req.deflection : undefined,
    x: state.q[3],
    z: state.q[4],
    yaw: state.yaw,
    brake,
  })
}
