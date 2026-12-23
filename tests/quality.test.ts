import { expect, test } from 'bun:test'
import { fit, Governor, guess, qualities, ruledOut, ruleOut } from '../shared/view/quality'

const last = qualities.length - 1
/** Play `seconds` on a display that refreshes at `hz`, where tier i needs cost[i] ms. */
function play(governor: Governor, cost: number[], seconds: number, hz = 60) {
  const visits = [governor.tier]
  const refresh = 1000 / hz
  let noise = 7
  for (let t = 0; t < seconds * 1000;) {
    noise = (noise * 16807) % 2147483647
    const jitter = 1 + 0.06 * (noise / 2147483647 - 0.5)
    // Vsync holds a finished frame until the next refresh.
    const dt = Math.max(1, Math.ceil((cost[governor.tier] * jitter) / refresh - 0.02)) * refresh
    t += dt
    const next = governor.tick(dt)
    if (next !== undefined) visits.push(next)
  }
  return visits
}

test('a fast machine keeps the full picture on common refresh rates', () => {
  for (const hz of [60, 75, 120, 144])
    expect(play(new Governor(0), [5, 4, 3, 2], 60, hz)).toEqual([0])
})

test('a slow machine reaches a smooth setting within a few seconds and stays there', () => {
  for (const [cost, tier] of [
    [[22, 13, 9, 6], 1],
    [[38, 26, 14, 9], 2],
    [[90, 60, 34, 15], 3],
  ] as const) {
    const governor = new Governor(0)
    play(governor, [...cost], 9)
    expect(governor.tier).toBe(tier)
    // At most two looks at the setting above, then it is ruled out.
    expect(play(governor, [...cost], 60).length).toBeLessThanOrEqual(5)
    expect(governor.failed).toBe(tier - 1)
    expect(play(governor, [...cost], 120)).toEqual([tier])
  }
})

test('a short stall does not cost quality', () => {
  const governor = new Governor(0)
  play(governor, [6, 5, 4, 3], 3)
  for (const dt of [900, 120, 80, 60, 45]) expect(governor.tick(dt)).toBeUndefined()
  expect(play(governor, [6, 5, 4, 3], 10)).toEqual([0])
})

test('a fast machine gets its picture back after another program hogs it for a while', () => {
  const governor = new Governor(0)
  play(governor, [6, 5, 4, 3], 5)
  play(governor, [30, 29, 28, 15], 4)
  expect(governor.tier).toBeGreaterThan(0)
  play(governor, [6, 5, 4, 3], 100)
  expect(governor.tier).toBe(0)
  expect(governor.failed).toBe(-1)
})

test('a cautious guess climbs once it proves smooth, and stops trying if it was right', () => {
  const quick = new Governor(2)
  play(quick, [8, 6, 5, 4], 40)
  expect(quick.tier).toBe(0)
  const slow = new Governor(2)
  play(slow, [40, 30, 12, 8], 60)
  expect(slow.tier).toBe(2)
  expect(slow.failed).toBe(1)
  expect(play(slow, [40, 30, 12, 8], 300)).toEqual([2])
})

test('a 50 Hz display or a busy processor does not end on the lowest picture', () => {
  const display = new Governor(0)
  play(display, [5, 4, 3, 2], 30, 50)
  expect(display.tier).toBe(0)
  const processor = new Governor(0)
  play(processor, [30, 30, 30, 30], 30)
  expect(processor.tier).toBe(0)
})

test('a measured frame picks its setting in one step', () => {
  expect(fit(0, 9)).toBe(0)
  expect(fit(0, 24)).toBe(1)
  expect(fit(0, 40)).toBe(2)
  expect(fit(0, 300)).toBe(last)
  expect(fit(last, 300)).toBe(last)
})

test('known integrated and software renderers start low', () => {
  expect(guess('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))')).toBe(last)
  expect(guess('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0)')).toBe(2)
  expect(guess('Mali-G72')).toBe(2)
  expect(guess('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0)')).toBe(1)
  expect(guess('ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Max, Unspecified Version)')).toBe(0)
  expect(guess('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0)')).toBe(0)
})

test('a ruled out setting expires after a day and broken storage is ignored', () => {
  const store = new Map<string, string>()
  const saved = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
    },
  })
  try {
    ruleOut(-1, 1000)
    expect(ruledOut(1000)).toBe(-1)
    ruleOut(1, 1000)
    expect(ruledOut(2000)).toBe(1)
    expect(ruledOut(1000 + 25 * 3600 * 1000)).toBe(-1)
    store.set('armlab.quality', 'nonsense')
    expect(ruledOut()).toBe(-1)
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: saved })
  }
})
