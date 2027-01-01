import { expect, test } from 'bun:test'
import { nearestRegion } from '../shared/multiplayer/regions'
import { DriverPrediction } from '../src/2023/team/prediction'
import { idle } from '../src/2023/team/controls'
import { Session } from '../src/2023/team/session'
import './teamSetup'

test('regional routing chooses the closest server and handles missing coordinates', () => {
  expect(nearestRegion('37.77', '-122.42')).toBe('sfo1')
  expect(nearestRegion('33.75', '-84.39')).toBe('iad1')
  expect(nearestRegion('51.51', '-0.11')).toBe('fra1')
  expect(nearestRegion('35', '139')).toBe('hnd1')
  expect(nearestRegion(null, null)).toBe('iad1')
  expect(nearestRegion('abc', '5')).toBe('iad1')
})

test('steering moves only my visual pose before the server receives my controls', () => {
  const session = new Session()
  const frame = session.snapshot().frame
  const original = structuredClone(frame)
  const prediction = new DriverPrediction()
  prediction.accept(1, session.game.driverHeading(1), 0)
  prediction.sample(1, 100, idle().drive)
  prediction.sample(2, 115, { ...idle().drive, turn: 1 })
  const visual = prediction.render(frame, 135, 105, 62)
  expect(visual.robots[1].omega).toBeGreaterThan(0.05)
  expect(visual.robots[1].yaw).toBeGreaterThan(frame.robots[1].yaw)
  // A robot on real tyres is never perfectly still, and its last speed carries it on.
  const { x, z, yaw, ...rest } = visual.robots[0]
  const other = original.robots[0]
  expect(rest).toMatchObject({ vx: other.vx, held: other.held, joints: other.joints })
  expect(Math.hypot(x - other.x, z - other.z) + Math.abs(yaw - other.yaw)).toBeLessThan(0.01)
  expect(frame).toEqual(original)
  prediction.accept(1, 0, 2)
  expect(prediction.render(frame, 410, 105, 120)).toBe(frame)
  prediction.accept(-1, 0, 0)
  expect(prediction.render(frame, 420, 416, 75).robots[1].omega).toBe(frame.robots[1].omega)
})

test('prediction is bounded and gives way to assist and traffic', () => {
  const frame = new Session().snapshot().frame
  const prediction = new DriverPrediction()
  prediction.accept(1, 0, 0)
  prediction.sample(1, 0, { ...idle().drive, turn: 1 })
  const visual = prediction.render(frame, 185, 170, 5000)
  expect(visual.robots[1].yaw - frame.robots[1].yaw).toBeLessThan(1.8)
  prediction.sample(2, 190, { ...idle().drive, turn: 1, align: true })
  expect(prediction.render(frame, 210, 205, 45).robots[1].omega).toBe(frame.robots[1].omega)
  frame.robots[0] = { ...frame.robots[1], x: frame.robots[1].x + 0.9 }
  prediction.sample(3, 212, { ...idle().drive, turn: 1 })
  expect(prediction.render(frame, 235, 216, 45).robots[1].omega).toBe(frame.robots[1].omega)
})

test('loose pieces move on between updates, held and resting ones do not', () => {
  const session = new Session()
  const first = session.snapshot().frame
  const [resting, moving] = first.pieces.filter((p) => p.by === undefined)
  const held = first.pieces.find((p) => p.by !== undefined)!
  const shift = (p: typeof resting, x: number) => ({
    ...p,
    at: [p.at[0] + x, p.at[1], p.at[2]] as const,
  })
  const next = {
    ...first,
    time: first.time + 1 / 30,
    pieces: first.pieces.map((p) => (p === moving || p === held ? shift(p, 0.1) : p)),
  }
  const prediction = new DriverPrediction()
  prediction.render(first, 100, 100, 40)
  const drawn = prediction.render(next, 155, 135, 40).pieces
  const at = (id: number) => drawn.find((p) => p.id === id)!.at
  // 3 m/s for 20 ms.
  expect(at(moving.id)[0]).toBeCloseTo(moving.at[0] + 0.1 + 0.06, 3)
  expect(at(resting.id)).toBe(resting.at)
  expect(at(held.id)[0]).toBeCloseTo(held.at[0] + 0.1, 6)
})
