import { expect, test } from 'bun:test'
import { checkPiece } from '../../shared/physics/rigid/definitions'
import { compile, pressedBody } from '../../shared/physics/rigid/dents'
import { softRod, solidPoses } from '../../shared/physics/rigid/flexible'
import { identity } from '../../shared/physics/rigid/math'
import { loadPhysics } from '../../shared/physics/rigid/rapier'
import type { PieceSpec } from '../../shared/physics/rigid/types'
import {
  readPieceVariation,
  sampleFactors,
  samplePiece,
  type PieceTolerance,
  type PieceVariation,
} from '../../shared/physics/rigid/variation'
import { wheelDents, type Shaft } from '../../shared/physics/rigid/wheels'
import { dropBall } from '../../shared/trial/drop'
import { pieces as reefscape } from '../../src/2025/pieces'
import { pieces as rebuilt } from '../../src/2026/fuel'

const ball = rebuilt.fuel.spec
const vary = (fuel: PieceTolerance, seed = 1414): PieceVariation => ({ seed, profiles: { fuel } })
const fixed = (factor: number) => [factor, factor] as const
const fuel: PieceTolerance = {
  size: [145 / 150, 155 / 150],
  mass: [203 / 215, 227 / 215],
  stiffness: [0.75, 1.125],
}

test('nominal pieces keep their shared geometry and an empty profile does nothing', () => {
  expect(samplePiece(ball, 'fuel', 1)).toBe(ball)
  expect(samplePiece(ball, 'fuel', 1, vary({}))).toBe(ball)
  expect(samplePiece(ball, 'other', 1, vary(fuel))).toBe(ball)
  expect(samplePiece(ball, 'toString', 1, vary(fuel))).toBe(ball)
  expect(Object.values(sampleFactors('fuel', 0)).every((v) => v === 1)).toBeTrue()
})

test('piece identity, seed and parameter select independent replayable draws', () => {
  const variation = vary(fuel)
  const first = sampleFactors('fuel', 37, variation)
  // A replay fixture catches changes in the seed mixer and distribution.
  expect(first.size).toBe(0.9872451556884081)
  expect(first.mass).toBe(0.9904034213250721)
  expect(first.stiffness).toBe(1.0214663584984385)
  const expanded = readPieceVariation({
    profiles: { other: fuel, fuel: { drag: [0.5, 2], ...fuel, friction: fuel.size } },
    seed: variation.seed,
  })
  for (const id of [38, 0, 37 + 2 ** 32, Number.MAX_SAFE_INTEGER])
    expect(sampleFactors('fuel', id, variation).size).not.toBe(first.size)
  expect(sampleFactors('other', 37, expanded).size).not.toBe(first.size)
  expect(sampleFactors('fuel', 37, vary(fuel, 0)).size).not.toBe(first.size)
  const again = sampleFactors('fuel', 37, expanded)
  expect(again.size).toBe(first.size)
  expect(again.mass).toBe(first.mass)
  expect(again.stiffness).toBe(first.stiffness)
  expect(again.friction).not.toBe(first.size)
  const restored = readPieceVariation(JSON.parse(JSON.stringify(variation)))
  expect(samplePiece(ball, 'fuel', 37, restored)).toEqual(samplePiece(ball, 'fuel', 37, variation))
})

test('bounded triangular draws peak at nominal or the nearer edge of a one-sided range', () => {
  const profile = vary({ size: [0.9, 1.1], mass: [0.4, 0.7], stiffness: [1.1, 1.4] })
  let central = 0,
    light = 0,
    stiff = 0
  const n = 4096
  for (let id = 0; id < n; id++) {
    const { size, mass, stiffness } = sampleFactors('fuel', id, profile)
    if (size < 0.9 || size > 1.1 || mass < 0.4 || mass > 0.7 || stiffness < 1.1 || stiffness > 1.4)
      throw new Error('Out-of-bounds draw at ' + id)
    if (Math.abs(size - 1) < 0.05) central++
    light += mass
    stiff += stiffness
  }
  // A symmetric triangle places 3/4 of the probability in its middle half.
  expect(Math.abs(central / n - 0.75)).toBeLessThan(0.025)
  expect(Math.abs(light / n - 0.6)).toBeLessThan(0.005)
  expect(Math.abs(stiff / n - 1.2)).toBeLessThan(0.005)
})

