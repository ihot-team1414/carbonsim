import { expect, test } from 'bun:test'
import {
  apertureClearance,
  readScoringSensors,
  ScoringSensors,
  type Aperture,
  type ScoringSensor,
  type SensorEvent,
  type SensorSample,
} from '../shared/game/sensors'
import { RigidWorld, turn, type PieceSpec, type Pose, type Vec3 } from '../shared/physics/rigid'
import { identity } from '../shared/physics/rigid/math'
import { forklift, yard } from './rigid/otherGames'

const x: Vec3 = [1, 0, 0],
  y: Vec3 = [0, 1, 0],
  z: Vec3 = [0, 0, 1],
  zero: Vec3 = [0, 0, 0]
const gate = (at: number): Aperture => ({ at: [at, 0, 0], normal: x, radius: 0.3 })
const goal = { type: 'passage', id: 'goal', gates: [gate(0)], accepts: ['ball'] } as const
const bin = {
  type: 'occupancy',
  id: 'bin',
  volume: { shape: { type: 'ball', radius: 0.25 } },
} as const
const capture = { ...bin, contact: { fixtures: ['basket', 'tray'] } } as const
const tray = { type: 'fixture', id: 'tray' } as const
const pose = (position: Vec3, angle = 0): Pose => ({ position, rotation: turn(z, angle) })
const ball = (at: number, id = 0, height = 0, depth = 0) => ({
  id,
  kind: 'ball',
  ...pose([at, height, depth]),
})
const frame = (time: number, ...pieces: SensorSample['pieces']) => ({
  time,
  pieces,
})

test('high-speed passage uses actual ordered intersection times and world positions', () => {
  const normal: Vec3 = [0.6, 0.8, 0]
  const point = (distance: number): Vec3 => [1 + 0.6 * distance, 2 + 0.8 * distance, 3]
  const gates = [-0.07, 0, 0.023].map((d) => ({ at: point(d), normal, radius: 0.05 }))
  const sensors = new ScoringSensors([
    { ...goal, gates, pieceRadius: 0.05 },
    { ...goal, id: 'wrong order', gates: gates.toReversed() },
  ])
  const shot = (t: number, d: number) => frame(t, { ...ball(0), position: point(d) })
  expect(sensors.sample(shot(7, -2))).toEqual([])
  const events = sensors.sample(shot(7.01, 3))
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({ type: 'passage', sensor: 'goal', piece: 0, kind: 'ball' })
  expect(events[0].time).toBeCloseTo(7 + (2.023 / 5) * 0.01, 12)
  point(0.023).forEach((v, i) => expect(events[0].position[i]).toBeCloseTo(v, 11))
  expect(sensors.sample(shot(7.02, -3))).toEqual([])
  expect(() => sensors.occupants('goal')).toThrow(/occupancy/)
})

test('inclusive circular and rectangular clearances reject clipping either edge and wrong kinds', () => {
  const sensors = new ScoringSensors([
    { ...goal, pieceRadius: 0.05 },
    {
      ...goal,
      id: 'slot',
      pieceRadius: 0.05,
      gates: [{ at: zero, normal: x, across: z, half: [0.25, 0.2] }],
    },
  ])
  const shots = (time: number, p: number) =>
    frame(
      time,
      ball(p, 8, 0.15, 0.2),
      ball(p, 7, 0.15, 0.20001),
      ball(p, 6, 0.15001, 0.2),
      ball(p, 4, 0.16, 0),
      { ...ball(p, 1), kind: 'disc' },
      ball(p * 2, 3),
    )
  sensors.sample(shots(0, -1))
  const events = sensors.sample(shots(1, 0))
  expect(events.map(({ sensor, piece }) => [sensor, piece])).toEqual([
    ['goal', 3],
    ['slot', 3],
    ['goal', 4],
    ['goal', 8],
    ['slot', 8],
  ])
  expect(sensors.sample(shots(1, 0))).toEqual([])
  expect(sensors.sample(shots(2, 1))).toEqual([])
  expect(sensors.sample(shots(3, -1))).toEqual([])
})

