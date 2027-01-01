import { expect, test } from 'bun:test'
import { clearance, type Forecast } from '../src/2023/avoidance'
import { observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { stations } from '../src/2023/fieldLayout'
import { defaults, extent, folded, plan } from '../src/2023/motion'
import { terrainPose } from '../src/2023/terrain'
import { clearSegment, fieldClear } from '../src/2023/navigation'
import { detour } from '../src/2023/passage'
import { interval } from '../src/2023/passing'
import { Perception, framePeriod, latency } from '../src/2023/perception'
import { slice } from '../src/2023/physics'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { expectNear } from './soloDrive'

// Only a cube goes over the deck. It would throw a cone out of the hand.
const c = { ...defaults, seed: 1414, piece: 'cube' as const, row: 0, section: 1, col: 1 }
const start = { mode: 'score', x: -8.4, z: 2.13, yaw: 0 } as const
const p = plan(c, start)
const station = stations[0]
const stop = p.phases.find((ph) => ph.approach)!.approach!.stop
const zero = { x: 0, z: 0, vx: 0, vz: 0 }
/** Beside the guard, from the start or once it has driven in from the rail. */
const obstacle =
  (speed: number, show = -Infinity, reported = speed): Forecast =>
  (t) => [
    {
      x: Math.min(-0.2, station.x + speed * (t - 2.13)),
      z: show < 0 ? 2 : 4 - 2 * Math.min(1, Math.max(0, (t - show) / 0.7)),
      yaw: 0,
      vx: reported,
      vz: 0,
    },
  ]
function run(world: Forecast) {
  let saved!: ContactData
  const result = observedDrive(p, world, 0, true, (data) => (saved = data))!
  return { result, saved }
}
for (const [label, speed] of [
  ['parked', 0],
  ['approaching', -0.8],
  ['slower', 0.32],
] as const) {
  test('Auto takes another way past the ' + label + ' robot beside the guard', () => {
    const { result, saved } = run(obstacle(speed))
    let gap = Infinity,
      peak = 0,
      crossing = 0,
      span = 0
    const { times, frames } = saved
    for (let i = 1; i < frames.length && times[i] <= stop; i++) {
      const a = frames[i - 1].own,
        b = frames[i].own
      const drive = frames[i].reach?.drive ?? times[i]
      const old = p.sample(drive)
      if (
        !fieldClear(b.x, b.z, extent(b.yaw) - 0.05) ||
        !clearSegment(a.x, a.z, extent(a.yaw) - 0.05, b.x, b.z, extent(b.yaw) - 0.05)
      )
        throw Error('Guard crossing at ' + i * slice)
      if (frames[i].peers.length) gap = Math.min(gap, clearance(b, frames[i].peers[0]))
      peak = Math.max(peak, Math.hypot(b.vx - a.vx, b.vz - a.vz) / slice)
      if (Math.abs(b.x - station.x) < 0.03) {
        // Over the deck, or past the other end of it. Never along the guard.
        const aside = Math.abs(b.z - station.z)
        const deck = aside < station.halfWidth - extent(b.yaw)
        expect(deck || aside > station.halfWidth + extent(b.yaw) - 0.03).toBeTrue()
        if (label === 'parked') expect(deck).toBeTrue()
        if (deck) crossing = Math.max(crossing, Math.hypot(b.vx, b.vz))
      }
      span = Math.max(span, Math.abs(b.z - old.q[4]))
      const step = drive - (frames[i - 1].reach?.drive ?? times[i - 1])
      if (step < 0 || step > slice + 1e-9) throw Error('Progress jump at ' + i * slice)
      const q = result.plan.sample(i * slice).q
      // Folded, but for what the motors give as the deck tips.
      if (terrainPose(b.x, b.z, b.yaw).surface === 'charge station')
        folded()
          .slice(0, 3)
          .forEach((v, j) => expect(Math.abs(q[j] - v)).toBeLessThan(3))
      const arm = frames[i].reach?.arm ?? times[i]
      if (arm > drive + 1e-8) throw Error('Arm ran ahead of the drive')
      const expected = p.sample(arm)
      for (let j = 0; j < 3; j++)
        if (Math.abs(result.plan.robot(i * slice).q[j] - expected.q[j]) > 1e-7)
          throw Error('Arm changed')
    }
    expect(gap).toBeGreaterThan(-0.02)
    // What the tyres can do, with the jolt of a ramp on top.
    expect(peak).toBeLessThan(40)
    expect(span).toBeGreaterThan(1.3)
    // Any faster, and the ramp throws it over the guard.
    if (crossing) expect(crossing).toBeWithin(1.2, 2.6)
    expect(result.last).toBeUndefined()
    expect(result.aligned).toBeTrue()
    expect(result.plan.flight.scored).toBeTrue()
    expect(result.plan.total).toBeLessThan(p.total + 6)
    expectNear(result.plan.sample(result.plan.drop).q, p.robot(p.drop).q)
    const replay = restoreContact(p, unpackContact(structuredClone(packContact(saved))))
    for (let t = result.plan.total; t >= 0; t -= 0.137) {
      expect(replay.sample(t)).toEqual(result.sample(t))
      expect(replay.plan.sample(t).q).toEqual(result.plan.sample(t).q)
    }
  })
}

test('a new guard blockage cannot reroute a frame before its first delivery or use a reported velocity', () => {
  const show = 0.48
  const a = run(obstacle(0, show)),
    b = run(obstacle(0, show, 4.5))
  const first = Math.ceil(show / framePeriod) * framePeriod + latency
  expect(a.saved.intents).toEqual(b.saved.intents)
  for (let i = 0; i * slice <= first; i++) {
    expect(a.saved.times[i]).toBeCloseTo(i * slice, 12)
    const q = p.sample(i * slice).q
    expect(Math.abs(a.saved.frames[i].own.x - q[3])).toBeLessThan(0.05)
    expect(Math.abs(a.saved.frames[i].own.z - q[4])).toBeLessThan(0.05)
  }
  expect(
    a.saved.intents?.some((i) => i.time >= first && i.knots.some((k) => Math.abs(k.z) > 1.4)),
  ).toBeTrue()
})

test('a moving splice integrates every knot to the next and rejoins the original plan at rest', () => {
  const t = 0.75
  const sensor = new Perception(c.seed)
  const estimate = sensor.snapshot(t, (u) => {
    const { q, yaw } = p.sample(u)
    return { own: { x: q[3], z: q[4], yaw }, peers: obstacle(0)(u) }
  })
  const d = { x: -0.02, z: 0.05, vx: -0.06, vz: -0.1 }
  const intent = detour(p, t, 0.91, d, stop, estimate, interval)!
  expect(intent.knots[0]).toEqual({ ...d, t, rate: 0.91 })
  for (let j = 1; j < intent.knots.length; j++) {
    const k = intent.knots[j],
      a = intent.knots[j - 1]
    expect(k.x - a.x).toBeCloseTo((interval * (a.vx + k.vx)) / 2, 10)
    expect(k.z - a.z).toBeCloseTo((interval * (a.vz + k.vz)) / 2, 10)
    expect(k.t - a.t).toBeCloseTo((interval * (a.rate + k.rate)) / 2, 10)
    expect(k.rate).toBeGreaterThanOrEqual(0)
    expect(k.rate).toBeLessThanOrEqual(1)
  }
  const end = intent.knots.at(-1)!
  expect(end.t).toBeCloseTo(stop, 9)
  expect(end).toMatchObject({ ...zero, rate: 1 })
  expect(detour(p, t, 0.91, d, stop, estimate, interval)).toEqual(intent)
  for (const forced of [
    plan({ ...c, passage: 'clear' }, start),
    plan(c, { ...start, lanes: { Drive: 3 } }),
  ])
    expect(detour(forced, t, 0.91, d, stop, estimate, interval)).toBeUndefined()
  expect(detour(p, 2, 1, zero, stop, estimate, interval)).toBeUndefined()
  expect(detour(p, t, 1, zero, stop, { ...estimate, tracks: [] }, interval)).toBeUndefined()
})
test('two parked robots reserve their passages even before the alternate reaches the camera horizon', () => {
  const both: Forecast = () => [2, 0].map((z) => ({ ...zero, x: station.x, z, yaw: 0 }))
  const { result, saved } = run(both)
  const cross = saved.frames.find((f) => f.own.x >= station.x)!.own
  expect(cross.z).toBeLessThan(station.z - station.halfWidth - extent(cross.yaw))
  expect(result.last).toBeUndefined()
  expect(result.aligned).toBeTrue()
  expect(result.plan.flight.scored).toBeTrue()
  expectNear(result.plan.sample(result.plan.drop).q, p.robot(p.drop).q)
})

test('an accepted passage is retained until a new observation or a displaced start invalidates it', () => {
  function view(now: number, peers: Forecast) {
    return new Perception(c.seed).snapshot(now, (u) => {
      const { q, yaw } = p.sample(u)
      return { own: { x: q[3], z: q[4], yaw }, peers: peers(u) }
    })
  }
  const t = 0.75
  const first = detour(p, t, 1, zero, stop, view(t, obstacle(0)), interval)!
  const next = first.knots[2]
  const again = (peers: Forecast, correction = zero) =>
    detour(
      p,
      next.t,
      next.rate,
      { x: next.x + correction.x, z: next.z + correction.z, vx: next.vx, vz: next.vz },
      stop,
      view(t + 2 * interval, peers),
      interval,
      first,
    )
  expect(again(obstacle(0))).toBe(first)
  const near = first.knots[13]
  const q = p.sample(near.t).q
  const crossing: Forecast = () => [{ ...zero, x: q[3] + near.x, z: q[4] + near.z, yaw: 0 }]
  expect(again(crossing)).not.toBe(first)
  expect(again(obstacle(0), { ...zero, x: -0.1 })).not.toBe(first)
})
