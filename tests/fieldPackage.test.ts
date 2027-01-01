import { expect, test } from 'bun:test'
import {
  compileFieldPackage,
  readFieldPackage,
  type FieldMesh,
  type FieldPackage,
} from '../shared/game/fieldPackage'
import { surfaces } from '../shared/materials'
import { FieldContacts, stop } from '../shared/physics'
import {
  RigidWorld,
  turn,
  type Fixture,
  type PieceSpec,
  type Shape,
  type Vec3,
} from '../shared/physics/rigid'
import { sequence, Trial, type Start, type TrialField } from '../shared/trial'
import { robot } from '../src/2022/robot'

const empty = {
  version: 1,
  name: 'Practice',
  bounds: [0, 8, -3, 3],
  fixtures: [],
} satisfies FieldPackage
const place = (extra: object = {}) => compileFieldPackage(readFieldPackage({ ...empty, ...extra }))
const box = (at: Vec3, half: Vec3) => ({ at, shape: { type: 'box' as const, half } })
const block = {
  id: 'block',
  at: [4, 0, 0],
  parts: [{ ...box([0, 0.22, 0], [0.25, 0.22, 0.5]), surface: 'steel' }],
} satisfies Fixture
const delivery = {
  id: 'delivery',
  volume: box([4, 0.54, 0], [0.2, 0.15, 0.3]),
  dwell: 0.2,
  clear: true,
  accepts: ['ball'],
}
const sensor = {
  id: 'mouth',
  type: 'passage',
  fixture: 'block',
  pieceRadius: 0.1,
  gates: [{ at: [0, 0.8, 0], normal: [0, -1, 0], radius: 0.25 }],
} as const
const mesh = {
  positions: [3.75, 0.44, -0.5, 4.25, 0.44, -0.5, 4.25, 0.44, 0.5, 3.75, 0.44, 0.5],
  indices: [0, 2, 1, 0, 3, 2],
  groups: [{ start: 0, count: 6, surface: 'steel' }],
} satisfies FieldMesh
const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.1 } }],
  mass: 0.2,
  inertia: [0.0008, 0.0008, 0.0008],
  material: { friction: 0.5, restitution: 0.3 },
  skin: { stiffness: 2000 },
}
const drop = (position: Vec3) => ({ kind: 'ball', position, rotation: [0, 0, 0, 1] as const })
const start = { x: 1.5, z: 0, yaw: 0 }

test('a replay distinguishes a stopped chassis from one driving past a removed post, with no pieces', () => {
  const script = sequence(robot)
  script.hold(200, 'stow', { vx: 2 })
  function drive(fixtures: Fixture[]) {
    const trial = new Trial(
      { place: place({ fixtures }), robot, pieces: {} },
      { robot: start, joints: robot.poses.stow, pieces: [] },
      script.run,
    )
    try {
      while (trial.repeat()) {}
      const hash = trial.hash()
      const x = trial.chassis.x
      trial.rewind(1)
      while (trial.repeat()) {}
      expect(trial.hash()).toBe(hash)
      return { hash, x }
    } finally {
      trial.free()
    }
  }
  const stopped = drive([{ id: 'post', parts: [box([4, 0.5, 0], [0.021, 0.5, 0.021])] }])
  const free = drive([])
  // Driven against it, the foam gives a few millimetres.
  expect(stopped.x).toBeWithin(4 - 0.021 - robot.half, 4 - 0.021 - robot.half + 0.01)
  expect(free.x).toBeGreaterThan(4)
  expect(stopped.hash).not.toBe(free.hash)
})

