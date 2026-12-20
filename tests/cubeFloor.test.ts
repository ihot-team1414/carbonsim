import { expect, test } from 'bun:test'
import { Euler, Quaternion, Vector3 } from 'three'
import type { Forecast } from '../src/2023/avoidance'
import { LiveContact } from '../src/2023/contacts'
import { cubeBumpers } from '../src/2023/cubeBumpers'
import { FloorCubes } from '../src/2023/cubeFloor'
import { Driver } from '../src/2023/drive'
import { FIELD_MAX_Z } from '../src/2023/fieldLayout'
import {
  BUMPER,
  defaults,
  floorClear,
  grip,
  plan,
  sourcePoint,
  startingBase,
  type Config,
  type Plan,
} from '../src/2023/motion'
import { recoverPiece, retryMiss } from '../src/2023/recovery'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { switchField } from '../src/2023/switching'
import { reactToThrow } from '../src/2023/throwTraffic'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'

const floor: Config = {
  ...defaults,
  piece: 'cube',
  source: 'floor',
  side: 1,
  distance: 0.8,
  col: 1,
}
const [x, , z] = sourcePoint(floor)
const half = grip('cube')
const parked = plan(defaults)
const crossing: Forecast = (t) => [
  { x, z: z - (0.41 + half) + 2 * Math.min(0.04, t - 0.25), yaw: 0, vx: 0, vz: t < 0.29 ? 2 : 0 },
]

function printed(p: Plan, t: number) {
  const { bank, cargoYaw, face, roll } = p.sample(t)
  const view = p.observedAt?.(t)
  const print = view ? view.printed : p.printFrame
  return new Quaternion()
    .setFromEuler(new Euler(0, face - cargoYaw, 0))
    .multiply(new Quaternion().setFromEuler(new Euler(bank, -face, roll, 'ZXY')))
    .multiply(print ? new Quaternion(...print) : new Quaternion())
}

function drive(offset = 0, frames = 39, fine = false) {
  const field = new FloorCubes()
  const driver = new Driver()
  driver.reset(floor)
  driver.pose.z = offset
  const probe = cubeBumpers(() => [{ ...driver.pose, ...driver.twist, half: BUMPER }])
  let config = floor,
    gap = Infinity,
    coasting = false
  const press = new Set(fine ? ['KeyD', 'ShiftLeft'] : ['KeyD']),
    stop = new Set<string>()
  for (let tick = 0; tick < 240; tick++) {
    driver.step(config, tick < frames ? press : stop, 1 / 60, undefined, (_, h) => {
      config = field.live(driver, config, h)
      if (field.lost(config.loose)) return
      const s = driver.sample(config)
      const [a, b, c] = s.cargo
      const q = new Quaternion().setFromEuler(new Euler(s.bank, -s.cargoYaw, s.roll, 'YZX'))
      gap = Math.min(gap, probe(0, new Vector3(a, b + half, c), q))
      if (!s.speed && field.rolling) coasting = true
    })
  }
  return { driver, config, field, gap, coasting }
}

test('1414 pushes the visible floor cube, then collects the same stopped body', () => {
  const { driver, config, field, gap, coasting } = drive()
  const pose = config.loose!
  expect(field.dropped.get(pose)).toBe(config)
  expect(coasting).toBeTrue()
  expect(field.rolling).toBeFalse()
  expect(field.lost(pose)).toBeFalse()
  expect(driver.pose.x).toBeGreaterThan(x + 0.8)
  expect(pose.x).toBeGreaterThan(driver.pose.x + BUMPER + half)
  expect(gap).toBeGreaterThan(-0.003)
  expect(driver.sample(config).cargo).toEqual([pose.x, 0, pose.z])
  expect(sourcePoint(floor)).toEqual([x, 0, z])
  const pickup = plan(config, { mode: 'pickup', ...driver.pose })
  expect(pickup.sample(0).cargo).toEqual(driver.sample(config).cargo)
  expect(pickup.sample(pickup.grab).held).toBeTrue()
  expect(pickup.sample(pickup.grab).cargo[0]).toBeCloseTo(pose.x, 7)
  expect(drive().config.loose).toEqual(pose)
})

