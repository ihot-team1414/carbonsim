import { expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePrototype } from '../shared/robot/prototype'
import { scoresAt, sequence, type Event } from '../shared/trial'
import { prototypeTrial } from '../shared/trial/prototype'
import { localField } from '../src/bench/fields'
import { describe, toFragment, type Setup } from '../src/bench/setup'
import { inspectTrial, readTrial } from '../tools/check-trial'
import { outcome, repeatability } from '../tools/kickoff/repeatability'

// No external CAD files. The scoring plane is beyond the robot's forward reach.
function shot(): Setup {
  const spec = makePrototype()
  return {
    robot: { id: spec.id, spec, from: 'Test', look: 'shapes', loaded: true },
    piece: 'fuel',
    pose: 'floor',
    invented: [],
    ...prototypeTrial(spec),
    place: localField({
      version: 1,
      name: 'Test gate',
      bounds: [-1, 8, -3, 3],
      fixtures: [],
      sensors: [
        {
          id: 'gate',
          type: 'passage',
          gates: [{ at: [1.65, 1.4, 0], normal: [1, 0, 0], radius: 0.85 }],
        },
      ],
    }),
  }
}

const cli = (...args: string[]) =>
  Bun.spawnSync([process.execPath, 'tools/kickoff/repeatability.ts', ...args])

test('a named check uses nominal hardware and a bare seed selects Typical', async () => {
  expect((await readTrial('atoll-algae-low')).sample).toEqual({ mode: 'nominal', seed: 0 })
  const check = (seed: number) =>
    Bun.spawnSync([
      process.execPath,
      'tools/check-trial.ts',
      'atoll-algae-high',
      '--held',
      '--seed',
      String(seed),
      '--json',
    ])
  const caught = check(101)
  expect(caught.exitCode, caught.stderr.toString()).toBe(0)
  const first = JSON.parse(caught.stdout.toString())
  expect(first).toMatchObject({ sample: { mode: 'typical', seed: 101 }, heldAtEnd: [1] })
  // The high pickup misses on 10.
  const dropped = check(10)
  expect(dropped.exitCode).toBe(1)
  expect(dropped.stderr.toString()).toContain('No piece held at the end')
  expect(JSON.parse(dropped.stdout.toString()).heldAtEnd).toEqual([])
  const study = cli('atoll-algae-high', '--seeds', '101,10', '--held', '--json')
  expect(study.exitCode, study.stderr.toString()).toBe(1)
  const report = JSON.parse(study.stdout.toString())
  expect(report.failedSeeds).toEqual([10])
  expect(report.original.summary.heldAtEnd).toBe(1)
  expect(report.original.cases[0].hash).toBe(first.hash)
}, 120000)

test('end scores exclude a bounce out and keep the time of any subsequent qualification', () => {
  const net = { piece: 1, region: 'Net' }
  const events = [
    { ...net, step: 34, type: 'scored' },
    { ...net, step: 40, piece: 2, type: 'scored' },
    { ...net, step: 42, type: 'lost' },
    { ...net, step: 57, type: 'scored' },
  ] as const satisfies readonly Event[]
  expect(scoresAt(events, 41)).toEqual([events[0], events[1]])
  expect(scoresAt(events, 42)).toEqual([events[1]])
  expect(scoresAt(events)).toEqual([events[1], events[3]])
})

test('rate comparisons ignore arrival order but retain identities, repeated scores and release commands', () => {
  const score = { step: 34, type: 'scored', piece: 1, region: 'Net' } as const
  const second = { ...score, step: 35, piece: 2 }
  const release = { step: 19, type: 'released', piece: 1, speed: 6 } as const
  const key = (...events: Event[]) => outcome({ events, heldAtEnd: [], tipped: false }, [12, 20])
  const a = key(release, score, second)
  expect(key({ ...release, step: 20, speed: 7 }, second, { ...score, step: 36 })).toEqual(a)
  expect(key({ ...release, step: 21 }, score, second)).not.toEqual(a)
  expect(key(release, score, { ...second, piece: 3 })).not.toEqual(a)
  expect(key(release, score, { ...second, region: 'Gate' })).not.toEqual(a)
  expect(key(release, score, second, { ...score, step: 42 })).not.toEqual(a)
  expect(
    key(release, score, second, { ...score, step: 42 }, { ...score, step: 43, type: 'lost' }),
  ).toEqual(a)
})

test('seed parsing rejects duplicates, malformed ranges and attempts to sample fixed properties', async () => {
  for (const seeds of ['', '-1', '1.2', '1,', '1..3,03', '1..0', '4294967296', '0..4294967295']) {
    await expect(repeatability('atoll', { seeds })).rejects.toThrow(/seed/i)
  }
  await expect(repeatability('atoll', { sample: 'nominal', seeds: '1,2' })).rejects.toThrow(
    /nominal/i,
  )
  await expect(repeatability('atoll', { sample: 'bad' })).rejects.toThrow(/sample mode/)
  await expect(repeatability('atoll', { score: '' })).rejects.toThrow(/score/)
  await expect(repeatability('atoll', { robot: 'src/2024/robots/encore.ts' })).rejects.toThrow(
    /joint names/,
  )
  const setup = shot()
  const link = '#' + (await toFragment(describe({ ...setup, run: undefined }, true)))
  await expect(repeatability(link)).rejects.toThrow(/no recording/)
})

