import { afterEach, expect, test } from 'bun:test'
import { compileFieldPackage, readFieldPackage } from '../../shared/game/fieldPackage'
import { pieceMaterial, surfaces } from '../../shared/materials'
import {
  gravity,
  loadPhysics,
  RigidWorld,
  turn,
  type FieldRoller,
  type Fixture,
  type PieceSpec,
  type Vec3,
} from '../../shared/physics/rigid'
import { compile, pressedBody } from '../../shared/physics/rigid/dents'
import { add, rotate, identity } from '../../shared/physics/rigid/math'
import { type Shaft, pressTogether, treadMass } from '../../shared/physics/rigid/wheels'
import { fieldTreads } from '../../shared/view/shapes'

await loadPhysics()

const mass = 0.215
const inertia = 0.4 * mass * 0.075 ** 2
const ball: PieceSpec = {
  mass,
  inertia: [inertia, inertia, inertia],
  body: [{ shape: { type: 'ball', radius: 0.075 } }],
  ...pieceMaterial('fuel'),
}
const worlds: RigidWorld[] = []
afterEach(() => {
  for (const w of worlds.splice(0)) w.free()
})

const rollers: FieldRoller[] = [-1, 1].map((sign) => ({
  id: sign < 0 ? 'left' : 'right',
  at: [sign * 0.1005, 0, 0],
  axis: [0, 0, -sign],
  wheels: [-0.104, 0, 0.104],
  radius: 0.038,
  width: 0.051,
  speed: 6,
  pull: 28,
  friction: 1.2,
  stiffness: 7600,
}))
const fixture: Fixture = {
  id: 'station',
  at: [1, 0.7, 0.5],
  rotation: turn([0, 1, 0], Math.PI / 3),
  rollers,
  parts: [{ shape: { type: 'box', half: [0.2, 0.2, 0.03] }, at: [0, 0, 0.3], surface: 'aluminum' }],
}
function rig(rate: number, sweptTreads: boolean, duty = 1) {
  const w = new RigidWorld({
    rate,
    sweptTreads,
    surfaces,
    pieces: { ball },
    fixtures: [{ ...fixture, rollers: rollers.map((r) => ({ ...r, duty })) }],
  })
  worlds.push(w)
  w.advance(0.1)
  const feed = (z = 0) => {
    const position = add(fixture.at!, rotate(fixture.rotation!, [0, 0, z]))
    return w.get(w.add('ball', { position }))!
  }
  return { w, feed }
}

test('a rotated station physically ejects or rejects a loose ball without a robot', () => {
  for (const swept of [false, true])
    for (const rate of [60, 120, 240]) {
      for (const duty of [-1, 1]) {
        const { w, feed } = rig(rate, swept, duty)
        const b = feed()
        w.step()
        const contacts = w.contacts(b.id)
        expect(contacts.length).toBeGreaterThan(0)
        expect(w.touching(b.id)).toEqual([{ type: 'fixture', id: 'station' }])
        const sum = contacts.reduce((n, p) => n + p.force, 0)
        expect(sum).toBeCloseTo(
          rollers.reduce((n, r) => n + w.fieldRoller('station', r.id).load, 0),
          5,
        )
        const patches = w.pressurePatches().get(b.id) ?? []
        const speed = w.fieldRoller('station', 'left').speed * duty
        // Fixed stations integrate on their own contact clock. At 60 Hz
        // the first tick covers the entire squeeze in either robot mode.
        if (rate === 60) {
          expect(patches).toHaveLength(0)
          expect(speed).toBeCloseTo(6, 4)
        } else {
          expect(patches.length).toBeGreaterThan(0)
          expect(speed).toBeLessThan(6)
        }
        w.advance(0.1)
        expect(b.holder).toBeUndefined()
        expect((b.position[1] - 0.7) * duty).toBeGreaterThan(0.1)
        expect(w.fieldRoller('station', 'left').load).toBe(0)
        expect(w.touching(b.id)).toEqual([])
      }
    }
})

