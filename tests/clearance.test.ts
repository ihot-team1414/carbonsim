import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mechanismOf, turn, type Fixture } from '../shared/physics/rigid'
import type { RobotSpec, Vec3 } from '../shared/robot'
import { checkClearance, sweepClearance } from '../shared/robot/clearance'
import { cad, team2930 } from '../src/2023/robots/team2930'
import { robotConfig } from '../tools/robots/config'

const slide: RobotSpec = {
  id: 'slide',
  name: 'Test slide',
  team: 0,
  credit: { url: '', terms: '' },
  mass: 50,
  half: 0.4,
  joints: [
    {
      id: 'carriage',
      type: 'prismatic',
      origin: [0, 1, 0],
      axis: [1, 0, 0],
      min: 0,
      max: 1,
      rate: 1,
      acceleration: 2,
    },
  ],
  colliders: [{ link: 'carriage', at: [0, 0, 0], shape: { type: 'ball', radius: 0.05 } }],
  rollers: [],
  pockets: [],
  poses: { stow: [0], end: [1] },
  handles: {},
}
const ball = (at: Vec3, radius = 0.05): Fixture => ({
  id: 'peg',
  at,
  parts: [{ shape: { type: 'ball', radius } }],
})

test('a motor stroke between two clear endpoints can collide, run tight, or miss', async () => {
  const check = (z: number) => checkClearance(slide, { fixtures: [ball([0.5, 1, z])] })
  const hit = await check(0.04)
  expect(hit.ok).toBeFalse()
  expect(hit.colliding).toEqual([])
  expect(hit.disconnected).toEqual(['end'])
  expect(hit.poses.every((p) => p.status === 'clear')).toBeTrue()
  expect(hit.closest).toMatchObject({
    link: 'carriage',
    obstacle: 'peg',
    kind: 'fixture',
    from: 'stow',
    to: 'end',
  })
  // Centres pass 40 mm apart, two radii total 100 mm.
  expect(hit.closest.distance).toBeCloseTo(-0.06, 4)
  expect(hit.closest.margin).toBeCloseTo(-0.072, 4)
  expect(hit.closest.normal[2]).toBeCloseTo(-1, 3)
  expect(hit.closest.adjustment![2]).toBeCloseTo(-0.072, 4)
  expect(hit.closest.joints[0]).toBeCloseTo(0.5, 2)
  expect(hit.closest.seconds).toBeCloseTo(0.75, 2)
  expect(hit.moves[0].samples).toBeGreaterThan(120 * hit.moves[0].seconds + 1)
  const tight = await check(0.105)
  expect(tight.moves[0].status).toBe('tight')
  expect(tight.closest.distance).toBeCloseTo(0.005, 4)
  expect(tight.ok).toBeFalse()
  const miss = await check(0.14)
  expect(miss.ok).toBeTrue()
  expect(miss.disconnected).toEqual([])
  expect(miss.closest.distance).toBeCloseTo(0.04, 4)
  expect(miss.closest.margin).toBeCloseTo(0.028, 4)
  expect(miss.closest.adjustment).toBeUndefined()
})

test('the arm follows a geared arc between recorded states, retaining the actual times', async () => {
  const pivot = {
    ...slide.joints[0],
    type: 'revolute' as const,
    max: Math.PI / 2,
    axis: [0, 1, 0] as const,
  }
  const arm: RobotSpec = {
    ...slide,
    joints: [
      pivot,
      { ...pivot, id: 'tip', max: Math.PI, follows: { joint: 'carriage', ratio: 2 } },
    ],
    colliders: [],
    shell: [{ link: 'tip', at: [1, 0, 0], shape: { type: 'ball', radius: 0.003 } }],
  }
  const path = [
    { seconds: 4, joints: [0] },
    { seconds: 6, joints: [Math.PI / 2] },
    { seconds: 7, joints: [Math.PI / 4] },
  ]
  const options = { fixtures: [ball([0, 1.002, -1], 0.002)], spacing: 0.001 }
  const arc = await sweepClearance(arm, path.slice(0, 2), options)
  expect(arc.closest.seconds).toBeCloseTo(5, 3)
  expect(arc.closest.distance).toBeCloseTo(-0.003, 4)
  expect(arc.closest).toMatchObject({ link: 'tip', part: 'shell[0]' })
  const retrace = await sweepClearance(
    arm,
    [path[0], path[2], { seconds: 8, joints: [0] }],
    options,
  )
  expect(retrace.closest.seconds).toBe(7)
  expect(retrace.closest.joints).toEqual([Math.PI / 4])
})