test('sampled Atoll agrees with the checker, including the release piece and its full height trace', async () => {
  const report = await repeatability('atoll-net', { seeds: '37,0..1' })
  const { cases, summary } = report.original
  expect(cases.map((c) => c.seed)).toEqual([37, 0, 1])
  expect(report.mode).toBe('typical')
  expect(report.targets).toEqual([])
  expect(summary).toMatchObject({
    runs: 3,
    gripped: 3,
    released: 3,
    scored: 0,
    scoreS: { n: 0, median: null },
  })
  const setup = await readTrial('/bench/?trial=atoll-net&seed=37')
  const result = await inspectTrial(setup)
  const release = result.events.find((e) => e.type === 'released')!
  expect(cases[0]).toMatchObject({
    hash: result.hash,
    events: result.events,
    releaseMps: release.speed,
    peakHeightM: result.heights[release.piece].high,
    peakRollerN: result.peakRollerForce,
    missedReleaseSteps: [],
  })
  const [lo, mid, hi] = cases.map((c) => c.releaseMps!).sort((a, b) => a - b)
  expect(hi).toBeGreaterThan(lo)
  expect(summary.releaseMps.median).toBe(mid)
  expect(summary.releaseMps.p10).toBeCloseTo(lo * 0.8 + mid * 0.2)
  expect(summary.releaseMps.p90).toBeCloseTo(mid * 0.2 + hi * 0.8)
  const fragment = await toFragment(describe(setup, true))
  const saved = await repeatability('/bench/?seed=9&sample=limits#' + fragment, {
    robot: 'src/2025/robots/atollFlex.ts',
  })
  expect(saved.original.cases).toEqual([cases[0]])
  expect(saved.revision!.cases).toEqual(saved.original.cases)
  expect(saved.delta!.summary.releaseMps.median).toBe(0)
}, 120000)

test('a saved shot pairs same-seed differences and the gate fails only for the tested robot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kickoff-repeat-'))
  try {
    const file = join(dir, 'shot.bench.json')
    const robot = join(dir, 'revision.json')
    const setup = shot()
    const wider = makePrototype({ gap: 0.14 })
    await writeFile(file, JSON.stringify(describe(setup)))
    await writeFile(robot, JSON.stringify(wider))
    const report = await repeatability(file, { seeds: '37,0', robot, score: 'gate' })
    const { original, revision, delta } = report
    expect(delta!.summary.releaseMps.n).toBe(2)
    for (const [i, d] of delta!.cases.entries()) {
      const before = original.cases[i],
        after = revision!.cases[i]
      expect([before.seed, after.seed]).toEqual([d.seed, d.seed])
      expect(d.releaseMps).toBe(after.releaseMps! - before.releaseMps!)
      expect(d.peakHeightM).toBe(after.peakHeightM! - before.peakHeightM!)
      expect(d.releaseMps).not.toBe(0)
    }
    const wide = makePrototype({ gap: 0.19 })
    await writeFile(robot, JSON.stringify(wide))
    const args = [
      file,
      '--seed',
      '37',
      '--seed',
      '0',
      '--score',
      'gate',
      '--robot',
      robot,
      '--json',
    ]
    const miss = cli(...args)
    expect(miss.exitCode, miss.stderr.toString()).toBe(1)
    const failed = JSON.parse(miss.stdout.toString())
    expect(failed.failedSeeds).toEqual([37, 0])
    expect(failed.original.summary.scored).toBe(2)
    expect(failed.revision.summary).toMatchObject({
      gripped: 0,
      released: 0,
      missedRelease: 2,
      possibleJams: 0,
      scored: 0,
      releaseMps: { n: 0, median: null },
      peakHeightM: { n: 0, median: null },
    })
    expect(failed.delta.summary).toMatchObject({
      lostRelease: 2,
      lostScore: 2,
      releaseMps: { n: 0, median: null },
    })
    expect(failed.delta.cases[0]).toMatchObject({
      seed: 37,
      released: -1,
      scored: -1,
      releaseMps: null,
    })
    await writeFile(
      file,
      JSON.stringify(describe({ ...setup, robot: { ...setup.robot, spec: wide } })),
    )
    await writeFile(robot, JSON.stringify(setup.robot.spec))
    const fixed = cli(...args)
    expect(fixed.exitCode, fixed.stderr.toString()).toBe(0)
    expect(JSON.parse(fixed.stdout.toString()).failedSeeds).toEqual([])
    expect(JSON.parse(fixed.stdout.toString()).delta.summary.gainedScore).toBe(2)
    const paired = await repeatability(file, { seeds: '37', robot, score: 'gate', refine: true })
    for (const batch of [paired.original, paired.revision!]) {
      expect(batch.refinement).toBeDefined()
      expect(batch.refinement!.maxSeparationM.n).toBe(1)
      expect(batch.refinement!.maxDriveSeparationM.n).toBe(1)
      expect(batch.refinement!.maxSeparationM.median).toBe(
        batch.cases[0].refinement!.maxSeparationM,
      )
    }
    expect(paired.original.refinement!.scored).toBe(0)
    expect(paired.revision!.refinement!.scored).toBe(1)
    expect(paired.failedSeeds).toEqual([])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}, 120000)

