import { contactReplay } from './contacts'
import { trafficRisk, routeTraffic, type Forecast, type Robot } from './avoidance'
import { FIELD_CENTER_X } from './fieldLayout'
import { idOf, type Match } from './match'
import {
  BUMPER,
  GRID,
  laneZ,
  plan,
  thrown,
  type Plan,
  type Request,
  type Pose,
  type Phase,
} from './motion'
import { alternateAim } from './variation'
import { zebraMatches } from './zebra'

export type Recording = (typeof zebraMatches)[number]
export type Team = Recording['teams'][number]
export const matchLabel = (m: Recording) => 'Einstein ' + m.match.split('_sf')[1].split('m')[0]

// Keep 1414 on the teaching field's blue end. For a red substitution,
// reflect the entire recording in the centre line and swap both colours.
// No simulator state can change an individual robot's position or clock.
export function replay(match: Recording, replace: number) {
  const slot = match.teams.findIndex((t) => t.team === replace)
  if (slot < 0) throw Error('Team is not in the selected match.')
  const mirror = match.teams[slot].alliance === 'red'
  const indices = match.teams.map((_, i) => i).filter((i) => i !== slot)
  const teams: Team[] = indices.map((i) => {
    const { team, alliance } = match.teams[i]
    return { team, alliance: mirror ? (alliance === 'blue' ? 'red' : 'blue') : alliance }
  })
  const at: Forecast = (seconds) =>
    indices.map((i) => {
      const p = match.pose(i, seconds)
      return mirror ? { ...p, x: 2 * FIELD_CENTER_X - p.x, vx: -p.vx, yaw: Math.PI - p.yaw } : p
    })
  return { match, replace, teams, mirror, at }
}
// Preserve the unfinished stow during an optional wait at the grid.
export function yieldBrake(hold: Request['brake'], q: Pose, yaw: number, end: number) {
  const stop = hold?.final ?? q
  const phase = {
    name: 'Yield',
    loaded: false,
    start: 0,
    end,
    peak: hold?.phase.peak ?? 0,
    at: (t: number) => (hold && t < hold.phase.end ? hold.phase.at(t) : stop),
    yaw: () => yaw,
    speed: () => 0,
  }
  return { phase, final: stop, vx: 0, vz: 0, omega: 0 }
}

// A failed intake and a pickup-only request have no scoring timestamp.
// Both still have a finite, physically checked drive and retract sequence.
const finish = (candidate: Plan) =>
  Number.isFinite(candidate.settled) ? candidate.settled : candidate.total

// Charge elapsed time once, then measure the speed shortfall away from both
// docks. The final brake may overlap the arm reach. A full-speed launch after
// waiting at rest should beat a long crawl with a similar arrival time.
function pace(candidate: Plan) {
  let cost = finish(candidate)
  let minimum = 2.8
  for (const [i, phase] of candidate.phases.entries()) {
    if (!['Drive', 'To pickup', 'Return'].includes(phase.name)) continue
    const stop = candidate.phases[i + 1]?.approach?.stop ?? phase.end
    const a = phase.at(phase.start),
      b = phase.at(stop)
    // The drive curve continues through the arm's approach to the stop.
    // Count this part of a slow crossing even when the wrist opens early.
    for (let t = phase.start; t < stop; t += 0.08) {
      const q = phase.at(t)
      if (Math.hypot(q[3] - a[3], q[4] - a[4]) < 1.5 || Math.hypot(q[3] - b[3], q[4] - b[4]) < 1.5)
        continue
      const v = phase.speed(t)
      minimum = Math.min(minimum, v)
      cost += 0.08 * (0.28 * Math.max(0, 3.7 - v) + 0.85 * Math.max(0, 2.8 - v) ** 2)
    }
  }
  // On a full trip to the substation and back, a brief, deep brake can
  // interrupt either moving reach. A floor pickup can stop in midfield,
  // so use only the integrated cost on those short runs.
  const fullTrip =
    Number.isFinite(candidate.settled) && candidate.c.source !== 'floor' && !thrown(candidate.c)
  return cost + (fullTrip ? 1.2 * (2.8 - minimum) : 0)
}

