import { expect, test } from 'bun:test'
import { contactReplay, type ContactData } from '../src/contacts'
import { Lookahead } from '../src/lookahead'
import { Match, departure, endBase, launchTime, nodeInfo } from '../src/match'
import { BUMPER, GRID, defaults, laneZ, plan, startingBase } from '../src/motion'
import { checkRoute, rejoin, restoreRun, type Recording } from '../src/rejoin'
import { Traffic } from '../src/traffic'
import { packContact, solve, unpackContact, type Job, type Reply } from '../src/trafficWorker'
import { nextDelivery } from '../src/variation'
import { zebraMatches } from '../src/zebra'

function start(config = defaults) {
  const match = new Match()
  const traffic = new Traffic(true)
  const cycle = traffic.start(match.auto(config, startingBase(config))!, 0, match)
  return { match, traffic, cycle }
}

function response(worker: Worker) {
  return new Promise<Reply>((resolve, reject) => {
    worker.addEventListener(
      'message',
      (event) => {
        worker.removeEventListener('error', reject)
        resolve(event.data)
      },
      { once: true },
    )
    worker.addEventListener('error', reject, { once: true })
  })
}

test('worker returns an exact Auto continuation and advances the replay only at handoff', async () => {
  const { match, traffic, cycle } = start()
  const worker = new Worker(new URL('../src/trafficWorker.ts', import.meta.url))
  try {
    const ahead = new Lookahead(() => worker)
    const reply = response(worker)
    ahead.prefetch(cycle, traffic, match)
    await reply
    expect(traffic.now).toBe(7.5)
    expect(match.scores.size).toBe(0)
    traffic.sample(cycle.settled)
    match.record(cycle)
    const next = ahead.take(cycle, traffic, match)!
    const reference = new Traffic(true)
    reference.now = traffic.now
    const raw = match.auto(cycle.c, endBase(cycle), departure(cycle, cycle.settled))!
    const expected = reference.start(raw, 0, match)
    expect(next.c).toEqual(expected.c)
    expect(next.total).toBe(expected.total)
    const live = ahead.checked(next, traffic)!
    const direct = checkRoute(expected, reference.world(), 0, true, undefined, undefined, match)
    expect(live.plan.settled).toBe(direct.plan.settled)
    expect(live.impacts?.last).toEqual(direct.impacts?.last)
    for (let t = 0; t <= live.plan.total; t += 0.043) {
      expect(live.plan.sample(t).q).toEqual(direct.plan.sample(t).q)
      expect(live.impacts?.sample(t)).toEqual(direct.impacts?.sample(t))
    }
    expect(next.sample(0).q).toEqual(cycle.sample(cycle.settled).q)
    for (let t = 0; t <= next.total; t += 0.031) {
      const a = next.sample(t),
        b = expected.sample(t)
      expect([a.q, a.yaw, a.speed]).toEqual([b.q, b.yaw, b.speed])
    }
    expect(traffic.sample(0.17)).toEqual(reference.sample(0.17))
    expect(ahead.take(cycle, traffic, match)).toBeUndefined()
  } finally {
    worker.terminate()
  }
}, 15000)