test('all balls on the same field shaft share its inertia and motor impulse', () => {
  for (const swept of [true, false]) {
    const { w, feed } = rig(1920, swept)
    const pair = [feed(-0.104), feed(0.104)]
    const start = w.energy()
    w.step()
    const upward = pair.reduce((s, b) => s + mass * (b.velocity[1] + gravity * w.dt), 0)
    const speeds = rollers.map((r) => w.fieldRoller('station', r.id).speed)
    const motor = speeds.reduce((s, v) => s + treadMass * (v - 6), upward)
    const work = speeds.reduce((s, v) => s + 0.5 * treadMass * (v * v - 36), w.energy() - start)
    expect(upward).toBeGreaterThan(0.01)
    expect(motor).toBeCloseTo(2 * 28 * w.dt, 5)
    expect(work).toBeLessThan(motor * 6)
  }
})

test('a braked roller cannot lift a stationary load and restores without sharing commands', () => {
  const { w, feed } = rig(120, false, 0)
  const b = feed()
  w.step()
  expect(b.velocity[1]).toBeLessThanOrEqual(1e-5)
  expect(w.fieldRoller('station', 'left').load).toBeGreaterThan(1)
  const child = w.fork()
  worlds.push(child)
  for (const r of rollers) {
    w.driveFieldRoller('station', r.id, 1)
    expect(child.hash()).not.toBe(w.hash())
    expect(child.fieldRoller('station', r.id).duty).toBe(0)
    child.driveFieldRoller('station', r.id, 1)
  }
  for (let i = 0; i < 36; i++) {
    w.step()
    child.step()
    expect(child.hash()).toBe(w.hash())
  }
  expect(b.position[1]).toBeGreaterThan(0.85)
  expect(() => w.driveFieldRoller('station', 'left', NaN)).toThrow()
  expect(() => w.driveFieldRoller('station', 'none', 1)).toThrow()
  expect(() => w.driveFieldRoller('station', 'left', 1.001)).toThrow()
})

test('field files preserve powered wheels, reject moving mounts and malformed or oversized sets', () => {
  const data = { version: 1, name: 'Field', bounds: [0, 8, -3, 3], fixtures: [fixture] }
  const pkg = readFieldPackage(JSON.parse(JSON.stringify(data)))
  expect(
    compileFieldPackage(pkg).physics.fixtures?.find((f) => f.id === 'station')?.rollers,
  ).toEqual(rollers)
  expect(fieldTreads(rollers[1]).map((t) => t.at)).toEqual([
    [0.1005, 0, 0.104],
    [0.1005, 0, 0],
    [0.1005, 0, -0.104],
  ])
  for (const extra of [
    { axis: [0, 2, 0] },
    { wheels: [] },
    { wheels: [1, 1] },
    { wheels: Array(65).fill(1) },
    { width: -1 },
    { pull: 0 },
    { duty: -2 },
    { speed: 0 },
    { crown: -0.01 },
    { crown: rollers[0].radius },
    { surface: 'unknown' },
    { fake: true },
  ]) {
    expect(() =>
      readFieldPackage({
        ...data,
        fixtures: [{ ...fixture, rollers: [{ ...rollers[0], ...extra }] }],
      }),
    ).toThrow()
  }
  expect(() => readFieldPackage({ ...data, fixtures: [{ ...fixture, moving: true }] })).toThrow(
    /fixed/,
  )
  expect(() =>
    readFieldPackage({ ...data, fixtures: [{ ...fixture, rollers: [rollers[0], rollers[0]] }] }),
  ).toThrow(/Duplicate/)
})

test('simultaneous loads on one feeder have no first-registered ball priority', () => {
  const run = (reversed: boolean) => {
    const { w, feed } = rig(120, false)
    const loads = (reversed ? [0.104, -0.104] : [-0.104, 0.104]).map(feed)
    w.step()
    if (reversed) loads.reverse()
    return loads.map((b) => b.velocity[1])
  }
  const forward = run(false),
    backward = run(true)
  expect(forward[0]).toBeCloseTo(forward[1], 4)
  expect(forward[0]).toBeCloseTo(backward[0], 5)
  expect(forward[1]).toBeCloseTo(backward[1], 5)
})

