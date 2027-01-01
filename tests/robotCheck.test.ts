import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drivenJoints, readRobotSpec, type RobotSpec } from '../shared/robot'
import { team2930, cad } from '../src/2023/robots/team2930'
import { atoll } from '../src/2025/robots/atoll'
import { checkRobotFile } from '../tools/robots/check'
import { readRobotFile, robotConfig } from '../tools/robots/config'
import { forklift } from './rigid/otherGames'

const folder = mkdtempSync(join(tmpdir(), 'robot-check-'))
afterAll(() => rmSync(folder, { recursive: true }))

function write(name: string, value: unknown) {
  // Bun caches directory entries the first time it imports a module there.
  const file = join(mkdtempSync(join(folder, 'case-')), name)
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
  return file
}

function cli(tool: 'config' | 'check', ...args: string[]) {
  const result = Bun.spawnSync([process.execPath, `tools/robots/${tool}.ts`, ...args])
  return { code: result.exitCode, text: result.stdout.toString(), error: result.stderr.toString() }
}

const atollPath = 'src/2025/robots/atoll.ts'

test('the Python packer still gets zero and moved frames alongside the bench description', () => {
  const result = cli('config', 'src/2023/robots/team2930.ts')
  expect(result.code, result.error).toBe(0)
  const packed = JSON.parse(result.text)
  expect(packed.cad).toEqual(cad)
  expect(packed.id).toBe(team2930.id)
  expect(packed.mesh).toBe(team2930.mesh)
  expect(packed.zero.gripper.position[1]).toBeCloseTo(0.2592, 6)
  expect(packed.moved.gripper.position[1]).toBeCloseTo(1.424276, 6)
  expect(packed.poses.stow).toEqual(packed.zero)
  expect(readRobotSpec(packed).problems).toEqual([])
})

test('a trusted module can have a default alias, helpers and no CAD', async () => {
  const file = write(
    'lift with helpers.ts',
    `
    export const other = null, version = 1
    export const measurements = { id: 'drawing', joints: { lift: 10 } }
    export const make = () => undefined
    export const robot = ${JSON.stringify(forklift)}
    export default robot
  `,
  )
  const result = robotConfig(await readRobotFile(file))
  expect(result.cad).toBeUndefined()
  expect(result.poses.high.lift.position[1]).toBeCloseTo(0.844, 6)
  expect(readRobotSpec(result).spec!.poses.stow).toEqual([0])
})

test('untrusted raw and wrapped JSON always discard mesh, CAD and supplied transforms', async () => {
  const input = { ...forklift, mesh: 'https://example.invalid/mesh', extra: true }
  const wrapped = { spec: input, cad, mesh: input.mesh, zero: {}, poses: { high: [] } }
  for (const [name, value] of [
    ['raw.json', input],
    ['packed.json', wrapped],
  ] as const) {
    const file = write(name, value)
    const result = JSON.parse(JSON.stringify(robotConfig(await readRobotFile(file))))
    expect(result.spec).not.toHaveProperty('extra')
    expect(result.spec).not.toHaveProperty('mesh')
    expect(result).not.toHaveProperty('cad')
    expect(result).not.toHaveProperty('mesh')
    expect(result.poses.high.lift.position[1]).toBeCloseTo(0.844, 6)
    expect(result.spec.poses.stow).toEqual([0])
  }
})

