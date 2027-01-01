import type { Forecast } from './avoidance'
import type { AllianceWorld } from './alliance'
import {
  enter,
  observedDrive,
  restoreContact,
  type ContactData,
  type Continuation,
} from './contacts'
import { endBase, idOf, nodeInfo, sameAgreement, type AutoTargets, Match } from './match'
import { Loading, pickupRequest } from './loading'
import { Scoring, scoreOptions, scoreRequest } from './scoring'
import { passAt, Pieces, type PieceRecord } from './handling'
import { freshPiece, replacementCube } from './recovery'
import { measuredBrake } from './braking'
import {
  brakeTail,
  extent,
  standing,
  plan,
  thrown,
  withdrawFrom,
  type Plan,
  type Phase,
  type Request,
} from './motion'
import { fieldClear } from './navigation'
import { coast, type Seen } from './rollouts'
import { chase, trackCube, trackMiss } from './search'

type Response = ReturnType<typeof observedDrive>
export type Stage = { start: number; command: Plan; plan: Plan; response: Response }
export type Run = { plan: Plan; impacts: Response; stages: Stage[] }
/** One stage as it was driven, and what the robot decided at the end of it. */
export type Recording<T = ContactData> = {
  contact: T
  /** The camera showed the cube somewhere else, or an empty spot. */
  seen?: Seen
  missing?: true
  /** The wheels came up empty, or the piece fell out of them. */
  missed?: true
  /** It had slipped, and the wheels caught it again. */
  caught?: true
  abandoned?: true
  target?: number
  pickup?: Plan['c']
  throwSeed?: number
  parked?: Request['parked']
  lanes?: Request['lanes']
  /** Wait and watch, because nothing leads to the cube from here. */
  tracking?: true
  next?: Plan['prepared']
}

// A pinned cube or a closed pickup ends the attempt empty. Where the cube went
// still belongs to the run that was driven.
function abandon(p: Plan): Plan {
  return {
    ...p,
    lostThrow: true,
    missed: false,
    grab: Infinity,
    driveStart: Infinity,
    deploy: Infinity,
    drop: Infinity,
    free: Infinity,
    settled: Infinity,
    stowed: Infinity,
    flight: { ...p.flight, scored: false },
  }
}

// Go after a cube where it was last seen to be heading.
function follow(p: Plan, item: Recording): Plan {
  const flight = item.seen && coast(item.seen)
  if (!flight || item.tracking) return trackCube(p, flight)
  try {
    const next = plan(p.c, chase(p, flight), item.next)
    item.next = next.prepared
    return next
  } catch (error) {
    if (
      item.next ||
      !(error instanceof Error) ||
      !/(clear|obstruct|room to turn|divider blocks|approach)/i.test(error.message)
    )
      throw error
    item.tracking = true
    return trackCube(p, flight)
  }
}
/** The command that a recorded decision led to, or nothing if the run ended. */
function decided(run: Plan, item: Recording): Plan | undefined {
  if (item.abandoned) return
  if (item.seen || item.missing) return follow(run, item)
  if (item.missed) return trackMiss(run)
  if (item.caught) return plan(run.c, scoreRequest(run), item.next)
  if (item.pickup) {
    const request = pickupRequest(run)
    if (item.throwSeed !== undefined) request.throwSeed = item.throwSeed
    return plan(item.pickup, { ...request, parked: item.parked }, item.next)
  }
  if (item.target !== undefined)
    return plan(
      { ...run.c, ...nodeInfo(item.target) },
      { ...scoreRequest(run), lanes: item.lanes, parked: item.parked },
      item.next,
    )
}