const feederMotor = {
  inertia: 0.000055,
  freeSpeed: 530,
  stall: 2.4,
  limit: 0.6,
  brake: 0.2,
  shafts: rollers.map((r) => ({ roller: r.id, ratio: 0.4, inertia: 0.00008 })),
}
const coupled = rollers.map(({ pull, ...r }) => r)
test('a field file carries a geared drive, rejects inconsistent layouts and starts the actual motor', () => {
  const read = (extra: object = {}) =>
    readFieldPackage(
      JSON.parse(
        JSON.stringify({
          version: 1,
          name: 'Driven feeder',
          bounds: [0, 8, -3, 3],
          fixtures: [{ ...fixture, rollers: coupled, rollerDrives: [feederMotor], ...extra }],
        }),
      ),
    )
  const pkg = read()
  const physics = compileFieldPackage(pkg).physics
  const row = physics.fixtures!.find((f) => f.id === 'station')!
  expect(row.rollerDrives).toEqual([feederMotor])
  const w = new RigidWorld({ ...physics, rate: 120, pieces: { ball } })
  worlds.push(w)
  w.advance(0.2)
  expect(w.fieldRoller('station', 'right').speed).toBeCloseTo(6, 5)
  w.driveFieldRoller('station', 'left', -0.5)
  expect(w.fieldRoller('station', 'right').duty).toBe(-0.5)
  w.advance(0.2)
  expect(w.fieldRoller('station', 'right').speed).toBeCloseTo(-3, 5)
  const [a, b] = feederMotor.shafts
  for (const extra of [
    { rollers: undefined },
    { rollers },
    { rollers: [coupled[0], { ...coupled[1], duty: 0 }] },
    { rollers: [coupled[0], { ...coupled[1], speed: 5 }] },
    ...[
      { limit: 3 },
      { inertia: -1 },
      { brake: -0.1 },
      { freeSpeed: 0 },
      { extra: true },
      { shafts: [] },
      { shafts: [a, a] },
      { shafts: [a, { ...b, roller: 'missing' }] },
      { shafts: [{ ...a, ratio: 0 }] },
      { shafts: [{ ...a, foo: 1 }] },
    ].map((change) => ({ rollerDrives: [{ ...feederMotor, ...change }] })),
  ])
    expect(() => read(extra)).toThrow()
})

test('a sphere loads the actual tread edge and clears a crown below it', () => {
  function load(crown: number, overlap: number) {
    const wheel: FieldRoller = {
      ...coupled[0],
      axis: [0, 0, 1],
      at: [0, 0, 0],
      radius: 0.0254,
      width: 0.0254,
      wheels: [0],
      crown,
      duty: 0,
    }
    const w = new RigidWorld({
      rate: 960,
      surfaces,
      pieces: { ball },
      fixtures: [{ ...fixture, at: [0, 1, 0], rotation: undefined, rollers: [wheel] }],
    })
    worlds.push(w)
    const radial = Math.sqrt(0.075 ** 2 - 0.04 ** 2)
    const id = w.add('ball', {
      position: [wheel.radius + radial - overlap, 1, 0.04 + wheel.width / 2],
    })
    w.step()
    return w.contacts(id).filter((c) => c.other.type === 'fixture')
  }
  const edge = load(0, 0.0002)
  expect(edge).toHaveLength(1)
  expect(edge[0].force).toBeGreaterThan(0.01)
  expect(edge[0].normal[2]).toBeCloseTo(-0.04 / 0.075, 2)
  expect(load(0, -0.0002)).toHaveLength(0)
  expect(load(0.00044, 0.0002)).toHaveLength(0)
  expect(load(0.00044, 0.001)).toHaveLength(1)
})

