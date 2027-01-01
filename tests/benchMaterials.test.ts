import { beforeAll, expect, test } from 'bun:test'
import { materialIds, materials, surfaces } from '../shared/materials'
import { checkPiece, emptyField, loadPhysics, RigidWorld } from '../shared/physics/rigid'
import { pipe } from '../shared/physics/rigid/pipe'
import { pieces as reefscape } from '../src/2025/pieces'
import {
  applyMaterial,
  bases,
  buildPiece,
  insideDiameter,
  invent,
  limits,
  parseDraft,
  resizeDraft,
  seasonPieces,
  startingDraft,
  type BaseId,
  type Draft,
} from '../src/bench/pieces'
import { robots } from '../src/bench/robots'
import { seasons } from '../src/bench/seasons'
import { describe, fromFragment, restore, toFragment } from '../src/bench/setup'

beforeAll(loadPhysics)

const piece = (id: string) => seasonPieces.find((p) => p.id === id)!
const roundTrip = (draft: Draft) => parseDraft(JSON.parse(JSON.stringify(draft)))!

test('every season piece is editable with the original contacts, shape and moments', () => {
  expect(new Set(seasonPieces.map((p) => p.id)).size).toBe(seasonPieces.length)
  for (const { year, pieces } of [...seasons, { year: 2025, pieces: reefscape }]) {
    for (const [id, game] of Object.entries(pieces)) {
      const original = piece(id)
      expect(original.from).toBe(String(year))
      expect(original.game).toBe(game)
      expect(original.spec).toBe(game.spec)
      expect(original.draft.material).toBe(game.material)
    }
  }

  for (const { id, name, draft, spec, game } of seasonPieces) {
    const parsed = roundTrip(draft)
    expect(parsed, id).toStrictEqual(draft)
    const copy = invent('mine-copy', { ...parsed, name: 'New ' + name })
    expect(copy.draft.size).not.toBe(parsed.size)
    expect(copy.spec, id).toStrictEqual(spec)
    expect(copy.spec.body).not.toBe(spec.body)
    expect(copy.spec.skin).not.toBe(spec.skin)
    expect(checkPiece(copy.spec), id).toEqual([])
    if (game) {
      expect(copy.game?.style).toBe(game.style)
      expect(copy.game?.name).toBe(copy.name)
      expect(copy.game?.material).toBe(game.material)
      expect(copy.game?.spec).toBe(copy.spec)
      expect(copy.game?.color).toBe(game.color ?? materials[game.material].color)
    }
  }
})

test('compressed bench links preserve edited pieces and never embed collision meshes', async () => {
  const robot = robots.get('carbon')!
  const invented = ['redCargo', 'hatch', 'coral', 'powerCube', 'tennis'].map((id) => {
    const draft = applyMaterial(piece(id).draft, 'rubber')
    return invent('mine-' + id, { ...draft, mass: 115.25, bounce: 0.319, color: '#123abc' })
  })
  const packed = describe({
    robot,
    invented,
    piece: invented[0].id,
    place: 'empty',
    pose: 'stow',
    start: {
      robot: { x: 0, z: 0, yaw: 0 },
      joints: [...robot.spec.poses.stow],
      pieces: invented.map(({ id }, i) => ({
        kind: id,
        position: [i, 1, 0],
        rotation: [0, 0, 0, 1],
        spin: [10, 20, -30],
      })),
    },
  })
  expect(JSON.stringify(packed.invented)).not.toContain('"body"')
  const restored = restore(await fromFragment(await toFragment(packed)))
  if (typeof restored === 'string') throw new Error(restored)
  expect(restored.invented).toStrictEqual(invented)
  expect(restored.start.pieces[0].spin).toEqual([10, 20, -30])
})