test('fixed endpoints preserve sphere moments and area without adding a second lift area', () => {
  const p = samplePiece(
    ball,
    'fuel',
    9,
    vary({
      size: fixed(155 / 150),
      mass: fixed(203 / 215),
      stiffness: fixed(0.2),
      friction: fixed(0.5),
      restitution: fixed(5),
      drag: fixed(1.25),
      rollingResistance: fixed(0),
      magnus: fixed(0.8),
    }),
  )
  expect(p.mass).toBeCloseTo(0.203, 14)
  expect(p.body[0].shape).toEqual({ type: 'ball', radius: 0.0775 })
  for (const moment of p.inertia) expect(moment).toBeCloseTo(0.4 * 0.203 * 0.0775 ** 2, 15)
  expect(p.drag).toBeCloseTo(ball.drag! * (155 / 150) ** 2 * 1.25, 14)
  expect(p.rollingResistance).toBe(0)
  expect(p.magnus).toBe(ball.magnus! * 0.8)
  expect(p.spinFriction).toBe(ball.spinFriction)
  expect(p.spinDecay).toBe(ball.spinDecay)
  expect(p.skin.stiffness).toBe(ball.skin.stiffness * 0.2)
  expect(p.material).toEqual({ friction: ball.material.friction / 2, restitution: 1 })
  expect(checkPiece(p)).toEqual([])
})

test('compound skins, offsets, round edges and cavity walls scale once, without aliases', () => {
  const spec: PieceSpec = {
    body: [
      {
        shape: { type: 'box', half: [1, 2, 3], round: 0.25 },
        at: [0, 1, -1],
        rotation: identity,
        skin: { stiffness: 900, firm: 0.02, relaxation: 0.006 },
      },
      { shape: { type: 'taper', halfHeight: 2, bottom: 1, top: 0 } },
      { shape: { type: 'cylinder', halfHeight: 2, radius: 1 } },
      { shape: { type: 'torus', radius: 2, tube: 0.25 } },
    ],
    cavity: [
      {
        at: [1, 2, 3],
        shape: {
          type: 'hull',
          points: [
            [0, 0, 0],
            [1, 0, 0],
            [0, 1, 0],
            [0, 0, 1],
          ],
        },
      },
    ],
    center: [0.25, 0, -0.25],
    axis: [0, 1, 0],
    mass: 2,
    inertia: [2, 3, 4],
    material: { friction: 0.6, restitution: 0.4 },
    skin: { stiffness: 1200 },
  }
  const profile = vary({
    size: fixed(0.5),
    mass: fixed(2),
    stiffness: fixed(0.5),
    firm: fixed(1.5),
    relaxation: fixed(2),
  })
  const before = structuredClone(spec)
  const p = samplePiece(spec, 'fuel', 0, profile)
  expect(p.body.map((part) => part.shape)).toEqual([
    { type: 'box', half: [0.5, 1, 1.5], round: 0.125 },
    { type: 'taper', halfHeight: 1, bottom: 0.5, top: 0 },
    { type: 'cylinder', halfHeight: 1, radius: 0.5 },
    { type: 'torus', radius: 1, tube: 0.125 },
  ])
  expect(p.body[0].at).toEqual([0, 0.5, -0.5])
  expect(p.body[0].rotation).toEqual(identity)
  expect(p.body[0].rotation).not.toBe(identity)
  expect(p.center).toEqual([0.125, 0, -0.125])
  expect(p.axis).toEqual(spec.axis)
  expect(p.axis).not.toBe(spec.axis)
  expect(p.cavity).toEqual([
    {
      at: [0.5, 1, 1.5],
      shape: {
        type: 'hull',
        points: [
          [0, 0, 0],
          [0.5, 0, 0],
          [0, 0.5, 0],
          [0, 0, 0.5],
        ],
      },
    },
  ])
  expect(p.inertia).toEqual([1, 1.5, 2])
  expect(p.body[0].skin).toEqual({ stiffness: 450, firm: 0.015, relaxation: 0.012 })
  expect(p.skin).toEqual({ stiffness: 600, firm: 0.05 * 0.5 * 1.5, relaxation: 0.016 })
  expect(p.drag).toBeUndefined()
  expect(p.magnus).toBeUndefined()
  const sibling = samplePiece(spec, 'fuel', 1, profile)
  p.body[0].skin!.stiffness = 100
  p.body[0].shape = { type: 'ball', radius: 1 }
  p.material.friction = 0
  p.skin.firm = 1
  expect(sibling).toEqual(samplePiece(before, 'fuel', 0, profile))
  expect(spec).toEqual(before)
})

