import { expect, test } from 'bun:test'
import { gravity, loadPhysics } from '../shared/physics/rigid'
import { calibrate } from '../shared/trial/calibrate'
import { shootBall, sweepShooter, type ShooterSetup } from '../shared/trial/shooter'
import { cargo } from '../src/2022/cargo'
import { fuelExample } from '../tools/kickoff/shooter'

await loadPhysics()
const { setup } = fuelExample()
const shot = { speed: 8, differential: 0.7, angleDeg: 60, gap: 0.114 }
const { ball, wheel } = setup

test('the rollers load, slow under load and release FUEL before its descending crossing', () => {
  const result = shootBall(setup, shot)
  const { peakLoad, minTread, exit, crossing } = result
  expect(result.outcome).toBe('hit')
  for (const load of peakLoad) expect(load).toBeWithin(115, 130)
  expect(minTread[0]).toBeLessThan(7)
  expect(minTread[1]).toBeLessThan(8)
  expect(result.contactTime).toBeWithin(0.015, 0.02)
  expect(exit!.speed).toBeWithin(8.05, 8.2)
  expect(exit!.angleDeg).toBeCloseTo(60, 1)
  expect(exit!.spin[2]).toBeWithin(5.2, 5.7)
  expect(crossing!.spin[2]).toBeLessThan(exit!.spin[2])
  expect(crossing!.velocity[1]).toBeLessThan(0)
  expect(crossing!.position[1]).toBeCloseTo(setup.target.at[1], 10)
  expect(crossing!.position[0]).toBeWithin(4.1, 4.15)
  expect(crossing!.margin).toBeWithin(0.29, 0.34)
  expect(shootBall(setup, shot)).toEqual(result)
  const finer = shootBall({ ...setup, rate: 4800 }, shot)
  expect(Math.abs(finer.crossing!.position[0] - crossing!.position[0])).toBeLessThan(0.04)
})

test('in vacuum the measured exit predicts the crossing, and air shortens the flight', () => {
  const vacuum = { ...ball, drag: 0, magnus: 0, spinDecay: 0 }
  const { exit, crossing } = shootBall({ ...setup, ball: vacuum }, shot)
  const [x, y] = exit!.position
  const [vx, vy] = exit!.velocity
  const t = (vy + Math.sqrt(vy ** 2 + 2 * gravity * (y - setup.target.at[1]))) / gravity
  expect(Math.abs(crossing!.position[0] - x - t * vx)).toBeLessThan(0.01)
  expect(Math.abs(crossing!.time - exit!.time - t)).toBeLessThan(0.003)
  expect(shootBall(setup, shot).crossing!.position[0]).toBeLessThan(crossing!.position[0] - 0.5)
})

test('differential reverses spin and Magnus changes the height at a forward plane', () => {
  const target: ShooterSetup['target'] = { at: [3.5, 2, 0], normal: [1, 0, 0], radius: 0.75 }
  for (const sign of [-1, 1]) {
    const setting = { ...shot, differential: 4 * sign }
    const lifted = shootBall({ ...setup, target }, setting)
    const plain = shootBall({ ...setup, target, ball: { ...ball, magnus: 0 } }, setting)
    expect(sign * lifted.exit!.spin[2]).toBeGreaterThan(30)
    expect(sign * (lifted.crossing!.position[1] - plain.crossing!.position[1])).toBeGreaterThan(
      0.02,
    )
  }
})

test('a centre inside the opening can still clip a rim, and a backwards pass never counts', () => {
  const { position } = shootBall(setup, shot).crossing!
  const close = shootBall(
    {
      ...setup,
      target: { at: position, normal: [0, -1, 0], radius: 0.085 },
    },
    shot,
  )
  expect(close.crossing!.position).toEqual(position)
  // At centre crossing 10 mm would remain. The oblique path clips the rim earlier.
  expect(close.crossing!.margin).toBeLessThan(-0.01)
  expect(close.outcome).toBe('miss')
  const target: ShooterSetup['target'] = {
    at: [4, 2, 0],
    normal: [1, 0, 0],
    across: [0, 0, 1],
    half: [0.2, 0.25],
  }
  const forward = shootBall({ ...setup, target }, shot)
  expect(forward.outcome).toBe('hit')
  expect(forward.crossing!.position[0]).toBeCloseTo(4, 10)
  const offset = shootBall({ ...setup, target: { ...target, at: [4, 2, 0.15] } }, shot)
  expect(offset.crossing!.margin).toBeCloseTo(-0.025, 5)
  const backward = shootBall({ ...setup, target: { ...target, normal: [-1, 0, 0] } }, shot)
  expect(backward.outcome).toBe('no-crossing')
  expect(backward.crossing).toBeNull()
})

test('the sweep keeps failed launches, misses and successful settings in input order', () => {
  const results = sweepShooter(setup, {
    speed: [7, 8],
    angleDeg: [60],
    differential: [0.7],
    gap: [0.114, 0.14, 0.16],
  })
  expect(results.map((r) => r.outcome)).toEqual([
    'miss',
    'no-crossing',
    'no-pinch',
    'hit',
    'no-crossing',
    'no-pinch',
  ])
  expect(results[4].exit!.speed).toBeLessThan(results[3].exit!.speed - 3)
  expect(results[5].exit).toBeNull()
  expect(results[5].peakLoad).toEqual([0, 0])
  const smooth = shootBall({ ...setup, wheel: { ...wheel, friction: 0 } }, shot)
  expect(smooth.peakLoad[0]).toBeGreaterThan(0)
  expect(smooth.outcome).toBe('rejected')
  expect(smooth.exit).toBeNull()
  const off = shootBall(setup, { ...shot, speed: 0, differential: 0 })
  expect(off.outcome).toBe('stalled')
  expect(off.crossing).toBeNull()
})