test('a beam needs its mouth, a rebound stays latched, and a fresh upstream shot counts', () => {
  const sensors = new ScoringSensors([{ ...goal, gates: [gate(0), gate(1)], rearm: 0.3 }])
  let time = 0
  const read = (p: number, h = 0) => sensors.sample(frame(time++, ball(p, 0, h)))
  expect(read(0.5)).toEqual([])
  expect(read(2)).toEqual([])
  expect(read(-1)).toEqual([])
  expect(read(0.5)).toEqual([])
  expect(read(-0.1, 1)).toEqual([]) // backed out
  expect(read(0.5)).toEqual([]) // missed the mouth
  expect(read(2)).toEqual([])
  expect(read(-1)).toEqual([])
  expect(read(0)).toEqual([])
  expect(read(0)).toEqual([])
  expect(read(1)).toHaveLength(1)
  expect(read(-0.299)).toEqual([])
  expect(read(1.1)).toEqual([])
  expect(read(-0.3)).toEqual([])
  expect(read(1.1)).toHaveLength(1)
  sensors.reset()
  expect(sensors.sample(frame(0, ball(0)))).toEqual([])
  expect(sensors.sample(frame(1, ball(2)))).toEqual([])
})

test('grips, gates, removals and teleports interrupt transit even when the same id returns', () => {
  const sensors = new ScoringSensors([{ ...goal, gates: [gate(0), gate(1)] }, bin])
  for (const gap of [
    frame(2, { ...ball(0.1), holder: 0 }),
    frame(2, { ...ball(0.1), gate: 'infeed' }),
    frame(2),
    frame(2, { ...ball(0.1), kind: 'disc', holder: 1 }),
  ]) {
    sensors.reset()
    sensors.sample(frame(0, ball(-1)))
    sensors.sample(frame(1, ball(0.1)))
    expect(sensors.occupants('bin')).toEqual([0])
    expect(sensors.sample(gap)).toEqual([])
    expect(sensors.occupants('bin')).toEqual([])
    expect(sensors.sample(frame(3, ball(2)))).toEqual([])
  }
  sensors.reset()
  sensors.sample(frame(0, ball(-1)))
  expect(sensors.sample(frame(0, ball(2)))).toEqual([])
  sensors.sample(frame(1, ball(-1), ball(-1, 1)))
  sensors.reset(0)
  expect(sensors.sample(frame(2, ball(2), ball(2, 1))).map((e) => e.piece)).toEqual([1, 1])
})

test('a swept visit can qualify and leave between ticks, independently of current occupancy', () => {
  const sensors = new ScoringSensors([
    { ...bin, pieceRadius: 0.05, dwell: 0.1 },
    { ...bin, id: 'too brief', pieceRadius: 0.05, dwell: 0.201 },
    {
      ...bin,
      id: 'tray',
      pieceRadius: 0.05,
      volume: { shape: { type: 'box', half: [0.2, 0.1, 0.1] } },
    },
    {
      ...bin,
      id: 'tube',
      pieceRadius: 0.05,
      volume: {
        rotation: turn(z, Math.PI / 2),
        shape: { type: 'cylinder', radius: 0.1, halfHeight: 0.15 },
      },
    },
  ])
  sensors.sample(frame(0, ball(-1)))
  const events = sensors.sample(frame(1, ball(1)))
  expect(events.map((e) => e.sensor)).toEqual(['tray', 'tube', 'bin'])
  for (const [i, time] of [0.425, 0.45, 0.5].entries()) {
    expect(events[i].time).toBeCloseTo(time, 12)
    expect(events[i].position[0]).toBeCloseTo(2 * time - 1, 12)
    expect(sensors.occupants(events[i].sensor)).toEqual([])
  }
  sensors.reset()
  sensors.sample(frame(0, ball(-1, 0, 0.2))) // single tangent to the sphere
  expect(sensors.sample(frame(1, ball(1, 0, 0.2)))).toEqual([])
})

test('dwell starts at entry, is continuous and is lost on exit or pickup', () => {
  const sensors = new ScoringSensors([{ ...bin, dwell: 0.4 }])
  expect(sensors.sample(frame(0, ball(-0.5), ball(0, 2)))).toEqual([])
  expect(sensors.sample(frame(0.5, ball(0), ball(0, 2))).map((e) => e.time)).toEqual([0.4])
  expect(sensors.occupants('bin')).toEqual([2])
  expect(sensors.sample(frame(0.6, ball(0.5), ball(0, 2)))).toEqual([])
  expect(sensors.sample(frame(1, ball(0), { ...ball(0, 2), holder: 0 }))).toEqual([])
  expect(sensors.occupants('bin')).toEqual([])
  expect(sensors.sample(frame(1.3, ball(0), ball(0, 2)))[0].time).toBeCloseTo(1.2, 12)
  expect(sensors.sample(frame(1.9, ball(0), ball(0, 2)))).toHaveLength(1)
  expect(sensors.occupants('bin')).toEqual([0, 2])
  expect(sensors.sample(frame(2, ball(0), ball(0, 2)))).toEqual([])
  expect(sensors.occupants('bin')).toEqual([0, 2])
})