const gantry: RobotSpec = {
  ...slide,
  joints: [
    slide.joints[0],
    { ...slide.joints[0], id: 'lift', parent: 'carriage', origin: [0, 0, 0], axis: [0, 1, 0] },
  ],
  colliders: [{ ...slide.colliders[0], link: 'lift' }],
  poses: { end: [1, 0], stow: [0, 0], raised: [0.5, 0.4], inside: [0.5, 0] },
}

test('search returns a checked detour and distinguishes a colliding pose from a blocked path', async () => {
  const report = await checkClearance(gantry, { fixtures: [ball([0.5, 1, 0.04])] })
  expect(report.poses[0].name).toBe('stow')
  expect(report.emptyLinks).toEqual(['carriage'])
  expect(report.poses.find((p) => p.name === 'end')!.route).toEqual(['stow', 'raised', 'end'])
  expect(report.moves.map((m) => [m.from, m.to, m.status])).toEqual([
    ['stow', 'end', 'collision'],
    ['stow', 'raised', 'clear'],
    ['stow', 'inside', 'collision'],
    ['raised', 'end', 'clear'],
  ])
  expect(report.colliding).toEqual(['inside'])
  expect(report.disconnected).toEqual(['inside'])
  const badStart = await checkClearance(gantry, {
    fixtures: [ball([0.5, 1, 0.04])],
    poses: ['inside', 'raised'],
  })
  expect(badStart.disconnected).toEqual(['inside', 'raised'])
  expect(badStart.ok).toBeFalse()
})

test('joints with different motor ramps share one profile along a straight path', async () => {
  const spec: RobotSpec = {
    ...gantry,
    joints: [gantry.joints[0], { ...gantry.joints[1], rate: 0.75, acceleration: 100 }],
    poses: { stow: [0, 0], end: [1, 1] },
    colliders: [{ ...gantry.colliders[0], shape: { type: 'ball', radius: 0.005 } }],
  }
  const trace = mechanismOf(spec).trace([0, 0], [[1, 1]], 1 / 120)
  for (const [x, y] of trace) expect(Math.abs(x - y)).toBeLessThan(1e-9)
  expect(trace.at(-1)).toEqual([1, 1])
  const [x, y] = trace[35]
  const report = await checkClearance(spec, { fixtures: [ball([x, 1 + y, 0.004], 0.005)] })
  expect(report.closest.seconds).toBeCloseTo(35 / 120, 6)
  expect(report.closest.distance).toBeCloseTo(-0.006, 6)
  expect(report.closest.joints).toEqual(trace[35])
})

