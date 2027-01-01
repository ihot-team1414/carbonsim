import { expect, test } from 'bun:test'
import {
  checkPiece,
  emptyField,
  gravity,
  loadPhysics,
  RigidWorld,
  type PieceSpec,
} from '../../shared/physics/rigid'
import { pieces, radius } from '../../src/2026/fuel'

await loadPhysics()
const fuel = pieces.fuel.spec
const reference = 0.0127

// Weigh down a vertical pair. No position constraint or wheel maintains
// the load. The upper ball and the added weight together supply F newtons.
function press(rate: number, force: number, reverse: boolean, reactions: boolean, mixed = false) {
  const lower = { ...fuel, plateStiffness: fuel.plateStiffness! * (mixed ? 0.72 : 1) }
  const upper = { ...fuel, plateStiffness: fuel.plateStiffness! * (mixed ? 1.28 : 1) }
  const mass = force / gravity - upper.mass
  const moment = 0.4 * mass * radius ** 2
  const weight: PieceSpec = {
    mass,
    inertia: [moment, moment, moment],
    body: [{ shape: { type: 'ball', radius } }],
    material: { friction: 0, restitution: 0 },
    skin: { stiffness: 20000, firm: 0.08 },
  }
  const world = new RigidWorld({
    ...emptyField,
    pieces: { lower, upper, weight, plain: { ...fuel, plateTravel: undefined } },
    rate,
    reactions,
    sweptBalls: true,
  })
  const ids: number[] = []
  for (const i of reverse ? [1, 0] : [0, 1]) {
    ids[i] = world.add(i ? 'upper' : 'lower', { position: [0, (1 + 2 * i) * radius, 0] })
  }
  const top = world.add('weight', { position: [0, 5 * radius, 0] })
  const [a, b] = ids
  const ratePair = 2 / (1 / lower.plateStiffness + 1 / upper.plateStiffness)
  const depth = () => 2 * radius + world.get(a)!.position[1] - world.get(b)!.position[1]
  return { world, a, b, top, depth, ratePair }
}

test('loaded foam spheres share a measured shortening in either insertion order', () => {
  for (const rate of [60, 120, 240])
    for (const reverse of [false, true])
      for (const force of [15, 54.61]) {
        const { world, a, b, depth, ratePair } = press(rate, force, reverse, !reverse)
        try {
          const target = Math.sqrt((force * reference) / ratePair)
          for (let tick = 0; tick < 3 * rate; tick++) {
            world.step()
            if (tick < 2.75 * rate) continue
            expect(Math.abs(depth() - target)).toBeLessThan(0.0001)
            for (const [id, peer] of [
              [a, b],
              [b, a],
            ]) {
              const pair = world
                .contacts(id)
                .filter((c) => c.other.type === 'piece' && c.other.id === peer)
              expect(pair).toHaveLength(1)
              expect(Math.abs(pair[0].force - force)).toBeLessThan(0.1)
              expect(Math.abs(pair[0].depth - target)).toBeLessThan(0.0001)
            }
          }
        } finally {
          world.free()
        }
      }
})

test('the softer ball takes more travel, and removing the weight cannot launch the pair', () => {
  const force = 54.61
  const { world, a, b, top, depth, ratePair } = press(60, force, false, false, true)
  let copy: RigidWorld | undefined
  try {
    for (let i = 0; i < 3 * world.rate; i++) world.step()
    expect(Math.abs(depth() - Math.sqrt((force * reference) / ratePair))).toBeLessThan(0.0001)
    const dents = world.pressurePatches()
    const split = (id: number, sign: number) =>
      dents
        .get(id)!
        .filter((p) => sign * p.normal[1] > 0.99)
        .map((p) => p.depth)
    expect(split(a, 1)).toHaveLength(1)
    expect(split(b, -1)).toHaveLength(1)
    expect(split(a, 1)[0]).toBeCloseTo(depth() * 0.64, 6)
    expect(split(b, -1)[0]).toBeCloseTo(depth() * 0.36, 6)

    copy = world.fork()
    expect(copy.pressurePatches()).toEqual(dents)
    for (let i = 0; i < 10; i++) {
      world.step()
      copy.step()
      expect(copy.hash()).toBe(world.hash())
    }
    const detached = world.fork()
    try {
      detached.remove(b)
      expect(detached.contacts(a).some((c) => c.other.type === 'piece')).toBe(false)
      expect(
        detached
          .pressurePatches()
          .get(a)
          ?.some((patch) => patch.normal[1] > 0.99) ?? false,
      ).toBe(false)
    } finally {
      detached.free()
    }
    world.remove(top)
    copy.remove(top)
    // Integrate F(d) = C d² from zero to the loaded position.
    const available = world.energy() + (force * depth()) / 3
    for (let i = 0; i < world.rate; i++) {
      world.step()
      copy.step()
      expect(world.energy()).toBeLessThanOrEqual(available)
      expect(copy.hash()).toBe(world.hash())
    }
    expect(depth()).toBeLessThan(0.005)
    world.remove(b)
    expect(world.contacts(a).some((c) => c.other.type === 'piece')).toBe(false)
  } finally {
    copy?.free()
    world.free()
  }
})

