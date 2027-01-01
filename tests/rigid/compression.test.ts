import { expect, test } from 'bun:test'
import {
  Compression,
  deformPoint,
  type CompressionBody,
  type CompressionPlane,
  type CompressionSpec,
} from '../../shared/physics/rigid/compression'
import { add, dot, length, rotate, turn, type Vec3 } from '../../shared/physics/rigid/math'

// Rounded two-plate secants for the 16.5 in specimens, not tire rates.
// https://www.chiefdelphi.com/t/479257/56
const radius = 0.4191 / 2
const sample = { radius, mass: 1.032, stiffness: 2100 }
const origin: CompressionBody = { position: [0, 0, 0], velocity: [0, 0, 0] }
const floor: CompressionPlane = { id: 'floor', at: [0, 0, 0], normal: [0, -1, 0] }
const jaws = (half: number, speed = 0): CompressionPlane[] =>
  [-1, 1].map((side) => ({
    id: side < 0 ? 'left' : 'right',
    normal: [side, 0, 0],
    at: [side * half, 0, 0],
    velocity: [side * speed, 0, 0],
  }))

test('200 N per plate settles the two specimens to their measured overall heights', () => {
  for (const [stiffness, height] of [
    [2100, 0.32385],
    [1660, 0.29845],
  ]) {
    const piece = new Compression({ ...sample, stiffness })
    // Two mirrored 4 kg plates, on guides with 160 N s/m damping. No target gap.
    const dt = 1 / 1200
    let half = radius,
      speed = 0
    for (let i = 0; i < 1200; i++) {
      const { patches } = piece.step(dt, origin, jaws(half, speed))
      const outward = patches[1]?.reaction[0] ?? 0
      speed += (dt * (outward - 200 - speed * 160)) / 4
      half += dt * speed
    }
    const { patches, force, shape, elastic } = piece.step(dt, origin, jaws(half))
    expect(Math.abs(2 * half - height)).toBeLessThan(0.00635)
    expect(Math.abs(speed)).toBeLessThan(1e-7)
    expect(length(...force)).toBeLessThan(1e-8)
    expect(patches).toHaveLength(2)
    for (const p of patches) {
      expect(p.force).toBeCloseTo(200, 5)
      expect(p.depth).toBeCloseTo(radius - half, 8)
      expect(p.area).toBeCloseTo(Math.PI * p.radius ** 2, 10)
      expect(p.radius).toBeGreaterThan(0.09)
      expect(deformPoint(shape, [p.normal[0] * radius, 0, 0])[0]).toBeCloseTo(p.at[0], 9)
    }
    expect(elastic).toBeCloseTo((0.5 * 200 ** 2) / stiffness, 6)
    expect(deformPoint(shape, [0, radius, 0])[1]).toBeGreaterThan(radius + 0.008)
    expect(shape.bulkVolumeRatio).toBeLessThan(1)
  }
})

test('opposing loads stay symmetric with a very stiff cover', () => {
  const piece = new Compression({ ...sample, bulk: 0.999, recovery: 0 })
  const state = piece.step(1 / 1200, origin, jaws(radius - 0.04))
  expect(state.patches[0].force).toBeCloseTo(168, 7)
  expect(state.patches[1].force).toBeCloseTo(168, 7)
  expect(length(...state.force)).toBeLessThan(1e-7)
})

test('side expansion finds a floor and a soft wheel across initially open gaps', () => {
  const planes: CompressionPlane[] = [
    ...jaws(radius - 0.04),
    { ...floor, at: [0, -radius - 0.002, 0] },
    { id: 'wheel', normal: [0, 1, 0], at: [0, radius + 0.002, 0], stiffness: 1400 },
  ]
  const press = (bulge: number) => new Compression({ ...sample, bulge, recovery: 0 })
  const dt = 1 / 1200
  expect(press(0).step(dt, origin, planes).patches).toHaveLength(2)
  const state = press(0.35).step(dt, origin, planes)
  expect(state.patches).toHaveLength(4)
  const bottom = state.patches.find((p) => p.id === 'floor')!
  const top = state.patches.find((p) => p.id === 'wheel')!
  expect(top.force).toBeGreaterThan(0)
  expect(top.force).toBeLessThan(bottom.force)
  expect(top.planeDepth).toBeCloseTo(top.force / 1400, 10)
  expect(top.at[1]).toBeCloseTo(radius + 0.002 + top.planeDepth, 10)
  expect(top.surfaceDepth).toBeLessThan(bottom.surfaceDepth)
  expect(state.force[1]).toBeCloseTo(bottom.force - top.force, 10)
  expect(deformPoint(state.shape, [0, radius, 0])[1]).toBeCloseTo(top.at[1], 10)
  const full = press(0.5).step(dt, origin, jaws(radius - 0.01)).shape
  expect(full.strain[0] + full.strain[3] + full.strain[5]).toBeCloseTo(0, 12)
  expect(full.bulkVolumeRatio).toBeGreaterThan(0.999)
})