// A fast ball can arrive near the end of a tick and clear both treads
// before the next sample. Compare the actual passage with a fine clock.
test('free transit preserves the timing and angular impulse of an asymmetric feeder', () => {
  function launch(rate: number, phase: number) {
    const w = new RigidWorld({
      rate,
      surfaces,
      pieces: { ball },
      fixtures: [
        {
          ...fixture,
          rotation: undefined,
          at: [0, 0.7, 0],
          rollers: rollers.map((r, i) => ({ ...r, speed: i ? 9.68 : 7.68, pull: 190 })),
        },
      ],
    })
    worlds.push(w)
    w.advance(0.1)
    const start = 0.7 - Math.sqrt(0.113 ** 2 - 0.1005 ** 2) - (phase * 4) / 60
    const id = w.add('ball', { position: [0, start, 0], velocity: [0, 4, 0] })
    const p = w.get(id)!
    let load = 0
    for (let i = 0; i < rate / 30; i++) {
      w.step()
      for (const r of rollers) load += w.fieldRoller('station', r.id).load * w.dt
    }
    return { load, y: p.position[1], speed: p.velocity[1], spin: p.spin[2] }
  }
  for (const phase of [0, 0.25, 0.5, 0.75, 0.9]) {
    const reference = launch(1920, phase)
    expect(reference.load).toBeGreaterThan(1)
    expect(reference.spin).toBeGreaterThan(10)
    for (const rate of [60, 120, 240]) {
      const row = launch(rate, phase)
      expect(Math.abs(row.y - reference.y)).toBeLessThan(0.0005)
      expect(Math.abs(row.load - reference.load)).toBeLessThan(0.005)
      expect(Math.abs(row.speed - reference.speed)).toBeLessThan(0.01)
      expect(Math.abs(row.spin - reference.spin)).toBeLessThan(0.05)
    }
  }
})

test('a crowned band runs at the local radius on both shoulders and at the crest', () => {
  const zero: Vec3 = [0, 0, 0]
  const profile = { wheels: [0], width: 0.04, crown: 0.003 }
  const shaft: Shaft = {
    ...profile,
    profile,
    radius: 0.04,
    stiffness: 12000,
    friction: 1,
    speed: 4,
    target: 4,
    pull: 20,
    center: zero,
    axis: [0, 0, 1],
    velocity: zero,
    axisVelocity: zero,
  }
  // At 100 rad/s the two 37 mm edges run 0.3 m/s slower than the crest.
  // A load already moving with the surface must take no driving impulse.
  for (const z of [0, -0.04, 0.04]) {
    const body = pressedBody(
      compile(ball),
      { position: [0.105, 0, z], rotation: identity },
      { velocity: [0, z ? 3.7 : 4, 0], spin: zero },
    )
    const [contact] = pressTogether(
      [{ ...shaft }],
      [{ body: { ...body, midpointRadius: 0.075 }, braces: [], supports: [] }],
      1 / 1920,
      0,
    )
    expect(contact!.force).toBeGreaterThan(1)
    expect(contact!.impulse[1]).toBeCloseTo(0, 10)
  }
  const drawing = fieldTreads({
    ...rollers[0],
    ...profile,
    radius: shaft.radius,
    axis: shaft.axis,
    at: zero,
  })
  expect(drawing.map((x) => x.at[2])).toEqual([-0.01, 0.01])
  expect(drawing.map((x) => x.shape)).toEqual([
    { type: 'taper', bottom: shaft.radius - profile.crown, top: shaft.radius, halfHeight: 0.01 },
    { type: 'taper', bottom: shaft.radius, top: shaft.radius - profile.crown, halfHeight: 0.01 },
  ])
})

const axle: FieldRoller = {
  ...coupled[0],
  at: [0, 0.7, 0],
  axis: [0, 1, 0],
  radius: 0.04,
  width: 0.1,
  crown: 0.002,
  wheels: [-0.18, 0, 0.18],
  friction: 0,
  stiffness: 18000,
  speed: 4,
  treads: [
    { radius: 0.04, width: 0.1 },
    { radius: 0.018, width: 0.064, crown: 0, surface: 'acetal', friction: 0.6, stiffness: 7600 },
    { radius: 0.04, width: 0.02 },
  ],
}