test('one package stops Swift, supports a ball, scores both passage and rest, and replays', () => {
  const raw = {
    ...empty,
    fixtures: [block],
    mesh,
    spots: { Approach: start },
    regions: [delivery],
    sensors: [sensor],
  }
  const input = structuredClone(raw)
  const pkg = readFieldPackage(input)
  input.mesh.positions[0] = 0
  input.fixtures[0].at[0] = 0
  input.spots.Approach.x = 0
  const field = compileFieldPackage(pkg)
  expect(field.package).toEqual(raw)
  expect(field.physics.surfaces.steel).toEqual(surfaces.steel)
  expect(field.physics.fixtures.map((f) => f.id)).toEqual(['block', 'carpet'])
  const initial: Start = {
    robot: field.spots.Approach,
    joints: robot.poses.stow,
    pieces: [drop([4, 1, 0]), drop([6, 0.6, -1])],
  }
  const script = sequence(robot)
  script.hold(330, 'stow', { vx: 2 })
  function drive(place: TrialField) {
    const trial = new Trial({ place, robot, pieces: { ball } }, initial, script.run)
    try {
      while (trial.repeat()) {}
      expect(trial.chassis.x).toBeWithin(4 - 0.25 - robot.half, 4 - 0.25 - robot.half + 0.01)
      expect(trial.chassis.vx).toBeCloseTo(0, 2)
      expect(trial.pieces[0].position[1]).toBeCloseTo(0.54, 3)
      expect(trial.pieces[1].position[1]).toBeCloseTo(0.1, 3)
      expect(trial.reading(trial.time).contacts[0]?.other).toEqual({ type: 'fixture', id: 'block' })
      const scores = trial.events.filter((event) => event.type === 'scored')
      expect(scores.map((event) => event.region)).toEqual(['mouth', 'delivery'])
      expect(scores[0].piece).toBe(trial.pieces[0].id)
      expect(scores[1].step - scores[0].step).toBeGreaterThan(0.2 * 120)
      return { hash: trial.hash(), scores }
    } finally {
      trial.free()
    }
  }
  const result = drive(field)
  const saved = JSON.parse(JSON.stringify(field.package))
  expect(saved).toEqual(raw)
  expect(drive(compileFieldPackage(readFieldPackage(saved)))).toEqual(result)
})

test('the floor follows offset bounds and only a real full-width floor replaces it', () => {
  const bounds = [5, 21, -8, 0]
  const field = place({ bounds })
  expect(field.center).toEqual({ x: 13, z: -4 })
  expect(field.physics.fixtures[0].parts[0]).toEqual({
    ...box([13, -0.05, -4], [8, 0.05, 4]),
    surface: 'carpet',
  })
  expect(field.package.fixtures).toEqual([])
  const floor = {
    id: 'deck',
    at: [13, -0.1, -4],
    rotation: turn([0, 1, 0], Math.PI / 2),
    parts: [box([0, 0, 0], [4, 0.1, 8])],
  } satisfies Fixture
  expect(place({ bounds, fixtures: [floor] }).physics.fixtures).toEqual([floor])
  const points: Vec3[] = []
  for (const x of [-4, 4])
    for (const y of [-0.1, 0.1]) for (const z of [-8, 8]) points.push([x, y, z])
  const slab = {
    ...floor,
    parts: [{ shape: { type: 'hull', points }, surface: 'plywood' }],
  } satisfies Fixture
  expect(place({ bounds, fixtures: [slab] }).physics.fixtures).toEqual([slab])
  // A disc with a wide enough bounding rectangle still misses the corners.
  const disc = {
    id: 'disc',
    at: [13, -0.1, -4],
    parts: [{ shape: { type: 'cylinder', halfHeight: 0.1, radius: 8 } }],
  }
  expect(place({ bounds, fixtures: [disc] }).physics.fixtures).toHaveLength(2)
  const patch = { id: 'carpet', parts: [{ ...box([8, -0.1, -3], [1, 0.1, 1]), surface: 'carpet' }] }
  const partial = place({ bounds, fixtures: [patch] })
  expect(partial.physics.fixtures.map((f) => f.id)).toEqual(['carpet', 'carpet 2'])
  expect(partial.walls.obstacles).toEqual([])
})

test('contact supports resolve against field fixtures, terrain and the generated floor', () => {
  const panel = { id: 'ramp', at: [2, 0.1, 0], length: 1, width: 2, thickness: 0.04 }
  const data = { fixtures: [block], terrain: [panel] }
  const capture = (fixtures: string[]) => ({
    type: 'occupancy' as const,
    id: 'caught',
    volume: delivery.volume,
    contact: { fixtures, viaPiece: true, clear: true },
  })
  const supports = ['block', 'ramp', 'carpet']
  const field = place({ ...data, sensors: [capture(supports)] })
  supports[0] = 'changed'
  expect(field.sensors).toEqual([capture(['block', 'ramp', 'carpet'])])
  expect(() => place({ ...data, sensors: [capture(['block', 'missing'])] })).toThrow(
    /sensors\[0\]\.contact\.fixtures\[1\].*unknown fixture missing/,
  )
})

