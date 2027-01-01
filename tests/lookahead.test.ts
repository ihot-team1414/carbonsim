import { expect, test } from 'bun:test'
import { contactReplay, type ContactData } from '../src/2023/contacts'
import { Lookahead } from '../src/2023/lookahead'
import { Match, departure, endBase, idOf, launchTime, nodeInfo } from '../src/2023/match'
import {
  BUMPER,
  GRID,
  defaults,
  laneZ,
  minReach,
  plan,
  startingBase,
  windUp,
  type Plan,
} from '../src/2023/motion'
import { reloadInterval } from '../src/2023/handling'
import {
  checkRoute,
  rejoin,
  restoreRun,
  retryThrow,
  type Recording,
  type Run,
} from '../src/2023/rejoin'
import { covers, throwFor } from '../src/2023/rollouts'
import { Traffic } from '../src/2023/traffic'
import { packContact, solve, unpackContact, type Job, type Reply } from '../src/2023/trafficWorker'
import { alternateAim, nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { posted } from './recordings'
import { expectNear } from './soloDrive'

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
  const worker = new Worker(new URL('../src/2023/trafficWorker.ts', import.meta.url))
  try {
    const ahead = new Lookahead(() => worker)
    const reply = response(worker)
    ahead.prefetch(cycle, traffic, match, cycle.settled)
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
    expect(next.robot(0).q).toEqual(cycle.robot(cycle.settled).q)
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
}, 90000)

test('a warm worker preserves the armed launch, impacts and seeded toss through consecutive scores', async () => {
  const recording = zebraMatches.find((m) => m.match === '2023cmptx_sf12m1')!
  const traffic = new Traffic(true, recording)
  let match = new Match()
  for (const id of [6, 4]) match.scores.set(id, { ...defaults, ...nodeInfo(id) })
  // Start at the third dock of seed 1414 with a fixed SF12 launch.
  // A toss and a bumper hit exercise two clocks on the same live worker.
  const gap = 0.04611711721592767
  let cycle: Plan = plan(
    { ...defaults, ...nodeInfo(5), toss: true, seed: 874375115, gap },
    { mode: 'score', x: GRID - BUMPER - gap, z: laneZ(0, 2), yaw: 0 },
  )
  traffic.now = 95 - launchTime(cycle)
  traffic.startPrepared()
  const worker = new Worker(new URL('../src/2023/trafficWorker.ts', import.meta.url))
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
      expect(next.robot(0).q).toEqual(cycle.robot(handoff).q)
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
    expect(next.robot(0).q).toEqual(cycle.robot(handoff).q)
    expect(ahead.checked(next, traffic)).toBeDefined()
    expect(starts).toBe(1)
    expect(hit).toBeTrue()
    expect(toss).toBeTrue()
  } finally {
    worker.terminate()
  }
}, 90000)

test('a permanently blocked dock preserves the attempted reach and only changes target after stopping', () => {
  const board = new Match()
  for (let i = 1; i < 27; i++) if (i !== 8) board.scores.set(i, { ...defaults, ...nodeInfo(i) })
  const first = plan(
    { ...defaults, ...nodeInfo(8), toss: true, seed: 1416 },
    { mode: 'cycle', x: GRID - BUMPER, z: laneZ(0, 1), yaw: 0 },
  )
  // Pin the first dock closed regardless of how the traffic router evolves.
  const at = () => [{ x: first.dock[3], z: first.dock[4], yaw: 0, vx: 0, vz: 0 }]
  let sent!: Recording[]
  const checked = checkRoute(first, at, 0, true, (items) => (sent = posted(items)))
  expect(sent).toHaveLength(1)
  expect(sent[0].contact).toBeDefined()
  const played = restoreRun(first, sent)
  expect(checked.impacts?.aligned).toBeFalse()
  expect(played.impacts?.unaligned).toBe(checked.impacts!.unaligned)
  expect(played.plan.c).toEqual(first.c)
  expect(played.plan.free).toBe(Infinity)
  expect(played.plan.flight.scored).toBeFalse()
  expectNear(played.plan.sample(0).q, first.sample(0).q)
  const end = played.plan.sample(played.plan.total)
  expect(end.held).toBeTrue()
  expect(end.q).toEqual(checked.plan.sample(checked.plan.total).q)
  board.record(played.plan)
  const retry = rejoin(played.plan, board)
  expect(retry.c).toMatchObject(nodeInfo(0))
  expect(retry.robot(0).q).toEqual(played.plan.robot(played.plan.total).q)
  expect(retry.sample(0).held).toBeTrue()
  expect(board.scores.size).toBe(25)
}, 90000)

