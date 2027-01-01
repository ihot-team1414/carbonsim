import { linkCount, values } from './gridPoints'
export { linkCount } from './gridPoints'
import { firstFeasible, rankByRate } from '../../shared/planning'
import { alternatePickups, draw } from './variation'
import type { AllyPickup } from './alliance'
import type { GridAgreement } from './agreement'
import { measuredBrake } from './braking'
import { lanePath, preferredLane, UnreachableRoute } from './navigation'
import {
  DRIVE_SPEED,
  DRIVE_ACCEL,
  defaults,
  nearest,
  matches,
  thrown,
  windUp,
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
import { landings, passAt } from './handling'
import { onSlice, slice, type Base } from './physics'

type Node = Pick<Config, 'row' | 'col' | 'section'>
// A driver can pin the scoring node and still let Auto change the pickup.
// Only a full board allows it to select another scoring node as well.
export type AutoTargets = Match | 'pickup'
export function fixedAgreement(value?: GridAgreement) {
  return value && !Object.isFrozen(value) ? Object.freeze([...value]) : value
}
export function sameAgreement(a?: GridAgreement, b?: GridAgreement) {
  return a === b || !!(a && b && a.length === b.length && a.every((team, i) => b[i] === team))
}
export const idOf = (c: Node) => c.row * 9 + (c.section + 1) * 3 + c.col
export function nodeInfo(n: number): Node {
  return { row: Math.floor(n / 9), col: n % 3, section: Math.floor((n % 9) / 3) - 1 }
}
export function sameSource(a: Config, b: Config) {
  return (
    thrown(a) === thrown(b) &&
    a.piece === b.piece &&
    a.source === b.source &&
    a.pickupVariant === b.pickupVariant &&
    (a.source !== 'floor' || a.side === b.side)
  )
}
function driveSeconds(a: Base, b: Base, passage: Config['passage']) {
  const d = Math.hypot(a.x - b.x, a.z - b.z)
  if (d < 0.001) return 0
  try {
    const path = lanePath(
      folded(a.x, a.z),
      folded(b.x, b.z),
      false,
      preferredLane(a.x, b.x, passage),
    )
    return (
      path?.minTime ??
      Math.max(0.35, (1.875 * d) / DRIVE_SPEED, Math.sqrt((d * 5.774) / DRIVE_ACCEL))
    )
  } catch (error) {
    // The measured brake or a different grip can still open this route.
    // Rank it last and let the full solve decide.
    if (error instanceof UnreachableRoute) return Infinity
    throw error
  }
}
export type Placement = Config & {
  teammate?: Omit<AllyPickup, 'piece'>
}
export type TeammateScore = { time: number; placement: Placement }
export type Scoreboard = {
  scores: { has(id: number): boolean }
  gain: Match['gain']
  canScore: Match['canScore']
}
export class Match {
  scores = new Map<number, Placement>()
  private owners?: GridAgreement
  constructor(agreement?: GridAgreement) {
    this.agreement = agreement
  }
  get agreement() {
    return this.owners
  }
  set agreement(value: GridAgreement | undefined) {
    this.owners = fixedAgreement(value)
  }
  // Column assignments are fixed before driving. They never change in
  // response to a bumper, a forecast, or which team scores first.
  canScore(id: number, team = 1414) {
    return (
      Number.isInteger(id) &&
      id >= 0 &&
      id < 27 &&
      (!this.agreement || this.agreement[id % 9] === team)
    )
  }
  get remaining() {
    if (!this.agreement) return 27 - this.scores.size
    let open = 0
    for (let id = 0; id < 27; id++) if (this.canScore(id) && !this.scores.has(id)) open++
    return open
  }
  get full() {
    return this.remaining === 0
  }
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
  // An independent field scoreboard can mark a completed node even
  // outside camera range. It exposes no positions, pickups or identities.
  scoreboard(): Scoreboard {
    return {
      scores: { has: (id) => this.scores.has(id) },
      gain: (node) => this.gain(node),
      canScore: (id, team) => this.canScore(id, team),
    }
  }
  reset() {
    this.scores.clear()
  }
  record(p: Plan) {
    if (!Number.isFinite(p.settled) || !p.flight.scored) return
    // The field decides which node a piece is in, whatever the plan was.
    this.count(p.landed ?? idOf(p.c), p.c)
  }
  count(id: number, c: Config) {
    if (this.canScore(id) && !this.scores.has(id)) this.scores.set(id, { ...c, ...nodeInfo(id) })
  }
  // The chassis stop fixes the column. Both shelves can supply either
  // piece, but a known chute cone or field cube cannot change in transit.
  recordDelivery(pickup: AllyPickup, z: number, reserved?: number, bouncing?: number) {
    const { piece: observed, ...teammate } = pickup
    const lane = nearest('cone', 2, z)
    if (!this.canScore(idOf(lane), pickup.team)) return
    const piece =
      pickup.source === 'chute'
        ? 'cone'
        : pickup.source === 'field'
          ? 'cube'
          : (observed ?? (lane.col === 1 ? 'cube' : 'cone'))
    // Keep the projected node unavailable, but count only seated pieces
    // when comparing the links this delivery can complete right now.
    const settled = bouncing === undefined ? this : this.copy()
    if (bouncing !== undefined) settled.scores.delete(bouncing)
    let best = 0
    let chosen: Node | undefined
    for (let row = 0; row < 3; row++) {
      const node = { ...lane, row }
      const id = idOf(node)
      if (id === reserved || id === bouncing || !matches(piece, row, lane.col)) continue
      const { total } = settled.gain(node)
      if (total > best) {
        best = total
        chosen = node
      }
    }
    if (!chosen) return
    const source = pickup.source === 'chute' ? 'low' : pickup.source === 'field' ? 'floor' : 'high'
    const placement: Placement = {
      ...defaults,
      ...chosen,
      piece,
      source,
      distance: minReach(piece),
      teammate,
    }
    if (source === 'high' && (pickup.source === 'shelf-left') !== (piece === 'cone'))
      placement.pickupVariant = 'otherShelf'
    this.scores.set(idOf(chosen), placement)
    return placement
  }
  /** Credit what the field has counted for 1414 by some time in a run, and take
   *  back what has fallen off. The piece may have been let go in an earlier run. */
  recordLandings(p: Plan, through: number) {
    const credited: { time: number; placement: Placement }[] = [],
      lost: Placement[] = []
    for (const { time, node, kind, counts } of landings(p, through)) {
      const mine = this.scores.get(node)
      if (!counts) {
        if (mine && !mine.teammate) {
          this.scores.delete(node)
          // It may have come and gone within this very run.
          const just = credited.findIndex((c) => c.placement === mine)
          if (just >= 0) credited.splice(just, 1)
          else lost.push(mine)
        }
        continue
      }
      if (!this.canScore(node) || mine) continue
      const placement: Placement = { ...p.c, piece: kind, ...nodeInfo(node) }
      this.scores.set(node, placement)
      credited.push({ time, placement })
    }
    return { credited, lost }
  }
  // A solve includes the whole drive. Only commit the prefix that played,
  // including on a failed attempt or a handoff before 1414's stow ends.
  recordTeammates(p: Plan, through: number) {
    for (const { time, placement } of p.teammateScores ?? []) {
      if (time > through) break
      const id = idOf(placement)
      if (placement.teammate && this.canScore(id, placement.teammate.team) && !this.scores.has(id))
        this.scores.set(id, placement)
    }
  }
  /** The board as it stands at some time in a run. */
  at(p: Plan, through: number) {
    const board = this.withTeammates(p, through)
    board.recordLandings(p, through)
    return board
  }
  copy() {
    const copy = new Match(this.agreement)
    copy.scores = new Map(this.scores)
    return copy
  }
  withTeammates(p: Plan, through: number) {
    const board = this.copy()
    board.recordTeammates(p, through)
    return board
  }
  // Reserve the target for the planner without awarding a point before the
  // piece has come to rest. Until then nobody knows whether it will count.
  projected(p: Plan, through = p.total) {
    const future = this.at(p, through)
    const id = idOf(p.c)
    // It may have come to rest already, on the floor or in another node.
    const settled = through >= p.total - 1e-9 && (p.fell || (p.landed ?? id) !== id)
    if (p.free <= through && !settled && this.canScore(id) && !future.scores.has(id))
      future.scores.set(id, p.c)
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
      let pick: Base
      try {
        pick =
          c.source === 'floor'
            ? floorApproach(option, base.x, base.z, base.yaw)
            : startingBase(option)
      } catch (error) {
        if (error instanceof UnreachableRoute) continue
        throw error
      }
      // Rounded times for the default mechanism at each station. These
      // estimates rank options only. Execution solves each joint anew.
      const pickupSeconds = {
        low: { cone: 1.31, cube: 2.17 },
        high: { cone: 3.29, cube: 1.84 },
        floor: { cone: 2.1, cube: 2.51 },
      }
      const pickup = driveSeconds(base, pick, c.passage) + pickupSeconds[c.source][piece]
      for (let id = 0; id < 27; id++) {
        const node = nodeInfo(id)
        if (!this.canScore(id) || this.scores.has(id) || !matches(piece, node.row, node.col))
          continue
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
    return rankByRate(
      candidates,
      (c) => c.gain.total,
      (c) => c.seconds,
    )
  }
  nearestOpen(piece: Config['piece'], row: number, z: number) {
    let best: Node | undefined
    let dist = Infinity
    for (let i = 8; i >= 0; i--) {
      const n = nodeInfo(row * 9 + i)
      if (!this.canScore(idOf(n)) || this.scores.has(idOf(n)) || !matches(piece, row, n.col))
        continue
      const gap = Math.abs(z - laneZ(n.section, n.col))
      if (gap < dist) {
        best = n
        dist = gap
      }
    }
    return best
  }
  next(c: Config) {
    if (this.canScore(idOf(c)) && !this.scores.has(idOf(c)) && matches(c.piece, c.row, c.col))
      return c
    return this.choices(c, startingBase(c), false)[0]?.config ?? null
  }
  auto(c: Config, base: Base, brake?: Request['brake']) {
    if (this.full) return null
    // Vary the grid standoff by a few centimetres. The scoring IK still
    // has to put the piece on the same post for each actual chassis stop.
    const stop = c.seed ? { ...c, gap: 0.064 * draw(c.seed, 4) ** 2 } : c
    // Rank both piece types at the preferred source before trying the
    // other stations. Only cones slide down the chute.
    // At the low station the allowed alternatives depend on the assigned
    // piece, which can differ from the piece on the previous delivery.
    const alternatives =
      stop.source === 'low'
        ? (['cone', 'cube'] as const).flatMap((piece) =>
            alternatePickups({
              ...stop,
              piece,
              distance: piece === stop.piece ? stop.distance : minReach(piece),
            }),
          )
        : alternatePickups(stop)
    for (const pickup of [stop, ...alternatives]) {
      const choices = this.choices(pickup, base, pickup === stop || stop.source !== 'low')
      const result = firstFeasible(
        choices,
        ({ config }) => {
          const p: Plan = plan(config, { mode: 'cycle', ...base, brake })
          if (this.agreement) p.agreement = this.agreement
          return p
        },
        () => true,
      )
      if (result) return result
    }
    throw Error('No remaining target is reachable with these limits.')
  }
}
// A closed approach, including an unreachable floor piece after a strike,
// can still leave a player feed open for the same piece type and node.
export function alternatePickupPlan(c: Config, req: Request) {
  return firstFeasible(
    alternatePickups(c),
    (other) => {
      const next = plan(other, req)
      if (next.flight.scored) return next
    },
    // The same barrier can also block this shelf.
    () => true,
  )
}
// A driver can pin a node whose preferred pickup cannot be reached from
// the current pose. Preserve the node, seed and measured brake on retry.
export function autoPickup(c: Config, req: Request) {
  try {
    return plan(c, req)
  } catch (error) {
    if (
      req.mode === 'cycle' &&
      !req.roundTrip &&
      !req.deflection &&
      req.throwElapsed === undefined
    ) {
      const next = alternatePickupPlan(c, req)
      if (next) return next
    }
    throw error
  }
}
export function fromBase(c: Config, base: Base, held = false, across?: number) {
  return plan(c, { mode: held ? 'score' : 'cycle', ...base, across: held ? across : undefined })
}
export function endBase(p: Plan, at = p.total): Base {
  const { q, yaw } = p.robot(at)
  return { x: q[3], z: q[4], yaw }
}
// The piece no longer touches the intake. The driver can back out while it
// bounces, provided the next path starts at the measured dock with no twist.
// Whether it will stay on its node is not known yet and must not matter here.
export function launchTime(p: Plan) {
  if (!Number.isFinite(p.free) || p.free > p.total || p.req.roundTrip) return p.total
  const t =
    p.c.moveArmWhileDriving === false ? p.stowed : Math.min(p.free + 0.02, p.settled, p.stowed)
  const s = p.robot(t)
  const before = p.robot(t - 0.001)
  // Motors and tyres leave a robot that stands at its dock a little off it.
  const near = p.pieces
    ? { speed: 0.12, off: 0.03, yaw: 0.04 }
    : { speed: 1e-5, off: 1e-5, yaw: 1e-5 }
  if (
    s.speed > near.speed ||
    Math.hypot(p.dock[3] - s.q[3], p.dock[4] - s.q[4]) > near.off ||
    Math.abs(Math.atan2(Math.sin(s.yaw), Math.cos(s.yaw))) > near.yaw ||
    Math.abs(before.yaw - s.yaw) > near.yaw * 0.01
  )
    return p.total
  return p.pieces ? Math.min(p.total, onSlice(t + slice / 2)) : t
}

// Carry the unfinished empty retraction into the next drive, preserving
// joint angles and speeds even if the old plan ends in a Settle phase.
export function departure(p: Plan, t: number): Request['brake'] {
  if (t < p.free || t >= p.stowed) return
  const observed = p.observedAt?.(t)
  const stow = (observed?.plan ?? p).phases.find((phase) => phase.name === 'Stow')
  const from = observed?.elapsed ?? t
  if (!stow || from < stow.start || from >= stow.end) return
  const { q, yaw } = p.robot(t)
  const left = stow.end - from
  const at = (s: number): Pose => {
    const joints = stow.tail?.(left - s) ?? stow.at(from + s)
    return [joints[0], joints[1], joints[2], q[3], q[4]]
  }
  const phase: Phase = {
    ...stow,
    name: 'Retract',
    start: 0,
    end: left,
    at,
    tail: undefined,
    yaw: () => yaw,
    speed: () => 0,
  }
  return { phase, final: at(phase.end), vx: 0, vz: 0, omega: 0 }
}
// Continue along the already checked route while shedding speed. The
// progress function starts with derivative one and ends with derivative
// zero. Reversing the reach on a stopped chassis clears an empty intake.
function stopBeforeRedirect(p: Plan, t: number): Request['brake'] {
  const now = p.robot(t)
  if (p.observedAt) return measuredBrake(p, t, now.held)
  if (!t && p.req.brake) return p.req.brake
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
    last = p.robot(finalTime)
  const retreat = reach ? phase : undefined
  const retreatTime = retreat ? retreat.end - retreat.start : 0
  const rest = folded(last.q[3], last.q[4])
  const at = (s: number): Pose => {
    if (s <= duration) {
      const q = p.robot(coast(Math.max(0, s))).q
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
    measuredExit: phase.measuredExit,
    loaded: now.held,
    start: 0,
    end: duration + retreatTime,
    peak: phase.peak,
    at,
    yaw: (s) => p.robot(coast(Math.max(0, Math.min(s, duration)))).yaw,
    speed: (s) => {
      if (s >= duration) return 0
      const u = Math.max(0, s / duration)
      return p.robot(coast(u * duration)).speed * (runOut ? 1 : 1 - u * u * (3 - 2 * u))
    },
  }
  return { phase: brake, vx, vz, omega: yawRate, final: rest }
}
export function redirect(
  p: Plan,
  t: number,
  c: Config,
  mode: Request['mode'],
  automatic = false,
): Plan | null {
  if (p.agreement && !new Match(p.agreement).canScore(idOf(c))) return null
  const state = p.robot(t)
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
  const cue = p.cue ?? p.feedStart
  // A manual edit can pin a new destination once this pass is known.
  // While the image is pending, defer the same edits for a clear,
  // delayed or missing pass. The player's private clock is not a cue.
  if (cue <= t && t < p.grab && thrown(p.c) && p.observedAt && t < (p.sightedAt ?? Infinity))
    return null
  const released = !!p.incoming && t >= p.feedStart && t < p.grab
  if (released && !sameSource(p.c, c)) return null
  const brake = stopBeforeRedirect(p, t)
  const issued = p.observedAt?.(t)
  const observed = issued?.plan ?? p
  const pass = released ? passAt(p, t) : undefined
  const waiting =
    !released && !state.held && observed.incoming && sameSource(observed.c, c) && t < p.feedStart
  // The player keeps to the time of the call, even if the drive has lost some.
  const signal = waiting ? Math.max(0, cue - t) : undefined
  const solve = automatic ? autoPickup : plan
  const next: Plan = solve(c, {
    mode: state.held ? 'score' : mode,
    across: state.held ? p.sample(t).grasp?.position[2] : undefined,
    throwElapsed: released ? (pass?.age ?? t - p.feedStart) : undefined,
    throwSeed: released || waiting ? observed.req.throwSeed : undefined,
    signal,
    winding: (signal !== undefined && signal < windUp) || undefined,
    deflection: released ? pass?.seen?.flight : undefined,
    x: state.q[3],
    z: state.q[4],
    yaw: state.yaw,
    brake,
  })
  if (p.agreement) next.agreement = p.agreement
  return next
}
