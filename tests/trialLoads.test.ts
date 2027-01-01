import { beforeAll, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stop } from '../shared/physics'
import { loadPhysics, otherParty } from '../shared/physics/rigid'
import type { RobotSpec } from '../shared/robot'
import { Trial, rate, rollerCsv, type Command, type Start } from '../shared/trial'
import { slowRollers } from '../shared/trial/loads'
import { cargo, radius } from '../src/2022/cargo'
import { pieces } from '../src/2025/pieces'
import { atoll } from '../src/2025/robots/atoll'
import { coralTrial } from '../src/2025/trial'
import { places } from '../src/bench/fields'
import { describe } from '../src/bench/setup'
import { underBumper } from './rigid/otherGames'

beforeAll(loadPhysics)

test('an impact on the held piece can come from either piece in a pair, never an unrelated link', () => {
  const knock = {
    piece: 1,
    other: { type: 'piece', id: 0 },
    impulse: 1,
    fresh: true,
    at: [0, 0, 0],
  } as const
  expect(otherParty(knock, 0)).toEqual({ type: 'piece', id: 1 })
  expect(otherParty(knock, 1)).toEqual({ type: 'piece', id: 0 })
  expect(otherParty(knock, 2)).toBeUndefined()
  const robot = { type: 'robot', id: 0, link: 'base' } as const
  expect(otherParty({ ...knock, other: robot }, 0)).toBeUndefined()
  expect(otherParty({ ...knock, other: robot }, 1)).toEqual(robot)
})

// Two balls can press different wheels of the front shaft at the same time.
const robot: RobotSpec = {
  ...underBumper,
  rollers: [
    { ...underBumper.rollers[0], at: [0.6, radius, 0], wheels: [-0.16, 0.16] },
    underBumper.rollers[1],
  ],
}
const rig = { robot, place: places.empty, pieces: { blueCargo: cargo } }
const empty: Start = { robot: { x: 0, z: 0, yaw: 0 }, joints: [], pieces: [] }
const loaded: Start = {
  ...empty,
  pieces: [-0.16, 0.16].map((z) => ({
    kind: 'blueCargo',
    position: [0.73, radius, z],
    rotation: [0, 0, 0, 1],
  })),
}
const intake: Command = { ...stop, joints: [], wheels: 'in', output: 1 }

test('a stall requires uninterrupted load on the same piece and shaft at low relative speed', () => {
  const shafts = [{ speed: 10 }, { speed: 10 }]
  let previous: ReturnType<typeof slowRollers>
  let step = 0
  const sample = (piece: number, rollers: number[], command = 2, actual = 0.3) =>
    (previous = slowRollers(
      ++step,
      rate,
      previous,
      shafts,
      [{ piece, rollers }],
      [command, command],
      [actual, actual],
    ))
  expect(sample(1, [10, 0], 2, 1.8)).toBeUndefined()
  expect(sample(1, [10, 0], 0, 0)).toBeUndefined()
  expect(sample(1, [0, 0])).toBeUndefined()
  for (let i = 0; i < 11; i++) expect(sample(1, [10, 0])![0].sustained).toBeFalse()
  expect(sample(2, [10, 0])![0].sustained).toBeFalse()
  const first = step + 1
  for (let i = 0; i < 11; i++) expect(sample(2, [0, 12], -2, -0.4)![0].sustained).toBeFalse()
  expect(sample(2, [0, 12], -2, -0.4)).toEqual([
    { piece: 2, index: 1, step: first, sustained: true },
  ])
  expect(sample(2, [0, 12], -2, -0.7)).toBeUndefined()
  expect(sample(2, [0, 12])![0].sustained).toBeFalse()
})

test('one shaft sums both pieces and reports signed, measured speed even after contact ends', () => {
  const trial = new Trial(rig, loaded)
  try {
    trial.advance(intake)
    const [left, right] = trial.robot.gripping
    expect(left.rollers[0]).toBeGreaterThan(0)
    expect(right.rollers[0]).toBeGreaterThan(0)
    const reading = trial.reading(trial.time)
    expect(reading.loads).toEqual((reading.piece === left.piece ? left : right).rollers)
    const measured = trial.robot.treads
    expect(measured[0]).toBeGreaterThan(0)
    expect(measured[0]).toBeLessThan(robot.rollers[0].speed)
    trial.remove(left.piece)
    trial.remove(right.piece)
    for (let i = 0; i < 10; i++) trial.advance({ ...intake, wheels: 'out' })
    const trace = trial.rollerTrace()
    expect(trace.names).toEqual(['front', 'ramp 1'])
    expect(trace.loads[0]).toEqual([0, 0])
    expect(trace.loads[1]).toEqual([left.rollers[0] + right.rollers[0], 0])
    expect(trace.speeds[1]).toEqual(measured)
    for (const row of trace.loads.slice(2)) expect(row).toEqual([0, 0])
    expect(trace.speeds.at(-1)).toEqual(trial.robot.treads)
    expect(trace.speeds.at(-1)![0]).toBeLessThan(0)
  } finally {
    trial.free()
  }
})

