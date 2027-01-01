import { expect, test } from 'bun:test'
import { structuralMaterials } from '../shared/materials/structure'
import {
  frameCsv,
  frameDefaults,
  frameGap,
  frameStocks,
  frameSummary,
  frameTrial,
  type FrameSetup,
  type FrameSide,
} from '../shared/trial/frame'

const impact = frameTrial()
const turn: FrameSetup = { ...frameDefaults, mode: 'turn' }

test('both intakes flex relative to their moving mounts and separate after contact', () => {
  const { setup, samples, rate, peak } = impact
  expect(samples).toHaveLength(1 + 0.6 * rate)
  expect(samples[0].a.mount).toBe(-0.006)
  expect(samples[0].b.mount).toBe(0.006)
  const contact = samples.findIndex((s) => s.force > 0)
  expect(contact).toBe(Math.ceil((frameGap / setup.closingSpeed) * rate))
  expect(samples[contact - 1].a.flex).toBe(0)
  expect(samples[contact - 1].b.flex).toBe(0)
  expect(samples[peak.a].a.flex * 1000).toBeCloseTo(-22.55, 2)
  expect(samples[peak.b].b.flex * 1000).toBeCloseTo(1.463, 2)
  expect(samples[peak.force].force).toBeCloseTo(6.48, 2)
  expect(samples.at(-1)!.force).toBe(0)
  expect(samples.at(-1)!.impulse).toBeCloseTo(0.616, 3)
  expect(samples.at(-1)!.a.mount).toBeLessThan(samples[0].a.mount)
  expect(samples.at(-1)!.b.mount).toBeGreaterThan(samples[0].b.mount)
  for (let i = 1; i < samples.length; i++) {
    const { time, a, b, force, impulse } = samples[i]
    const gap = b.mount + b.flex - (a.mount + a.flex)
    expect(time).toBe(i / rate)
    expect(force).toBeCloseTo(setup.skin * Math.max(0, -gap), 9)
    expect(impulse).toBeGreaterThanOrEqual(samples[i - 1].impulse)
  }
})

test('each carriage and the moving beam masses receive exactly one opposite impulse', () => {
  const { setup, samples, rate } = impact
  for (const id of ['a', 'b'] as const) {
    const sign = id === 'a' ? -1 : 1
    const kgPerM = structuralMaterials[setup[id]].density * setup.height * setup.thickness
    const total = setup.cartMass + kgPerM * setup.length + setup.tipMass
    function massPosition({ mount, shape, flex }: FrameSide) {
      const last = shape.length - 1
      const segment = (kgPerM * (setup.length - setup.clamp)) / last
      let sum = total * mount + setup.tipMass * flex
      for (let j = 1; j <= last; j++) sum += shape[j] * segment * (j === last ? 0.5 : 1)
      return sum
    }
    // Midpoint integration gives the mean of the two endpoint momenta.
    let worst = 0
    for (let i = 1; i < samples.length; i++) {
      const previous = samples[i - 1],
        next = samples[i]
      const momentum = (massPosition(next[id]) - massPosition(previous[id])) * rate
      const expected = (sign * (previous.impulse + next.impulse - total * setup.closingSpeed)) / 2
      worst = Math.max(worst, Math.abs(momentum - expected))
    }
    expect(worst).toBeLessThan(1e-9)
  }
})

