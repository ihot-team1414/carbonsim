import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { contactMaterial } from '../shared/materials'
import { field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { center } from '../src/2026/measurements'

test('opposing and perpendicular shots meet between ticks, including just above the carpet', () => {
  for (const [speed, common, height, gap, lead = 0] of [
    [7, 0, 2, 0.05],
    [6, 6, radius + 0.025, 0.025],
    [4, 0, radius + 0.01, 0.065],
    // Let the broad phase see them apart before their paths cross.
    [8.5, 0, 2, 0.085, 3],
    [7, 0, 0.14, 0.12, 3],
  ]) {
    const sim = makeSimulation(field, pieces)
    const w = sim.world
    try {
      const [a, b] = [-1, 1].map((side) =>
        w.get(
          w.add('fuel', {
            position: [7 + side * (radius + gap / 2 + speed * lead * w.dt), height, center],
            velocity: [-side * speed, 0, common],
          }),
        )!,
      )
      for (let i = 0; i < lead; i++) w.step()
      const incoming = a.velocity[0]
      const initial = w.energy()
      w.step()
      expect(b.position[0] - a.position[0]).toBeGreaterThan(2 * radius - 0.001)
      expect(a.velocity[0]).toBeCloseTo(-b.velocity[0], 4)
      expect(b.velocity[0] / incoming).toBeCloseTo(pieces.fuel.spec.material.restitution ** 2, 2)
      expect(a.velocity[2]).toBeCloseTo(common, 1)
      expect(w.energy()).toBeLessThan(initial)
      const fork = w.fork()
      try {
        for (let i = 0; i < 5; i++) {
          w.step()
          fork.step()
          expect(fork.hash()).toBe(w.hash())
        }
      } finally {
        fork.free()
      }
    } finally {
      sim.free()
    }
  }
})

test('a glancing shot keeps its line until the edges meet', () => {
  const sim = makeSimulation(field, pieces)
  const w = sim.world
  try {
    const speed = 8.5
    const offset = 0.14
    const run = Math.sqrt((2 * radius) ** 2 - offset ** 2) / 2 + speed * 3.08 * w.dt
    const [a, b] = [-1, 1].map((side) =>
      w.get(
        w.add('fuel', {
          position: [7 + side * run, 2, center + (side * offset) / 2],
          velocity: [-side * speed, 0, 0],
        }),
      )!,
    )
    for (let i = 0; i < 3; i++) {
      w.step()
      expect(w.knocks).toHaveLength(0)
      expect(Math.abs(a.velocity[2])).toBeLessThan(0.001)
    }
    const energy = w.energy()
    w.step()
    expect(a.velocity[0]).toBeGreaterThan(0)
    expect(b.velocity[0]).toBeLessThan(0)
    expect(a.velocity[2]).toBeLessThan(-1)
    expect(b.velocity[2]).toBeCloseTo(-a.velocity[2], 4)
    expect(w.energy()).toBeLessThan(energy)
  } finally {
    sim.free()
  }
})

test('two shots missing by five millimetres pass clear on axis and diagonally', () => {
  for (const angle of [0, Math.PI / 4, -Math.PI / 3]) {
    const sim = makeSimulation(field, pieces)
    const w = sim.world
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const offset = radius + 0.0025
    try {
      const [a, b] = [-1, 1].map((side) =>
        w.get(
          w.add('fuel', {
            position: [
              7 + side * (0.025 * c - offset * s),
              1,
              center + side * (0.025 * s + offset * c),
            ],
            velocity: [-side * 7 * c, 0, -side * 7 * s],
          }),
        )!,
      )
      w.step()
      const dx = a.position[0] - b.position[0]
      const dz = a.position[2] - b.position[2]
      expect(dx * c + dz * s).toBeGreaterThan(0)
      expect(w.knocks).toHaveLength(0)
      for (const {
        velocity: [x, , z],
      } of [a, b]) {
        expect(Math.abs(x * c + z * s)).toBeGreaterThan(6.95)
        expect(Math.abs(z * c - x * s)).toBeLessThan(0.001)
      }
    } finally {
      sim.free()
    }
  }
})

test('common forward motion leaves rolling contacts unchanged', () => {
  function run(sweptBalls: boolean) {
    const sim = makeSimulation({ ...field, sweptBalls }, pieces)
    const w = sim.world
    try {
      for (const [i, speed] of [3.2, 3, 2.8].entries()) {
        w.add('fuel', {
          position: [7 + i * (2 * radius + 0.004), radius, center],
          velocity: [speed, 0, 0],
          spin: [0, 0, -speed / radius],
        })
      }
      return Array.from({ length: 24 }, () => {
        w.step()
        return w.hash()
      })
    } finally {
      sim.free()
    }
  }
  expect(run(true)).toEqual(run(false))
})

test('a lone low shot rebounds from the welded rail at the polycarbonate ratio', () => {
  const sim = makeSimulation(field, pieces)
  const w = sim.world
  try {
    const speed = 8
    const ball = w.get(
      w.add('fuel', {
        position: [7, 0.25, radius + (speed * w.dt) / 2],
        velocity: [0, 0, -speed],
      }),
    )!
    const initial = w.energy()
    for (let i = 0; i < 3; i++) {
      w.step()
      expect(ball.position[2]).toBeGreaterThan(radius - 0.005)
    }
    expect(ball.velocity[2] / speed).toBeCloseTo(
      contactMaterial('fuel', 'polycarbonate').restitution,
      2,
    )
    expect(w.energy()).toBeLessThan(initial)
  } finally {
    sim.free()
  }
})

test('isolated glancing Fuel follows the fine-step rebound, including a hit in the spawn tick', () => {
  // Compare the same instant around 60 ms after impact. The velocity of
  // each centre includes the common motion of the two incoming shots.
  function run(
    rate: number,
    lead: number,
    speed: number,
    offset: number,
    sideSpeed: number,
    height: number,
  ) {
    const sim = makeSimulation({ ...field, rate }, pieces)
    const w = sim.world
    const startX = Math.sqrt((2 * radius) ** 2 - offset ** 2) / 2 + (speed * (lead + 0.63)) / 60
    try {
      const pair = [-1, 1].map((side) =>
        w.get(
          w.add('fuel', {
            position: [7 + side * startX, height, center + (side * offset) / 2],
            velocity: [-side * speed, 0, sideSpeed],
            spin: [0, side * 22 + 6, 0],
          }),
        )!,
      )
      const [a, b] = pair
      const initial = w.energy()
      let knocks = 0
      for (let step = 0; step < ((lead + 4) * rate) / 60; step++) {
        w.step()
        if (rate !== 60 || !w.knocks.length) continue
        knocks += w.knocks.length
        expect(w.knocks[0].fresh).toBe(true)
        const [left] = w.contacts(a.id)
        const [right] = w.contacts(b.id)
        expect(left.other).toEqual({ type: 'piece', id: b.id })
        expect(right.other).toEqual({ type: 'piece', id: a.id })
        expect(right.force).toBeCloseTo(left.force, 4)
        const fork = w.fork()
        try {
          expect(fork.contacts(a.id)).toEqual(w.contacts(a.id))
          fork.step()
          expect(fork.contacts(a.id)).toHaveLength(0)
        } finally {
          fork.free()
        }
      }
      if (rate === 60) expect(knocks).toBe(1)
      expect(w.energy()).toBeLessThan(initial)
      const relative = a.velocity.map((v, k) => v - b.velocity[k])
      const speedOut = Math.hypot(...relative)
      return {
        direction: relative.map((v) => v / speedOut),
        positions: pair.map((ball) => ball.position),
      }
    } finally {
      sim.free()
    }
  }
  for (const [lead, speed, offset, sideSpeed, height] of [
    [0, 7, 0.095, 0, 2],
    [3, 4.5, 0.12, 4.5, 2],
    // The carpet is nearby, but neither trajectory can reach it this tick.
    [0, 7, 0.095, 0, radius + 0.06],
  ]) {
    const full = run(60, lead, speed, offset, sideSpeed, height)
    const fine = run(1920, lead, speed, offset, sideSpeed, height)
    const dot = full.direction.reduce((n, v, k) => n + v * fine.direction[k], 0)
    expect(dot).toBeGreaterThan(Math.cos((5 * Math.PI) / 180))
    for (const [i, p] of full.positions.entries())
      expect(Math.hypot(...p.map((x, k) => x - fine.positions[i][k]))).toBeLessThan(0.025)
  }
})

test('two simultaneous glancing impacts on a third ball keep both contacts', () => {
  const sim = makeSimulation(field, pieces)
  const w = sim.world
  try {
    const middle = w.get(w.add('fuel', { position: [7, 2, center] }))!
    for (const side of [-1, 1])
      w.add('fuel', {
        position: [7 + side * 0.2, 2, center + side * 0.04],
        velocity: [-side * 7, 0, 0],
      })
    const energy = w.energy()
    w.step()
    const hits = w.contacts(middle.id).filter((c) => c.other.type === 'piece')
    expect(hits).toHaveLength(2)
    expect(hits[0].normal[0] * hits[1].normal[0]).toBeLessThan(-0.8)
    expect(w.energy()).toBeLessThan(energy)
  } finally {
    sim.free()
  }
})

test('spin can bend a grazing pair clear or bring the edges into contact', () => {
  // At 7.5 m/s and 40 rad/s, each ball bends about 0.05 mm sideways
  // over the 0.10 m to closest approach. Reverse the spin on both shots.
  for (const turn of [-1, 1]) {
    const sim = makeSimulation(field, pieces)
    const w = sim.world
    try {
      const [a, b] = [-1, 1].map((side) =>
        w.get(
          w.add('fuel', {
            position: [7 + side * 0.1, 2, center + side * (radius - turn * 0.00003)],
            velocity: [-side * 7.5, 0, 0],
            spin: [0, turn * 40, 0],
          }),
        )!,
      )
      w.step()
      const hits = w.contacts(a.id).filter((c) => c.other.type === 'piece' && c.other.id === b.id)
      expect(hits).toHaveLength(turn < 0 ? 1 : 0)
    } finally {
      sim.free()
    }
  }
})

test('an isolated shot spends the remaining fraction of the tick rebounding from the rail', () => {
  const e = contactMaterial('fuel', 'polycarbonate').restitution
  for (const phase of [0.18, 0.5, 0.88]) {
    const sim = makeSimulation(field, pieces)
    const w = sim.world
    try {
      const speed = 8
      const ball = w.get(
        w.add('fuel', {
          position: [7, 0.25, radius + phase * speed * w.dt],
          velocity: [2, 0, -speed],
          spin: [0, 12, 0],
        }),
      )!
      const before = w.energy()
      w.step()
      // Drag changes the ideal rebound distance by less than a millimetre.
      const distance = e * speed * (1 - phase) * w.dt
      expect(Math.abs(ball.position[2] - radius - distance)).toBeLessThan(0.001)
      expect(Math.abs(ball.velocity[0] - radius * ball.spin[1])).toBeLessThan(0.03)
      expect(w.energy()).toBeLessThan(before)
      expect(w.knocks).toHaveLength(1)
      expect(w.knocks[0].other.type).toBe('fixture')
      const [hit] = w.contacts(ball.id)
      expect(hit.at[2]).toBeCloseTo(0, 5)
      expect(hit.normal[2]).toBeCloseTo(-1, 5)
      const fork = w.fork()
      try {
        expect(fork.contacts(ball.id)).toEqual(w.contacts(ball.id))
        w.step()
        fork.step()
        expect(fork.hash()).toBe(w.hash())
        expect(w.knocks).toHaveLength(0)
        expect(w.contacts(ball.id)).toHaveLength(0)
      } finally {
        fork.free()
      }
    } finally {
      sim.free()
    }
  }
})

test('a fast shot alongside the end of a short panel misses its finite face', () => {
  const sim = makeSimulation(
    {
      ...field,
      fixtures: [
        {
          id: 'panel',
          parts: [
            {
              shape: { type: 'box', half: [0.35, 0.25, 0.008] },
              at: [7, 1, 0],
              surface: 'polycarbonate',
            },
          ],
        },
      ],
    },
    pieces,
  )
  const w = sim.world
  try {
    const x = 7 + 0.35 + radius + 0.002
    const ball = w.get(w.add('fuel', { position: [x, 1, 0.12], velocity: [0, 0, -8] }))!
    for (let i = 0; i < 2; i++) {
      w.step()
      expect(w.knocks).toHaveLength(0)
      expect(ball.position[0]).toBeCloseTo(x, 5)
      expect(ball.velocity[2]).toBeLessThan(-7.9)
    }
    expect(ball.position[2]).toBeLessThan(-radius)
  } finally {
    sim.free()
  }
})

test('a falling shot loses energy throughout a short rebound from the side rail', () => {
  const sim = makeSimulation(field, pieces)
  const w = sim.world
  try {
    const speed = 2.7
    const ball = w.get(
      w.add('fuel', {
        position: [7, 0.255, radius + speed * 3.52 * w.dt],
        velocity: [0, 0, -speed],
      }),
    )!
    // The 22 mm rebound stride exceeds ordinary prediction even though
    // the incoming ball travels less than its radius in a tick.
    let knocks = 0
    for (let i = 0; i < 7; i++) {
      const energy = w.energy()
      w.step()
      expect(w.energy()).toBeLessThanOrEqual(energy + 1e-6)
      knocks += w.knocks.length
    }
    expect(knocks).toBe(1)
    expect(ball.velocity[2]).toBeGreaterThan(1.3)
  } finally {
    sim.free()
  }
})
