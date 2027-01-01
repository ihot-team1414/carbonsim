import {
  materials,
  pieceMaterial,
  surfaces,
  wheelMaterial,
  type MaterialId,
  type WheelMaterialId,
} from '../materials'
import { checkPiece, gravity, type PieceSpec } from '../physics/rigid'
import { rise } from '../physics/rigid/wheels'
import { dropBall } from './drop'

/** For each test the independent variable and the observed response, in SI. */
export const calibrationTests = {
  flight: ['height_m', 'time_s'],
  slide: ['speed_m_s', 'distance_m'],
  skin: ['depth_m', 'force_N'],
  wheel: ['depth_m', 'force_N'],
  drop: ['height_m', 'rebound_m'],
} as const

type Test = keyof typeof calibrationTests
export type Measurement = {
  id: string
  split: 'fit' | 'holdout'
  test: Test
  /** Required only for drop and slide. */
  surface?: MaterialId
  input: number
  observed: number
}

export type CalibrationSetup = {
  source: 'synthetic' | 'measured'
  material?: MaterialId
  wheel?: WheelMaterialId
  mass?: number // kg
  radius?: number // m
  inertiaRatio?: number // I / (mr²)
  drag?: number // N s²/m² if fixed independently of this experiment
}

type Residual = Measurement & { predicted: number; residual: number }
type Summary = { count: number; rmse: number; maxAbs: number }
type TestReport = {
  test: Test
  columns: readonly [string, string]
  fit: Summary
  holdout: Summary
  rows: Residual[]
}

function positive(label: string, value: number) {
  // Inputs and derived properties both have to survive the solver's float32 boundary.
  if (!Number.isFinite(value) || !Number.isFinite(Math.fround(value)) || Math.fround(value) <= 0)
    throw new Error(label + ' must be finite and positive')
  return value
}

function validate(rows: readonly Measurement[]) {
  if (!rows.length) throw new Error('No calibration measurements')
  const ids = new Set<string>()
  for (const { id, split, test, input, observed, surface } of rows) {
    if (!id.trim() || ids.has(id)) throw new Error('Missing or duplicate trial ID ' + id)
    ids.add(id)
    if (split !== 'fit' && split !== 'holdout') throw new Error(id + ' needs fit or holdout')
    if (!Object.hasOwn(calibrationTests, test)) throw new Error(id + ' has an unknown test')
    const [x, y] = calibrationTests[test]
    positive(id + ' ' + x, input)
    positive(id + ' ' + y, observed)
    if (test === 'drop' || test === 'slide') {
      if (!surface || !Object.hasOwn(surfaces, surface))
        throw new Error(id + ' needs a catalog surface')
      positive(
        id + ' surface multiplier',
        surfaces[surface][test === 'drop' ? 'restitution' : 'friction'],
      )
    } else if (surface !== undefined) throw new Error(id + ' does not take a surface')
    if (test === 'drop' && (input > 3 || observed >= input))
      throw new Error(id + ' needs 0 < rebound < height ≤ 3 m')
    if (test === 'flight' && Math.fround(observed) <= Math.fround(Math.sqrt((2 * input) / gravity)))
      throw new Error(id + ' cannot identify drag at or below vacuum fall time')
  }
}

function summary(rows: Residual[], split: Measurement['split']): Summary {
  let count = 0,
    squared = 0,
    maxAbs = 0
  for (const row of rows) {
    if (row.split !== split) continue
    count++
    squared += row.residual ** 2
    maxAbs = Math.max(maxAbs, Math.abs(row.residual))
  }
  return { count, rmse: Math.sqrt(squared / count), maxAbs }
}

/** Least squares in the measured response, through zero. */
function slope(rows: Measurement[], x: (r: Measurement) => number) {
  let xy = 0,
    xx = 0
  for (const row of rows) {
    const v = x(row)
    xy += v * row.observed
    xx += v * v
  }
  return xy / xx
}