test('a later empty ejection stays visible and a score in a different region cannot pass the gate', async () => {
  const setup = shot()
  const { run, hold } = sequence(setup.robot.spec, setup.run)
  const second = run.length
  hold(5, 'shoot', { wheels: 'out', program: 'fuel' })
  hold(5, 'floor', { wheels: 'out', program: 'fuel' })
  const link = '#' + (await toFragment(describe({ ...setup, run }, true)))
  const result = cli(link, '--sample', 'nominal', '--score', 'other', '--json')
  expect(result.exitCode, result.stderr.toString()).toBe(1)
  const { summary, cases } = JSON.parse(result.stdout.toString()).original
  expect(summary).toMatchObject({ released: 1, missedRelease: 1, scored: 0 })
  expect(cases[0].missedReleaseSteps).toEqual([second])
  expect(cases[0].events).toContainEqual(
    expect.objectContaining({ type: 'scored', region: 'gate' }),
  )
  expect(cases[0].scoreS).toBeNull()
})

test('a sustained stall under load identifies the first affected shaft and piece, excluding commanded stops', async () => {
  const setup = shot()
  const robot = setup.robot.spec
  const weak = { ...robot, rollers: robot.rollers.map((r) => ({ ...r, pull: 1 })) }
  // Isolate the intake. A weak hand may drop the ball long before the
  // ejection command. With a seat the controller brakes as the ball enters.
  setup.run = { ...setup.run!, length: 135, log: setup.run!.log.filter((step) => step.step < 135) }
  setup.robot.spec = weak
  const seated = '#' + (await toFragment(describe(setup, true)))
  const control = (await repeatability(seated, { sample: 'nominal' })).original
  expect(control.summary.possibleJams).toBe(0)
  expect(control.cases[0].peakRollerN).toBeGreaterThan(20)

  // Run the same approach with no automatic stop at the pocket. The two
  // treads keep pulling on the same ball against the rear plate.
  setup.robot.spec = { ...weak, pockets: [] }
  const link = '#' + (await toFragment(describe(setup, true)))
  const { original } = await repeatability(link, { sample: 'nominal' })
  expect(original.summary.possibleJams).toBe(1)
  const jam = original.cases[0].possibleJam!
  expect(jam.piece).toBe(1)
  expect(robot.rollers.some((r) => r.id === jam.roller)).toBe(true)
  expect(jam.step).toBeGreaterThan(89)
  expect(jam.step + 11).toBeLessThanOrEqual(135)
})

test('refinement doubles the whole solver while keeping the commands, specimen and robot paired', async () => {
  const link = '#' + (await toFragment(describe(shot(), true)))
  const a = await repeatability(link, { seeds: '37', physicsRate: 120, refine: true })
  const b = await repeatability(link, { seeds: '37', physicsRate: 240 })
  const coarse = a.original.cases[0]
  const checked = coarse.refinement!
  expect(a.physicsRate).toBe(120)
  expect(a.refinedRate).toBe(240)
  expect(a.steps).toBe(b.steps)
  expect(checked.result.hash).toBe(b.original.cases[0].hash)
  expect(checked.result.events).toEqual(b.original.cases[0].events)
  expect(checked.result.peakRollerN).toBe(b.original.cases[0].peakRollerN)
  expect(checked.maxSeparationM).toBeGreaterThan(0)
  expect(checked.piece).toBe(1)
  expect(checked.step).toBeGreaterThan(0)
  expect(checked.step).toBeLessThanOrEqual(a.steps)
  expect(b.refinedRate).toBeUndefined()
  expect(b.original.cases[0].refinement).toBeUndefined()
  await expect(repeatability(link, { physicsRate: 1920, refine: true })).rejects.toThrow(/1920/)
}, 120_000)

test('refinement identifies a rate-sensitive loose handoff with no grip requirement', () => {
  const input = [
    'atoll-spring-l4',
    '--sample',
    'typical',
    '--seed',
    '16',
    '--physics-rate',
    '480',
    '--refine',
    '--score',
    'L4 right',
  ]
  const outcome = cli(...input, '--json')
  expect(outcome.exitCode, outcome.stderr.toString()).toBe(1)
  const report = JSON.parse(outcome.stdout.toString())
  expect(report.failedSeeds).toEqual([16])
  expect(report.original.free).toBeTrue()
  expect(report.original.refinement).toMatchObject({ changed: 1, scored: 1 })
  const c = report.original.cases[0]
  expect(c.scoreS).toBeNull()
  expect(c.missedReleaseSteps).toEqual([])
  expect(c.refinement.result.scoreS).toBeGreaterThan(0)
  expect(c.refinement.changed).toContain('scores')
  expect(c.refinement.maxSeparationM).toBeGreaterThan(0.25)
}, 120_000)
