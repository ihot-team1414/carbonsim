import { expect, test } from 'bun:test'
import type { GamePiece } from '../shared/game'
import { pieceMaterial } from '../shared/materials'
import { checkPiece, softRod, turn, type Solid } from '../shared/physics/rigid'
import { applyMaterial, catalog, invent, parseDraft, resizeDraft } from '../src/bench/pieces'

function example(body: readonly Solid[]): GamePiece {
  return {
    name: 'Practice tool',
    material: 'nylon',
    spec: {
      body,
      mass: 0.5,
      inertia: [0.01, 0.011, 0.012],
      drag: 0.015,
      ...pieceMaterial('nylon'),
    },
  }
}

test('a new season can use compound geometry directly and round-trip edits without a mesh in a link', () => {
  const game = example([
    { shape: { type: 'box', half: [0.12, 0.02, 0.05] }, at: [-0.04, -0.03, 0] },
    {
      shape: { type: 'capsule', halfHeight: 0.08, radius: 0.04 },
      at: [0.12, 0.07, 0],
      rotation: turn([0, 0, 1], Math.PI / 2),
    },
  ])
  const sources = catalog('2030', { tool: game })
  const [tool] = sources
  expect(tool.draft.base).toBe('custom')
  expect(tool.draft.size).toEqual({ width: 400, height: 160, depth: 100 })
  expect(tool.stand).toBeCloseTo(0.05, 10)
  expect(resizeDraft(tool.draft, 'width', 99)).toEqual(tool.draft)
  const encoded = JSON.stringify(tool.draft)
  expect(encoded).not.toContain('capsule')
  const linked = JSON.parse(encoded)
  expect(parseDraft(linked)).toBeUndefined()
  expect(parseDraft({ ...linked, source: 'constructor' }, sources)).toBeUndefined()
  const draft = parseDraft(
    { ...linked, size: { width: 1, height: 2, depth: 3 }, body: [] },
    sources,
  )!
  expect(draft).toEqual(tool.draft)
  const same = invent('mine-tool', draft, sources)
  expect(same.spec).toEqual(game.spec)
  expect(same.stand).toBe(tool.stand)
  expect(same.spec.body).not.toBe(game.spec.body)
  const heavier = invent('mine-tool', applyMaterial({ ...draft, mass: 1000 }, 'vinyl'), sources)
  expect(heavier.spec.mass).toBe(1)
  expect(heavier.spec.inertia).toEqual([0.02, 0.022, 0.024])
  expect(heavier.spec.body).toEqual(tool.spec.body)
  expect(heavier.spec.drag).toBe(tool.spec.drag)
  expect(heavier.game?.spec).toBe(heavier.spec)
  expect(heavier.game?.material).toBe('vinyl')
  expect(checkPiece(heavier.spec)).toEqual([])
})

test('fixed custom pieces retain taper, ring, hull and off-centre support', () => {
  const bodies: Solid[][] = [
    [{ shape: { type: 'taper', bottom: 0.09, top: 0.035, halfHeight: 0.095 } }],
    [{ shape: { type: 'torus', radius: 0.12, tube: 0.02 } }],
    [
      {
        shape: {
          type: 'hull',
          points: [
            [0, 0, 0],
            [0.1, 0, 0],
            [0, 0.1, 0],
            [0, 0, 0.1],
          ],
        },
      },
    ],
    [{ shape: { type: 'ball', radius: 0.09 }, at: [0, -0.04, 0] }],
    [
      {
        shape: { type: 'cylinder', halfHeight: 0.25, radius: 0.05 },
        rotation: turn([0, 0, 1], Math.PI / 2),
      },
    ],
  ]
  for (const body of bodies) {
    const game = example(body)
    const library = catalog('2031', { future: game })
    const [{ draft }] = library
    expect(draft.base).toBe('custom')
    const copy = invent('mine-future', parseDraft(draft, library)!, library)
    expect(copy.spec).toStrictEqual(game.spec)
    expect(copy.stand).toBeCloseTo(library[0].stand, 10)
  }
})

test('local skins and a flexible chain survive a copy with a new finish', () => {
  const { body, bends } = softRod(0.35, 0.02, { young: 250000 }, 6)
  const game = example(body)
  game.spec.bends = bends
  game.spec.skin = { stiffness: 750 }
  game.spec.body = body.map((part, i) => (i === 0 ? { ...part, skin: { stiffness: 5000 } } : part))
  const library = catalog('2032', { wand: game })
  const draft = parseDraft(library[0].draft, library)!
  expect(invent('mine-wand', draft, library).spec).toStrictEqual(game.spec)
  const changed = invent('mine-wand', applyMaterial(draft, 'foam'), library)
  expect(changed.spec.bends).toStrictEqual(game.spec.bends)
  expect(changed.spec.body).toStrictEqual(game.spec.body)
  expect(changed.spec.skin).not.toEqual(game.spec.skin)
})