test('field files preserve individual bands and draw the stock at its own radius', () => {
  const read = (treads: unknown) =>
    readFieldPackage({
      version: 1,
      name: 'Stack',
      bounds: [0, 8, -3, 3],
      fixtures: [{ ...fixture, rollers: [{ ...axle, treads }] }],
    }).fixtures[0].rollers![0]
  const bands = axle.treads!
  const r = read(JSON.parse(JSON.stringify(bands)))
  expect(r.treads).toEqual(bands)
  const shapes = fieldTreads(r)
  expect(shapes.map((s) => s.shape.type)).toEqual(['taper', 'taper', 'cylinder', 'taper', 'taper'])
  expect(shapes[2].shape).toEqual({ type: 'cylinder', radius: 0.018, halfHeight: 0.032 })
  expect(shapes[2].surface).toBe('acetal')
  expect(shapes[2].at).toEqual(axle.at)
  expect(() => read(bands.slice(1))).toThrow(/treads/)
  for (const invalid of [
    { radius: 0.041 },
    { width: 0.101 },
    { crown: 0.018 },
    { friction: -1 },
    { stiffness: 0 },
    { surface: 'unlisted' },
    { torque: 10 },
    { tractionAngle: Math.PI },
  ])
    expect(() => read([bands[0], { ...bands[1], ...invalid }, bands[2]])).toThrow(/treads/)
})

test('a smaller band returns the same torque and pressure as a wheel on its own at the same RPM', () => {
  // The adjacent wide band needs three sample strips. The next band
  // still gets its own material even on a sphere's continuous patch.
  const single: FieldRoller = {
    ...axle,
    ...axle.treads![1],
    wheels: [0],
    treads: undefined,
    speed: axle.speed * (0.018 / axle.radius),
  }
  const box: PieceSpec = {
    ...ball,
    body: [{ shape: { type: 'box', half: [0.05, 0.014, 0.035] } }],
  }
  function trial(rate: number, roller: FieldRoller, piece: PieceSpec) {
    const drive = { ...feederMotor, shafts: [feederMotor.shafts[0]] }
    const station: Fixture = {
      id: 'station',
      parts: fixture.parts,
      rollers: [roller],
      rollerDrives: [drive],
    }
    const w = new RigidWorld({ rate, surfaces, pieces: { piece }, fixtures: [station] })
    worlds.push(w)
    w.advance(0.2)
    const at = (piece === ball ? 0.075 : 0.05) + 0.018 - 0.003
    const b = w.get(w.add('piece', { position: [at, 0.7, 0] }))!
    w.step()
    const loaded = w.fieldRoller('station', roller.id)
    expect(loaded.load).toBeGreaterThan(0)
    expect(b.velocity[2]).toBeLessThan(0)
    const contact = w.contacts(b.id)
    if (piece === ball) {
      expect(contact).toHaveLength(1)
      expect(contact[0].force).toBeCloseTo(loaded.load, 5)
      if (rate === 480) expect(contact[0].depth).toBeGreaterThan(0)
    }
    const depth = contact.reduce((sum, point) => sum + point.depth, 0)
    return [
      loaded.load,
      loaded.speed / roller.radius,
      depth,
      ...b.position,
      ...b.velocity,
      ...b.spin,
    ]
  }
  for (const rate of [60, 240, 480])
    for (const piece of [ball, box]) {
      const reference = trial(rate, single, piece)
      const observed = trial(rate, axle, piece)
      observed.forEach((v, i) => expect(v).toBeCloseTo(reference[i], 5))
    }
})

