import { expect, test } from 'bun:test'
import { makeSimulation, type Alliance } from '../shared/game'
import { loadPhysics } from '../shared/physics/rigid'
import { Balance } from '../src/2018/balance'
import { pieces } from '../src/2018/cubes'
import { center, cubeHeight, trayHalfZ } from '../src/2018/dimensions'
import { field } from '../src/2018/field'
import type { BeamId } from '../src/2018/goals'

await loadPhysics()

type Drop = {
  gap: number
  seconds: number
  side?: Alliance
  radial?: number
  inward?: number
  x?: number
}

// Use the actual tray, rim and crate. Start each trace at the first solved
// contact, with travel measured at the outside edge as in the match footage.
function trial(id: BeamId, rate: number, drops: Drop[], mass?: number) {
  const variation =
    mass === undefined
      ? undefined
      : {
          seed: 18,
          profiles: { powerCube: { mass: [mass, mass] as const } },
        }
  const sim = makeSimulation({ ...field, rate, variation }, pieces)
  const { world } = sim
  const balance = new Balance(id, 1)
  const { x, y, radius, travel } = balance.beam
  try {
    const traces = drops.map(
      ({ gap, seconds, side = 'blue', radial = 0, inward = 0, x: dx = 0 }) => {
        const r = radius - trayHalfZ + radial
        const sign = side === 'blue' ? 1 : -1
        const cube = world.add('powerCube', {
          position: [x + dx, balance.height(side, r) + cubeHeight / 2 + gap, center + sign * r],
          velocity: [0, 0, -sign * inward],
        })
        const trace: number[] = []
        for (let tick = 0; tick < seconds * rate; tick++) {
          sim.step([])
          balance.read(world)
          balance.judge(world.time)
          if (
            !trace.length &&
            !world
              .contacts(cube)
              .some(({ other, force }) => other.type === 'fixture' && other.id === id && force > 0)
          )
            continue
          trace.push((y - balance.height('blue')) / travel)
        }
        expect(trace.length).toBeGreaterThan(0)
        return trace
      },
    )
    expect(world.fixturePose(id)).toEqual(balance.pose)
    return { traces, count: balance.supported.size, owner: balance.owner }
  } finally {
    sim.free()
  }
}

const low = (q: number) => q >= 0.99999

test('one scale cube makes two diminishing returns at Silicon Valley Q12 timing', () => {
  // The film shows inward motion. Release speed and gap are trial inputs.
  for (const rate of [60, 120, 240]) {
    const {
      traces: [q],
      count,
      owner,
    } = trial('scale', rate, [{ gap: 0.15, inward: 0.6, seconds: 6 }])
    const first = q.findIndex(low)
    // The arm leans into its rubber stop for a few ticks before it leaves.
    const lands = (v: number, i: number) => low(v) && !low(q[i - 1])
    const second = q.findIndex((v, i) => i > first && lands(v, i))
    const third = q.findIndex((v, i) => i > second && lands(v, i))
    expect(Math.abs(q.findIndex((v) => v >= 0.5) / rate - 0.8)).toBeLessThan(0.1)
    expect(Math.abs(first / rate - 1.35)).toBeLessThan(0.08)
    expect(Math.abs((second - first) / rate - 2.3)).toBeLessThan(0.12)
    expect(Math.abs((third - second) / rate - 1.86)).toBeLessThan(0.2)
    const firstReturn = 1 - Math.min(...q.slice(first, second))
    const secondReturn = 1 - Math.min(...q.slice(second, third))
    expect(Math.abs(firstReturn - 0.47)).toBeLessThan(0.06)
    expect(Math.abs(secondReturn - 0.25)).toBeLessThan(0.06)
    expect(count).toBe(1)
    expect(owner).toBe('blue')
  }
})

test('a switch has a short rebound, then a nearly balanced load can swing through level', () => {
  const {
    traces: [first, second],
    count,
    owner,
  } = trial('blue', 120, [
    { gap: 0.32, radial: 0.1, seconds: 3 },
    { gap: 0.32, side: 'red', seconds: 3 },
  ])
  const stop = first.findIndex(low)
  expect(Math.abs(stop / 120 - 0.68)).toBeLessThan(0.08)
  const rebound = 1 - Math.min(...first.slice(stop))
  expect(rebound).toBeGreaterThan(0.04)
  expect(rebound).toBeLessThan(0.16)
  expect(first.at(-1)).toBeCloseTo(1, 3)
  expect(Math.abs(second.findIndex((q) => q <= 0) / 120 - 1.6)).toBeLessThan(0.3)
  expect(count).toBe(2)
  expect(owner).toBeUndefined()
  const gentle = trial('blue', 120, [{ gap: 0.002, radial: -0.22, seconds: 2 }])
  expect(Math.abs(gentle.traces[0].findIndex(low) / 120 - 1.1)).toBeLessThan(0.13)
})

test('the sampled cube mass affects the impact and continuing load reproducibly', () => {
  const drop = [{ gap: 0.15, seconds: 2 }]
  const [min, max] = pieces.powerCube.tolerance.mass
  const light = trial('scale', 120, drop, min).traces[0]
  const heavy = trial('scale', 120, drop, max).traces[0]
  expect(heavy[1]).toBeGreaterThan(0)
  expect(heavy[1] / light[1]).toBeCloseTo(max / min, 2)
  expect(heavy[120] / light[120]).toBeCloseTo(max / min, 2)
  expect(heavy.findIndex(low)).toBeLessThan(light.findIndex(low))
  expect(trial('scale', 120, drop, max).traces[0]).toEqual(heavy)
})

test('a rim strike transfers momentum without leaving weight on the scale', () => {
  const {
    traces: [q],
    count,
    owner,
  } = trial('scale', 120, [{ gap: 0.25, x: 0.7, seconds: 6 }])
  expect(Math.max(...q)).toBeGreaterThan(0.1)
  expect(Math.max(...q)).toBeLessThan(1 / 3)
  expect(q.at(-1)).toBeLessThan(0)
  expect(count).toBe(0)
  expect(owner).toBeUndefined()
})
