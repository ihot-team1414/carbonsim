import { expect, test } from 'bun:test'
import {
  rectangle,
  roundSection,
  structuralMaterials,
  type StructuralMaterial,
} from '../shared/materials/structure'
import { add, dot, type Vec3 } from '../shared/physics/rigid/math'
import {
  FlexFrame,
  type FrameInput,
  type FrameNode,
  type FrameSpec,
  type FrameState,
} from '../shared/physics/structure/frame'

const { polycarbonate: pc, aluminum6061, steel } = structuralMaterials
const length = 0.45,
  bar = rectangle(0.02, 0.01),
  dt = 1 / 480

function rail(n: number, material: StructuralMaterial = pc, section = bar, span = length) {
  const nodes: FrameNode[] = Array.from({ length: n + 1 }, (_, i) => ({
    at: [(span * i) / n, 0, 0],
    fixed: !i,
  }))
  const beams = Array.from({ length: n }, (_, i) => ({ a: i, b: i + 1, material, section }))
  return { nodes, beams }
}

function settle(spec: FrameSpec, input: FrameInput) {
  const f = new FlexFrame({ massDamping: 21, stiffnessDamping: 0.002, ...spec })
  for (let i = 0; i < 960; i++) f.step(dt, input)
  return f.state()
}

function relative(actual: number, expected: number, tolerance: number) {
  expect(Math.abs(actual / expected - 1), `${actual} vs ${expected}`).toBeLessThan(tolerance)
}

test('one cantilever recovers all six tip motions and combined root stress', () => {
  const n = 6,
    l = length,
    e = pc.young
  const force: Vec3 = [8, -1, 2],
    moment: Vec3 = [0.1, 0.02, -0.1]
  const state = settle(rail(n), { loads: [{ node: n, force, moment }] })
  const { displacement: u, rotation: r } = state.nodes[n]
  relative(u[0], (force[0] * l) / (e * bar.area), 2e-5)
  relative(u[1], ((force[1] * l ** 3) / 3 + (moment[2] * l ** 2) / 2) / (e * bar.iz), 1e-7)
  relative(u[2], ((force[2] * l ** 3) / 3 - (moment[1] * l ** 2) / 2) / (e * bar.iy), 1e-7)
  relative(r[0], (moment[0] * l) / (pc.shear * bar.torsion), 2e-5)
  relative(r[1], (moment[1] * l - (force[2] * l ** 2) / 2) / (e * bar.iy), 2e-5)
  relative(r[2], (moment[2] * l + (force[1] * l ** 2) / 2) / (e * bar.iz), 2e-5)
  const sigma =
    force[0] / bar.area +
    (Math.abs(moment[1] - l * force[2]) * bar.z) / bar.iy +
    (Math.abs(moment[2] + l * force[1]) * bar.y) / bar.iz
  relative(
    state.beams[0].stress,
    Math.hypot(sigma, (Math.sqrt(3) * moment[0]) / bar.torsionModulus!),
    2e-5,
  )
  relative(state.elastic, 0.5 * (dot(force, u) + dot(moment, r)), 1e-6)
  expect(state.nodes[0].displacement).toEqual([0, 0, 0])
  expect(state.beams.some((b) => b.yielded)).toBeFalse()
})

test('self-weight sag converges quadratically to wL⁴/(8EI)', () => {
  const g = 9.80665,
    weight = pc.density * bar.area * g
  const exact = (weight * length ** 4) / (8 * pc.young * bar.iz)
  for (const n of [2, 4, 8, 16]) {
    const state = settle(rail(n), { gravity: [0, -g, 0] })
    // Trapezoidal integration of the cubic tip influence function.
    expect(-state.nodes[n].displacement[1] / exact - 1).toBeCloseTo(1 / (3 * n * n), 7)
    relative(state.beams[0].stress, (((weight * length ** 2) / 2) * bar.y) / bar.iz, 1e-5)
  }
})

