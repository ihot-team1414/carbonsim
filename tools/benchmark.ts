// bun tools/benchmark.ts [seed] [cycles] [match index] [team index]
// Mirror Auto's handoffs, observations and collision clock. The launch
// interval starts at the preceding release and ends at 0.2 m/s.
import { Traffic } from '../src/traffic'
import { Match, departure, endBase, idOf, launchTime } from '../src/match'
import {
  defaults,
  startingBase,
  extent,
  blocked,
  inside,
  RAD,
  fk,
  folded,
  type Plan,
} from '../src/motion'
import { trafficRisk } from '../src/avoidance'
import { fieldClear } from '../src/navigation'
import { draw, nextDelivery } from '../src/variation'
import { zebraMatches } from '../src/zebra'
import { checkRoute } from '../src/rejoin'
import { resumeSource } from '../src/recovery'
import { RollingPlan } from '../src/rolling'
import { openingTime } from '../src/opening'
import { Compliance } from '../src/compliance'
import { deflectedThrow } from '../src/cubeThrow'

const seed = Number(process.argv[2] ?? 0) >>> 0
const cycles = Number(process.argv[3] ?? 27)
const index = Number(
  process.argv[4] ?? (seed ? Math.floor(draw(seed, 5) * zebraMatches.length) : 0),
)
const recording = zebraMatches[index]
const team = recording.teams[Number(process.argv[5] ?? 0)].team
const traffic = new Traffic(true, recording, team)
const initial = { ...defaults, seed, toss: true }
let match = new Match()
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
  prior = 0,
  flex = 0,
  sway = 0,
  twist = 0
const launches: number[] = []
const step = 0.005
let previous: { plan: Plan; base: Plan; time: number } | undefined
for (let n = 1; n <= cycles; n++) {
  const before = performance.now()
  const candidate = traffic.start(raw, 0, match)
  const epoch = traffic.timeAt(0)
  const predict = (t: number) => traffic.replay.at(epoch + t)
  const { plan: base, impacts } = checkRoute(candidate, predict, 0, match)
  const route = seed && !impacts ? new RollingPlan(base, predict) : undefined
  if (impacts?.last) hits++
  const planning = performance.now() - before
  if (impacts && !impacts.aligned) throw Error('Blocked on lap ' + n + ' at ' + impacts.unaligned)
  if (!Number.isFinite(base.settled) || base.missed || !base.flight.scored)
    throw Error('Could not score node ' + idOf(base.c))
  const handoff = n === 27 ? base.total : launchTime(base)
  if (previous) arm.handoff(previous.plan, previous.time, base, previous.base)
  let gap = Infinity,
    moved = Infinity,
    turns = 0
  const tucked = fk(folded(), base.c.piece)
  const lead: Partial<Record<'Approach' | 'Deploy', number>> = {}
  let p = base
  for (let i = 0; i * step < handoff; i++) {
    const t = i * step
    const current = route?.at(t).plan ?? base
    if (p !== current) {
      p = current
      turns++
    }
    const s = p.sample(t)
    const { q, yaw, speed, phase, held } = s
    if (speed >= 0.2 && moved === Infinity) moved = t
    if (!fieldClear(q[3], q[4], extent(yaw) - 1e-6)) throw Error('Field contact at ' + n + ' ' + t)
    const d = trafficRisk({ x: q[3], z: q[4], yaw }, impacts?.sample(t)?.peers ?? predict(t))
    gap = Math.min(gap, d)
    // Measure the distance left when the rollers have actually moved
    // 5 cm relative to the frame, independent of phase boundaries.
    if (
      (phase.name === 'Approach' || phase.name === 'Deploy') &&
      lead[phase.name] === undefined &&
      Math.hypot(s.f.mx - q[3] - tucked.mx, s.f.my - tucked.my) >= 0.05
    ) {
      const dock = phase.at(phase.end)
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
  // On early departure the outgoing score is reserved until landing.
  match = match.projected(p)
  // Recheck using the clock and peer poses delivered to the viewer. This
  // catches a feed that was clear at first but got hit during a dock delay.
  let verified: boolean | undefined
  if (p.incoming && p.c.seed) {
    const replay = deflectedThrow(
      p.req.throwSeed ?? p.c.seed,
      (age) => {
        const t = p.feedStart + age
        return impacts?.sample(t)?.peers ?? predict(t)
      },
      p.grab - p.feedStart,
    )
    const flight = p.req.deflection
    verified =
      replay === flight ||
      (!!replay &&
        !!flight &&
        replay.data.length === flight.data.length &&
        replay.data.every((n, i) => n === flight.data[i]))
    if (!verified) throw Error('Inconsistent cube flight on lap ' + n)
  }
  console.log(
    JSON.stringify({
      seed,
      index,
      team,
      lap: n,
      epoch,
      node: idOf(p.c),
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
      deflections: p.req.deflection?.hits,
      verified,
    }),
  )
  prior = handoff - p.free
  previous = { plan: p, time: handoff, base }
  if (n < cycles)
    raw = match.auto(nextDelivery(resumeSource(p.c)), endBase(p), departure(p, handoff))!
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
