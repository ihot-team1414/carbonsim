import { describe, expect, test } from 'bun:test'
import { coneContact } from '../src/2023/coneContact'

function release(row: number, degrees: number, speed = row === 0 ? 0.45 : 0.65) {
  const roll = (degrees * Math.PI) / 180
  const goalX = [1.009, 0.577, 0.205][row]
  const goalY = [1.166, 0.861, 0.004][row]
  return {
    row,
    goalX,
    goalY,
    rest: row === 2 ? goalY : goalY - 0.221,
    x: goalX,
    y: goalY + (row === 2 ? 0.125 : 0.045) + 0.108 * Math.sin(roll),
    roll,
    vx: speed * Math.sin(roll),
    vy: -speed * Math.cos(roll),
    omega: row === 0 ? -3 : 0,
  }
}

describe('cone after roller separation', () => {
  test('the mass center follows gravity while the rim rotates freely, independent of seek order', () => {
    const input = release(0, 54)
    const trace = coneContact(input)
    const t = 0.05
    const a = trace.at(0)
    const b = trace.at(t)
    expect(a).toMatchObject({ vx: input.vx, vy: input.vy, omega: input.omega })
    expect(b.roll).toBeCloseTo(a.roll + a.omega * t, 10)
    const cx = a.x - 0.09 * Math.sin(a.roll)
    const cy = a.y + 0.09 * Math.cos(a.roll)
    const vx = a.vx - 0.09 * Math.cos(a.roll) * a.omega
    const vy = a.vy - 0.09 * Math.sin(a.roll) * a.omega
    expect(b.x - 0.09 * Math.sin(b.roll)).toBeCloseTo(cx + vx * t, 10)
    expect(b.y + 0.09 * Math.cos(b.roll)).toBeCloseTo(cy + vy * t - (9.80665 * t * t) / 2, 10)
    trace.at(1)
    expect(trace.at(-1)).toEqual(a)
    expect(trace.at(t)).toEqual(b)
    expect(trace.at(0.2435)).toEqual(coneContact(input).at(0.2435))
  })

  test('the low edge catches the cap and changes both linear and angular velocity', () => {
    const input = { ...release(0, 54, 0.65), omega: 0 }
    const trace = coneContact(input)
    const before = trace.at(0.05)
    const after = trace.at(0.14)
    expect(before.omega).toBe(0)
    expect(before.x).toBeGreaterThan(input.goalX + 0.02)
    expect(after.vx).toBeLessThan(0)
    expect(after.omega).toBeLessThan(-1)
    expect(trace.scored).toBe(true)
  })

  test('the pole stays inside the mouth through insertion for the planner angle range', () => {
    for (const [row, lo, hi] of [
      [0, 54, 72],
      [1, 20, 24],
    ]) {
      for (let angle = lo; angle <= hi; angle += 2) {
        const input = release(row, angle)
        const trace = coneContact(input)
        let prev = trace.at(0),
          maxStep = 0,
          overlap = -Infinity
        for (let ms = 1; ms <= trace.duration * 1000; ms++) {
          const p = trace.at(ms / 1000)
          maxStep = Math.max(maxStep, Math.hypot(p.x - prev.x, p.y - prev.y))
          // With the entire rim below the cap, both inside edges must
          // straddle the shaft. Allow a few mm of flexible lip compression.
          const span = 0.073 * Math.cos(p.roll)
          if (p.y + 0.073 * Math.abs(Math.sin(p.roll)) < input.goalY - 0.022) {
            overlap = Math.max(overlap, Math.abs(p.x - input.goalX) + 0.022 - span)
          }
          prev = p
        }
        expect(overlap).toBeLessThan(0.004)
        expect(maxStep).toBeLessThan(0.004)
        expect(trace.impacts).toBeGreaterThan(0)
        expect(trace.scored).toBe(true)
        expect(trace.duration).toBeLessThan(0.68)
        const end = trace.at(trace.duration)
        expect(Math.abs(end.x - input.goalX)).toBeLessThan(0.001)
        expect(Math.abs(end.y - input.rest)).toBeLessThan(0.001)
        expect(Math.abs(end.roll)).toBeLessThan(0.005)
        expect(end).toMatchObject({ vx: 0, vy: 0, omega: 0 })
        expect(trace.at(2)).toEqual(end)
      }
    }
  })

  test('a wide miss falls outside the post without being pulled to the target', () => {
    const input = release(1, 0)
    const trace = coneContact({ ...input, x: input.x + 0.3 })
    expect(trace.scored).toBe(false)
    expect(trace.at(0.3).x).toBeCloseTo(input.x + 0.3, 8)
    expect(trace.at(0.3).y).toBeLessThan(input.rest)
    expect(trace.at(2).y).toBeCloseTo(0, 3)
  })

  test('hybrid releases rock onto the floor and retain their horizontal displacement', () => {
    for (let angle = 0; angle <= 16; angle += 2) {
      const input = release(2, angle)
      const trace = coneContact(input)
      expect(trace.scored).toBe(true)
      expect(trace.duration).toBeLessThan(0.68)
      expect(trace.impacts).toBeGreaterThan(0)
      const end = trace.at(1)
      expect(end.y).toBeCloseTo(input.rest, 4)
      expect(end.roll).toBeCloseTo(0, 4)
      if (angle > 0) expect(end.x).toBeGreaterThan(input.goalX + 0.001)
    }
  })
})
