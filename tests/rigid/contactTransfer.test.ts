import { expect, test } from 'bun:test'
import { cargo, radius } from '../../src/2022/cargo'
import {
  checkPiece,
  RigidWorld,
  emptyField,
  loadPhysics,
  Simulation,
  type PieceSpec,
} from '../../shared/physics/rigid'
import { pieces as reef } from '../../src/2025/pieces'
import { pieces as space } from '../../src/2019/pieces'
import { pieces as rebuilt } from '../../src/2026/fuel'
import {
  readPieceVariation,
  sampleFactors,
  samplePiece,
} from '../../shared/physics/rigid/variation'
import { estimatedTolerances } from '../../shared/physics/rigid/tolerances'
import { robot } from '../../src/2022/robot'
import { stop } from '../../shared/physics'

await loadPhysics()
const testFloor = {
  fixtures: [
    {
      id: 'test',
      parts: [
        { surface: 'carpet', shape: { type: 'box', half: [10, 0.05, 10] }, at: [0, -0.05, 0] },
      ],
    },
  ],
  surfaces: { carpet: { friction: 1, restitution: 1 } },
} as const

test('CCD reports the physical impact exactly once across tick rates', () => {
  for (const rate of [60, 120, 240, 480]) {
    const world = new RigidWorld({ ...emptyField, rate, pieces: { algae: reef.algae.spec } })
    try {
      const id = world.add('algae', { position: [0, 1.206375, 0] })
      let events = 0,
        contacts = 0
      while (world.time < 0.6) {
        world.step()
        events += world.knocks.length
        contacts += world.contacts(id).length
      }
      expect(events).toBe(1)
      expect(contacts).toBe(1)
    } finally {
      world.free()
    }
  }
})

function bounce(pieces: Record<string, PieceSpec>, rate: number) {
  const world = new RigidWorld({ ...testFloor, rate, pieces })
  try {
    const ids = Object.entries(pieces).map(([kind, p], i) => {
      const s = p.body[0].shape
      if (s.type !== 'ball') throw new Error('Test only takes spheres')
      return world.add(kind, { position: [i, s.radius + 1, 0] })
    })
    for (let i = 0; i < rate * 0.2; i++) world.step()
    const copy = world.fork()
    try {
      const e = ids.map(() => 0)
      const before = ids.map(() => 0)
      while (world.time < 0.65) {
        world.step()
        copy.step()
        ids.forEach((id, i) => {
          const v = world.get(id)!.velocity[1]
          if (v > 0 && before[i] < 0) e[i] = -v / before[i]
          before[i] = v
        })
        expect(copy.hash()).toBe(world.hash())
      }
      return e
    } finally {
      copy.free()
    }
  } finally {
    world.free()
  }
}
test('one carpet handles different measured pairs without changing neighbouring materials', () => {
  const pieces = { cargo: space.cargo2019.spec, fuel: rebuilt.fuel.spec, algae: reef.algae.spec }
  for (const rate of [60, 120, 240]) {
    const mixed = bounce(pieces, rate)
    for (const [i, kind] of Object.keys(pieces).entries()) {
      const spec = pieces[kind as keyof typeof pieces] as PieceSpec
      expect(mixed[i]).toBeCloseTo(spec.surfaceRestitution?.carpet ?? spec.material.restitution, 1)
      expect(mixed[i]).toBeCloseTo(bounce({ [kind]: spec }, rate)[0], 4)
    }
  }
})
test('new rebound pairs join a running field and continue to work after a checkpoint', () => {
  const ball = (carpet: number) => ({ ...cargo, drag: 0, surfaceRestitution: { carpet } })
  const pieces = { first: ball(0.55), soft: ball(0.3), firm: ball(0.86), twin: ball(0.55) }
  const w = new RigidWorld({ ...testFloor, pieces, rate: 120 })
  const worlds = [w]
  try {
    w.add('first', { position: [0, radius + 1, 0] })
    for (let i = 0; i < 12; i++) w.step()
    // First split while the original is in flight, fork, then add a kind
    // sharing an old response and one needing a third response.
    w.add('soft', { position: [1, radius + 1, 0] })
    w.step()
    worlds.push(w.fork())
    for (const world of worlds) {
      world.add('twin', { position: [2, radius + 1, 0] })
      world.add('firm', { position: [3, radius + 1, 0] })
    }
    const seen = new Set<string>()
    while (w.time < 0.7) {
      const before = w.pieces.map((p) => p.velocity[1])
      for (const world of worlds) world.step()
      expect(worlds[1].hash()).toBe(w.hash())
      w.pieces.forEach((piece, i) => {
        if (piece.velocity[1] <= 0 || before[i] >= 0) return
        seen.add(piece.kind)
        const expected = pieces[piece.kind as keyof typeof pieces].surfaceRestitution.carpet
        expect(-piece.velocity[1] / before[i]).toBeCloseTo(expected, 1)
      })
    }
    expect(seen).toEqual(new Set(Object.keys(pieces)))
  } finally {
    for (const world of worlds) world.free()
  }
})

