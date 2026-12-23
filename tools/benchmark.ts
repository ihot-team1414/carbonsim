// bun tools/benchmark.ts [seed] [cycles] [match index] [team index]
// Mirror Auto's handoffs, observations and collision clock. The launch
// interval starts at the preceding release and ends at 0.2 m/s.
import { loadPhysics } from '../shared/physics/rigid'
import { Traffic } from '../src/2023/traffic'
import { terrainPose } from '../src/2023/terrain'
import { Match, departure, endBase, idOf, launchTime } from '../src/2023/match'
import {
  defaults,
  startingBase,
  blocked,
  inside,
  RAD,
  fk,
  folded,
  type Plan,
} from '../src/2023/motion'
import { trafficRisk } from '../src/2023/avoidance'
import { draw, nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { checkRoute, retryThrow, rejoin } from '../src/2023/rejoin'
import { resumeSource, retryMiss } from '../src/2023/recovery'
import { openingTime } from '../src/2023/opening'
import { Compliance } from '../src/2023/compliance'
import { routeClear } from '../tests/routeClearance'

await loadPhysics()

const seed = Number(process.argv[2] ?? 0) >>> 0
const cycles = Number(process.argv[3] ?? 27)
const index = Number(
  process.argv[4] ?? (seed ? Math.floor(draw(seed, 5) * zebraMatches.length) : 0),
)
const recording = zebraMatches[index]
const team = recording.teams[Number(process.argv[5] ?? 0)].team
const traffic = new Traffic(true, recording, team)
const initial = { ...defaults, seed, toss: true }
// What counts, and what the next plan may aim for while a piece still falls.
let match = new Match(),
  open = match
const arm = new Compliance(seed)
const start = startingBase(initial)
let raw = match.auto(initial, start)!
traffic.now = openingTime(seed, traffic.replay.at, recording.period, start, traffic.now, raw)
let seconds = 0,
  near = Infinity,
  elapsed = 0,
  distance = 0,
  slow = 0,
  peak = 0,
  hits = 0,
  adjustments = 0,
  retries = 0,
  fallen = 0,
  prior = 0,
  flex = 0,
  sway = 0,
  twist = 0
const launches: number[] = []
const step = 0.005
const fieldTolerance = 2e-6 // Total overlap in metres, matching the 5 ms pace check.
let previous: { plan: Plan; base: Plan; time: number } | undefined
for (let n = 1; n <= cycles; n++) {
  const before = performance.now()
  const initial = previous?.plan.historyAt?.(previous.time)
  const candidate = traffic.start(raw, 0, open, true, initial?.camera)
  const epoch = traffic.timeAt(0)
  const world = traffic.world()
  const {
    plan: base,
    impacts,
    stages,
  } = checkRoute(candidate, world, 0, true, undefined, initial, open)
  if (impacts?.last) hits++
  const planning = performance.now() - before
  if (base.lostThrow || base.missed || impacts?.aligned === false) {
    if (++retries > cycles) throw Error('No progress after repeated attempts')
    if (base.flight.scored || Number.isFinite(base.free))
      throw Error('Scored on a blocked approach')
    // Only the piece from before this attempt may still come to rest in it.
    const counted = match.recordLandings(base, base.total).credited
    if (counted.some(({ placement }) => idOf(placement) === idOf(base.c)))
      throw Error('False points')
    open = match
    const end = base.sample(base.total)
    traffic.sample(base.total)
    seconds += base.total
    const attempt = base.lostThrow
      ? retryThrow(base)
      : base.missed
        ? retryMiss(base)
        : rejoin(base, match)
    if (attempt.sample(0).q.some((v, i) => Math.abs(v - end.q[i]) > 0.00001))
      throw Error('Discontinuous retry')
    console.error(
      'Retry',
      n,
      base.c.seed,
      base.lostThrow ? 'lost' : base.missed ? 'no grip' : 'blocked',
      base.total,
    )
    previous = { plan: base, time: base.total, base }
    raw = attempt
    n--
    continue
  }
  if (!Number.isFinite(base.free)) throw Error('Never let go at node ' + idOf(base.c))
  const handoff = n === cycles ? base.total : launchTime(base)
  if (previous) arm.handoff(previous.plan, previous.time, base, previous.base)
  let gap = Infinity,
    moved = Infinity,
    turns = stages.length - 1
  for (const stage of stages) {
    for (const intent of stage.response?.intents ?? []) {
      if (intent.time > stage.plan.total) break
      if (intent.goal < 1 || intent.knots.some((k) => Math.hypot(k.x, k.z) > 0.03)) turns++
    }
  }
  const tucked = fk(folded(), base.c.piece)
  const lead: Partial<Record<'Approach' | 'Deploy', number>> = {}
  const p = base
  for (let i = 0; i * step < handoff; i++) {
    const t = i * step
    const s = p.sample(t)
    const { q, yaw, speed, phase, held } = s
    if (speed >= 0.2 && moved === Infinity) moved = t
    if (!routeClear(s, p.c.piece, fieldTolerance)) {
      // Diagnose the same chassis without the arm or load only after the full check fails.
      const bumper = { q: folded(q[3], q[4]), yaw, held: false }
      const reason = routeClear(bumper, p.c.piece, fieldTolerance)
        ? 'Insufficient turning room for exposed arm or load'
        : 'Bumper failed field clearance'
      throw Error(reason + ' on lap ' + n + ' at ' + t)
    }
    if (terrainPose(q[3], q[4], yaw).surface === 'charge station' && !inside(q, p.c.piece, held))
      throw Error('Arm out on charge station on lap ' + n + ' at ' + t)
    const d = trafficRisk({ x: q[3], z: q[4], yaw }, impacts?.sample(t)?.peers ?? world(t))
    gap = Math.min(gap, d)
    // Measure the distance left when the rollers have actually moved
    // 5 cm relative to the frame, independent of phase boundaries.
    if (
      (phase.name === 'Approach' || phase.name === 'Deploy') &&
      lead[phase.name] === undefined &&
      Math.hypot(s.f.mx - q[3] - tucked.mx, s.f.my - tucked.my) >= 0.05
    ) {
      const command = p.observedAt?.(t).plan ?? p
      const dock = phase.name === 'Deploy' ? command.dock : command.pick
      lead[phase.name] = Math.hypot(dock[3] - q[3], dock[4] - q[4])
    }
    const driving =
      ['Drive', 'To pickup'].includes(phase.name) || (phase.approach && t < phase.approach.stop)
    if (q[3] >= -9.5 && q[3] <= -2.5 && driving) {
      elapsed += step
      distance += speed * step
      if (speed < 2.65) slow += step
    }
    const a = arm.at(p, t, s, base)
    if (
      (blocked(a, p.c, held) && !blocked(q, p.c, held)) ||
      (inside(q, p.c.piece, held) && !inside(a, p.c.piece, held))
    )
      throw Error('Arm interference on lap ' + n + ' at ' + t)
    flex = Math.max(flex, ...a.slice(0, 3).map((v, j) => Math.abs(v - q[j])))
    sway = Math.max(sway, Math.abs(arm.sway / RAD))
    twist = Math.max(twist, Math.abs(arm.twist / RAD))
    if (i % 2 === 0) peak = Math.max(peak, p.forces(t).usage)
  }
  if (n > 1) launches.push(prior + moved)
  seconds += handoff
  near = Math.min(near, gap)
  adjustments += turns
  traffic.sample(handoff)
  // On early departure the outgoing score is reserved until landing. A piece
  // that bounces out leaves its node to be filled again.
  fallen += match.recordLandings(p, handoff).lost.length
  if (handoff >= p.total && !p.flight.scored) fallen++
  open = match.projected(p, handoff)
  // A camera correction or new bay must keep the real payload and
  // encoder readings. An interrupted command cannot award a score.
  for (let i = 1; i < stages.length; i++) {
    const before = stages[i - 1].plan,
      after = stages[i].plan
    const a = before.sample(before.total),
      b = after.sample(0)
    if (
      Number.isFinite(before.free) ||
      before.c.piece !== after.c.piece ||
      a.held !== b.held ||
      a.held !== (after.req.mode === 'score') ||
      [...a.q, ...a.cargo].some((v, i) => Math.abs(v - [...b.q, ...b.cargo][i]) > 0.002)
    )
      throw Error('Inconsistent piece handoff on lap ' + n)
  }
  let verified: boolean | undefined
  if (p.incoming) {
    // The wheels bite at `grab` and have it for good before the robot leaves.
    verified = p.sample(p.driveStart).held && !p.sample(p.grab - 0.2).held
    if (!verified) throw Error('Missing physical grip on lap ' + n)
  }
  console.log(
    JSON.stringify({
      seed,
      index,
      team,
      lap: n,
      epoch,
      node: idOf(p.c),
      redirectedFrom: idOf(p.c) === idOf(candidate.c) ? undefined : idOf(candidate.c),
      delivery: p.c.seed,
      duration: handoff,
      gap: prior + moved,
      launch: moved,
      settle: handoff - p.free,
      clearance: gap,
      hit: impacts?.maxOffset,
      impulse: impacts?.last?.impulse,
      ms: Math.round(planning),
      turns,
      pickupLead: lead.Approach,
      scoreLead: lead.Deploy,
      piece: p.c.piece,
      landing: p.incoming?.landing,
      aim: p.req.throwSeed,
      release: p.incoming && p.feedStart,
      grip: p.incoming && p.grab,
      verified,
    }),
  )
  prior = handoff - p.free
  previous = { plan: p, time: handoff, base }
  if (n < cycles) {
    const next = nextDelivery(resumeSource(p.c))
    const from = [endBase(p, handoff), departure(p, handoff)] as const
    raw = (open.auto(next, ...from) ?? (open = match).auto(next, ...from))!
    // A full grid with nothing left to fill ends the run early.
    if (!raw) break
  }
}
launches.sort((a, b) => a - b)
console.log(
  JSON.stringify({
    seed,
    recording: recording.match,
    team,
    score: match.points,
    links: match.links,
    seconds,
    near,
    peak,
    hits,
    adjustments,
    retries,
    fallen,
    flex,
    sway,
    twist,
    driveMean: distance / elapsed,
    slow,
    launchMedian: launches[Math.floor(launches.length * 0.5)],
    launchP90: launches[Math.floor(launches.length * 0.9)],
    launchMax: launches.at(-1),
  }),
)
