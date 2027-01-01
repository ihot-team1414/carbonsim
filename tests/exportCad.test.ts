import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Quaternion, Vector3 } from 'three'
import type { RobotSpec, Vec3 } from '../shared/robot'
import { atoll } from '../src/2025/robots/atoll'
import { cadPlan } from '../tools/kickoff/export-cad'

const folder = mkdtempSync(join(tmpdir(), 'robot-cad-'))
afterAll(() => rmSync(folder, { recursive: true }))

function cli(...args: string[]) {
  const result = Bun.spawnSync([process.execPath, 'tools/kickoff/export-cad.ts', ...args])
  return { code: result.exitCode, text: result.stdout.toString(), error: result.stderr.toString() }
}

const slide = {
  id: 'slide',
  parent: 'turn',
  type: 'prismatic',
  axis: [1, 0, 0],
  origin: [0.05, 0.06, 0.07],
  min: 0,
  max: 0.4,
  rate: 1,
  acceleration: 2,
} as const
const jig: RobotSpec = {
  id: 'fixture',
  name: 'Fixture',
  team: 0,
  half: 0.34,
  halfLength: 0.45,
  mass: 45,
  credit: { url: '', terms: '' },
  joints: [
    {
      id: 'turn',
      type: 'revolute',
      axis: [0, 0, 1],
      origin: [0.1, 0.2, 0.3],
      min: 0,
      max: Math.PI / 2,
      rate: 1,
      acceleration: 2,
    },
    slide,
    {
      ...slide,
      id: 'jaw',
      parent: 'slide',
      axis: [0, 1, 0],
      origin: [0.08, 0, 0.04],
      follows: { joint: 'slide', ratio: -0.5, offset: 0.3 },
    },
  ],
  colliders: [
    {
      link: 'base',
      at: [0, 0.1, 0],
      surface: 'bumper',
      shape: { type: 'box', half: [0.45, 0.05, 0.34], round: 0.01 },
    },
    {
      link: 'jaw',
      at: [0.1, 0.2, 0.3],
      rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
      shape: { type: 'cylinder', radius: 0.02, halfHeight: 0.06 },
    },
    {
      link: 'turn',
      at: [0, 0, 0],
      shape: {
        type: 'hull',
        points: [
          [0, 0, 0],
          [0.1, 0, 0],
          [0, 0.2, 0],
          [0, 0, 0.3],
          [0.01, 0.01, 0.01],
        ],
      },
    },
  ],
  shell: [{ link: 'slide', at: [0, 0, 0], shape: { type: 'ball', radius: 0.025 } }],
  rollers: [
    {
      id: 'pinch',
      link: 'jaw',
      at: [0.07, 0.02, -0.1],
      axis: [0, 0, 1],
      rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
      wheels: [-0.08, 0.13],
      radius: 0.0381,
      speed: 2,
      stiffness: 2000,
      friction: 1.2,
      inward: 1,
    },
  ],
  pockets: [],
  poses: { stow: [0, 0], high: [Math.PI / 2, 0.2] },
  handles: {},
}

const file = join(folder, 'test fixture.json')
writeFileSync(file, JSON.stringify(jig))
const rounded = (v: Vec3) => v.map((x) => +x.toFixed(6))

