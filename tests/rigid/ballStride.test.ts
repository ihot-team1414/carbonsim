import { expect, test } from 'bun:test'
import { loadPhysics, RigidWorld, turn, type PieceSpec } from '../../shared/physics/rigid'
import { turnBetween, dot } from '../../shared/physics/rigid/math'
import { field } from '../../src/2026/field'
import { pieces, radius } from '../../src/2026/fuel'
import { deckPoint } from '../../src/2026/counter'

await loadPhysics()
const smooth = { friction: 0, restitution: 0 }
const ball: PieceSpec = {
  ...pieces.fuel.spec,
  material: smooth,
  drag: 0,
  magnus: 0,
  spinDecay: 0,
  spinFriction: 0,
  rollingResistance: 0,
  surfaceRestitution: undefined,
}
const floor = {
  id: 'floor',
  at: [0, -0.05, 0],
  parts: [{ surface: 'smooth', shape: { type: 'box', half: [4, 0.05, 2] } }],
} as const

test('a shallow landing on a frictionless plate keeps the full tangent stride and rotation', () => {
  for (const sweptBalls of [false, true])
    for (const spin of [-28, 28]) {
      const world = new RigidWorld({
        rate: 60,
        pieces: { ball },
        fixtures: [floor],
        surfaces: { smooth },
        sweptBalls,
      })
      try {
        const speed = 2.5
        const p = world.get(
          world.add('ball', {
            position: [0, radius + 0.00068, 0],
            velocity: [speed, -0.17, 0],
            spin: [0, 0, spin],
          }),
        )!
        const rotation = p.rotation
        world.step()
        expect(p.velocity[0]).toBeCloseTo(speed, 5)
        expect(p.spin[2]).toBeCloseTo(spin, 4)
        expect(Math.abs(p.position[0] - speed * world.dt)).toBeLessThan(1e-5)
        const angle = turnBetween(rotation, p.rotation)[2]
        expect(Math.abs(angle - 2 * Math.sin((spin * world.dt) / 2))).toBeLessThan(0.001)
        expect(p.position[1]).toBeGreaterThan(radius - 0.006)
      } finally {
        world.free()
      }
    }
})

test('two balls grazing a sloped plate retain their common downhill travel', () => {
  const angle = (21 * Math.PI) / 180
  // A single flat plate, no wheels or obstacles. These are incoming states
  // at a grazing landing of two neighbouring balls from a volley.
  const plate = {
    id: 'slope',
    parts: [
      {
        surface: 'hdpe',
        at: deckPoint(0, -0.5, 0),
        rotation: turn([0, 0, 1], -angle),
        shape: { type: 'box', half: [2, 0.0127, 0.6] },
      },
    ],
  } as const
  const shots = [
    {
      position: [5.04212, 0.920118, 3.901566],
      velocity: [2.51466, -1.105918, 0.2063],
      spin: [-2.58007, 1.7709, -13.12765],
    },
    {
      position: [5.178642, 0.863444, 3.917506],
      velocity: [2.26465, -1.053856, 0.18731],
      spin: [-0.3972, -7.28465, -27.69718],
    },
  ] as const
  for (const reverse of [false, true]) {
    const w = new RigidWorld({
      rate: 60,
      pieces: { ball: pieces.fuel.spec },
      fixtures: [plate],
      surfaces: field.surfaces,
      sweptBalls: true,
    })
    try {
      const balls = (reverse ? [...shots].reverse() : shots).map((q) => w.get(w.add('ball', q))!)
      const before = w.energy()
      w.step()
      const [a, b] = balls
      const gap = Math.hypot(...a.position.map((x, k) => x - b.position[k]))
      expect(gap).toBeGreaterThan(2 * radius - 0.004)
      const direction = [Math.cos(angle), -Math.sin(angle), 0] as const
      for (const [i, p] of balls.entries()) {
        const shot = shots[reverse ? 1 - i : i]
        const advance = dot(direction, p.position) - dot(direction, shot.position)
        const speed = (dot(direction, p.velocity) + dot(direction, shot.velocity)) / 2
        expect(Math.abs(advance - speed * w.dt)).toBeLessThan(0.003)
      }
      expect(w.energy()).toBeLessThan(before)
    } finally {
      w.free()
    }
  }
})