test('spring work matches the stored energy change even when a hit spans a fraction of one tick', () => {
  const light = frameTrial({
    ...frameDefaults,
    a: 'polycarbonate',
    b: 'polycarbonate',
    tipMass: 0,
    cartMass: 0.5,
    skin: 50000,
    closingSpeed: 1.8,
    height: 0.02,
    length: 0.2,
    clamp: 0.12,
    thickness: 0.003,
  })
  for (const { setup, samples, rate } of [impact, light]) {
    let worst = 0
    let transitions = 0
    for (let i = 1; i < samples.length; i++) {
      const p = samples[i - 1],
        q = samples[i]
      const before = p.b.mount + p.b.flex - (p.a.mount + p.a.flex)
      const after = q.b.mount + q.b.flex - (q.a.mount + q.a.flex)
      if (before * after < 0) transitions++
      const work = (after - before) * (q.impulse - p.impulse) * rate
      const stored = (q.force ** 2 - p.force ** 2) / (2 * setup.skin)
      worst = Math.max(worst, Math.abs(work + stored))
    }
    expect(transitions).toBeGreaterThan(0)
    expect(worst).toBeLessThan(1e-11)
  }
})

test('swapping stock reflects the motion, and a hit against the same stock splits flex equally', () => {
  const reverse = frameTrial({ ...frameDefaults, a: frameDefaults.b, b: frameDefaults.a })
  const same = frameTrial({ ...frameDefaults, a: frameDefaults.b })
  for (const i of [...Object.values(impact.peak), impact.samples.length - 1]) {
    const { a, b, force } = impact.samples[i]
    expect(reverse.samples[i].force).toBeCloseTo(force, 9)
    expect(reverse.samples[i].b.flex).toBeCloseTo(-a.flex, 10)
    expect(reverse.samples[i].a.load).toBeCloseTo(-b.load, 9)
  }
  const { a, b } = same.samples[same.peak.a]
  expect(a.flex).toBeLessThan(0)
  expect(a.flex).toBeCloseTo(-b.flex, 12)
  expect(a.stress).toBeCloseTo(b.stress, 5)
  const idle = frameSummary(frameTrial({ ...frameDefaults, closingSpeed: 0 }))
  expect([idle.a.flexM, idle.b.flexM, idle.impulseNs]).toEqual([0, 0, 0])
})

test('in a turn both strips lag toward −Z, reversing with yaw and scaling with stock and backing', () => {
  const left = frameTrial(turn)
  const right = frameTrial({ ...turn, yawRate: -turn.yawRate })
  const steel = frameSummary(frameTrial({ ...turn, a: 'steel' }))
  const { a, b, contactN } = frameSummary(left)
  expect(a.flexM * 1000).toBeCloseTo(18.325, 3)
  expect(b.flexM * 1000).toBeCloseTo(0.551, 3)
  expect(steel.a.flexM * 1000).toBeCloseTo(0.324, 3)
  expect(steel.a.clampN).toBeGreaterThan(2 * a.clampN)
  expect(steel.a.stripKg).toBeCloseTo(7850 * 0.42 * 0.006 * 0.055, 8)
  expect(contactN).toBe(0)
  expect(left.samples[left.peak.a].a.flex).toBeLessThan(0)
  expect(left.samples[left.peak.b].b.flex).toBeLessThan(0)
  expect(left.samples.at(-1)!.yaw).toBeCloseTo(turn.yawRate * (0.6 - turn.riseTime / 2), 10)
  expect(left.samples[(left.rate * turn.riseTime) / 2].yawRate).toBeCloseTo(turn.yawRate / 2, 9)
  for (const i of [
    1,
    left.peak.a,
    left.peak.b,
    left.peak.loadA,
    left.peak.loadB,
    left.samples.length - 1,
  ]) {
    expect(right.samples[i].yaw).toBeCloseTo(-left.samples[i].yaw, 12)
    expect(right.samples[i].a.flex).toBeCloseTo(-left.samples[i].a.flex, 12)
    expect(right.samples[i].b.load).toBeCloseTo(-left.samples[i].b.load, 10)
  }
  expect(frameSummary(frameTrial({ ...turn, clamp: 0.12 })).a.flexM).toBeLessThan(a.flexM)
  expect(frameSummary(frameTrial({ ...turn, tipMass: 0 })).a.flexM).toBeLessThan(a.flexM)
})