test('Atoll runs every drive axis, declared pose, travel limit, follower and roller program', async () => {
  const result = cli('config', atollPath)
  expect(result.code, result.error).toBe(0)
  const config = JSON.parse(result.text)
  expect(config.mesh).toBe('robots/atoll.bin')
  expect(config).not.toHaveProperty('cad')
  expect(config.poses.L4.stage1.position[1]).toBeCloseTo(
    config.poses.L4.carriage.position[1] / 2,
    9,
  )
  const report = await checkRobotFile(write('atoll.json', config))
  expect(report.faults).toEqual([])
  expect(report.ok).toBeTrue()
  expect(report.rate).toBe(120)
  expect(report.poses.map((p) => p.name)).toEqual(Object.keys(atoll.poses))
  // Going straight to L1 the jaws run into the intake, and the two motors stall
  // against each other. A driver has to go by way of another pose.
  for (const { name, status, straightClear } of report.poses) {
    expect(status, name).toBe(name === 'L1' ? 'blocked' : 'reached')
    if (status === 'blocked') expect(straightClear).toBeFalse()
  }
  const l4 = report.poses.find((p) => p.name === 'L4')!
  const coral = l4.reach.find((p) => p.id === 'coral' && p.link === 'arm')!
  expect(coral.position[1]).toBeCloseTo((77.6 + 13 * Math.sin(Math.PI / 180)) * 0.0254, 2)
  expect(report.travel.map((j) => j.id)).toEqual(drivenJoints(atoll).map((j) => j.id))
  expect(report.followers).toContainEqual({ id: 'stage1', joint: 'carriage', ratio: 0.5 })
  expect(report.followers).toContainEqual({ id: 'jawRear', joint: 'jawFront', ratio: 1 })
  expect(atoll.selfCollisions).toEqual(report.selfCollisions)
  const [carriage, ...others] = report.travel
  expect(carriage.min.status).toBe('blocked')
  expect(carriage.min.contacts).toContain('arm / intake')
  expect(carriage.min.via).toBeDefined()
  const near = (actual: readonly number[], goal: readonly number[]) =>
    actual.forEach((q, i) => expect(Math.abs(q - goal[i])).toBeLessThan(0.02))
  near(carriage.max.actual, carriage.max.goal)
  for (const { min, max } of others) {
    near(min.actual, min.goal)
    near(max.actual, max.goal)
  }
  expect(report.rollers.shafts).toHaveLength(atoll.rollers.length)
  expect(report.rollers.drives).toEqual([
    ['A', 'K'],
    ['rearBack', 'frontBack', 'rearForward', 'frontForward'],
  ])
  expect(report.rollers.programs.every(({ seconds }) => seconds > 0 && seconds < 10)).toBeTrue()
  const treads = (name: string) => report.rollers.programs.find((p) => p.name === name)!.treads
  expect(treads('coral').slice(2)).toEqual([0, 0, 0, 0])
  const shaft = atoll.rollers[0]
  expect(treads('transfer')[0]).toBeCloseTo(shaft.speed * shaft.strokes!.transfer, 6)
  expect(treads('coral out')[2]).toBeLessThan(0)
  expect(treads('brake').every((speed) => speed === 0)).toBeTrue()
  expect(report.drive.custom).toBeTrue()
  expect(report.drive.forward).toBeWithin(4, 5.1)
  expect(report.drive.strafe).toBeWithin(4, 5.1)
  expect(report.drive.turn).toBeWithin(8, 9.3)
  expect(report.replay).toEqual({ matched: true, steps: 60 })
  expect(report.unchecked.join()).toContain('pickup')
  expect(await checkRobotFile(atollPath)).toEqual(report)
}, 30_000)

test('the checker starts a geared intake cold, measures reversal and allows it to coast', async () => {
  // 0.05 m wheels, 1:2 reduction. The nominal 1.5 m/s request needs
  // 60 rad/s input, but this motor is only capable of 40 rad/s.
  const drive = {
    inertia: 0.002,
    stall: 1,
    freeSpeed: 40,
    limit: 0.2,
    brake: 0,
    shafts: [
      { roller: 'left', ratio: -0.5, inertia: 0.001 },
      { roller: 'right', ratio: 0.5, inertia: 0.001 },
    ],
  }
  const report = await checkRobotFile(write('coast.json', { ...forklift, rollerDrives: [drive] }))
  expect(report.faults).toEqual([])
  const { drives, programs } = report.rollers
  expect(drives).toEqual([['left', 'right']])
  const [intake, eject, stop] = programs
  // The current-limited portion alone takes 32 rad/s * 0.0025 kg m² / 0.2 N m.
  expect(intake.seconds).toBeGreaterThan(0.4)
  expect(eject.seconds - intake.seconds).toBeCloseTo(0.5, 2)
  for (const speed of intake.treads) expect(speed).toBeCloseTo(1, 6)
  for (const speed of eject.treads) expect(speed).toBeCloseTo(-1, 6)
  expect(stop.treads).toEqual(eject.treads)
  expect(stop.seconds).toBe(1 / report.rate)
})

test('a second joint can clear the carpet even when no named pose works', async () => {
  const report = await checkRobotFile('src/2023/robots/team971.ts')
  const distal = report.travel.find((axis) => axis.id === 'distal')!
  expect(report.faults).toEqual([])
  // The motors can push the robot up off its wheels once the hand is on the carpet.
  expect(distal.min.contacts).toContain('roll / carpet')
}, 30_000)

// The carriage meets the guard between two clear poses. Removing the selected
// pair should allow exactly the same motor command to finish.
const plate = { type: 'box', half: [0.04, 0.04, 0.04] } as const
const guarded: RobotSpec = {
  ...forklift,
  joints: [{ ...forklift.joints[0], origin: [0, 0.4, 0], max: 0.6 }],
  colliders: [{ link: 'lift', at: [0.6, 0, 0], shape: plate }],
  shell: [{ link: 'base', at: [0.6, 0.7, 0], shape: plate }],
  rollers: [],
  pockets: [{ piece: 'spool', link: 'lift', at: [0.6, 0, 0] }],
  selfCollisions: [['lift', 'base']],
  poses: { stow: [0], high: [0.6], low: [0.1], near: [0.215] },
  drivetrain: { limits: { maxSpeed: 0.55, maxOmega: 0.3 } },
}