test('only one extra search can run and a redirect immediately replaces it', () => {
  const { match, traffic, cycle } = start({ ...defaults, seed: 1416, toss: true })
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
}, 90000)

test('the transferred contact buffer preserves held commands and every body', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf4m1')!,
  )
  traffic.now = 66.6
  traffic.startPrepared()
  const cycle = plan(
    { ...defaults, piece: 'cube', col: 1, toss: true, seed: 1414 },
    { mode: 'cycle', x: GRID - BUMPER, z: 0, yaw: 0 },
  )
  let saved!: ContactData
  contactReplay(cycle, traffic.world(), 1.4, (data) => (saved = data))
  expect(saved.times.some((t, i) => i > 0 && t === saved.times[i - 1])).toBeTrue()
  const packed = packContact(saved)
  const copy = structuredClone(packed, { transfer: [packed.samples.buffer] })
  expect(packed.samples.byteLength).toBe(0)
  const { tape, ...rest } = unpackContact(copy)
  const { tape: original, ...contact } = saved
  expect(rest).toEqual(contact)
  const { track, ...log } = tape
  const { track: recorded, ...events } = original
  expect(log).toEqual(events)
  expect(track.end).toBe(recorded.end)
  for (let t = recorded.end; t > recorded.end - 2; t -= 0.013)
    expect(track.sample(t)).toEqual(recorded.sample(t))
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
    ahead.prefetch(cycle, traffic, match, cycle.settled)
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

test('prefetch includes only played scores and stops at an agreement change or the last owned node', () => {
  const recording = zebraMatches.find((m) => m.match.endsWith('sf12m1'))!
  const traffic = new Traffic(true, recording, 2075, true)
  const board = new Match(traffic.agreement)
  const cycle = board.auto(defaults, startingBase(defaults))!
  const handoff = launchTime(cycle)
  const future = board.copy()
  const pickup = { team: 973, source: 'field' as const, x: -5, z: 4 }
  cycle.teammateScores = [
    { time: handoff, placement: future.recordDelivery(pickup, 0)! },
    { time: handoff + 0.01, placement: future.recordDelivery(pickup, 0)! },
  ]
  const jobs: Job[] = []
  let stopped = 0
  const ahead = new Lookahead(
    () =>
      ({
        postMessage: (job: Job) => jobs.push(structuredClone(job)),
        terminate: () => stopped++,
      }) as unknown as Worker,
  )
  ahead.prefetch(cycle, traffic, board, handoff)
  expect(jobs).toHaveLength(1)
  expect(jobs[0].scores).toEqual(board.projected(cycle, handoff).scores)
  expect(jobs[0].scores.has(4)).toBeTrue()
  expect(jobs[0].scores.has(13)).toBeFalse()
  const changed = board.agreement!.map((team) => (team === 1414 ? team : 0))
  expect(solve({ ...jobs[0], agreement: changed })).toBeUndefined()
  ahead.prefetch({ ...cycle, agreement: changed }, traffic, board, handoff)
  expect(stopped).toBe(1)
  expect(jobs).toHaveLength(1)
  for (let id = 0; id < 27; id++) {
    if (id !== idOf(cycle.c) && board.canScore(id))
      board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  }
  expect(board.remaining).toBe(1)
  ahead.prefetch(cycle, traffic, board, handoff)
  expect(jobs).toHaveLength(1)
})