test('a real bumper fits between posts despite an overhead rail, sill, moving arm and CAD hardware', () => {
  const gate = {
    id: 'gate',
    parts: [
      box([4, 0.5, -1.5], [0.05, 0.5, 0.8]),
      box([4, 0.5, 1.5], [0.05, 0.5, 0.8]),
      box([4, 1.35, 0], [0.05, 0.05, 2.3]),
      box([4, 0.025, 0], [0.12, 0.025, 0.7]),
      box([4, 0.14, 0.45], [0.008, 0.012, 0.008]),
    ],
  }
  const field = place({ fixtures: [gate, { ...block, moving: true }] })
  expect(field.walls.obstacles).toHaveLength(2)
  expect(field.physics.fixtures[0].parts).toEqual(gate.parts)
  const contacts = new FieldContacts(field.walls)
  const bumper = { ...start, ...stop, half: robot.half, x: 6 }
  contacts.constrain(bumper, start)
  expect(bumper.x).toBe(6)
  const side = { ...bumper, z: 1.5 }
  contacts.constrain(side, { ...start, z: 1.5 })
  expect(side.x).toBeCloseTo(3.95 - robot.half, 6)
})

test('composed box rotations and baked STEP hulls both leave the corners beside a diagonal guard open', () => {
  const diagonal = {
    id: 'bar',
    at: [4, 0.15, -1],
    rotation: turn([0, 1, 0], -Math.PI / 2),
    parts: [{ ...box([1, 0, 0], [1, 0.1, 0.06]), rotation: turn([0, 1, 0], Math.PI / 4) }],
  }
  const points = []
  for (const x of [-1, 1])
    for (const z of [-0.06, 0.06])
      for (const y of [-0.1, 0.1]) points.push([(x - z) * Math.SQRT1_2, y, (x + z) * Math.SQRT1_2])
  const hull = { id: 'bar', at: [4, 0.15, 0], parts: [{ shape: { type: 'hull', points } }] }
  for (const guard of [diagonal, hull]) {
    const { walls } = place({ fixtures: [guard] })
    expect(walls.oriented).toHaveLength(1)
    const [wall] = walls.oriented!
    expect(wall.x).toBeCloseTo(4, 6)
    expect(wall.z).toBeCloseTo(0, 6)
    expect(wall.halfLength! * wall.half).toBeCloseTo(0.06, 6)
    const contacts = new FieldContacts(walls)
    expect(contacts.clearExit({ x: 3.3, z: 0.7, yaw: 0 }, 3.3, 0.7, 0.4)).toBeTrue()
    expect(contacts.clearExit(start, 7, 0, 0.4)).toBeFalse()
  }
})

test('explicit walls override inferred driving contacts and keep the rigid fixtures', () => {
  const walls = {
    obstacles: [[6, 6.1, -2, -1]],
    segments: [[5, -1, 5, 1]],
    oriented: [{ x: 6, z: 2, yaw: 0.4, half: 0.1, halfLength: 0.65 }],
  } satisfies FieldPackage['walls']
  const field = place({ fixtures: [block], walls })
  expect(field.walls).toEqual({ ...walls, bounds: empty.bounds })
  expect(field.physics.fixtures[0]).toEqual(block)
  const contacts = new FieldContacts(field.walls)
  const bumper = { ...start, ...stop, half: 0.45, x: 7 }
  contacts.constrain(bumper, start)
  expect(bumper.x).toBeCloseTo(5 - 0.45, 6)
  expect(place({ fixtures: [block], walls: {} }).walls).toEqual({ bounds: empty.bounds })
})

