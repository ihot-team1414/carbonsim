import { expect, test } from 'bun:test'
import { contactReplay, type ContactData } from '../src/contacts'
import { Lookahead } from '../src/lookahead'
import { Match, departure, endBase, launchTime, nodeInfo } from '../src/match'
import { BUMPER, GRID, defaults, laneZ, plan, startingBase } from '../src/motion'
import { checkRoute } from '../src/rejoin'
import { Traffic } from '../src/traffic'
import { packContact, solve, unpackContact, type Job, type Reply } from '../src/trafficWorker'
import { nextDelivery } from '../src/variation'
import { zebraMatches } from '../src/zebra'

function start() {
  const match = new Match()
  const traffic = new Traffic(true)
  const cycle = traffic.start(match.auto(defaults, startingBase(defaults))!, 0, match)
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
    expect(ahead.checked(next, traffic)).toEqual({ plan: next, impacts: undefined })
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
  for (const id of [6, 4, 5]) match.scores.set(id, { ...defaults, ...nodeInfo(id) })
  // Start at the fourth dock of seed 1414. The next crossing involves
  // contact, so the following departure must use its actual launch clock.
  const gap = 0.0004937325728076257
  let cycle = plan(
    {
      ...defaults,
      ...nodeInfo(7),
      piece: 'cube',
      toss: true,
      seed: 2491200665,
      distance: 0.8,
      gap,
    },
    { mode: 'score', x: GRID - BUMPER - gap, z: laneZ(1, 1), yaw: 0 },
  )
  traffic.now = 107.53834517523427 - launchTime(cycle)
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
    for (let lap = 1; lap <= 2; lap++) {
      const handoff = launchTime(cycle)
      const epoch = traffic.timeAt(handoff)
      const brake = departure(cycle, handoff)!
      expect(brake.phase.name).toBe('Retract')
      expect(handoff).toBeLessThan(cycle.settled)
      const reply = response(worker)
      ahead.prefetch(cycle, traffic, match, handoff)
      const { id, result } = await reply
      expect(id).toBe(lap)
      expect(traffic.now).toBe(traffic.timeAt(0))
      expect(match.scores.size).toBe(2 + lap)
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
      const raw = board.auto(nextDelivery(cycle.c), endBase(cycle), brake)!
      const routed = reference.start(raw, 0, board)
      const expected = checkRoute(routed, reference.predict, 0, board)
      expect(next.c).toEqual(routed.c)
      expect(next.printFrame).toEqual(routed.printFrame)
      expect(checked.impacts?.last).toEqual(expected.impacts?.last)
      if (checked.impacts) {
        expect(result!.contact!.samples).toBeInstanceOf(Float64Array)
        hit = true
      }
      if (next.incoming) toss = true
      const p = checked.plan
      const events = (q: typeof p) => [q.feedStart, q.grab, q.drop, q.free, q.settled, q.total]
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
    expect(starts).toBe(1)
    expect(hit).toBeTrue()
    expect(toss).toBeTrue()
  } finally {
    worker.terminate()
  }
}, 20000)

test('the transferred contact buffer preserves split steps, delayed reaches and every body', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf10m1')!,
  )
  traffic.now = 28.4
  const cycle = plan(
    { ...defaults, piece: 'cube', col: 1, toss: true, seed: 1414 },
    { mode: 'cycle', x: GRID - BUMPER, z: 0, yaw: 0 },
  )
  let saved!: ContactData
  contactReplay(cycle, traffic.predict, 1.4, (data) => (saved = data))
  expect(saved.frames.some((frame) => frame.split)).toBeTrue()
  expect(saved.delayed.length).toBeGreaterThan(0)
  const packed = packContact(saved)
  const copy = structuredClone(packed, { transfer: [packed.samples.buffer] })
  expect(packed.samples.byteLength).toBe(0)
  expect(unpackContact(copy)).toEqual(saved)
})

test('ignore stale identities, late replies, changed placements, gaps or clocks', () => {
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
  reply({ id: enqueue().id, result: { ...result, gap: result.gap + 0.1 } })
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