test('contact starts and completes dwell only at observed ticks and re-arms at a fixed pose', () => {
  const sensors = new ScoringSensors([capture, { ...capture, id: 'caught', dwell: 0.1 }])
  const read = (time: number, x: number, force: number, fixture = 'tray') =>
    sensors.sample({
      ...frame(time, ball(x)),
      contacts: () => [{ other: { type: 'fixture', id: fixture }, force }],
      touching: () => [tray],
    })
  expect(read(0, -1, 1)).toEqual([])
  expect(read(0.2, 1, 1)).toEqual([]) // a swept visit between samples earns nothing
  expect(read(0.5, 0, 1)).toMatchObject([{ sensor: 'bin', time: 0.5 }])
  expect(read(0.63, 0, 0)).toEqual([]) // loss, even though the timer would have expired
  expect(sensors.occupants('bin')).toEqual([])
  expect(read(0.64, 0, 1, 'rail')).toEqual([])
  expect(read(0.7, 0, 1)).toMatchObject([{ sensor: 'bin', time: 0.7 }])
  expect(read(0.76, 0, 1)).toEqual([])
  expect(read(0.815, 0.04, 1, 'basket')).toMatchObject([
    { sensor: 'caught', time: 0.815, position: [0.04, 0, 0] },
  ])
  expect(read(0.815, 0.04, 1)).toEqual([])
  expect(sensors.occupants('caught')).toEqual([0])
  expect(read(1, 0.26, 1)).toEqual([])
  expect(sensors.occupants('caught')).toEqual([])
  expect(read(1.2, 0.04, 1)).toMatchObject([{ sensor: 'bin', time: 1.2 }])
  expect(read(1.31, 0.04, 1)).toMatchObject([{ sensor: 'caught', time: 1.31 }])
})

test('both loads through one loose neighbour of the same kind must be present on this tick', () => {
  const sensors = new ScoringSensors([
    capture,
    { ...capture, id: 'stack', contact: { fixtures: ['tray'], viaPiece: true } },
  ])
  const support = ball(0.3)
  let time = 0
  const read = (other: SensorSample['pieces'][number], first = 1, second = 1) =>
    sensors.sample({
      ...frame(time++, ball(0.23, 1), other),
      contacts: (id) =>
        id === 1
          ? [{ other: { type: 'piece', id: 0 }, force: first }]
          : [{ other: tray, force: second }],
    })
  expect(read({ ...support, holder: 0 })).toEqual([])
  expect(read({ ...support, gate: 'feeder' })).toEqual([])
  expect(read({ ...support, kind: 'disc' })).toEqual([])
  expect(read(support, 0)).toEqual([])
  expect(read(support, 1, 0)).toEqual([])
  expect(read(support)).toMatchObject([{ sensor: 'stack', piece: 1 }])
  expect(read(support, 1, 0)).toEqual([])
  expect(sensors.occupants('stack')).toEqual([])
})

test('a supported piece must fit and align in the current fixture pose, clear of grips and gates', () => {
  const sensors = new ScoringSensors([
    {
      ...capture,
      fixture: 'arm',
      pieceRadius: 0.05,
      alignment: { axis: y, target: y, maxAngle: 0.01 },
    },
  ])
  let time = 0
  const read = (piece: SensorSample['pieces'][number]) =>
    sensors.sample(
      { ...frame(time++, piece), contacts: () => [{ other: tray, force: 1 }] },
      { arm: pose(x, Math.PI / 2) },
    )
  const piece = { ...ball(1.2), rotation: turn(z, Math.PI / 2) }
  expect(read(ball(1))).toEqual([])
  expect(read({ ...piece, position: [1.201, 0, 0] })).toEqual([])
  for (const gap of [{ holder: 0 }, { gate: 'hand' }]) {
    expect(read(piece)).toHaveLength(1)
    expect(read({ ...piece, ...gap })).toEqual([])
    expect(sensors.occupants('bin')).toEqual([])
  }
})

