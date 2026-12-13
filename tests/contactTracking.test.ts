import { expect, test } from 'bun:test'
import { clearance, otherHalf, type Forecast } from '../src/avoidance'
import { contactReplay, restoreContact, type ContactData } from '../src/contacts'
import { departure, launchTime, Match } from '../src/match'
import {
  BUMPER,
  GRID,
  clamp,
  defaults,
  extent,
  inside,
  laneZ,
  plan,
  startingBase,
  type Plan,
} from '../src/motion'
import { fieldClear } from '../src/navigation'
import { Traffic } from '../src/traffic'
import { zebraMatches } from '../src/zebra'

const preload = () => plan(defaults, { mode: 'score', x: -5, z: 0, yaw: 0 })
const base = { mode: 'cycle', x: GRID - BUMPER, z: 0, yaw: 0 } as const
const parked = () =>
  plan(defaults, { ...base, mode: 'score', z: laneZ(defaults.section, defaults.col) })

function checkDock(p: Plan, original: Plan) {
  expect(p.sample(p.drop - 1e-6).held).toBeTrue()
  expect(p.sample(p.drop).held).toBeFalse()
  expect(p.sample(p.drop).phase.name).toBe('Release')
  for (const t of [p.drop - 0.05, p.drop, p.free - 0.01]) {
    const s = p.sample(t)
    expect(s.q[3]).toBeCloseTo(original.dock[3], 7)
    expect(s.q[4]).toBeCloseTo(original.dock[4], 7)
    expect(Math.cos(s.yaw)).toBeCloseTo(1, 7)
    expect(s.speed).toBeCloseTo(0, 7)
  }
  expect(p.settled - p.free).toBeCloseTo(original.settled - original.free, 9)
  expect(p.stowed - p.free).toBeCloseTo(original.stowed - original.free, 9)
  expect(p.sample(p.settled).cargo).toEqual(original.sample(original.settled).cargo)
  for (const [i, ph] of p.phases.entries()) {
    expect(ph.start).toBe(i ? p.phases[i - 1].end : 0)
    expect(ph.end).toBeGreaterThan(ph.start)
    expect(p.sample(ph.start).phase).toBe(ph)
  }
}

test('a robot cuts across the final brake, 1414 clears it before deploying', () => {
  const raw = preload()
  const crossing: Forecast = (t) => {
    const d = t - raw.deploy - 0.3
    const u = clamp((d + 1.4) / 2.2, 0, 1),
      r = clamp((d - 0.2) / 1.2, 0, 1)
    return [
      {
        x: raw.dock[3] - 0.31 - 2 * r,
        z: -2.3 + 4.6 * u,
        yaw: 0,
        vx: r > 0 && r < 1 ? -2 / 1.2 : 0,
        vz: u > 0 && u < 1 ? 4.6 / 2.2 : 0,
      },
      { x: -8, z: -1 + t * 0.1, yaw: 0, vx: 0, vz: 0.1 },
    ]
  }
  const r = contactReplay(raw, crossing)!
  const p = r.plan
  expect(r.aligned).toBeTrue()
  expect(r.maxOffset).toBeGreaterThan(0.2)
  expect(r.last!.impulse).toBeGreaterThan(4)
  expect(p.deploy).toBeGreaterThan(raw.drop)
  expect(p.sample(p.deploy).phase.approach).toBeUndefined()
  let min = 1,
    step = 0
  let before = p.sample(0)
  for (let t = 0.005; t < p.deploy; t += 0.005) {
    const s = p.sample(t),
      world = r.sample(t)
    expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
    step = Math.max(step, Math.hypot(s.q[3] - before.q[3], s.q[4] - before.q[4]))
    if (world) {
      min = Math.min(min, clearance(world.own, world.peers[0]))
      expect(world.peers[1].z).toBeCloseTo(crossing(t)[1].z, 8)
    }
    before = s
  }
  expect(step).toBeLessThan(0.03)
  expect(min).toBeGreaterThan(-0.002)
  checkDock(p, raw)
})

