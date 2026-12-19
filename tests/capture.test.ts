import { expect, test } from 'bun:test'
import { createCapture, MAX_FEED_ERROR } from '../src/2023/capture'
import { FIELD_MAX_Z } from '../src/2023/fieldLayout'
import { rollerContact } from '../src/2023/intake'
import {
  BUMPER,
  CONE_HEIGHT,
  defaults,
  grip,
  ik,
  plan,
  sourcePoint,
  startingBase,
  type Pose,
} from '../src/2023/motion'

for (const source of ['low', 'high', 'floor'] as const)
  for (const piece of ['cube', 'cone'] as const) {
    test(`${source} ${piece} grips, centers and misses in the intake frame`, () => {
      const c = { ...defaults, piece, source, col: piece === 'cube' ? 1 : 2 }
      const p = plan(c)
      const { grab, intakeStart } = p
      // A second capture trial must see the thrown cube's independent
      // trajectory. The successful plan already lifts it after the bite.
      const flight = p.incoming
      const face = p.sample(intakeStart).face
      const incoming = flight && {
        settled: p.feedStart + flight.duration,
        at(t: number) {
          const free = flight.at(t - p.feedStart)
          return { ...free, cargoYaw: free.cargoYaw + face, face }
        },
      }
      const capture = (offset: number) => createCapture(c, p.sample, grab, offset, incoming)
      const nominal = capture(0)
      expect(nominal.caught).toBeTrue()
      expect(nominal.contact).toBeGreaterThan(intakeStart)
      expect(nominal.contact).toBeLessThan(grab - 0.1)
      const before = p.sample(nominal.contact - 0.0001)
      const bite = p.sample(nominal.contact)
      expect(rollerContact(piece, before.q, before.yaw, before)).toBeUndefined()
      expect(rollerContact(piece, bite.q, bite.yaw, bite)).toBeDefined()
      expect(before.drawForce).toBe(0)
      expect(bite.held).toBeFalse()
      const { yaw, q } = p.sample(grab),
        u = Math.cos(yaw),
        v = Math.sin(yaw)
      const [x, , z] = sourcePoint(c)
      const cross = (point: number[]) => (point[2] - z) * u - (point[0] - x) * v
      for (const sign of [-1, 1]) {
        const offset = sign * 0.2
        const grip = capture(offset)
        expect(grip.caught).toBeTrue()
        expect(cross(grip.at(intakeStart).cargo)).toBeCloseTo(offset, 7)
        expect(cross(grip.at(grip.contact).cargo)).toBeCloseTo(offset, 7)
        let last = Math.abs(offset),
          partial = false
        for (let i = 0; i <= 100; i++) {
          const t = intakeStart + ((grab - intakeStart) * i) / 100
          const s = grip.at(t),
            e = sign * cross(s.cargo)
          expect(e).toBeLessThanOrEqual(last + 1e-7)
          if (e > 0.01 && e < 0.19 && s.insertion > 0 && s.insertion < 1) partial = true
          expect(nominal.at(t).cargo).toEqual(p.sample(t).cargo)
          last = e
        }
        expect(partial).toBeTrue()
        expect(last).toBeCloseTo(0, 7)
        const miss = capture(sign * MAX_FEED_ERROR)
        expect(miss.caught).toBeFalse()
        expect(miss.contact).toBe(Infinity)
        const rest = miss.at(miss.settled)
        expect(miss.at(miss.settled + 10)).toEqual(rest)
        expect(cross(rest.cargo)).toBeCloseTo(sign * MAX_FEED_ERROR, 6)
        const tipped = source === 'low' && piece === 'cone'
        if (tipped) {
          expect(rest.roll).toBeCloseTo(1.826, 3)
          expect(
            rest.cargo[1] + CONE_HEIGHT * Math.cos(rest.roll) - 0.019 * Math.sin(rest.roll),
          ).toBeCloseTo(0, 3)
        } else {
          expect(rest.roll).toBe(0)
          expect(rest.cargo[1]).toBe(0)
        }
        const reach = (rest.cargo[0] - q[3]) * u + (rest.cargo[2] - q[4]) * v
        expect(reach).toBeGreaterThan(BUMPER + (tipped ? CONE_HEIGHT : 0.121))
        if (incoming) {
          // A missed floor catch cannot send the cube down a chute again.
          for (const t of [p.feedStart, p.feedStart + flight!.impact, intakeStart, grab]) {
            const body = miss.at(t)
            const free = incoming.at(t)
            expect(body.insertion).toBe(0)
            expect(body.cargo[0]).toBeCloseTo(free.cargo[0] - sign * MAX_FEED_ERROR * v, 8)
            expect(body.cargo[1]).toBe(free.cargo[1])
            expect(body.cargo[2]).toBeCloseTo(free.cargo[2] + sign * MAX_FEED_ERROR * u, 8)
            expect(body.roll).toBe(free.roll)
          }
          expect(miss.at(intakeStart)).toEqual(rest)
          continue
        }
        if (source === 'floor') {
          expect(miss.at(0)).toEqual(rest)
          expect(miss.at(grab - 0.125)).toEqual(rest)
          continue
        }
        expect(miss.impact).toBeGreaterThan(miss.drop)
        expect(miss.settled).toBeGreaterThan(miss.impact)
        const dt = 0.05
        const y = (t: number) => miss.at(miss.drop + t).cargo[1]
        expect((y(2 * dt) - 2 * y(dt) + y(0)) / dt ** 2).toBeCloseTo(-9.80665, 4)
        const air = miss.at(miss.drop + 0.1)
        let prev = miss.at(intakeStart)
        for (let t = intakeStart + 0.004; t < miss.settled; t += 0.004) {
          const curr = miss.at(t)
          expect(curr.insertion).toBe(0)
          expect(Math.hypot(...curr.cargo.map((w, i) => w - prev.cargo[i]))).toBeLessThan(0.022)
          prev = curr
        }
        expect(miss.at(miss.drop + 0.1)).toEqual(air)
        if (piece === 'cube') expect(miss.at(miss.impact + 0.04).cargo[1]).toBeGreaterThan(0.02)
      }
      // The command still reports full insertion in each of these cases.
      // Neither the wrong pitch nor a short reach can actually hold a piece.
      for (const joint of [2, 3]) {
        const bad = createCapture(
          c,
          (t) => {
            const s = p.sample(t)
            const q = [...s.q] as Pose
            if (joint === 2) q[2] += 24
            else {
              // Move along the heading. Global X is a recoverable
              // transverse error at the low station.
              q[3] -= 0.19 * u
              q[4] -= 0.19 * v
            }
            return { ...s, q }
          },
          grab,
          0,
          incoming,
        )
        expect(bad.caught).toBeFalse()
      }
    })
  }

