import { beforeAll, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pieceMaterial, surfaces, wheelMaterial, type MaterialId } from '../shared/materials'
import {
  checkPiece,
  gravity,
  loadPhysics,
  RigidWorld,
  type PieceSpec,
} from '../shared/physics/rigid'
import { field } from '../shared/physics/rigid/shapes'
import { press, type Shaft } from '../shared/physics/rigid/wheels'
import { calibrate, type CalibrationReport, type Measurement } from '../shared/trial/calibrate'
import { dropBall } from '../shared/trial/drop'
import { parseCalibrationCsv } from '../tools/kickoff/calibrate'

beforeAll(loadPhysics)
const cli = join(import.meta.dir, '../tools/kickoff/calibrate.ts')
const example = join(import.meta.dir, '../tools/kickoff/examples/calibration.csv')
const csv = readFileSync(example, 'utf8')
const { rows, source } = parseCalibrationCsv(csv)
const setup = { source, mass: 0.215, radius: 0.075 }
const subset = (test: Measurement['test']) => rows.filter((r) => r.test === test)

test('the Bun CLI emits a usable sphere and keeps the synthetic label, replicates and holdouts', () => {
  const run = spawnSync(
    process.execPath,
    [cli, example, '--mass', '0.215', '--radius', '0.075', '--json'],
    {
      encoding: 'utf8',
    },
  )
  expect(run.status, run.stderr).toBe(0)
  const report: CalibrationReport = JSON.parse(run.stdout)
  expect(report.source).toBe('synthetic')
  expect(report.version).toBe(1)
  expect(checkPiece(report.ball!)).toEqual([])
  expect(report.ball).toMatchObject(report.piece)
  expect(report.ball!.drag!).toBeCloseTo(0.0067, 4)
  expect(report.ball!.material.restitution).toBeCloseTo(0.48, 3)
  expect(report.ball!.material.friction).toBeCloseTo(0.7, 2)
  expect(report.piece.skin.stiffness).toBeCloseTo(5500, -1)
  expect(report.piece.skin.firm).toBeCloseTo(0.029, 4)
  expect(report.wheel.stiffness).toBeCloseTo(1800)
  expect(report.fitted.sort()).toEqual([
    'drag',
    'material.friction',
    'material.restitution',
    'skin.firm',
    'skin.stiffness',
    'wheel.stiffness',
  ])
  expect(report.tests).toHaveLength(5)
  const drops = report.tests.find((t) => t.test === 'drop')!
  expect(drops.fit.count).toBe(3)
  expect(drops.holdout.count).toBe(1)
  expect(drops.holdout.rmse).toBeLessThan(0.003)
  expect(drops.rows[0].predicted).toBe(drops.rows[1].predicted)
  expect(drops.rows[0].residual).toBeGreaterThan(0)
  expect(drops.rows[1].residual).toBeLessThan(0)
  const independent = dropBall(report.ball!, 'granite', 1.5)
  expect(drops.rows[3].predicted).toBe(independent.heights[independent.peak])
  expect(drops.holdout.rmse).toBe(Math.abs(drops.rows[3].predicted - 0.378))
}, 20000)