test('a pressure contribution uses gauge Pa and the whole diameter convention', () => {
  const pressure = 20000,
    r = 0.12,
    wall = 800
  const piece = new Compression({
    radius: r,
    mass: 0.27,
    stiffness: wall,
    pressure,
    recovery: 0,
  })
  const depth = 0.001
  const state = piece.step(1 / 1200, origin, jaws(r - depth))
  expect(state.patches[0].force).toBeCloseTo(2 * depth * (wall + Math.PI * pressure * r), 9)
  expect(new Compression(sample).stiffness).toBe(sample.stiffness)
  expect(() => new Compression({ ...sample, radius: [0.1, 0.2, 0.1], pressure })).toThrow()
})

test('a custom pad uses the supplied support, series rates, footprint and moment arm', () => {
  const pad = new Compression({ ...sample, bulk: 0, damping: 0 })
  const plane: CompressionPlane = {
    id: 'post',
    at: [1.08, 1, 0],
    normal: [2, 0, 0],
    support: [1.1, 1.05, 0],
    area: 0.02 * 0.03,
    stiffness: 1500,
    skinStiffness: 3000,
  }
  const state = pad.step(1 / 240, { ...origin, position: [1, 1, 0] }, [plane])
  const p = state.patches[0]
  expect(p.force).toBeCloseTo(20, 10)
  expect(p.depth + p.planeDepth).toBeCloseTo(0.02, 10)
  expect(p.area).toBe(plane.area!)
  expect(p.at[0]).toBeCloseTo(1.08 + 20 / 1500, 10)
  expect(state.torque[2]).toBeCloseTo(1, 9)
  expect(state.elastic).toBeCloseTo(0.2, 10)
  expect(length(...add(p.onBody, p.reaction))).toBe(0)
  const contact = deformPoint(state.shape, [0.1, 0.05, 0])
  expect(contact[0]).toBeCloseTo(p.at[0] - 1, 10)
  expect(contact[1]).toBe(0.05)
  expect(deformPoint(state.shape, [0.1, 0, 0])).toEqual([0.1, 0, 0])
})

test('two narrow pads on one foam face can indent it by different amounts', () => {
  const piece = new Compression({ ...sample, bulk: 0 })
  const normal: Vec3 = [1, 0, 0]
  const area = Math.PI * 0.015 ** 2
  const pads: CompressionPlane[] = [
    { id: 'a', normal, support: [0.1, 0.05, 0], at: [0.09, 0, 0], area },
    { id: 'b', normal, support: [0.1, -0.05, 0], at: [0.08, 0, 0], area },
  ]
  const { shape, patches } = piece.step(1 / 240, origin, pads)
  expect(patches[1].force).toBeCloseTo(2 * patches[0].force, 8)
  expect(deformPoint(shape, [0.1, 0.05, 0])[0]).toBeCloseTo(0.09, 10)
  expect(deformPoint(shape, [0.1, -0.05, 0])[0]).toBeCloseTo(0.08, 10)
  expect(deformPoint(shape, [0.1, 0, 0])[0]).toBeCloseTo(0.1, 10)
  // The transition to the uncompressed cover is continuous outside the disk.
  expect(deformPoint(shape, [0.1, 0.05, 0.02])[0]).toBeCloseTo(0.095, 10)
})

test('rate loss follows relative normal speed at a rotating pad and never pulls', () => {
  const piece = new Compression({ ...sample, bulk: 0, recovery: 0 })
  const press = (spin: number, velocity: number, tool: number) =>
    piece.step(1 / 1200, { ...origin, spin: [0, 0, spin], velocity: [velocity, 0, 0] }, [
      {
        id: 'pad',
        at: [0.09, 0, 0],
        normal: [1, 0, 0],
        support: [0.1, 0.05, 0],
        velocity: [tool, 7, 0],
      },
    ])
  const still = press(0, 0, 0)
  const rotating = press(-20, 4, 4)
  const closing = press(0, 0, -1)
  expect(rotating).toEqual(closing)
  expect(rotating.patches[0].force).toBeGreaterThan(still.patches[0].force)
  expect(rotating.dissipated).toBeGreaterThan(0)
  expect(press(20, 1, 0)).toEqual(still)
  const separating = press(200, 0, 0)
  expect(separating.dissipated).toBeGreaterThan(0)
  expect(separating.patches[0].force).toBeGreaterThanOrEqual(0)
  expect(separating.patches[0].force).toBeLessThan(still.patches[0].force)
})