test('a warm worker preserves the armed launch, impacts and seeded toss through consecutive scores', async () => {
  const recording = zebraMatches.find((m) => m.match === '2023cmptx_sf12m1')!
  const traffic = new Traffic(true, recording)
  let match = new Match()
  for (const id of [6, 4]) match.scores.set(id, { ...defaults, ...nodeInfo(id) })
  // Start at the third dock of seed 1414 with a fixed SF12 launch.
  // A toss and a bumper hit exercise two clocks on the same live worker.
  const gap = 0.04611711721592767
  let cycle = plan(
    { ...defaults, ...nodeInfo(5), toss: true, seed: 874375115, gap },
    { mode: 'score', x: GRID - BUMPER - gap, z: laneZ(0, 2), yaw: 0 },
  )
  traffic.now = 95 - launchTime(cycle)
  traffic.startPrepared()
  const worker = new Worker(new URL('../src/trafficWorker.ts', import.meta.url))
  let starts = 0
  const ahead = new Lookahead(() => {
    starts++
    return worker
  })
  let hit = false,
    toss = false
  try {
    let reply = response(worker)
    for (let lap = 1; lap <= 2; lap++) {
      const handoff = launchTime(cycle)
      const epoch = traffic.timeAt(handoff)
      const brake = departure(cycle, handoff)!
      expect(brake.phase.name).toBe('Retract')
      expect(handoff).toBeLessThan(cycle.settled)
      ahead.prefetch(cycle, traffic, match, handoff)
      const { id, result } = await reply
      expect(id).toBe(lap)
      expect(traffic.now).toBe(traffic.timeAt(0))
      expect(match.scores.size).toBe(1 + lap)
      // Finish one extra search before the handoff and carry the next
      // one across it while the same worker is still calculating.
      reply = response(worker)
      traffic.sample(handoff * 0.6)
      ahead.prefetch(cycle, traffic, match, handoff)
      if (lap === 1) await reply
      ahead.prefetch(cycle, traffic, match, handoff)
      expect(traffic.now).toBe(traffic.timeAt(handoff * 0.6))
      const board = match.projected(cycle)
      traffic.sample(handoff)
      const next = ahead.take(cycle, traffic, board)!
      expect(traffic.timeAt(0)).toBe(epoch)
      expect(next.prepared.key).toBe(result!.prepared.key)
      expect(next.sample(0).q).toEqual(cycle.sample(handoff).q)
      expect(ahead.checked({ ...next }, traffic)).toBeUndefined()
      expect(ahead.checked(next, new Traffic(true, recording))).toBeUndefined()
      const checked = ahead.checked(next, traffic)!
      expect(ahead.checked(next, traffic)).toBeUndefined()

      const reference = new Traffic(true, recording)
      reference.now = epoch
      const raw = board.auto(nextDelivery(cycle.c), endBase(cycle, handoff), brake)!
      const initial = cycle.historyAt?.(handoff)
      if (lap === 2) expect(initial?.camera.frames.length).toBeGreaterThan(10)
      const routed = reference.start(raw, 0, board, true, initial?.camera)
      const expected = checkRoute(routed, reference.world(), 0, true, undefined, initial, board)
      expect(checked.plan.c).toEqual(expected.plan.c)
      expect(next.c).toEqual(routed.c)
      expect(next.printFrame).toEqual(routed.printFrame)
      expect(checked.impacts?.last).toEqual(expected.impacts?.last)
      if (checked.impacts) {
        expect(result!.recording[0].contact!.samples).toBeInstanceOf(Float64Array)
        expect(result!.recording[0].contact!.steering).toBeInstanceOf(Float64Array)
        if (checked.impacts.last) hit = true
      }
      if (next.incoming) toss = true
      const p = checked.plan
      const events = (q: typeof p) => [
        q.feedStart,
        q.grab,
        q.drop,
        q.free,
        q.settled,
        q.total,
        launchTime(q),
      ]
      const times = events(p)
      expect(times).toEqual(events(expected.plan))
      for (let t = 0; t < p.total; t += 0.037) times.push(t)
      for (const t of times) {
        const { phase: a, ...actual } = p.sample(t)
        const { phase: b, ...direct } = expected.plan.sample(t)
        expect([a.name, actual]).toEqual([b.name, direct])
        expect(checked.impacts?.sample(t)).toEqual(expected.impacts?.sample(t))
      }
      cycle = p
      match = board
    }
    const handoff = launchTime(cycle)
    ahead.prefetch(cycle, traffic, match, handoff)
    const third = await reply
    expect(third.id).toBe(3)
    traffic.sample(handoff)
    const next = ahead.take(cycle, traffic, match.projected(cycle))!
    expect(next.prepared.key).toBe(third.result!.prepared.key)
    expect(next.sample(0).q).toEqual(cycle.sample(handoff).q)
    expect(ahead.checked(next, traffic)).toBeDefined()
    expect(starts).toBe(1)
    expect(hit).toBeTrue()
    expect(toss).toBeTrue()
  } finally {
    worker.terminate()
  }
}, 20000)