test('a trace follows the simulated steps through checkpoints, repeat and a new ending', () => {
  const { start, run } = coralTrial()
  const trial = new Trial(
    { place: places.empty, robot: atoll, pieces: { coral: pieces.coral.spec } },
    start,
    run,
  )
  try {
    const initial = trial.rollerTrace()
    expect(initial.firstStep).toBe(0)
    expect(initial.rate).toBe(120)
    expect(initial.loads).toHaveLength(1)
    const loads: number[][] = []
    const speeds: number[][] = []
    do {
      const { gripping, treads } = trial.robot
      loads.push(atoll.rollers.map((_, i) => gripping.reduce((sum, p) => sum + p.rollers[i], 0)))
      speeds.push(treads)
    } while (trial.repeat())
    const full = trial.rollerTrace()
    expect(full.loads).toEqual(loads)
    expect(full.speeds).toEqual(speeds)
    expect(Math.max(...loads.flat())).toBeGreaterThan(0)
    expect(initial.loads).toHaveLength(1)
    trial.rewind(3)
    expect(trial.rollerTrace().loads).toEqual(loads.slice(0, 3 * rate + 1))
    while (trial.repeat());
    expect(trial.rollerTrace()).toEqual(full)
    trial.rewind(1 / rate)
    trial.advance({ ...intake, joints: start.joints, wheels: 'stop' })
    const branch = trial.rollerTrace()
    expect(branch.loads).toHaveLength(3)
    expect(branch.loads.flat().every((load) => load === 0)).toBeTrue()
    expect(branch.speeds[2]).not.toEqual(speeds[2])
    expect(trial.repeat()).toBeFalse()
    trial.reset()
    expect(trial.rollerTrace()).toEqual(initial)
    while (trial.repeat());
    expect(trial.rollerTrace()).toEqual(branch)
    expect(full.loads).toEqual(loads)
    expect(full.speeds).toEqual(speeds)
  } finally {
    trial.free()
  }
})

test('a robot with no rollers still records one timestamp per step', () => {
  const trial = new Trial({ ...rig, robot: { ...robot, rollers: [] } }, empty)
  try {
    trial.advance(intake)
    const trace = trial.rollerTrace()
    expect(trace.names).toEqual([])
    expect(trace.loads).toEqual([[], []])
    expect(trace.speeds).toEqual([[], []])
    expect(rollerCsv(trace)).toBe(`time_s\n0\n${1 / rate}`)
  } finally {
    trial.free()
  }
})

test('CSV keeps absolute times and unique, spreadsheet-safe headings for edited IDs', () => {
  const csv = rollerCsv({
    rate,
    firstStep: 240,
    names: ['=a,\r\n"b"', 'a b', '@+'],
    loads: [[1.25, 0, 3]],
    speeds: [[-0.5, 2, 1]],
  })
  expect(csv.split('\n')).toEqual([
    'time_s,roller_1_a_b_force_N,roller_1_a_b_speed_m_s,roller_2_a_b_force_N,roller_2_a_b_speed_m_s,roller_3_force_N,roller_3_speed_m_s',
    '2,1.25,-0.5,0,2,3,1',
  ])
})

test('the slider and CLI retain the same window and --repeat writes one new CSV only', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'roller-loads-'))
  const file = join(folder, 'long.bench.json')
  const csv = join(folder, 'roller loads.csv')
  const trial = new Trial(rig, loaded)
  try {
    // The early peak belongs in the full run summary but falls off the slider.
    trial.advance(intake)
    const peak = Math.max(...trial.robot.gripping.map((p) => p.force))
    expect(peak).toBeGreaterThan(0)
    for (const piece of trial.pieces) trial.remove(piece.id)
    const half = { ...intake, output: 0.5 }
    while (trial.step < 150 * rate + 7) trial.advance(trial.step < 100 * rate ? intake : half)
    const run = { length: trial.length, log: trial.log, changes: trial.changes }
    const trace = trial.rollerTrace()
    expect(trace.firstStep).toBe(trial.since * rate)
    expect(trace.firstStep).toBeGreaterThan(0)
    expect(trace.loads.length).toBe(trial.step - trace.firstStep + 1)
    expect(trace.loads.flat().every((load) => load === 0)).toBeTrue()
    expect(trace.speeds[0][0]).toBe(robot.rollers[0].speed)
    expect(trace.speeds.at(-1)).toEqual(trial.robot.treads)
    trial.rewind(trial.since)
    expect(trial.rollerTrace().speeds).toEqual([trace.speeds[0]])
    expect(trial.rollerTrace().loads).toHaveLength(1)

    const setup = describe({
      robot: { id: robot.id, spec: robot, from: 'test', loaded: true, look: 'shapes' },
      place: 'empty',
      piece: 'blueCargo',
      pose: 'stow',
      invented: [],
      start: loaded,
      run,
    })
    await writeFile(file, JSON.stringify(setup))
    const cli = (input: string, ...options: string[]) =>
      Bun.spawnSync([
        process.execPath,
        'tools/check-trial.ts',
        input,
        '--csv',
        csv,
        '--json',
        ...options,
      ])
    const result = cli(file, '--repeat')
    expect(result.exitCode, result.stderr.toString()).toBe(0)
    expect(result.stderr.toString()).toContain(
      'only the recent history from step ' + trace.firstStep,
    )
    const summary = JSON.parse(result.stdout.toString())
    expect(summary.steps).toBe(run.length)
    expect(summary.peakRollerForce).toBe(peak)
    expect(summary).not.toHaveProperty('trace')
    expect(summary).not.toHaveProperty('loads')
    const text = await readFile(csv, 'utf8')
    expect(text).toBe(rollerCsv(trace))
    const again = cli('atoll')
    expect(again.exitCode).not.toBe(0)
    expect(again.stderr.toString()).toMatch(/EEXIST|already exists/i)
    expect(await readFile(csv, 'utf8')).toBe(text)
  } finally {
    trial.free()
    await rm(folder, { recursive: true, force: true })
  }
}, 120_000)
