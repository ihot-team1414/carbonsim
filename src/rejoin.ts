import { type Forecast, routeTraffic } from './avoidance'
import { contactReplay, type ContactData } from './contacts'
import { idOf, type Match } from './match'
import { brakeTail, plan, withdrawFrom, type Plan, type Request } from './motion'
import { routeThrow } from './throwTraffic'

type Response = ReturnType<typeof contactReplay>
type Run = { plan: Plan; impacts: Response }

// Repeated hits can close a station for longer than the tracker can
// forecast. Before launch we can still take another lane or open node.
// Once a feed has started its piece, physical trajectory and epoch are fixed.
export function checkRoute(
  p: Plan,
  at: Forecast,
  cursor = 0,
  board?: Match,
  sink?: (base: Plan, data?: ContactData) => void,
): Run {
  // Keep the raw route and its physical clock together. Only the chosen
  // route may be sent back to the driver, never a rejected trial's frames.
  function check(base: Plan) {
    let data: ContactData | undefined
    const impacts = contactReplay(base, at, cursor, (value) => (data = value))
    return { base, impacts, data }
  }
  function select(trial: ReturnType<typeof check>) {
    const { base, impacts, data } = cursor > 0 ? trial : routeThrow(trial, at, check, !!board)
    sink?.(base, data)
    return { plan: impacts?.plan ?? base, impacts }
  }
  const first = check(p)
  if (!first.impacts || first.impacts.aligned || cursor > 0) return select(first)
  const start = p.sample(0)
  const canSwap = board && !p.c.loose && p.req.mode === 'cycle' && p.req.throwElapsed === undefined
  const options = canSwap
    ? board
        .choices(p.c, { x: start.q[3], z: start.q[4], yaw: start.yaw })
        .filter(({ config }) => idOf(config) !== idOf(p.c))
        .slice(0, 4)
        .map(({ config }) => config)
    : []
  for (const c of [p.c, ...options]) {
    for (const lane of [3, 4, 2]) {
      let trial: ReturnType<typeof check>
      try {
        const other = plan(c, {
          ...p.req,
          lanes: { Drive: lane, 'To pickup': lane },
          predict: at,
          coordinate: routeTraffic(at, 0, 0, 1.23),
        })
        trial = check(other)
      } catch {
        // A preferred passage may be unreachable from this pose.
        continue
      }
      if (!trial.impacts || trial.impacts.aligned) return select(trial)
    }
  }
  // Play the physical attempt through the last measured state. The next
  // search inherits that pose. Never substitute a nominal grip or score.
  return select(first)
}

export function rejoin(p: Plan, board?: Match) {
  const end = p.sample(p.total)
  const x = end.q[3],
    z = end.q[4],
    yaw = end.yaw
  const before = p.sample(p.total - 0.01)
  const brake =
    withdrawFrom(end.q, yaw, p.c, end.held) ??
    brakeTail(p.c, x, z, yaw, (x - before.q[3]) * 100, (z - before.q[4]) * 100, end.held)
  const released = !!p.incoming && !end.held && p.total >= p.feedStart
  const req: Request = {
    mode: end.held ? 'score' : p.req.mode,
    printFrame: end.held ? p.printFrame : undefined,
    x,
    z,
    yaw,
    brake,
    throwElapsed: released ? p.total - p.feedStart : undefined,
    throwSeed: released ? p.req.throwSeed : undefined,
    deflection: released ? p.req.deflection : undefined,
  }
  if (board && !end.held && !released && !p.c.loose && req.mode === 'cycle')
    return board.auto(p.c, { x, z, yaw }, brake) ?? plan(p.c, req)
  if (board && end.held) {
    const candidates = board.choices(p.c, { x, z, yaw }, false)
    for (const { config } of candidates) {
      if (idOf(config) === idOf(p.c)) continue
      try {
        return plan(config, req)
      } catch {
        /* Try the next compatible node. */
      }
    }
  }
  return plan(p.c, req)
}