test('terrain shares the fixture catalog and supports a robot and ball without a flat drive wall', () => {
  const deck = {
    id: 'deck',
    at: [4, 0.2, 0],
    length: 4,
    width: 2,
    thickness: 0.1,
    surface: 'plywood',
  }
  const field = place({ terrain: [deck], spots: { Deck: { x: 3, z: 0, yaw: 0 } } })
  expect(field.walls.obstacles).toEqual([])
  expect(field.physics.fixtures.map((f) => f.id)).toEqual(['carpet', 'deck'])
  const trial = new Trial(
    { place: field, robot, pieces: { ball } },
    {
      robot: field.spots.Deck,
      joints: robot.poses.stow,
      pieces: [drop([5, 0.5, 0])],
    },
  )
  try {
    for (let i = 0; i < 150; i++)
      trial.advance({ ...stop, wheels: 'stop', output: 0, joints: robot.poses.stow })
    expect(trial.robot.chassis.y).toBeWithin(0.198, 0.2005)
    expect(trial.pieces[0].position[1]).toBeCloseTo(0.3, 3)
  } finally {
    trial.free()
  }
})

test('automatic starts seek overhead clearance, allow short lanes and reject blocked or clipped starts', () => {
  const beam = { id: 'beam', parts: [box([2.25, 0.45, 0], [0.4, 0.05, 1])] }
  const field = place({ fixtures: [beam] })
  const p = field.spots['Open carpet']
  const room = new FieldContacts({ bounds: field.walls.bounds, obstacles: [[1.85, 2.65, -1, 1]] })
  expect(room.clearExit(p, p.x + 1.5 * Math.cos(p.yaw), p.z, 1)).toBeTrue()
  expect(place({ bounds: [-0.5, 0.5, -0.5, 0.5] }).spots['Open carpet']).toEqual({
    x: 0,
    z: 0,
    yaw: 0,
  })
  expect(() => place({ walls: { obstacles: [empty.bounds] } })).toThrow(/no clear start/i)
  expect(() => place({ fixtures: [block], spots: { Block: { ...start, x: 4 } } })).toThrow(
    /spots.Block/,
  )
  expect(() => place({ spots: { Edge: { ...start, x: 0.6, yaw: Math.PI / 4 } } })).toThrow(
    /spots.Edge/,
  )
})

test('a lane narrower than the start grid spacing gets a pose facing along the clear axis', () => {
  const { spots, walls } = place({
    walls: {
      obstacles: [
        [0, 1.13, -3, 3],
        [2.14, 8, -3, 3],
      ],
    },
  })
  const p = spots['Open carpet']
  expect(p.x).toBeGreaterThanOrEqual(1.63 - 1e-8)
  expect(p.x).toBeLessThanOrEqual(1.64 + 1e-8)
  expect(p.yaw).toBe(Math.PI / 2)
  expect(new FieldContacts(walls).clearExit(p, p.x, p.z + 1.5, 0.5)).toBeTrue()
})

test('a named mesh group follows a joint without leaving a fixed bumper obstacle behind', () => {
  const slide = {
    id: block.id,
    type: 'slide',
    axis: [1, 0, 0],
    min: 0,
    max: 0.25,
    mass: 4,
  } as const
  const data = { fixtures: [{ ...block, moving: true }], joints: [slide] }
  const named = { ...mesh, groups: mesh.groups.map((g) => ({ ...g, fixture: block.id })) }
  const field = place({ ...data, mesh: named })
  expect(field.package.mesh).toEqual(named)
  expect(field.physics.fixtures.find((f) => f.id === block.id)!.joint).toEqual(slide)
  expect(field.walls.obstacles).toEqual([])
  expect(place(data).package.joints).toEqual([slide])
  const world = new RigidWorld({ ...field.physics, pieces: {} })
  try {
    for (let i = 0; i < 120; i++) {
      world.joints.get(block.id)!.push(10)
      world.step()
    }
    // Its end stop gives a hair under the push.
    expect(world.fixturePose(block.id).position[0]).toBeCloseTo(4.25, 3)
    expect(field.package.fixtures[0].at).toEqual([4, 0, 0])
  } finally {
    world.free()
  }
  expect(() => place({ ...data, mesh })).toThrow(/mesh.groups.*block/)
  const collapsed = { ...named, indices: [1, 1, 1, 0, 0, 2] }
  expect(() => place({ ...data, mesh: collapsed })).toThrow(/nonzero area/)
  expect(() => place({ ...data, fixtures: [block] })).toThrow(/moving fixture/)
  expect(() => place({ ...data, joints: [{ ...slide, axis: [0, 0, 0] }] })).toThrow(/unit axis/)
})

