import { beforeAll, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stop } from '../shared/physics'
import { loadPhysics } from '../shared/physics/rigid'
import { rate, sequence, supportCsv, Trial, type Start } from '../shared/trial'
import type { RobotSpec } from '../shared/robot'
import { places } from '../src/bench/fields'
import { trialSetup } from '../src/bench/trials'
import { inspectTrial } from '../tools/check-trial'

beforeAll(loadPhysics)

const cart: RobotSpec = {
  id: 'cart',
  name: 'Scale cart',
  team: 0,
  credit: { url: '', terms: '' },
  mass: 50,
  half: 0.35,
  balance: { height: 2.2, base: [0, 1.1, 0] },
  joints: [],
  colliders: [],
  rollers: [],
  pockets: [],
  handles: {},
  poses: { stow: [] },
}
const start: Start = { robot: { x: 0, z: 0, yaw: 0 }, joints: [], pieces: [] }
const rig = { place: places.empty, robot: cart, pieces: {} }

test('tyre loads and actual wheel clearance follow the drive through tip, replay and a branch', () => {
  const { hold, run } = sequence(cart)
  hold(2 * rate, 'stow', { vx: 5 })
  hold(2 * rate, 'stow')
  const trial = new Trial(rig, start, run)
  try {
    const initial = trial.reading(0).support!
    for (const f of initial.loads) expect(f).toBeCloseTo((50 * 9.80665) / 4, 5)
    expect(Math.max(...initial.gaps)).toBe(0)
    while (trial.repeat());
    const trace = trial.supportTrace()!
    const rise = trace.samples.findIndex((s) => s.gaps.some((g) => g > 0.001))
    expect(rise).toBeGreaterThan(0)
    expect(trace.samples[rise].loads.slice(2)).toEqual([0, 0])
    expect(trace.samples[rise].gaps[2]).toBeGreaterThan(0)
    expect(trace.samples.at(-1)!.phase).toBe('tipped')
    expect(trace.samples.at(-1)!.drive).toBe(0)
    expect(trace.samples.at(-1)!.bodyNormal).toBeGreaterThan(0)
    expect(trial.reading(rise / rate).support).toEqual(trace.samples[rise])
    expect(trace.samples).toHaveLength(run.length + 1)
    trial.rewind(3.2)
    while (trial.repeat());
    expect(trial.supportTrace()).toEqual(trace)
    trial.rewind(0)
    trial.advance({ ...stop, joints: [], wheels: 'stop', output: 0 })
    expect(trial.supportTrace()!.samples).toHaveLength(2)
    expect(trial.supportTrace()!.samples[1].phase).toBe('grounded')
    expect(trace.samples.at(-1)!.phase).toBe('tipped')
    trial.reset()
    expect(trial.supportTrace()!.samples).toEqual([initial])
    const csv = supportCsv({
      ...trace,
      firstStep: rise,
      samples: trace.samples.slice(rise, rise + 1),
    })
    const [heading, frame] = csv.split('\n')
    expect(heading).toContain('rear_left_N,rear_left_gap_m')
    expect(heading).toEndWith('front_right_N,front_right_gap_m')
    expect(frame.split(',')).toHaveLength(14)
    expect(Number(frame.split(',')[0])).toBe(rise / rate)
    expect(Number(frame.split(',').at(-1))).toBe(trace.samples[rise].gaps[3])
  } finally {
    trial.free()
  }
})

test('wheel CSV needs wheel dynamics and never overwrites a previous run', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'wheel-loads-'))
  const path = join(folder, 'support.csv')
  const setup = trialSetup('atoll', null)!
  try {
    await expect(inspectTrial(setup, undefined, undefined, path)).rejects.toThrow(/sample/)
    setup.sample = { mode: 'typical', seed: 17 }
    const result = await inspectTrial(setup, undefined, undefined, path)
    const text = await readFile(path, 'utf8')
    expect(text.split('\n')).toHaveLength(result.steps + 2)
    await expect(inspectTrial(setup, undefined, undefined, path)).rejects.toThrow(/exist/i)
    expect(await readFile(path, 'utf8')).toEqual(text)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}, 120000)
