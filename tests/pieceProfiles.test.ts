import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { checkPiece, loadPhysics } from '../shared/physics/rigid'
import {
  readPieceVariation,
  sampleFactors,
  samplePiece,
  type PieceTolerance,
} from '../shared/physics/rigid/variation'
import { dropBall } from '../shared/trial/drop'
import { invent, seasonPieces, startingDraft } from '../src/bench/pieces'
import { specimenProfile } from '../src/bench/specimens'

const stock = (key: string) => seasonPieces.find((piece) => piece.id === key)!
// A new season can still ship a nominal-only GamePiece.
const profiled = [
  'powerCube',
  'hatch',
  'cargo2019',
  'redCargo',
  'blueCargo',
  'cone',
  'cube',
  'note',
  'coral',
  'algae',
  'fuel',
  'tennis',
].map(stock)
const modes = ['typical', 'limits'] as const
const seed = 1414

function span(range: PieceTolerance['size'], nominal: number, low: number, high: number) {
  expect(range![0] * nominal).toBeCloseTo(low, 8)
  expect(range![1] * nominal).toBeCloseTo(high, 8)
}

test('both profiles produce valid, replayable specimens without changing the catalog', () => {
  for (const piece of profiled) {
    const { id, spec } = piece
    const original = structuredClone(spec)
    for (const mode of modes) {
      const profile = specimenProfile(piece, mode)
      expect(profile, id).toBeDefined()
      const settings = { seed, profiles: { [id]: profile! } }
      const replay = readPieceVariation(JSON.parse(JSON.stringify(settings)))
      const specimen = samplePiece(spec, id, 37, settings)
      expect(specimen, id).toEqual(samplePiece(spec, id, 37, replay))
      expect(checkPiece(specimen), id).toEqual([])
      expect(specimen.mass, id).not.toBe(samplePiece(spec, id, 38, settings).mass)
    }
    expect(spec, id).toEqual(original)
  }
})

test('seeded matches and typical bench trials use the same season definitions', async () => {
  await loadPhysics()
  const pieces = profiled.filter((p) => p.game && p.from !== 'ITF')
  const game = Object.fromEntries(pieces.map((p) => [p.id, p.game!]))
  const field = { fixtures: [], walls: { bounds: [-1, 16, -1, 1] as const } }
  const match = makeSimulation(field, game, seed)
  const reference = makeSimulation(field, game)
  try {
    for (const [i, piece] of pieces.entries()) {
      const { id, spec } = piece
      const start = { position: [i, 1, 0] as const }
      const body = match.world.add(id, start)
      const profile = specimenProfile(piece, 'typical')!
      const variation = { seed, profiles: { [id]: profile } }
      expect(match.world.pieceSpec(body)).toEqual(samplePiece(spec, id, body, variation))
      expect(reference.world.pieceSpec(reference.world.add(id, start))).toBe(spec)
    }
  } finally {
    reference.free()
    match.free()
  }
})

test('non-spherical stock uses its own dimensions, including the loaded Cube gauge and Coral length', () => {
  const limits = (id: string) => specimenProfile(stock(id), 'limits')!
  const typical = (id: string) => specimenProfile(stock(id), 'typical')!
  span(typical('powerCube').mass, stock('powerCube').draft.mass, 1456, 1492)
  span(limits('cone').size, stock('cone').draft.size.width, 209.55, 215.9)
  span(limits('cube').size, stock('cube').draft.size.width, 234.95, 247.65)
  span(limits('coral').size, stock('coral').draft.size.height, 298.45, 304.8)
  span(limits('coral').mass, stock('coral').spec.mass / 0.45359237, 1.1, 1.8)
  span(typical('note').size, stock('note').draft.size.width, 351, 357.5)
  span(typical('note').mass, stock('note').draft.mass, 230, 242)
  span(limits('note').size, stock('note').draft.size.width, 342.9, 368.3)
  span(limits('note').mass, stock('note').draft.mass, 229.63, 240.97)
})

test('only 2022 Cargo uses the 3–4 psi inspection, independently of diameter', () => {
  for (const id of ['redCargo', 'blueCargo']) {
    for (const mode of modes) {
      const profile = specimenProfile(stock(id), mode)!
      span(profile.inflation, 3.5, 3, 4)
      expect(profile.inflationEnergyShare).toBe(0.4)
      const factors = sampleFactors(id, 37, { seed, profiles: { [id]: profile } })
      expect(factors.stiffness).toBe(factors.inflation)
      expect(factors.firm).toBeCloseTo(1 / Math.sqrt(factors.inflation), 12)
      expect(factors.restitution ** 2).toBeCloseTo(0.6 + 0.4 * factors.inflation, 12)
      expect(factors.size).not.toBe(factors.inflation)
    }
    span(specimenProfile(stock(id), 'limits')!.size, stock(id).draft.size.width, 233.68, 241.3)
  }
  const rubber = specimenProfile(stock('cargo2019'), 'limits')!
  span(rubber.size, stock('cargo2019').draft.size.width, 317.5, 342.9)
  expect(rubber.inflation).toBeUndefined()
  const tennis = specimenProfile(stock('tennis'), 'limits')!
  span(tennis.size, stock('tennis').draft.size.width, 65.4, 68.6)
  span(tennis.mass, stock('tennis').draft.mass, 56, 59.4)
})

