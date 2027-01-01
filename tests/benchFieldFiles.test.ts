import { expect, test } from 'bun:test'
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FieldPackage } from '../shared/game/fieldPackage'
import { sequence } from '../shared/trial'
import { fieldIds, fieldOf, localField, places } from '../src/bench/fields'
import { robots } from '../src/bench/robots'
import { describe, fromFragment, restore, toFragment, type Setup } from '../src/bench/setup'
import { inspectTrial, readTrial } from '../tools/check-trial'

const field = {
  version: 1,
  name: 'Drop lane',
  bounds: [0, 6, -2, 2],
  spots: { Start: { x: 1, z: 0, yaw: 0 } },
  fixtures: [
    {
      id: 'plate',
      parts: [
        { at: [3, 0.05, 0], shape: { type: 'box', half: [0.5, 0.05, 0.5] }, surface: 'steel' },
      ],
    },
  ],
  mesh: {
    positions: [2.5, 0.1, -0.5, 3.5, 0.1, -0.5, 3.5, 0.1, 0.5, 2.5, 0.1, 0.5],
    indices: [0, 2, 1, 0, 3, 2],
    groups: [{ start: 0, count: 6, surface: 'steel', fixture: 'plate' }],
  },
  sensors: [
    {
      id: 'Gate',
      type: 'passage',
      gates: [{ at: [3, 0.6, 0], normal: [0, -1, 0], radius: 0.1 }],
      pieceRadius: 'body',
    },
  ],
} satisfies FieldPackage

function recording(): Setup {
  const robot = robots.get('carbon')!
  const { run, hold } = sequence(robot.spec)
  hold(90, 'stow')
  return {
    robot,
    place: localField(field),
    piece: 'tennis',
    pose: 'stow',
    sample: { mode: 'limits', seed: 0xffffffff },
    invented: [],
    start: {
      robot: field.spots.Start,
      joints: robot.spec.poses.stow,
      pieces: [{ kind: 'tennis', position: [3, 1, 0], rotation: [0, 0, 0, 1] }],
    },
    run,
  }
}

test('each recording owns its field and built-in IDs still resolve to the catalog', () => {
  const first = localField(field)
  const second = localField({ ...field, name: 'Other lane', bounds: [0, 8, -2, 2] })
  expect(fieldOf(first)).toBe(first)
  expect(fieldOf(second)).toBe(second)
  expect(first.center.x).toBe(3)
  expect(second.center.x).toBe(4)
  expect(first.physics.fixtures.map((f) => f.id)).toEqual(['plate', 'carpet'])
  expect(first.package).toEqual(field)
  expect(places).not.toHaveProperty('local')
  expect(restore({ v: 1, robot: 'carbon', place: 2023 })).toMatchObject({ place: '2023' })
  for (const id of fieldIds) {
    expect(fieldOf(id)).toBe(places[id])
    const legacy = restore({ v: 1, robot: 'carbon', place: id })
    if (typeof legacy === 'string') throw new Error(legacy)
    expect(legacy.place).toBe(id)
    expect(describe(legacy)).not.toHaveProperty('sample')
  }
})

test('a file keeps the original CAD and a link keeps just the physical field and sample', async () => {
  const setup = recording()
  const { mesh, ...physics } = field
  const linked = await fromFragment(await toFragment(describe(setup, true)))
  expect(linked).toMatchObject({ place: physics, sample: setup.sample })
  expect(linked).not.toHaveProperty('place.mesh')
  const saved = JSON.parse(JSON.stringify(describe(setup)))
  expect(saved.place).toEqual(field)
  for (const data of [saved, linked]) {
    const restored = restore(data)
    if (typeof restored === 'string') throw new Error(restored)
    const place = fieldOf(restored.place)
    if (place.id !== 'local') throw new Error('Expected a local field')
    expect(place.package.mesh).toEqual(data === saved ? mesh : undefined)
    expect(place.walls).toEqual(fieldOf(setup.place).walls)
    expect(place.sensors).toEqual(field.sensors)
    expect(restored.sample).toEqual(setup.sample)
    expect(restored.start).toEqual(setup.start)
  }
})

test('invalid packages and blocked starts return the reason a recording cannot open', () => {
  const data = describe(recording())
  for (const place of [
    { ...field, mesh: { ...field.mesh, indices: [0, 1, 99] } },
    { ...field, spots: { Blocked: { x: 3, z: 0, yaw: 0 } } },
    { ...field, physics: {} },
  ]) {
    expect(() => localField(place)).toThrow(/field package/i)
    expect(restore({ ...data, place })).toMatch(/field package/i)
  }
  expect(restore({ ...data, place: 'local' })).toMatch(/field/i)
})

test('sample settings accept all three modes and reject lossy seed conversions', () => {
  const data = { v: 1, robot: 'carbon', place: 'empty' }
  for (const mode of ['nominal', 'typical', 'limits']) {
    const sample = { mode, seed: 0 }
    expect(restore({ ...data, sample })).toMatchObject({ sample })
  }
  for (const sample of [
    null,
    { mode: 'unknown', seed: 0 },
    ...[undefined, -1, 0.1, 2 ** 32, Infinity, NaN, '42'].map((seed) => ({
      mode: 'typical',
      seed,
    })),
  ])
    expect(restore({ ...data, sample })).toMatch(/sample/i)
})

test('the trial checker reproduces a seeded drop and its score from a local file or link', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'bench-field-'))
  try {
    const setup = recording()
    const file = join(folder, 'Drop.bench.json')
    await writeFile(file, JSON.stringify(describe(setup)))
    const link = '#' + (await toFragment(describe(setup, true)))
    const result = await inspectTrial(setup)
    expect(result.field).toBe(field.name)
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'scored', region: 'Gate' }),
    )
    for (const path of [file, link]) {
      const restored = await readTrial(path)
      expect(await inspectTrial(restored)).toEqual(result)
    }
    const changed = await inspectTrial({ ...setup, sample: { mode: 'limits', seed: 0 } })
    expect(changed.hash).not.toBe(result.hash)
    await truncate(file, 72 * 1024 ** 2 + 1)
    await expect(readTrial(file)).rejects.toThrow(/72 MiB/)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