test('a tangent or near miss cannot qualify a visit at the midpoint of a long sweep', () => {
  for (const height of [0.25, 0.25 + 1e-13, 0.25 + 1e-12]) {
    const sensors = new ScoringSensors([bin, { ...bin, id: 'dwell', dwell: 0.1 }])
    sensors.sample(frame(0, ball(-1, 0, height)))
    expect(sensors.sample(frame(1, ball(1, 0, height)))).toEqual([])
  }
})

test('piece attitude at the crossing and throughout a visit follows the short quaternion arc', () => {
  const alignment = { axis: y, target: y, maxAngle: 2 * Math.atan(0.5 / Math.sqrt(3)) }
  const sensors = new ScoringSensors([
    { ...goal, alignment: { ...alignment, maxAngle: 0 } },
    { ...bin, alignment, dwell: 0.1 },
    { ...bin, id: 'either', alignment: { ...alignment, bidirectional: true } },
  ])
  const p = (angle: number, id: number, x: number) => ({ ...ball(x, id), rotation: turn(z, angle) })
  sensors.sample(frame(0, p(-Math.PI / 3, 0, -1), p(-Math.PI / 3, 1, 0)))
  const events = sensors.sample(frame(1, p(Math.PI / 3, 0, 1), p(Math.PI / 3, 1, 0)))
  const stationary = events.filter((e) => e.piece === 1)
  expect(stationary.map((e) => e.sensor)).toEqual(['either', 'bin'])
  expect(stationary[0].time).toBeCloseTo(0.25, 12)
  expect(stationary[1].time).toBeCloseTo(0.35, 12)
  expect(events.filter((e) => e.sensor === 'goal').map((e) => e.time)).toEqual([0.5])
  expect(sensors.occupants('bin')).toEqual([])
  sensors.reset()
  expect(sensors.sample(frame(0, p(Math.PI, 0, 0))).map((e) => e.sensor)).toEqual(['either'])
  expect(sensors.sample(frame(1, p(-Math.PI, 0, 0)))).toEqual([])
})

test('two aligned endpoints cannot hide an intervening tilt or a sideways crossing', () => {
  const alignment = { axis: y, target: y, maxAngle: 0.1, bidirectional: true }
  const sensors = new ScoringSensors([
    { ...bin, dwell: 0.1, alignment },
    { ...goal, alignment },
  ])
  const inverted = turn(z, Math.PI)
  sensors.sample(frame(0, ball(0), ball(-1, 1)))
  const end = [
    { ...ball(0), rotation: inverted },
    { ...ball(1, 1), rotation: inverted },
  ]
  expect(sensors.sample(frame(1, ...end))).toEqual([])
  expect(sensors.occupants('bin')).toEqual([])
  const [visit] = sensors.sample(frame(1.2, ...end))
  expect(visit.time).toBeCloseTo(1 / (1 + Math.tan(0.05)) + 0.1, 12)
  expect(sensors.occupants('bin')).toEqual([0])
})

test('turning targets can sweep over a stationary piece and back while both endpoints miss', () => {
  const sensors = new ScoringSensors([
    {
      ...goal,
      fixture: 'arm',
      gates: [{ at: [0.75, Math.sqrt(7) / 4, 0], normal: x, radius: 0.01 }],
    },
    { ...bin, fixture: 'arm', volume: { at: x, shape: { type: 'ball', radius: 0.1 } } },
  ])
  const arm = pose(zero, -Math.PI / 3)
  expect(sensors.sample(frame(0, ball(1)), { arm })).toEqual([])
  arm.rotation = turn(z, Math.PI / 3)
  const events = sensors.sample(frame(1, ball(1)), { arm })
  expect(events.map((e) => e.sensor)).toEqual(['goal', 'bin'])
  expect(events[0].time).toBeCloseTo((1 - Math.sqrt(3 / 7)) / 2, 12)
  expect(events[1].time).toBeCloseTo((1 - 0.1 * Math.sqrt(3 / 3.99)) / 2, 12)
  expect(events[0].position).toEqual(x)
  expect(sensors.occupants('bin')).toEqual([])
})