test('a real guard stop is actionable and leaves the next independent sweep usable', async () => {
  const file = write('guard.json', guarded)
  const result = cli('check', '--json', file)
  expect(result.code, result.error).toBe(0)
  const report = JSON.parse(result.text)
  expect(report).toMatchObject({ ok: true, status: 'review', stops: 2, faults: [] })
  expect(report.poses[1]).toMatchObject({
    status: 'blocked',
    straightClear: false,
    contacts: ['base / lift'],
  })
  // The stalled motor presses a couple of millimetres into the guard.
  expect(report.poses[1].actual[0]).toBeWithin(0.22, 0.225)
  expect(report.poses[1].reach[0].position[1]).toBeWithin(0.62, 0.625)
  expect(report.poses[2].status).toBe('reached')
  // Five millimetres of clearance is below the planner's margin but leaves a gap.
  expect(report.poses[3]).toMatchObject({ status: 'reached', straightClear: false, contacts: [] })
  expect(report.travel[0].max.status).toBe('blocked')
  expect(report.drive.forward).toBeCloseTo(0.55, 1)
  expect(report.drive.strafe).toBeCloseTo(0.55, 1)
  expect(report.drive.turn).toBeCloseTo(0.3, 1)
  expect(report.notes.join()).toContain('waypoint')
  const clear = await checkRobotFile(write('unguarded.json', { ...guarded, selfCollisions: [] }))
  expect(clear.stops).toBe(0)
  expect(clear.poses[1].actual[0]).toBeCloseTo(0.6, 2)
})

test('a chassis alone needs no poses, mechanisms or rollers', async () => {
  const chassis = { ...forklift, joints: [], rollers: [], colliders: [], poses: {}, handles: {} }
  const result = await checkRobotFile(write('cart.json', chassis))
  expect(result.status).toBe('pass')
  expect(result.poses).toMatchObject([{ name: 'stow', status: 'reached', reach: [] }])
  expect(result.travel).toEqual([])
  expect(result.rollers).toEqual({ shafts: [], programs: [] })
  expect(result.drive.forward).toBeGreaterThan(0)
  expect(result.replay.matched).toBeTrue()
})

test('a missing collision surface is disclosed and an unfinished motor check fails', async () => {
  const empty = await checkRobotFile(write('empty.json', { ...guarded, colliders: [] }))
  expect(empty.status).toBe('review')
  expect(empty.notes.join()).toContain('without collision geometry')
  const slow = await checkRobotFile(
    write('slow.json', {
      ...guarded,
      selfCollisions: [],
      joints: [{ ...guarded.joints[0], rate: 0.001 }],
    }),
  )
  expect(slow.ok).toBeFalse()
  expect(slow.faults.join()).toContain('unfinished')
  expect(slow.stops).toBe(0)
})

test('the human report names the design, reach, rollers, restore and scope', () => {
  const result = cli('check', 'src/2024/robots/encore.ts')
  expect(result.code, result.error).toBe(0)
  for (const part of [
    'Encore',
    'pocket reach',
    'subwoofer',
    'flywheel',
    'Save/restore matched',
    'Unchecked',
  ])
    expect(result.text).toContain(part)
})

test('bad files, URLs and multiple robot exports fail without a partial config or stack trace', async () => {
  const ambiguous = write(
    'ambiguous.ts',
    `
    export const one = ${JSON.stringify(forklift)}, two = { ...one, id: 'two' }
  `,
  )
  const bad = write('bad.json', { ...forklift, poses: { ...forklift.poses, high: [5] } })
  const invalid = cli('config', bad)
  expect(invalid.code).toBe(1)
  expect(invalid.text).toBe('')
  expect(invalid.error).toContain('high puts lift outside its travel')
  const result = cli('check', bad, '--json')
  expect(result.code).toBe(1)
  expect(JSON.parse(result.text)).toMatchObject({
    ok: false,
    status: 'fail',
    faults: ['high puts lift outside its travel'],
  })
  for (const [path, reason] of [
    [ambiguous, 'exactly one RobotSpec'],
    [write('none.ts', 'export default 7'), 'exactly one RobotSpec'],
    [
      write('wrong.ts', `export const wrong = ${JSON.stringify({ ...forklift, mass: -1 })}`),
      'mass',
    ],
    [write('not-data.json', 'throw new Error("executed")'), 'Invalid robot JSON'],
    [write('unknown.json', { spec: null }), 'spec should be an object'],
    ['https://example.invalid/robot.ts', 'local robot file'],
    ['file:///robot.ts', 'local robot file'],
    ['data:application/json,{}', 'local robot file'],
  ])
    await expect(readRobotFile(path)).rejects.toThrow(reason)
})