// Join the measured attempts on a single scrub clock. The pieces need no
// joining. They are on one tape from the first stage to the last.
export function playback(stages: Stage[]): Run {
  const end = stages.at(-1)!
  if (stages.length === 1) return { plan: end.plan, impacts: end.response, stages }
  const first = stages[0].plan
  // When the player let go, and when the wheels took hold, may each belong to
  // an earlier stage than the last.
  const feed = stages.find((s) => s.plan.feedStart <= s.plan.total) ?? end
  const call = stages.findLast((s) => s.plan.cue !== undefined)
  const sighting = stages.find((s) => s.plan.sightedAt !== undefined)
  // A change of scoring node starts with a loaded arm. Keep the real pickup.
  const pickup = stages.findLast((s) => s.plan.grab <= s.plan.total && s.plan.grab > 0) ?? end
  const { plan: p, start } = end
  const phases: Phase[] = []
  for (const stage of stages) {
    const shift = stage.start
    for (const ph of stage.plan.phases)
      phases.push({
        ...ph,
        start: shift + ph.start,
        end: shift + ph.end,
        approach: ph.approach && { ...ph.approach, stop: shift + ph.approach.stop },
        at: (t) => ph.at(t - shift),
        yaw: (t) => ph.yaw(t - shift),
        speed: (t) => ph.speed(t - shift),
      })
  }
  const active = (t: number) => stages.findLast((s) => s.start <= t) ?? stages[0]
  // Subtracting a long approach from an exact grip timestamp can round
  // one ulp below it. Preserve the right-hand state of every handoff.
  const eventTimes = ({ plan: p, start }: Stage) =>
    new Map(
      [
        p.grab,
        p.drop,
        p.intakeStart,
        p.deploy,
        p.free,
        p.settled,
        p.stowed,
        p.total,
        ...(p.teammateScores?.map((s) => s.time) ?? []),
        ...p.phases.map((ph) => ph.start),
      ].map((t) => [t + start, t]),
    )
  const events = new Map(stages.map((s) => [s, eventTimes(s)]))
  const local = (s: Stage, t: number) => events.get(s)!.get(t) ?? t - s.start
  const phaseAt = (t: number) => phases.find((ph) => t < ph.end) ?? phases.at(-1)!
  const combined: Plan = {
    ...p,
    teammateScores: stages.some((s) => s.plan.teammateScores)
      ? stages.flatMap(({ start, plan }) =>
          (plan.teammateScores ?? [])
            .filter((e) => e.time <= plan.total)
            .map(({ time, placement }) => ({ time: start + time, placement })),
        )
      : undefined,
    alliesAt(t) {
      const s = active(t)
      return s.plan.alliesAt?.(local(s, t))
    },
    initial: first.initial,
    phases,
    req: {
      ...first.req,
      throwSeed: pickup.plan.req.throwSeed,
      deflection: pickup.plan.req.deflection,
    },
    incoming: pickup.plan.incoming,
    pick: pickup.plan.pick,
    total: start + p.total,
    feedStart: feed.start + feed.plan.feedStart,
    cue: call && call.start + call.plan.cue!,
    sightedAt: sighting && sighting.start + sighting.plan.sightedAt!,
    grab: pickup.start + pickup.plan.grab,
    bottom: pickup.start + pickup.plan.bottom,
    reachStart: pickup.start + pickup.plan.reachStart,
    intakeStart: pickup.start + pickup.plan.intakeStart,
    driveStart: pickup.start + pickup.plan.driveStart,
    deploy: start + p.deploy,
    drop: start + p.drop,
    free: start + p.free,
    settled: start + p.settled,
    stowed: start + p.stowed,
    pieces: p.pieces && {
      ...p.pieces,
      piece: {
        ...p.pieces.piece,
        origin: p.pieces.piece.origin - start,
        notes: stages.flatMap(({ start, plan }) =>
          (plan.pieces?.piece.notes ?? []).map(
            ([t, note]) => [t + start, note] as PieceRecord['notes'][number],
          ),
        ),
      },
    },
    recorded(t) {
      const s = active(t)
      return s.plan.recorded(local(s, t))
    },
    expected(t) {
      const s = active(t)
      return s.plan.expected(local(s, t))
    },
    robot(t) {
      const s = active(t)
      return { ...s.plan.robot(local(s, t)), phase: phaseAt(t) }
    },
    sample(t) {
      const s = active(t)
      return { ...s.plan.sample(local(s, t)), phase: phaseAt(t) }
    },
    forces(t) {
      const s = active(t)
      return s.plan.forces(local(s, t))
    },
    observedAt(t, readTwist) {
      const s = active(t)
      return (
        s.plan.observedAt?.(
          local(s, t),
          readTwist,
          readTwist ? { start: s.start, time: t } : undefined,
        ) ?? { plan: s.command, elapsed: local(s, t) }
      )
    },
    historyAt(t) {
      const s = active(t)
      return s.plan.historyAt?.(local(s, t))
    },
    estimateAt(t, smooth) {
      const s = active(t)
      return s.plan.estimateAt?.(local(s, t), smooth)
    },
  }
  const source = stages.findLast((s) => s.response)!.response
  const firstHit = stages.find((s) => s.response.first && s.response.first.time <= s.plan.total)
  // A camera update can split an impact and its HUD readout across two
  // commands. Keep the last impact and peak error at each actual cut.
  type Hit = NonNullable<typeof source>['last']
  const history = new Map<Stage, { last: Hit; peak: number }>()
  let last: Hit,
    peak = 0
  for (const stage of stages) {
    history.set(stage, { last, peak })
    const { response, plan, start } = stage
    const hit = response.sample(plan.total)?.last
    if (hit) last = { ...hit, time: hit.time + start }
    peak = Math.max(peak, response.offsetAt(plan.total))
  }
  const impacts = {
    ...source,
    plan: combined,
    clock(t: number) {
      const stage = active(t)
      return stage.start + stage.response.clock(local(stage, t))
    },
    aligned: end.response.aligned,
    unaligned: start + end.response.unaligned,
    maxOffset: peak,
    offsetAt(t: number) {
      const s = active(t)
      return Math.max(history.get(s)!.peak, s.response.offsetAt(local(s, t)))
    },
    first: firstHit && {
      ...firstHit.response.first!,
      time: firstHit.start + firstHit.response.first!.time,
    },
    last,
    sample(t: number) {
      const s = active(t)
      const b = s.response.sample(local(s, t))
      if (!b || !s.start) return b
      const last = b.last ? { ...b.last, time: b.last.time + s.start } : history.get(s)!.last
      return { ...b, last }
    },
  }
  return { plan: combined, impacts, stages }
}