// Estimate the first clear scoring window in each column. Rows share the
// same bumper position. Only use this estimate to order full plan solves.
function dockDelays(predict: Forecast, baseline: number) {
  const waits = new Map<number, number>()
  const frames: Robot[][] = []
  return (c: Plan['c']) => {
    const z = laneZ(c.section, c.col)
    const cached = waits.get(z)
    if (cached !== undefined) return cached
    const base = { x: GRID - BUMPER - c.gap, z, yaw: 0 }
    const arrival = baseline - 1
    let blocked = arrival,
      i = 0
    for (let t = arrival; t <= baseline + 5; t += 0.1) {
      if (trafficRisk(base, (frames[i++] ??= predict(t))) < 0.08) blocked = t
      if (t - blocked > 2.3) break
    }
    waits.set(z, blocked - arrival)
    return blocked - arrival
  }
}

type Routing = (
  lanes?: Request['lanes'],
  limit?: number,
  maxWait?: number,
  extra?: number,
) => NonNullable<Request['coordinate']>

// Before a delivery is committed, a different piece can clear both the
// feeding lane and the return to the grid. Compare short, moving routes
// first. Only spend time searching later openings if these are all closed.
function movingCycle(p: Plan, match: Match, predict: Forecast, routing: Routing) {
  const baseline = pace(p)
  const gain = match.gain(p.c).total
  const frames: Robot[][] = []
  let best: Plan | undefined,
    cost = Infinity,
    margin = Infinity
  const done = () => cost < baseline + 0.62

  function probe(c: Plan['c'], lanes = p.req.lanes, wait = 0.12, limit = 1.23, extra = 0) {
    let candidate: Plan
    try {
      candidate = plan(c, {
        ...p.req,
        lanes,
        predict,
        coordinate: routing(lanes, limit, wait, extra),
      })
    } catch {
      // The requested passage may be blocked by a guard.
      return
    }
    if (!candidate.flight.scored || !Number.isFinite(candidate.settled)) return
    const drive = candidate.phases.find((ph) => ph.name === 'Drive')
    const pickup = candidate.phases.find((ph) => ph.name === 'To pickup')
    // Losing a link is worth several seconds. Charge lost tuck overlap as
    // well as explicit launch holds, so a slower rolling pass can still win.
    let price = pace(candidate) + 0.6 * (gain - match.gain(c).total)
    for (const ph of [pickup, drive]) {
      if (!ph?.avoidance?.fromRest) continue
      const curve = ph.detour?.curve
      price += 1.8 * (ph.avoidance.delay - (curve?.kind === 'spline' ? curve.delay : 0))
    }
    let i = 0
    const gap = pathGap(candidate, (t) => (frames[i++] ??= predict(t)), 0)
    const outbound =
      pickup &&
      (gap.min < 0.015
        ? gap.time < candidate.grab + 0.5
        : (pickup.avoidance?.delay ?? 0) >= (drive?.avoidance?.delay ?? 0))
    const leg = outbound ? 'To pickup' : 'Drive'
    if (price >= cost || gap.min < -0.4) return leg
    if (gap.min < 0.015) {
      // Keep the rollers and arm clear at both docks.
      const nearest = candidate.sample(gap.time)
      if (nearest.speed < 0.5 || !['To pickup', 'Drive'].includes(nearest.phase.name)) return leg
    }
    // A small nominal gap can disappear when nearby robots make contact.
    // Check tight standing starts too, while there is still time to swap lanes.
    const stopped = pickup?.avoidance?.fromRest || drive?.avoidance?.fromRest
    if (gap.min < (stopped ? 0.06 : 0.015)) {
      const response = contactReplay(candidate, predict)
      if (response) {
        const lag = response.plan.total - candidate.total
        if (!response.aligned || response.maxOffset > 0.4 || lag > 1.2) return leg
        // A deep crossing can cancel the entire moving reach even if the
        // contact solver keeps the actual chassis close to its command.
        price +=
          0.75 +
          response.plan.total -
          candidate.settled +
          2 * response.maxOffset +
          10 * Math.max(0, -gap.min)
      }
    }
    if (price < cost) {
      cost = price
      margin = gap.min
      best = candidate
    }
    return leg
  }

  const first = probe(p.c)
  if (done()) return best
  const { q, yaw } = p.sample(0)
  const choices = match.choices(p.c, { x: q[3], z: q[4], yaw })
  const occupancy = dockDelays(predict, finish(p))
  const priority = (o: (typeof choices)[number]) =>
    o.seconds + occupancy(o.config) - 0.6 * o.gain.total
  choices.sort((a, b) => priority(a) - priority(b))
  const swap = choices.find((o) => o.config.piece !== p.c.piece)?.config
  const same = choices.find(
    (o) => o.config.piece === p.c.piece && idOf(o.config) % 9 !== idOf(p.c) % 9,
  )?.config
  const options = first === 'To pickup' ? [swap] : [same, swap]
  const routes: [Plan['c'], string][] = [[p.c, first ?? 'To pickup']]
  for (const c of options) {
    if (!c) continue
    const leg = probe(c)
    if (done()) return best
    if (leg) routes.push([c, leg])
  }
  if (p.c.passage === 'auto') {
    for (const lane of [3, 4, 2]) {
      for (const [c, leg] of routes) {
        const lanes = { ...p.req.lanes, [leg]: lane }
        const next = probe(c, lanes)
        if (done()) return best
        if (next && next !== leg && !best) {
          probe(c, { ...lanes, [next]: 3 })
          if (done()) return best
        }
      }
    }
  }
  if (!best) {
    for (const [c, leg] of routes) {
      // A brush on the way out can be followed by a second, worse hit
      // on the way back. Change that crossing before delaying the pickup.
      if (p.c.passage === 'auto' && leg === 'To pickup') probe(c, { ...p.req.lanes, Drive: 3 })
      if (done()) return best
      probe(c, p.req.lanes, 1.08, 1.65)
      if (done()) return best
      if (p.c.passage === 'auto') probe(c, { ...p.req.lanes, [leg]: 4 }, 1.08, 1.65)
      if (done()) return best
    }
  }
  if (!best || margin < 0.015) {
    // Stagger the pickup to clear a blocked return crossing. If that
    // still grazes a bumper, try one later arrival without a long launch.
    for (const [c] of routes) {
      probe(c, p.req.lanes, 1.08, Infinity, 1.23)
      if (!best || margin < 0.015) probe(c, p.req.lanes, 0.12, Infinity, 2.15)
      if (done()) return best
    }
  }
  // With at most a link left, a blocked column can close every remaining
  // approach. A different throw can still beat the trip to the high shelf.
  if (!best && match.scores.size >= 24 && p.c.passage === 'auto' && p.c.seed) {
    const bays = choices.filter(({ config }) => config.row === 2 && thrown(config)).slice(0, 2)
    if (bays.length) return hybridPass(p, bays, predict, baseline + 6)
  }
  // A wide approach from a folded stop can leave the return lane
  // untested. Try the ramp with a refined pickup before taking that detour.
  if (
    best &&
    p.c.passage === 'auto' &&
    cost > baseline + 3 &&
    best.phases.some((phase) => phase.name === 'To pickup' && phase.avoidance?.fromRest)
  ) {
    probe(best.c, { ...p.req.lanes, Drive: 4 }, 0.12, Infinity)
  }
  return best
}