test('material choices apply catalog contact and colour independently of inertia and flight', () => {
  const original = piece('blueCargo')
  for (const id of materialIds) {
    const profile = materials[id]
    const draft = applyMaterial(original.draft, id)
    const edited = invent('mine-ball', roundTrip(draft))
    expect(edited.spec, id).toStrictEqual({
      ...original.spec,
      material: profile.material,
      skin: profile.skin,
    })
    expect(edited.game?.color).toBe(profile.color)
    expect(edited.game?.material).toBe(id)
    expect(edited.game?.spec).toBe(edited.spec)
    expect(edited.draft, id).toStrictEqual(draft)
  }
  expect(original.draft.bounce).toBe(0.91)
  expect(original.spec.material.restitution).toBe(0.91)
  expect(original.game?.material).toBe('cargo')
  const foam = materials.foam
  for (const base of ['note', 'noodle'] as const) {
    const draft = applyMaterial(startingDraft(base, base), 'foam')
    const softer = buildPiece(roundTrip(draft))
    expect(draft.young).toBe(foam.elastic.young / 1e6)
    expect(softer.bends![0].relaxation).toBe(foam.elastic.relaxation)
    expect(softer.skin).toEqual(foam.skin)
    expect(softer.bends![0].bend).toBeLessThan(buildPiece(startingDraft(base, base)).bends![0].bend)
  }
})

test('ball controls preserve hollow and solid mass distributions when scaled or retuned', () => {
  for (const [id, ratio] of [
    ['redCargo', 2 / 3],
    ['cargo2019', 2 / 3],
    ['tennis', 2 / 3],
    ['fuel', 2 / 5],
  ] as const) {
    const { draft, spec } = piece(id)
    const restoredSize = resizeDraft(resizeDraft(draft, 'width', 300), 'width', draft.size.width)
    expect(buildPiece(restoredSize), id).toStrictEqual(spec)
    const wider = resizeDraft(draft, 'width', draft.size.width * 2)
    const scaled = buildPiece(roundTrip({ ...wider, mass: 300 }))
    expect(scaled.drag).toBeCloseTo(4 * spec.drag!, 12)
    for (const i of scaled.inertia)
      expect(i).toBeCloseTo(ratio * 0.3 * (draft.size.width / 1000) ** 2, 12)
    for (const tuning of [
      { drag: 0, rollingResistance: 0, magnus: 0, spinDecay: 0 },
      { drag: 0.0054, rollingResistance: 0.076, magnus: 0.61, spinDecay: 0.19 },
    ]) {
      const restored = roundTrip({ ...draft, ...tuning })
      expect(buildPiece(restored)).toStrictEqual({ ...spec, ...tuning })
    }
  }
})

test('an edited regulation tennis ball still meets the ITF granite rebound range', () => {
  const { draft } = piece('tennis')
  expect(draft.size.width).toBe(67)
  expect(draft.mass).toBe(57.7)
  expect(draft.material).toBe('tennis')
  const ball = buildPiece(roundTrip({ ...draft, color: '#fefefe' }))
  const radius = 0.0335
  expect(ball.body[0].shape).toEqual({ type: 'ball', radius })
  const world = new RigidWorld({
    surfaces,
    rate: 120,
    pieces: { ball },
    fixtures: [
      {
        id: 'floor',
        parts: [
          { shape: { type: 'box', half: [2, 0.5, 2] }, at: [0, -0.5, 0], surface: 'granite' },
        ],
      },
    ],
  })
  try {
    const id = world.add('ball', { position: [0, 2.54 + radius, 0] })
    let peak = 0
    while (world.time < 2) {
      world.step()
      const { position, velocity } = world.get(id)!
      if (velocity[1] > 0) peak = Math.max(peak, position[1] - radius)
      else if (peak) break
    }
    expect(peak).toBeGreaterThanOrEqual(1.35)
    expect(peak).toBeLessThanOrEqual(1.47)
  } finally {
    world.free()
  }
})

