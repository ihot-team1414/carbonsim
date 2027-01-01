import { expect, test } from 'bun:test'
import { RigidWorld, turn } from '../../shared/physics/rigid'
import { pieces, coralInner } from '../../src/2025/pieces'

test('an open pipe hanging from a horizontal pin reports the load on its bore', () => {
  const sideways = turn([1, 0, 0], Math.PI / 2)
  const world = new RigidWorld({
    pieces: { coral: pieces.coral.spec },
    fixtures: [
      {
        id: 'branch',
        parts: [
          {
            pin: true,
            rotation: sideways,
            shape: { type: 'cylinder', radius: 0.021, halfHeight: 0.48 },
          },
        ],
      },
    ],
  })
  try {
    const id = world.add('coral', { rotation: sideways })
    let load = 0
    for (let i = 0; i < Math.round(world.rate * 0.5); i++) {
      world.step()
      if (i < world.rate * 0.25) continue
      for (const { other, at, force } of world.contacts(id)) {
        expect(other).toEqual({ type: 'fixture', id: 'branch' })
        expect(Math.hypot(at[0], at[1] - world.get(id)!.position[1])).toBeLessThan(
          coralInner + 0.005,
        )
        load += force
      }
    }
    const weight = pieces.coral.spec.mass * 9.81
    const mean = load / (world.rate * 0.25)
    expect(mean).toBeGreaterThan(weight * 0.85)
    expect(mean).toBeLessThan(weight * 1.2)
  } finally {
    world.free()
  }
})