test('the moment on a turning ellipsoid agrees with the derivative of elastic energy', () => {
  const piece = new Compression({ ...sample, radius: [0.25, 0.12, 0.18], damping: 0, recovery: 0 })
  const at = (angle: number) =>
    piece.step(1 / 1200, { ...origin, rotation: turn([0, 0, 1], angle) }, [
      { ...floor, at: [0, -0.14, 0] },
      { id: 'wall', at: [0.196, 0, 0], normal: [1, 0, 0] },
    ])
  const state = at(0.5)
  const h = 1e-6
  expect(state.patches).toHaveLength(2)
  expect(Math.abs(state.torque[2])).toBeGreaterThan(0.5)
  expect(state.torque[2]).toBeCloseTo((at(0.5 - h).elastic - at(0.5 + h).elastic) / (2 * h), 6)
})

test('measured reactions drive the same strain and mix with solved unilateral loads', () => {
  const dt = 1 / 240
  const plates = jaws(radius - 0.035)
  const solver = new Compression(sample)
  const measured = new Compression(sample)
  const mixed = new Compression(sample)
  for (let i = 0; i < 8; i++) {
    const geometric = solver.step(dt, origin, plates)
    const loads = geometric.patches.map(({ id, at, normal, force }) => ({
      id,
      at,
      normal,
      load: force,
    }))
    const replay = measured.step(dt, { ...origin, velocity: [2, 0, 0] }, loads)
    const partial = mixed.step(dt, origin, [loads[0], plates[1]])
    expect(replay.shape).toEqual(geometric.shape)
    expect(replay.patches[0].force).toBe(loads[0].load)
    expect(partial.patches[1].force).toBeCloseTo(loads[1].load, 8)
  }
  const at: Vec3 = [0.15, 0.06, 0]
  const one = measured.step(dt, origin, [{ ...plates[1], at, load: 50 }])
  expect(one.patches[0].at).toEqual(at)
  expect(one.torque[2]).toBeCloseTo(3, 10)
})

test('viewing a rigid impact conserves its impulse instead of scaling the dent with tick rate', () => {
  const impulse = 6.35 // N s
  for (const rate of [120, 240, 480, 960]) {
    const piece = new Compression({ ...sample, recovery: 0 })
    let peak = 0,
      returned = 0
    for (let i = 0; i < rate / 10; i++) {
      const shape = piece.observe(
        1 / rate,
        origin,
        i ? [] : [{ normal: floor.normal, force: rate * impulse }],
      )
      const depth = radius + deformPoint(shape, [0, -radius, 0])[1]
      peak = Math.max(peak, depth)
      // Single patch compliance is 1/(4K) in the skin plus 1/(8K) in the bulk.
      returned += (depth * ((8 * sample.stiffness) / 3)) / rate
    }
    expect(peak).toBeGreaterThan(0.04)
    expect(peak).toBeLessThan(0.043)
    expect(returned).toBeCloseTo(impulse, 10)
    expect(piece.save().history).toHaveLength(0)
  }
})

test('observed loads settle to their static shapes and keep their material frame through replay', () => {
  const piece = new Compression(sample)
  const replay = new Compression(sample)
  const dt = 1 / 240
  const contacts = jaws(radius).map(({ normal }) => ({ normal, force: 200 }))
  for (let i = 0; i < 180; i++) piece.observe(dt, origin, contacts)
  const shape = piece.observe(dt, origin, contacts)
  expect(shape.faces).toHaveLength(2)
  expect(2 * deformPoint(shape, [radius, 0, 0])[0]).toBeCloseTo(0.323862, 5)
  replay.restore(JSON.parse(JSON.stringify(piece.save())))
  const turned = { ...origin, rotation: turn([0, 0, 1], Math.PI / 2) }
  const released = piece.observe(dt, turned, [])
  expect(released).toEqual(replay.observe(dt, turned, []))
  expect(deformPoint(released, [radius, 0, 0])[0]).toBeLessThan(radius - 0.04)
  for (let i = 0; i < 120; i++) replay.observe(dt, turned, [])
  expect(replay.save().shape.bulkVolumeRatio).toBeCloseTo(1, 7)
})

