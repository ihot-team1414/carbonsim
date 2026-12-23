import { expect, test } from 'bun:test'
import { Compliance, contactGain } from '../src/2023/compliance'
import {
  type Pose,
  RAD,
  blocked,
  defaults,
  folded,
  inside,
  plan,
  smooth,
  startingBase,
  GRID,
  BUMPER,
  fk,
  cubeExtent,
} from '../src/2023/motion'
import { contactReplay } from '../src/2023/contacts'
import { Match, departure, endBase, launchTime, redirect } from '../src/2023/match'
import { nextDelivery } from '../src/2023/variation'
import { Traffic } from '../src/2023/traffic'
import { RollingPlan } from '../src/2023/rolling'
import { stations } from '../src/2023/terrain'

const reach: Pose = [100, -84, -26, -4, 0]
const error = (a: Pose, q: Pose) => Math.max(...a.map((v, i) => Math.abs(v - q[i])))

function stroke(hz: number) {
  const response = new Compliance()
  const samples = []
  for (let i = 0; i <= 2.4 * hz; i++) {
    const q: Pose = [...reach]
    q[0] -= 15 * smooth(Math.min(1, i / (0.4 * hz)))
    const a = response.step(q, 0, true, defaults, 1 / hz)
    if (i % (hz / 15) === 0) samples.push(a[0] - q[0])
  }
  return samples
}

test('acceleration, braking, rebound and settling agree in simulation time', () => {
  const ref = stroke(240)
  expect(ref[2]).toBeGreaterThan(1.4)
  expect(ref[5]).toBeLessThan(-1.4)
  // The stop now excites a visible second and third swing. Compare the
  // entire final 0.4 s against rest, not two instants near a zero crossing.
  expect(ref[8]).toBeGreaterThan(1.1)
  expect(ref[10]).toBeLessThan(-0.55)
  expect(ref[13]).toBeGreaterThan(0.2)
  for (const v of ref.slice(30)) expect(Math.abs(v - ref[36])).toBeLessThan(0.01)
  for (const hz of [30, 60, 120]) {
    const run = stroke(hz)
    for (const [i, v] of run.entries()) expect(Math.abs(v - ref[i])).toBeLessThan(0.12)
  }
})

test('static sag tracks payload and gear play remembers the direction of approach', () => {
  function settle(held: boolean, direction: number) {
    const response = new Compliance()
    let actual = reach
    for (let i = 0; i <= 150; i++) {
      const q: Pose = [...reach]
      q[0] -= direction * (1 - smooth(Math.min(i / 30, 1)))
      actual = response.step(q, 0, held, defaults, 1 / 60)
    }
    return actual
  }
  const loaded = settle(true, 1)
  expect(loaded[2]).toBeLessThan(settle(false, 1)[2] - 0.008)
  expect(settle(true, -1)[0] - loaded[0]).toBeCloseTo(0.13, 2)
})

test('uneven frames, pauses and a zero-time handoff do not inject an impulse', () => {
  const response = new Compliance()
  let x = -6
  let prior = 0
  for (let i = 0; i < 150; i++) {
    const dt = i % 2 ? 1 / 30 : 1 / 144
    x += dt
    const q = folded(x, -2)
    const a = response.step(q, 0, true, defaults, dt)
    expect(response.step([...q], 0, true, defaults, 0)).toEqual(a)
    // Allow the initial gravitational deflection to finish settling.
    if (i > 115) expect(a[1]).toBeCloseTo(prior, 5)
    prior = a[1]
  }
  response.reset()
  expect(response.step(reach, 0, false, defaults, 0)).toEqual(reach)
})

test('a real cable crossing excites the folded arm and stays inside the bumper', () => {
  for (const piece of ['cube', 'cone'] as const) {
    const response = new Compliance()
    const c = { ...defaults, piece }
    let peak = 0
    for (let i = 0; i <= 120; i++) {
      const q = folded(stations[0].x - 1 + i / 60, -2)
      const a = response.step(q, 0, true, c, 1 / 120)
      expect(inside(a, piece, true)).toBe(true)
      peak = Math.max(peak, error(a, q))
    }
    expect(peak).toBeGreaterThan(0.4)
    expect(peak).toBeLessThanOrEqual(2.00001)
  }
})