test('rolling loss follows the loaded part of a mixed fixture through a checkpoint', () => {
  const surfaces = {
    carpet: { friction: 1, restitution: 1 },
    aluminum: { friction: 1, restitution: 1 },
    glass: { friction: 1, restitution: 1 },
  }
  const parts = Object.keys(surfaces).map((surface, i) => ({
    surface,
    shape: { type: 'box' as const, half: [5, 0.05, 0.5] as const },
    at: [0, -0.05, i - 1] as const,
  }))
  const ball = {
    ...cargo,
    drag: 0,
    magnus: 0,
    spinDecay: 0,
    spinFriction: 0,
    surfaceRollingResistance: { ...cargo.surfaceRollingResistance, glass: 0 },
  }
  for (const rate of [60, 120, 240]) {
    const w = new RigidWorld({
      rate,
      fixtures: [{ id: 'track', parts }],
      surfaces,
      pieces: { ball },
    })
    try {
      const ids = parts.map(({ at }) =>
        w.add('ball', {
          position: [0, radius, at[2]],
          velocity: [1, 0, 0],
          spin: [0, 0, -1 / radius],
        }),
      )
      for (let i = 0; i < rate / 4; i++) w.step()
      const copy = w.fork()
      try {
        for (let i = 0; i < (rate * 3) / 4; i++) {
          w.step()
          copy.step()
        }
        expect(copy.hash()).toBe(w.hash())
        // Pure rolling of a spherical shell decelerates at 3/5 μg.
        const speeds = ids.map((id) => w.get(id)!.velocity[0])
        for (const [i, mu] of [cargo.rollingResistance!, 0.01, 0].entries())
          expect(Math.abs(speeds[i] - (1 - 0.6 * mu * 9.81))).toBeLessThan(0.015)
      } finally {
        copy.free()
      }
    } finally {
      w.free()
    }
  }
})
test('per-surface rolling losses validate and sample with the parent ball', () => {
  const profile = readPieceVariation({
    seed: 99,
    profiles: { cargo: { rollingResistance: [0.9, 0.9] } },
  })
  const v = samplePiece(cargo, 'cargo', 1, profile)
  expect(v.surfaceRollingResistance!.aluminum).toBeCloseTo(0.009, 10)
  expect(v.rollingResistance).toBeCloseTo(0.0405, 10)
  expect(cargo.surfaceRollingResistance!.aluminum).toBe(0.01)
  for (const map of [{ carpet: -1 }, { carpet: NaN }, { carpet: Infinity }, { ' ': 0 }] as Record<
    string,
    number
  >[])
    expect(checkPiece({ ...cargo, surfaceRollingResistance: map }).join()).toContain(
      'surfaceRollingResistance',
    )
  expect(
    checkPiece({
      ...cargo,
      rollingResistance: 0,
      magnus: 0,
      spinDecay: 0,
      spinFriction: 0,
      body: [{ shape: { type: 'box', half: [0.2, 0.2, 0.2] } }],
    }).join(),
  ).toContain('surfaceRollingResistance')
})

