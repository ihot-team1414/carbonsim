import { expect, test } from 'bun:test'
import { Scene, Mesh } from 'three'
import { observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { defaults, plan } from '../src/2023/motion'
import { forecast, horizon, framePeriod, Perception, type Track } from '../src/2023/perception'
import { Predictions } from '../src/2023/renderer/predictions'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { switchField } from '../src/2023/switching'
import { slice } from '../src/2023/physics'

const p = plan(
  { ...defaults, seed: 1414, row: 0, section: 1, col: 2 },
  { mode: 'score', x: -8.4, z: 2.13, yaw: 0 },
)
const peer = (t: number) => [{ x: -6.15, z: 0.8 - 0.72 * t, yaw: t, vx: 16, vz: 30 }]

test('scrubbing reconstructs the pilot camera at decision time, including history before the first frame', () => {
  let data!: ContactData
  const run = observedDrive(p, peer, 0, true, (d) => (data = d))!
  const copy = restoreContact(p, unpackContact(structuredClone(packContact(data))))
  const vision = new Perception(p.c.seed)
  for (let i = 14; i > 0; i--) {
    const t = -i * framePeriod
    const { q, yaw } = p.sample(0)
    vision.record(t, { own: { x: q[3], z: q[4], yaw }, peers: peer(t) })
  }
  const snapshots = []
  for (let i = 0; i < data.frames.length; i++) {
    const time = i * slice
    if (i % 6 === 0) snapshots.push(vision.snapshot(time))
    vision.record(time, data.frames[i])
  }
  expect(snapshots[0].tracks[0].vz).toBeLessThan(-0.4)
  for (const s of snapshots.reverse()) {
    for (const v of [run.plan, copy.plan]) {
      const display = v.estimateAt!(s.time + 0.073)!
      expect(display.time).toBe(s.time)
      expect(display.tracks).toEqual(s.tracks)
      expect(display.predict(s.time + horizon)).toEqual(s.predict(s.time + horizon))
      expect(display.predict(s.time + horizon)).toHaveLength(s.tracks.length)
    }
  }
})

test('a future turn is hidden from the overlay and a new recording has to acquire its own tracks', () => {
  let closed = false
  const after = (t: number) => {
    if (closed) throw Error('read recording after replay was built')
    return peer(t < 0.4 ? t : 0.8 - t)
  }
  const a = observedDrive(p, peer)!,
    b = observedDrive(p, after)!
  closed = true
  const snapshot = (r: typeof a, t: number) => r.plan.estimateAt!(t)!.tracks
  expect(snapshot(a, 0.499)).toEqual(snapshot(b, 0.499))
  expect(snapshot(a, 0.85)).not.toEqual(snapshot(b, 0.85))
  expect(snapshot(a, 0.499)).toEqual(snapshot(b, 0.499))
  const rebased = switchField(a.plan, 0.45, peer, true, false, a)
  expect(rebased.plan.estimateAt!(0.44)!.tracks).toEqual(snapshot(a, 0.44))
  expect(rebased.plan.estimateAt!(0.5)!.tracks).toEqual([])
  expect(rebased.plan.estimateAt!(0.7)!.tracks).toHaveLength(1)
})

test('one terrain-following mesh draws visible predictions and forgets lost tracks', () => {
  const scene = new Scene()
  const layer = new Predictions(scene, [{ alliance: 'red' }, { alliance: 'blue' }])
  const mesh = scene.children[0] as Mesh
  const moving: Track = {
    x: -6,
    z: 2,
    yaw: 1,
    omega: 0.4,
    vx: 1,
    vz: 0,
    seen: -0.1,
    uncertainty: 0.04,
    index: 1,
  }
  const still = { ...moving, index: 0, x: -4, vx: 0 }
  const show = (tracks: Track[]) =>
    layer.show({ tracks, time: 0, predict: forecast(tracks) }, [0, 0])
  show([moving, still])
  expect(scene.children).toHaveLength(1)
  expect(mesh.visible).toBeTrue()
  const geometry = mesh.geometry,
    all = geometry.drawRange.count
  // One filled quad per forecast interval. No borders or footprint boxes.
  expect(all).toBe(24 * 6)
  expect(all).toBeLessThanOrEqual(geometry.attributes.position.count)
  const ink = geometry.attributes.color
  expect(ink.getZ(0)).toBeGreaterThan(ink.getX(0))
  for (let i = 0; i < all; i += 6) {
    expect(ink.getW(i)).toBe(ink.getW(i + 1))
    expect(ink.getW(i + 2)).toBe(ink.getW(i + 4))
  }
  const at = geometry.attributes.position
  const points = Array.from({ length: all }, (_, i) => i)
  const lead = points.filter((i) => at.getX(i) > moving.x + 1)
  expect(lead.length).toBeGreaterThan(0)
  expect(lead.some((i) => ink.getW(i) === 0)).toBeTrue()
  expect(points.some((i) => at.getZ(i) > moving.z + 0.4)).toBeTrue()
  expect(points.some((i) => at.getZ(i) < moving.z - 0.4)).toBeTrue()
  show([{ ...moving, x: -0.94, z: 0 }])
  expect(at.getY(0)).toBeGreaterThan(0.1)
  show([still])
  expect(geometry.drawRange.count).toBe(0)
  expect(mesh.visible).toBeFalse()
  show([moving])
  expect(geometry.drawRange.count).toBe(all)
  expect(mesh.visible).toBeTrue()
  show([{ ...still, vx: -1 }])
  expect(ink.getX(0)).toBeGreaterThan(ink.getZ(0))
  show([])
  expect(mesh.visible).toBeFalse()
  layer.show(undefined, [])
  expect(mesh.visible).toBeFalse()
})

test('display smoothing bridges camera ticks, respects seeks and never sees a future turn', () => {
  const a = observedDrive(p, peer)!.plan
  const b = observedDrive(p, (t) => peer(t < 0.4 ? t : 0.8 - t))!.plan
  const tip = (plan: typeof a, t: number, smooth = true) => {
    const v = plan.estimateAt!(t, smooth)!
    return v.predict(v.time + horizon)[0]
  }
  const gap = (t: number, smooth: boolean) => {
    const before = tip(a, t - 1e-7, smooth)
    const after = tip(a, t + 1e-7, smooth)
    return Math.hypot(before.x - after.x, before.z - after.z)
  }
  const expected = tip(b, 0.499)
  expect(expected).toEqual(tip(a, 0.499))
  expect(tip(b, 0.9)).not.toEqual(tip(a, 0.9))
  expect(tip(b, 0.499)).toEqual(expected)
  let raw = 0
  for (let i = 1; i < 10; i++) {
    raw += gap(i / 10, false)
    expect(gap(i / 10, true)).toBeLessThan(0.0001)
  }
  expect(raw).toBeGreaterThan(0.4)
  function peak(smooth: boolean) {
    let max = 0
    for (let i = 1; i < 60; i++) {
      const prev = tip(a, (i - 1) / 60, smooth)
      const curr = tip(a, i / 60, smooth)
      max = Math.max(max, Math.hypot(prev.x - curr.x, prev.z - curr.z))
    }
    return max
  }
  expect(peak(true)).toBeLessThan(0.25 * peak(false))
  expect(tip(a, 0.5, false)).toEqual(tip(a, 0.599, false))
  const switched = switchField(a, 0.45, peer, true, false)
  expect(switched.plan.estimateAt!(0.5, true)!.tracks).toEqual([])
})