test('rigid readings use actual surface points on a translated, rotated pad', () => {
  const material = { ...sample, radius: [0.2, 0.07, 0.1] as Vec3, recovery: 0 }
  const piece = new Compression(material)
  const other = new Compression(material)
  const rotation = turn([0, 0, 1], 0.8)
  const position: Vec3 = [1, 1.2, -0.3]
  const body = { ...origin, position, rotation }
  const normal = rotate(rotation, [0, -1, 0])
  const point = (x: number) => add(position, rotate(rotation, [x, -0.07, 0]))
  const contacts = [
    { at: point(0.15), normal, force: 35 },
    { at: point(-0.12), normal, force: 10 },
  ]
  const shape = piece.observe(0.1, body, contacts)
  expect(shape).toEqual(other.observe(0.1, body, [...contacts].reverse()))
  expect(shape.faces).toHaveLength(2)
  const direct = new Compression(material).step(
    0.1,
    body,
    contacts.map(({ at, normal, force }, i) => ({
      id: String(i),
      at,
      normal,
      support: at,
      load: force,
    })),
  )
  for (let i = 0; i < 6; i++) expect(shape.strain[i]).toBeCloseTo(direct.shape.strain[i], 12)
  expect(Math.abs(shape.strain[1])).toBeGreaterThan(0.001)
})

test('all oblique flats clip the rotated body, independent of contact order and replay', () => {
  const dt = 1 / 240
  const a = new Compression(sample)
  const b = new Compression(sample)
  const rotation = turn([0, 1, 0], 0.78)
  const body = { ...origin, rotation }
  const planes: CompressionPlane[] = [
    ...jaws(radius - 0.045),
    { id: 'slant', at: [0.09, 0.12, 0], normal: [0.6, 0.8, 0] },
    { id: 'post', at: [-0.12, 0.09, 0], normal: [-0.8, 0.6, 0] },
  ]
  const first = a.step(dt, body, planes)
  expect(first).toEqual(b.step(dt, body, [...planes].reverse()))
  expect(first.shape.faces).toHaveLength(4)
  for (let i = 0; i < 64; i++) {
    const angle = (i * Math.PI) / 32
    const vertex: Vec3 = [radius * Math.cos(angle), radius * Math.sin(angle), 0]
    const world = rotate(rotation, deformPoint(first.shape, vertex))
    for (const p of planes) expect(dot(add(world, p.at, -1), p.normal)).toBeLessThan(1e-10)
  }
  const saved = JSON.parse(JSON.stringify(a.save()))
  b.step(dt, origin, [])
  b.restore(saved)
  expect(b.save()).toEqual(saved)
  saved.memory[0] = 0
  saved.shape.faces.length = 0
  for (const contacts of [planes.slice(2), [], jaws(0.17), []]) {
    expect(a.step(dt, body, contacts)).toEqual(b.step(dt, body, contacts))
  }
})

// Symplectic Euler on the centre of mass. No impact event, restitution
// multiplier or correction to the height. The ground can only exert force.
type DropSpec = Omit<Partial<CompressionSpec>, 'radius'> & { radius?: number; drag?: number }
function drop(height: number, { drag = 0, ...material }: DropSpec = {}, rate = 2400) {
  const piece = new Compression({ ...sample, ...material })
  const rest = material.radius ?? radius
  const dt = 1 / rate,
    g = 9.81
  let y = rest + height,
    v = 0
  let depth = 0,
    peak = 0,
    loss = 0,
    duration = 0,
    area = 0
  for (let i = 0; i < 3 * rate; i++) {
    const state = piece.step(dt, { position: [0, y, 0], velocity: [0, v, 0] }, [floor])
    const air = drag * v * Math.abs(v)
    loss += state.dissipated + dt * air * v
    const p = state.patches[0]
    if (p) {
      depth = Math.max(depth, p.depth)
      peak = Math.max(peak, p.force)
      area = Math.max(area, p.area)
      duration += dt
    }
    const before = v
    v += dt * ((state.force[1] - air) / piece.mass - g)
    if (before > 0 && v <= 0) {
      const apex = y - rest
      const residual = loss + state.elastic + piece.mass * (before ** 2 / 2 + g * (apex - height))
      return {
        depth,
        peak,
        duration,
        apex,
        area,
        loss,
        residual,
        rebound: Math.sqrt(apex / height),
      }
    }
    y += v * dt
  }
  throw new Error('No first apex')
}