// Bumper contact begins after the nominal reach. The robot drives into the
// occupied lane, presses for a while, then reverses out along the same line.
function shove(p: Plan, duration: number): Forecast {
  return (t) => {
    const d = t - p.free + 0.02
    const u = clamp(1 + d, 0, 1) - clamp(d - duration, 0, 1)
    return [
      {
        x: p.dock[3] - 0.2,
        z: p.dock[4] - 2.7 + 2.34 * u,
        yaw: 0,
        vx: 0,
        vz: d >= -1 && d < 0 ? 2.34 : d > duration && d < duration + 1 ? -2.34 : 0,
      },
    ]
  }
}

test('a sustained shove delays the entire handoff, including when replay starts mid-drive', () => {
  const raw = preload()
  const from = raw.deploy - 0.1
  const r = contactReplay(raw, shove(raw, 3), from)!
  const p = r.plan
  expect(r.aligned).toBeTrue()
  expect(r.sample(from - 0.1)).toBeUndefined()
  expect(p.sample(from - 0.1).q).toEqual(raw.sample(from - 0.1).q)
  expect(p.deploy).toBeGreaterThan(raw.free + 3)
  expect(p.sample(raw.free + 1).held).toBeTrue()
  expect(r.sample(raw.free + 1)!.own.mass).toBeGreaterThan(r.sample(p.free)!.own.mass)
  expect(p.sample(p.free).cargo).toEqual(raw.sample(raw.free).cargo)
  checkDock(p, raw)
})

test('a parked preload waits before deploying and can leave as soon as the rollers clear', () => {
  const raw = parked()
  expect(raw.deploy).toBe(0)
  const p = contactReplay(raw, shove(raw, 2))!.plan
  expect(p.grab).toBe(0)
  expect(p.sample(0).held).toBeTrue()
  expect(p.sample(1).phase.name).toBe('Yield')
  expect(p.deploy).toBeGreaterThan(raw.free + 2)
  expect(p.sample(p.deploy).phase.name).toBe('Deploy')
  expect(p.drop - p.deploy).toBeCloseTo(raw.drop, 9)
  checkDock(p, raw)
  const launch = launchTime(p)
  expect(launch - p.free).toBeCloseTo(launchTime(raw) - raw.free, 9)
  expect(departure(p, launch)!.phase.at(0)).toEqual(p.sample(launch).q)

  const blocked = contactReplay(raw, shove(raw, Infinity))!.plan
  expect(blocked.deploy).toBe(Infinity)
  expect(blocked.phases.map((ph) => ph.name)).toEqual(['Yield'])
  expect(blocked.phases[0].end).toBe(blocked.total)
  expect(blocked.sample(blocked.total).held).toBeTrue()
  expect(blocked.sample(blocked.total).phase).toBe(blocked.phases[0])
})

test('a fast graze hits the approaching bumper face before the corners pass', () => {
  const raw = parked()
  const width = BUMPER + otherHalf
  // The crossing lasts 5 ms. At the next full tick, the closest face
  // is already separating and a single endpoint would miss the impulse.
  const at: Forecast = (t) => {
    const dt = clamp(t - 0.5, -0.2, 0.3)
    const speed = dt > -0.2 && dt < 0.3 ? 3 : 0
    return [
      {
        x: raw.dock[3] - width - 3 * (dt - 0.006),
        z: raw.dock[4] - width + 3 * (dt - 0.001),
        vx: -speed,
        vz: speed,
        yaw: 0,
      },
    ]
  }
  const replay = contactReplay(raw, at)!
  const hit = replay.last!
  const frame = replay.sample(hit.time)!
  expect(hit.impulse).toBeGreaterThan(20)
  expect(hit.time).toBeGreaterThan(0.501)
  expect(hit.time).toBeLessThan(0.506)
  expect(clearance(frame.own, frame.peers[0])).toBeCloseTo(0, 5)
  expect(replay.plan.deploy).toBeGreaterThan(hit.time)
  checkDock(replay.plan, raw)
})