test('floor cycles preserve the command, clearance and contact poses', () => {
  for (const piece of ['cone', 'cube'] as const) {
    const c = {
      ...defaults,
      piece,
      source: 'floor' as const,
      col: piece === 'cone' ? 2 : 1,
      distance: 0.9,
    }
    const cycle = plan(c)
    const response = new Compliance()
    let peak = 0
    for (let t = 0; t < cycle.total; t += 1 / 60) {
      const { q, yaw, held, phase } = cycle.sample(t)
      const original: Pose = [...q]
      const contact = ['Intake', 'Grip', 'Place', 'Release'].includes(phase.name)
      const a = response.step(q, yaw, held, c, 1 / 60, contact ? 0 : 1)
      expect(q).toEqual(original)
      expect(a.slice(3)).toEqual(q.slice(3))
      if (contact) expect(a).toEqual(q)
      expect(blocked(a, c, held)).toBe('')
      peak = Math.max(peak, error(a, q))
    }
    expect(peak).toBeGreaterThan(0.4)
    expect(peak).toBeLessThanOrEqual(2.00001)
  }
})

test('contact gain hides deflection while the same springs keep moving', () => {
  const free = new Compliance(),
    contact = new Compliance()
  for (let i = 0; i <= 12; i++) {
    const q: Pose = [...reach]
    q[0] -= 0.01 * i ** 2
    const actual = free.step(q, 0, true, defaults, 1 / 60)
    expect(contact.step(q, 0, true, defaults, 1 / 60, 0)).toEqual(q)
    if (i === 12) {
      expect(error(actual, q)).toBeGreaterThan(0.15)
      expect(contact.step(q, 0, true, defaults, 0)).toEqual(actual)
    }
  }
})

test('a seated floor piece keeps its ground clearance even with residual motion', () => {
  for (const piece of ['cone', 'cube'] as const) {
    const c = {
      ...defaults,
      piece,
      source: 'floor' as const,
      col: piece === 'cone' ? 2 : 1,
      distance: 0.9,
    }
    const p = plan(c)
    const s = new Compliance()
    for (let t = 0; t < p.grab; t += 1 / 60) {
      const { q, yaw } = p.sample(t)
      s.step(q, yaw, false, c, 1 / 60)
    }
    const { q, yaw } = p.sample(p.grab)
    // At full grip the rollers have already lifted the piece off the
    // carpet. Check actual clearance with the residual flex still present.
    const actual = s.step(q, yaw, true, c, 1 / 60)
    const f = fk(actual, piece)
    const upright = Math.abs(Math.cos(f.pitch * RAD))
    // The wheels draw a cube 5 cm deeper into the hand than its tool point.
    const bottom =
      piece === 'cube' ? f.y + 0.05 * upright - cubeExtent(f.pitch) : f.y - 0.105 * upright
    // The real piece has left the carpet too.
    expect(p.sample(p.grab).cargo[1]).toBeGreaterThan(0.03)
    expect(bottom).toBeGreaterThan(0)
    expect(blocked(actual, c, true)).toBe('')
  }
})

test('chassis acceleration loads the arm in its own plane', () => {
  function deflection(yaw: number) {
    const response = new Compliance()
    let delta = 0
    for (let i = 0; i <= 30; i++) {
      const q = folded(-5 + 2 * (i / 60) ** 2, 0) // 4 m/s² along field X
      delta = response.step(q, yaw, true, defaults, 1 / 60)[0] - q[0]
    }
    return delta
  }
  expect(deflection(0)).toBeGreaterThan(0.15)
  expect(deflection(Math.PI)).toBeLessThan(-0.15)
  expect(Math.abs(deflection(Math.PI / 2))).toBeLessThan(0.01)
})

test('side load reverses with the chassis heading and rings down after braking', () => {
  function strafe(yaw: number) {
    const f = new Compliance()
    const history: number[] = []
    let z = -1,
      v = 0
    for (let i = 0; i <= 720; i++) {
      const a = i >= 36 && i < 108 ? 5 : i >= 180 && i < 252 ? -5 : 0
      v += a / 180
      if (i < 252) z += v / 180
      f.step(folded(-5, z), yaw, true, defaults, 1 / 180)
      history.push(f.sway / RAD)
      if (i === 260) expect(f.settling).toBeTrue()
    }
    expect(f.settling).toBeFalse()
    return history
  }
  const right = strafe(0),
    left = strafe(Math.PI)
  expect(right[60]).toBeLessThan(-0.85)
  expect(right[132]).toBeGreaterThan(0.35)
  expect(right[204]).toBeGreaterThan(0.85)
  expect(right[276]).toBeLessThan(-0.35)
  for (let i = 0; i < right.length; i++) {
    expect(left[i]).toBeCloseTo(-right[i], 8)
    expect(Math.abs(right[i])).toBeLessThanOrEqual(1.45)
    if (i > 620) expect(Math.abs(right[i])).toBeLessThan(0.001)
  }
})