test('a stationary tool draws a soft cube from one shoulder without a scripted insertion', () => {
  const c = { ...defaults, source: 'floor', piece: 'cube' } as const
  const grab = 0.25
  const q = ik(0.85, grip('cube') + 0.034, 0, -1, 'cube')!
  const sample = () => ({
    q,
    yaw: 0,
    cargo: [0.89, 0, 0.18],
    roll: 0,
    cargoYaw: 0.14,
    insertion: 0,
    held: false,
  })
  const active = createCapture(c, sample, grab, 0)
  expect(active.contact).toBe(0)
  expect(active.at(0).cargo).toEqual(sample().cargo)
  const drawn = active.at(0.06)
  expect(drawn.cargo[1]).toBeGreaterThan(0)
  expect(drawn.cargo[2]).toBeGreaterThan(0)
  expect(drawn.cargo[2]).toBeLessThan(0.18)
  expect(active.at(grab - 1e-6).cargo[2]).toBeCloseTo(0, 6)
  const idle = createCapture(c, sample, grab, 0, false, false)
  expect(idle.caught).toBeFalse()
  expect(idle.at(grab).cargo).toEqual(sample().cargo)
  expect(idle.at(grab).cargoYaw).toBe(0.14)
})

test('a bouncing cube crosses the wrist and would miss at the scheduled grip time', () => {
  const c = { ...defaults, piece: 'cube', toss: true } as const
  const grab = 0.48
  const q = ik(0.85, grip('cube') + 0.034, 0, -1, 'cube')!
  function flight(x: number) {
    return {
      settled: 0.68,
      at(t: number) {
        const bank = 0.17 * Math.cos(8 * t)
        const y = 0.082 * (Math.abs(Math.sin(bank)) + Math.cos(bank) - 1)
        return {
          cargo: [x, y + Math.max(0, 4.903325 * t * (0.24 - t)), 0.33 - 1.36 * t],
          roll: 0,
          cargoYaw: 0.12 - 0.5 * t,
          bank,
          face: Math.PI / 2,
        }
      },
    }
  }
  const crossing = flight(0.85)
  const sample = (t: number) => ({ ...crossing.at(t), q, yaw: 0, insertion: 0, held: false })
  const caught = createCapture(c, sample, grab, 0, crossing)
  expect(caught.caught).toBeTrue()
  const t = caught.contact
  expect(t).toBeGreaterThan(0)
  expect(rollerContact('cube', q, 0, crossing.at(t - 0.0001))).toBeUndefined()
  expect(rollerContact('cube', q, 0, crossing.at(t))).toBeDefined()
  expect(rollerContact('cube', q, 0, crossing.at(grab))).toBeUndefined()
  const shifted: Pose = [q[0], q[1], q[2], 0.05, 0.04]
  expect(caught.at(t, shifted, 0.07).cargo).toEqual(crossing.at(t).cargo)
  expect(caught.at(t).bank).toBe(crossing.at(t).bank)
  expect(caught.at(t).cargo[1]).toBeGreaterThan(0.034)
  const before = caught.at(grab - 1e-6, shifted, 0.07)
  const seated = caught.at(grab, shifted, 0.07)
  for (const i of [0, 1, 2]) expect(before.cargo[i]).toBeCloseTo(seated.cargo[i], 6)
  expect(before.cargoYaw).toBeCloseTo(0.07, 6)
  expect(before.bank).toBeCloseTo(0, 6)
  expect(before.cargo[2]).toBeCloseTo(0.04 + 0.85 * Math.sin(0.07), 6)

  // The same command cannot capture a real trajectory behind the wheels.
  const outside = flight(0.65)
  const miss = createCapture(c, sample, grab, 0, outside)
  expect(miss.caught).toBeFalse()
  expect(miss.settled).toBe(outside.settled)
  for (const time of [0, t, grab, grab + 0.12, t, 1]) {
    const free = outside.at(Math.min(time, outside.settled))
    expect(miss.at(time)).toEqual({ ...free, insertion: 0 })
  }
})