function assigned(command: Plan, board?: Match): Plan {
  if (!board?.agreement) return command
  if (command.req.mode !== 'pickup' && !board.canScore(idOf(command.c)))
    throw Error('The selected column belongs to another robot.')
  return command.agreement === board.agreement
    ? command
    : { ...command, agreement: board.agreement }
}

// Run a single attempt in time order, moving the pieces along with the robots.
// Each stage lasts until the robot learns something that changes its mind. Only
// an Auto assignment supplies open nodes. A driver-selected destination stays.
export function checkRoute(
  p: Plan,
  worldAt: AllianceWorld,
  cursor = 0,
  assist = true,
  sink?: (recording: Recording[]) => void,
  initial?: Continuation,
  targets?: AutoTargets,
): Run {
  let board = targets === 'pickup' ? undefined : targets
  if (board && !board.agreement && p.agreement) {
    board = board.copy()
    board.agreement = p.agreement
  }
  const field = worldAt.alliance
  const played = field && ((field.board ?? board)?.copy() ?? new Match())
  if (played) played.agreement = field?.agreement ?? played.agreement ?? p.agreement
  // A pinned delivery can outlive a field switch. Its column lock must
  // survive every subsequent revision even when scoring is switched off.
  const assignment = played ?? board ?? (p.agreement && new Match(p.agreement))
  const recording: Recording[] = []
  const stages: Stage[] = []
  const pieces = new Pieces(enter(p, worldAt, cursor, initial))
  if (initial?.clearGrid) pieces.clearGrid()
  let switches = 0
  let command = p,
    elapsed = 0
  try {
    for (;;) {
      const start = elapsed
      command = assigned(command, assignment)
      const world: Forecast = (t) => worldAt(start + t)
      // A throw can interrupt a fully integrated trial. Only let the next
      // stage see the scores through that cut, never the discarded suffix.
      const previous = stages.at(-1)?.plan
      if (previous) played?.recordTeammates(previous, previous.total)
      const shared = field && { roster: field.roster, board: played!.copy() }
      const scoring =
        assist && board && switches < 3 && !command.req.roundTrip && command.req.mode !== 'pickup'
          ? new Scoring((shared?.board ?? board).scoreboard(), switches)
          : undefined
      const canChange =
        !!targets &&
        !command.req.deflection &&
        command.req.throwElapsed === undefined &&
        command.req.mode === 'cycle' &&
        !command.c.preferredPickup
      const watchPass = command.incoming && thrown(command.c) && !command.lostThrow
      const loading = assist && (canChange || watchPass) ? new Loading(canChange) : undefined
      let contact!: ContactData
      const response = observedDrive(
        command,
        world,
        cursor,
        assist,
        (d) => {
          contact = d
        },
        initial,
        Infinity,
        scoring,
        loading,
        shared,
        pieces,
      )
      const item: Recording = { contact }
      let run = response.plan
      const chosen = loading?.chosen ?? scoring?.chosen
      const { ended } = contact.piece
      if (loading?.blocked) item.abandoned = true
      else if (response.news?.type === 'missing') item.missing = true
      else if (response.news) item.seen = response.news.flight.seen
      else if (ended === 'missed' || ended === 'dropped') item.missed = true
      else if (ended === 'caught') item.caught = true
      else if (loading?.chosen) {
        item.pickup = loading.chosen.c
        item.throwSeed = loading.chosen.req.throwSeed
        item.parked = loading.chosen.req.parked
      } else if (chosen) {
        item.target = idOf(chosen.c)
        item.parked = chosen.req.parked
        item.lanes = chosen.req.lanes
        // Subsequent corrections stay on the grid face. The last
        // one requires a sustained stall beside an open column.
        switches++
      }
      if (chosen) item.next = chosen.prepared
      // A bumper can tow an unreachable cube along the rail for seconds. Follow
      // it once, but do not restart the same empty withdrawal on every image.
      if (item.seen && command.lostThrow && thrown(command.c)) {
        const tries = stages.filter((s) => s.command.lostThrow).length
        if (tries > 3) item.abandoned = true
      }
      recording.push(item)
      const next = chosen ?? decided(run, item)
      if (item.abandoned || (!next && command.lostThrow)) run = abandon(run)
      const measured = run === response.plan ? response : { ...response, plan: run }
      stages.push({ start, command, plan: run, response: measured })
      if (!next) break
      elapsed += run.total
      // Everything carries on from the measured instant, on the camera's clock.
      const { camera, peers, allies } = response.plan.historyAt!(run.total)!
      initial = { camera, peers, allies, own: response.sample(run.total)!.own }
      command = next
      cursor = 0
    }
  } finally {
    pieces.field.free()
  }
  sink?.(recording)
  return playback(stages)
}