test('yaw acceleration twists the mount and crossing ±π injects no impulse', () => {
  const wrapped = new Compliance(),
    continuous = new Compliance()
  let peak = 0
  for (let i = 0; i <= 240; i++) {
    const time = i / 180
    const yaw = Math.PI - 0.16 + 1.7 * smooth(Math.min(1, time))
    const a = wrapped.step(reach, Math.atan2(Math.sin(yaw), Math.cos(yaw)), true, defaults, 1 / 180)
    const b = continuous.step(reach, yaw, true, defaults, 1 / 180)
    peak = Math.max(peak, Math.abs(wrapped.twist / RAD))
    expect(error(a, b)).toBeLessThan(1e-8)
    expect(wrapped.sway).toBeCloseTo(continuous.sway, 10)
    expect(wrapped.twist).toBeCloseTo(continuous.twist, 10)
  }
  expect(peak).toBeGreaterThan(0.35)
  expect(peak).toBeLessThanOrEqual(1.05)
})

test('carpet excitation depends on position and the run, and stops at rest', () => {
  const drive = (seed: number) => {
    const response = new Compliance(seed)
    const trace: number[] = []
    for (let i = 0; i <= 900; i++) {
      const q = folded(-7.6 + Math.min(i, 180) / 45, 1.8)
      const a = response.step(q, 0, true, defaults, 1 / 180)
      trace.push(a[0])
    }
    expect(response.settling).toBeFalse()
    expect(Math.max(...trace.slice(810)) - Math.min(...trace.slice(810))).toBeLessThan(1e-5)
    return trace.slice(25, 175)
  }
  const a = drive(1414)
  expect(a).toEqual(drive(1414))
  expect(a).not.toEqual(drive(14))
  expect(Math.max(...a) - Math.min(...a)).toBeGreaterThan(0.05)
  const flat = drive(0)
  expect(Math.max(...flat) - Math.min(...flat)).toBeLessThan(0.01)
})

test('an actual bumper strike excites flex, recovers, and releases at the exact pose', () => {
  const tr = new Traffic(true)
  const direct = new Match().auto(defaults, startingBase(defaults))!
  const hit = contactReplay(direct, tr.world())!
  const flex = new Compliance()
  const at = (t: number) => {
    const frame = hit.plan.sample(t),
      q = flex.at(hit.plan, t, frame)
    return [q[0] - frame.q[0], flex.sway / RAD]
  }
  const t = hit.first!.time
  expect(Math.abs(at(t - 0.02)[1])).toBeLessThan(0.15)
  const kick = at(t + 0.05)
  expect(Math.abs(kick[0])).toBeGreaterThan(1)
  expect(kick[1]).toBeLessThan(-1)
  expect(at(t + 0.2)[1]).toBeGreaterThan(0.75)
  expect(at(hit.plan.drop)).toEqual([0, 0])
  expect(at(t + 0.05)).toEqual(kick)
})

test('solved responses are identical across scrubs and steering revisions, including pickup and release', () => {
  const seed = 1414
  const p = plan(
    { ...defaults, piece: 'cube', col: 1, toss: true, seed },
    { mode: 'cycle', x: GRID - BUMPER, z: 2.2352, yaw: 0 },
  )
  const route = new RollingPlan(p)
  const f = new Compliance(seed)
  const read = (t: number) => {
    const { plan: current } = route.at(t)
    const frame = current.sample(t)
    const q = f.at(current, t, frame, route.base)
    if (!contactGain(p, t)) {
      expect(q).toEqual(frame.q)
      expect(f.sway).toBe(0)
      expect(f.twist).toBe(0)
    }
    return [q, f.sway, f.twist]
  }
  const frames = Array.from({ length: Math.floor(p.total * 30) }, (_, i) => read(i / 30))
  expect(route.current.change).toBeDefined()
  for (let i = frames.length - 1; i >= 0; i -= 3) expect(read(i / 30)).toEqual(frames[i])
  const end = new Compliance(seed)
  const t = p.drop - 0.45
  const corrected = route.at(t).plan
  const cold = end.at(corrected, t)
  expect(read(t)).toEqual([cold, end.sway, end.twist])
})