test('the inner diameter changes both annular inertia and clearance over a post', () => {
  for (const id of ['coral', 'hatch']) {
    const draft = piece(id).draft
    const wide = buildPiece(roundTrip({ ...draft, bore: 90 }))
    const narrow = buildPiece(roundTrip({ ...draft, bore: 40 }))
    const radius = draft.size.width / 2000
    const half = draft.size.height / 2000
    expect(wide.inertia[1]).toBeCloseTo((wide.mass * (radius ** 2 + 0.045 ** 2)) / 2, 12)
    expect(narrow.inertia[1]).toBeLessThan(wide.inertia[1])
    if (id === 'coral') {
      expect(wide.cavity).toEqual(pipe(radius, 0.045, half))
      expect(wide.body[0].shape.type).toBe('cylinder')
    } else {
      expect(wide.body[0].shape.type).toBe('hull')
      expect(wide.cavity).toBeUndefined()
      expect(draft.size.height).toBeCloseTo(11.176, 6)
    }
    const world = new RigidWorld({
      pieces: { wide, narrow },
      fixtures: [
        ...emptyField.fixtures!,
        {
          id: 'pins',
          parts: [-1, 1].map((x) => ({
            shape: { type: 'cylinder' as const, halfHeight: 0.15, radius: 0.03 },
            at: [x, 0.15, 0] as const,
            pin: id === 'coral',
          })),
        },
      ],
    })
    try {
      const through = world.add('wide', { position: [-1, 0.35 + half, 0] })
      const blocked = world.add('narrow', { position: [1, 0.35 + half, 0] })
      world.advance(0.6)
      expect(world.get(through)!.position[1], id).toBeCloseTo(half, 2)
      expect(world.get(blocked)!.position[1], id).toBeCloseTo(0.3 + half, 2)
    } finally {
      world.free()
    }
  }
})

test('legacy links stay usable and malformed edits are bounded by shape', () => {
  for (const base of Object.keys(bases) as BaseId[]) {
    const draft = startingDraft(base, base)
    expect(roundTrip(draft)).toStrictEqual(draft)
    expect(checkPiece(buildPiece(draft)), base).toEqual([])
  }
  const legacy = parseDraft({ base: 'tube', size: { width: 120, height: 200 }, color: '#abcdef' })!
  expect(insideDiameter(legacy)).toBe(108)
  const previous = buildPiece(legacy)
  expect(previous.skin.relaxation).toBe(0.01)
  expect(previous.inertia[1]).toBe(previous.mass * (0.06 ** 2 * 0.9))
  expect(previous.cavity).toEqual(pipe(0.06, 0.06 - 0.006, 0.1))
  expect(buildPiece(roundTrip(legacy))).toStrictEqual(previous)
  const invalid = parseDraft({
    base: 'hatch',
    source: 'blueCargo',
    material: 'constructor',
    size: { width: 20, height: -1 },
    bore: 800,
    bounce: 1,
    rollingResistance: 1,
    spinDecay: 10,
    magnus: 3,
    color: { toString: 'x' },
  })!
  expect(invalid.source).toBeUndefined()
  expect(invalid.material).toBeUndefined()
  expect(invalid.size.height).toBe(limits.thickness.min)
  expect(invalid.bore).toBeLessThan(invalid.size.width)
  expect(invalid.bounce).toBe(limits.bounce.max)
  expect(invalid.rollingResistance).toBeUndefined()
  expect(invalid.magnus).toBeUndefined()
  expect(invalid.spinDecay).toBeUndefined()
  expect(checkPiece(buildPiece(invalid))).toEqual([])
  const ball = parseDraft({
    base: 'ball',
    source: 'tennis',
    drag: -1,
    spinDecay: NaN,
    magnus: 1e6,
    rollingResistance: 1e6,
  })!
  expect(ball.spinDecay).toBe(piece('tennis').spec.spinDecay)
  expect(ball.drag).toBe(0)
  expect(ball.magnus).toBe(limits.magnus.max)
  expect(ball.rollingResistance).toBe(limits.rollingResistance.max)
})