test('CAD frame preserves a rotating ancestor, signed follower offset, mount and shaft direction', () => {
  const plan = cadPlan(jig, ['stow', 'high'])
  expect(plan.units).toBe('mm')
  expect(plan.frame).toContain('+X forward, +Y left, +Z up')
  expect(plan.scope).toContain('REFERENCE ONLY')
  const [stow, high] = plan.poses.map((p) => p.placements)
  expect(rounded(stow.jaw.at)).toEqual([230, -410, 560])
  expect(rounded(high.slide.at)).toEqual([40, -370, 450])
  expect(rounded(high.jaw.at)).toEqual([-160, -410, 530])
  const jaw = plan.links.find((l) => l.id === 'jaw')!
  expect(jaw.parent).toBe('slide')
  expect(jaw.parts[0].label).toContain('jaw prismatic axis 0 to 400 mm follows slide')
  const roller = jaw.parts.find((p) => p.role === 'roller')!
  if (roller.shape.type !== 'assembly') throw new Error('Missing roller group')
  const [axis, ...wheels] = roller.shape.parts
  expect(axis).toMatchObject({ role: 'reference', label: 'REF shaft axis pinch' })
  expect(wheels[0].shape).toEqual({ type: 'cylinder', diameter: 76.2, length: 50 })
  const centres = wheels.map((wheel) =>
    rounded(
      new Vector3(...wheel.at!)
        .applyQuaternion(new Quaternion(...roller.rotation!))
        .add(new Vector3(...roller.at!))
        .applyQuaternion(new Quaternion(...high.jaw.rotation))
        .add(new Vector3(...high.jaw.at))
        .toArray(),
    ),
  )
  expect(centres).toEqual([
    [-260, -310, 600],
    [-50, -310, 600],
  ])
})

test('analytic solids, shells and a convex hull keep local dimensions and identities', () => {
  const parts = cadPlan(jig).links.flatMap((link) => link.parts)
  expect(parts.find((p) => p.label.startsWith('collider 1'))).toMatchObject({
    label: 'collider 1 bumper box 900 x 680 x 100 mm R10',
    shape: { type: 'box', size: [900, 680, 100], round: 10 },
  })
  expect(parts.find((p) => p.role === 'shell')!.shape).toEqual({ type: 'ball', diameter: 50 })
  expect(parts.find((p) => p.shape.type === 'cylinder')).toMatchObject({
    at: [100, -300, 200],
    shape: { diameter: 40, length: 120 },
  })
  const hull = parts.find((p) => p.shape.type === 'hull')!.shape
  if (hull.type !== 'hull') throw new Error('Missing convex hull')
  expect(hull.faces).toHaveLength(4)
  expect(hull.faces.flat()).toContainEqual([0, -300, 0])
  expect(hull.faces.flat()).not.toContainEqual([10, -10, 10])
  const fallback = cadPlan({ ...jig, colliders: [] }).links[0]
  expect(fallback.parts.find((p) => p.role === 'collider')).toMatchObject({
    at: [0, 0, 127],
    shape: { size: [900, 680, 127] },
  })
})

test('the CLI solves wrapped Atoll JSON itself and exposes measured geometry without Python', () => {
  const path = join(folder, 'Atoll.json')
  writeFileSync(
    path,
    JSON.stringify({
      spec: atoll,
      poses: { L4: { position: [0, 0, 999] } },
      cad: { file: 'ignore.step' },
    }),
  )
  const result = cli(path, '--plan', '--pose', 'L4')
  expect(result.code, result.error).toBe(0)
  expect(result.text).not.toContain('ignore.step')
  const plan: ReturnType<typeof cadPlan> = JSON.parse(result.text)
  const base = plan.links[0].parts
  expect(base.filter((p) => p.label.includes('module axis'))).toHaveLength(4)
  expect(base.find((p) => p.role === 'collider')!.label).toContain('927.1 x 876.3 x 120.65 mm')
  const frames = plan.poses[0].placements
  expect(frames.arm.at[2]).toBeCloseTo(77.6 * 25.4, 6)
  expect(frames.stage1.at[2]).toBeCloseTo(frames.carriage.at[2] / 2, 6)
  expect(
    JSON.parse(cli(file, '--plan', '--all').text).poses.map((p: { name: string }) => p.name),
  ).toEqual(['stow', 'high'])
})

