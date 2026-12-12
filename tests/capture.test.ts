import { expect, test } from 'bun:test'
import { createCapture, MAX_FEED_ERROR } from '../src/capture'
import { BUMPER, CONE_HEIGHT, defaults, plan, sourcePoint, type Pose } from '../src/motion'

for (const source of ['low', 'high', 'floor'] as const)
  for (const piece of ['cube', 'cone'] as const) {
    test(`${source} ${piece} grips, centers and misses in the intake frame`, () => {
      const c = { ...defaults, piece, source, col: piece === 'cube' ? 1 : 2 }
      const p = plan(c)
      const { grab, intakeStart } = p
      const capture = (offset: number) => createCapture(c, p.sample, grab, offset)
      const nominal = capture(0)
      expect(nominal.caught).toBeTrue()
      const { yaw, q } = p.sample(grab),
        u = Math.cos(yaw),
        v = Math.sin(yaw)
      const [x, , z] = sourcePoint(c)
      const cross = (point: number[]) => (point[2] - z) * u - (point[0] - x) * v
      for (const sign of [-1, 1]) {
        const offset = sign * 0.12
        const grip = capture(offset)
        expect(grip.caught).toBeTrue()
        expect(cross(grip.at(intakeStart).cargo)).toBeCloseTo(offset, 7)
        let last = 0.12,
          partial = false
        for (let i = 0; i <= 100; i++) {
          const t = intakeStart + ((grab - intakeStart) * i) / 100
          const s = grip.at(t),
            e = sign * cross(s.cargo)
          expect(e).toBeLessThanOrEqual(last + 1e-7)
          if (e > 0.01 && e < 0.11 && s.insertion > 0 && s.insertion < 1) partial = true
          expect(nominal.at(t).cargo).toEqual(p.sample(t).cargo)
          last = e
        }
        expect(partial).toBeTrue()
        expect(last).toBeCloseTo(0, 7)
        const miss = capture(sign * MAX_FEED_ERROR)
        expect(miss.caught).toBeFalse()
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
            q[joint] += joint === 2 ? 24 : 0.19
            return { ...s, q }
          },
          grab,
          0,
        )
        expect(bad.caught).toBeFalse()
      }
    })
  }
