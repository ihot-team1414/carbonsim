import { expect, test } from 'bun:test'
import { Euler, Quaternion } from 'three'
import { defaults, GRID, BUMPER, plan, startingBase, type Plan } from '../src/motion'
import { Match } from '../src/match'
import { checkRoute, restoreRun, type Recording } from '../src/rejoin'
import { packContact, unpackContact } from '../src/trafficWorker'
import { switchField } from '../src/switching'
import { Traffic } from '../src/traffic'
import { witness, witnesses } from './throwFixtures'

function rotation(p: Plan, t: number) {
  const s = p.sample(t)
  return new Quaternion()
    .setFromEuler(new Euler(0, s.face - s.cargoYaw, 0))
    .multiply(new Quaternion().setFromEuler(new Euler(s.bank, -s.face, s.roll, 'ZXY')))
    .multiply(new Quaternion(...(p.observedAt?.(t).printed ?? p.printFrame!)))
}

test('a field switch while a collision image is in transit preserves the moving cube and the old command', () => {
  const { p, peers } = witness(witnesses[0])
  const run = checkRoute(p, peers)
  const t = run.stages[1].start - 0.04
  const state = run.plan.sample(t)
  const { plan: next } = switchField(run.plan, t, () => [], false, false, run.impacts)
  expect(next.sample(t).q).toEqual(state.q)
  expect(next.sample(t).cargo).toEqual(state.cargo)
  expect(Math.abs(rotation(next, t).dot(rotation(run.plan, t)))).toBeCloseTo(1, 10)
  expect(next.sample(t + 0.04).cargo).not.toEqual(state.cargo)
  expect(next.observedAt!(t + 0.04).plan.req.deflection).toBeUndefined()
  expect(next.observedAt!(t + 0.14).plan.req.deflection?.hits).toHaveLength(1)
  expect(next.sample(next.grab).held).toBeTrue()
  expect(next.flight.scored).toBeTrue()
  expect(next.feedStart).toBe(run.plan.feedStart)
}, 10000)

test('a switch before release uses the feed time of the executed approach', () => {
  const { p, peers } = witness(witnesses[0])
  const run = checkRoute(p, peers)
  const cut = 0.2
  const changed = switchField(run.plan, cut, peers, true, true, run.impacts)
  const approach = changed.stages[1]
  expect(changed.stages.length).toBeGreaterThan(2)
  expect(run.plan.feedStart).toBeGreaterThan(cut)
  expect(changed.plan.feedStart).toBe(cut + approach.plan.feedStart)
  expect(changed.plan.sample(cut).q).toEqual(run.plan.sample(cut).q)
  expect(changed.plan.sample(changed.plan.grab).held).toBeTrue()
}, 10000)

test('an assist switch after impact keeps the measured hit and discards later shoves', () => {
  const tr = new Traffic(true)
  const raw = new Match().auto(defaults, startingBase(defaults))!
  const previous = checkRoute(raw, tr.world(), 0, false)
  const hit = previous.impacts!.first!
  const cut = hit.time + 0.125
  const run = switchField(previous.plan, cut, tr.world(), true, true, previous.impacts)
  expect(previous.impacts!.last!.time).toBeGreaterThan(cut)
  expect(run.impacts!.sample(hit.time - 0.001)!.last).toBeUndefined()
  expect(run.impacts!.sample(cut)!.last).toEqual(hit)
  expect(run.impacts!.sample(cut + 0.02)!.last).toEqual(hit)
  expect(run.impacts!.offsetAt(cut - 0.001)).toBe(previous.impacts!.offsetAt(cut - 0.001))
  // A fresh command can have a different tracking error at the exact
  // instant the driver switches it on, even with identical odometry.
  expect(run.impacts!.offsetAt(cut)).toBe(
    Math.max(previous.impacts!.offsetAt(cut), run.stages[1].response!.offsetAt(0)),
  )
  expect(run.impacts!.maxOffset).toBeLessThan(previous.impacts!.maxOffset)
})

