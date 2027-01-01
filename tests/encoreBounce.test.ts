import { expect, test } from 'bun:test'
import { reach, turn } from '../shared/physics/rigid'
import { NOTE_HEIGHT, WIDTH, X, sides } from '../src/2024/field'
import { note } from '../src/2024/pieces'
import type { Note } from '../src/2024/types'
import { field, tick } from './encoreSetup'

const lowest = (n: Note) => n.y - reach(note, n, [0, -1, 0])

test('a missed Note bounces off the guardrail and comes to rest flat on the carpet', () => {
  for (const side of sides) {
    const { sim, stock } = field()
    // One toward each long rail, at chest height and no faster than a pass.
    const notes = [-1, 1].map((way) =>
      stock.add({
        position: [X(side, 5), 0.45, way < 0 ? 1.2 : WIDTH - 1.2],
        rotation: turn([1, 0, 0], 0.5),
        velocity: [0.6, 0.5, 7 * way],
      }),
    )
    const back = [0, 0]
    for (let t = 0; t < 4; t += tick) {
      sim.step([])
      stock.sync([], t)
      for (const n of notes) {
        expect(lowest(n)).toBeGreaterThan(-0.012)
        expect(n.z).toBeGreaterThan(0)
        expect(n.z).toBeLessThan(WIDTH)
      }
      notes.forEach((n, i) => (back[i] = Math.max(back[i], i ? -n.vz : n.vz)))
    }
    for (const n of notes) {
      expect(n.state).toBe('floor')
      expect(n.asleep).toBeTrue()
      expect(n.y).toBeCloseTo(NOTE_HEIGHT / 2, 2)
    }
    // They came back from the rail instead of sticking to it.
    for (const speed of back) expect(speed).toBeGreaterThan(0.3)
    sim.free()
  }
})

test('a Note that lands on its edge tips over without sinking in', () => {
  const { sim, stock } = field()
  const n = stock.add({
    position: [6.5, 0.9, 1.6],
    rotation: turn([0, 0, 1], 1.2),
    velocity: [-4, 0, 0.3],
  })
  let airborne = 0,
    time = 0
  for (; time < 4 && !n.asleep; time += tick) {
    sim.step([])
    stock.sync([], time)
    expect(lowest(n)).toBeGreaterThan(-0.012)
    if (n.state === 'flight') airborne = time
    expect(Math.hypot(n.vx, n.vy, n.vz)).toBeLessThan(6)
  }
  expect(airborne).toBeGreaterThan(0.3)
  expect(time).toBeLessThan(3)
  expect(n.y).toBeCloseTo(NOTE_HEIGHT / 2, 2)
  sim.free()
})