test('a fixed-ended field rail gives under a centre load and keeps both mounts fixed', () => {
  const span = 1.2,
    force = 100,
    tube = roundSection(0.02, 0.0015)
  const spec = rail(8, aluminum6061, tube, span)
  for (let i = 0; i <= 8; i++) spec.nodes[i].at = [0, 1, span * (i / 8 - 0.5)]
  spec.nodes[8].fixed = true
  const state = settle(spec, { loads: [{ node: 4, force: [0, -force, 0] }] })
  const sag = (force * span ** 3) / (192 * aluminum6061.young * tube.iz)
  relative(-state.nodes[4].displacement[1], sag, 1e-7)
  relative(state.beams[0].stress, (force * span * tube.y) / (8 * tube.iz), 1e-6)
  expect(state.nodes[4].rotation[0]).toBeCloseTo(0, 10)
  for (const i of [0, 8]) {
    expect(state.nodes[i].displacement).toEqual([0, 0, 0])
    expect(state.nodes[i].rotation).toEqual([0, 0, 0])
  }
})

test('a turned section follows local axes, a circular tube combines orthogonal moments radially', () => {
  const n = 3,
    { nodes, beams } = rail(n)
  const spec = { nodes, beams: beams.map((b) => ({ ...b, up: [0, 0, 1] as Vec3 })) }
  const load = { loads: [{ node: n, force: [0, 0, 1] as Vec3 }] }
  relative(settle(spec, load).nodes[n].displacement[2], length ** 3 / (3 * pc.young * bar.iz), 1e-6)
  const tube = roundSection(0.016, 0.001)
  const round = settle(rail(n, pc, tube), { loads: [{ node: n, moment: [0, 0.3, 0.4] }] })
  relative(round.beams[0].stress, (0.5 * tube.y) / tube.iz, 1e-5)
})

test('rotating the entire loaded frame in space rotates motion and preserves stress and energy', () => {
  const rotate = ([x, y, z]: Vec3): Vec3 => [
    (2 * x - 2 * y + z) / 3,
    (2 * x + y - 2 * z) / 3,
    (x + 2 * y + 2 * z) / 3,
  ]
  const spec = rail(4)
  const a = new FlexFrame(spec)
  const b = new FlexFrame({
    nodes: spec.nodes.map((node) => ({ ...node, at: rotate(node.at) })),
    beams: spec.beams.map((beam) => ({ ...beam, up: rotate([0, 1, 0]) })),
  })
  const input = (map: (v: Vec3) => Vec3): FrameInput => ({
    gravity: map([0, -9.8, 0]),
    baseAlpha: map([0.5, 4, -1]),
    baseOmega: map([-0.5, 2, 1]),
    loads: [{ node: 4, force: map([1, 1, 0.5]), offset: map([0.04, 0.03, -0.01]) }],
  })
  for (let i = 0; i < 50; i++) {
    a.step(
      dt,
      input((v) => v),
    )
    b.step(dt, input(rotate))
  }
  const x = a.state(),
    y = b.state()
  for (const field of ['displacement', 'rotation', 'velocity', 'spin'] as const) {
    const target = rotate(x.nodes[4][field])
    for (let i = 0; i < 3; i++) expect(y.nodes[4][field][i]).toBeCloseTo(target[i], 9)
  }
  relative(x.beams[0].stress, y.beams[0].stress, 1e-9)
  relative(x.elastic, y.elastic, 1e-9)
  relative(x.kinetic, y.kinetic, 1e-9)
})