test('restoring traffic beside a moving bumper keeps odometry until the next physics tick', () => {
  const tr = new Traffic(true)
  const raw = new Match().auto(defaults, startingBase(defaults))!
  const before = checkRoute(raw, tr.world(), 0, false)
  const t = before.impacts!.first!.time + 0.125
  const empty = new Traffic(false)
  empty.now = tr.timeAt(t)
  empty.start(before.plan, t)
  expect(empty.timeAt(t + 0.25)).toBeCloseTo(tr.timeAt(t + 0.25), 10)
  expect(empty.sample(t)).toBeUndefined()
  const clear = switchField(before.plan, t, () => [], false, false, before.impacts)
  const restored = switchField(clear.plan, t, tr.world(), false, false, clear.impacts)
  const atCut = restored.impacts!.sample(t)!
  expect(atCut.own).toEqual(before.impacts!.sample(t)!.own)
  expect(atCut.last).toBeUndefined()
  expect(restored.impacts!.first!.time).toBeCloseTo(t + 1 / 180, 10)
})

test('switching after a delayed chute call keeps the gravity feed moving', () => {
  const tr = new Traffic(true)
  const raw = plan(defaults, { mode: 'cycle', x: GRID - BUMPER, z: 0, yaw: 0 })
  const current = checkRoute(raw, tr.world())
  const feed = current.plan.feedStart,
    t = feed + 0.12
  const { plan: after } = switchField(current.plan, t, () => [], false, false, current.impacts)
  expect(after.feedStart).toBe(feed)
  expect(after.sample(t).q).toEqual(current.plan.sample(t).q)
  for (let i = t; i < current.plan.grab; i += 0.025) {
    current.plan
      .sample(i)
      .cargo.forEach((x, j) => expect(after.sample(i).cargo[j]).toBeCloseTo(x, 7))
  }
  expect(after.sample(after.grab).held).toBeTrue()
  expect(after.flight.scored).toBeTrue()
})

test('a repeated deflection survives transfer with no tape, stale grip, or erased segment', () => {
  const { p, peers } = witness(witnesses[1])
  let data!: Recording[]
  const run = checkRoute(p, peers, 0, true, (list) => {
    data = list.map(({ contact, ...rest }) => ({
      ...structuredClone(rest),
      contact: contact && unpackContact(structuredClone(packContact(contact))),
    }))
  })
  const replay = restoreRun(p, data)
  expect(data.length).toBeGreaterThan(3)
  expect(replay.impacts!.maxOffset).toBe(run.impacts!.maxOffset)
  expect(replay.impacts!.last).toEqual(run.impacts!.last)
  expect(replay.plan.req.deflection!.hits.length).toBeGreaterThan(1)
  for (const [i, s] of replay.stages.entries()) {
    expect(s.start).toBe(run.stages[i].start)
    expect(s.response!.maxOffset).toBe(run.stages[i].response!.maxOffset)
    expect(s.response!.offsetAt(s.plan.total)).toBe(s.response!.maxOffset)
    expect(s.response!.intents).toEqual(run.stages[i].response!.intents)
    if (i) {
      const previous = replay.stages[i - 1].plan
      expect(previous.flight.scored).toBeFalse()
      expect(previous.grab).toBe(Infinity)
      const begin = s.plan.sample(0),
        end = previous.sample(previous.total)
      expect(begin.held).toBeFalse()
      end.q.forEach((x, j) => expect(begin.q[j]).toBeCloseTo(x, 7))
      // The contact solver coalesces steady sliding over up to 6 ms.
      // Reintegrating across a new camera cutoff must stay within 0.02 mm.
      expect(Math.hypot(...end.cargo.map((x, j) => begin.cargo[j] - x))).toBeLessThan(0.00002)
      expect(
        Math.abs(rotation(replay.plan, s.start).dot(rotation(replay.plan, s.start - 0.000001))),
      ).toBeCloseTo(1, 6)
    }
  }
  for (let t = 0; t < run.plan.total; t += 0.025) {
    const a = run.plan.sample(t),
      b = replay.plan.sample(t)
    expect([a.q, a.cargo, a.roll, a.speed, a.held]).toEqual([b.q, b.cargo, b.roll, b.speed, b.held])
  }
  expect(replay.plan.flight.scored).toBeTrue()
  expect(replay.plan.sample(replay.plan.grab).held).toBeTrue()
}, 20000)