test('a scaled flexible rod matches a freshly generated beam under the same bend', () => {
  const stock: PieceSpec = {
    ...softRod(1, 0.02, { young: 1e5 }, 4),
    material: ball.material,
    skin: ball.skin,
    mass: 0.1,
    inertia: [0.01, 0.0001, 0.01],
  }
  const p = samplePiece(
    stock,
    'fuel',
    4,
    vary({ size: fixed(1.1), stiffness: fixed(0.2), firm: fixed(0.8), relaxation: fixed(1.5) }),
  )
  const reference = softRod(1.1, 0.02 * 1.1, { young: 2e4 }, 4)
  expect(p.body).toEqual(reference.body)
  p.bends!.forEach((joint, i) => {
    const expected = reference.bends![i]
    expect(joint.at).toEqual(expected.at)
    expect(joint.along).toEqual(expected.along)
    expect(joint.along).not.toBe(stock.bends![i].along)
    expect(joint.between).toEqual(expected.between)
    expect(joint.bend).toBeCloseTo(expected.bend, 12)
    expect(joint.twist).toBeCloseTo(expected.twist, 12)
    expect(joint.firm).toBeCloseTo(1.1 * 0.8, 12)
    expect(joint.relaxation).toBe(0.003 * 1.5)
  })
  const pose = {
    position: [0, 0, 0] as const,
    rotation: identity,
    bend: [0, 0, 0.2, 0, 0, 0.1, 0, 0, -0.1, 0, 0, -0.2],
  }
  const original = solidPoses(stock, pose)
  solidPoses(p, pose).forEach(({ position }, i) => {
    position.forEach((axis, k) => expect(axis).toBeCloseTo(original[i].position[k] * 1.1, 12))
  })
})

test('lower fill at fixed Algae diameter gives a deeper skin dent and less rebound', async () => {
  await loadPhysics()
  const nominal = reefscape.algae.spec
  const soft = samplePiece(nominal, 'algae', 0, {
    seed: 0,
    profiles: { algae: { inflation: fixed(0.64) } },
  })
  expect(soft.body).toEqual(nominal.body)
  expect(soft.inertia).toEqual(nominal.inertia)
  expect(soft.skin.stiffness).toBeCloseTo(nominal.skin.stiffness * 0.64, 10)
  expect(soft.skin.firm).toBeCloseTo(nominal.skin.firm! / 0.8, 12)
  expect(soft.material.restitution).toBeCloseTo(nominal.material.restitution * 0.8, 12)
  // A 40 mm radius roller, with 40 mm interference at the equator.
  const wheel: Shaft = {
    radius: 0.04,
    wheels: [0],
    width: 0.03,
    stiffness: 3000,
    friction: 0.8,
    center: [0, nominal.body[0].shape.radius, 0],
    axis: [0, 0, 1],
    velocity: [0, 0, 0],
    axisVelocity: [0, 0, 0],
    speed: 0,
    target: 0,
    pull: 0,
  }
  const squeeze = (spec: PieceSpec) =>
    wheelDents([wheel], pressedBody(compile(spec), { position: [0, 0, 0], rotation: identity }))[0]
  const before = squeeze(nominal),
    after = squeeze(soft)
  expect(after.force).toBeLessThan(before.force)
  expect(after.at[1]).toBeLessThan(before.at[1])
  const rebound = (spec: PieceSpec) => {
    const drop = dropBall(spec, 'carpet', 1)
    return drop.heights[drop.peak]
  }
  expect(rebound(soft)).toBeLessThan(rebound(nominal))
})

test('saved settings have canonical order and no references back to editable inputs', () => {
  const source = {
    profiles: { red: { size: [0.9, 1.1], mass: [1, 1] }, blue: {} },
    seed: 0xffffffff,
  }
  const parsed = readPieceVariation(source)
  const reordered = readPieceVariation({
    seed: 0xffffffff,
    profiles: { blue: {}, red: { mass: [1, 1], size: [0.9, 1.1] } },
  })
  source.profiles.red.size[0] = 1.01
  expect(parsed.profiles.red.size).toEqual([0.9, 1.1])
  expect(JSON.stringify(parsed)).toBe(JSON.stringify(reordered))
  expect(readPieceVariation(parsed)).toEqual(parsed)
})