test('a fine nudge leaves room to back away and grip the nearest face without spinning the print', () => {
  const { driver, config, field } = drive(0, 119, true)
  const pose = config.loose!
  expect(field.rolling).toBeFalse()
  expect(pose.x).toBeGreaterThan(x + 0.1)
  expect(pose.x - driver.pose.x).toBeLessThan(BUMPER + 0.172)
  expect(floorClear(config, driver.pose.x, driver.pose.z, driver.pose.yaw)).toBeTrue()
  expect(floorClear(config, pose.x - BUMPER - half + 0.001, pose.z, 0)).toBeFalse()
  const pickup = plan(config, { mode: 'pickup', ...driver.pose })
  expect(pickup.sample(pickup.grab).held).toBeTrue()
  const before = new Quaternion().setFromEuler(new Euler(0, -pose.yaw, 0))
  if (pose.printFrame) before.multiply(new Quaternion(...pose.printFrame))
  expect(Math.abs(before.dot(printed(pickup, 0)))).toBeCloseTo(1, 9)
  expect(Math.abs(before.dot(printed(pickup, pickup.grab)))).toBeGreaterThan(0.999)
})

test('opposite bumper corners deflect laterally and a near miss leaves the cube and driver alone', () => {
  const left = drive(0.49),
    right = drive(-0.49),
    clear = drive(0.58)
  expect(left.config.loose!.z).toBeLessThan(-0.08)
  expect(right.config.loose!.z).toBeGreaterThan(0.08)
  expect(left.gap).toBeGreaterThan(-0.003)
  expect(right.gap).toBeGreaterThan(-0.003)
  expect(clear.config).toBe(floor)
  expect(clear.field.dropped.size).toBe(0)
  expect(clear.driver.pose.x).toBe(left.driver.pose.x)
  expect(clear.driver.pose.x).toBe(right.driver.pose.x)
  expect(clear.driver.twist).toEqual(left.driver.twist)
})

test('a replay peer can move the selected Live cube while the operator is stationary', () => {
  const field = new FloorCubes()
  const driver = new Driver()
  const contacts = new LiveContact()
  driver.reset(floor)
  const start = { ...driver.pose }
  let config = floor
  const stop = new Set<string>()
  for (let frame = 0; frame < 90; frame++) {
    driver.step(config, stop, 1 / 60, undefined, (elapsed, h) => {
      const t = frame / 60 + elapsed
      contacts.advance(driver, config, crossing, t, h)
      config = field.live(driver, config, h, contacts.peers)
    })
    if (frame === 13) expect(config).toBe(floor)
  }
  expect(field.rolling).toBeFalse()
  expect(field.dropped.size).toBe(1)
  expect(driver.sample(config).cargo[2]).toBeGreaterThan(0.6)
  expect(driver.pose).toEqual(start)
  expect(contacts.last).toBeUndefined()
})

test('the cone guard and a loaded drive keep their original behavior', () => {
  const cone = { ...floor, piece: 'cone' as const, col: 2 }
  for (const held of [false, true]) {
    const driver = new Driver()
    driver.reset(cone)
    driver.held = held
    driver.step(cone, new Set(['KeyD']), 1)
    expect(floorClear(cone, driver.pose.x, driver.pose.z, driver.pose.yaw)).toBeTrue()
    if (held) expect(driver.pose.x).toBeGreaterThan(x + 0.8)
    else expect(driver.pose.x).toBeLessThan(x - BUMPER)
  }
})

test('an inescapable pin cannot push the body through the grid or keep it rolling forever', () => {
  const { field, config } = drive(0, 84)
  expect(field.lost(config.loose)).toBeTrue()
  expect(field.rolling).toBeFalse()
})