test('invalid input fails before invoking a kernel or replacing an output', () => {
  const bad = join(folder, 'bad.json')
  writeFileSync(bad, JSON.stringify({ ...jig, poses: { stow: [0, 8] } }))
  expect(cli(bad, '--plan').error).toContain('outside its travel')
  expect(cli('src/2025/robots/atoll.ts', '--plan').error).toContain('local RobotSpec JSON')
  expect(cli('https://example.invalid/bot.json', '--plan').error).toContain('local robot file')
  expect(cli(file, '--plan', '--pose', 'missing').error).toContain('stow, high')
  expect(cli(file, '--plan', '--all', '--pose', 'high').code).toBe(1)
  expect(cli(file, '--all', '-o', join(folder, 'bad.step')).code).toBe(1)
  expect(cli(file, '-o', file).code).toBe(1)
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(jig)
})

// Opt in to uv and OpenCascade. Every export reopens a fresh STEP document
// and compares each named part's world bounds, centroid and volume or length.
test.if(process.env.CAD_ROUNDTRIP === '1')(
  'STEP round trip of a nested assembly and all four solid types',
  () => {
    const path = join(folder, 'all.json')
    writeFileSync(
      path,
      JSON.stringify({ ...jig, poses: { ...jig.poses, '../high': jig.poses.high } }),
    )
    const dir = join(folder, 'poses')
    const result = cli(path, '--all', '-o', dir)
    expect(result.code, result.error).toBe(0)
    expect(readdirSync(dir).sort()).toEqual(['001-stow.step', '002-high.step', '003-high.step'])
    expect(result.text.match(/verified 6 solids and 8 references/g)).toHaveLength(3)
    const step = readFileSync(join(dir, '002-high.step'), 'utf8')
    for (const value of [
      'ISO-10303-21',
      'SI_UNIT(.MILLI.,.METRE.)',
      'REFERENCE ONLY',
      'Link jaw',
      'Roller pinch',
      'REF shaft axis',
      'CYLINDRICAL_SURFACE',
      'SPHERICAL_SURFACE',
      'MANIFOLD_SOLID_BREP',
      'COLOUR_RGB',
    ])
      expect(step).toContain(value)

    const macro = join(folder, 'jaw.FCMacro')
    const native = cli(file, '--pose', 'high', '-o', macro)
    expect(native.code, native.error).toBe(0)
    const program = readFileSync(macro, 'utf8')
    expect(program).toContain('Part::Cylinder')
    expect(program).not.toContain('from OCP')
    if (!process.env.FREECAD_PYTHON) return

    // A second reader checks the physical shaft centres, then exercises an
    // actual native dimension change across a save and reopen.
    const check = `
# FreeCAD initializes the main namespace. Import the test helpers afterwards.
import FreeCAD as App, Part
import math, runpy, sys
runpy.run_path(sys.argv[1])
doc = App.ActiveDocument
for shape in [doc.Robot.Shape, Part.read(sys.argv[2])]:
    assert shape.isValid() and len(shape.Solids) == 6
    wheels = [s for s in shape.Solids if math.isclose(s.Volume, math.pi * 38.1**2 * 50)]
    centres = sorted(tuple(round(c, 5) for c in s.CenterOfMass) for s in wheels)
    assert centres == [(-260, -310, 600), (-50, -310, 600)], centres
wheel = next(o for o in doc.Objects if o.TypeId == 'Part::Cylinder' and o.Label.startswith('Wheel'))
key = wheel.Name
wheel.Radius = 42.8
doc.recompute()
doc.saveAs(sys.argv[3])
App.closeDocument(doc.Name)
doc = App.openDocument(sys.argv[3])
assert math.isclose(doc.getObject(key).Shape.Volume, math.pi * 42.8**2 * 50)
App.closeDocument(doc.Name)
`
    const read = Bun.spawnSync([
      process.env.FREECAD_PYTHON,
      '-c',
      check,
      macro,
      join(dir, '002-high.step'),
      join(folder, 'edit.FCStd'),
    ])
    expect(read.exitCode, read.stderr.toString()).toBe(0)
  },
  120_000,
)