test('the same rig can launch 2022 CARGO through a gap too wide to pinch FUEL', () => {
  const target: ShooterSetup['target'] = { at: [3, 2.25, 0], normal: [1, 0, 0], radius: 0.4 }
  const setting = { ...shot, gap: 0.2, angleDeg: 45 }
  const rig = { ...setup, height: 0.7, target }
  expect(shootBall(rig, setting).outcome).toBe('no-pinch')
  const large = shootBall({ ...rig, ball: cargo }, setting)
  expect(large.outcome).toBe('hit')
  expect(large.crossing!.position[1]).toBeWithin(2.24, 2.31)
  expect(large.exit!.spin[2]).toBeWithin(3, 3.5)
})

test('a ball that lands before fully clearing a low opening cannot count', () => {
  const target: ShooterSetup['target'] = { at: [5, 0.1499999, 0], normal: [0, -1, 0], radius: 2 }
  const result = shootBall({ ...setup, target }, shot)
  expect(result.crossing!.margin).toBeGreaterThan(1)
  expect(result.outcome).toBe('miss')
})

test('wheel construction, skin stiffness, motor pull and mass change the shot', () => {
  const { radius, width, freeSpeed, pull } = wheel
  const soft = shootBall(
    {
      ...setup,
      wheel: { radius, width, freeSpeed, pull, material: 'flywheel' },
    },
    shot,
  )
  const stiff = shootBall(
    {
      ...setup,
      ball: { ...ball, skin: { ...ball.skin, stiffness: 6050 } },
    },
    shot,
  )
  const weak = shootBall({ ...setup, wheel: { ...wheel, pull: 5 } }, shot)
  const heavy = shootBall(
    {
      ...setup,
      ball: { ...ball, mass: 0.3, inertia: [0.000675, 0.000675, 0.000675] },
    },
    shot,
  )
  const base = shootBall(setup, shot)
  expect(soft.peakLoad[0]).toBeLessThan(base.peakLoad[0] / 5)
  expect(soft.exit!.speed).toBeLessThan(base.exit!.speed - 3)
  expect(stiff.peakLoad[0]).toBeGreaterThan(base.peakLoad[0] + 5)
  expect(weak.minTread[0]).toBeLessThan(base.minTread[0] - 1)
  expect(weak.exit!.speed).toBeLessThan(base.exit!.speed - 2)
  expect(heavy.exit!.speed).toBeLessThan(base.exit!.speed - 0.2)
})

test('reject invalid inertia, geometry, motor commands and targets before launching', () => {
  expect(() => shootBall({ ...setup, ball: { ...ball, inertia: [1, 2, 2] } }, shot)).toThrow(
    /inertia/,
  )
  expect(() => shootBall({ ...setup, height: 0.1 }, shot)).toThrow(/floor/)
  expect(() => shootBall(setup, { ...shot, speed: 12 })).toThrow(/tread/)
  expect(() => shootBall(setup, { ...shot, gap: NaN })).toThrow(/gap/)
  expect(() =>
    shootBall(
      {
        ...setup,
        target: { ...setup.target, normal: [0, -0.5, 0] },
      },
      shot,
    ),
  ).toThrow(/unit/)
})

function cli(args: string[], input?: object) {
  return Bun.spawnSync({
    cmd: [process.execPath, 'tools/kickoff/shooter.ts', ...args],
    stdin: input ? Buffer.from(JSON.stringify(input)) : 'ignore',
  })
}

test('CLI replays editable JSON and preserves calibration provenance without inheriting FUEL lift', () => {
  const report = calibrate({ source: 'synthetic', mass: 0.215, radius: 0.075, drag: 0.0067 }, [
    { id: 'a', split: 'fit', test: 'wheel', input: 0.01, observed: 18 },
    { id: 'b', split: 'fit', test: 'wheel', input: 0.02, observed: 36 },
    { id: 'c', split: 'holdout', test: 'wheel', input: 0.015, observed: 30 },
  ])
  const file = cli(['--example', '--calibration', '-', '--speed', '8', '--angle', '60'], report)
  expect(file.exitCode).toBe(0)
  const example = JSON.parse(file.stdout.toString())
  expect(example.setup.wheel.stiffness).toBeCloseTo(1800)
  expect(example.setup.ball).toEqual(report.ball)
  const alternate = cli(['-', '--wheel', 'hardWheel', '--example'], example)
  const alternateCase = JSON.parse(alternate.stdout.toString())
  expect(alternateCase.setup.wheel.material).toBe('hardWheel')
  expect(alternateCase.setup.wheel.stiffness).toBeUndefined()
  expect(alternateCase.calibration.fitted).toEqual([])
  const run = cli(['-', '--json', '--require-hit'], example)
  expect(run.exitCode).toBe(1)
  const result = JSON.parse(run.stdout.toString())
  expect(result.calibration.source).toBe('synthetic')
  expect(result.calibration.fitted).toEqual(['wheel.stiffness'])
  expect(result.summary).toEqual({ trials: 1, hits: 0, best: null })
  expect(result.results[0].outcome).toBe('no-crossing')
  expect(cli(['--speed', '1,,2']).exitCode).toBe(2)
})

test('the CLI can screen out a marginal shot that misses at twice the solver rate', () => {
  const run = cli([
    '--angle',
    '60',
    '--speed',
    '8',
    '--gap',
    '0.127',
    '--verify-rate',
    '--json',
    '--require-hit',
  ])
  expect(run.exitCode).toBe(1)
  const result = JSON.parse(run.stdout.toString())
  expect(result.results[0].outcome).toBe('hit')
  expect(result.verification.rate).toBe(4800)
  expect(result.verification.results[0].outcome).toBe('miss')
  expect(result.summary.best).toBeNull()
})