test('an occupied dock returns a finite recovery prefix without scoring', () => {
  const raw = preload()
  const r = contactReplay(raw, shove(raw, Infinity))!
  expect(r.aligned).toBeFalse()
  expect(Number.isFinite(r.unaligned)).toBeTrue()
  expect(r.plan.total).toBe(r.unaligned)
  expect(r.plan.drop).toBe(Infinity)
  expect(r.plan.flight.scored).toBeFalse()
  expect(r.plan.phases.at(-1)!.end).toBe(r.plan.total)
  const last = r.plan.sample(r.plan.total)
  expect(last.held).toBeTrue()
  expect(inside(last.q, raw.c.piece, true)).toBeTrue()
  const match = new Match()
  match.record(r.plan)
  expect(match.points).toBe(0)
})

test('an airborne cube keeps its position, spin, yaw and bank while the chassis loses time', () => {
  const raw = plan({ ...defaults, piece: 'cube', col: 1, toss: true, seed: 1414 }, base)
  const { q } = raw.sample(raw.feedStart + 0.3)
  const r = contactReplay(raw, () => [{ x: q[3], z: q[4], vx: 0, vz: 0, yaw: 0 }])!
  const p = r.plan
  expect(r.aligned).toBeTrue()
  expect(p.intakeStart - p.feedStart).toBeGreaterThan(raw.intakeStart - raw.feedStart + 0.1)
  for (let dt = 0; dt < raw.incoming!.duration; dt += 0.037) {
    const t = p.feedStart + dt
    const actual = p.sample(t),
      expected = raw.sample(raw.feedStart + dt)
    for (let i = 0; i < 3; i++) {
      expect(actual.cargo[i]).toBeCloseTo(expected.cargo[i], 8)
      expect(p.capture!.at(t).cargo[i]).toBeCloseTo(expected.cargo[i], 8)
    }
    expect(actual.roll).toBeCloseTo(expected.roll, 8)
    expect(actual.bank).toBeCloseTo(expected.bank, 8)
    expect(actual.cargoYaw).toBeCloseTo(expected.cargoYaw, 8)
    expect(actual.face).toBe(expected.face)
  }
  const before = p.sample(p.grab - 1e-6),
    after = p.sample(p.grab)
  expect(before.held).toBeFalse()
  expect(after.held).toBeTrue()
  for (let i = 0; i < 3; i++) expect(before.cargo[i]).toBeCloseTo(after.cargo[i], 5)
  checkDock(p, raw)
})

test('a structured clone of SF10 contact data reproduces the exact replay on a fresh plan', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf10m1')!,
  )
  traffic.now = 28.4
  const makePlan = () => plan({ ...defaults, piece: 'cube', col: 1, toss: true, seed: 1414 }, base)
  let saved!: ContactData
  const local = contactReplay(makePlan(), traffic.predict, 1.4, (data) => {
    saved = structuredClone(data)
  })!
  expect(saved.from).toBe(1.4)
  expect(saved.times).toHaveLength(saved.frames.length)
  expect(saved.times.every((t, i) => !i || t >= saved.times[i - 1])).toBeTrue()
  expect(saved.delayed.length).toBeGreaterThan(0)
  const restored = restoreContact(makePlan(), saved)
  type Replay = ReturnType<typeof restoreContact>
  function timing({ plan: p, last, maxOffset, aligned, unaligned }: Replay) {
    return {
      last,
      maxOffset,
      aligned,
      unaligned,
      events: [
        p.feedStart,
        p.intakeStart,
        p.grab,
        p.deploy,
        p.drop,
        p.free,
        p.settled,
        p.stowed,
        p.total,
      ],
      phases: p.phases.map(({ name, start, end, approach }) => ({ name, start, end, approach })),
    }
  }
  function snapshot(r: Replay, t: number) {
    const { phase, ...state } = r.plan.sample(t)
    return {
      phase: r.plan.phases.indexOf(phase),
      state,
      frame: r.sample(t),
      forces: r.plan.forces(t),
      capture: r.plan.capture!.at(t),
    }
  }
  expect(timing(restored)).toEqual(timing(local))
  const times = [...timing(local).events, local.last!.time, saved.start]
  for (const frame of saved.frames)
    if (frame.split?.frame.last) times.push(frame.split.frame.last.time)
  for (let t = 0; t < local.plan.total; t += 0.083) times.push(t)
  for (const t of times) expect(snapshot(restored, t)).toEqual(snapshot(local, t))
})

