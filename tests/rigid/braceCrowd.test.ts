import { expect, test } from 'bun:test'
import { loadPhysics, RigidWorld } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { pieces, radius } from '../../src/2026/fuel'

await loadPhysics()

const fuel = { ...pieces.fuel.spec, drag: 0, magnus: 0, spinDecay: 0 }
const roller: RobotSpec = {
  id: 'idler',
  name: 'Idler',
  team: 0,
  credit: { url: '', terms: '' },
  mass: 50,
  half: 0.3,
  poses: { stow: [] },
  handles: {},
  colliders: [],
  joints: [],
  pockets: [],
  rollers: [
    {
      id: 'wheel',
      link: 'base',
      at: [0.55, 1 - radius - 0.05 + 0.015, 0],
      radius: 0.05,
      width: 0.02,
      wheels: [0],
      axis: [1, 0, 0],
      speed: 1,
      stiffness: 5500,
      friction: 0,
      inward: 1,
    },
  ],
}

for (const backing of ['free', 'wall', 'roller']) {
  test('opposing deep contacts conserve horizontal momentum with backing ' + backing, () => {
    for (const order of [
      [-1, 0, 1],
      [1, 0, -1],
      [0, -1, 1],
    ]) {
      const w = new RigidWorld({
        rate: 120,
        reactions: true,
        pieces: { fuel },
        fixtures:
          backing === 'wall'
            ? [
                {
                  id: 'wall',
                  parts: [
                    {
                      surface: 'slick',
                      shape: { type: 'box', half: [1, 1, 0.05] },
                      at: [0, 1, radius + 0.045],
                    },
                  ],
                },
              ]
            : [],
        surfaces: { slick: { friction: 0, restitution: 0 } },
      })
      try {
        const bot =
          backing === 'roller' ? w.addRobot(roller, { x: -0.55, z: 0, yaw: 0 }, 'stow') : undefined
        for (const side of order)
          w.add('fuel', {
            position: [side * 0.12, 1, 0],
            velocity: [-side * 0.6, 0, backing === 'wall' ? 0.5 : 0],
          })
        let reaction = 0
        const tick = () => {
          w.step()
          for (const { impulse } of bot?.pieceLoads ?? []) reaction += impulse[0]
          const px = w.pieces.reduce((p, b) => p + b.velocity[0] * fuel.mass, 0)
          expect(Math.abs(px + reaction)).toBeLessThan(1e-6)
        }
        tick()
        if (bot) expect(bot.gripping.length).toBeGreaterThan(0)
        if (backing === 'wall')
          expect(
            w.pieces.some((p) => w.contacts(p.id).some((c) => c.other.type === 'fixture')),
          ).toBe(true)
        expect(w.pressurePatches().size).toBe(3)
        const copy = w.fork()
        try {
          tick()
          copy.step()
          expect(w.hash()).toBe(copy.hash())
          // A missing spring also balances momentum. It leaves the outer
          // balls at about 0.1 m/s in the unsupported run.
          if (backing === 'free')
            expect(w.pieces.filter((p) => Math.abs(p.velocity[0]) > 0.25)).toHaveLength(2)
        } finally {
          copy.free()
        }
      } finally {
        w.free()
      }
    }
  })
}

test('three glancing balls cannot gain energy from common horizontal motion', () => {
  for (const rate of [120, 60, 240]) {
    for (const boost of [-2, 2]) {
      const w = new RigidWorld({ rate, pieces: { fuel }, reactions: true })
      try {
        for (const side of [-1, 0, 1])
          w.add('fuel', {
            position: [side * 0.12 * Math.cos(0.4), 2, side * 0.12 * Math.sin(0.4)],
            velocity: [boost - side * 0.6, 0, 0],
          })
        const start = w.energy()
        w.step()
        w.step()
        expect(w.energy()).toBeLessThan(start)
        expect(w.pieces.reduce((s, p) => s + p.velocity[0], 0)).toBeCloseTo(3 * boost, 5)
      } finally {
        w.free()
      }
    }
  }
})