const foam: PieceSpec = {
  body: [{ shape: { type: 'ball', radius: 0.04 } }],
  mass: 0.12,
  inertia: [0.0000768, 0.0000768, 0.0000768],
  material: { friction: 0.5, restitution: 0.4 },
  skin: { stiffness: 1500 },
}

test('a real stack ignores the predictive gap, scores only one layer above the tray and replays', () => {
  const world = new RigidWorld({
    rate: 120,
    pieces: { ball: foam },
    fixtures: [
      { id: 'tray', at: [0, -0.02, 0], parts: [{ shape: { type: 'box', half: [1, 0.02, 1] } }] },
    ],
  })
  const definitions = [
    capture,
    {
      ...bin,
      id: 'stack',
      dwell: 0.04,
      contact: { fixtures: ['tray'], viaPiece: true, clear: true },
    },
  ]
  const sensors = new ScoringSensors(definitions)
  let copy: RigidWorld | undefined
  try {
    const [bottom, middle, top] = [0.05, 0.13, 0.21].map((h) =>
      world.add('ball', { position: [0, h, 0] }),
    )
    expect(sensors.sample(world)).toEqual([])
    world.step()
    expect(world.touching(bottom)).toContainEqual(tray)
    expect(world.contacts(bottom)).toEqual([])
    expect(sensors.sample(world)).toEqual([])
    while (!sensors.occupants('bin').length && world.time < 0.1) {
      world.step()
      sensors.sample(world)
    }
    expect(sensors.occupants('bin')).toEqual([bottom])
    expect(world.contacts(top).some((c) => c.other.id === middle && c.force > 0)).toBeTrue()
    const start = world.time
    copy = world.fork()
    const restored = new ScoringSensors(definitions)
    restored.restore(sensors.save())
    expect(restored.sample(copy)).toEqual([])
    expect(restored.occupants('bin')).toEqual([bottom])
    const events: SensorEvent[] = []
    for (let i = 0; i < 10; i++) {
      world.step()
      copy.step()
      const next = sensors.sample(world)
      expect(restored.sample(copy)).toEqual(next)
      expect(copy.hash()).toEqual(world.hash())
      events.push(...next)
    }
    expect(events.map((e) => e.piece)).toEqual([bottom, middle])
    for (const event of events) expect(event.time).toBeCloseTo(start + 5 * world.dt, 12)
    expect(restored.occupants('stack')).toEqual([bottom, middle])
    restored.restore(sensors.save())
    expect(restored.sample(copy)).toEqual([])
    expect(restored.occupants('stack')).toEqual([bottom, middle])
  } finally {
    copy?.free()
    world.free()
  }
})

test('clear distinguishes a pressing plate and loaded rollers from a nearby robot with no grip', () => {
  for (const mode of ['plate', 'rollers', 'gap']) {
    const world = new RigidWorld(yard)
    try {
      const lift = world.addRobot(
        mode === 'rollers' ? { ...forklift, colliders: [] } : { ...forklift, rollers: [] },
        { x: 0, z: 0, yaw: 0 },
        'low',
      )
      const x = mode === 'plate' ? 0.613 : mode === 'rollers' ? 0.62 : 0.625
      const id = world.add('spool', { position: [x, 0, 0] })
      const floor = { ...bin, volume: { ...bin.volume, at: [x, 0, 0] as Vec3 } }
      const sensors = new ScoringSensors([
        { ...floor, contact: { fixtures: ['floor'] } },
        { ...floor, id: 'clear', contact: { fixtures: ['floor'], clear: true } },
      ])
      world.step()
      expect(world.get(id)?.holder).toBeUndefined()
      expect(world.touching(id).some((other) => other.type === 'robot')).toBeTrue()
      expect(world.contacts(id).some((c) => c.other.type === 'robot' && c.force > 0)).toBe(
        mode === 'plate',
      )
      expect(lift.gripping.some((g) => g.piece === id && g.force > 0)).toBe(mode === 'rollers')
      sensors.sample(world)
      expect(sensors.occupants('bin')).toEqual([id])
      expect(sensors.occupants('clear')).toEqual(mode === 'gap' ? [id] : [])
    } finally {
      world.free()
    }
  }
})