test('known drag and plate recover a bouncy shell in the actual 240 Hz contact solver', () => {
  const mass = 0.2693,
    radius = 0.12065,
    drag = 0.0151
  const moment = (2 / 3) * mass * radius ** 2
  const shell: PieceSpec = {
    mass,
    inertia: [moment, moment, moment],
    drag,
    body: [{ shape: { type: 'ball', radius } }],
    ...pieceMaterial('cargo'),
  }
  const bounce = (
    id: string,
    surface: MaterialId,
    input: number,
    split: Measurement['split'],
  ): Measurement => {
    const trace = dropBall(shell, surface, input)
    return { id, split, test: 'drop', surface, input, observed: trace.heights[trace.peak] }
  }
  const data = [
    bounce('high', 'aluminum', 2, 'fit'),
    bounce('other', 'steel', 1.4, 'fit'),
    bounce('low', 'carpet', 0.9144, 'holdout'),
  ]
  const config = { source, mass, radius, drag, inertiaRatio: 2 / 3 }
  const result = calibrate(config, data)
  expect(result.fitted).toEqual(['material.restitution'])
  expect(result.ball!.material.restitution).toBeCloseTo(shell.material.restitution, 4)
  expect(result.ball!.inertia).toEqual(shell.inertia)
  expect(result.tests[0].holdout.rmse).toBeLessThan(0.0001)
  // The simulated holdout should still meet the published 2022 Cargo range in FIRST §5.7.
  expect(result.tests[0].rows[2].predicted).toBeGreaterThanOrEqual(0.635)
  expect(result.tests[0].rows[2].predicted).toBeLessThanOrEqual(0.762)
  // A poor held-out run must stay visible, without moving the fitted coefficient.
  const bad = calibrate(
    config,
    data.map((r) => (r.split === 'fit' ? r : { ...r, observed: 0.03 })),
  )
  expect(bad.piece).toEqual(result.piece)
  expect(bad.tests[0].holdout.rmse).toBeGreaterThan(0.6)
}, 20000)

test('synthetic fall times constrain drag independently of impact and predict a free rigid body', () => {
  const report = calibrate(setup, subset('flight'))
  expect(report.fitted).toEqual(['drag'])
  const world = new RigidWorld({ rate: 240, pieces: { ball: report.ball! }, fixtures: [] })
  try {
    const id = world.add('ball', { position: [0, 2, 0] })
    while (world.time < 1 && world.get(id)!.position[1] > 0) world.step()
    expect(Math.abs(world.time - 0.646)).toBeLessThan(world.dt)
  } finally {
    world.free()
  }
})

test('a flat sled stops on the held-out plate with the catalog multiplier applied once', () => {
  const report = calibrate({ source, material: 'powerCube' }, subset('slide'))
  expect(report.ball).toBeUndefined()
  expect(report.piece.drag).toBeUndefined()
  const sled: PieceSpec = {
    body: [{ shape: { type: 'box', half: [0.15, 0.025, 0.15] } }],
    mass: 1,
    inertia: [0.00771, 0.015, 0.00771],
    ...report.piece,
  }
  const world = new RigidWorld({
    pieces: { sled },
    surfaces,
    rate: 240,
    fixtures: [
      {
        id: 'plate',
        parts: [{ shape: { type: 'box', half: [2, 0.5, 2] }, at: [0, -0.5, 0], surface: 'steel' }],
      },
    ],
  })
  try {
    const id = world.add('sled', { position: [0, 0.025, 0], velocity: [1.75, 0, 0] })
    world.advance(0.8)
    const state = world.get(id)!
    expect(Math.abs(state.velocity[0])).toBeLessThan(0.01)
    expect(Math.abs(state.position[0] - 0.37)).toBeLessThan(0.01)
  } finally {
    world.free()
  }
})

test('separately fitted springs give the expected series force in the wheel solver', () => {
  const report = calibrate({ source, wheel: 'hardWheel' }, [...subset('skin'), ...subset('wheel')])
  expect(report.wheel.friction).toBe(wheelMaterial('hardWheel').friction)
  expect(report.piece.skin.relaxation).toBe(pieceMaterial('foamBall').skin.relaxation)
  expect(wheelMaterial('hardWheel').stiffness).toBe(18000)
  expect(pieceMaterial('foamBall').skin.stiffness).toBe(1500)
  const shaft: Shaft = {
    ...report.wheel,
    radius: 0.05,
    wheels: [0],
    width: 0.025,
    center: [0, 0.14, 0],
    axis: [0, 0, 1],
    velocity: [0, 0, 0],
    axisVelocity: [0, 0, 0],
    speed: 0,
    target: 0,
    pull: 100,
  }
  // A fixed flat specimen. All three tread samples see 10 mm interference.
  const result = press(
    [shaft],
    [],
    [],
    {
      center: [0, 0, 0],
      velocity: [0, 0, 0],
      spin: [0, 0, 0],
      inverseMass: 0,
      inverseInertia: [0, 0, 0, 0, 0, 0],
      parts: [{ surface: field({ type: 'box', half: [0.1, 0.1, 0.1] }), skin: report.piece.skin }],
    },
    1 / 120,
    0,
  )
  const force = (0.01 * (1 + (0.01 / 0.029) ** 2)) / (1 / 5500 + 1 / 1800)
  expect(result!.force).toBeCloseTo(force, 2)
})