test('a lot couples mass and compliance without depending on spawn order', () => {
  const profiles = {
    sample: {
      batches: [
        { mass: [0.8, 0.8], stiffness: [0.7, 0.7] },
        { mass: [1.2, 1.2], stiffness: [1.3, 1.3] },
      ],
    },
  }
  const variation = readPieceVariation({ seed: 5, profiles })
  const seen = new Set()
  for (let i = 1; i < 50; i++) {
    const f = sampleFactors('sample', i, variation)
    seen.add(f.mass)
    expect(f.stiffness).toBe(f.mass === 0.8 ? 0.7 : 1.3)
  }
  expect(seen.size).toBe(2)
  expect(() => readPieceVariation({ seed: 1, profiles: { bad: { batches: [] } } })).toThrow()
  expect(() =>
    readPieceVariation({ seed: 1, profiles: { bad: { batches: [{ stiffness: [1, 2] }] } } }),
  ).toThrow()
})

test('as-built drive mass and slowly varying roller speeds survive a checkpoint without resampling', () => {
  const spec = {
    ...testFloor,
    walls: { bounds: [-10, 10, -10, 10] as const },
    pieces: { fuel: rebuilt.fuel.spec },
    tolerances: estimatedTolerances(534),
  }
  const s = new Simulation(spec)
  try {
    const r = s.addRobot(robot, { x: 0, z: 0, yaw: 0 })
    expect(r.spec.mass).not.toBe(robot.mass)
    expect(s.bodies[0].mass).toBe(r.spec.mass)
    r.intake()
    for (let tick = 0; tick < 120; tick++) s.step([stop])
    const copy = new Simulation(spec, s.save())
    try {
      const speed = r.treads.slice()
      for (let tick = 0; tick < 150; tick++) {
        s.step([stop])
        copy.step([stop])
        expect(s.world.hash()).toBe(copy.world.hash())
      }
      expect(r.treads).not.toEqual(speed)
      expect(copy.world.robots[0].spec).toEqual(r.spec)
      expect(
        () => new Simulation({ ...spec, tolerances: estimatedTolerances(536) }, s.save()),
      ).toThrow(/tolerances/)
    } finally {
      copy.free()
    }
  } finally {
    s.free()
  }
})

test('two deeply compressed free balls trade equal impulses in either insertion order', () => {
  for (const rate of [60, 120, 240])
    for (const mixed of [false, true])
      for (const reactions of [false, true]) {
        // Start partway through a crush with no external horizontal force. The
        // first tick reports the patch. The next one resolves the stored spring.
        const stock = [mixed ? reef.algae.spec : rebuilt.fuel.spec, rebuilt.fuel.spec].map((s) => ({
          ...s,
          drag: 0,
          magnus: 0,
          spinDecay: 0,
        }))
        const distance = stock.reduce((sum, s) => {
          const shape = s.body[0].shape
          if (shape.type !== 'ball') throw new Error('Expected free spheres')
          return sum + shape.radius
        }, -0.03)
        const speed = (reverse: boolean) => {
          const world = new RigidWorld({
            rate,
            pieces: { a: stock[0], b: stock[1] },
            reactions,
            sweptBalls: true,
          })
          try {
            const ids: number[] = []
            for (const side of reverse ? [1, 0] : [0, 1])
              ids[side] = world.add(side ? 'b' : 'a', {
                position: [(side - 0.5) * distance, 2, 0],
                velocity: [side ? -0.6 : 0.6, 0, 0],
              })
            const px = () =>
              ids.reduce((p, id, i) => p + stock[i].mass * world.get(id)!.velocity[0], 0)
            const start = px()
            world.step()
            expect(world.knocks.length).toBeGreaterThan(0)
            expect(px()).toBeCloseTo(start, 6)
            world.step()
            expect(px()).toBeCloseTo(start, 6)
            return world.get(ids[1])!.velocity[0] - world.get(ids[0])!.velocity[0]
          } finally {
            world.free()
          }
        }
        const forward = speed(false)
        expect(speed(true)).toBeCloseTo(forward, 5)
        expect(forward).toBeGreaterThan(0)
      }
})