test('self groups test individual rotated treads, wheel gaps and simultaneous fixture contacts', async () => {
  const roller = (z: number): RobotSpec => ({
    ...slide,
    colliders: [],
    rollers: [
      {
        id: 'feed',
        link: 'carriage',
        at: [0, 0, 0],
        axis: [0, 1, 0],
        rotation: turn([1, 0, 0], Math.PI / 2),
        width: 0.04,
        radius: 0.05,
        wheels: [-0.12, 0.12],
        speed: 1,
        stiffness: 2000,
        inward: 1,
        friction: 1,
      },
    ],
    shell: [{ link: 'base', at: [0.5, 1, z], shape: { type: 'ball', radius: 0.015 } }],
    selfCollisions: [['carriage', 'base']],
  })
  const hit = await checkClearance(roller(0.15), {})
  expect(hit.closest).toMatchObject({
    kind: 'self',
    part: 'roller feed[1]',
    obstacle: 'base',
    otherPart: 'shell[0]',
  })
  expect(hit.closest.distance).toBeCloseTo(-0.005, 4)
  const gap = await checkClearance(roller(0), {})
  expect(gap.closest.distance).toBeCloseTo(0.085, 4)
  expect(gap.ok).toBeTrue()
  const both = await checkClearance(roller(0.15), { fixtures: [ball([0.5, 1, -0.12], 0.04)] })
  expect(both.moves[0].issues.map((hit) => hit.kind).sort()).toEqual(['fixture', 'self'])
  const ignored = await checkClearance(roller(0.15), { pairs: [], fixtures: [ball([4, 1, 0])] })
  expect(ignored.ok).toBeTrue()
})

test('rotated compound fixtures use local part offsets and the field yaw convention', async () => {
  const fixture: Fixture = {
    id: 'frame',
    moving: true,
    at: [2, 1, 3.5],
    rotation: turn([0, 1, 0], Math.PI / 2),
    parts: [{ at: [0, 0, 0.13], shape: { type: 'ball', radius: 0.05 }, surface: 'fixture stock' }],
  }
  const r = await checkClearance(slide, {
    fixtures: [fixture],
    chassis: { x: 2, z: 3, yaw: Math.PI / 2 },
  })
  expect(r.closest.distance).toBeCloseTo(0.03, 4)
  expect(r.closest.at[0]).toBeCloseTo(2.08, 4)
  expect(r.fixedAtStart).toEqual(['frame'])
})

test('invalid, incomplete and unmeasurable requests cannot report a clear path', async () => {
  const fixtures = [ball([4, 1, 0])]
  await expect(checkClearance(slide, {})).rejects.toThrow('fixture or a self-collision pair')
  await expect(checkClearance(slide, { fixtures, poses: ['missing'] })).rejects.toThrow('no pose')
  await expect(checkClearance(slide, { fixtures, spacing: 0 })).rejects.toThrow('spacing')
  await expect(checkClearance(slide, { fixtures, margin: NaN })).rejects.toThrow('margin')
  await expect(checkClearance(slide, { pairs: [['bad', 'base']] })).rejects.toThrow('Unknown link')
  await expect(checkClearance(gantry, { pairs: [['carriage', 'lift']] })).rejects.toThrow(
    'Add a collider',
  )
  await expect(sweepClearance(slide, [{ seconds: 0, joints: [2] }], { fixtures })).rejects.toThrow(
    'outside',
  )
  const sample = { seconds: 0, joints: [0] }
  await expect(sweepClearance(slide, [sample, sample], { fixtures })).rejects.toThrow('increasing')
  const slow = { ...slide, joints: [{ ...slide.joints[0], rate: 0.001 }] }
  await expect(checkClearance(slow, { fixtures })).rejects.toThrow('did not settle')
})

test('a tread grazing a box corner must never fall through an inconclusive contact query', async () => {
  // Isolate an upper wheel from Rober's high cube motion. Its axis is Z.
  const x = 0.94824881,
    y = 0.86395316
  const wheel = {
    ...team2930.rollers[0],
    link: 'base',
    at: [x, y, 0] as const,
    wheels: [-0.0089],
  }
  const robot = { ...slide, colliders: [], rollers: [wheel] }
  const result = await sweepClearance(robot, [{ seconds: 0, joints: [0] }], {
    fixtures: [
      {
        id: 'rail',
        at: [0.9, 0.8, 0],
        parts: [{ shape: { type: 'box', half: [0.04, 0.04, 0.1] } }],
      },
    ],
    margin: 0,
  })
  const expected = Math.hypot(x - 0.94, y - 0.84) - wheel.radius
  expect(expected).toBeLessThan(0)
  expect(result.status).toBe('collision')
  expect(result.closest.distance).toBeCloseTo(expected, 4)
  if (result.estimates) expect(result.closest.probeShift).toBe(0.0001)
})

