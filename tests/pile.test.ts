import { expect, test } from 'bun:test'
import { loadPhysics, RigidWorld, type PieceSpec } from '../shared/physics/rigid'

await loadPhysics()

const radius = 0.075
const mass = 0.215
const inertia = 0.4 * mass * radius ** 2
const ball: PieceSpec = {
  mass,
  body: [{ shape: { type: 'ball', radius } }],
  inertia: [inertia, inertia, inertia],
  material: { friction: 0, restitution: 0.48 },
  skin: { stiffness: 5500, firm: 0.029, relaxation: 0.01 },
}

test('a sliding plate can stop the fall of the leading ball without erasing common travel', () => {
  // In the third case gravity takes the end speed above a radius per tick,
  // while the actual free travel over this step stays below a radius.
  for (const [speed, fall] of [
    [-3, 2],
    [3, 2],
    [4, 1.95],
  ]) {
    const sign = Math.sign(speed)
    const front = sign * 2 * radius
    const half = 0.02
    const w = new RigidWorld({
      rate: 60,
      sweptBalls: true,
      pieces: { ball },
      fixtures: [
        {
          id: 'plate',
          moving: true,
          at: [front, 0, 0],
          parts: [{ shape: { type: 'box', half: [0.04, half, 1] } }],
        },
      ],
    })
    try {
      // The clearance exceeds the ordinary 20 mm contact prediction. Both
      // balls fall together but only the leading ball is over the plate.
      const y = radius + half + 0.021
      const [a, b] = [0, front].map((x) =>
        w.get(w.add('ball', { position: [x, y, 0], velocity: [speed, -fall, 0] }))!,
      )
      const travel = speed * w.dt
      w.move('plate', { position: [front + travel, 0, 0], rotation: [0, 0, 0, 1] })
      w.step()
      expect(a.velocity[1]).toBeLessThan(-fall)
      expect(b.velocity[1]).toBeCloseTo(fall * ball.material.restitution, 3)
      expect(b.position[1]).toBeGreaterThan(radius + half - 0.001)
      expect(a.position[0]).toBeCloseTo(travel, 5)
      expect(b.position[0]).toBeCloseTo(front + travel, 5)
      expect(sign * (b.position[0] - a.position[0])).toBeCloseTo(2 * radius, 5)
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
      w.free()
    }
  }
})

test('loose balls pressed together on a moving deck compress and recover in order', () => {
  const half = 0.01
  const speed = 3
  const sides = [-1, 1]
  const w = new RigidWorld({
    rate: 60,
    sweptBalls: true,
    pieces: { ball },
    fixtures: [
      {
        id: 'floor',
        at: [0, -half - radius, 0],
        parts: [{ shape: { type: 'box', half: [20, half, 1] } }],
      },
      ...sides.map((s) => ({
        id: String(s),
        moving: true,
        at: [s * (3 * radius + half), 0, 0] as const,
        parts: [{ shape: { type: 'box' as const, half: [half, 0.5, 1] as const } }],
      })),
    ],
  })
  try {
    const balls = [-1, 0, 1].map((i) =>
      w.get(w.add('ball', { position: [2 * radius * i, 0, 0], velocity: [speed, 0, 0] }))!,
    )
    let tightest = Infinity
    for (let i = 1; i <= 90; i++) {
      const t = i * w.dt
      // Close a 450 mm row by 40 mm, dwell and reopen it.
      const travel = 0.02 * Math.max(0, Math.min(1, (t - 0.1) * 4, (1.1 - t) * 4))
      for (const s of sides)
        w.move(String(s), {
          position: [speed * t + s * (3 * radius + half - travel), 0, 0],
          rotation: [0, 0, 0, 1],
        })
      w.step()
      const gaps = balls.slice(1).map((b, j) => b.position[0] - balls[j].position[0])
      tightest = Math.min(tightest, ...gaps)
      if (i === 43) {
        for (const gap of gaps) {
          expect(gap).toBeLessThan(0.145)
          expect(gap).toBeGreaterThan(0.12)
        }
        const loads = w.contacts(balls[1].id).filter((c) => c.other.type === 'piece')
        expect(loads).toHaveLength(2)
        for (const c of loads) expect(c.force).toBeGreaterThan(1)
      }
      if (i === 90) for (const gap of gaps) expect(gap).toBeGreaterThan(0.144)
    }
    expect(tightest).toBeGreaterThan(0.12)
  } finally {
    w.free()
  }
})

