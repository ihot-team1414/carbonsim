import { expect, test } from 'bun:test'
import { loadPhysics, RigidWorld } from '../shared/physics/rigid'
import { sampleFactors, type PieceVariation } from '../shared/physics/rigid/variation'
import { pieces, radius } from '../src/2022/cargo'
import { field } from '../src/2022/field'
import { inch } from '../src/2022/layout'

await loadPhysics()
const rates = [60, 120, 240]
const carpet = field.fixtures.filter((fixture) => fixture.id === 'carpet')
const stock = { blueCargo: pieces.blueCargo.spec, redCargo: pieces.redCargo.spec }
const fixed = (value: number) => [value, value] as const

// FIRST §5.7 measures from the underside at release and at the first apex.
// Use the season carpet alone so each ball has a clear vertical path.
function drop(rate: number, variation?: PieceVariation, count = 2) {
  const world = new RigidWorld({
    rate,
    fixtures: carpet,
    surfaces: field.surfaces,
    pieces: stock,
    variation,
  })
  try {
    expect(world.rate).toBe(rate)
    const balls = Array.from({ length: count }, (_, i) => {
      const kind = i % 2 ? 'redCargo' : 'blueCargo'
      // A new world assigns IDs starting at 1. Predict only the release offset,
      // then measure clearance using the radius actually installed in the world.
      const { size } = sampleFactors(kind, i + 1, variation)
      const id = world.add(kind, {
        position: [1 + (i % 8) * 0.5, 36 * inch + size * radius, 1 + Math.floor(i / 8) * 0.5],
      })
      const { shape } = world.pieceSpec(id).body[0]
      if (shape.type !== 'ball') throw new Error('Cargo must be a sphere')
      const state = world.get(id)!
      expect(state.position[1] - shape.radius).toBeCloseTo(0.9144, 10)
      return { id, state, radius: shape.radius, hit: false, done: false, peak: 0 }
    })
    for (let tick = 0; tick < rate && !balls.every((b) => b.done); tick++) {
      world.step()
      for (const ball of balls) {
        if (ball.done) continue
        ball.hit ||= world
          .contacts(ball.id)
          .some(({ other }) => other.type === 'fixture' && other.id === 'carpet')
        if (!ball.hit) continue
        ball.peak = Math.max(ball.peak, ball.state.position[1] - ball.radius)
        ball.done = ball.state.velocity[1] <= 0
      }
    }
    expect(balls.every((b) => b.done)).toBeTrue()
    return balls.map((b) => b.peak)
  } finally {
    world.free()
  }
}

test.each(rates)(
  '3 and 4 psi bracket nominal rebound at the size and mass extremes at %i Hz',
  (rate) => {
    const limits = pieces.blueCargo.limits!
    const [low, high] = limits.inflation!
    const [nominal] = drop(rate)
    expect(nominal).toBeWithin(0.68, 0.69)
    function endpoints(fill: number, size: number, mass: number) {
      const profile = { ...limits, inflation: fixed(fill), size: fixed(size), mass: fixed(mass) }
      const profiles = {
        blueCargo: { ...profile, friction: fixed(limits.friction![0]) },
        redCargo: { ...profile, friction: fixed(limits.friction![1]) },
      }
      return drop(rate, { seed: 1414, profiles })
    }
    for (const size of limits.size!) {
      for (const mass of limits.mass!) {
        for (const peak of endpoints(low, size, mass)) expect(peak).toBeWithin(25 * inch, nominal)
        for (const peak of endpoints(high, size, mass)) expect(peak).toBeWithin(nominal, 30 * inch)
      }
    }
  },
)

for (const mode of ['tolerance', 'limits'] as const) {
  test(`seeded Cargo ${mode} drops reproduce the typical rebound at 60, 120 and 240 Hz`, () => {
    const profiles = { blueCargo: pieces.blueCargo[mode]!, redCargo: pieces.redCargo[mode]! }
    const heights: number[] = []
    for (let seed = 0; seed < 16; seed++) {
      const runs = rates.map((rate) => drop(rate, { seed, profiles }, 16))
      for (let i = 0; i < runs[0].length; i++) {
        const specimen = `seed ${seed}, body ${i + 1}`
        const peaks = runs.map((run) => run[i])
        for (const [j, peak] of peaks.entries())
          expect(peak, `${specimen}, ${rates[j]} Hz`).toBeWithin(25 * inch, 30 * inch)
        expect(Math.max(...peaks) - Math.min(...peaks), specimen).toBeLessThan(0.004)
        heights.push(...peaks)
      }
    }
    // The model should still distinguish soft and firm specimens.
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.05)
  })
}
