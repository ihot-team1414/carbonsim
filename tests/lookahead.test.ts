import { expect, test } from 'bun:test'
import { Lookahead } from '../src/lookahead'
import { Match, departure, endBase } from '../src/match'
import { defaults, startingBase } from '../src/motion'
import { Traffic } from '../src/traffic'
import { solve, type Job, type Reply } from '../src/trafficWorker'

function start() {
  const match = new Match()
  const traffic = new Traffic(true)
  const cycle = traffic.start(match.auto(defaults, startingBase(defaults))!, 0, match)
  return { match, traffic, cycle }
}

test('worker returns an exact Auto continuation and advances the replay only at handoff', async () => {
  const { match, traffic, cycle } = start()
  const worker = new Worker(new URL('../src/trafficWorker.ts', import.meta.url))
  try {
    const ahead = new Lookahead(() => worker)
    const reply = new Promise<void>((resolve, reject) => {
      worker.addEventListener('message', () => resolve())
      worker.addEventListener('error', reject)
    })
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