test('rejects ambiguous, impossible and unidentifiable experiments before emitting parameters', () => {
  const drops = subset('drop')
  const fixed = { ...setup, drag: 0 }
  expect(() => calibrate(setup, drops)).toThrow(/drag/)
  expect(() => calibrate({ source, drag: 0 }, drops)).toThrow(/mass/)
  expect(() => calibrate({ ...fixed, radius: NaN }, drops)).toThrow(/radius/)
  expect(() => calibrate({ ...fixed, drag: -1 }, drops)).toThrow(/drag/)
  expect(() => calibrate(fixed, subset('flight'))).toThrow(/fixed drag/)
  expect(() =>
    calibrate(
      setup,
      subset('flight').map((r) => ({ ...r, observed: Math.sqrt((2 * r.input) / gravity) })),
    ),
  ).toThrow(/vacuum/)
  expect(() => calibrate(fixed, drops.slice(0, 3))).toThrow(/holdout/)
  expect(() => calibrate(fixed, [...drops, drops[0]])).toThrow(/duplicate/)
  const invalid = (patch: Partial<Measurement>) => () =>
    calibrate(fixed, [{ ...drops[0], ...patch }, ...drops.slice(1)])
  expect(invalid({ input: 3.1 })).toThrow(/height/)
  expect(invalid({ observed: 1 })).toThrow(/rebound/)
  expect(invalid({ observed: 0 })).toThrow(/positive/)
  expect(invalid({ surface: 'toString' as never })).toThrow(/surface/)
  expect(invalid({ surface: 'net' })).toThrow(/solver range/)
  const skin = subset('skin')
  expect(() =>
    calibrate(
      setup,
      skin.map((r) => ({ ...r, input: 0.01 })),
    ),
  ).toThrow(/distinct/)
  expect(() =>
    calibrate(
      setup,
      skin.map((r) => ({ ...r, observed: 1000 * r.input })),
    ),
  ).toThrow(/stiffening/)
  expect(() =>
    calibrate(
      setup,
      skin.map((r, i) => ({ ...r, observed: [3, 5, 12, 20.1, 16][i] })),
    ),
  ).toThrow(/stiffening/)
  expect(() =>
    calibrate(
      setup,
      subset('slide').map((r) => ({ ...r, observed: Infinity })),
    ),
  ).toThrow(/positive/)
  expect(() => calibrate(setup, subset('wheel').slice(-2))).toThrow(/fit trials/)
})

test('CSV errors point to units, provenance and unexpected cells, never a partially filled result', () => {
  expect(parseCalibrationCsv('\uFEFF' + csv.replaceAll('\n', '\r\n')).rows).toEqual(rows)
  expect(() => parseCalibrationCsv(csv.replace('height_m', 'height_cm'))).toThrow(/header/)
  expect(() => parseCalibrationCsv(csv.replace('synthetic', 'measured'))).toThrow(/mixes/)
  expect(() => parseCalibrationCsv(csv.replace('0.794', ''))).toThrow(/line 2 time_s/)
  expect(() => parseCalibrationCsv(csv.replace('0.794', '0x01'))).toThrow(/decimal/)
  expect(() => parseCalibrationCsv(csv.replace('3,,0.794', '3,1,0.794'))).toThrow(
    /unexpected rebound/,
  )
  expect(() => parseCalibrationCsv(csv.replace('f1,fit', 'f1,train'))).toThrow(/fit or holdout/)
  const invalid = spawnSync(process.execPath, [cli, example, '--json', '--mass', '215g'], {
    encoding: 'utf8',
  })
  expect(invalid.status).toBe(1)
  expect(invalid.stderr).toContain('--mass')
  expect(invalid.stdout).toBe('')
})