test('fill combines with independent material settings and zero survives a JSON replay', () => {
  const algae: PieceTolerance = {
    inflation: fixed(0.64),
    stiffness: fixed(1.25),
    firm: fixed(0.8),
    restitution: fixed(0.75),
    relaxation: fixed(-0),
    drag: fixed(-0),
  }
  const study = { seed: 0, profiles: { algae } }
  const factors = sampleFactors('algae', 1, study)
  expect(factors.size).toBe(1)
  expect(factors.inflation).toBe(0.64)
  expect(factors.stiffness).toBeCloseTo(0.8, 14)
  expect(factors.firm).toBeCloseTo(1, 14)
  expect(factors.restitution).toBeCloseTo(0.6, 14)
  expect(factors.relaxation).toBe(0)
  expect(factors.drag).toBe(0)
  const saved = readPieceVariation(study)
  expect(saved.profiles.algae.drag![0]).toBe(0)
  expect(sampleFactors('algae', 1, JSON.parse(JSON.stringify(saved)))).toEqual(factors)
})

test('the reader rejects malformed data, unknown keys and unsafe limits without evaluating getters', () => {
  const profile = (settings: unknown) => ({ seed: 0, profiles: { ball: settings } })
  const bad: unknown[] = [
    undefined,
    null,
    [],
    {},
    { seed: 1 },
    { profiles: {} },
    { seed: 1, profiles: [] },
    { ...profile({}), random: true },
    profile(undefined),
    profile(null),
    profile(new Date()),
    profile({ bounce: [1, 1] }),
    profile({ [Symbol('typo')]: 1 }),
    profile(Object.create({ size: [0.9, 1.1] })),
    profile(Object.defineProperty({}, 'hidden', { value: 1 })),
    ...[-1, 2 ** 32, Infinity, NaN, 0.1, '1'].map((seed) => ({ seed, profiles: {} })),
    ...[
      '',
      ' ball',
      'x\ny',
      'x\u0085y',
      'x'.repeat(257),
      '__proto__',
      'prototype',
      'constructor',
      'toString',
    ].map((kind) => ({ seed: 1, profiles: { [kind]: {} } })),
    {
      seed: 1,
      profiles: Object.fromEntries(Array.from({ length: 201 }, (_, id) => ['p' + id, {}])),
    },
    ...[
      null,
      0,
      [],
      [1],
      Array(2),
      [1, 1, 1],
      ['1', 1],
      [1, undefined],
      [0, 1],
      [1, 0.9],
      [NaN, 1],
      [1, Infinity],
      [1, 2.01],
      Object.assign([1, 1], { extra: true }),
      new Float64Array([1, 1]),
    ].map((size) => profile({ size })),
  ]
  for (const key of ['mass', 'stiffness', 'firm', 'inflation']) bad.push(profile({ [key]: [0, 1] }))
  for (const key of [
    'friction',
    'restitution',
    'relaxation',
    'drag',
    'rollingResistance',
    'magnus',
  ])
    bad.push(profile({ [key]: [-1, 1] }), profile({ [key]: [1, 6] }))
  let reads = 0
  const getter = {
    enumerable: true,
    get() {
      reads++
      return 1
    },
  }
  bad.push(Object.defineProperty(profile({}), 'seed', getter))
  bad.push(profile({ size: Object.defineProperty([1, 1], 0, getter) }))
  for (const value of bad) expect(() => readPieceVariation(value)).toThrow()
  expect(reads).toBe(0)
})

test('unsafe body IDs and values beyond the solver precision fail before a sample is used', () => {
  for (const id of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    expect(() => sampleFactors('fuel', id, vary(fuel))).toThrow(/id/)
  expect(() => samplePiece(ball, 'fuel', 1, vary({ inflation: fixed(0) }))).toThrow(/inflation/)
  expect(() => samplePiece({ ...ball, mass: 2e38 }, 'fuel', 1, vary({ mass: fixed(2) }))).toThrow(
    /mass/,
  )
})