// Hybrid bays accept either piece. Try the original throw first, then
// compare the two best bays at each new aim and passage. Use the actual
// recovery time even when the intended route predicts a bumper overlap.
function hybridPass(
  p: Plan,
  bays: ReturnType<Match['choices']>,
  predict: Forecast,
  budget: number,
) {
  for (let i = -1; i < 3; i++) {
    const throwSeed = i < 0 ? undefined : alternateAim(p.c.seed!, i)
    for (const lane of i < 0 ? [0] : [3, 4]) {
      let best: Plan | undefined,
        cost = Infinity
      const coordinate = routeTraffic(predict, 0, lane === 4 ? 0.59 : 0, 1.23, 0.12)
      for (const { config } of bays) {
        let candidate: Plan
        try {
          candidate = plan(config, {
            ...p.req,
            predict,
            throwSeed,
            coordinate,
            lanes: lane ? { 'To pickup': lane } : undefined,
          })
        } catch {
          continue
        }
        if (!candidate.flight.scored || candidate.missed) continue
        const response = contactReplay(candidate, predict)
        if (response && (!response.aligned || response.maxOffset > 0.6)) continue
        const duration = finish(response?.plan ?? candidate)
        const price = duration + 2 * (response?.maxOffset ?? 0)
        if (duration <= budget && price < cost) {
          best = candidate
          cost = price
        }
      }
      if (best) return best
    }
  }
}