test('a rail pin retains the same last contact on a direct seek and during playback', () => {
  const field = new FloorCubes()
  const start = FIELD_MAX_Z - 0.55
  const pose = { x, y: 0, z: start, roll: 0, yaw: 0, origin: 'low' as const }
  field.dropped.set(pose, { ...floor, loose: pose })
  field.start(parked, undefined, (t) => [
    { x, z: start - 0.41 - half + 0.8 * (t - 0.25), yaw: 0, vx: 0, vz: 0.8 },
  ])
  field.seek(0.6)
  expect(field.moving(pose)).toBeTrue()
  field.seek(1)
  expect(field.lost(pose)).toBeTrue()
  expect(field.moving(pose)).toBeFalse()
  expect(pose.z).toBeGreaterThan(FIELD_MAX_Z - half - 0.01)
  const contact = { ...pose }
  field.seek(0)
  expect(field.lost(pose)).toBeFalse()
  expect(pose.z).toBe(start)
  field.seek(1)
  expect(field.lost(pose)).toBeTrue()
  expect(pose).toEqual(contact)
})

test('without traffic, a loaded 1414 can deflect a separate abandoned cube and scrub the blow', () => {
  const field = new FloorCubes()
  const pose = { x, y: 0, z, yaw: 0, roll: 0, origin: 'low' as const }
  const untouched = { ...pose, z: -1 }
  for (const loose of [pose, untouched]) field.dropped.set(loose, { ...floor, loose })
  const initial = { ...pose }
  const loaded = plan(floor, { mode: 'score', ...startingBase(floor) })
  const original = loaded.sample(0.75)
  field.start(loaded)
  field.seek(0.5)
  expect(pose).toEqual(initial)
  field.seek(0.75)
  expect(field.moving(pose)).toBeTrue()
  expect(pose.x - x).toBeGreaterThan(0.25)
  expect(loaded.sample(0.75).cargo).toEqual(original.cargo)
  expect(loaded.sample(0.75).held).toBeTrue()
  field.seek(loaded.total)
  const final = { ...pose }
  expect(field.rolling).toBeFalse()
  expect(field.lost(pose)).toBeFalse()
  expect(pose.x - x).toBeGreaterThan(0.8)
  expect(untouched).toEqual({ ...initial, z: -1 })
  field.seek(0)
  expect(pose).toEqual(initial)
  field.seek(loaded.total)
  expect(pose).toEqual(final)
})

test('an abandoned cube wakes twice, preserves its identity and scrubs on the recorded clock', () => {
  const field = new FloorCubes()
  const pose = { x, y: 0, z, roll: 0, yaw: 0, origin: 'low' as const }
  const dropped = { ...floor, loose: pose }
  field.dropped.set(pose, dropped)
  const initial = { ...pose }
  let limit = 0
  field.start(parked, undefined, (t) => {
    if (t > limit + 1e-9) throw Error('read a future robot')
    return crossing(t)
  })
  field.seek((limit = 0.24))
  expect(pose).toEqual(initial)
  field.seek((limit = 0.32))
  const moving = { ...pose }
  expect(moving.z).toBeGreaterThan(0.1)
  expect(field.rolling).toBeTrue()
  field.seek((limit = 1.5))
  const first = { ...pose }
  expect(first.z).toBeGreaterThan(0.6)
  expect(field.rolling).toBeFalse()
  const reach =
    0.41 + 0.039 + 0.082 * (Math.abs(Math.sin(first.yaw)) + Math.abs(Math.cos(first.yaw)))
  const second: Forecast = (t) => [
    ...crossing(t),
    { x, z: first.z + reach - 2 * Math.min(t - 2, 0.05), yaw: 0, vx: 0, vz: t < 2.05 ? -2 : 0 },
  ]
  // The replacement recording arrives just before a strike, during a
  // long sleeping step in the original replay.
  limit = 1.9995
  field.start(parked, undefined, second, limit)
  field.seek(2.003)
  const early = { ...pose }
  expect(early.z).toBeLessThan(first.z - 0.001)
  field.seek(1.95)
  expect(pose).toEqual(first)
  field.seek(2.003)
  expect(pose).toEqual(early)
  field.seek(2.1)
  expect(field.rolling).toBeTrue()
  field.seek(3.5)
  const finish = { ...pose }
  expect(finish.z).toBeLessThan(first.z - 0.4)
  expect(field.rolling).toBeFalse()
  expect(field.lost(pose)).toBeFalse()
  field.seek(0.32)
  expect(pose).toEqual(moving)
  field.seek(0.1)
  expect(pose).toEqual(initial)
  for (let i = 0; i <= 105; i++) field.seek(i / 30)
  expect(pose).toEqual(finish)
  expect(field.dropped.get(pose)).toBe(dropped)
  field.reset()
  field.seek(0)
  expect(field.dropped.size).toBe(0)
  expect(pose).toEqual(finish)
})

