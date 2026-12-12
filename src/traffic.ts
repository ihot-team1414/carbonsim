import { trafficRisk, routeTraffic, type Forecast, type Robot } from './avoidance'
import { FIELD_CENTER_X } from './fieldLayout'
import { idOf, type Match } from './match'
import { plan, type Plan, type Request, type Pose, type Phase } from './motion'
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
    // Node alternatives share their entire pickup leg. Reuse that solution
    // within this search only. A different lane, piece or departure window
    // needs a new trajectory, even for the same loading station.
    const pickups = new Map<string, Phase>()
    function routing(
      lanes?: Request['lanes'],
      limit = Infinity,
    ): NonNullable<Request['coordinate']> {
      const solve = routeTraffic(predict, cursor, 0, limit)
      return (leg, c, clear, rest) => {
        if (cursor || leg.name !== 'To pickup') return solve(leg, c, clear, rest)
        const key = [c.piece, c.distance, lanes?.[leg.name], leg.start, leg.end].join('/')
        const cached = pickups.get(key)
        if (cached) return cached
        const route = solve(leg, c, clear, rest)
        if (!Number.isFinite(limit) || route.detour) pickups.set(key, route)
        return route
      }
    }
    const coordinate = routing(p.req.lanes)
    // Retain the exact prefix of an active detour when changing replays.
    const previous = cursor > 0 ? p.req.coordinate : undefined
    let next = plan(p.c, {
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
    })
    if (!cursor) {
      let gap = pathGap(next, this.replay.at, epoch)
      // Evaluate actual time to a settled score. Penalize stops and deep
      // mid-drive dips which a comparison of finish times alone misses.
      const pace = (candidate: Plan) => {
        let cost = candidate.settled
        for (const phase of candidate.phases) {
          if (!phase.avoidance) continue
          const duration = phase.end - phase.start
          for (let t = phase.start + 0.2 * duration; t < phase.end - 0.12 * duration; t += 0.1)
            cost += 0.1 * Math.max(0, 1 - phase.speed(t) / 2.65)
          if (phase.detour?.curve?.kind === 'launch') cost += 0.35 * phase.detour.curve.delay
        }
        return cost
      }
      let cost = pace(next)
      // Reserve some weight for finishing the whole grid. A link is
      // valuable, but can still be completed on a later trip.
      const value = (c: Plan['c']) => (auto ? Math.pow(auto.gain(c).total, 0.22) : 1)
      const safe = 0.025
      const consider = (c: Plan['c'], lanes: Request['lanes'], limit: number) => {
        try {
          const candidate = plan(c, { ...p.req, predict, coordinate: routing(lanes, limit), lanes })
          if (auto && (!candidate.flight.scored || !Number.isFinite(candidate.settled))) return
          const price = pace(candidate)
          if (gap.min >= safe && price / value(c) >= cost / value(next.c)) return
          const score = pathGap(candidate, this.replay.at, epoch)
          if (score.min >= safe || score.min > gap.min) {
            next = candidate
            gap = score
            cost = price
          }
        } catch {
          /* The selected passage may be blocked by a guard. */
        }
      }
      if (gap.min < safe || cost - p.settled > 0.38) {
        const slowest = next.phases
          .filter((s) => s.avoidance)
          .sort((a, b) => b.avoidance!.delay - a.avoidance!.delay)[0]
        const name = gap.min < safe ? (gap.time < next.grab ? 'To pickup' : 'Drive') : slowest?.name
        if (name && (p.c.passage === 'auto' || gap.min < safe)) {
          for (const lane of [4, 2, 3]) {
            consider(
              p.c,
              { ...next.req.lanes, [name]: lane },
              gap.min < safe ? Infinity : Math.min(2.75, cost - p.settled + 0.2),
            )
            if (gap.min >= safe && cost - p.settled < 0.35) break
          }
        }
        // Keep the opening high link when reachable. Thereafter try
        // different columns and either legal piece at this same source.
        if (
          auto &&
          p.req.mode === 'cycle' &&
          (gap.min < safe || (auto.scores.size >= 3 && cost - p.settled > 0.38))
        ) {
          const { q, yaw } = p.sample(0)
          const choices = auto.choices(p.c, { x: q[3], z: q[4], yaw })
          const seen = new Set([idOf(p.c) + p.c.piece])
          const options = choices.filter(
            (o) => o.gain.total >= auto.gain(p.c).total || gap.min < safe || cost - p.settled > 1.4,
          )
          const swap = options.find((o) => o.config.piece !== p.c.piece)
          if (swap) options.splice(1, 0, swap)
          for (const option of options) {
            const id = idOf(option.config) + option.config.piece
            if (seen.has(id)) continue
            if (seen.size > 5) break
            seen.add(id)
            consider(
              option.config,
              next.req.lanes,
              gap.min < safe ? Infinity : cost - p.settled > 2 ? 2.75 : 1.23,
            )
            if (gap.min >= safe && cost - p.settled < 0.22) break
          }
        }
      }
      if (
        gap.min >= safe &&
        cost - p.settled > 2 &&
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
              coordinate: routeTraffic(predict, 0, extra, Math.max(2.15, extra)),
            })
            const price = pace(other)
            if (price >= cost) continue
            const score = pathGap(other, this.replay.at, epoch)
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
              coordinate: routeTraffic(predict, 0, delay),
            })
            const score = pathGap(other, this.replay.at, epoch)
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
      if (gap.min < 0.015 && auto && p.req.mode === 'cycle') {
        // A partner may be crossing both the intended node and its exit
        // lane. Try the other passages to the scoring end for a new target.
        const { q, yaw } = p.sample(0)
        for (const option of auto.choices(p.c, { x: q[3], z: q[4], yaw }).slice(0, 5)) {
          for (const lane of [1, 2, 3])
            try {
              const other = plan(option.config, {
                ...p.req,
                predict,
                lanes: { Drive: lane, 'To pickup': lane },
                coordinate: routing({ 'To pickup': lane }),
              })
              const score = pathGap(other, this.replay.at, epoch)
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
          let open = true
          for (let d = checked; d <= wait + 0.01; d += 0.04)
            if (trafficRisk(base, this.replay.at(epoch + d)) < 0.03) open = false
          if (!open) break
          checked = wait
          const hold = p.req.brake
          const brake = yieldBrake(hold, q, yaw, wait + (hold?.phase.end ?? 0))
          for (const lane of auto ? [0, 4, 2, 3] : [0])
            try {
              const other = plan(p.c, {
                ...p.req,
                predict,
                brake,
                coordinate: routeTraffic(predict),
                lanes: lane ? { 'To pickup': lane } : p.req.lanes,
              })
              const score = pathGap(other, this.replay.at, epoch)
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