test('first bending frequency converges to the cantilever mode, including the step size error', () => {
  const exact =
    (1.8751040687 ** 2 * Math.sqrt((pc.young * bar.iy) / (pc.density * bar.area))) /
    (2 * Math.PI * length ** 2)
  const equilibrium = length ** 3 / (3 * pc.young * bar.iy)
  const errors = [2, 4, 8, 16].map((n) => {
    const f = new FlexFrame({ ...rail(n), massDamping: 0, stiffnessDamping: 0 })
    const crossings: number[] = []
    let previous = -equilibrium
    for (let i = 1; i <= 1100; i++) {
      const state = f.step(dt, { loads: [{ node: n, force: [0, 0, 1] }] })
      const z = state.nodes[n].displacement[2] - equilibrium
      if (z > 0 && previous <= 0) crossings.push((i - z / (z - previous)) * dt)
      previous = z
    }
    const frequency = (crossings.length - 1) / (crossings.at(-1)! - crossings[0])
    return Math.abs(frequency / exact - 1)
  })
  expect(errors[0]).toBeGreaterThan(0.08)
  expect(errors[1]).toBeLessThan(errors[0] / 2)
  expect(errors[2]).toBeLessThan(errors[1] / 2)
  expect(errors[3]).toBeLessThan(0.005)
})

test('a chassis turn bends a polycarbonate intake, reverses with yaw and respects material stiffness', () => {
  const run = (material: StructuralMaterial, sign: number, h: number) => {
    const spec = rail(5, material, rectangle(0.055, 0.006), 0.36)
    spec.nodes[5].mass = 0.12
    const f = new FlexFrame(spec)
    let low = 0,
      high = 0
    for (let i = 0; i < 0.5 / h; i++) {
      const t = (i + 0.5) * h,
        angle = Math.min(Math.PI, (t * Math.PI) / 0.2)
      const omega = sign * 1.5 * (1 - Math.cos(angle))
      const alpha = t > 0.2 ? 0 : ((sign * 1.5 * Math.PI) / 0.2) * Math.sin(angle)
      const state = f.step(h, {
        baseAlpha: [0, -alpha, 0],
        baseOmega: [0, -omega, 0],
        baseAcceleration: [0, 0, 1.2 * omega],
      })
      const z = state.nodes[5].displacement[2]
      low = Math.min(low, z)
      high = Math.max(high, z)
    }
    return { low, high }
  }
  const left = run(pc, 1, dt),
    right = run(pc, -1, dt)
  expect(left.low).toBeLessThan(-0.018)
  expect(left.high).toBeGreaterThan(0.004)
  expect(right.high).toBeCloseTo(-left.low, 10)
  expect(right.low).toBeCloseTo(-left.high, 10)
  relative(left.low, run(pc, 1, dt / 2).low, 0.002)
  expect(Math.abs(run(aluminum6061, 1, dt).low)).toBeLessThan(-left.low / 25)
  expect(Math.abs(run(steel, 1, dt).low)).toBeLessThan(-left.low / 25)
})

test('translation, spin-up and steady spin load an offset joint and its rotary inertia', () => {
  const spec = rail(1)
  spec.nodes[0].at = [0.25, 0, 0]
  spec.nodes[1] = { at: [0.25 + length, 0, 0], mass: 0.2, inertia: [0.001, 0.003, 0.002] }
  const mass = 0.2 + (pc.density * length * bar.area) / 2
  const iy = 0.003 + (pc.density * length * bar.iy) / 2
  const radius = 0.25 + length,
    omega = 3,
    alpha = 5
  const direct = settle(spec, {
    loads: [
      {
        node: 1,
        force: [mass * omega ** 2 * radius, 0, -mass * (1 + alpha * radius)],
        moment: [0, iy * alpha, 0],
      },
    ],
  })
  const turn = settle(spec, {
    baseOmega: [0, -omega, 0],
    baseAlpha: [0, -alpha, 0],
    baseAcceleration: [0, 0, 1],
  })
  for (const axis of [0, 2])
    relative(turn.nodes[1].displacement[axis], direct.nodes[1].displacement[axis], 1e-8)
  expect(turn.nodes[1].displacement[0]).toBeGreaterThan(0)
  expect(turn.nodes[1].displacement[2]).toBeLessThan(0)
})

const energy = (state: FrameState) => state.kinetic + state.elastic