test('inflation energy share changes only rebound and must be a fraction', () => {
  const base = { inflation: [0.64, 0.64], restitution: [0.75, 0.75], size: [0.9, 1] } as const
  const study = (inflationEnergyShare: number) => ({
    seed,
    profiles: { ball: { ...base, inflationEnergyShare } },
  })
  const original = sampleFactors('ball', 1, { seed, profiles: { ball: base } })
  expect(sampleFactors('ball', 1, study(1))).toEqual(original)
  expect(original.restitution).toBeCloseTo(0.6, 12)
  const fixed = readPieceVariation(JSON.parse(JSON.stringify(study(0))))
  expect(sampleFactors('ball', 1, fixed)).toEqual({ ...original, restitution: 0.75 })
  for (const invalid of [-0.01, 1.01, NaN, Infinity]) {
    expect(() => readPieceVariation(study(invalid))).toThrow(/inflationEnergyShare/)
    expect(() => sampleFactors('ball', 1, study(invalid))).toThrow(/inflationEnergyShare/)
  }
  expect(() =>
    readPieceVariation({ seed, profiles: { ball: { inflationEnergyShare: [0, 1] } } }),
  ).toThrow(/inflationEnergyShare/)
})

test('at fixed diameter the two Cargo pressure endpoints bracket the nominal carpet rebound', async () => {
  await loadPhysics()
  const { spec, id } = stock('blueCargo')
  const { inflation, inflationEnergyShare } = specimenProfile(stock(id), 'limits')!
  const [low, high] = inflation!
  function rebound(fill: number) {
    const profile: PieceTolerance = { inflation: [fill, fill], inflationEnergyShare }
    const ball = samplePiece(spec, id, 0, { seed, profiles: { [id]: profile } })
    const trial = dropBall(ball, 'carpet', 0.9144)
    const peak = trial.heights[trial.peak]
    expect(peak).toBeWithin(0.635, 0.762)
    return peak
  }
  const nominal = rebound(1)
  expect(rebound(low)).toBeLessThan(nominal)
  expect(rebound(high)).toBeGreaterThan(nominal)
})

test('event Algae is crosshatch and stress draws keep each mold’s mass and spring together', () => {
  const piece = stock('algae')
  const event = specimenProfile(piece, 'typical')!
  span(event.mass, piece.draft.mass, 998, 1066)
  const algae = specimenProfile(piece, 'limits')!
  span(algae.size, piece.draft.size.width, 406.4, 419.1)
  const [crosshatch, clamshell] = algae.batches!
  expect(event.mass).toEqual(crosshatch.mass)
  expect(event.stiffness).toEqual(crosshatch.stiffness)
  span(clamshell.mass, piece.draft.mass, 885, 1021)
  // Invert the spring ratios back to the 45 lb plate shortening in inches.
  for (const [mold, shortening] of [
    [crosshatch, 3.75],
    [clamshell, 4.75],
  ] as const) {
    expect(3.75 / mold.stiffness[0]).toBeCloseTo(shortening + 0.25, 8)
    expect(3.75 / mold.stiffness[1]).toBeCloseTo(shortening - 0.25, 8)
  }
  const settings = readPieceVariation({ seed, profiles: { algae } })
  let soft = 0
  for (let id = 0; id < 256; id++) {
    const { mass, stiffness } = sampleFactors('algae', id, settings)
    const mold = stiffness < 0.9 ? clamshell : crosshatch
    if (mold === clamshell) soft++
    expect(mass).toBeWithin(...mold.mass)
    expect(stiffness).toBeWithin(...mold.stiffness)
  }
  expect(soft).toBeWithin(100, 156)
})

test('Fuel separates the 93-ball survey from inspection limits and retains the measured force spread', () => {
  const piece = stock('fuel')
  const typical = specimenProfile(piece, 'typical')!
  const limits = specimenProfile(piece, 'limits')!
  span(typical.size, piece.draft.size.width, 149.76, 150.88)
  span(typical.mass, piece.draft.mass, 206, 223)
  span(limits.size, piece.draft.size.width, 145, 155)
  span(limits.mass, piece.draft.mass, 203.21, 226.8)
  for (const profile of [typical, limits]) {
    expect(profile.inflation).toBeUndefined()
    expect(profile.stiffness).toEqual([0.72, 1.28])
  }
  const settings = { seed, profiles: { fuel: typical } }
  const draws = Array.from({ length: 4096 }, (_, id) => sampleFactors('fuel', id, settings))
  // Compare with the measured sample, allowing for finite draws and our
  // choice of triangular distributions peaking at the solver's nominal.
  for (const [key, scale, target, spread, tolerance] of [
    ['size', 150, 150.22, 0.24, 0.03],
    ['mass', 215, 214.56, 3.53, 0.3],
  ] as const) {
    const values = draws.map((f) => f[key] * scale)
    const mean = values.reduce((a, b) => a + b, 0) / values.length
    const variance = values.reduce((v, x) => v + (x - mean) ** 2, 0) / (values.length - 1)
    expect(Math.abs(mean - target)).toBeLessThan(tolerance)
    expect(Math.abs(Math.sqrt(variance) - spread)).toBeLessThan(tolerance)
  }
})

test('invented pieces use editable estimates, even when copied from a season or sharing an ID', () => {
  const source = stock('algae')
  const copy = invent('algae', { ...source.draft, mass: 400, name: 'Practice' })
  const rod = invent('test', startingDraft('noodle', 'Rod'))
  for (const mode of modes) {
    const profile = specimenProfile(copy, mode)!
    expect(specimenProfile(rod, mode)).toEqual(profile)
    expect(profile.batches).toBeUndefined()
    expect(profile.mass![0]).toBeLessThan(1)
    expect(profile.mass![1]).toBeGreaterThan(1)
    profile.mass = [1, 1]
    expect(specimenProfile(copy, mode)).not.toEqual(profile)
  }
  const edited = specimenProfile(source, 'limits')!
  expect(edited.batches).not.toBe(source.game!.limits!.batches)
  expect(specimenProfile({ ...stock('note'), from: 'Unknown' }, 'typical')).toBeUndefined()
})