// Start each recording in a clear feeding window. Every robot shares one
// epoch. The mirrored SF6 loading zone is occupied at the blue opening.
const openings: Record<string, number> = {
  '2023cmptx_sf4m1': 60.5,
  '2023cmptx_sf5m1': 49.25,
  '2023cmptx_sf8m1': 51,
  '2023cmptx_sf9m1': 77.25,
  '2023cmptx_sf10m1': 67.25,
  '2023cmptx_sf12m1': 71,
  '2023cmptx_sf13m1': 43.75,
}
export class Traffic {
  now: number
  private epoch: number
  private peers?: Robot[]
  readonly replay: ReturnType<typeof replay>
  constructor(
    readonly enabled = false,
    match = zebraMatches[0],
    replace = match.teams[0].team,
  ) {
    this.replay = replay(match, replace)
    this.epoch = this.now = openings[match.match] ?? (this.replay.mirror ? 25.75 : 7.5)
  }
  start(p: Plan, cursor = 0, auto?: Match) {
    if (!this.enabled) return p
    const epoch = this.now - cursor
    const predict: Forecast = (t) => this.replay.at(epoch + t)
    const scoring = Number.isFinite(p.settled) && !p.missed && p.flight.scored
    // A redirected throw is committed to its original piece and target.
    const choose =
      !cursor && scoring && !p.c.loose && p.req.throwElapsed === undefined && p.req.mode === 'cycle'
        ? auto
        : undefined
    // Run every seeded Auto search, including the last-resort ones, on
    // one standing-start budget. Seed zero retains the teaching calibration.
    const maxHold = choose && p.c.seed ? 1.08 : undefined
    const route = (extra = 0, limit = Infinity, wait = maxHold) =>
      routeTraffic(predict, cursor, extra, limit, wait)
    // Node alternatives share their entire pickup leg. Reuse that solution
    // within this search only. The short, moving probes also need a new
    // solve when the later search allows more travel or local refinement.
    const pickups = new Map<string, Phase>()
    const routing: Routing = (lanes, limit = Infinity, maxWait, extra = 0) => {
      const solve = route(extra, limit, maxWait)
      return (leg, c, clear, rest) => {
        if (cursor || leg.name !== 'To pickup') return solve(leg, c, clear, rest)
        const key = [
          c.source,
          c.piece,
          c.distance,
          lanes?.[leg.name],
          leg.start,
          leg.end,
          maxWait,
          maxWait !== undefined ? limit : undefined,
          extra,
        ].join('/')
        const cached = pickups.get(key)
        if (cached) return cached
        const path = solve(leg, c, clear, rest)
        if (maxWait !== undefined || !Number.isFinite(limit) || path.detour) pickups.set(key, path)
        return path
      }
    }
    if (choose && maxHold !== undefined) {
      const early = movingCycle(p, choose, predict, routing)
      if (early) {
        this.epoch = epoch
        return early
      }
    }
    const coordinate = routing(p.req.lanes)
    // Retain the exact prefix of an active detour when changing replays.
    const previous = cursor > 0 ? p.req.coordinate : undefined
    let next = plan(
      p.c,
      {
        ...p.req,
        predict,
        coordinate: previous
          ? (leg, c, clear, rest) => {
              const active = leg.start < cursor ? previous(leg, c, clear, rest) : leg
              const rerouted = coordinate(active, c, clear, rest)
              // Replanning after a stationary launch must never restore the
              // overlapping drive in the preceding retraction.
              if (active.avoidance?.fromRest && rerouted.avoidance)
                return { ...rerouted, avoidance: { ...rerouted.avoidance, fromRest: true } }
              return rerouted
            }
          : coordinate,
      },
      cursor ? { cursor, phases: p.phases } : undefined,
    )
    if (!cursor) {
      // Every candidate samples the same fixed replay at the same 20 ms
      // intervals. Reuse those frames only during this search.
      const frames: Robot[][] = []
      const check = (candidate: Plan) => {
        let i = 0
        return pathGap(candidate, (t) => (frames[i++] ??= this.replay.at(t)), epoch)
      }
      let gap = check(next)
      const baseline = finish(p)
      let cachedChoices: ReturnType<Match['choices']> | undefined
      function targets() {
        if (!choose) return []
        const { q, yaw } = p.sample(0)
        return (cachedChoices ??= choose.choices(p.c, { x: q[3], z: q[4], yaw }))
      }
      let cost = pace(next)
      // Reserve some weight for finishing the whole grid. A link is
      // valuable, but can still be completed on a later trip.
      const value = (c: Plan['c']) => (choose ? Math.pow(choose.gain(c).total, 0.15) : 1)
      const safe = 0.025
      const consider = (c: Plan['c'], lanes: Request['lanes'], limit: number) => {
        try {
          const candidate = plan(c, { ...p.req, predict, coordinate: routing(lanes, limit), lanes })
          if (scoring && (!candidate.flight.scored || !Number.isFinite(candidate.settled))) return
          const price = pace(candidate)
          if (gap.min >= safe && price / value(c) >= cost / value(next.c)) return
          const score = check(candidate)
          if (score.min >= safe || score.min > gap.min) {
            next = candidate
            gap = score
            cost = price
          }
        } catch {
          /* The selected passage may be blocked by a guard. */
        }
      }
      if (gap.min < safe || cost - baseline > 0.38) {
        const slowest = next.phases
          .filter((s) => s.avoidance)
          .sort((a, b) => b.avoidance!.delay - a.avoidance!.delay)[0]
        const name = gap.min < safe ? (gap.time < next.grab ? 'To pickup' : 'Drive') : slowest?.name
        if (name && (p.c.passage === 'auto' || gap.min < safe)) {
          for (const lane of [4, 2, 3]) {
            consider(
              p.c,
              { ...next.req.lanes, [name]: lane },
              gap.min < safe ? Infinity : Math.min(4.4, cost - baseline + 0.2),
            )
            if (gap.min >= safe && cost - baseline < 0.35) break
          }
        }
        // A different outbound lane can clear a blocked return. For a
        // nearby thrown cube, try a shortcut through the station first.
        const shortPickup = thrown(p.c) && name === 'Drive' && cost - finish(next) > 0.9
        if (
          (gap.min < safe || cost - baseline > 3 || shortPickup) &&
          (p.c.passage === 'auto' || gap.min < safe)
        ) {
          const second = name === 'Drive' ? 'To pickup' : 'Drive'
          if (next.phases.some((ph) => ph.name === second)) {
            for (const lane of shortPickup ? [4, 3, 2] : [3, 4, 2]) {
              consider(p.c, { ...next.req.lanes, [second]: lane }, gap.min < safe ? Infinity : 3.5)
              if (gap.min >= safe && cost - baseline < 2.2) break
            }
          }
        }
        // Keep the opening high link when reachable. Thereafter try
        // different columns and either legal piece at this same source.
        if (choose && (gap.min < safe || (choose.scores.size >= 3 && cost - baseline > 0.38))) {
          const choices = targets()
          const column = (c: Plan['c']) => (idOf(c) % 9) + c.piece
          const seen = new Set([column(p.c)])
          const occupancy = dockDelays(predict, baseline)
          const gain = choose.gain(p.c).total
          const options = choices.filter(
            (o) => o.gain.total >= gain || gap.min < safe || cost - baseline > 1.4,
          )
          const priority = (o: (typeof choices)[number]) =>
            (o.seconds + occupancy(o.config)) / value(o.config)
          options.sort((a, b) => priority(a) - priority(b))
          const swap = options.find((o) => o.config.piece !== p.c.piece)
          if (swap) options.splice(1, 0, swap)
          for (const option of options) {
            const id = column(option.config)
            if (seen.has(id)) continue
            if (seen.size > (gap.min < safe || cost - baseline > 2 ? 5 : 3)) break
            seen.add(id)
            const lanes = gap.min < safe || cost - baseline > 4 ? p.req.lanes : next.req.lanes
            consider(
              option.config,
              lanes,
              gap.min < safe ? Infinity : Math.max(1.23, Math.min(2.75, cost - baseline + 0.35)),
            )
            if (
              next.req.lanes &&
              next.req.lanes !== lanes &&
              gap.min >= safe &&
              cost - finish(next) > 1.5
            ) {
              consider(option.config, next.req.lanes, 2.75)
            }
            if (gap.min >= safe && cost - baseline < 0.22) break
          }
        }
      }
      // A short detour can still brake sharply. Try keeping the same
      // passage in both directions before moving the pickup later.
      if (gap.min >= safe && cost - finish(next) > 1.5 && p.c.passage === 'auto') {
        for (const lane of [4, 3, 2]) {
          if (next.req.lanes?.Drive === lane && next.req.lanes['To pickup'] === lane) continue
          consider(next.c, { 'To pickup': lane, Drive: lane }, 2.75)
          if (cost - finish(next) < 0.8) break
        }
      }
      if (
        gap.min >= safe &&
        cost - baseline > 2 &&
        (cost - finish(next) > 1.5 ||
          next.phases.some((s) => s.name === 'Drive' && (s.avoidance?.delay ?? 0) > 0.59)) &&
        p.req.mode === 'cycle' &&
        p.phases.some((s) => s.name === 'To pickup')
      ) {
        // A later feeding window can often save more time on the loaded leg
        // than it costs on the way out. Try it before accepting a long crawl.
        const outbound = next.phases.find((s) => s.name === 'To pickup')?.avoidance?.delay ?? 0
        for (const extra of [0.36, 0.88, 1.65, 2.15, 2.75, 3.5]) {
          if (extra <= outbound) continue
          try {
            const other = plan(next.c, {
              ...p.req,
              predict,
              lanes: next.req.lanes,
              coordinate: route(extra, Math.max(2.15, extra)),
            })
            const price = pace(other)
            if (price >= cost) continue
            const score = check(other)
            if (score.min >= safe) {
              gap = score
              next = other
              cost = price
              break
            }
          } catch {
            continue
          }
        }
      }
      // Try a through passage and different targets before committing
      // to a later pickup. Different columns can reuse the outbound leg.
      if (gap.min < 0.015 && choose) {
        const options = targets().slice(0, 5)
        for (const lane of [1, 2, 3]) {
          for (const option of options) {
            consider(option.config, { Drive: lane, 'To pickup': lane }, Infinity)
            if (gap.min >= 0.015) break
          }
          if (gap.min >= 0.015) break
        }
      }
      if (
        gap.min < 0.015 &&
        p.req.mode === 'cycle' &&
        p.phases.some((s) => s.name === 'To pickup')
      ) {
        // An early arrival at the station can put the loaded robot into
        // oncoming traffic. Try a different approach and release window.
        for (const delay of [0.36, 0.88, 1.65, 2.75, 4.4]) {
          try {
            const other = plan(p.c, {
              ...p.req,
              predict,
              coordinate: route(delay),
            })
            const score = check(other)
            if (score.min > gap.min) {
              gap = score
              next = other
            }
            if (gap.min >= 0.015) break
          } catch {
            continue
          }
        }
      }
      // Test alternate openings before committing to a blocked lane.
      // The recording continues at its original speed during a hold.
      if (
        gap.min < 0.015 &&
        p.req.mode === 'cycle' &&
        (!p.req.brake || p.req.brake.phase.name === 'Retract')
      ) {
        const { q, yaw } = p.sample(0)
        const base = { x: q[3], z: q[4], yaw }
        let checked = 0
        for (const wait of [0.15, 0.32, 0.62, 1.24, 1.86, 2.48, 3.1, 3.72, 4.34, 4.96, 5.58]) {
          const hold = p.req.brake
          const end = wait + (hold?.phase.end ?? 0)
          if (maxHold !== undefined && end > maxHold) break
          let open = true
          for (let d = checked; d <= wait + 0.01; d += 0.04)
            if (trafficRisk(base, this.replay.at(epoch + d)) < 0.03) open = false
          if (!open) break
          checked = wait
          const brake = yieldBrake(hold, q, yaw, end)
          // Waiting at the previous node changes which pickup is open.
          // Check a different piece before spending the window trying
          // more lanes to a station that may be completely occupied.
          const alternative = choose && targets().find((o) => o.config.piece !== p.c.piece)
          const openings = [{ config: p.c, lane: 0 }]
          if (alternative) openings.push({ config: alternative.config, lane: 0 })
          if (auto) for (const lane of [4, 2, 3]) openings.push({ config: p.c, lane })
          for (const { config, lane } of openings)
            try {
              const other = plan(config, {
                ...p.req,
                predict,
                brake,
                coordinate: route(0, Infinity, maxHold === undefined ? undefined : 0),
                lanes: lane ? { 'To pickup': lane } : p.req.lanes,
              })
              const score = check(other)
              if (score.min > gap.min) {
                gap = score
                next = other
              }
              if (gap.min >= 0.015) break
            } catch {
              continue
            }
          if (gap.min >= 0.015) break
        }
      }
      // If every ordinary route overlaps a recording, check the actual
      // impact response. A grazing pass can leave the rollers aligned.
      // For a blocked chute, the double shelf is a second cone supply.
      // Commit only before launch, and restore the driver's preference
      // after the score. A requested pickup or active throw is never swapped.
      const impact = choose && gap.min < 0.015 ? contactReplay(next, predict) : undefined
      if (
        choose &&
        impact &&
        (!impact.aligned || impact.maxOffset > 0.6 || impact.plan.total - next.total > 1.2)
      ) {
        const alternatives = targets()
          .filter((o) => o.config.piece === 'cone')
          .slice(0, 3)
        let best = Infinity
        let recoverable = false
        // Compare a quick through passage with a later arrival on the
        // automatic return lane before settling for a glancing impact.
        const shelf = [
          { delay: 0.88, through: true },
          { delay: 2.15 },
          { delay: 0 },
          { delay: 3.5 },
          { delay: 0.36 },
          { delay: 1.65 },
        ]
        // A robot parked on the last open node can block it for several
        // crossings. Only widen the search when recovery alone costs more
        // than the extra travel, and no shorter approach has worked.
        if (maxHold !== undefined && impact.plan.total - next.total > 5.4)
          shelf.push({ delay: 5.4, through: true })
        const tried = new Set<string>()
        search: for (const [i, { delay, through }] of shelf.entries()) {
          if (recoverable && i >= 2) break
          for (const lane of [3, 2, 4]) {
            for (const { config } of alternatives) {
              if (config.source !== 'low') continue
              try {
                const lanes: Request['lanes'] = through
                  ? { 'To pickup': lane, Drive: lane }
                  : { 'To pickup': lane }
                const alternate = plan(
                  { ...config, source: 'high', resumeChute: true },
                  {
                    ...p.req,
                    predict,
                    lanes,
                    coordinate: routing(lanes, Infinity, through ? 0.12 : maxHold, delay),
                  },
                )
                // All nodes share this shelf approach. If the first one
                // got the same path again, each automatic return would
                // repeat its earlier solve and contact simulation.
                if (!through && config === alternatives[0].config) {
                  const pickup = alternate.phases.find((ph) => ph.name === 'To pickup')
                  const key = JSON.stringify([lane, pickup?.detour])
                  if (tried.has(key)) break
                  tried.add(key)
                }
                if (!alternate.flight.scored || !Number.isFinite(alternate.settled)) continue
                if (check(alternate).min >= 0.015) {
                  next = alternate
                  break search
                }
                const response = contactReplay(alternate, predict)
                if (response && (!response.aligned || response.maxOffset > 0.75)) continue
                const lag = response ? response.plan.total - alternate.total : 0
                const price =
                  finish(response?.plan ?? alternate) + 2 * (response?.maxOffset ?? 0) + lag
                if (price < best) {
                  next = alternate
                  best = price
                }
                if ((response?.maxOffset ?? 0) < 0.35 && lag < 2.5) recoverable = true
              } catch {
                /* Keep searching for a reachable shelf approach. */
              }
            }
          }
        }
      }
    }
    this.epoch = epoch
    return next
  }
  timeAt(t: number) {
    return this.epoch + t
  }
  // Called only after verifying the prepared plan starts at this replay time.
  startPrepared() {
    this.epoch = this.now
  }
  sample(t: number) {
    if (!this.enabled) return
    this.now = this.timeAt(t)
    return (this.peers = this.replay.at(this.now))
  }
  predict: Forecast = (t) => this.replay.at(this.now + t)
  advance(dt: number) {
    if (!this.enabled) return
    this.now += dt
    return (this.peers = this.predict(0))
  }
  get poses() {
    return this.enabled ? this.peers : undefined
  }
}

export function pathGap(p: Plan, at: Forecast, epoch: number) {
  let min = 1,
    time = 0
  for (
    let t = 0;
    t <= Math.max(p.total, Number.isFinite(p.settled) ? p.settled + 1.28 : 0);
    t += 0.02
  ) {
    const { q, yaw } = p.sample(t)
    const g = trafficRisk({ x: q[3], z: q[4], yaw }, at(epoch + t))
    if (g < min) {
      min = g
      time = t
    }
  }
  return { min, time }
}