test('a real worker preserves both pending carries and the frozen agreement at launch', async () => {
  const recording = zebraMatches.find((m) => m.match.endsWith('sf4m1'))!
  const traffic = new Traffic(true, recording, 2075, true)
  const board = new Match(traffic.agreement)
  const config = { ...defaults, seed: 1414, toss: true }
  traffic.now = 12.6
  const first = traffic.start(board.auto(config, startingBase(config))!, 0, board)
  const cycle = checkRoute(first, traffic.world(board), 0, true, undefined, undefined, board).plan
  const handoff = launchTime(cycle)
  const initial = cycle.historyAt!(handoff)!
  expect(initial.allies!.robots.filter((r) => r.pickup)).toHaveLength(2)
  const worker = new Worker(new URL('../src/2023/trafficWorker.ts', import.meta.url))
  try {
    const ahead = new Lookahead(() => worker)
    const reply = response(worker)
    ahead.prefetch(cycle, traffic, board, handoff)
    expect((await reply).result).toBeDefined()
    expect(traffic.now).toBe(12.6)
    expect(board.scores.size).toBe(0)
    const projected = board.projected(cycle, handoff)
    traffic.sample(handoff)
    const next = ahead.take(cycle, traffic, projected)!
    const checked = ahead.checked(next, traffic)!
    const direct = checkRoute(
      next,
      traffic.world(projected),
      0,
      true,
      undefined,
      initial,
      projected,
    )
    expect(checked.plan.teammateScores).toEqual(direct.plan.teammateScores)
    const partners = traffic.roster!.partners.map((r) => r.team)
    const delivered = checked.plan.teammateScores!.map((s) => s.placement.teammate!.team)
    expect(delivered.length).toBeGreaterThan(0)
    for (const team of delivered) expect(partners).toContain(team)
    for (const p of [next, checked.plan, ...checked.stages.flatMap((s) => [s.command, s.plan])]) {
      expect(p.agreement).toBe(board.agreement)
      expect(Reflect.set(p.agreement!, idOf(p.c) % 9, 0)).toBeFalse()
      expect(projected.canScore(idOf(p.c))).toBeTrue()
    }
    for (const event of checked.plan.teammateScores!) {
      for (const t of [event.time, event.time - 1e-6, 0]) {
        expect(checked.plan.historyAt!(t)!.allies).toEqual(direct.plan.historyAt!(t)!.allies)
        expect(checked.plan.alliesAt!(t)).toEqual(direct.plan.alliesAt!(t))
      }
    }
    expect(projected.scores.size).toBe(1)
  } finally {
    worker.terminate()
  }
}, 90000)

test('unavailable worker leaves the synchronous planner in control', () => {
  const { match, traffic, cycle } = start()
  let attempts = 0
  const ahead = new Lookahead(() => {
    attempts++
    throw Error('no worker')
  })
  // Moving the pieces takes time to work out even without any traffic.
  ahead.prefetch(cycle, new Traffic(false), match)
  expect(attempts).toBe(1)
  ahead.prefetch(cycle, traffic, match)
  ahead.prefetch(cycle, traffic, match)
  expect(attempts).toBe(1)
  expect(ahead.take(cycle, traffic, match)).toBeUndefined()
})

// The first pass of any of these openings is knocked out of reach, as far as motors and
// bumpers still agree. In the allied ones a teammate carries a piece across the cut.
function lostPass(allies = false) {
  const openings = allies
    ? ([
        ['sf8m1', 20, 47],
        ['sf9m1', 0, 48],
        ['sf9m1', 0, 12],
      ] as const)
    : ([
        ['sf8m1', 122.91, 47],
        ['sf8m1', 2.3, 47],
        ['sf8m1', 2.3, 12],
      ] as const)
  for (const [id, now, seed] of openings) {
    const recording = zebraMatches.find((m) => m.match.endsWith(id))!
    const traffic = new Traffic(true, recording, recording.teams[0].team, allies)
    const board = new Match(traffic.agreement)
    const c = {
      ...defaults,
      ...nodeInfo(allies ? 7 : 1),
      piece: 'cube' as const,
      seed,
      toss: true,
      distance: minReach('cube'),
      passage: 'auto' as const,
      moveArmWhileDriving: true,
    }
    traffic.now = now
    const from = { mode: 'cycle', x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 } as const
    const { plan: cycle } = checkRoute(traffic.start(plan(c, from)), traffic.world(board))
    if (cycle.lostThrow) return { traffic, board, cycle }
  }
  throw Error('Every one of these passes arrives now')
}

