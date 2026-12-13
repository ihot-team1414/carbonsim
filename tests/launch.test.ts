import { expect, test } from 'bun:test'
import { replayDetours, type Detour } from '../src/avoidance'
import { contactReplay } from '../src/contacts'
import { departure, endBase, idOf, Match, nodeInfo } from '../src/match'
import { BUMPER, defaults, DRIVE_ACCEL, extent, GRID, laneZ, plan } from '../src/motion'
import { fieldClear } from '../src/navigation'
import { pathGap, Traffic } from '../src/traffic'
import { zebraMatches } from '../src/zebra'

// Recorded second deliveries. The original choices waited 2–3 seconds at
// the grid for the same feeding lane even though other routes were open.
for (const [match, epoch, seed, gap] of [
  ['2023cmptx_sf6m1', 14.119644907330436, 1200054268, 0.04112309137270506],
  ['2023cmptx_sf4m1', 67.167754213289, 1199800285, 0.051421789903957835],
] as const) {
  test(`${match} launches during the next open crossing and replays the same curve`, () => {
    const traffic = new Traffic(true, zebraMatches.find((m) => m.match === match)!)
    traffic.now = epoch
    const board = new Match()
    const config = { ...defaults, ...nodeInfo(8), gap, seed, toss: true }
    const previous = plan(config, {
      mode: 'score',
      x: GRID - BUMPER - gap,
      z: laneZ(1, 2),
      yaw: 0,
    })
    board.record(previous)
    const brake = departure(previous, previous.settled)
    const raw = board.auto(config, endBase(previous), brake)!
    const cycle = traffic.start(raw, 0, board)
    expect(traffic.now).toBe(epoch)
    expect(traffic.timeAt(0)).toBe(epoch)
    expect(cycle.sample(0).q).toEqual(previous.sample(previous.settled).q)
    expect(board.scores.has(idOf(cycle.c))).toBeFalse()
    expect(board.gain(cycle.c).total).toBeGreaterThanOrEqual(5)
    expect(cycle.c.seed).toBe(seed)
    expect(cycle.flight.scored).toBeTrue()
    expect(cycle.settled).toBeLessThan(12.5)
    const contact = contactReplay(cycle, traffic.predict)
    expect(contact?.aligned).not.toBe(false)
    expect(contact?.maxOffset ?? 0).toBeLessThan(0.4)

    // Measure sustained motion at both ends, including any real hold
    // hidden inside a drive phase. Enforce the actual chassis acceleration.
    const p = contact?.plan ?? cycle
    const distance = (t: number, dt: number) => {
      const a = p.sample(t).q, b = p.sample(t + dt).q
      return Math.hypot(b[3] - a[3], b[4] - a[4])
    }
    expect(distance(0, 0.9)).toBeGreaterThan(0.5)
    expect(distance(p.grab, 1.6)).toBeGreaterThan(0.38)
    const h = 0.005
    let acceleration = 0, speed = 0
    for (let t = h; t < cycle.total - h; t += h) {
      const s = cycle.sample(t), a = cycle.sample(t - h).q, b = cycle.sample(t + h).q
      if (!fieldClear(s.q[3], s.q[4], extent(s.yaw))) throw Error(`Guard contact at ${t}`)
      acceleration = Math.max(acceleration, Math.hypot(
        b[3] - 2 * s.q[3] + a[3], b[4] - 2 * s.q[4] + a[4],
      ) / h ** 2)
      speed = Math.max(speed, s.speed)
    }
    expect(acceleration).toBeLessThanOrEqual(DRIVE_ACCEL)
    expect(speed).toBeGreaterThan(3.5)

    const routes: Record<string, Detour> = {}
    for (const ph of cycle.phases) if (ph.detour) routes[ph.name] = ph.detour
    const restored = plan(cycle.c, {
      ...cycle.req,
      coordinate: replayDetours(traffic.predict, structuredClone(routes)),
    })
    expect(restored.total).toBe(cycle.total)
    expect(pathGap(restored, traffic.replay.at, epoch)).toEqual(pathGap(cycle, traffic.replay.at, epoch))
    for (let t = 0; t < cycle.total; t += 0.031) {
      const a = cycle.sample(t), b = restored.sample(t)
      expect([b.q, b.speed, b.yaw]).toEqual([a.q, a.speed, a.yaw])
    }
  }, 15000)
}
