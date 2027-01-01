import { afterEach, expect, test } from 'bun:test'
import {
  emptyField,
  loadPhysics,
  restHeight,
  RigidWorld,
  softRod,
  type PieceSpec,
  type SavedWorld,
  type WorldSpec,
} from '../../shared/physics/rigid'
import { samplePiece, type PieceVariation } from '../../shared/physics/rigid/variation'
import { forklift, spool } from './otherGames'

await loadPhysics()
const worlds: RigidWorld[] = []
afterEach(() => worlds.splice(0).forEach((world) => world.free()))
function open(spec: WorldSpec, saved?: SavedWorld) {
  const world = new RigidWorld(spec, saved)
  worlds.push(world)
  return world
}

const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.1 } }],
  mass: 0.25,
  inertia: [0.001, 0.001, 0.001],
  material: { friction: 0.6, restitution: 0.35 },
  skin: { stiffness: 1500, firm: 0.02 },
  drag: 0.008,
  magnus: 0.5,
  spinDecay: 0.16,
}
const variation = {
  seed: 39,
  profiles: { ball: { size: [0.8, 1.2], mass: [0.7, 1.35], inflation: [0.7, 1.15] } },
} as const
const field = { ...emptyField, pieces: { ball }, variation }
const origin = { x: 0, z: 0, yaw: 0 }
const shot = { position: [0, 1, 0], velocity: [8, 4, 0], spin: [0, 20, 40] } as const

function dropRow(world: RigidWorld) {
  return Array.from({ length: 8 }, (_, i) => world.add('ball', { position: [i * 0.5, 0.75, 0] }))
}

test('each ball rests at its sampled radius and counts as the same kind', () => {
  const world = open({
    ...field,
    regions: [
      {
        id: 'goal',
        accepts: ['ball'],
        volume: { shape: { type: 'box', half: [4, 0.2, 0.5] }, at: [1.75, 0.1, 0] },
      },
    ],
  })
  const ids = dropRow(world)
  const specs = ids.map((id) => world.pieceSpec(id))
  expect(new Set(specs.map((s) => s.mass)).size).toBe(ids.length)
  world.advance(2)
  for (const [i, id] of ids.entries()) {
    const state = world.get(id)!
    expect(state.kind).toBe('ball')
    expect(world.pieceSpec(id)).toBe(specs[i])
    expect(state.position[1]).toBeCloseTo(restHeight(specs[i], state.rotation), 3)
    expect(world.contacts(id)[0].other).toEqual({ type: 'fixture', id: 'carpet' })
  }
  expect(world.settled('goal').sort((a, b) => a - b)).toEqual(ids)
})

test('only specimens narrower than a 200 mm slot pass between the rails', () => {
  const world = open({
    ...field,
    fixtures: [
      {
        id: 'rails',
        parts: [-1, 1].map((side) => ({
          shape: { type: 'box', half: [8, 0.05, 0.1] },
          at: [0, 0.45, 0.2 * side],
        })),
      },
    ],
  })
  const ids = dropRow(world)
  world.advance(2)
  const small = ids.filter((id) => restHeight(world.pieceSpec(id), world.get(id)!.rotation) < 0.1)
  expect(small.length).toBeGreaterThan(0)
  expect(small.length).toBeLessThan(ids.length)
  expect(ids.filter((id) => world.get(id)!.position[1] < 0)).toEqual(small)
})

test('a head-on hit conserves horizontal momentum for two different masses of the same kind', () => {
  const world = open({
    pieces: { ball: { ...ball, drag: 0, material: { friction: 0, restitution: 0.75 } } },
    variation: { seed: 39, profiles: { ball: { mass: [0.4, 1.8] } } },
  })
  const a = world.add('ball', { position: [-0.6, 2, 0], velocity: [11, 0, 0] })
  const b = world.add('ball', { position: [0.6, 2, 0], velocity: [-3, 0, 0] })
  const ma = world.pieceSpec(a).mass
  const mb = world.pieceSpec(b).mass
  expect(ma).not.toBe(mb)
  world.advance(0.2)
  const va = world.get(a)!.velocity[0]
  const vb = world.get(b)!.velocity[0]
  expect(va).toBeLessThan(vb)
  expect(ma * va + mb * vb).toBeCloseTo(ma * 11 - mb * 3, 5)
})

test('a spinning shot follows its own mass, moments, area and drag across a fork and a save', () => {
  const world = open(field)
  const id = world.add('ball', shot)
  const measured = samplePiece(ball, 'ball', id, variation)
  const explicit = open({ ...emptyField, pieces: { ball: measured } })
  const repeated = open(structuredClone(field))
  const changed = open({ ...field, variation: { ...variation, seed: variation.seed + 1 } })
  for (const w of [explicit, repeated, changed]) w.add('ball', shot)
  expect(world.energy()).toBe(explicit.energy())
  for (const w of [world, explicit, repeated, changed]) w.advance(0.25)
  expect(changed.get(id)!.position).not.toEqual(world.get(id)!.position)
  const fork = world.fork()
  worlds.push(fork)
  const { size, mass, inflation } = variation.profiles.ball
  const reordered = { seed: variation.seed, profiles: { ball: { inflation, mass, size } } }
  const copy = open({ ...field, variation: reordered }, structuredClone(world.save()))
  for (const w of [world, explicit, repeated, fork, copy]) {
    expect(w.pieceSpec(id)).toEqual(measured)
    w.advance(1.25)
    expect(w.hash()).toBe(world.hash())
    expect(w.energy()).toBe(world.energy())
  }
})