test('drop height, material, inertia and deformation affect the first rebound', () => {
  const normal = drop(1)
  const fine = drop(1, {}, 4800)
  expect(normal.apex).toBeGreaterThan(0.38)
  expect(normal.apex).toBeLessThan(0.42)
  expect(Math.abs(normal.apex - fine.apex)).toBeLessThan(0.001)
  expect(Math.abs(normal.depth - fine.depth)).toBeLessThan(0.0001)
  expect(Math.abs(normal.residual)).toBeLessThan(0.05) // J out of 10.12 J
  expect(Math.abs(fine.residual)).toBeLessThan(Math.abs(normal.residual))
  expect(drop(0.25).rebound).toBeGreaterThan(normal.rebound + 0.05)
  expect(drop(1, { damping: 0.75 }).apex).toBeLessThan(normal.apex - 0.15)
  expect(drop(1, { mass: 0.5 }).depth).toBeLessThan(normal.depth)
  const soft = drop(1, { stiffness: 1660 })
  expect(soft.peak).toBeLessThan(normal.peak)
  expect(soft.duration).toBeGreaterThan(normal.duration)
  expect(soft.area).toBeGreaterThan(normal.area)
  expect(soft.depth).toBeGreaterThan(normal.depth)
  const elastic = drop(1, { damping: 0, recovery: 0 })
  expect(elastic.loss).toBe(0)
  expect(elastic.apex).toBeCloseTo(1, 3)
})

test('a 2022 Cargo pressure-only spring and fitted loss reproduce the published drop band', () => {
  // FIRST 2022 §5.7. Hold the model diameter and fitted damping fixed to
  // isolate the effect of the permitted gauge-pressure range.
  const cargo = { radius: 0.12065, mass: 0.2693, drag: 0.0151, stiffness: 0, damping: 0.03 }
  const trial = (psi: number, rate = 4800) =>
    drop(0.9144, { ...cargo, pressure: psi * 6894.757 }, rate)
  const low = trial(3),
    mid = trial(3.5),
    high = trial(4)
  expect(mid.apex).toBeGreaterThanOrEqual(0.635)
  expect(mid.apex).toBeLessThanOrEqual(0.762)
  expect(Math.abs(mid.apex - trial(3.5, 9600).apex)).toBeLessThan(0.001)
  expect(high.depth).toBeLessThan(low.depth - 0.0015)
  expect(high.peak).toBeGreaterThan(low.peak + 40)
})

test('two free robots squeeze and release a loose piece without gaining momentum or energy', () => {
  const piece = new Compression(sample)
  const dt = 1 / 2400
  const ml = 45,
    mr = 52
  let x = 0.007,
    v = 0.1,
    left = -radius - 0.01,
    right = radius + 0.01,
    vl = 0.45,
    vr = -0.38
  const momentum = () => ml * vl + mr * vr + piece.mass * v
  const kinetic = () => (ml * vl ** 2 + mr * vr ** 2 + piece.mass * v ** 2) / 2
  const initial = kinetic(),
    initialMomentum = momentum()
  let together = 0,
    loss = 0,
    elastic = 0,
    gap = Infinity
  for (let i = 0; i < 1680; i++) {
    const state = piece.step(dt, { position: [x, 0, 0], velocity: [v, 0, 0] }, [
      { id: 'left', normal: [-1, 0, 0], at: [left, 0, 0], velocity: [vl, 0, 0] },
      { id: 'right', normal: [1, 0, 0], at: [right, 0, 0], velocity: [vr, 0, 0] },
    ])
    if (state.patches.length === 2) together += dt
    loss += state.dissipated
    elastic = state.elastic
    for (const p of state.patches) {
      if (p.id === 'left') vl += (dt * p.reaction[0]) / ml
      else vr += (dt * p.reaction[0]) / mr
    }
    v += (dt * state.force[0]) / piece.mass
    left += dt * vl
    right += dt * vr
    x += dt * v
    gap = Math.min(gap, right - left)
  }
  expect(together).toBeGreaterThan(0.25)
  expect(gap).toBeLessThan(0.35)
  expect(vl).toBeLessThan(0)
  expect(vr).toBeGreaterThan(0)
  expect(momentum()).toBeCloseTo(initialMomentum, 10)
  expect(loss).toBeGreaterThan(1)
  expect(Math.abs(kinetic() + elastic + loss - initial)).toBeLessThan(0.01)
})

