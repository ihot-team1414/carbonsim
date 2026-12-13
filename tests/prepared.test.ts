import { expect, test } from 'bun:test'
import { replayDetours, type Detour } from '../src/avoidance'
import { BUMPER, GRID, defaults, laneZ, plan, type Plan, type Request } from '../src/motion'
import { Traffic } from '../src/traffic'
import { departure, endBase, launchTime, Match } from '../src/match'
import { nextDelivery } from '../src/variation'

function sameMotion(p: Plan, req: Request) {
  const data = structuredClone(p.prepared)
  const warmed = plan(structuredClone(p.c), req, data)
  expect(warmed.prepared.key).toBe(p.prepared.key)
  // Same array identity here proves the restore path actually ran.
  expect(warmed.place).toBe(data.score.place)
  expect(warmed.total).toBe(p.total)
  expect(warmed.phases.map(({ name, start, end, peak }) => [name, start, end, peak])).toEqual(
    p.phases.map(({ name, start, end, peak }) => [name, start, end, peak]),
  )
  for (let t = 0; t <= p.total; t += 0.013) {
    const a = p.sample(t),
      b = warmed.sample(t)
    expect([b.q, b.yaw, b.speed, b.cargo, b.cargoYaw, b.roll, b.bank, b.held]).toEqual([
      a.q,
      a.yaw,
      a.speed,
      a.cargo,
      a.cargoYaw,
      a.roll,
      a.bank,
      a.held,
    ])
  }
  for (const phase of p.phases)
    expect(warmed.forces((phase.start + phase.end) / 2)).toEqual(
      p.forces((phase.start + phase.end) / 2),
    )
}

const start = { mode: 'cycle' as const, x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 }

test('worker playback keeps every timed turn, reach and release on the same curve', () => {
  for (const seed of [0, 4, 1414, 7821]) {
    for (const cube of [false, true]) {
      const p = plan(
        {
          ...defaults,
          seed,
          section: 1,
          col: cube ? 1 : 0,
          piece: cube ? 'cube' : 'cone',
          toss: true,
        },
        start,
      )
      sameMotion(p, start)
    }
  }
})

test('a worker can restore a selected pass from the retraction of the previous cycle', () => {
  const tr = new Traffic(true),
    board = new Match()
  const p = plan({ ...defaults, section: 1, toss: true, seed: 4458 }, start)
  const t = launchTime(p)
  board.record(p)
  tr.sample(t)
  const next = tr.start(board.auto(nextDelivery(p.c), endBase(p), departure(p, t))!, 0, board)
  const routes: Record<string, Detour> = {}
  for (const phase of next.phases) if (phase.detour) routes[phase.name] = phase.detour
  sameMotion(next, { ...next.req, coordinate: replayDetours(tr.predict, structuredClone(routes)) })
}, 12000)

test('a change in geometry, mass, start or passage discards the worker solution', () => {
  const c = { ...defaults, seed: 1414, section: 1 }
  const p = plan(c, start)
  for (const [a, b] of [
    [{ ...c, gap: 0.036 }, start],
    [{ ...c, ballast: 48 }, start],
    [c, { ...start, z: 1.5 }],
    [c, { ...start, lanes: { Drive: 3 } }],
  ] as const) {
    const changed = plan(a, b, p.prepared)
    expect(changed.prepared.key).not.toBe(p.prepared.key)
    expect(changed.place).not.toBe(p.place)
    const fresh = plan(a, b)
    expect(changed.total).toBe(fresh.total)
    expect(changed.sample(changed.total * 0.32).q).toEqual(fresh.sample(fresh.total * 0.32).q)
  }
})
