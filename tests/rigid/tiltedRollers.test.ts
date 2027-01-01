import { expect, test } from 'bun:test'
import { loadPhysics, RigidWorld, samplePiece, type Fixture } from '../../shared/physics/rigid'
import { pieces } from '../../src/2025/pieces'

await loadPhysics()

// The normals (-.6,-.8,0) and (.8,.6,0) both clear along (-1,1,0).
// They can resist that escape only if 1.4 * friction reaches 0.2.
function press(friction: number, signs: number[], rate = 120, halfHeight = 0.1) {
  const y = 0.5,
    r = 0.4191 / 2,
    size = 16.5 / 16.25,
    mass = 1.032 / 1.012
  const a = samplePiece(pieces.algae.spec, 'a', 1, {
    seed: 1,
    profiles: { a: { size: [size, size], mass: [mass, mass] } },
  })
  const ball = { ...a, drag: 0, magnus: 0, spinDecay: 0, rollingResistance: 0, spinFriction: 0 }
  function wall(sign: number): Fixture {
    const t = (sign * Math.PI) / 4,
      d = r + 0.013
    return {
      id: String(sign),
      at: [d * Math.cos(t), y, d * Math.sin(t)],
      rotation: [0, -Math.sin(t / 2), 0, Math.cos(t / 2)],
      parts: [
        {
          at: [0, 0, 0],
          surface: 'smooth',
          shape: { type: 'box', half: [0.012, halfHeight, 0.13] },
        },
      ],
    }
  }
  const w = new RigidWorld({
    rate,
    reactions: true,
    fixtures: [wall(-1), wall(1)],
    pieces: { ball },
    surfaces: { smooth: { friction: 0, restitution: 0 } },
  })
  function target(sign: number, t: number) {
    const ramp = (s: number) => Math.min(1, Math.max(0, s / 0.12))
    const f = ramp(t) - ramp(t - 0.25)
    const d = 0.055 + (r - 0.002) * (1 - f) + (f * 11.875 * 0.0254) / 2
    return {
      x: sign * (1.4 + d * (sign > 0 ? 0.8 : 0.6)),
      y: sign * d * (sign > 0 ? 0.6 : 0.8),
      z: 0,
      yaw: 0,
    }
  }
  try {
    const id = w.add('ball', { position: [0, y, 0], velocity: [0.2, 0, 0] })
    for (const sign of signs)
      w.addRobot(
        {
          id: 'cart',
          name: 'Cart',
          team: 0,
          credit: { url: '', terms: '' },
          mass: 50,
          half: 0.3,
          joints: [],
          colliders: [],
          poses: { stow: [] },
          pockets: [],
          handles: {},
          rollers: [
            {
              id: 'rim',
              link: 'base',
              at: [-sign * 1.4, y, 0],
              axis: [0, 0, 1],
              width: 0.035,
              wheels: [0],
              radius: 0.055,
              stiffness: 3200,
              friction,
              inward: sign > 0 ? 1 : -1,
              speed: 1.8,
              pull: 55,
            },
          ],
        },
        target(sign, 0),
        'stow',
      )
    let pressed = false,
      rise = 0,
      pressure = 0,
      peak = 0,
      edge = 0,
      hardOnExit = 0
    for (let n = 1; n <= rate * 0.45; n++) {
      w.robots.forEach((bot, i) => {
        bot.drive(target(signs[i], n / rate))
        bot.spin({ rim: 1 })
      })
      w.step()
      const wall = w.contacts(id)
      if (wall.some((c) => c.force > 1) && w.robots.every((b) => b.gripping.length)) pressed = true
      for (const c of wall) {
        peak = Math.max(peak, c.force)
        if (!c.plate) {
          if (edge > 0) hardOnExit = Math.max(hardOnExit, c.force)
          continue
        }
        pressure = Math.max(pressure, c.force)
        if (Math.abs(c.normal[1]) > 0.02) edge = Math.max(edge, c.force)
      }
      rise = Math.max(rise, w.get(id)!.position[1] - y)
    }
    expect(pressed).toBeTrue()
    return { pressure, rise, peak, edge, hardOnExit }
  } finally {
    w.free()
  }
}
test('powered slanted treads must have enough friction to close the escape path', () => {
  for (const signs of [
    [-1, 1],
    [1, -1],
  ]) {
    const loose = press(0.1, signs)
    expect(loose.pressure).toBe(0)
    expect(loose.rise).toBeGreaterThan(0.12)
    expect(press(0.2, signs).pressure).toBeGreaterThan(50)
  }
})

test('an indented wall unloads through its lower edge without a second hard impact', () => {
  const coarse = press(0.8, [-1, 1], 120)
  const fine = press(0.8, [-1, 1], 480)
  for (const r of [coarse, fine]) {
    expect(r.edge).toBeGreaterThan(50)
    expect(r.peak).toBe(r.pressure)
  }
  expect(Math.abs(coarse.peak - fine.peak)).toBeLessThan(5)
})

test('a short wall keeps its dent when the lower edge turns far in one step', () => {
  const first = press(0.8, [-1, 1], 60, 0.04)
  const reverse = press(0.8, [1, -1], 60, 0.04)
  for (const short of [first, reverse]) {
    expect(short.edge).toBeGreaterThan(50)
    expect(short.hardOnExit).toBeLessThan(5)
  }
  expect(reverse.peak).toBeCloseTo(first.peak, 3)
})