test('body clearance uses each specimen once, with the sample as receiver, and rejects unsupported gauges', () => {
  const definitions: ScoringSensor[] = [
    { ...goal, gates: [{ ...gate(0), radius: 0.05 }], pieceRadius: 'body' },
    {
      ...bin,
      accepts: ['ball'],
      volume: { shape: { type: 'ball', radius: 0.05 } },
      pieceRadius: 'body',
    },
  ]
  const sensors = new ScoringSensors(definitions)
  const sample = {
    ...frame(0, ball(-1), ball(-1, 1), { ...ball(-1, 2), kind: 'cube' }),
    radii: [0.04, 0.06],
    calls: 0,
    pieceSpec(id: number): PieceSpec {
      this.calls++
      return { ...foam, body: [{ shape: { type: 'ball', radius: this.radii[id] } }] }
    },
  }
  expect(() => sensors.sample(frame(0, ball(-1)))).toThrow(/pieceSpec/)
  expect(() =>
    sensors.sample({
      ...frame(0, ball(0)),
      pieceSpec: () => ({
        ...foam,
        body: [{ shape: { type: 'box', half: [0.03, 0.03, 0.03] } }],
      }),
    }),
  ).toThrow(/single ball/)
  expect(sensors.sample(sample)).toEqual([])
  sample.time = 1
  sample.pieces = [ball(0), ball(0, 1)]
  expect(sensors.sample(sample).map((e) => [e.piece, e.sensor])).toEqual([
    [0, 'bin'],
    [0, 'goal'],
  ])
  expect(sample.calls).toBe(4)
  expect(sensors.occupants('bin')).toEqual([0])
  expect(apertureClearance(gate(0), [2, 0.3, 0.4])).toBeCloseTo(-0.2, 12)
  expect(
    apertureClearance({ at: zero, normal: x, across: y, half: [0.4, 0.2] }, [9, 0, -0.12]),
  ).toBeCloseTo(0.08, 12)
})

test('the same shot with two size variants scores both centres but only the smaller body fits', () => {
  const world = new RigidWorld({
    pieces: { ball: foam },
    variation: { seed: 19, profiles: { ball: { size: [0.9, 1.1] } } },
  })
  try {
    const shots = [-0.25, 0.25]
      .map((depth) => {
        const id = world.add('ball', { position: [-0.1, 1, depth], velocity: [24, 0, 0] })
        const { shape } = world.pieceSpec(id).body[0]
        if (shape.type !== 'ball') throw new Error('Expected a simulated ball')
        return { id, radius: shape.radius }
      })
      .sort((a, b) => a.radius - b.radius)
    const [small, large] = shots
    expect(small.radius).toBeLessThan(large.radius)
    const width = 0.25 + (small.radius + large.radius) / 2
    const gates: Aperture[] = [{ at: y, normal: x, across: z, half: [width, 0.2] }]
    const sensors = new ScoringSensors([
      { ...goal, gates },
      { ...goal, id: 'fit', gates, pieceRadius: 'body' },
      {
        ...bin,
        pieceRadius: 'body',
        volume: { at: y, shape: { type: 'box', half: [0.1, 0.2, width] } },
      },
    ])
    expect(sensors.sample(world)).toEqual([])
    world.step()
    const events = sensors.sample(world)
    expect(events.filter((e) => e.sensor === 'goal')).toHaveLength(2)
    expect(events.filter((e) => e.sensor !== 'goal').map((e) => [e.sensor, e.piece])).toEqual([
      ['bin', small.id],
      ['fit', small.id],
    ])
  } finally {
    world.free()
  }
})

test('a real wall stops a shot, while a free ball crosses two beams and a 10 mm zone in a tick', () => {
  const world = new RigidWorld({
    pieces: { ball: foam },
    fixtures: [
      { id: 'block', at: [0, 1, 0], parts: [{ shape: { type: 'box', half: [0.02, 0.4, 0.11] } }] },
    ],
  })
  try {
    const sensors = new ScoringSensors([
      {
        ...goal,
        pieceRadius: 0.04,
        gates: [0.12, 0.2].map((d) => ({ at: [d, 1, 0] as Vec3, normal: x, radius: 0.4 })),
      },
      {
        ...bin,
        pieceRadius: 0.04,
        dwell: 0.0001,
        volume: { at: [0.2, 1, 0.3], shape: { type: 'box', half: [0.045, 0.05, 0.055] } },
      },
    ])
    const launch = (depth: number) =>
      world.add('ball', { position: [-0.25, 1, depth], velocity: [36, 0, 0] })
    const blocked = launch(0),
      free = launch(0.3)
    const events = sensors.sample(world)
    for (let i = 0; i < 6; i++) {
      world.step()
      events.push(...sensors.sample(world))
    }
    expect(world.get(blocked)!.position[0]).toBeLessThan(0)
    expect(world.get(free)!.position[0]).toBeGreaterThan(1)
    expect(events.map((e) => [e.sensor, e.piece])).toEqual([
      ['bin', free],
      ['goal', free],
    ])
    expect(events[0].time).toBeCloseTo(0.445 / 36 + 0.0001, 7)
    expect(events[1].time).toBeCloseTo(0.45 / 36, 7)
    expect(events[1].position[0]).toBeCloseTo(0.2, 12)
    expect(sensors.occupants('bin')).toEqual([])
  } finally {
    world.free()
  }
})