test('a driven robot pins a loose ball against a wall and bulge raises it off its original centre', () => {
  const piece = new Compression(sample)
  const dt = 1 / 1200
  const drive = 200,
    weight = 9.81 * piece.mass
  let x = radius + 0.025,
    y = radius,
    vx = 0,
    vy = 0
  let face = 2 * radius + 0.05,
    speed = 0,
    peak = 0
  const body = (): CompressionBody => ({ position: [x, y, 0], velocity: [vx, vy, 0] })
  const planes = (): CompressionPlane[] => [
    floor,
    { id: 'wall', at: [0, 0, 0], normal: [-1, 0, 0] },
    { id: 'robot', at: [face, 0, 0], normal: [1, 0, 0], velocity: [speed, 0, 0] },
  ]
  for (let i = 0; i < 3600; i++) {
    const state = piece.step(dt, body(), planes())
    const reaction = state.patches.find((p) => p.id === 'robot')?.reaction[0] ?? 0
    peak = Math.max(peak, reaction)
    speed += (dt * (reaction - drive - 350 * speed)) / 45
    vx += (dt * state.force[0]) / piece.mass
    vy += (dt * (state.force[1] - weight)) / piece.mass
    x += dt * vx
    y += dt * vy
    face += dt * speed
  }
  const final = piece.step(dt, body(), planes())
  expect(peak).toBeGreaterThan(drive + 10)
  expect(final.patches).toHaveLength(3)
  for (const p of final.patches) expect(p.force).toBeCloseTo(p.id === 'floor' ? weight : drive, 1)
  expect(x).toBeCloseTo(face / 2, 5)
  expect(face).toBeCloseTo(0.3243, 4)
  expect(y).toBeGreaterThan(radius + 0.006)
  expect(y + deformPoint(final.shape, [0, -radius, 0])[1]).toBeCloseTo(0, 9)
})

test('actuator work covers stored and dissipated energy throughout squeeze, hold and release', () => {
  const rate = 2400,
    dt = 1 / rate
  const piece = new Compression(sample)
  let work = 0,
    lost = 0,
    peak = 0,
    excess = 0,
    lingering = 0,
    last = 0
  for (let i = 1; i <= rate; i++) {
    const t = i / rate
    const speed = t <= 0.25 ? -0.2 : t <= 0.5 ? 0 : t <= 0.75 ? 0.2 : 0
    const half = radius - 0.2 * Math.min(0.25, t, Math.max(0, 0.75 - t))
    const state = piece.step(dt, origin, t > 0.75 ? [] : jaws(half, speed))
    for (const p of state.patches) work -= speed * dt * p.force
    lost += state.dissipated
    peak = Math.max(peak, state.elastic)
    last = state.elastic
    excess = Math.max(excess, last + lost - work)
    if (t === 0.75) {
      expect(state.patches).toHaveLength(0)
      lingering = radius - deformPoint(state.shape, [radius, 0, 0])[0]
    }
  }
  expect(peak).toBeGreaterThan(10)
  expect(lingering).toBeGreaterThan(0.0005)
  expect(last).toBeLessThan(1e-8)
  expect(excess).toBeLessThan(1e-9)
  expect(lost).toBeGreaterThan(1)
  expect(work - lost).toBeLessThan(0.04)
})

test('bad material, pose, timestep and patch data fail before advancing the history', () => {
  for (const bad of [
    { mass: 0 },
    { radius: NaN },
    { stiffness: 0 },
    { damping: -1 },
    { bulge: 0.51 },
    { recovery: -1 },
    { pressure: Infinity },
    { bulk: 1 },
  ])
    expect(() => new Compression({ ...sample, ...bad })).toThrow()
  const c = new Compression(sample)
  c.step(1 / 240, origin, jaws(0.16))
  const saved = c.save()
  expect(() => c.step(0, origin, [])).toThrow()
  expect(() => c.step(1 / 240, { ...origin, rotation: [0, 0, 0, 0] }, [])).toThrow()
  expect(() => c.step(1 / 240, origin, [floor, floor])).toThrow()
  for (const bad of [
    { load: -1 },
    { stiffness: 0 },
    { skinStiffness: 0 },
    { area: NaN },
    { normal: [0, 0, 0] as Vec3 },
  ])
    expect(() => c.step(1 / 240, origin, [{ ...floor, ...bad }])).toThrow()
  expect(c.save()).toEqual(saved)
})