function retryQueue() {
  const requests: Job[] = []
  const worker = {
    postMessage: (job: Job) => requests.push(structuredClone(job)),
    terminate() {},
  } as unknown as Worker
  const ahead = new Lookahead(() => worker)
  const reply = (data: Reply) => worker.onmessage!(new MessageEvent('message', { data }))
  return { requests, ahead, reply }
}

// A matching job id, clock, preparation key and duration are insufficient
// if the worker solved a command that skips a real reload.
function rejectEarlyRetry(lost: Plan, traffic: Traffic, board: Match) {
  const kept: Job[] = []
  const worker = {
    postMessage: (job: Job) => kept.push(job),
    terminate() {},
  } as unknown as Worker
  const ahead = new Lookahead(() => worker)
  ahead.prefetch(lost, traffic, board, lost.total, 'both')
  const [job] = kept
  expect(job.epoch).toBe(traffic.now)
  const result = solve(structuredClone(job))!
  // The player is not ready yet, whatever the worker made of it.
  job.retry!.cue.signal = result.signal! + 0.1
  worker.onmessage!(new MessageEvent('message', { data: { id: job.id, result } }))
  expect(ahead.take(lost, traffic, board, 'both')).toBeUndefined()
}

function checkDeliveries({ plan: p, impacts }: Run, traffic: Traffic, board: Match) {
  // Partners return from their own field pickups during this drive.
  const events = p.teammateScores!
  expect(events.length).toBeGreaterThan(0)
  const earned = board.copy()
  for (const { time, placement } of events) {
    const partner = traffic.roster!.partners.find((r) => r.team === placement.teammate!.team)!
    const carry = (t: number) => p.alliesAt!(t)!.find((r) => r.team === partner.team)!.pickup
    const before = time - 1e-6
    const pickup = carry(before)!
    expect(pickup.team).toBe(partner.team)
    expect(carry(time)).toBeUndefined()
    expect(board.withTeammates(p, before).scores).toEqual(earned.scores)
    const peer = (t: number) => impacts!.sample(t)!.peers[partner.index]
    const start = peer(time - 0.5)
    for (let i = 0; i <= 10; i++) {
      const at = peer(time - i / 20)
      expect(at.x).toBeGreaterThanOrEqual(GRID - 0.96)
      expect(Math.hypot(at.x - start.x, at.z - start.z)).toBeLessThanOrEqual(0.15)
    }
    expect(board.canScore(idOf(placement), partner.team)).toBeTrue()
    expect(earned.recordDelivery(pickup, peer(time).z, idOf(p.c))).toEqual(placement)
    expect(board.withTeammates(p, time).scores).toEqual(earned.scores)
  }
  const played = board.withTeammates(p, p.total)
  played.recordTeammates(p, p.total)
  expect(played.scores).toEqual(earned.scores)
  expect(played.scores.size).toBe(board.scores.size + events.length)
  expect(played.projected(p).scores.size).toBe(played.scores.size + 1)
}

