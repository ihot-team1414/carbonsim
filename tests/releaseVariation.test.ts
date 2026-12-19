import { expect, test } from 'bun:test'
import {
  BUMPER,
  CONE_HEIGHT,
  GRID,
  ROLLER_RADIUS,
  defaults,
  feedLength,
  fk,
  grip,
  laneZ,
  objectRoll,
  plan,
  type Piece,
} from '../src/2023/motion'
import { outfeed, releaseMotion } from '../src/2023/pieceMotion'

function placement(piece: Piece, row: number, gap = 0, seed = 0) {
  const col = piece === 'cube' ? 1 : 2
  return plan(
    { ...defaults, piece, row, col, gap, seed },
    { mode: 'score', x: GRID - BUMPER - gap, z: laneZ(0, col), yaw: 0 },
  )
}

const pieces = ['cone', 'cube'] as const
const span = (values: number[]) => Math.max(...values) - Math.min(...values)

test('calibration and explicit speed trials retain their exact launch, coast and landing', () => {
  for (const piece of pieces) {
    const p = placement(piece, 0)
    const pose = fk(p.place, piece),
      seconds = p.free - p.drop
    const nominal = piece === 'cone' ? 1.08 : 1.18
    expect(p.flight.exitSpeed).toBe(nominal)
    for (const speed of [0, 0.3, nominal, 1.35]) {
      const reference = speed === nominal ? p.flight : releaseMotion(piece, 0, p.goal, pose, speed)
      const trial = releaseMotion(piece, 0, p.goal, pose, speed, 1414)
      expect(trial.exitSpeed).toBe(speed)
      expect(trial.at(0).omega).toBe(0)
      expect(trial.at(0).vy).toBe(-Math.cos(objectRoll(piece, pose.pitch)) * speed)
      for (const t of [0, seconds / 2, seconds, seconds + 0.04, seconds + 0.23, seconds + 2])
        expect(trial.eject(t, seconds)).toEqual(reference.eject(t, seconds))
      expect(trial.scored).toBe(reference.scored)
      if (piece === 'cone' && speed === 0.3) expect(trial.scored).toBeFalse()
    }
  }
  const p = placement('cone', 1)
  const pose = { ...fk(p.place, 'cone'), x: p.goal.x + 0.3 }
  expect(releaseMotion('cone', 1, p.goal, pose, undefined, 1414).scored).toBeFalse()
})

test('a seeded stroke keeps the grip on axis and hands its velocity and spin to free flight', () => {
  for (const piece of pieces)
    for (const row of [0, 1, 2]) {
      const p = placement(piece, row, 0, 1414)
      const pose = fk(p.place, piece),
        roll = objectRoll(piece, pose.pitch)
      const pivot = piece === 'cone' ? CONE_HEIGHT : 0
      const start = p.flight.at(0),
        seconds = p.free - p.drop
      expect(p.flight.eject(0, seconds)).toEqual({
        x: pose.x,
        y: pose.y,
        roll,
        insertion: 1,
        angle: 0,
      })
      expect(start).toMatchObject({
        x: pose.x + outfeed(piece) * Math.sin(roll),
        y: pose.y - outfeed(piece) * Math.cos(roll),
        roll,
      })
      expect(seconds).toBeLessThanOrEqual(piece === 'cone' ? 0.2 : 0.15)
      expect(p.drop - p.phases.find((v) => v.name === 'Deploy')!.end).toBeCloseTo(0.04, 8)
      expect(start.omega).not.toBe(0)
      const replay = releaseMotion(piece, row, p.goal, pose, undefined, 1414)
      for (const t of [2, 0.18, 0, 0.05]) expect(replay.at(t)).toEqual(p.flight.at(t))
      expect(p.sample(p.drop).insertion).toBe(1)
      expect(p.sample(p.free).insertion).toBe(0)
      let previous = 1
      for (let t = p.drop; t < p.free + 0.08; t += 0.003) {
        expect(p.forces(t).roller.usage).toBeLessThan(1)
        if (t >= p.free) continue
        const s = p.sample(t)
        expect(s.insertion).toBeLessThanOrEqual(previous)
        previous = s.insertion
        const along = (1 - s.insertion) * feedLength(piece) - pivot
        expect(s.cargo[0] - pivot * Math.sin(s.roll)).toBeCloseTo(s.f.x + along * Math.sin(roll), 8)
        expect(s.cargo[1] + grip(piece) + pivot * Math.cos(s.roll)).toBeCloseTo(
          s.f.y - along * Math.cos(roll),
          8,
        )
      }
      const dt = 1e-6
      const a = p.flight.eject(seconds - dt, seconds),
        b = p.flight.eject(seconds, seconds)
      const c = p.flight.eject(seconds + dt, seconds)
      expect(b).toMatchObject(start)
      expect((b.x - a.x) / dt).toBeCloseTo(start.vx, 4)
      expect((b.y - a.y) / dt).toBeCloseTo(start.vy, 4)
      expect((b.roll - a.roll) / dt).toBeCloseTo(start.omega, 4)
      // Free flight interpolates the first millisecond of gravity.
      expect((c.x - b.x) / dt).toBeCloseTo(start.vx, 3)
      expect((c.y - b.y) / dt).toBeCloseTo(start.vy, 2)
      expect((c.roll - b.roll) / dt).toBeCloseTo(start.omega, 4)
      const tread = ((b.angle - a.angle) * ROLLER_RADIUS) / dt
      expect(tread).toBeGreaterThan(p.flight.exitSpeed)
      expect(((c.angle - b.angle) * ROLLER_RADIUS) / dt).toBeCloseTo(tread, 4)
    }
})

test('a high cone at six inches of setback keeps the post inside the flexible rim', () => {
  const p = placement('cone', 0, 0.1524)
  const pose = fk(p.place, 'cone')
  // These deliveries exceeded 4 mm compression with the full slip range.
  for (const seed of [48, 89, 995, 1105, 1547]) {
    const flight = releaseMotion('cone', 0, p.goal, pose, undefined, seed)
    let compression = 0
    for (let ms = 1; ms <= flight.duration * 1000; ms++) {
      const { x, y, roll } = flight.at(ms / 1000)
      if (y + 0.073 * Math.abs(Math.sin(roll)) < p.goal.y - 0.022)
        compression = Math.max(compression, Math.abs(x - p.goal.x) + 0.022 - 0.073 * Math.cos(roll))
    }
    expect(compression).toBeLessThan(0.004)
    expect(flight.scored).toBeTrue()
  }
})

test('seeded releases vary at each fixed scoring pose and settle across the bumper gap range', () => {
  for (const piece of pieces)
    for (const row of [0, 1, 2]) {
      for (const gap of [0, 0.0508, 0.1016, 0.1524]) {
        const p = placement(piece, row, gap)
        const pose = fk(p.place, piece)
        const trials = Array.from({ length: 16 }, (_, i) =>
          releaseMotion(piece, row, p.goal, pose, undefined, i + 1),
        )
        for (const flight of trials) {
          expect(flight.impacts).toBeGreaterThan(0)
          expect(flight.scored).toBeTrue()
          expect(flight.duration).toBeLessThan(1)
          expect(flight.at(2)).toMatchObject({ vx: 0, vy: 0, omega: 0 })
        }
        expect(span(trials.map((f) => f.exitSpeed))).toBeGreaterThan(0.01)
        expect(span(trials.map((f) => f.at(0.18).roll))).toBeGreaterThan(0.01)
        if (piece === 'cube') expect(span(trials.map((f) => f.at(2).x))).toBeGreaterThan(0.01)
      }
    }
})