test('work goes into relative kinetic and elastic energy, and damping removes it on release', () => {
  const setup = rail(4)
  setup.nodes[3].at = [0.25, 0.1, -0.06]
  setup.nodes.push({ at: [0.15, 0.05, 0.09] })
  setup.beams.push({ ...setup.beams[0], a: 5, b: 2 }, { ...setup.beams[0], a: 4, b: 5 })
  const force: Vec3 = [0.5, -1, 0.7],
    moment: Vec3 = [0.015, 0, 0]
  const input = { loads: [{ node: 4, force, moment }] }
  for (const damping of [false, true]) {
    const frame = new FlexFrame(damping ? setup : { ...setup, massDamping: 0, stiffnessDamping: 0 })
    const loaded = frame.step(dt, input),
      tip = loaded.nodes[4]
    const work = dot(force, tip.displacement) + dot(moment, tip.rotation)
    let previous = energy(loaded),
      largestDrift = 0,
      largestGain = 0
    if (damping) expect(previous).toBeLessThan(work)
    else relative(previous, work, 1e-10)
    for (let i = 0; i < 960; i++) {
      const current = energy(frame.step(dt))
      largestDrift = Math.max(largestDrift, Math.abs(current / work - 1))
      largestGain = Math.max(largestGain, (current - previous) / work)
      previous = current
    }
    if (!damping) expect(largestDrift).toBeLessThan(1e-8)
    else {
      expect(largestGain).toBeLessThan(1e-10)
      expect(previous / work).toBeLessThan(0.005)
    }
  }
})

test('a contact probe predicts an eccentric hit under existing loads without consuming it', () => {
  const frame = new FlexFrame(rail(5))
  const input: FrameInput = {
    baseAlpha: [0, -3, 0],
    gravity: [0, -9.8, 0],
    loads: [{ node: 3, moment: [0, 0.03, 0] }],
  }
  frame.step(dt, input)
  const initial = frame.save()
  const offset: Vec3 = [0.035, 0.025, -0.03],
    normal: Vec3 = [0, 0.8, -0.6]
  const point = { node: 5, normal, offset }
  const fixed = frame.contact(dt, { ...point, node: 0 }, input)
  expect([fixed.freeSpeed, fixed.compliance, fixed.inverseMass]).toEqual([0, 0, 0])
  const before = frame.contact(dt, point, input)
  expect(frame.save()).toEqual(initial)
  expect(before.compliance).toBeGreaterThan(0)
  const magnitude = 3
  frame.step(dt, {
    ...input,
    loads: [...input.loads!, { node: 5, offset, force: [0, 0.8 * magnitude, -0.6 * magnitude] }],
  })
  const after = frame.contact(dt, point)
  const advance = dot(add(after.position, before.position, -1), normal)
  expect(advance).toBeCloseTo(dt * before.freeSpeed + magnitude * before.compliance, 12)
  const freeEndSpeed = 2 * before.freeSpeed - dot(before.velocity, normal)
  expect(dot(after.velocity, normal) - freeEndSpeed).toBeCloseTo(
    dt * magnitude * before.inverseMass,
    11,
  )
  expect(Math.abs(frame.state().nodes[5].rotation[0])).toBeGreaterThan(1e-5)
})

test('two approaching intakes share compression and release as the contact opens', () => {
  const section = rectangle(0.055, 0.006),
    skin = 5000
  const a = new FlexFrame(rail(5, pc, section, 0.36))
  const b = new FlexFrame(rail(5, aluminum6061, section, 0.36))
  let peakForce = 0,
    bendA = 0,
    bendB = 0,
    release = false
  for (let i = 1; i <= 48; i++) {
    // Both mounts approach at 0.8 m/s relative speed, then move apart.
    const gap = 0.012 - 0.8 * Math.min(i * dt, 0.064 - i * dt)
    const x = a.contact(dt, { node: 5, normal: [0, 0, -1] })
    const y = b.contact(dt, { node: 5, normal: [0, 0, 1] })
    const free = gap + y.position[2] - x.position[2] + dt * (x.freeSpeed + y.freeSpeed)
    const force = Math.max(0, -free / (x.compliance + y.compliance + 1 / skin))
    const za = a.step(dt, { loads: [{ node: 5, force: [0, 0, -force] }] }).nodes[5].position[2]
    const zb = b.step(dt, { loads: [{ node: 5, force: [0, 0, force] }] }).nodes[5].position[2]
    expect(skin * Math.max(0, -(gap + zb - za))).toBeCloseTo(force, 8)
    peakForce = Math.max(peakForce, force)
    if (peakForce > 0 && force === 0) release = true
    bendA = Math.max(bendA, -za)
    bendB = Math.max(bendB, zb)
  }
  expect(peakForce).toBeGreaterThan(4)
  expect(bendA).toBeGreaterThan(0.015)
  expect(bendB).toBeGreaterThan(0.001)
  expect(bendA).toBeGreaterThan(10 * bendB)
  expect(release).toBeTrue()
  expect(a.state().nodes[5].position[2]).toBeGreaterThan(0)
})