test('a permanently blocked dock preserves the attempted reach and only changes target after stopping', () => {
  const board = new Match()
  for (let i = 1; i < 27; i++) if (i !== 8) board.scores.set(i, { ...defaults, ...nodeInfo(i) })
  const first = plan(
    { ...defaults, ...nodeInfo(8), toss: true, seed: 1414 },
    { mode: 'cycle', x: GRID - BUMPER, z: laneZ(0, 1), yaw: 0 },
  )
  // Pin the first dock closed regardless of how the traffic router evolves.
  const at = () => [{ x: first.dock[3], z: first.dock[4], yaw: 0, vx: 0, vz: 0 }]
  let sent!: Recording[]
  const checked = checkRoute(first, at, 0, true, (items) => (sent = structuredClone(items)))
  expect(sent).toHaveLength(1)
  expect(sent[0].contact).toBeDefined()
  const played = restoreRun(first, sent)
  expect(checked.impacts?.aligned).toBeFalse()
  expect(played.impacts?.unaligned).toBe(checked.impacts!.unaligned)
  expect(played.plan.c).toEqual(first.c)
  expect(played.plan.free).toBe(Infinity)
  expect(played.plan.flight.scored).toBeFalse()
  expect(played.plan.sample(0).q).toEqual(first.sample(0).q)
  const end = played.plan.sample(played.plan.total)
  expect(end.held).toBeTrue()
  expect(end.q).toEqual(checked.plan.sample(checked.plan.total).q)
  board.record(played.plan)
  const retry = rejoin(played.plan, board)
  expect(retry.c).toMatchObject(nodeInfo(0))
  expect(retry.sample(0).q).toEqual(end.q)
  expect(retry.sample(0).held).toBeTrue()
  expect(board.scores.size).toBe(25)
}, 15000)

test('only one extra search can run and a redirect immediately replaces it', () => {
  const { match, traffic, cycle } = start({ ...defaults, seed: 1414, toss: true })
  const handoff = launchTime(cycle)
  const jobs: Job[] = []
  let stopped = 0
  const worker = {
    terminate: () => stopped++,
    postMessage: (job: Job) => jobs.push(job),
  } as unknown as Worker
  const ahead = new Lookahead(() => worker)
  const request = (p = cycle) => ahead.prefetch(p, traffic, match, handoff)
  request()
  const result = solve(jobs[0])!
  const reply = ({ id }: Job) =>
    worker.onmessage!(new MessageEvent('message', { data: { id, result } }))
  reply(jobs[0])
  request()
  expect(jobs).toHaveLength(1)
  traffic.sample(0.7 * handoff)
  request()
  request()
  expect(jobs).toHaveLength(2)
  expect(jobs[1].scores.size).toBe(2)

  const changed = { ...cycle }
  request(changed)
  expect(stopped).toBe(1)
  expect(jobs).toHaveLength(3)
  reply(jobs[1])
  reply(jobs[2])
  request(changed)
  expect(jobs).toHaveLength(4)
  // Losing the speculative worker must leave the first departure intact.
  worker.onmessageerror!(new MessageEvent('messageerror'))
  request(changed)
  expect(jobs).toHaveLength(4)
  traffic.sample(handoff)
  const board = match.projected(changed)
  const ready = ahead.take(changed, traffic, board)!
  const next = ahead.checked(ready, traffic)!.plan
  ahead.prefetch(next, traffic, board, launchTime(next))
  expect(jobs).toHaveLength(5)
  ahead.clear()
}, 15000)

test('the transferred contact buffer preserves split steps, held commands and every body', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf10m1')!,
  )
  traffic.now = 28.476
  traffic.startPrepared()
  const cycle = plan(
    { ...defaults, piece: 'cube', col: 1, toss: true, seed: 1414 },
    { mode: 'cycle', x: GRID - BUMPER, z: 0, yaw: 0 },
  )
  let saved!: ContactData
  contactReplay(cycle, traffic.world(), 1.4, (data) => (saved = data))
  expect(saved.frames.some((frame) => frame.split)).toBeTrue()
  expect(saved.frames.some((frame) => frame.motor)).toBeTrue()
  expect(saved.times.some((t, i) => i > 0 && t === saved.times[i - 1])).toBeTrue()
  const packed = packContact(saved)
  const copy = structuredClone(packed, { transfer: [packed.samples.buffer] })
  expect(packed.samples.byteLength).toBe(0)
  expect(unpackContact(copy)).toEqual(saved)
})