test('restore checks the seed and profiles, including when one side is nominal', () => {
  const nominal = open({ ...emptyField, pieces: { ball } })
  expect(nominal.pieceSpec(nominal.add('ball'))).toBe(ball)
  const legacy = nominal.save()
  expect(legacy).not.toHaveProperty('variation')
  expect(open(nominal.spec, legacy).pieceSpec(1)).toBe(ball)
  expect(() => open(field, legacy)).toThrow(/variation/)
  const input: PieceVariation = { ...variation }
  const configured = open({ ...field, variation: input })
  configured.add('ball')
  // A later experiment may reuse the caller's settings or the saved object.
  input.seed = 3
  const saved = configured.save()
  expect(saved.variation).toEqual(variation)
  expect(() => open(nominal.spec, saved)).toThrow(/variation/)
  expect(() => open({ ...field, variation: { ...variation, seed: 3 } }, saved)).toThrow(/variation/)
  const different = { seed: variation.seed, profiles: { ball: { mass: [0.8, 1.2] } } } as const
  expect(() => open({ ...field, variation: different }, saved)).toThrow(/variation/)
  saved.variation!.seed = 7
  expect(configured.save().variation).toEqual(variation)
})

test('rejected launches and retired bodies leave no specimen behind or shift future draws', () => {
  const world = open({ ...field, pieces: { ball, spool } })
  expect(() => world.add('ball', { spin: [NaN, 0, 0] })).toThrow(/spin/)
  expect(() => world.pieceSpec(1)).toThrow(/Unknown piece 1/)
  const first = world.add('ball')
  expect(first).toBe(1)
  world.remove(first)
  expect(() => world.pieceSpec(first)).toThrow(/Unknown piece 1/)
  const copy = open(world.spec, structuredClone(world.save()))
  for (const w of [world, copy]) {
    expect(w.pieceSpec(w.add('spool'))).toBe(spool)
    const id = w.add('ball', shot)
    expect(id).toBe(3)
    expect(w.pieceSpec(id)).toEqual(samplePiece(ball, 'ball', id, variation))
    w.advance(0.2)
  }
  expect(copy.hash()).toBe(world.hash())
})

test('the roller gap sees the sampled diameter and the squeeze depends on inflation', () => {
  const rollers = forklift.rollers.map((roller, i) => ({
    ...roller,
    at: [0.62, 0, i ? 0.152 : -0.152] as const,
    wheels: [0],
  }))
  function squeeze(size: number, inflation: number) {
    const profile = { size: [size, size], inflation: [inflation, inflation] } as const
    const world = open({ pieces: { ball }, variation: { seed: 3, profiles: { ball: profile } } })
    const robot = world.addRobot({ ...forklift, rollers }, origin, 'low')
    world.add('ball', { position: [0.62, 0.094, 0] })
    world.step()
    return robot.gripping[0]?.force ?? 0
  }
  expect(squeeze(0.94, 1)).toBe(0)
  const soft = squeeze(1.07, 0.65)
  expect(soft).toBeGreaterThan(0)
  expect(squeeze(1.07, 1.2)).toBeGreaterThan(soft)
})

test('a flexible specimen launches, bends and restores like its explicit physical definition', () => {
  const rod = { ...spool, ...softRod(0.3, 0.02, { young: 0.5e6 }) }
  const variation = { seed: 7, profiles: { rod: { size: [1.2, 1.2], mass: [0.8, 0.8] } } } as const
  const world = open({ ...emptyField, pieces: { rod }, variation })
  const launch = { position: [0, 0.5, 0], spin: [0, 0, 4] } as const
  const id = world.add('rod', launch)
  const explicit = open({ ...emptyField, pieces: { rod: world.pieceSpec(id) } })
  explicit.add('rod', launch)
  world.advance(0.15)
  explicit.advance(0.15)
  const copy = open(world.spec, structuredClone(world.save()))
  for (const w of [world, explicit, copy]) {
    w.advance(0.25)
    expect(w.hash()).toBe(world.hash())
    expect(w.energy()).toBe(world.energy())
  }
})

test('A reordered field leaves sequential draws available, even across a checkpoint', () => {
  const w = open(field)
  w.add('ball', { position: [0, 1, 0], specimen: 0xffffffff })
  w.add('ball', { position: [1, 1, 0], specimen: 2 })
  const predicted = [0, 1, 2].map((i) => w.upcomingPieceSpec('ball', i))
  expect(predicted).toEqual([1, 3, 4].map((i) => samplePiece(ball, 'ball', i, variation)))
  for (const world of [open(field, w.save()), w]) {
    const arrivals = predicted.map((_, i) => world.add('ball', { position: [2 + i, 1, 0] }))
    expect(arrivals.map((id) => world.pieceSpec(id))).toEqual(predicted)
    expect(new Set(world.pieces.map((p) => world.pieceSpec(p.id).mass)).size).toBe(5)
  }
})