test('a Live takeover inherits the swing at the cursor, even after a rewind', () => {
  const tr = new Traffic(true)
  const direct = new Match().auto(defaults, startingBase(defaults))!
  const hit = contactReplay(direct, tr.world())!
  const t = hit.first!.time + 0.046
  const frame = hit.plan.sample(t)
  const takeover = (rewind: boolean) => {
    const f = new Compliance(1414)
    if (rewind) f.at(hit.plan, hit.plan.total)
    const before = f.at(hit.plan, t, frame)
    const side = f.sway,
      twist = f.twist
    expect(Math.abs(side / RAD)).toBeGreaterThan(0.7)
    const live = (dt: number) => f.step(frame.q, frame.yaw, frame.held, hit.plan.c, dt)
    expect(live(0)).toEqual(before)
    expect(f.sway).toBe(side)
    expect(f.twist).toBe(twist)
    const trace = Array.from({ length: 620 }, () => [live(1 / 180), f.sway, f.twist])
    expect(trace.slice(0, 50).some(([, v]) => Number(v) > 0.4 * RAD)).toBeTrue()
    expect(f.settling).toBeFalse()
    return trace
  }
  expect(takeover(true)).toEqual(takeover(false))
})

test('a motion starting from Live inherits the actual pose and settles when a preload changes', () => {
  const f = new Compliance(1414)
  const q = folded(-5, 0)
  for (let i = 0; i < 720; i++) f.step(q, 0, false, defaults, 1 / 180)
  expect(f.settling).toBeFalse()
  const empty = f.step(q, 0, true, defaults, 0)
  expect(f.settling).toBeTrue()
  let loaded = empty
  for (let i = 0; i < 720; i++) loaded = f.step(q, 0, true, defaults, 1 / 180)
  expect(error(loaded, empty)).toBeGreaterThan(0.002)
  expect(f.settling).toBeFalse()
  const p = plan(defaults, { mode: 'score', x: q[3], z: q[4], yaw: 0 })
  expect(f.at(p, 0)).toEqual(loaded)
  f.at(p, p.total)
  expect(f.at(p, 0)).toEqual(loaded)
})

test('an early departure carries joint motion and the last release through the stow at any frame rate', () => {
  const match = new Match()
  const c = { ...defaults, seed: 1414, toss: true }
  const original = match.auto(c, startingBase(c))!
  const at = launchTime(original)
  const first = new RollingPlan(original).at(at).plan
  const next = match
    .projected(first)
    .auto(nextDelivery(first.c), endBase(first), departure(first, at))!
  expect(at).toBeLessThan(first.stowed)
  expect(next.req.brake?.phase.name).toBe('Retract')
  const reference = new Compliance(c.seed)
  const joint = reference.at(first, at)
  const gain = reference.gain
  expect(gain).toBeGreaterThan(0)
  expect(gain).toBeLessThan(0.1)
  const run = (prior: number) => {
    const f = new Compliance(c.seed)
    f.at(first, prior, first.sample(prior), original)
    f.handoff(first, at, next, original)
    expect(f.at(next, 0)).toEqual(joint)
    expect(f.gain).toBe(gain)
    expect(f.sway).toBe(reference.sway)
    expect(f.twist).toBe(reference.twist)
    const result = Array.from({ length: 121 }, (_, i) => {
      const q = f.at(next, i / 180)
      if (i === 24) expect(f.gain).toBe(1)
      return [q, f.sway, f.twist]
    })
    expect(f.at(next, 0)).toEqual(joint)
    return result
  }
  const early = run(at - 1 / 24)
  expect(run(at - 1 / 120)).toEqual(early)
  expect(run(first.total)).toEqual(early)
})

test('redirecting in motion preserves the arm at the cursor and the new drive still excites it', () => {
  const c = { ...defaults, piece: 'cube' as const, col: 1, toss: true, seed: 1414 }
  const base = plan(c, { mode: 'cycle', x: GRID - BUMPER, z: 2.2352, yaw: 0 })
  const t = base.feedStart + 0.8
  const current = new RollingPlan(base).at(t).plan
  const changed = redirect(current, t, { ...c, row: 1 }, 'cycle')!
  const f = new Compliance(c.seed)
  const before = f.at(current, t, current.sample(t), base)
  const side = f.sway,
    twist = f.twist
  expect(Math.abs(side) + Math.abs(twist)).toBeGreaterThan(0.001)
  f.handoff(current, t, changed, base)
  expect(f.at(changed, 0)).toEqual(before)
  expect(f.sway).toBe(side)
  expect(f.twist).toBe(twist)
  const after = f.at(changed, 0.045)
  expect(after.slice(0, 3)).not.toEqual(before.slice(0, 3))
  expect(f.at(changed, changed.grab)).toEqual(changed.sample(changed.grab).q)
  expect(f.at(changed, 0.045)).toEqual(after)
})