test('ignore stale identities, late replies, changed placements, durations or clocks', () => {
  const { match, traffic, cycle } = start()
  const jobs: Job[] = []
  const worker = {
    terminate() {},
    postMessage: (job: Job) => jobs.push(structuredClone(job)),
  } as unknown as Worker
  const ahead = new Lookahead(() => worker)
  const enqueue = () => {
    ahead.prefetch(cycle, traffic, match)
    return jobs.at(-1)!
  }
  const first = enqueue()
  enqueue()
  expect(jobs).toHaveLength(1)
  const result = solve(first)!
  function reply(data: Reply) {
    worker.onmessage!(new MessageEvent('message', { data }))
  }
  ahead.clear()
  const current = enqueue()
  reply({ id: first.id, result })
  traffic.sample(cycle.settled)
  match.record(cycle)
  expect(ahead.take(cycle, traffic, match)).toBeUndefined()
  reply({ id: current.id, result })
  expect(ahead.take(cycle, traffic, match)).toBeUndefined()
  reply({ id: enqueue().id, result: { ...result, total: result.total + 0.1 } })
  expect(ahead.take(cycle, traffic, match)).toBeUndefined()
  reply({ id: enqueue().id, result })
  expect(ahead.take({ ...cycle }, traffic, match)).toBeUndefined()
  expect(ahead.take(cycle, new Traffic(true), match)).toBeUndefined()
  expect(ahead.take(cycle, traffic, new Match())).toBeUndefined()
  reply({ id: enqueue().id, result })
  traffic.advance(0.05)
  expect(ahead.take(cycle, traffic, match)).toBeUndefined()
  expect(traffic.timeAt(0)).toBe(7.5)

  // Repeated prefetch calls must replace obsolete work while there is
  // still time to solve, including a same-size change in occupied nodes.
  match.scores.set(9, { ...defaults, ...nodeInfo(9) })
  const before = enqueue()
  match.scores.delete(9)
  match.scores.set(11, { ...defaults, ...nodeInfo(11) })
  expect(enqueue().id).not.toBe(before.id)
  const placed = jobs.at(-1)!
  traffic.startPrepared()
  expect(enqueue().id).not.toBe(placed.id)
  expect(jobs.at(-1)!.epoch).toBe(traffic.timeAt(cycle.settled))
  ahead.clear()
})

test('a later seek cannot reuse the accepted contact clock', () => {
  const { match, traffic, cycle } = start()
  const worker = {
    postMessage(job: Job) {
      worker.onmessage!(new MessageEvent('message', { data: { id: job.id, result: solve(job) } }))
    },
  } as unknown as Worker
  const ahead = new Lookahead(() => worker)
  const handoff = launchTime(cycle)
  ahead.prefetch(cycle, traffic, match, handoff)
  traffic.sample(handoff)
  const next = ahead.take(cycle, traffic, match.projected(cycle))!
  expect(next).toBeDefined()
  traffic.sample(0.25)
  expect(ahead.checked(next, traffic)).toBeUndefined()
  traffic.sample(0)
  expect(ahead.checked(next, traffic)).toBeUndefined()
})

test('unavailable worker leaves the synchronous planner in control', () => {
  const { match, traffic, cycle } = start()
  let attempts = 0
  const ahead = new Lookahead(() => {
    attempts++
    throw Error('no worker')
  })
  ahead.prefetch(cycle, new Traffic(false), match)
  expect(attempts).toBe(0)
  ahead.prefetch(cycle, traffic, match)
  ahead.prefetch(cycle, traffic, match)
  expect(attempts).toBe(1)
  expect(ahead.take(cycle, traffic, match)).toBeUndefined()
})
