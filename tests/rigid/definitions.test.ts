import { expect, test } from 'bun:test'
import {
  checkField,
  checkPiece,
  emptyField,
  loadPhysics,
  RigidWorld,
  softRod,
  type Field,
  type PieceSpec,
  type Shape,
  type Solid,
} from '../../shared/physics/rigid'
import { compile } from '../../shared/physics/rigid/dents'
import { chargedUp, field as grid } from '../../src/2023/pieces'
import { crescendo, note } from '../../src/2024/pieces'
import { bases, buildPiece, startingDraft, type BaseId } from '../../src/bench/pieces'
import { spool, yard } from './otherGames'

function reports(problems: string[], ...paths: string[]) {
  for (const path of paths) expect(problems.join('\n'), path).toContain(path)
}

test('both seasons, bench templates and a new game pass before loading physics', () => {
  for (const field of [emptyField, grid, chargedUp, crescendo, yard, { pieces: {} }])
    expect(checkField(field)).toEqual([])
  for (const id of Object.keys(bases) as BaseId[])
    expect(checkPiece(buildPiece(startingDraft(id, id))), id).toEqual([])
})

test('a field can be borrowed with a different set of pieces', async () => {
  const borrowed = { ...grid, pieces: { spool } }
  reports(checkField(borrowed), 'feeders[0].piece', 'regions[', '.accepts[0]')
  expect(checkField(borrowed, { allowMissingPieces: true })).toEqual([])
  const bad = { ...grid, pieces: { spool: { ...spool, mass: 0 } }, surfaces: {} }
  reports(checkField(bad, { allowMissingPieces: true }), 'pieces.spool.mass', 'Unknown surface')
  await loadPhysics()
  expect(() => new RigidWorld({ pieces: bad.pieces })).toThrow('pieces.spool.mass')
  const world = new RigidWorld(borrowed)
  try {
    expect(() => world.feed(grid.feeders![0].id)).toThrow('Unknown piece')
    expect(world.add('spool')).toBe(1)
  } finally {
    world.free()
  }
})

test('a bad material, pose, inertia and local skin are reported together by path', () => {
  const pellet: PieceSpec = {
    ...spool,
    mass: Infinity,
    center: [NaN, 0, 0],
    inertia: [0, -1, NaN],
    axis: [0, 0.1, 0],
    material: { friction: -1, restitution: 1.1 },
    drag: -0.1,
    skin: { stiffness: 0, firm: 0, relaxation: -1 },
    body: [{ shape: { type: 'ball', radius: 0.1 }, skin: { stiffness: Infinity } }],
  }
  reports(
    checkField({ pieces: { pellet } }),
    'pieces.pellet.body[0].skin.stiffness',
    'pieces.pellet.mass',
    'center',
    'inertia[0]',
    'inertia[1]',
    'inertia[2]',
    'axis',
    'material.friction',
    'material.restitution',
    'drag',
    'skin.stiffness',
    'skin.firm',
    'skin.relaxation',
  )
  reports(checkPiece({ ...spool, inertia: [1, 3, 1] }), 'inertia')
  reports(checkPiece({ ...spool, body: [], cavity: [] }), 'body', 'cavity')
})

test('rolling and spin effects require one rigid ball balanced about its own center', () => {
  const ball = buildPiece(startingDraft('ball', 'Practice ball'))
  const center = [0.1, 0.02, -0.03] as const
  const offset = { ...ball.body[0], at: center }
  for (const key of ['rollingResistance', 'spinFriction', 'magnus', 'spinDecay'] as const) {
    for (const invalid of [-1, Infinity, NaN]) reports(checkPiece({ ...ball, [key]: invalid }), key)
    expect(checkPiece({ ...note, [key]: 0 })).toEqual([])
    const active = { ...ball, [key]: 0.02 }
    expect(checkPiece(active)).toEqual([])
    expect(checkPiece({ ...active, body: [offset], center })).toEqual([])
    reports(checkPiece({ ...active, center }), key, 'center')
    reports(checkPiece({ ...active, body: [offset] }), key, 'center')
    reports(checkPiece({ ...active, inertia: [1, 1, 1.1] }), key, 'inertia')
    reports(checkPiece({ ...active, body: [...ball.body, ...ball.body] }), key, 'ball')
    reports(checkPiece({ ...active, body: [spool.body[0]] }), key, 'ball')
    reports(checkPiece({ ...note, [key]: 0.1 }), key, 'bends')
  }
})

test('solid geometry is checked on the outside, in cavities and on the field', () => {
  const bad: Shape[] = [
    { type: 'box', half: [0.1, 0.2, 0.1], round: 0.3 },
    { type: 'cylinder', halfHeight: 0, radius: 1 },
    { type: 'ball', radius: NaN },
    { type: 'capsule', halfHeight: -0.1, radius: 1 },
    { type: 'torus', radius: 0.1, tube: 0.2 },
    { type: 'taper', halfHeight: 1, bottom: 0, top: 0 },
    {
      type: 'hull',
      points: [
        [0, 0, 0],
        [1, 0, 0],
        [1, 0, 1],
        [0, 0, 1],
      ],
    },
    { type: 'mesh' } as unknown as Shape,
  ]
  for (const shape of bad) {
    const solid = { shape }
    reports(
      checkPiece({ ...spool, body: [solid], cavity: [solid] }),
      'body[0].shape',
      'cavity[0].shape',
    )
    reports(
      checkField({
        fixtures: [{ id: 'hub', parts: [solid] }],
        regions: [{ id: 'hub', volume: solid }],
      }),
      'fixtures[0].parts[0].shape',
      'regions[0].volume.shape',
    )
  }
  const body: Solid[] = [
    { shape: { type: 'taper', halfHeight: 0.3, bottom: 0.1, top: 0 } },
    { shape: { type: 'torus', radius: 0.1, tube: 0.02 } },
  ]
  expect(checkPiece({ ...spool, body })).toEqual([])
})