test('a rigid roller core stops penetration without a second, stationary friction load', () => {
  const r: FieldRoller = {
    ...rollers[0],
    at: [0, 0.7, 0],
    axis: [0, 0, 1],
    friction: 0,
    radius: 0.035,
    width: 0.2,
    wheels: [0],
  }
  const part = {
    at: r.at,
    rotation: turn([1, 0, 0], Math.PI / 2),
    surface: 'rubber' as const,
    shape: { type: 'cylinder' as const, radius: 0.03, halfHeight: 0.1 },
  }
  const fixed: Fixture = { id: 'guide', parts: [part], rollers: [r] }
  const backed: Fixture = { ...fixed, parts: [{ ...part, coreOf: r.id }] }
  const testCase = (fixture: Fixture) => {
    const w = new RigidWorld({ rate: 240, surfaces, pieces: { ball }, fixtures: [fixture] })
    worlds.push(w)
    const b = w.get(w.add('ball', { position: [0.105, 0.7, 0], velocity: [-2, 0, 1] }))!
    w.advance(1 / 60)
    expect(b.position[0]).toBeGreaterThan(0.102)
    expect(b.velocity[0]).toBeGreaterThan(0)
    return b.velocity[2]
  }
  expect(testCase(fixed)).toBeLessThan(0.9)
  expect(testCase(backed)).toBeCloseTo(1, 5)
  const data = { version: 1, name: 'Core', bounds: [0, 8, -3, 3], fixtures: [backed] }
  const pkg = readFieldPackage(JSON.parse(JSON.stringify(data)))
  expect(pkg.fixtures[0].parts[0].coreOf).toBe(r.id)
  expect(() => readFieldPackage({ ...data, fixtures: [{ ...backed, rollers: [] }] })).toThrow(
    /coreOf/,
  )
})

function sleeveStation(rate: number) {
  const idle: FieldRoller = {
    id: 'near',
    at: [0, 0.7, 0],
    axis: [0, 1, 0],
    radius: 0.025,
    width: 0.025,
    wheels: [-0.0125, 0.0125],
    stiffness: 18000,
    speed: 2,
    pull: 50,
    duty: 0,
    friction: 0,
  }
  const pair: FieldRoller[] = [
    idle,
    { ...idle, id: 'far', at: [0.1861, 0.7, 0], wheels: [-0.06, 0.06] },
  ]
  const station: Fixture = {
    id: 'station',
    rollers: pair,
    parts: pair.map((r) => ({
      at: r.at,
      coreOf: r.id,
      shape: { type: 'cylinder', radius: 0.011, halfHeight: 0.16 },
    })),
  }
  const w = new RigidWorld({ rate, pieces: { ball }, fixtures: [station] })
  worlds.push(w)
  // The ball clears both the near treads and far sleeve by 0.05 mm.
  const position: Vec3 = [0.10005, 0.7, 0]
  return { w, position, idle }
}

test('a rigid sleeve screens staggered bands even between roller samples', () => {
  for (const rate of [60, 120, 240, 480]) {
    const { w, position } = sleeveStation(rate)
    const id = w.add('ball', { position, velocity: [2, 0, 0] })
    let impulse = 0
    for (let i = 0; i < rate / 60; i++) {
      w.step()
      impulse += w.fieldRoller('station', 'far').load * w.dt
    }
    // At the sleeve, even after 2 mm of fall, the closest band is
    // at least hypot(61, 45.5) mm away, outside a 75 mm sphere.
    expect(impulse).toBe(0)
    expect(Math.abs(w.get(id)!.velocity[0])).toBeLessThan(0.001)
  }
})

test('a passive pair of treads cannot store more energy than the incoming ball supplies', () => {
  for (const rate of [60, 120, 240, 480]) {
    const { w, position, idle } = sleeveStation(rate)
    const id = w.add('ball', { position, velocity: [-2, 0, 0] })
    const start = w.energy()
    let impulse = 0
    for (let i = 0; i < rate / 60; i++) {
      w.step()
      impulse += w.fieldRoller('station', 'near').load * w.dt
    }
    // Both near bands meet at y = 0.7. The depth there is a lower
    // bound for each. Even their linear spring energy must be paid for.
    const [x, y] = w.get(id)!.position
    const depth = Math.max(0, 0.075 - Math.hypot(x - idle.radius, y - 0.7))
    const stiffness = 1 / (1 / idle.stiffness + 1 / ball.skin!.stiffness)
    expect(impulse).toBeGreaterThan(0)
    expect(w.energy() + stiffness * depth ** 2).toBeLessThanOrEqual(start + 0.00001)
  }
})
