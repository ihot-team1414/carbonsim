import { expect, test } from 'bun:test'
import { clearance, otherHalf, type Forecast } from '../src/2023/avoidance'
import { contactReplay, restoreContact, type ContactData } from '../src/2023/contacts'
import { ContactEscape } from '../src/2023/contactTracking'
import { stations } from '../src/2023/fieldLayout'
import { gripFrame, rollerContact } from '../src/2023/intake'
import { departure, launchTime, Match } from '../src/2023/match'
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
} from '../src/2023/motion'
import { clearSegment, fieldClear } from '../src/2023/navigation'
import type { Track } from '../src/2023/perception'
import { Traffic } from '../src/2023/traffic'
import { zebraMatches } from '../src/2023/zebra'

const preload = () => plan(defaults, { mode: 'score', x: -5, z: 0, yaw: 0 })
const base = { mode: 'cycle', x: GRID - BUMPER, z: 0, yaw: 0 } as const
const parked = () =>
  plan(defaults, { ...base, mode: 'score', z: laneZ(defaults.section, defaults.col) })

test('a loaded slide clears the grid and rechecks its chosen side as the bumper turns', () => {
  const escape = new ContactEscape()
  const own = { x: 0.8, z: 2.12, yaw: 0, vx: 0, vz: 0, omega: 0, half: BUMPER, mass: 54 }
  const pressure = { x: 0, z: -BUMPER, dx: 0, dz: -0.5, impulse: 22, yaw: 0, vx: 0, vz: 0 }
  const target = (time: number) =>
    escape.steer(time, own, () => ({ time, tracks: [], predict: () => [] }), { x: 1.09, z: 0.56 }, true)
  escape.record(0, pressure)
  expect(target(0.01)).toBeUndefined()
  escape.record(0.025, pressure)
  escape.record(0.05, pressure)
  const first = target(0.05)!
  expect(first.x).toBeLessThan(own.x)
  expect(fieldClear(first.x, first.z, BUMPER)).toBeTrue()
  // The cached endpoint now clips the divider. Re-evaluate before
  // the next ordinary decision, while retaining the same lateral exit.
  own.yaw = 0.35
  const r = extent(own.yaw)
  expect(fieldClear(own.x, own.z, r)).toBeTrue()
  expect(fieldClear(first.x, first.z, r)).toBeFalse()
  const turn = target(0.06)!
  expect(turn.x).toBeLessThan(own.x)
  expect(fieldClear(turn.x, turn.z, r)).toBeTrue()
  expect(clearSegment(own.x, own.z, r, turn.x, turn.z, r)).toBeTrue()
})

test('a push can select the ramp only with an open channel and an unpinned drive', () => {
  const station = stations[0]
  const own = { x: station.x, z: 1.8, yaw: 0, vx: -1.4, vz: 0, omega: 0, half: BUMPER, mass: 54 }
  const pushing = { ...own, x: own.x + BUMPER + otherHalf, index: 0, uncertainty: 0.02, seen: 0 }
  const tracks: Track[] = [pushing]
  function start() {
    const escape = new ContactEscape()
    for (const time of [0, 0.025, 0.05])
      escape.record(time, { x: BUMPER, z: 0, dx: 0.5, dz: 0, impulse: 22, yaw: 0, vx: -1.4, vz: 0 })
    return escape
  }
  const aim = (escape: ContactEscape, time: number, pin?: number) =>
    escape.steer(time, own, () => ({ time, tracks, predict: () => tracks }), { x: 1, z: 1.68 }, true, pin)
  const pinned = start()
  aim(pinned, 0.05, 3)
  expect(pinned.bypass(0.05)).not.toBe('ramp')
  const free = start()
  const to = aim(free, 0.05)!
  expect(free.bypass(0.05)).toBe('ramp')
  expect(to.x).toBeLessThan(station.x - station.guardHalfLength - BUMPER)
  expect(clearSegment(own.x, own.z, BUMPER, to.x, to.z, BUMPER)).toBeTrue()
  // Subsequent camera evidence of a parked chassis must cancel the
  // earlier choice, even while the original pressure is still recent.
  const stationary = { x: station.x, z: station.z, yaw: 0 }
  tracks.push({ ...pushing, ...stationary, vx: 0, index: 1, stationary })
  aim(free, 0.16)
  expect(free.bypass(0.16)).not.toBe('ramp')
})