test('a tangent sweep cannot cross an end stop or a neighbouring ball', () => {
  const limit = 0.033
  const wall = {
    id: 'stop',
    at: [radius + limit + 0.002, 0.15, 0],
    parts: [{ surface: 'smooth', shape: { type: 'box', half: [0.002, 0.15, 1] } }],
  } as const
  for (const solid of [true, false]) {
    const w = new RigidWorld({
      rate: 60,
      pieces: { ball },
      fixtures: solid ? [floor, wall] : [floor],
      surfaces: { smooth },
      sweptBalls: true,
    })
    try {
      const p = w.get(
        w.add('ball', {
          position: [0, radius + 0.00068, 0],
          velocity: [2.5, -0.17, 0],
          spin: [0, 0, -28],
        }),
      )!
      const peer = solid
        ? undefined
        : w.get(w.add('ball', { position: [2 * radius + limit, radius, 0] }))
      w.step()
      if (peer) expect(peer.position[0] - p.position[0]).toBeGreaterThanOrEqual(2 * radius)
      else expect(p.position[0]).toBeLessThanOrEqual(limit)
    } finally {
      w.free()
    }
  }
})

test('a gliding sphere cannot disable a separate fast impact or diverge after a checkpoint', () => {
  const rail = {
    id: 'rail',
    at: [2, 1, 0],
    parts: [{ surface: 'smooth', shape: { type: 'box', half: [0.3, 0.25, 0.002] } }],
  } as const
  const w = new RigidWorld({
    rate: 60,
    pieces: { ball },
    fixtures: [floor, rail],
    surfaces: { smooth },
  })
  let copy: RigidWorld | undefined
  try {
    const glide = w.get(
      w.add('ball', {
        position: [0, radius + 0.00068, 0],
        velocity: [2.5, -0.17, 0],
        spin: [0, 0, -28],
      }),
    )!
    const impact = w.get(w.add('ball', { position: [2, 1, 0.17], velocity: [0, 0, -16] }))!
    w.step()
    expect(Math.abs(glide.position[0] - 2.5 * w.dt)).toBeLessThan(0.00001)
    expect(impact.position[2]).toBeGreaterThan(radius - 0.002)
    copy = w.fork()
    for (let i = 0; i < 8; i++) {
      w.step()
      copy.step()
      expect(copy.hash()).toBe(w.hash())
      expect(impact.position[2]).toBeGreaterThan(0)
    }
  } finally {
    copy?.free()
    w.free()
  }
})

test('finishing a glide uphill cannot spend unearned potential energy', () => {
  const angle = Math.PI / 10
  const s = Math.sin(angle),
    c = Math.cos(angle)
  const slope = {
    id: 'slope',
    at: [0.05 * s, -0.05 * c, 0],
    rotation: turn([0, 0, 1], angle),
    parts: [{ surface: 'smooth', shape: { type: 'box', half: [2, 0.05, 1] } }],
  } as const
  const w = new RigidWorld({ rate: 60, pieces: { ball }, fixtures: [slope], surfaces: { smooth } })
  try {
    const h = radius + 0.00068
    w.add('ball', {
      position: [-s * h, c * h, 0],
      velocity: [2.5 * c + 0.17 * s, 2.5 * s - 0.17 * c, 0],
      spin: [0, 0, -28],
    })
    const start = w.energy()
    for (let i = 0; i < 3; i++) {
      w.step()
      expect(w.energy()).toBeLessThanOrEqual(start + 0.00001)
    }
  } finally {
    w.free()
  }
})