test('previous cycle restores the abandoned cube and the same motion through handoff', () => {
  const field = new FloorCubes()
  const pose = { x, y: 0, z, roll: 0, yaw: 0, origin: 'low' as const }
  const initial = { ...pose }
  const dropped = { ...floor, loose: pose }
  field.dropped.set(pose, dropped)
  field.start(parked, undefined, crossing)
  field.seek(0.32)
  expect(field.rolling).toBeTrue()
  const moving = { ...pose }
  const restore = field.bookmark()
  field.start(parked)
  field.seek(2)
  const settled = { ...pose }
  expect(settled.z).toBeGreaterThan(moving.z)
  field.reset()
  field.dropped.set({ ...pose }, floor)

  restore()
  expect(field.dropped.size).toBe(1)
  expect(field.dropped.get(pose)).toBe(dropped)
  expect(pose).toEqual(initial)
  expect(field.rolling).toBeFalse()
  field.seek(0.32)
  expect(pose).toEqual(moving)
  field.start(parked)
  field.seek(2)
  expect(pose).toEqual(settled)
})

test('a missed floor feed stays physical through empty retraction and a subsequent pickup', () => {
  const miss = plan({ ...floor, feedError: 0.32 }, { mode: 'cycle', ...startingBase(floor) })
  const fallen = recoverPiece(miss)
  const pose = fallen.loose!
  const hit: Forecast = (t) => [
    {
      x,
      z: pose.z + 0.41 + half - 2 * Math.min(0.05, t - 1.3),
      yaw: 0,
      vx: 0,
      vz: t < 1.35 ? -2 : 0,
    },
  ]
  const change = reactToThrow(miss, hit)!
  expect(change.record.time).toBeGreaterThan(miss.grab)
  expect(change.interrupted.sample(change.record.time).held).toBeFalse()
  expect(change.request.deflection!.landing.z).toBeLessThan(pose.z - 0.3)
  const pickup = plan(fallen, { mode: 'pickup', ...startingBase(fallen) })
  const field = new FloorCubes()
  field.dropped.set(pose, fallen)
  field.start(pickup, undefined, hit)
  const original = { ...pose }
  field.seek(2.5)
  expect(pose).toEqual(original)
  expect(reactToThrow(pickup, () => [])).toBeUndefined()
  expect(pickup.sample(pickup.grab).held).toBeTrue()
})

test('a missed cube retry keeps the saved map key and refuses a substituted body or print', () => {
  const c = { ...floor, seed: 1414, feedError: 0.32 }
  const miss = plan(c, { mode: 'pickup', ...startingBase(c) })
  const fallen = recoverPiece(miss)
  const loose = fallen.loose!
  const field = new FloorCubes()
  field.dropped.set(loose, fallen)
  const next = retryMiss(miss, fallen)
  expect(next.req.mode).toBe('pickup')
  expect(next.c.loose).toBe(loose)
  expect(field.dropped.get(next.c.loose!)).toBe(fallen)
  expect(next.sample(next.grab).held).toBeTrue()
  for (const wrong of [
    { ...fallen, seed: 1415 },
    { ...fallen, source: 'low' as const },
    { ...fallen, piece: 'cone' as const },
    { ...fallen, loose: undefined },
    { ...fallen, loose: { ...loose, x: loose.x + 0.01 } },
    { ...fallen, loose: { ...loose, yaw: loose.yaw + 0.01 } },
    { ...fallen, loose: { ...loose, bank: 0.1 } },
    { ...fallen, loose: { ...loose, origin: 'low' as const } },
    { ...fallen, loose: { ...loose, printFrame: [0, 1, 0, 0] as const } },
  ])
    expect(() => retryMiss(miss, wrong)).toThrow('The retry must use the settled cube.')
})

