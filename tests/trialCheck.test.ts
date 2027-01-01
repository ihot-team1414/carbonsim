import { test, expect } from 'bun:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readTrial, inspectTrial } from '../tools/check-trial'
import { describe, toFragment } from '../src/bench/setup'
import { robots } from '../src/bench/robots'
import { atoll } from '../src/2025/robots/atoll'
import { drivenJoints } from '../shared/robot'

test('named trials, saved files and local or web links replay the same bench experiment', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'frc-bench-'))
  try {
    const setup = await readTrial('atoll-l4-left')
    const data = describe(setup)
    const file = join(folder, 'Atoll Coral.bench.json')
    await writeFile(file, JSON.stringify(data))
    const fragment = await toFragment(data)
    const result = await inspectTrial(setup)
    expect(result.events).toContainEqual(
      expect.objectContaining({ type: 'scored', region: 'L4 left' }),
    )
    expect(result.clashTicks).toBe(0)
    expect(result.peakRollerForce).toBeGreaterThan(0)
    expect(result.motion).toHaveLength(1)
    expect(result.motion[0].samples).toBe(result.steps + 1)
    expect(result.motion[0].heldSamples).toBeGreaterThan(0)
    expect(result.motion[0].pathM).toBeGreaterThan(result.motion[0].maxDisplacementM)
    for (const path of [
      file,
      'https://example.invalid/bench/#' + fragment,
      'file:///tmp/Arm%20Lab%20Bench.html?trial=atoll-l4-left',
    ]) {
      expect(await inspectTrial(await readTrial(path), atoll)).toEqual(result)
    }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}, 120000)

test('auditing a revision never silently reinterprets axes, clips the commands or skips a recording', async () => {
  const setup = await readTrial('atoll')
  await expect(inspectTrial({ ...setup, run: undefined })).rejects.toThrow(/no recording/i)
  await expect(inspectTrial(setup, robots.get('carbon')!.spec)).rejects.toThrow(/joint names/)
  const [axis] = drivenJoints(atoll)
  const joints = atoll.joints.map((j) => (j === axis ? { ...j, max: j.min } : j))
  await expect(inspectTrial(setup, { ...atoll, joints })).rejects.toThrow(/travel/)
  const rollers = atoll.rollers.map((r) => ({ ...r, strokes: {} }))
  await expect(inspectTrial(setup, { ...atoll, rollers })).rejects.toThrow(/roller program/)
  const withoutTransfer = {
    ...atoll,
    manualStrokes: atoll.manualStrokes!.filter((n) => n !== 'transfer'),
  }
  await expect(inspectTrial(setup, withoutTransfer)).rejects.toThrow(
    /manual roller program transfer/,
  )
  await expect(readTrial('/bench/?trial=unknown')).rejects.toThrow(/bench recording/)
  await expect(readTrial('https://example.invalid/bench/action.json')).rejects.toThrow(
    /bench recording/,
  )
})

test('a link, a saved recording and CLI switches select the same physical specimen', async () => {
  const url = '/bench/?seed=37&sample=typical&trial=atoll-net'
  const setup = await readTrial(url)
  expect(setup.sample).toEqual({ mode: 'typical', seed: 37 })
  const saved = await toFragment(describe(setup))
  const copy = await readTrial('/bench/?seed=7&sample=limits#' + saved)
  expect(copy.sample).toEqual(setup.sample)
  const result = await inspectTrial(setup)
  const run = Bun.spawnSync([
    process.execPath,
    'tools/check-trial.ts',
    'atoll-net',
    '--sample',
    'typical',
    '--seed',
    '37',
    '--json',
    '--repeat',
  ])
  expect(run.exitCode, run.stderr.toString()).toBe(0)
  expect(JSON.parse(run.stdout.toString())).toEqual(JSON.parse(JSON.stringify(result)))
  const alternate = await readTrial('?trial=atoll-net&seed=12')
  expect(alternate.sample).toEqual({ mode: 'typical', seed: 12 })
  const changed = await inspectTrial(alternate)
  expect(changed.hash).not.toBe(result.hash)
  const shot = (r: typeof result) => r.events.find((e) => e.type === 'released')?.speed
  expect(shot(result)).toBeGreaterThan(0)
  expect(shot(changed)).toBeGreaterThan(0)
  expect(shot(changed)).not.toBe(shot(result))
  for (const seed of ['NaN', '-2', '1.2', '', '4294967296']) {
    await expect(readTrial('?trial=atoll&seed=' + seed)).rejects.toThrow(/seed/)
  }
  await expect(readTrial('?trial=atoll&sample=fake')).rejects.toThrow(/sample mode/)
}, 120000)