test('all rigid fixture shapes retain their own dimensions, materials and pin options', () => {
  const shapes: Shape[] = [
    { type: 'box', half: [6, 0.1, 0.2], round: 0.02 },
    { type: 'ball', radius: 0.3 },
    { type: 'cylinder', halfHeight: 0.8, radius: 0.05 },
    { type: 'capsule', halfHeight: 0.5, radius: 0.12 },
    { type: 'taper', halfHeight: 0.5, bottom: 0.3, top: 0 },
    { type: 'torus', radius: 0.5, tube: 0.02 },
    {
      type: 'hull',
      points: [
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
    },
  ]
  const parts = shapes.map((shape, i) => ({
    shape,
    at: [i, 2, 0] as const,
    surface: 'aluminum',
    pin: i === 2,
  }))
  const field = place({ fixtures: [{ id: 'stock', parts }] })
  expect(field.physics.fixtures[0].parts).toEqual(parts)
  const world = new RigidWorld({ ...field.physics, pieces: {} })
  world.free()
})

test('untrusted values fail with a path before entering the solver or renderer', () => {
  const part = (shape: unknown) => ({ fixtures: [{ id: 'part', parts: [{ shape }] }] })
  const panel = { id: 'ramp', at: [0, 0, 0], length: 1, width: 2, thickness: 0.04 }
  const bad: [object, RegExp][] = [
    [{ version: '1' }, /version/],
    [{ name: ' ' }, /name/],
    [{ name: 'x'.repeat(257) }, /name/],
    [{ bounds: [1, 0, 0, 3] }, /bounds/],
    [{ bounds: [0, 5, 0, Infinity] }, /bounds/],
    [{ bounds: [0, 5, 0, 41] }, /bounds/],
    [{ bounds: [0, 5, 0, 0.99] }, /bounds/],
    [{ units: 'mm' }, /units/],
    [{ fixtures: {} }, /fixtures/],
    [{ fixtures: [block, block] }, /Duplicate fixture/],
    [{ fixtures: Array(4097) }, /4096/],
    [{ fixtures: [{ id: 'bar', parts: [] }] }, /parts/],
    [{ fixtures: [{ ...block, rotation: [0, 1, 0, 1] }] }, /rotation/],
    [{ fixtures: [{ ...block, moving: 1 }] }, /moving/],
    [
      { fixtures: [{ ...block, parts: [{ ...block.parts[0], surface: 'constructor' }] }] },
      /surface/,
    ],
    [{ fixtures: [{ ...block, parts: [{ ...block.parts[0], pin: 1 }] }] }, /pin/],
    [part({ type: 'box', half: [1, 0, 1] }), /half/],
    [part({ type: 'box', half: [1, 1, 1], round: 1.1 }), /round/],
    [part({ type: 'ball', radius: 0.5, height: 1 }), /height/],
    [part({ type: 'ball', radius: '0.5' }), /radius/],
    [
      part({
        type: 'hull',
        points: [
          [0, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
          [0, 2, 1],
        ],
      }),
      /plane/,
    ],
    [part({ type: 'hull', points: Array(65) }), /64/],
    [part({ type: 'torus', radius: 0.1, tube: 0.1 }), /tube/],
    [part({ type: 'taper', halfHeight: 1, bottom: 0, top: 0 }), /radius/],
    [part({ type: 'invalid' }), /shape.type/],
    [{ spots: JSON.parse('{"__proto__": {"x":1,"z":1,"yaw":0}}') }, /reserved/],
    [{ spots: { Beyond: { ...start, x: 9 } } }, /spots.Beyond/],
    [{ spots: { NaN: { ...start, yaw: NaN } } }, /spots.NaN.yaw/],
    [{ walls: { segments: [[0, 1, 0, 1]] } }, /segments/],
    [{ walls: { obstacles: [[4, 3, -1, 1]] } }, /obstacles/],
    [{ walls: { oriented: [{ ...start, half: 0 }] } }, /half/],
    [{ walls: { bounds: empty.bounds } }, /walls.bounds/],
    [{ regions: [{ ...delivery, dwell: -1 }] }, /dwell/],
    [{ regions: [{ ...delivery, accepts: [] }] }, /accepts/],
    [{ regions: [{ ...delivery, clear: 'yes' }] }, /clear/],
    [{ regions: [{ ...delivery, upright: -1.1 }] }, /upright/],
    [{ sensors: [sensor] }, /unknown fixture/],
    [
      { fixtures: [block], regions: [delivery], sensors: [{ ...sensor, id: 'delivery' }] },
      /duplicates region/,
    ],
    [{ fixtures: [block], terrain: [{ ...panel, id: 'block' }] }, /duplicates fixture/],
    [{ terrain: [{ ...panel, surface: 'typo' }] }, /surface/],
    [{ terrain: [{ ...panel, length: -1 }] }, /length/],
  ]
  for (const [data, issue] of bad)
    expect(() => readFieldPackage({ ...empty, ...data })).toThrow(issue)
  expect(() => readFieldPackage(null)).toThrow(/field/)
  expect(() => readFieldPackage(Object.create(empty))).toThrow(/field/)
})

test('the declared triangle groups cover the whole index buffer exactly once', () => {
  function load(data: object) {
    return readFieldPackage({ ...empty, mesh: { ...mesh, ...data } })
  }
  const first = { start: 0, count: 3, surface: 'aluminum' } as const
  const second = { start: 3, count: 3, surface: 'carpet' } as const
  expect(load({ groups: [first, second] }).mesh?.groups).toEqual([first, second])
  expect(load({ indices: [0, 1, 1, 1, 2, 3] }).mesh?.groups).toEqual(mesh.groups)
  for (const data of [
    { positions: [] },
    { positions: [1, 2, NaN] },
    { positions: [1, 2, 3, 4] },
    { positions: Array(3_000_003) },
    { indices: [0, 1, -1] },
    { indices: [0, 1, 4] },
    { indices: [0, 1, 2.5] },
    { positions: [1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4] },
    { indices: [0, 1, 2, 1, 1, 1], groups: [first, second] },
    { indices: Array(3) },
    { indices: new Uint16Array(mesh.indices) },
    { groups: [] },
    { groups: [first] },
    { groups: [first, first] },
    { groups: [{ ...first, count: 4 }, second] },
    { groups: [{ ...first, count: 0 }, second] },
    { groups: [first, { ...second, count: 6 }] },
    { groups: [first, { ...second, surface: 'unknown' }] },
    { groups: [first, { ...second, fixture: 'missing' }] },
  ])
    expect(() => load(data)).toThrow(/mesh\./)
})

test('a thin STEP post and individual through-tube panels block bumpers and leave a clear lane', () => {
  const radius = 0.1
  const panels = Array.from({ length: 24 }, (_, i) => {
    const angle = (2 * Math.PI * i) / 24
    return {
      ...box(
        [(radius - 0.002) * Math.cos(angle), 0.5, -(radius - 0.002) * Math.sin(angle)],
        [0.002, 0.5, radius * Math.tan(Math.PI / 24)],
      ),
      rotation: turn([0, 1, 0], angle),
    }
  })
  const post = {
    id: 'post',
    at: [4, 0, 1],
    parts: [box([0, 0.5, 0], [0.021, 0.5, 0.021])],
  }
  const field = place({
    fixtures: [
      post,
      { id: 'tube', at: [4, 0, -1], parts: panels },
      { id: 'bolt', parts: [box([4, 0.14, 0], [0.008, 0.012, 0.008])] },
    ],
  })
  const contacts = new FieldContacts(field.walls)
  for (const [z, reach] of [
    [1, 0.021],
    [-1, radius],
  ]) {
    const from = { ...start, z }
    const body = { ...from, ...stop, half: robot.half, x: 6 }
    expect(contacts.clearExit(from, 6, z, robot.half)).toBeFalse()
    contacts.constrain(body, from)
    expect(body.x).toBeCloseTo(4 - reach - robot.half, 5)
  }
  expect(contacts.clearExit(start, 6, 0, robot.half)).toBeTrue()
  expect(() => place({ fixtures: [post], spots: { Bad: { x: 4, z: 1, yaw: 0 } } })).toThrow(
    /spots.Bad/,
  )
})