test('a controlled yield, unload and overload leaves permanent set, then a freely falling tip', () => {
  // Synthetic low strengths make both transitions testable at small rotations.
  const material = { ...pc, yieldStress: 4e6, ultimateStress: 5e6 }
  const span = 0.24,
    { nodes, beams } = rail(1, material, bar, span)
  const spec = {
    nodes,
    beams: [{ ...beams[0], hardening: 0.1 }],
    massDamping: 25,
    stiffnessDamping: 0.0007,
  }
  const frame = new FlexFrame(spec)
  const fy = (material.yieldStress * bar.iz) / (span * bar.y)
  const uy = (fy * span ** 3) / (3 * pc.young * bar.iz)
  let previous = frame.state(),
    worstGain = 0
  const load = (factor: number) => {
    const force = fy * factor
    const next = frame.step(dt, { loads: [{ node: 1, force: [0, force, 0] }] })
    const work = force * (next.nodes[1].position[1] - previous.nodes[1].position[1])
    worstGain = Math.max(worstGain, energy(next) - energy(previous) - work)
    previous = next
    return next
  }
  for (let i = 0; i < 960; i++)
    load(1.1 * (0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, (i + 0.5) * dt))))
  const loaded = frame.state()
  expect(loaded.beams[0]).toMatchObject({ yielded: true, broken: false })
  relative(loaded.beams[0].stress, 1.1 * material.yieldStress, 1e-6)
  // A tenth of yield load added at 10% tangent stiffness produces another uy.
  relative(loaded.nodes[1].position[1], 2 * uy, 1e-5)
  const yielded = JSON.parse(JSON.stringify(frame.save()))
  for (let i = 0; i < 960; i++)
    load(1.1 * (0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, (i + 0.5) * dt))))
  const rest = frame.state()
  relative(rest.nodes[1].position[1], 0.9 * uy, 1e-5)
  expect(rest.beams[0].stress).toBeLessThan(1)
  expect(rest.beams[0].yielded).toBeTrue()
  const unbroken = frame.save()
  let impact = load(2)
  for (let i = 0; i < 20 && !impact.beams[0].broken; i++) impact = load(2)
  expect(impact.beams[0].peakStress).toBeGreaterThanOrEqual(material.ultimateStress)
  expect(impact.beams[0]).toMatchObject({ broken: true, stress: 0 })
  // Damping, permanent set and fracture can only take mechanical energy away.
  expect(worstGain).toBeLessThan(1e-10)
  expect(impact.nodes[1].attached).toBeFalse()
  expect(impact.elastic).toBe(0)
  const broken = JSON.parse(JSON.stringify(frame.save()))
  const falling = frame.step(dt, { gravity: [0, -9.8, 0] })
  expect(falling.nodes[1].velocity[1]).toBeCloseTo(impact.nodes[1].velocity[1] - 9.8 * dt, 12)
  const contact = frame.contact(dt, { node: 1, normal: [0, 1, 0] })
  relative(contact.inverseMass, 2 / (material.density * span * bar.area), 1e-10)
  frame.restore(yielded)
  expect(frame.state()).toEqual(loaded)
  frame.restore(unbroken)
  expect(frame.state()).toEqual(rest)
  expect(frame.contact(dt, { node: 1, normal: [0, 1, 0] }).inverseMass).toBeLessThan(
    contact.inverseMass,
  )
  frame.restore(broken)
  expect(frame.step(dt, { gravity: [0, -9.8, 0] })).toEqual(falling)
})