const folder = mkdtempSync(join(tmpdir(), 'robot-clearance-'))
afterAll(() => rmSync(folder, { recursive: true }))
function file(name: string, data: unknown) {
  const path = join(folder, name)
  writeFileSync(path, JSON.stringify(data))
  return path
}
function cli(...args: string[]) {
  const result = Bun.spawnSync([process.execPath, 'tools/kickoff/clearance.ts', ...args])
  return { code: result.exitCode, text: result.stdout.toString(), err: result.stderr.toString() }
}

test('an exported CAD robot hits a test bar only in motion and clears after a lateral shift', () => {
  const robot = file('rober.json', robotConfig({ spec: team2930, cad }))
  const args = [robot, '--poses', 'stow,high:cone', '--box', 'rail,.9,.8,0,.04,.04,.1']
  const hit = cli(...args, '--json')
  expect(hit.code, hit.err).toBe(1)
  const report = JSON.parse(hit.text)
  expect(report).toMatchObject({ id: '2930', colliding: [], disconnected: ['high:cone'] })
  expect(report.closest).toMatchObject({ link: 'drop', obstacle: 'rail', kind: 'fixture' })
  expect(report.closest.seconds).toBeCloseTo(0.331, 2)
  expect(report.closest.distance).toBeCloseTo(-0.055, 2)
  const via = cli(robot, '--poses', 'stow,high:cone,shelf:cone', '--box', 'rail,.9,.8,0,.04,.04,.1')
  expect(via.code, via.err).toBe(1)
  expect(via.text).toContain('stow → shelf:cone → high:cone')
  const clear = cli(...args, '--at', '0,.5,0')
  expect(clear.code, clear.err).toBe(0)
  expect(clear.text).toContain('229.00 mm gap')
  expect(clear.text).toContain('Discrete samples')
}, 30000)

test('the CLI takes a raw robot and a physical field package, rejects a misspelled spot', () => {
  const robot = file('slide.json', slide)
  const field = file('field.json', {
    version: 1,
    name: 'Test field',
    bounds: [-4, 4, -4, 4],
    fixtures: [ball([1.04, 1, 2.5])],
    spots: { start: { x: 1, z: 2, yaw: Math.PI / 2 } },
  })
  const args = [robot, '--field', field, '--json']
  const hit = cli(...args, '--spot', 'start')
  expect(hit.code, hit.err).toBe(1)
  const report = JSON.parse(hit.text)
  expect(report.closest.obstacle).toBe('peg')
  expect(report.closest.distance).toBeCloseTo(-0.06, 4)
  expect(report.fixtures.length).toBeGreaterThan(1)
  const error = cli(...args, '--spot', 'missing')
  expect(error.code).toBe(2)
  expect(JSON.parse(error.text).error).toContain('Unknown field spot')
}, 30000)

test('the CLI uses the field terrain under the wheels to pose the whole robot', () => {
  const robot = file('ramp-slide.json', slide)
  const field = file('ramp.json', {
    version: 1,
    name: 'Ramp',
    bounds: [-4, 4, -4, 4],
    fixtures: [],
    spots: { deck: { x: 0, z: 0, yaw: 0 } },
    terrain: [{ id: 'slope', at: [0, 0.3, 0], pitch: 0.1, length: 2, width: 2, thickness: 0.1 }],
  })
  const result = cli(robot, '--field', field, '--poses', 'stow', '--json')
  expect(result.code, result.err || result.text).toBe(0)
  const report = JSON.parse(result.text)
  expect(report.chassis.y).toBeCloseTo(0.3, 2)
  expect(report.chassis.pitch).toBeCloseTo(0.1, 2)
  expect(report.closest.obstacle).toBe('slope')
  expect(report.closest.distance).toBeCloseTo(0.0635, 2)
}, 30000)