test('both skewed chute misses redirect at the panel and leave room for the bumper', () => {
  const { abs, sin, cos, min, max } = Math
  for (const seed of [3388595317, 1485675228]) {
    const c = { ...defaults, seed }
    const p = plan(c, { mode: 'pickup', ...startingBase(c) })
    const { caught, drop, impact, settled } = p.capture!
    expect(caught).toBeFalse()
    expect(impact).toBeGreaterThan(drop)
    expect(impact).toBeLessThan(settled)
    let panel = Infinity,
      bumper = Infinity
    for (let t = drop; t <= settled + 0.0005; t += 0.0005) {
      const {
        cargo: [x, y, z],
        roll,
        cargoYaw,
        q,
      } = p.sample(t)
      const u = cos(cargoYaw),
        v = sin(cargoYaw)
      for (const edge of [-0.1064, 0.1064]) {
        if (y + edge * sin(roll) <= 0.4826) {
          const corner = z + edge * cos(roll) * v + 0.1064 * abs(u)
          panel = min(panel, FIELD_MAX_Z - corner)
        }
      }
      const tip = CONE_HEIGHT * sin(roll)
      bumper = min(bumper, max(abs(x - q[3] - tip * u), abs(z - q[4] - tip * v)) - BUMPER - 0.019)
    }
    expect(panel).toBeGreaterThan(0)
    expect(panel).toBeLessThan(0.005)
    expect(bumper).toBeGreaterThan(0)
    expect(p.sample(settled).roll).toBeCloseTo(1.826, 3)
  }
})
