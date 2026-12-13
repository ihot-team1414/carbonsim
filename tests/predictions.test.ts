import { expect, test } from 'bun:test'
import { Scene, Mesh } from 'three'
import { observedDrive, restoreContact, type ContactData } from '../src/contacts'
import { defaults, plan } from '../src/motion'
import { forecast, horizon, framePeriod, Perception, type Track } from '../src/perception'
import { Predictions } from '../src/predictions'
import { packContact, unpackContact } from '../src/trafficWorker'
import { switchField } from '../src/switching'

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
    const time = i * (1 / 180)
    if (i % 18 === 0) snapshots.push(vision.snapshot(time))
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
  const rebased = switchField(a.plan, 0.455, peer, true, false, a)
  expect(rebased.plan.estimateAt!(0.45)!.tracks).toEqual(snapshot(a, 0.45))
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
  expect(Math.max(...geometry.index!.array)).toBeLessThan(geometry.attributes.position.count)
  const ink = geometry.attributes.ink
  expect(ink.getZ(0)).toBeGreaterThan(ink.getX(0))
  const marks = geometry.attributes.mark
  const at = geometry.attributes.position
  // The first cross-section is at the end of the forecast, normal to the velocity.
  const [tip] = forecast([moving])(horizon)
  expect(at.getX(0)).toBeCloseTo(tip.x, 5)
  expect(at.getZ(0)).toBeCloseTo(tip.z - tip.uncertainty!, 5)
  expect(marks.getZ(0)).toBeCloseTo(tip.uncertainty!, 5)
  show([still])
  expect(geometry.drawRange.count).toBeLessThan(all / 2)
  expect(ink.getX(0)).toBeGreaterThan(ink.getZ(0))
  show([])
  expect(mesh.visible).toBeFalse()
  show([moving])
  expect(mesh.visible).toBeTrue()
  layer.show(undefined, [])
  expect(mesh.visible).toBeFalse()
})