for (const auto of [undefined, 'pickup', 'both'] as const) {
  test(`a worker retries only at the lost pass boundary, preserving ${auto ?? 'fixed'} commands`, async () => {
    const allies = auto === 'both'
    const { traffic, board, cycle } = lostPass(allies)
    const worker = new Worker(new URL('../src/2023/trafficWorker.ts', import.meta.url))
    const ahead = new Lookahead(() => worker)
    const targets = auto === 'both' ? board : auto
    let lost = cycle
    try {
      const epoch = traffic.timeAt(0)
      const before = lost.observedAt!(0).plan
      const reply = response(worker)
      ahead.prefetch(lost, traffic, board, lost.total, auto)
      expect((await reply).result).toBeDefined()
      expect(traffic.now).toBe(epoch)
      const credited = board.scores.size
      // Repeated frames and reverse seeks must neither replace the job
      // nor expose its new release before the old withdrawal finishes.
      for (const t of [lost.total - 0.01, 0, lost.total / 2, 0]) {
        traffic.sample(t)
        ahead.prefetch(lost, traffic, board, lost.total, auto)
        expect(lost.observedAt!(0).plan).toBe(before)
        expect(lost.observedAt!(0).plan.req.deflection).toBeUndefined()
        expect(traffic.timeAt(0)).toBe(epoch)
        expect(board.scores.size).toBe(credited)
      }
      const initial = lost.historyAt!(lost.total)!
      if (allies) expect(initial.allies).toBeDefined()
      traffic.sample(lost.total)
      board.recordTeammates(lost, lost.total)
      if (allies) rejectEarlyRetry(lost, traffic, board)
      const next = ahead.take(lost, traffic, board, auto)!
      const run = ahead.checked(next, traffic)!
      expect(ahead.checked(next, traffic)).toBeUndefined()
      expect(traffic.timeAt(0)).toBe(epoch + lost.total)
      expect(next.robot(0).q).toEqual(lost.robot(lost.total).q)
      expect(next.robot(0).yaw).toBe(lost.robot(lost.total).yaw)
      expect(next.c.seed).toBe(cycle.c.seed)
      expect(idOf(next.c)).toBe(idOf(lost.c))
      const priorAim = lost.req.throwSeed ?? lost.c.seed!
      expect(next.req.throwSeed).not.toBe(priorAim)
      const aims = Array.from({ length: 6 }, (_, i) => alternateAim(priorAim, i))
      expect(aims).toContain(next.req.throwSeed!)
      expect(next.incoming).toBe(throwFor(next.req.throwSeed, next.c.pickupVariant === 'railPass'))
      // The withdrawal outlasts the reload, so only the wind-up is left.
      const reload = reloadInterval(priorAim)
      const least = Math.max(0, reload - (lost.total - lost.feedStart))
      // Or a few camera frames more, if somebody crosses every line just then, and half a
      // second at a time until our own robot has driven out of the way.
      const waits = [0, 0.5, 1, 1.5, 2].map((t) => least + t)
      const allowed = [Math.max(least, 0.45), ...waits]
      expect(allowed.some((s) => Math.abs(s - next.req.signal!) < 1e-9)).toBe(true)
      expect(next.feedStart).toBeCloseTo(Math.max(next.req.signal!, windUp), 9)
      // The player holds on to the cube while a robot stands right in front of them.
      const { feedStart } = run.plan
      expect(feedStart).toBeGreaterThan(next.feedStart - 0.01)
      if (feedStart > next.feedStart + 0.03) {
        const { own, peers } = run.impacts!.sample(next.feedStart - windUp)!
        const hand = next.incoming!.at(0).cargo
        expect([own, ...peers].some((b) => covers(b, 0.47, hand))).toBeTrue()
      }
      const direct = traffic.start(retryThrow(lost), 0, targets, true, initial.camera)
      const expected = checkRoute(
        direct,
        traffic.world(board),
        0,
        true,
        undefined,
        initial,
        targets,
      )
      expect(next.prepared.key).toBe(direct.prepared.key)
      expect(next.feedStart).toBe(direct.feedStart)
      const p = run.plan
      expect(p.agreement).toBe(board.agreement)
      for (const { plan, command } of run.stages) {
        expect(board.canScore(idOf(command.c))).toBeTrue()
        expect(plan.agreement).toBe(board.agreement)
        expect(command.agreement).toBe(board.agreement)
      }
      expect(p.teammateScores).toEqual(expected.plan.teammateScores)
      if (allies) checkDeliveries(run, traffic, board)
      expect(p.total).toBe(expected.plan.total)
      expect(p.lostThrow).toBe(expected.plan.lostThrow)
      const times = [p.total, p.feedStart, 0, ...run.stages.map((s) => s.start)]
      for (let t = 0; t < p.total; t += 0.077) times.push(t)
      for (const t of times) {
        const { phase, ...s } = p.sample(t)
        const { phase: ref, ...e } = expected.plan.sample(t)
        expect([phase.name, s]).toEqual([ref.name, e])
        expect(run.impacts?.sample(t)).toEqual(expected.impacts?.sample(t))
        expect(p.observedAt!(t).plan.prepared.key).toBe(
          expected.plan.observedAt!(t).plan.prepared.key,
        )
      }
      lost = p
      expect(lost.sample(lost.driveStart).held).toBeTrue()
      expect(lost.flight.scored).toBeTrue()
      expect(board.scores.has(idOf(lost.c))).toBeFalse()
    } finally {
      worker.terminate()
    }
  }, 90000)
}

