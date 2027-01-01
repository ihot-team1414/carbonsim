import { expect, test } from 'bun:test'
import { gravity, loadPhysics, RigidWorld } from '../shared/physics/rigid'
import { pieces, radius } from '../src/2026/fuel'
await loadPhysics()

const fuel = {
  ...pieces.fuel.spec,
  magnus: 0,
  drag: 0,
  spinFriction: 0,
  rollingResistance: 0,
  spinDecay: 0,
}

for (const rate of [60, 120, 240]) {
  test(`two free FUEL report the strike only on the tick that exchanges momentum at ${rate} Hz`, () => {
    for (const reverse of [false, true])
      for (const speed of [2.4, 3.6]) {
        const w = new RigidWorld({ rate, pieces: { fuel }, reactions: true, sweptBalls: true })
        try {
          // A stationary neighbour in the broad phase never touches either body.
          const start = [
            [-2 * radius - 0.001, speed, 0],
            [0, 0, 0],
            [0, 0, 0.16],
          ]
          if (reverse) start.reverse()
          const balls = start.map(([x, vx, z]) =>
            w.get(w.add('fuel', { position: [x, 2, z], velocity: [vx, 0, 0] }))!,
          )
          if (reverse) balls.reverse()
          const [a, b, c] = balls
          w.step()
          const force = (id: number, other: number) =>
            w
              .contacts(id)
              .reduce(
                (sum, x) => sum + (x.other.type === 'piece' && x.other.id === other ? x.force : 0),
                0,
              )
          expect(force(a.id, b.id)).toBeGreaterThan(0)
          expect(force(b.id, a.id)).toBeCloseTo(force(a.id, b.id), 5)
          expect(b.velocity[0]).toBeGreaterThan(1)
          expect(a.velocity[0] + b.velocity[0]).toBeCloseTo(speed, 5)
          expect(w.contacts(c.id)).toEqual([])
          const before = balls.map((p) => p.velocity)
          const gap = b.position[0] - a.position[0] - 2 * radius
          w.step()
          expect(b.position[0] - a.position[0] - 2 * radius).toBeGreaterThan(Math.max(gap, 0.001))
          for (const [i, p] of balls.entries()) {
            // All three now move under gravity alone.
            const dv = p.velocity.map((v, k) => v - before[i][k] + (k === 1 ? gravity / rate : 0))
            expect(Math.hypot(...dv)).toBeLessThan(0.00001)
          }
          expect([force(a.id, b.id), force(b.id, a.id)]).toEqual([0, 0])
          expect(w.contacts(c.id)).toEqual([])
        } finally {
          w.free()
        }
      }
  })
  test(`FUEL under steady pressure continue reporting their load at ${rate} Hz`, () => {
    const w = new RigidWorld({
      rate,
      pieces: { fuel },
      reactions: true,
      sweptBalls: true,
      fixtures: [
        { id: 'floor', parts: [{ shape: { type: 'box', half: [2, 0.05, 2] }, at: [0, -0.05, 0] }] },
      ],
    })
    try {
      const a = w.add('fuel', { position: [0, radius, 0] }),
        b = w.add('fuel', { position: [0, 3 * radius, 0] })
      for (let i = 0; i < rate / 4; i++) w.step()
      for (let i = 0; i < 5; i++) {
        w.step()
        for (const [id, other] of [
          [a, b],
          [b, a],
        ]) {
          const load = w
            .contacts(id)
            .filter((c) => c.other.type === 'piece' && c.other.id === other)
            .reduce((n, c) => n + c.force, 0)
          expect(load).toBeGreaterThan(0.8 * gravity * fuel.mass)
          expect(load).toBeLessThan(1.2 * gravity * fuel.mass)
        }
      }
    } finally {
      w.free()
    }
  })
}