function checkDock(p: Plan, original: Plan) {
  expect(p.sample(p.drop - 1e-6).held).toBeTrue()
  expect(p.sample(p.drop).held).toBeFalse()
  expect(p.sample(p.drop).phase.name).toBe('Release')
  const locked = p.phases.find((phase) => phase.name === 'Place')!
  expect(locked.end - locked.start).toBeGreaterThanOrEqual(0.04 - 1e-7)
  // A hit may interrupt Place. Check the final two controller frames
  // after the chassis has reacquired the dock and through the outfeed.
  for (const t of [p.drop - 0.02, p.drop, p.free - 0.01]) {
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

test('a cut during deployment sends 1414 around the parked bumper and the station guard', () => {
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
  // A strike after the reach began cannot erase it. The drive can
  // instead pause the arm and recover around the occupied passage.
  expect(r.first!.time).toBeGreaterThan(raw.deploy)
  expect(p.deploy).toBeCloseTo(raw.deploy, 10)
  expect(p.drop).toBeGreaterThan(raw.drop)
  expect(p.sample(p.deploy).phase.approach).toBeDefined()
  let crossed = false
  let min = 1,
    step = 0
  let before = p.sample(0)
  for (let t = 0.005; t < p.drop; t += 0.005) {
    const s = p.sample(t),
      world = r.sample(t)
    if (t < p.deploy) expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
    if (t < r.first!.time - 0.006) {
      const before = raw.sample(t)
      // Playback linearly interpolates the 180 Hz chassis samples.
      s.q.forEach((v, i) => expect(v).toBeCloseTo(before.q[i], i < 3 ? 9 : 4))
    }
    if (t > r.first!.time && s.q[3] > -1.6 && s.q[3] < -0.3 && s.q[4] < 0.8) crossed = true
    expect(fieldClear(s.q[3], s.q[4], extent(s.yaw) - 1e-6)).toBeTrue()
    step = Math.max(step, Math.hypot(s.q[3] - before.q[3], s.q[4] - before.q[4]))
    if (world) {
      min = Math.min(min, clearance(world.own, world.peers[0]))
      expect(world.peers[1].z).toBeCloseTo(crossing(t)[1].z, 8)
    }
    before = s
  }
  expect(crossed).toBeTrue()
  expect(step).toBeLessThan(0.03)
  expect(min).toBeGreaterThan(-0.002)
  checkDock(p, raw)
})

// Bumper contact begins during the nominal reach. The robot drives into the
// occupied lane, presses for a while, then reverses out along the same line.
function shove(p: Plan, duration: number): Forecast {
  return (t) => {
    const d = t - p.drop + 0.08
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
  expect(p.deploy).toBeCloseTo(raw.deploy, 9)
  expect(p.drop).toBeGreaterThan(raw.free + 3)
  expect(p.sample(raw.free + 1).held).toBeTrue()
  expect(r.sample(raw.free + 1)!.own.mass).toBeGreaterThan(r.sample(p.free)!.own.mass)
  expect(p.sample(p.free).cargo).toEqual(raw.sample(raw.free).cargo)
  checkDock(p, raw)
})

test('a parked retry keeps the checked speed of the final wrist reach', () => {
  const c = { ...defaults, row: 2, section: 1, passage: 'bump' as const, seed: 1 }
  const raw = plan(c, { ...base, z: laneZ(1, 2) })
  const { span, duration } = raw.sample(raw.deploy).phase.approach!
  expect(span).toBeGreaterThan(duration + 0.5)
  const retry = contactReplay(raw, shove(raw, 0.2), raw.deploy - 0.05)!
  expect(retry.aligned).toBeTrue()
  expect(retry.plan.deploy).toBeCloseTo(raw.deploy, 9)
  expect(retry.plan.drop).toBeGreaterThan(raw.drop)
  const reach = retry.plan.sample(retry.plan.deploy).phase
  expect(reach.approach?.span).toBeCloseTo(span, 8)
  for (let t = reach.start; t < reach.end; t += 0.013) {
    const nominal = retry.clock(t)
    expect(retry.plan.sample(t).q.slice(0, 3)).toEqual(raw.sample(nominal).q.slice(0, 3))
    expect(retry.clock(t + 0.01) - nominal).toBeLessThanOrEqual(0.010001)
  }
})

test('a late hit cannot undo an already committed release', () => {
  const raw = parked()
  const push = shove(raw, 1)
  const replay = contactReplay(raw, (t) => push(t - 0.37))!
  expect(replay.first!.time).toBeGreaterThan(raw.drop)
  expect(replay.first!.time).toBeLessThan(raw.free)
  expect(replay.plan.drop).toBeCloseTo(raw.drop, 10)
  expect(replay.plan.free).toBeCloseTo(raw.free, 10)
  expect(replay.plan.sample(raw.free).held).toBeFalse()
  expect(replay.plan.sample(replay.plan.free).cargo).toEqual(raw.sample(raw.free).cargo)
})

test('a parked preload holds during a shove and can leave as soon as the rollers clear', () => {
  const raw = parked()
  expect(raw.deploy).toBe(0)
  const p = contactReplay(raw, shove(raw, 2))!.plan
  expect(p.grab).toBe(0)
  expect(p.sample(0).held).toBeTrue()
  expect(p.sample(1).held).toBeTrue()
  expect(p.deploy).toBe(0)
  expect(p.drop).toBeGreaterThan(raw.free + 2)
  expect(p.sample(p.deploy).phase.name).toBe('Deploy')
  checkDock(p, raw)
  const launch = launchTime(p)
  expect(launch - p.free).toBeCloseTo(launchTime(raw) - raw.free, 9)
  expect(departure(p, launch)!.phase.at(0)).toEqual(p.sample(launch).q)

  const blocked = contactReplay(raw, shove(raw, Infinity))!.plan
  expect(blocked.deploy).toBe(0)
  expect(blocked.drop).toBe(Infinity)
  expect(blocked.free).toBe(Infinity)
  expect(blocked.flight.scored).toBeFalse()
  expect(blocked.phases.at(-1)!.end).toBe(blocked.total)
  expect(blocked.sample(blocked.total).held).toBeTrue()
  expect(blocked.sample(blocked.total).phase).toBe(blocked.phases.at(-1)!)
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
  expect(replay.plan.deploy).toBe(raw.deploy)
  expect(replay.plan.drop).toBeGreaterThan(raw.drop)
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
  expect(last.q.slice(0, 3)).toEqual(raw.sample(r.clock(r.plan.total)).q.slice(0, 3))
  const match = new Match()
  match.record(r.plan)
  expect(match.points).toBe(0)
})

test('an airborne cube keeps its position, spin, yaw and bank while the chassis loses time', () => {
  const raw = plan({ ...defaults, piece: 'cube', col: 1, toss: true, seed: 1414 }, base)
  const { q } = raw.sample(raw.feedStart + 0.3)
  const r = contactReplay(raw, (t) => {
    const u = t - raw.feedStart - 1.7
    return [
      { x: q[3], z: q[4] - 2 * clamp(u, 0, 1.5), vx: 0, vz: u > 0 && u < 1.5 ? -2 : 0, yaw: 0 },
    ]
  })!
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
  traffic.now = 28.476
  traffic.startPrepared()
  // Rewind to the historical release cue so the same split strike is replayed.
  const makePlan = () =>
    plan({ ...defaults, piece: 'cube', col: 1, toss: true, seed: 1414 }, {
      ...base,
      signal: 0.6448947503953244,
    })
  let saved!: ContactData
  const local = contactReplay(makePlan(), traffic.world(), 1.4, (data) => {
    saved = structuredClone(data)
  })!
  expect(saved.from).toBe(1.4)
  expect(saved.frames.some((f) => f.split)).toBeTrue()
  expect(saved.times).toHaveLength(saved.frames.length)
  expect(saved.times.every((t, i) => !i || t >= saved.times[i - 1])).toBeTrue()
  expect(saved.frames.some((frame) => frame.motor)).toBeTrue()
  expect(saved.times.some((t, i) => i > 0 && t === saved.times[i - 1])).toBeTrue()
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
  traffic.startPrepared()
  const raw = plan(defaults, base)
  const r = contactReplay(raw, traffic.world())!
  const p = r.plan
  expect(r.aligned).toBeTrue()
  expect(p.feedStart).toBeGreaterThan(raw.feedStart + 0.1)
  expect(p.grab - p.feedStart).toBeCloseTo(raw.grab - raw.feedStart, 8)
  expect(p.sample(p.grab).held).toBeTrue()
  const touch = p.capture!.contact
  const hit = p.sample(touch)
  expect(touch).toBeGreaterThan(p.feedStart)
  expect(touch).toBeLessThan(p.grab)
  expect(rollerContact(p.c.piece, hit.q, hit.yaw, hit)).toBeDefined()
  // Before roller contact gravity sets the cone's clock. From the
  // first bite the draw ends on the wrist measured after the shove.
  const loose = raw.unclaimed!(p.feedStart)
  for (let age = 0; age < raw.grab - raw.feedStart; age += 0.013) {
    const t = p.feedStart + age
    const actual = p.sample(t)
    const expected = t < touch
      ? loose.at(t)
      : raw.capture!.at(raw.feedStart + age, actual.q, actual.yaw, raw.feedStart + (touch - p.feedStart))
    expected.cargo.forEach((c, i) => expect(actual.cargo[i]).toBeCloseTo(c, 8))
  }
  const grab = p.sample(p.grab)
  for (let i = 0; i < 3; i++) expect(grab.q[i]).toBeCloseTo(raw.pick[i], 7)
  const seated = gripFrame(p.c.piece, grab.q, grab.yaw, grab)
  for (const d of [seated.along, seated.normal, seated.across]) expect(d).toBeCloseTo(0, 8)
  const bumper = r.sample(p.grab)!.own
  expect(grab.q[3]).toBeCloseTo(bumper.x, 8)
  expect(grab.q[4]).toBeCloseTo(bumper.z, 8)
  checkDock(p, raw)
})

test('Einstein SF12 contact displaces 1414 by over a metre and recovery respects the divider', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf12m1')!,
  )
  const raw = new Match().auto(defaults, startingBase(defaults))!
  const r = contactReplay(raw, traffic.world())!
  expect(r.aligned).toBeTrue()
  expect(r.maxOffset).toBeGreaterThan(1)
  expect(r.first!.impulse).toBeGreaterThan(1)
  for (let t = 0; t < r.plan.drop; t += 0.01) {
    const { q, yaw } = r.plan.sample(t)
    expect(fieldClear(q[3], q[4], extent(yaw) - 1e-6)).toBeTrue()
  }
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
  expect(response.plan.deploy).toBe(routed.deploy)
  expect(response.plan.drop).toBeGreaterThan(routed.drop)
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
  expect(
    traffic
      .world()(cursor)
      .some((b) => clearance(prior, b) < -0.1),
  ).toBeTrue()
  const replay = contactReplay(p, traffic.world(), cursor)!
  const frame = replay.sample(cursor)!
  expect(frame.own.x).toBeCloseTo(prior.x, 9)
  expect(frame.own.z).toBeCloseTo(prior.z, 9)
  for (const peer of frame.peers) expect(clearance(frame.own, peer)).toBeGreaterThan(-0.002)
  expect(replay.aligned).toBeTrue()
  checkDock(replay.plan, p)
})
