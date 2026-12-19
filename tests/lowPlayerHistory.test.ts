import { expect, test } from 'bun:test'
import { Quaternion } from 'three'
import type { Forecast } from '../src/2023/avoidance'
import { measuredBrake } from '../src/2023/braking'
import type { Continuation } from '../src/2023/contacts'
import { FloorCubes } from '../src/2023/cubeFloor'
import { restoreDeflection } from '../src/2023/cubeThrow'
import { Match, departure, endBase, fromBase, idOf, launchTime, nodeInfo, redirect } from '../src/2023/match'
import { BUMPER, GRID, defaults, laneZ, minReach, plan, type Plan } from '../src/2023/motion'
import { openingTime } from '../src/2023/opening'
import { framePeriod, latency, Perception, visible } from '../src/2023/perception'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { switchField } from '../src/2023/switching'
import { pendingThrow, releasedCube, trackCube } from '../src/2023/throwTraffic'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { draw, nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { witness, witnesses } from './throwFixtures'

const c = { ...defaults, seed: 1414, piece: 'cube' as const, col: 1, toss: false }
const cue = 0.45, elapsed = 2.3822873235876516
const ready = 2 * (1.35 + 0.3 * draw(c.seed, 89)) - elapsed
const empty = () => []
const far = () => [{ x: -12, z: -1.2, vx: 0, vz: 0, yaw: 0 }]
const retry = (yaw = 2.394159862) => plan(c, {
  mode: 'cycle', x: -4.0021489684, z: 2.5906719596, yaw, signal: cue, throwSeed: 2224079559,
})
const camera = new Perception(c.seed).memory(elapsed)
const waiting = { peers: [], camera, cube: { knownHits: 0, pending: false, ready } }

function recorded(raw: Plan, world: Forecast, initial?: Continuation, assist = false) {
  const records: Recording[] = []
  const direct = checkRoute(raw, world, 0, assist, (r) => records.push(...r), initial)
  const packed = records.map(({ contact, ...rest }) => ({ ...rest, contact: contact && packContact(contact) }))
  // Transfer the same fields as a worker, leaving the direct result usable for comparison.
  const copy = structuredClone(packed)
  const transfer: ArrayBuffer[] = []
  for (const { contact, reaction } of copy) {
    if (contact) transfer.push(contact.samples.buffer)
    if (contact?.steering) transfer.push(contact.steering.buffer)
    if (reaction) transfer.push(reaction.observed.buffer)
    if (reaction?.physical) transfer.push(reaction.physical.buffer)
  }
  const packet = structuredClone(copy, { transfer })
  const replay = restoreRun(raw, packet.map(({ contact, ...rest }) =>
    ({ ...rest, contact: contact && unpackContact(contact) })))
  return { runs: [direct, replay], records }
}

test('an empty field preserves the exact drive, camera and private reload across a second edit', () => {
  for (const yaw of [2.394159862, 0]) {
    const raw = retry(yaw)
    for (const initial of [waiting, { peers: [], camera }]) {
      const delayed = initial === waiting, release = delayed ? ready : cue
      const { runs, records } = recorded(raw, empty, initial)
      expect(records[0].contact).toBeUndefined()
      for (const { plan: p, impacts } of runs) {
        const cut = 0.206
        const next = switchField(p, cut, far, false, false, impacts).plan
        for (const route of [p, next]) {
          expect(route.feedStart).toBeCloseTo(release, 12)
          expect(route.queuedAt).toBe(delayed ? cue : undefined)
          expect(route.historyAt!(cut)!.camera.elapsed).toBeCloseTo(elapsed + cut, 12)
          expect(route.sample(cut).q).toEqual(raw.sample(cut).q)
          expect(route.observedAt!(cut).plan.req.throwSeed).toBe(raw.req.throwSeed)
          expect(route.observedAt!(cut).plan.queuedAt).toBeUndefined()
          expect(route.observedAt!(cut).plan.feedStart + (route === p ? 0 : cut)).toBeCloseTo(cue, 12)
          expect(route.sample(release).cargo).toEqual(raw.incoming!.at(0).cargo)
        }
        expect(p.historyAt!(0)!.cube?.ready).toBe(delayed ? ready : undefined)
        expect(p.historyAt!(cut)!.camera.frames.at(-1)).toEqual([51, []])
        expect(p.historyAt!(release)!.cube!.ready).toBeCloseTo(1.35 + 0.3 * draw(raw.req.throwSeed!, 89), 12)
        const dest = { ...c, row: 1 }
        expect(redirect(p, cue + 0.01, dest, 'cycle')).toBeNull()
        expect(redirect(p, p.sightedAt! - 1e-6, dest, 'cycle')).toBeNull()
        expect(idOf(redirect(p, p.sightedAt! + 0.01, dest, 'cycle')!.c)).toBe(idOf(dest))
        // No dummy contact recording or alternate motion when a player clock exists.
        for (let i = 0; i <= 198; i++) {
          const sample = p.sample(i / 360), intended = raw.sample(i / 360)
          expect(sample.q).toEqual(intended.q)
          expect(sample.yaw).toBe(intended.yaw)
          expect(sample.speed).toBe(intended.speed)
        }
      }
    }
  }
}, 30000)

test('only a physical low pass starts a new clock, including across a loaded score', () => {
  const atDock = { ...c, ...nodeInfo(13) }
  const score = plan(atDock, {
    mode: 'score', x: GRID - BUMPER - atDock.gap, z: laneZ(atDock.section, atDock.col), yaw: 0,
  })
  const release = launchTime(score)
  expect(score.sample(0).held).toBeTrue()
  expect(score.flight.scored).toBeTrue()
  expect(score.incoming).toBeUndefined()
  expect(release).toBeLessThan(ready)
  const next = plan({ ...nextDelivery(atDock), ...nodeInfo(10), piece: 'cube' }, {
    mode: 'cycle', ...endBase(score, release), brake: departure(score, release),
  })
  for (const initial of [undefined, waiting]) {
    for (const { plan: p } of recorded(score, far, initial).runs) {
      const memory = p.historyAt!(release)!
      if (initial) expect(memory.cube!.ready).toBeCloseTo(ready - release, 12)
      else expect(memory.cube?.ready).toBeUndefined()
      const again = checkRoute(next, far, 0, false, undefined, memory).plan
      expect(again.feedStart).toBeCloseTo(initial ? ready - release : 0, 12)
      expect(again.observedAt!(0).plan.feedStart).toBe(0)
      expect(again.historyAt!(again.feedStart)!.cube!.ready).toBeGreaterThanOrEqual(1.35)
    }
  }
  for (const config of [{ piece: 'cone', source: 'low' }, { piece: 'cube', source: 'high' }] as const) {
    const other = plan({ ...c, ...config }, retry(0).req)
    for (const field of [empty, far]) for (const { plan: p } of recorded(other, field, waiting).runs) {
      expect(p.historyAt!(0)!.cube!.ready).toBe(ready)
      expect(p.historyAt!(0.1)!.cube!.ready).toBeCloseTo(ready - 0.1, 12)
      expect(p.historyAt!(ready + 1e-6)!.cube?.ready).toBeUndefined()
      expect(p.historyAt!(p.feedStart)!.cube?.ready).toBeUndefined()
      expect(p.feedStart).toBe(other.feedStart)
      expect(p.queuedAt).toBeUndefined()
    }
  }
}, 30000)

test('an empty withdrawal after SF5 cannot revive the abandoned pickup or score its loose cube', () => {
  const seed = 7821
  const match = zebraMatches.find((m) => m.match.endsWith('sf5m1'))!
  const field = new Traffic(true, match, undefined, true)
  const board = new Match(field.agreement)
  const pose = { x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 }
  const raw = fromBase({
    ...c, seed, toss: true, ...board.nearestOpen('cube', 0, laneZ(1, 1)), passage: 'auto',
    moveArmWhileDriving: true, distance: minReach('cube'),
  }, pose)
  field.now = openingTime(seed, field.replay.at, match.period, pose, field.now, raw)
  const { plan: failed, impacts } = checkRoute(field.start(raw), field.world(board))
  expect(failed.lostThrow).toBeTrue()
  const stop = {
    ...trackCube(failed, { mode: 'pickup', ...endBase(failed), brake: measuredBrake(failed, failed.total, false) }),
    lostThrow: false,
  }
  const prior = failed.historyAt!(failed.total)!
  const initial = { camera: { ...prior.camera, frames: [] }, peers: [], cube: prior.cube }
  const world = (t: number) => field.replay.at(field.now + failed.total + t)
  for (const source of recorded(stop, empty, initial).runs) {
    const floor = new FloorCubes()
    floor.start(failed, impacts, field.world())
    floor.seek(failed.total)
    const loose = floor.leaveThrow(failed)!
    expect(loose).toBeDefined()
    const cut = stop.total * 0.35
    expect(source.plan.observedAt!(cut).plan.req.mode).toBe('pickup')
    expect(source.plan.historyAt!(cut)!.peers).toEqual([])
    const on = switchField(source.plan, cut, world, true, false, source.impacts)
    const off = switchField(on.plan, cut + 0.01, empty, false, false, on.impacts)
    for (const [i, run] of [source, on, off].entries()) {
      const p = run.plan
      floor.start(p, run.impacts, i === 1 ? world : empty, i ? run.stages[1].start : undefined)
      expect(p.total).toBeCloseTo(stop.total, 12)
      expect(p.historyAt!(cut)!.camera.elapsed).toBeCloseTo(prior.camera.elapsed + cut, 12)
      expect(p.sample(cut).q).toEqual(stop.sample(cut).q)
      expect(p.grab).toBe(Infinity)
      expect(p.feedStart).toBe(Infinity)
      expect(p.flight.scored).toBeFalse()
      expect(board.projected(p).points).toBe(board.points)
      for (const t of [p.total, 0, cut, 0.7 * p.total, p.total]) {
        floor.seek(t)
        expect(p.sample(t).held).toBeFalse()
        expect(floor.dropped.size).toBe(1)
        expect(floor.dropped.get(loose)?.loose).toBe(loose)
      }
    }
  }
}, 30000)

test('two images retain their own exposures and deliveries across edits and rewinds', () => {
  const raw = retry()
  const { runs, records } = recorded(raw, empty, waiting)
  const first = records[0].reaction!, next = records[1].reaction!
  const a = first.seen, b = a + framePeriod, notice = first.time, sight = b + latency
  expect(a).toBeCloseTo(94 / 180, 12)
  expect(a).toBeLessThan(ready)
  expect(ready).toBeLessThan(b)
  expect(b).toBeLessThan(notice)
  expect(first.missing).toBeTrue()
  expect(first.observed).toHaveLength(0)
  expect(first.following!.found).toBeTrue()
  expect(first.following!.observed).toHaveLength(0)
  expect(first.following!.time).toBeCloseTo(sight, 12)
  expect(next.found).toBeTrue()
  expect(next.time + notice).toBeCloseTo(sight, 12)
  const epsilon = 1e-7
  function check(p: Plan, firstDue: number, secondDue: number) {
    expect(p.feedStart).toBeCloseTo(ready, 12)
    expect(p.queuedAt).toBeCloseTo(cue, 12)
    expect(p.passNotice!.time).toBeCloseTo(secondDue, 12)
    expect(p.sightedAt!).toBeCloseTo(secondDue, 12)
    expect(p.observedAt!(firstDue - epsilon).plan.lostThrow).not.toBeTrue()
    expect(p.observedAt!(firstDue + epsilon).plan.lostThrow).toBeTrue()
    expect(p.observedAt!(secondDue - epsilon).plan.lostThrow).toBeTrue()
    const issued = p.observedAt!(secondDue + epsilon).plan
    expect(issued.req.throwElapsed).toBeCloseTo(secondDue - ready, 6)
    expect(issued.req.deflection).toBeUndefined()
    expect(issued.req.throwSeed).toBe(raw.req.throwSeed)
    expect(p.sample(secondDue).held).toBeFalse()
  }
  for (const source of runs) {
    const p = source.plan
    check(p, notice, sight)
    expect(pendingThrow(p, a - epsilon)?.exposure).toBeUndefined()
    expect(pendingThrow(p, a + epsilon)!.exposure!.following).toBeUndefined()
    expect(pendingThrow(p, b - epsilon)!.exposure!.following).toBeUndefined()
    expect(pendingThrow(p, b + epsilon)!.exposure!.following!.time).toBeCloseTo(latency - epsilon, 12)
    expect(pendingThrow(p, notice + epsilon)!.exposure!.found).toBeTrue()
    expect(pendingThrow(p, sight + epsilon)?.exposure).toBeUndefined()
    for (const event of [a, b, notice, sight]) for (const dt of [-epsilon, 0, epsilon]) {
      const t = event + dt
      const edited = switchField(p, t, far, false, false, source.impacts)
      // A not-yet-sampled tick is captured at the cut. The remaining
      // camera ticks follow the new drive's first 180 Hz sample.
      const firstDue = Math.min(a, t) + latency
      const secondDue = t < a + 2 * epsilon ? t + framePeriod + latency : Math.min(b, t) + latency
      check(edited.plan, firstDue, secondDue)
      expect(edited.plan.sample(t).q).toEqual(p.sample(t).q)
    }
    let edited = source
    for (const t of [0.59, 0.595, 0.61, 0.642, 0.59, 0.60199, 0.61001]) {
      edited = switchField(edited.plan, t, empty, false, true, edited.impacts)
      check(edited.plan, notice, sight)
    }
  }
}, 60000)

test('two visible blows in consecutive exposures cannot share or postpone a delivery', () => {
  const { p } = witness(witnesses[0])
  const raw = plan(p.c, { ...p.req, x: -1, z: -2 })
  const { x, z } = raw.incoming!.landing, yaw = raw.incoming!.at(Infinity).cargoYaw
  const edge = 0.039 + 0.082 * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
  for (const age of [1.98, 1.99]) {
    const at = raw.feedStart + age
    const peer = (t: number) => [{
      x: x + edge + 0.41 - 2.1 * Math.max(-1, Math.min(t - at, 0.4)),
      z, yaw: 0, vx: t >= at - 1 && t < at + 0.4 ? -2.1 : 0, vz: 0,
    }]
    const { runs, records } = recorded(raw, peer)
    const first = records[0].reaction!, second = records[1].reaction!
    const measured = restoreDeflection(first.observed), physical = restoreDeflection(first.physical!)
    expect(measured.hits).toHaveLength(1)
    expect(physical.hits).toHaveLength(2)
    const frame = first.seen + framePeriod
    expect(frame).toBeLessThan(first.time)
    const eligible = raw.feedStart + physical.hits[1].time + 0.02 <= frame
    expect(eligible).toBe(age === 1.98)
    expect(!!first.following).toBe(eligible)
    if (eligible) {
      expect(first.following!.observed).toEqual(second.observed)
      expect(first.following!.time).toBeCloseTo(frame + latency, 12)
      expect(first.time + second.seen).toBeCloseTo(frame, 12)
    } else expect(second.seen).toBeGreaterThan(0)
    const due = first.time + second.time
    expect(due - (first.time + second.seen)).toBeCloseTo(latency, 12)
    for (const r of runs) {
      const view = r.impacts!.sample(frame)!
      for (const flight of [measured, physical]) {
        const [x, , z] = flight.at(frame - raw.feedStart).cargo
        expect(visible(view, { x, z }, Math.hypot(x - view.own.x, z - view.own.z))).toBeTrue()
      }
      const check = (p: Plan) => {
        expect(p.observedAt!(first.time - 1e-6).plan.req.deflection).toBeUndefined()
        expect(p.observedAt!(first.time + 1e-6).plan.req.deflection!.data).toEqual(first.observed)
        expect(p.observedAt!(due - 1e-6).plan.req.deflection!.hits).toHaveLength(1)
        expect(p.observedAt!(due + 1e-6).plan.req.deflection!.data).toEqual(second.observed)
      }
      check(r.plan)
      if (eligible) {
        let edited = r
        for (const t of [frame + 0.01, first.time + 0.01, due - 1e-5, frame + 0.01]) {
          edited = switchField(edited.plan, t, peer, false, true, edited.impacts)
          check(edited.plan)
        }
      }
    }
  }
}, 90000)

test('a blind second tick cannot be filled in when the screen disappears between exposures', () => {
  const raw = retry(), a = 94 / 180, b = a + framePeriod
  const screen = () => [{ x: -7.962037263371018, z: 3.6324139498257093, yaw: 0, vx: 0, vz: 0 }]
  for (const r of recorded(raw, screen, waiting).runs) {
    const inView = (t: number, age: number) => {
      const f = r.impacts!.sample(t)!
      const [x, , z] = raw.incoming!.at(age).cargo
      return visible(f, { x, z }, Math.hypot(x - f.own.x, z - f.own.z))
    }
    expect(inView(a, a - cue)).toBeTrue()
    expect(inView(b, b - ready)).toBeFalse()
    const cut = 0.59
    const memory = pendingThrow(r.plan, cut)!
    expect(memory.exposure!.time + cut).toBeCloseTo(a + latency, 12)
    expect(memory.exposure!.following).toBeUndefined()
    const q = switchField(r.plan, cut, empty, false, false, r.impacts).plan
    expect(q.sightedAt!).toBeGreaterThan(b + latency)
    expect(q.sightedAt!).toBeCloseTo(r.plan.sightedAt!, 12)
    expect(q.observedAt!(b + latency).plan.lostThrow).toBeTrue()
  }
}, 15000)

test('a newly scheduled offer inherits the clock but no old pending images', () => {
  const raw = retry()
  for (const { plan: p } of recorded(raw, empty, waiting).runs) {
    const memory = p.historyAt!(0.59)!
    expect(memory.cube!.exposure!.following!.found).toBeTrue()
    const signal = memory.cube!.ready! + 0.1
    const next = plan(c, { ...raw.req, throwSeed: 89771955, signal })
    for (const { plan: q } of recorded(next, empty, memory).runs) {
      expect(q.historyAt!(0)!.camera.elapsed).toBe(memory.camera.elapsed)
      expect(q.historyAt!(0)!.cube!.ready).toBe(memory.cube!.ready!)
      expect(q.historyAt!(0)!.cube!.exposure).toBeUndefined()
      expect(q.feedStart).toBe(signal)
      expect(q.passNotice).toBeUndefined()
      expect(q.sightedAt!).toBeGreaterThan(signal + latency)
      expect(q.observedAt!(0.08).plan.req.throwSeed).toBe(89771955)
    }
  }
}, 15000)

test('SF8 retains a sliding cube and its velocity when traffic disappears after three known hits', () => {
  const match = zebraMatches.find((m) => m.match.endsWith('sf8m1'))!
  const field = new Traffic(true, match, undefined, true)
  const board = new Match(field.agreement)
  const pose = { x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 }
  const raw = fromBase({
    ...c, toss: true, ...board.nearestOpen('cube', 0, laneZ(1, 1)), passage: 'auto',
    moveArmWhileDriving: true, distance: minReach('cube'),
  }, pose)
  field.now = openingTime(c.seed, field.replay.at, match.period, pose, field.now, raw)
  const { runs } = recorded(field.start(raw), field.world(board), undefined, true)
  for (const { plan: p, impacts } of runs) {
    const t = 3.2198837004801066
    const known = p.observedAt!(t).plan.req.deflection!.hits
    expect(known).toHaveLength(3)
    expect(known.map(h => h.index)).toEqual([0, 0, 0])
    const body = (q: Plan) => releasedCube(q, t, new Quaternion(...q.observedAt!(t).printed!))
    const a = body(p)
    expect(a.v.x).toBeCloseTo(-0.3130771, 5)
    for (const keep of [false, true]) {
      const r = switchField(p, t, keep ? field.world(board) : empty, true, keep, impacts)
      const q = r.plan, b = body(q)
      expect(q.observedAt!(t).plan.req.deflection!.hits).toEqual(known)
      expect(q.sample(t).held).toBeFalse()
      expect(q.sample(t).q).toEqual(p.sample(t).q)
      expect(r.impacts!.sample(t)!.own).toEqual(impacts!.sample(t)!.own)
      expect(a.p.distanceTo(b.p)).toBeLessThan(1e-9)
      expect(a.q.angleTo(b.q)).toBeLessThan(1e-6)
      expect(a.v.distanceTo(b.v)).toBeLessThan(1e-5)
      expect(a.spin.distanceTo(b.spin)).toBeLessThan(1e-5)
      expect(q.sample(t - 0.1).cargo).toEqual(p.sample(t - 0.1).cargo)
      expect(body(q).p.distanceTo(a.p)).toBeLessThan(1e-9)
    }
  }
}, 90000)