test('a late retry cannot replace a changed command, assignment, clock or grid', () => {
  const { traffic, board, cycle } = lostPass()
  const { requests, ahead, reply } = retryQueue()
  const ask = (auto?: 'pickup' | 'both') => {
    ahead.prefetch(cycle, traffic, board, cycle.total, auto)
    return requests.at(-1)!
  }
  // Even the precomputed outcome may only supply recorded observations.
  // The active field must never be queried to decide the next pass.
  const at = traffic.replay.at
  traffic.replay.at = () => {
    throw Error('read from the active tape')
  }
  ahead.prefetch(cycle, traffic, board, cycle.total - 0.001)
  ahead.prefetch({ ...cycle, c: { ...cycle.c, source: 'floor' } }, traffic, board)
  ahead.prefetch({ ...cycle, historyAt: undefined }, traffic, board)
  expect(requests).toHaveLength(0)
  const first = ask()
  const result = solve(first)!
  expect(ask().id).toBe(first.id)
  reply({ id: first.id, result })
  traffic.replay.at = at
  traffic.sample(cycle.total - 0.001)
  expect(ahead.take(cycle, traffic, board)).toBeUndefined()
  const stale = ask()
  const current = ask('pickup')
  expect(current.id).not.toBe(stale.id)
  reply({ id: stale.id, result })
  traffic.sample(cycle.total)
  expect(ahead.take(cycle, traffic, board, 'pickup')).toBeUndefined()
  reply({ id: current.id, result })
  expect(ahead.take(cycle, traffic, board, 'pickup')).toBeUndefined()
  reply({ id: ask().id, result })
  expect(ahead.take(cycle, traffic, board, 'both')).toBeUndefined()
  reply({ id: ask().id, result })
  expect(ahead.take({ ...cycle }, traffic, board)).toBeUndefined()
  expect(ahead.take(cycle, new Traffic(true), board)).toBeUndefined()
  board.scores.set(2, { ...defaults, ...nodeInfo(2) })
  expect(ahead.take(cycle, traffic, board)).toBeUndefined()
  board.reset()
  for (const invalid of [
    { ...result, throwSeed: cycle.c.seed },
    { ...result, signal: result.signal! - 0.001 },
    { ...result, signal: result.signal! + 0.001 },
    { ...result, signal: undefined },
    { ...result, recording: [{ target: 4 }, ...result.recording] },
  ]) {
    const job = ask()
    expect(job.epoch).toBe(traffic.now)
    reply({ id: job.id, result: invalid as typeof result })
    expect(ahead.take(cycle, traffic, board)).toBeUndefined()
  }
  reply({ id: ask().id, result })
  const next = ahead.take(cycle, traffic, board)!
  expect(next).toBeDefined()
  traffic.sample(0.1)
  expect(ahead.checked(next, traffic)).toBeUndefined()
  traffic.sample(0)
  expect(ahead.checked(next, traffic)).toBeUndefined()
}, 90000)