test('Einstein SF6 contact on the way to the chute defers the feed until lined up', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf6m1')!,
  )
  traffic.now = 4.578
  const raw = plan(defaults, base)
  const r = contactReplay(raw, traffic.predict)!
  const p = r.plan
  expect(r.aligned).toBeTrue()
  expect(p.feedStart).toBeGreaterThan(raw.feedStart + 0.1)
  expect(p.grab - p.feedStart).toBeCloseTo(raw.grab - raw.feedStart, 8)
  expect(p.sample(p.grab).held).toBeTrue()
  for (let i = 0; i < 5; i++) expect(p.sample(p.grab).q[i]).toBeCloseTo(raw.pick[i], 7)
  checkDock(p, raw)
})

test('Einstein SF12 contact can push 1414 past the divider and it drives back around', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf12m1')!,
  )
  const raw = new Match().auto(defaults, startingBase(defaults))!
  const r = contactReplay(raw, traffic.predict)!
  expect(r.aligned).toBeTrue()
  let wrongSide = false,
    around = false
  for (let t = 0; t < r.plan.deploy; t += 0.02) {
    const { q, yaw } = r.plan.sample(t)
    expect(fieldClear(q[3], q[4], extent(yaw))).toBeTrue()
    if (q[3] > 0 && q[4] > 3.2) wrongSide = true
    if (wrongSide && q[3] < -0.85) around = true
  }
  expect(around).toBeTrue()
  checkDock(r.plan, raw)
})

test('SF9 assisted replanning keeps the played prefix and recovers a late grid hit', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf9m1')!,
  )
  const raw = new Match().auto(defaults, startingBase(defaults))!
  const cursor = 4
  traffic.now += cursor
  const routed = traffic.start(raw, cursor)
  const at: Forecast = (t) => traffic.replay.at(traffic.timeAt(t))
  const response = contactReplay(routed, at, cursor)!
  expect(response.aligned).toBeTrue()
  expect(response.maxOffset).toBeGreaterThan(0.04)
  expect(response.plan.deploy).toBeGreaterThan(routed.deploy)
  expect(response.sample(cursor - 0.01)).toBeUndefined()
  expect(response.plan.sample(cursor - 0.01).q).toEqual(routed.sample(cursor - 0.01).q)
  checkDock(response.plan, routed)
})

test('switching to an overlapping recording starts the new peer at contact without moving 1414', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf12m1')!,
  )
  const p = new Match().auto(defaults, startingBase(defaults))!
  const cursor = 3.5,
    { q, yaw } = p.sample(cursor)
  const prior = { x: q[3], z: q[4], yaw }
  expect(traffic.predict(cursor).some((b) => clearance(prior, b) < -0.1)).toBeTrue()
  const replay = contactReplay(p, traffic.predict, cursor)!
  const frame = replay.sample(cursor)!
  expect(frame.own.x).toBeCloseTo(prior.x, 9)
  expect(frame.own.z).toBeCloseTo(prior.z, 9)
  for (const peer of frame.peers) expect(clearance(frame.own, peer)).toBeGreaterThan(-0.002)
  expect(replay.aligned).toBeTrue()
  checkDock(replay.plan, p)
})