test('generated lists report unfilled slots instead of skipping them', () => {
  const body = Array(2).map(() => spool.body[0])
  reports(checkPiece({ ...spool, body }), 'body[0]', 'body[1]')
  const fixtures = Array(2).map(() => ({ id: 'panel', parts: body }))
  fixtures[1] = { id: 'panel', parts: body }
  reports(checkField({ fixtures }), 'fixtures[0]', 'fixtures[1].parts[0]')
})

test('bends may loop but must connect every solid with usable springs', () => {
  const rod = { ...spool, ...softRod(1, 0.02, { young: 1e5 }, 4) }
  const [first, middle, last] = rod.bends!
  expect(checkPiece(rod)).toEqual([])
  expect(checkPiece(note)).toEqual([])
  reports(checkPiece({ ...rod, bends: [first, last] }), 'body[2]', 'has to be joined')
  reports(checkPiece({ ...rod, cavity: spool.body }), 'cavity')
  reports(checkPiece({ ...rod, bends: [] }), 'bends')
  reports(
    checkPiece({ ...rod, bends: [first, middle, last, { ...first, between: [1, 0] }] }),
    'bends[3].between',
  )
  const problems = checkPiece({
    ...rod,
    bends: [
      { ...first, between: [0, 40], along: [1, 0, 1], at: [0, NaN, 0] },
      { ...middle, between: [1, 1], bend: -1, twist: Infinity },
      { ...last, between: [0.5, 3], firm: 0, relaxation: -1 },
    ],
  })
  reports(
    problems,
    '0 and 40',
    'bends[0].at',
    'bends[0].along',
    'bends[1].between',
    'bends[1].bend',
    'bends[1].twist',
    'bends[2].between',
    'bends[2].firm',
    'bends[2].relaxation',
  )
})

test('undefined spring settings keep the defaults for a piece, a local skin and a joint', () => {
  const rod = { ...spool, ...softRod(0.5, 0.02, { young: 1e5 }, 3) }
  const unset = { firm: undefined, relaxation: undefined }
  const skin = { ...rod.skin, ...unset }
  const custom: PieceSpec = {
    ...rod,
    skin,
    body: rod.body.map((part, i) => (i === 0 ? { ...part, skin } : part)),
    bends: rod.bends!.map((joint) => ({ ...joint, ...unset })),
  }
  expect(checkPiece(custom)).toEqual([])
  const actual = compile(custom)
  const expected = compile(rod)
  actual.parts.forEach(({ skin, firm }, i) => {
    expect(skin).toEqual(expected.parts[i].skin)
    expect(firm).toBeGreaterThan(0)
  })
  expect(actual.chain!.joints).toEqual(expected.chain!.joints)
})

test('each field collection has its own names and checks references against own keys', () => {
  for (const rate of [1e-40, 1e50, NaN, Infinity, -60]) reports(checkField({ rate }), 'rate')
  const volume: Solid = { shape: { type: 'ball', radius: 0.3 } }
  const name = 'loading bay'
  const field: Field = {
    fixtures: [{ id: name, parts: [volume] }],
    regions: [{ id: name, volume, accepts: ['spool'], dwell: 0, upright: -1 }],
    feeders: [{ id: name, piece: 'spool', at: [0, 0, 0], supply: 0 }],
  }
  expect(checkField({ ...field, pieces: { spool } })).toEqual([])
  const problems = checkField({
    rate: 0,
    pieces: { spool },
    robot: { friction: -1, restitution: 0 },
    surfaces: { wood: { friction: 1, restitution: NaN } },
    fixtures: [
      ...field.fixtures!,
      {
        id: name,
        at: [0, 0, Infinity],
        parts: [{ ...volume, surface: 'constructor', rotation: [0, 0, 0, 0] }],
      },
      { id: ' ', parts: [] },
    ],
    regions: [
      ...field.regions!,
      { id: name, volume, accepts: ['toString'], dwell: -1, upright: 1.1 },
    ],
    feeders: [
      ...field.feeders!,
      {
        id: name,
        piece: 'constructor',
        at: [0, NaN, 0],
        rotation: [1, 2, 3, 4],
        velocity: [0, Infinity, 0],
        spin: [NaN, 0, 0],
        supply: 1.5,
      },
    ],
  })
  reports(
    problems,
    'rate',
    'robot.friction',
    'surfaces.wood.restitution',
    'fixtures[1].id',
    'fixtures[1].at',
    'fixtures[1].parts[0].surface',
    'fixtures[1].parts[0].rotation',
    'fixtures[2].id',
    'fixtures[2].parts',
    'regions[1].id',
    'regions[1].accepts[0]',
    'regions[1].dwell',
    'regions[1].upright',
    'feeders[1].id',
    'feeders[1].piece',
    'feeders[1].at',
    'feeders[1].rotation',
    'feeders[1].velocity',
    'feeders[1].spin',
    'feeders[1].supply',
  )
})