test('a feeder can carry the body through the goal, then release for a legal first-tick shot', () => {
  const world = new RigidWorld({
    pieces: { ball: foam },
    feeders: [{ id: 'hand', piece: 'ball', at: [-0.1, 1, 0], gate: true }],
  })
  try {
    const sensors = new ScoringSensors([
      { ...goal, gates: [{ at: y, normal: x, radius: 0.15 }] },
      { ...bin, volume: { ...bin.volume, at: y } },
    ])
    const id = world.feed('hand')!
    expect(sensors.sample(world)).toEqual([])
    for (const p of [0.1, -0.1]) {
      world.present('hand', { position: [p, 1, 0], rotation: identity })
      world.step()
      expect(sensors.sample(world)).toEqual([])
      expect(sensors.occupants('bin')).toEqual([])
    }
    expect(world.open('hand', { velocity: [24, 0, 0] })).toBe(id)
    expect(sensors.sample(world).map((e) => e.sensor)).toEqual(['bin'])
    world.step()
    expect(sensors.sample(world).map((e) => [e.sensor, e.piece])).toEqual([['goal', id]])
    expect(world.take('hand', id)).toBeTrue()
    expect(sensors.sample(world)).toEqual([])
    expect(sensors.occupants('bin')).toEqual([])
  } finally {
    world.free()
  }
})

test('save and restore a real moving fixture with a shot and dwell both in progress', () => {
  const world = new RigidWorld({
    pieces: { ball: foam },
    fixtures: [
      {
        id: 'sled',
        moving: true,
        at: y,
        parts: [{ at: [0, 0.5, 0], shape: { type: 'box', half: [0.05, 0.05, 0.05] } }],
      },
    ],
  })
  const definitions: ScoringSensor[] = [
    { ...goal, fixture: 'sled', gates: [gate(-0.12), gate(0.08)], pieceRadius: 0.04 },
    {
      ...bin,
      fixture: 'sled',
      pieceRadius: 0.04,
      dwell: 0.018,
      volume: { shape: { type: 'box', half: [0.2, 0.3, 0.3] } },
    },
  ]
  const sensors = new ScoringSensors(definitions)
  const move = (w: RigidWorld, reader: ScoringSensors, step: number) => {
    const sled = pose([step * 0.01, 1, 0])
    w.move('sled', sled)
    expect(reader.sample(w)).toEqual([]) // a queued move has not happened yet
    w.step()
    return reader.sample(w)
  }
  let other: RigidWorld | undefined
  try {
    const id = world.add('ball', { position: [-0.15, 1, 0], velocity: [12, 0, 0] })
    sensors.sample(world)
    expect(move(world, sensors, 1)).toEqual([])
    const saved = sensors.save()
    other = new RigidWorld(world.spec, world.save())
    const restored = new ScoringSensors(definitions)
    restored.restore(saved)
    const events: SensorEvent[] = []
    for (const step of [2, 3, 4, 5]) {
      const measured = move(world, sensors, step)
      expect(move(other, restored, step)).toEqual(measured)
      expect(other.hash()).toBe(world.hash())
      expect(restored.occupants('bin')).toEqual(step === 3 ? [id] : [])
      events.push(...measured)
    }
    expect(events.map((e) => e.sensor)).toEqual(['bin', 'goal'])
    expect(events[0].time).toBeCloseTo(0.018, 12)
    expect(events[1].time).toBeCloseTo(0.23 / (12 - 1.2), 7)
    expect(events[1].position[0]).toBeCloseTo(0.08 + 1.2 * events[1].time, 12)
    expect(saved.time).toEqual(world.dt)
    restored.restore(saved)
    expect(restored.save()).toEqual(saved)
    expect(() => new ScoringSensors([goal]).restore(saved)).toThrow(/definitions/)
  } finally {
    other?.free()
    world.free()
  }
})