// Replay the exact commands chosen by the worker. No traffic recording, sensor
// input or physics is needed for this reconstruction.
export function restoreRun(p: Plan, recording: Recording[]): Run {
  const stages: Stage[] = []
  // The transfer unfreezes arrays. Keep one immutable agreement across
  // every diversion, even if a subsequent stage has no contact samples.
  const assignment = new Match(
    p.agreement ?? recording.find((r) => r.contact.agreement)?.contact.agreement,
  )
  let command = p,
    start = 0
  for (const item of recording) {
    const { contact } = item
    if (contact.agreement && !sameAgreement(assignment.agreement, contact.agreement))
      throw Error('Replay does not match the active column assignment.')
    command = assigned(command, assignment)
    let response: Response = { ...restoreContact(command, contact), news: undefined }
    let run = response.plan
    const next = decided(run, item)
    if (item.abandoned || (!next && command.lostThrow))
      response = { ...response, plan: (run = abandon(run)) }
    stages.push({ start, command, plan: run, response })
    if (!next) break
    start += run.total
    command = next
  }
  return playback(stages)
}

// An unreachable or out-of-field throw cannot grant a grip. Keep the
// assignment and the seed of the next delivery intact. Only after the
// failed attempt ends can the player feed a different cube.
export function retryThrow(p: Plan) {
  const next = retryCube(p)
  if (p.agreement) next.agreement = p.agreement
  return next
}

function retryCube(p: Plan): Plan {
  if (!p.lostThrow || p.sample(p.total).held) throw Error('The current throw is still in play.')
  const request: Request = {
    mode: p.req.mode,
    ...endBase(p),
    brake: measuredBrake(p, p.total, false),
    exitSpeed: p.req.exitSpeed,
  }
  return replacementCube(p, request)
}

export function rejoin(p: Plan, board?: Match) {
  const end = standing(p)
  const x = end.q[3],
    z = end.q[4],
    yaw = end.yaw
  const before = p.sample(p.total - 0.01)
  const brake = !fieldClear(x, z, extent(yaw))
    ? measuredBrake(p, p.total, end.held)
    : (withdrawFrom(end.q, yaw, p.c, end.held) ??
      brakeTail(p.c, x, z, yaw, (x - before.q[3]) * 100, (z - before.q[4]) * 100, end.held))
  const released = !!p.incoming && !end.held && p.total >= p.feedStart
  const pass = released ? passAt(p, p.total) : undefined
  const req: Request = {
    mode: end.held ? 'score' : p.req.mode,
    across: end.held ? end.grasp?.position[2] : undefined,
    x,
    z,
    yaw,
    brake,
    throwElapsed: pass?.age,
    throwSeed: released ? p.req.throwSeed : undefined,
    deflection: pass?.seen?.flight,
  }
  if (board && !end.held && !released && !p.c.loose && req.mode === 'cycle') {
    const next = board.auto(p.c, { x, z, yaw }, brake)
    if (next) return next
  }
  function retry(c: Plan['c']) {
    const next: Plan = plan(c, req)
    next.agreement = board ? board.agreement : p.agreement
    return next
  }
  if (board && end.held) {
    const view = p.estimateAt?.(p.total) ?? { time: 0, tracks: [], predict: () => [] }
    const own = { x, z, yaw, vx: (x - before.q[3]) * 100, vz: (z - before.q[4]) * 100 }
    for (const { id } of scoreOptions(board.scoreboard(), p, own, view)) {
      if (id === idOf(p.c)) continue
      try {
        return retry({ ...p.c, ...nodeInfo(id) })
      } catch {
        /* Try the next compatible node. */
      }
    }
  }
  const target = board?.agreement && req.mode !== 'pickup' ? board.next(p.c) : p.c
  if (!target) throw Error('No open node in 1414’s columns fits this piece.')
  try {
    return retry(target)
  } catch (error) {
    // Nothing leads to that piece from here. Leave it and get another one.
    if (end.held || !target.loose) throw error
    return freshPiece(target, req)
  }
}
