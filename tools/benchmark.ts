// bun tools/benchmark.ts [seed] [cycles] [match index]
import { Traffic } from '../src/traffic'
import { contactReplay } from '../src/contacts'
import { Match, departure, endBase, idOf } from '../src/match'
import { defaults, startingBase, extent } from '../src/motion'
import { trafficRisk } from '../src/avoidance'
import { fieldClear } from '../src/navigation'
import { draw, nextDelivery } from '../src/variation'
import { zebraMatches } from '../src/zebra'

const seed = Number(process.argv[2] ?? 0) >>> 0
const cycles = Number(process.argv[3] ?? 27)
const index = Number(
  process.argv[4] ?? (seed ? Math.floor(draw(seed, 5) * zebraMatches.length) : 0),
)
const match = new Match(),
  traffic = new Traffic(true, zebraMatches[index])
const initial = { ...defaults, seed, toss: true }
let raw = match.auto(initial, startingBase(initial))!
let seconds = 0,
  near = 1,
  elapsed = 0,
  distance = 0,
  slow = 0,
  peak = 0,
  hits = 0
console.log({ seed, recording: traffic.replay.match.match })
for (let n = 1; n <= cycles; n++) {
  const before = performance.now()
  const candidate = traffic.start(raw, 0, match)
  const impact = contactReplay(candidate, traffic.predict)
  const p = impact?.plan ?? candidate
  if (impact) hits++
  const planning = performance.now() - before
  if (impact && !impact.aligned) throw Error('Blocked on lap ' + n + ' at ' + impact.unaligned)
  if (!Number.isFinite(p.settled) || p.missed || !p.flight.scored)
    throw Error('Could not score node ' + idOf(p.c))
  const handoff = impact ? p.total : p.settled
  let gap = 1
  for (let step = 0; step * 0.005 < handoff; step++) {
    const t = step * 0.005
    const { q, yaw, speed, phase } = p.sample(t)
    if (!fieldClear(q[3], q[4], extent(yaw) - 1e-6)) throw Error('Field contact at ' + n + ' ' + t)
    const d = trafficRisk({ x: q[3], z: q[4], yaw }, impact?.sample(t)?.peers ?? traffic.predict(t))
    gap = Math.min(gap, d)
    if (q[3] >= -9.5 && q[3] <= -2.5 && ['Drive', 'To pickup'].includes(phase.name)) {
      elapsed += 0.005
      distance += speed * 0.005
      if (speed < 2.65) slow += 0.005
    }
    if (step % 2 === 0) peak = Math.max(peak, p.forces(t).usage)
  }
  seconds += handoff
  near = Math.min(near, gap)
  traffic.sample(handoff)
  match.record(p)
  console.log(
    n,
    idOf(p.c),
    handoff.toFixed(3),
    gap.toFixed(3),
    planning.toFixed(0),
    p.incoming?.landing ?? 'cone',
  )
  if (n < cycles) raw = match.auto(nextDelivery(p.c), endBase(p), departure(p, handoff))!
}
console.log({
  score: match.points,
  links: match.links,
  seconds,
  near,
  peak,
  hits,
  driveMean: distance / elapsed,
  slow,
})