test('a field switch during camera latency keeps the actual floor strike and the original target', () => {
  const p = plan(floor, { mode: 'cycle', ...startingBase(floor) })
  const run = checkRoute(p, crossing)
  const t = 0.31,
    before = run.plan.sample(t)
  expect(before.cargo[2]).toBeGreaterThan(0.1)
  expect(run.plan.observedAt!(t).plan.req.deflection).toBeUndefined()
  const changed = switchField(run.plan, t, () => [], false, false, run.impacts).plan
  expect(changed.sample(t).cargo).toEqual(before.cargo)
  expect(Math.abs(printed(changed, t).dot(printed(run.plan, t)))).toBeCloseTo(1, 9)
  expect(changed.sample(t + 0.03).cargo[2]).toBeGreaterThan(before.cargo[2])
  expect(changed.observedAt!(t + 0.03).plan.req.deflection).toBeUndefined()
  expect(changed.sample(changed.grab).held).toBeTrue()
  expect(changed.sample(changed.grab).cargo[2]).toBeGreaterThan(0.6)
}, 15000)

test('SF8 team 818 knocks a floor cube into 1414, then the measured rebound is caught and replayed', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf8m1')!,
    5460,
  )
  const p = plan({ ...floor, seed: 1414 }, { mode: 'cycle', ...startingBase(floor) })
  let recording: Recording[] = []
  const run = checkRoute(
    p,
    (t) => traffic.replay.at(15 + t),
    0,
    true,
    (r) => (recording = r),
  )
  const actual = run.plan,
    flight = actual.req.deflection!
  expect(traffic.replay.teams[flight.hits[0].index].team).toBe(818)
  expect(flight.hits[0].time).toBeCloseTo(0.251, 3)
  expect(flight.hits.some((h) => h.index === 5)).toBeTrue()
  expect(run.stages[1].start - flight.hits[0].time).toBeGreaterThan(0.1)
  expect(actual.sample(0.2).cargo).toEqual(p.sample(0.2).cargo)
  expect(actual.sample(p.grab).held).toBeFalse()
  const grab = actual.sample(actual.grab)
  expect(grab.held).toBeTrue()
  expect(grab.cargo[0]).toBeCloseTo(flight.landing.x, 6)
  expect(grab.cargo[2]).toBeCloseTo(flight.landing.z, 6)
  expect(Math.hypot(grab.cargo[0] - x, grab.cargo[2] - z)).toBeGreaterThan(2)
  const probe = cubeBumpers((t) => {
    const frame = run.impacts!.sample(t)!
    return [...frame.peers, frame.own]
  })
  let gap = Infinity,
    dot = 1
  let prev = printed(actual, 0)
  for (let i = 0; i / 1000 < actual.grab; i++) {
    const t = i / 1000,
      s = actual.sample(t),
      orientation = printed(actual, t)
    const center = new Vector3().fromArray(s.cargo)
    center.y += half
    gap = Math.min(gap, probe(t, center, orientation))
    dot = Math.min(dot, Math.abs(prev.dot(orientation)))
    prev = orientation
  }
  expect(gap).toBeGreaterThan(-0.003)
  expect(dot).toBeGreaterThan(0.9997)
  const packet = structuredClone(
    recording.map((r) => ({ ...r, contact: r.contact && packContact(r.contact) })),
  )
  const restored = restoreRun(
    p,
    packet.map((r) => ({ ...r, contact: r.contact && unpackContact(r.contact) })),
  ).plan
  expect(restored.req.deflection!.data).toEqual(flight.data)
  for (const t of [actual.total, actual.grab, 0.704, 0.32, 0.1, 0.704]) {
    expect(restored.sample(t).cargo).toEqual(actual.sample(t).cargo)
    expect(restored.sample(t).q).toEqual(actual.sample(t).q)
    expect(printed(restored, t)).toEqual(printed(actual, t))
  }
}, 15000)