test('one failed attachment leaves an alternate load path intact', () => {
  const { nodes, beams } = rail(3)
  const weak = { ...beams[0], material: { ...pc, yieldStress: 1e3, ultimateStress: 1e3 } }
  const setup = { nodes, beams: [weak, ...beams] }
  const state = settle(setup, { loads: [{ node: 3, force: [0, 1, 0] }] })
  expect(state.beams[0]).toMatchObject({ broken: true, stress: 0 })
  expect(state.beams.slice(1).every((b) => !b.broken)).toBeTrue()
  expect(state.nodes.every((node) => node.attached)).toBeTrue()
  relative(state.nodes[3].displacement[1], length ** 3 / (3 * pc.young * bar.iz), 1e-6)
  relative(state.beams[1].stress, (length * bar.y) / bar.iz, 1e-5)
})

test('checkpoint continuation is exact under changing forces, moments and timesteps', () => {
  const frame = new FlexFrame(rail(8))
  const advance = (n: number) =>
    frame.step(n % 2 ? dt : dt / 2, {
      baseOmega: [0, n / 20, 0],
      baseAlpha: [0, -0.6, 0],
      gravity: [0, -9.8, 0],
      loads: [{ node: 8, force: [1, Math.sin(n / 9), 0], moment: [0, 0.01 * Math.cos(n), 0.03] }],
    })
  for (let i = 0; i < 30; i++) advance(i)
  const saved = JSON.parse(JSON.stringify(frame.save()))
  const next = Array.from({ length: 10 }, (_, i) => advance(30 + i))
  frame.restore(saved)
  expect(Array.from({ length: 10 }, (_, i) => advance(30 + i))).toEqual(next)
  const again = new FlexFrame(rail(8))
  again.restore(saved)
  expect(again.save()).toEqual(saved)
})

test('bad geometry, loads, damping or mismatched checkpoints cannot poison a running frame', () => {
  const { nodes, beams } = rail(1)
  const malformed = [
    { ...beams[0], b: 2 },
    { ...beams[0], b: 0 },
    { ...beams[0], up: [1, 0, 0] as Vec3 },
    { ...beams[0], section: { ...bar, area: 0 } },
    { ...beams[0], material: { ...pc, ultimateStress: 1 } },
  ]
  for (const beam of malformed) expect(() => new FlexFrame({ nodes, beams: [beam] })).toThrow()
  const parallel: Vec3 = [0.12, 0.31, 0.92]
  expect(
    () =>
      new FlexFrame({
        nodes: [nodes[0], { at: parallel }],
        beams: [{ ...beams[0], up: parallel }],
      }),
  ).toThrow(/parallel/)
  expect(() => new FlexFrame({ nodes, beams, stiffnessDamping: -1 })).toThrow()
  const frame = new FlexFrame({ nodes, beams })
  frame.step(dt, { gravity: [0, -9.8, 0] })
  const saved = frame.save()
  expect(() => frame.step(0)).toThrow()
  expect(() => frame.step(dt, { loads: [{ node: 1, moment: [0, Infinity, 1] }] })).toThrow()
  expect(() => frame.step(dt, { loads: [{ node: 1.1, force: [1, 2, 3] }] })).toThrow()
  expect(() => frame.contact(dt, { node: 1, normal: [0, 0, 0] })).toThrow()
  expect(() => frame.restore(new FlexFrame(rail(1, steel)).save())).toThrow()
  expect(() => frame.restore({ ...saved, velocity: [1, ...saved.velocity.slice(1)] })).toThrow()
  expect(() => frame.restore({ ...saved, beams: [{ peakStress: 0, set: [NaN] }] })).toThrow()
  expect(frame.save()).toEqual(saved)
})