test('sensor definitions round-trip without adding defaults and reject ambiguous geometry', () => {
  const alignment = { axis: y, target: x, maxAngle: 0.1 }
  const good: ScoringSensor[] = [
    { ...goal, alignment },
    bin,
    { ...capture, id: 'resting', contact: { fixtures: ['tray'], viaPiece: true, clear: false } },
    { ...bin, id: 'field', volume: { shape: { type: 'box', half: [8.2, 2, 4.1] } } },
  ]
  const copy = readScoringSensors(good)
  expect(copy).toEqual(good)
  expect(copy[1]).not.toBe(bin)
  expect(() => readScoringSensors([goal, goal])).toThrow(/Duplicate/)
  for (const bad of [
    { ...goal, extra: true },
    { ...goal, contact: capture.contact },
    { ...goal, accepts: [] },
    { ...goal, gates: [] },
    { ...goal, gates: [{ ...gate(0), typo: true }] },
    { ...goal, gates: [{ ...gate(0), normal: zero }] },
    { ...goal, gates: [{ at: zero, normal: x, across: x, half: [1, 2] }] },
    { ...goal, pieceRadius: 0.31 },
    { ...goal, rearm: -1 },
    { ...goal, alignment: { ...alignment, extra: false } },
    { ...goal, alignment: { ...alignment, maxAngle: Infinity } },
    { ...bin, dwell: -1 },
    { ...bin, contact: null },
    { ...bin, contact: {} },
    { ...bin, contact: { fixtures: [] } },
    { ...bin, contact: { fixtures: ['tray', ''] } },
    { ...bin, contact: { fixtures: ['tray'], viaPiece: 1 } },
    { ...bin, contact: { fixtures: ['tray'], clear: 'yes' } },
    { ...bin, contact: { fixtures: ['tray'], typo: true } },
    { ...bin, volume: { ...bin.volume, extra: 1 } },
    { ...bin, volume: { shape: { ...bin.volume.shape, extra: 1 } } },
    { ...bin, volume: { shape: { type: 'box', half: [1, 1, 1], round: 0.01 } } },
  ])
    expect(() => readScoringSensors([bad])).toThrow(/sensors\[0\]/)
})

test('only contact sensors require load readings and only clear sensors need roller feedback', () => {
  const world = frame(0, ball(0))
  const contact = { fixtures: ['tray'], clear: true }
  const sensors = new ScoringSensors([{ ...bin, contact }])
  expect(() => sensors.sample(world)).toThrow(/world.contacts/)
  const measured = { ...world, contacts: () => [{ other: tray, force: 1 }] }
  expect(() => sensors.sample(measured)).toThrow(/world.touching/)
  const robot = { type: 'robot', id: 0, link: 'base' } as const
  expect(sensors.sample({ ...measured, touching: () => [robot] })).toEqual([])
  expect(sensors.sample({ ...measured, touching: () => [] })).toHaveLength(1)
  const unused = () => {
    throw new Error('Unexpected load query')
  }
  const ordinary = new ScoringSensors([goal, bin])
  expect(ordinary.sample({ ...world, contacts: unused, touching: unused })).toHaveLength(1)
})

test('bad frames cannot consume the previous sample or fabricate a crossing from a reused buffer', () => {
  const sensors = new ScoringSensors([{ ...goal, fixture: 'mouth' }])
  const position: [number, number, number] = [-1, 0, 0]
  const body = { ...ball(0), position }
  const fixtures = { mouth: pose(zero) }
  sensors.sample(frame(1, body), fixtures)
  position[0] = 1
  expect(() => sensors.sample(frame(2, body))).toThrow(/mouth/)
  expect(() => sensors.sample(frame(2, body, body), fixtures)).toThrow(/duplicate/)
  expect(() => sensors.sample(frame(2, ball(NaN)), fixtures)).toThrow(/finite/)
  expect(() => sensors.sample(frame(0, body), fixtures)).toThrow(/time/)
  expect(sensors.sample(frame(2, body), fixtures).map((e) => e.time)).toEqual([1.5])
})