test('spin cannot clip a slow pair moving together above a rising plate', () => {
  // Travel is just under the ordinary 20 mm prediction. Spin still makes
  // hard CCD active, although rotation cannot change the sphere's outline.
  const speed = 1.17
  const up = 0.5
  const half = 0.02
  const front = 2 * radius
  const w = new RigidWorld({
    rate: 60,
    sweptBalls: true,
    pieces: { ball },
    fixtures: [
      {
        id: 'plate',
        moving: true,
        at: [front, 0, 0],
        parts: [{ shape: { type: 'box', half: [0.04, half, 1] } }],
      },
    ],
  })
  try {
    const [a, b] = [0, front].map((x) =>
      w.get(
        w.add('ball', {
          position: [x, radius + half + 0.008, 0],
          velocity: [speed, -0.2, 0],
          spin: [0, 0, 15],
        }),
      )!,
    )
    w.move('plate', {
      position: [front + speed * w.dt, up * w.dt, 0],
      rotation: [0, 0, 0, 1],
    })
    w.step()
    expect(b.velocity[1]).toBeCloseTo(up + (up + 0.2) * ball.material.restitution, 3)
    expect(b.position[0] - a.position[0]).toBeCloseTo(front, 5)
    expect(b.velocity[0]).toBeCloseTo(speed, 5)
  } finally {
    w.free()
  }
})

test('opposing balls sliding along a robot rail still collide and can pass clear', () => {
  for (const [speed, offset] of [
    [2.1, 0],
    [7, 0],
    [7, 0.155],
  ]) {
    const w = new RigidWorld({ rate: 60, sweptBalls: true, pieces: { ball }, fixtures: [] })
    try {
      w.addRobot(
        {
          id: 'rail',
          name: 'Rail',
          team: 0,
          credit: { url: '', terms: '' },
          half: 0.45,
          mass: 50,
          joints: [],
          colliders: [
            {
              link: 'base',
              at: [0, 0.3, -radius - 0.02],
              shape: { type: 'box', half: [0.45, 0.3, 0.02] },
            },
          ],
          rollers: [],
          pockets: [],
          handles: {},
          poses: { stow: [] },
        },
        { x: 0, z: 0, yaw: 0 },
        'stow',
      )
      // The rail touches both balls. Leave a 22 mm gap before the impact
      // tick, just beyond the ordinary 20 mm prediction range.
      const run = (offset ? 0.05 : radius + 0.011) + speed * w.dt
      const [a, b] = [-1, 1].map((s) =>
        w.get(
          w.add('ball', {
            position: [s * run, 0.3 + (s * offset) / 2, 0],
            velocity: [-s * speed, 0, 0],
          }),
        )!,
      )
      w.step()
      for (const p of [a, b]) expect(w.touching(p.id).some((c) => c.type === 'robot')).toBe(true)
      w.step()
      const hit = w.contacts(a.id).find((c) => c.other.type === 'piece' && c.other.id === b.id)
      if (offset) {
        expect(hit).toBeUndefined()
        expect(a.position[0]).toBeGreaterThan(b.position[0])
        expect(a.velocity[0]).toBeCloseTo(speed, 4)
      } else {
        expect(b.position[0] - a.position[0]).toBeGreaterThan(2 * radius - 0.001)
        expect(hit?.force ?? 0).toBeGreaterThan(0)
        expect(b.velocity[0] / speed).toBeCloseTo(ball.material.restitution ** 2, 3)
      }
      expect(a.velocity[0]).toBeCloseTo(-b.velocity[0], 4)
    } finally {
      w.free()
    }
  }
})

test('a fast translating deck preserves the travel of a pair while raising one ball', () => {
  // A centre moves over one radius in the world but slips less than
  // the normal 20 mm prediction relative to the translating support.
  const speed = 4.55
  const up = 0.7
  const h = 0.02
  const w = new RigidWorld({ rate: 60, sweptBalls: true, pieces: { ball }, fixtures: [] })
  try {
    const cart = w.addRobot(
      {
        id: 'cart',
        name: 'Cart',
        team: 0,
        credit: { url: '', terms: '' },
        half: 0.45,
        mass: 50,
        joints: [],
        colliders: [
          {
            link: 'base',
            at: [0, 0.2, -radius - h],
            shape: { type: 'box', half: [0.45, 0.2, h] },
          },
          {
            link: 'base',
            at: [2 * radius, 0, 0],
            shape: { type: 'box', half: [0.04, h, 0.04] },
          },
        ],
        rollers: [],
        pockets: [],
        handles: {},
        poses: { stow: [] },
      },
      { x: 0, z: 0, yaw: 0 },
      'stow',
    )
    const [a, b] = [0, 2 * radius].map((x) =>
      w.get(
        w.add('ball', {
          position: [x, h + radius + 0.012, 0],
          velocity: [speed, -0.15, 0],
        }),
      )!,
    )
    const dx = speed * w.dt
    cart.drive({ x: dx, z: 0, yaw: 0 })
    w.step()
    const fork = w.fork()
    try {
      for (const run of [w, fork]) {
        run.robots[0].drive({ x: 2 * dx, y: up * w.dt, z: 0, yaw: 0 })
        run.step()
      }
      expect(b.velocity[1]).toBeGreaterThan(up)
      expect(b.position[0] - a.position[0]).toBeCloseTo(2 * radius, 5)
      expect(b.position[1]).toBeGreaterThan(h + radius + up * w.dt - 0.001)
      expect(b.velocity[0]).toBeCloseTo(speed, 5)
      expect(fork.hash()).toBe(w.hash())
    } finally {
      fork.free()
    }
  } finally {
    w.free()
  }
})