// At full contact with a rigid indenter, F = k*d + (k/firm²)*d³.
// Fit in force space. Scale depths by the largest dent to condition the two columns.
function fitSkin(rows: Measurement[]) {
  const scale = rows.reduce((max, r) => Math.max(max, r.input), 0)
  let a = 0,
    b = 0,
    c = 0,
    f = 0,
    g = 0
  for (const { input, observed } of rows) {
    const x = input / scale
    a += x ** 2
    b += x ** 4
    c += x ** 6
    f += x * observed
    g += x ** 3 * observed
  }
  const determinant = a * c - b ** 2
  if (determinant <= 1e-8 * a * c)
    throw new Error('Skin stiffness and firm need distinct, well separated fit depths')
  const linear = (f * c - b * g) / determinant
  const cubic = (a * g - b * f) / determinant
  // Diagonal of the two-parameter covariance matrix, assuming equally noisy
  // force readings. A coefficient smaller than one standard error is unresolved.
  let squared = 0
  for (const { input, observed } of rows) {
    const x = input / scale
    squared += (linear * x + cubic * x ** 3 - observed) ** 2
  }
  const variance = squared / (rows.length - 2)
  const linearError = Math.sqrt((variance * c) / determinant)
  const cubicError = Math.sqrt((variance * a) / determinant)
  if (!(linear > linearError && cubic > Math.max(1e-6 * linear, cubicError)))
    throw new Error('Skin data need a positive initial slope and measurable stiffening with depth')
  return {
    stiffness: positive('skin.stiffness', linear / scale),
    firm: positive('skin.firm', scale * Math.sqrt(linear / cubic)),
  }
}

// Golden section search on a bounded scalar. One new set of drops per iteration.
function minimize(
  upper: number,
  rows: Measurement[],
  predict: (r: Measurement, v: number) => number,
) {
  const loss = (v: number) => rows.reduce((sum, r) => sum + (predict(r, v) - r.observed) ** 2, 0)
  const ratio = (Math.sqrt(5) - 1) / 2
  let lo = 0,
    hi = upper
  let left = hi * (1 - ratio),
    right = hi * ratio
  let a = loss(left),
    b = loss(right)
  for (let i = 0; i < 36; i++) {
    if (a < b) {
      hi = right
      right = left
      b = a
      left = hi - ratio * (hi - lo)
      a = loss(left)
    } else {
      lo = left
      left = right
      a = b
      right = lo + ratio * (hi - lo)
      b = loss(right)
    }
  }
  return a < b ? left : right
}

// h = log(cosh(t*sqrt(g*k)))/k, k = drag/mass. Evaluate acosh(exp(kh))
// without exp(large) or cancellation for small kh.
function flightTime({ input: h }: Measurement, k: number) {
  const x = k * h
  return (x + Math.log1p(Math.sqrt(-Math.expm1(-2 * x)))) / Math.sqrt(gravity * k)
}

function fitBounce(rows: Measurement[], ball: PieceSpec) {
  // Constrain the piece once for *all* catalog plates, independent of the holdout selection.
  const upper = 1 / Math.max(1, ...Object.values(surfaces).map((s) => s.restitution))
  const cache = new Map<string, number>()
  const rebound = ({ surface, input }: Measurement, restitution: number) => {
    const key = [surface, input, restitution].join('/')
    const previous = cache.get(key)
    if (previous !== undefined) return previous
    const candidate = { ...ball, material: { ...ball.material, restitution } }
    const trace = dropBall(candidate, surface!, input)
    const height = trace.heights[trace.peak]
    if (!Number.isFinite(height)) throw new Error('Nonfinite simulated rebound')
    cache.set(key, height)
    return height
  }
  for (const r of rows) {
    if (r.observed <= rebound(r, 0) || r.observed > rebound(r, upper))
      throw new Error(r.id + ' rebound outside the solver range for this plate, drag and catalog')
  }
  const restitution = minimize(upper, rows, rebound)
  return { restitution, predict: (r: Measurement) => rebound(r, restitution) }
}

/** Await loadPhysics() first for drops. One specimen and one wheel construction per data set.
 *  Unfitted fields come from fresh catalog copies. Only training rows enter an estimator. */