test('a settled metal panel agrees with transverse equilibrium and cantilever compliance in SI', () => {
  const setup: FrameSetup = { ...turn, a: 'steel', length: 0.3, thickness: 0.009 }
  const { samples } = frameTrial(setup)
  const length = setup.length - setup.clamp
  const iy = (setup.height * setup.thickness ** 3) / 12
  for (const id of ['a', 'b'] as const) {
    const material = structuralMaterials[setup[id]]
    const end = samples.at(-1)![id]
    const count = end.shape.length - 1
    const mass = (material.density * length * setup.height * setup.thickness) / count
    let force = 0,
      displacement = 0
    for (let i = 1; i <= count; i++) {
      const x = (length * i) / count
      const load =
        (i === count ? setup.tipMass + mass / 2 : mass) * setup.driveSpeed * setup.yawRate
      force += load
      displacement -= (load * x * x * (3 * length - x)) / (6 * material.young * iy)
    }
    expect(end.load).toBeCloseTo(force, 7)
    expect(end.flex).toBeCloseTo(displacement, 11)
  }
})

test('halving the fixed timestep converges for both contact and inertial loading', () => {
  for (const mode of ['impact', 'turn'] as const) {
    for (const a of frameStocks) {
      const setup = { ...frameDefaults, mode, a }
      const normal = frameSummary(frameTrial(setup))
      const fine = frameSummary(frameTrial(setup, normal.rate * 2))
      const compare = (v: number, reference: number) =>
        expect(Math.abs(v / reference - 1)).toBeLessThan(0.005)
      for (const id of ['a', 'b'] as const) {
        compare(normal[id].flexM, fine[id].flexM)
        compare(normal[id].clampN, fine[id].clampN)
      }
      if (mode === 'impact') {
        compare(normal.contactN, fine.contactN)
        compare(normal.impulseNs, fine.impulseNs)
      }
    }
  }
})

test('a partial run ends at the rotation or yield boundary and labels the CSV', () => {
  const excessive = frameTrial({ ...frameDefaults, closingSpeed: 2 })
  expect(excessive.stopped).toBe('rotation')
  expect(excessive.samples.length).toBeLessThan(impact.samples.length)
  const yielded = frameTrial({
    ...turn,
    a: 'aluminum6061',
    b: 'steel',
    height: 0.02,
    thickness: 0.003,
    driveSpeed: 5,
    yawRate: 8,
    tipMass: 0.8,
    riseTime: 0.05,
  })
  expect(yielded.stopped).toBe('yield')
  const [header, ...data] = frameCsv(excessive).split('\n')
  const names = header.split(',')
  const last = data.at(-1)!.split(',')
  expect(data.length).toBe(excessive.samples.length)
  expect(last.length).toBe(names.length)
  const field = (name: string) => last[names.indexOf(name)]
  expect(field('stop')).toBe('rotation')
  expect(field('A_material')).toBe('polycarbonate')
  expect(+field('thickness_m')).toBe(0.006)
  expect(+field('tip_kg')).toBe(0.12)
  expect(+field('time_s')).toBe(excessive.samples.at(-1)!.time)
  expect(+field('A_flex_m')).toBe(excessive.samples.at(-1)!.a.flex)
  expect(+field('contact_N')).toBe(excessive.samples.at(-1)!.force)
})

test('reject unknown materials, malformed dimensions, unit mixups and unsuitable clocks', () => {
  for (const edit of [
    { a: 'copper' },
    { mode: 'drop' },
    { thickness: 6 },
    { skin: NaN },
    { clamp: 0.2 },
    { cartMass: 0 },
    { tipMass: -1 },
    { length: undefined },
    { driveSpeed: Infinity },
    { stiffnes: 4 },
  ])
    expect(() => frameTrial({ ...frameDefaults, ...edit } as FrameSetup)).toThrow()
  for (const rate of [0, 120, 480.5, 1921, Infinity, 15365])
    expect(() => frameTrial(frameDefaults, rate)).toThrow()
})
