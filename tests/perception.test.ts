import { expect, test } from 'bun:test'
import { clearance, trafficRisk } from '../src/2023/avoidance'
import { forecast, horizon, latency, Perception } from '../src/2023/perception'

const own = { x: -6, z: 2, yaw: 0 }
const peer = (t: number) => ({ x: -4, z: 2 + 2 * t, yaw: 0 })
const scene = (t: number) => ({ own, peers: [peer(t)] })

test('a parked pose needs sustained recent observations and expires on movement or occlusion', () => {
  const read = (t: number) => ({
    own,
    peers: [{ x: -4, z: 2, yaw: t < -0.3 ? -Math.PI + 0.01 : Math.PI - 0.01 }],
  })
  const camera = new Perception(1414)
  const parked = camera.snapshot(0, read).tracks[0].stationary!
  expect(parked.x).toBeCloseTo(-4, 1)
  expect(parked.z).toBeCloseTo(2, 1)
  expect(Math.cos(parked.yaw)).toBeLessThan(-0.99)
  const occluded = camera.snapshot(0.2, () => ({ own, peers: [] })).tracks
  expect(occluded).toHaveLength(1)
  expect(occluded[0].stationary).toBeUndefined()
  expect(camera.snapshot(0.5, () => ({ own, peers: [] })).tracks).toHaveLength(0)
  const moving = new Perception(1414)
  moving.snapshot(0, read)
  expect(
    moving.snapshot(0.2, (t) => ({
      own,
      peers: [{ ...read(t).peers[0], x: -4 + Math.max(0, t) * 3 }],
    })).tracks[0].stationary,
  ).toBeUndefined()
  const live = new Perception(1414)
  for (let i = 0; i < 7; i++) live.record(i / 20, read(0))
  expect(live.snapshot(0.3 + latency).tracks[0].stationary).toBeUndefined()
})

test('a frozen traffic prediction cannot read ahead, even for an optimizer querying a later lap', () => {
  const frames: number[] = []
  const measured = new Perception(1414).snapshot(0, (t) => {
    frames.push(t)
    return scene(t)
  })
  expect(Math.max(...frames)).toBeLessThanOrEqual(-latency)
  expect(frames.length).toBeGreaterThan(4)
  const n = frames.length
  for (let i = 0; i < 500; i++) measured.predict(i / 100)
  expect(frames.length).toBe(n)
  expect(measured.predict(horizon + 0.01)).toEqual([])
  const now = measured.tracks[0]
  expect(now.x).not.toBe(-4)
  expect(now.z).toBeCloseTo(2, 0)
  expect(Math.abs(now.vx)).toBeLessThan(0.35)
  expect(now.vz).toBeCloseTo(2, 0)
  expect(measured.predict(0.5)[0].z).toBeCloseTo(3, 0)
})

test('identical pose histories produce identical decisions until the turn has been seen', () => {
  const a = new Perception(42),
    b = new Perception(42)
  const reverse = (t: number) => scene(t <= 0 ? t : -t)
  for (const time of [-0.2, 0, 0.08, 0.12]) {
    const first = a.snapshot(time, scene)
    const second = b.snapshot(time, reverse)
    expect(first.tracks).toEqual(second.tracks)
    expect(first.predict(time + 0.9)).toEqual(second.predict(time + 0.9))
  }
  expect(a.snapshot(0.5, scene).tracks[0].vz).toBeGreaterThan(1.5)
  expect(b.snapshot(0.5, reverse).tracks[0].vz).toBeLessThan(-1.5)
  expect(b.snapshot(-0.2, reverse).tracks).toEqual(a.snapshot(-0.2, scene).tracks)
})

test('a sideways pass uses only camera positions and unwraps yaw through ±π', () => {
  const read = (t: number) => ({
    own,
    peers: [
      {
        ...peer(t),
        yaw: Math.atan2(Math.sin(Math.PI + 2 * (t + 0.3)), Math.cos(Math.PI + 2 * (t + 0.3))),
        get vx(): number {
          throw Error('true vx was accessed')
        },
        get vz(): number {
          throw Error('true vz was accessed')
        },
      },
    ],
  })
  const { tracks } = new Perception(71).snapshot(0, read)
  expect(tracks[0].omega).toBeCloseTo(2, 0)
  expect(tracks[0].vz).toBeGreaterThan(1.6)
  const later = forecast(tracks)(0.8)
  expect(trafficRisk(own, later)).toBeLessThanOrEqual(clearance(own, later[0]))
  expect(later[0].uncertainty!).toBeGreaterThan(tracks[0].uncertainty)
})

test('the camera loses distant and occluded tracks and coasts briefly on a dropout', () => {
  const camera = new Perception(5)
  const view = (time: number) => ({
    own,
    peers: [
      { ...own, x: -4 },
      { ...own, x: -2, z: time < 0 ? 4 : 2 },
      { ...own, x: 2 },
    ],
  })
  expect(camera.snapshot(0, view).tracks.map((t) => t.index)).toEqual([0, 1])
  expect(camera.snapshot(0.2, view).tracks.map((t) => t.index)).toEqual([0, 1])
  expect(camera.snapshot(0.5, view).tracks.map((t) => t.index)).toEqual([0])
  const live = new Perception()
  live.record(0, scene(0))
  expect(live.snapshot(latency - 0.01).tracks).toEqual([])
  expect(live.snapshot(latency).tracks[0].vz).toBe(0)
  for (let i = 1; i <= 10; i++) live.record(i / 20, scene(i / 20))
  expect(live.snapshot(0.5).tracks[0].vz).toBeGreaterThan(1.5)
  expect(live.snapshot(1).tracks).toEqual([])
})