export function calibrate(setup: CalibrationSetup, rows: readonly Measurement[]) {
  validate(rows)
  const { source, material = 'foamBall', wheel: rim = 'compliantWheel', mass, radius, drag } = setup
  if (source !== 'measured' && source !== 'synthetic')
    throw new Error('Specify measured or synthetic source')
  if (!Object.hasOwn(materials, material)) throw new Error('Unknown piece material')
  if (!Object.hasOwn(materials, rim) || !materials[rim].wheel)
    throw new Error('Unknown wheel material')
  if (mass !== undefined) positive('mass in kg', mass)
  if (radius !== undefined) positive('radius in m', radius)
  if (drag !== undefined && drag !== 0) positive('drag', drag)
  const inertiaRatio = setup.inertiaRatio ?? 2 / 5
  if (positive('inertia ratio', inertiaRatio) > 2 / 3)
    throw new Error('A centred sphere with equal moments requires inertia ratio ≤ 2/3')

  const piece: ReturnType<typeof pieceMaterial> & { drag?: number } = pieceMaterial(material)
  if (drag !== undefined) piece.drag = drag
  const wheel = wheelMaterial(rim)
  const fitted: string[] = []
  const tests: TestReport[] = []
  function analyze(
    test: Test,
    fields: string[],
    train: (fit: Measurement[]) => (r: Measurement) => number,
  ) {
    const all = rows.filter((r) => r.test === test)
    if (!all.length) return
    const fit = all.filter((r) => r.split === 'fit')
    const minimum = test === 'skin' ? 3 : 2
    if (fit.length < minimum || all.length === fit.length)
      throw new Error(test + ' needs at least ' + minimum + ' fit trials and one holdout')
    const predict = train(fit)
    const results = all.map((row) => {
      const predicted = predict(row)
      if (!Number.isFinite(predicted)) throw new Error(row.id + ' produced a nonfinite prediction')
      return { ...row, predicted, residual: predicted - row.observed }
    })
    fitted.push(...fields)
    tests.push({
      test,
      columns: calibrationTests[test],
      rows: results,
      fit: summary(results, 'fit'),
      holdout: summary(results, 'holdout'),
    })
  }

  analyze('flight', ['drag'], (fit) => {
    if (!mass) throw new Error('Free fall needs mass in kg')
    if (drag !== undefined) throw new Error('Remove fixed drag when fitting flight trials')
    // Average speed cannot exceed terminal speed sqrt(g/k).
    const upper = fit.reduce((max, r) => Math.max(max, gravity * (r.observed / r.input) ** 2), 0)
    const k = minimize(upper, fit, flightTime)
    piece.drag = positive('drag', k * mass)
    return (r) => flightTime(r, k)
  })

  analyze('slide', ['material.friction'], (fit) => {
    const distance = (r: Measurement) =>
      r.input ** 2 / (2 * gravity * surfaces[r.surface!].friction)
    const friction = positive('material.friction', 1 / slope(fit, distance))
    piece.material.friction = friction
    return (r) => distance(r) / friction
  })

  analyze('skin', ['skin.stiffness', 'skin.firm'], (fit) => {
    const { stiffness, firm } = fitSkin(fit)
    Object.assign(piece.skin, { stiffness, firm })
    return ({ input: d }) => stiffness * d * rise(d, firm)
  })

  analyze('wheel', ['wheel.stiffness'], (fit) => {
    wheel.stiffness = positive(
      'wheel.stiffness',
      slope(fit, (r) => r.input),
    )
    return (r) => r.input * wheel.stiffness
  })

  let ball: PieceSpec | undefined
  if (mass && radius) {
    const moment = inertiaRatio * mass * radius ** 2
    ball = {
      body: [{ shape: { type: 'ball', radius } }],
      mass,
      inertia: [moment, moment, moment],
      ...piece,
    }
    const problems = checkPiece(ball)
    if (problems.length) throw new Error(problems.join(', '))
  }
  analyze('drop', ['material.restitution'], (fit) => {
    if (!ball) throw new Error('Ball drops need mass in kg and radius in m')
    if (piece.drag === undefined)
      throw new Error('Ball drops need fixed drag or independent flight trials')
    const { restitution, predict } = fitBounce(fit, ball)
    piece.material.restitution = restitution
    return predict
  })
  return {
    version: 1 as const,
    source,
    setup: { material, wheel: rim, mass, radius, inertiaRatio, drag },
    piece,
    ball,
    wheel,
    fitted,
    tests,
  }
}

export type CalibrationReport = ReturnType<typeof calibrate>