test('simultaneous free impacts cannot turn previous overlap into a second impulse', () => {
  const ball = { ...fuel, drag: 0, magnus: 0, spinDecay: 0 }
  for (const rate of [60, 120, 240])
    for (const reverse of [false, true]) {
      const world = new RigidWorld({ pieces: { ball }, rate, sweptBalls: true })
      try {
        for (let i = 0; i < 6; i++) {
          const offset = (reverse ? -1 : 1) * (i - 2.5)
          world.add('ball', {
            position: [offset * (2 * radius + 0.006), 2, 0],
            velocity: [-Math.sign(offset) * 3.2, 0, 0],
          })
        }
        const energy = world.energy()
        for (let i = 0; i < rate / 4; i++) {
          world.step()
          const momentum = world.pieces.reduce((sum, p) => sum + ball.mass * p.velocity[0], 0)
          expect(Math.abs(momentum)).toBeLessThan(0.00001)
          expect(world.energy()).toBeLessThanOrEqual(energy + 0.00001)
        }
      } finally {
        world.free()
      }
    }
})

test('an optional foam plate measurement needs a positive travel and stiffness', () => {
  expect(checkPiece({ ...fuel, plateTravel: 0 }).join()).toContain('plateTravel')
  expect(checkPiece({ ...fuel, plateStiffness: undefined }).join()).toContain('plateStiffness')
  expect(checkPiece({ ...fuel, plateTravel: undefined })).toEqual([])
})

test('a fixed slot carries pressure even without a horizontal drive', () => {
  // Hold two loose spheres in a slot 16 mm narrower than their unloaded
  // span. Measure the pair's own share of that travel independently of
  // the two outer contacts. All three interfaces transmit the same load.
  const interference = 0.016
  const face = 2 * radius - interference / 2
  const smooth = { friction: 0, restitution: 0 }
  for (const rate of [60, 120, 240]) {
    const world = new RigidWorld({
      pieces: { ball: { ...fuel, material: smooth } },
      fixtures: [
        ...emptyField.fixtures!,
        ...[-1, 1].map((sign) => ({
          id: String(sign),
          at: [sign * (face + 0.05), 0, 0] as const,
          parts: [{ shape: { type: 'box', half: [0.05, 1, 1] } as const }],
        })),
      ],
      rate,
      sweptBalls: true,
    })
    try {
      const [a, b] = [-1, 1].map((sign) =>
        world.get(world.add('ball', { position: [(sign * face) / 2, radius, 0] }))!,
      )
      for (let i = 0; i < 2 * rate; i++) world.step()
      const depth = 2 * radius + a.position[0] - b.position[0]
      const load = (fuel.plateStiffness! * depth ** 2) / reference
      expect(depth).toBeGreaterThan(interference / 2)
      expect(depth).toBeLessThan(interference)
      for (const [i, ball] of [a, b].entries()) {
        const contacts = world.contacts(ball.id)
        const pair = contacts.find((c) => c.other.type === 'piece')!
        const wall = contacts.find((c) => c.other.id === String(2 * i - 1))!
        expect(Math.abs(pair.force - load)).toBeLessThan(0.1)
        expect(Math.abs(wall.force - pair.force)).toBeLessThan(1)
      }
    } finally {
      world.free()
    }
  }
})

test('a distant press and a perpendicular floor do not preload free impacts', () => {
  for (const y of [2, radius]) {
    for (const rate of [60, 120, 240]) {
      const { world, depth } = press(rate, 54.61, false, true)
      let control: RigidWorld | undefined
      try {
        for (let i = 0; i < 3 * rate; i++) world.step()
        control = world.fork()
        for (const side of [-1, 0, 1]) {
          const shot = {
            position: [3 + side * 0.12 * Math.cos(0.4), y, side * 0.12 * Math.sin(0.4)] as const,
            velocity: [2 - side * 0.6, 0, 0] as const,
          }
          world.add('lower', shot)
          control.add('plain', shot)
        }
        for (let i = 0; i < 2; i++) {
          world.step()
          control.step()
          expect(Math.abs(depth() - reference)).toBeLessThan(0.0001)
          for (const ball of world.pieces.slice(-3)) {
            expect(ball.velocity).toEqual(control.get(ball.id)!.velocity)
            expect(ball.spin).toEqual(control.get(ball.id)!.spin)
          }
        }
      } finally {
        control?.free()
        world.free()
      }
    }
  }
})
