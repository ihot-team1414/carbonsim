import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileFieldPackage, readFieldPackage, type FieldMesh } from '../shared/game/fieldPackage'
import { pieceMaterial, surfaces } from '../shared/materials'
import { checkField, loadPhysics, RigidWorld, type Vec3 } from '../shared/physics/rigid'
import { add, conjugate, dot, rotate } from '../shared/physics/rigid/math'
import { field as distanceTo } from '../shared/physics/rigid/shapes'

const folder = mkdtempSync(join(tmpdir(), 'kickoff-cad-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

function python(...args: string[]) {
  const run = Bun.spawnSync(['python3', ...args])
  return { code: run.exitCode, out: run.stdout.toString(), error: run.stderr.toString() }
}

function input(name: string, data: string | Buffer) {
  const path = join(folder, name)
  writeFileSync(path, data)
  return path
}

const cli = (path: string, ...args: string[]) => python('tools/kickoff/cad.py', path, ...args)

function convert(path: string, ...args: string[]) {
  const target = path + '.json'
  const result = cli(path, ...args, '-o', target)
  expect(result.code, result.error).toBe(0)
  const text = readFileSync(target, 'utf8')
  expect(text).not.toContain(folder)
  const data = readFieldPackage(JSON.parse(text))
  expect(checkField({ fixtures: data.fixtures, surfaces })).toEqual([])
  return data
}

type Triangle = Vec3[]
function box(dx: number, dy: number, dz: number, x = 0): Triangle[] {
  const points = Array.from({ length: 8 }, (_, i): Vec3 => [
    x + (i & 1 ? dx : 0),
    i & 2 ? dy : 0,
    i & 4 ? dz : 0,
  ])
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, c, d]) =>
    [
      [a, b, c],
      [a, c, d],
    ].map((face) => face.map((i) => points[i])),
  )
}

function ascii(name: string, triangles: Triangle[]) {
  const facets = triangles.map((face) =>
    [
      'facet normal 0 0 0',
      'outer loop',
      ...face.map((p) => 'vertex ' + p.join(' ')),
      'endloop',
      'endfacet',
    ].join('\n'),
  )
  return ['solid ' + name, ...facets, 'endsolid ' + name, ''].join('\n')
}

function binary(triangles: Triangle[]) {
  const out = Buffer.alloc(84 + 50 * triangles.length)
  out.write('solid misleading header')
  out.writeUInt32LE(triangles.length, 80)
  triangles.forEach((face, i) => {
    face.flat().forEach((n, j) => out.writeFloatLE(n, 84 + i * 50 + 12 + j * 4))
  })
  return out
}

// The sign catches a reflected frame or reversed STEP faces. Each group is
// indexed from the start of the common vertex array, even for repeated parts.
function volume(mesh: FieldMesh, group = 0) {
  const { start, count } = mesh.groups[group]
  const vertex = (i: number) => mesh.positions.slice(3 * mesh.indices[i], 3 * mesh.indices[i] + 3)
  let total = 0
  for (let i = start; i < start + count; i += 3) {
    const [x, y, z] = vertex(i)
    const [a, b, c] = vertex(i + 1)
    const [d, e, f] = vertex(i + 2)
    total += x * (b * f - c * e) + y * (c * d - a * f) + z * (a * e - b * d)
  }
  return total / 6
}

test('ASCII solids become named SI fixtures, material batches and a working practice field', async () => {
  const path = input(
    'private drawing.stl',
    ascii('Deck', box(2000, 1000, 200)) +
      ascii('C:\\private\\Panel', box(100, 1000, 500, 3000)) +
      ascii('Deck', box(2000, 1000, 200, 4000)) +
      ascii('Decal A', box(6000, 6000, 1)) +
      ascii('Screw', box(6, 6, 8)),
  )
  const args = [
    '--units',
    'mm',
    '--up',
    'z',
    '--offset',
    '1',
    '0',
    '2',
    '--min-span',
    '0.03',
    '--exclude',
    '*decal*',
    '--surface',
    'plywood',
    '--material',
    'panel=steel',
    '--material',
    'Panel=polycarbonate',
  ]
  const listing = cli(path, ...args, '--list')
  expect(listing.code, listing.error).toBe(0)
  expect(listing.out).toContain('cad-0002-panel')
  expect(listing.out).not.toMatch(/private|decal|screw/i)
  const field = convert(path, ...args, '--name', 'Practice', '--bounds', '0', '8', '0', '5')
  expect(field.name).toBe('Practice')
  expect(field.bounds).toEqual([0, 8, 0, 5])
  expect(JSON.stringify(field)).not.toContain('private')
  expect(field.fixtures.map((f) => f.id)).toEqual([
    'cad-0001-deck',
    'cad-0002-panel',
    'cad-0003-deck',
  ])
  expect(field.fixtures[0]).toMatchObject({
    at: [2, 0.1, 1.5],
    parts: [{ shape: { type: 'box', half: [1, 0.1, 0.5] }, surface: 'plywood' }],
  })
  expect(field.fixtures[1].parts[0].surface).toBe('polycarbonate')
  const mesh = field.mesh!
  expect(mesh.groups).toEqual([
    { start: 0, count: 72, surface: 'plywood' },
    { start: 72, count: 36, surface: 'polycarbonate' },
  ])
  expect(volume(mesh)).toBeCloseTo(0.8, 7)
  expect(volume(mesh, 1)).toBeCloseTo(0.05, 7)
  expect(mesh.positions.slice(0, 3)).toEqual([1, 0, 2])

  const { physics } = compileFieldPackage(field)
  await loadPhysics()
  const ball = {
    body: [{ shape: { type: 'ball', radius: 0.05 } as const }],
    mass: 0.2,
    inertia: [0.0002, 0.0002, 0.0002] as const,
    ...pieceMaterial('foam'),
  }
  const world = new RigidWorld({ ...physics, pieces: { ball } })
  try {
    const deck = world.add('ball', { position: [2, 0.7, 1.5] })
    const gap = world.add('ball', { position: [3.5, 0.7, 1.5] })
    world.advance(1.5)
    expect(world.get(deck)!.position[1]).toBeCloseTo(0.25, 2)
    expect(world.get(gap)!.position[1]).toBeCloseTo(0.05, 2)
  } finally {
    world.free()
  }
}, 15000)

test('moving solids own their mesh indices while fixed stock still batches by surface', async () => {
  const path = input(
    'gates.stl',
    ['Wall', 'Arm', 'Wall', 'Gate', 'Gate']
      .map((name, i) => ascii(name, box(1, 0.2, 0.5, i * 2)))
      .join(''),
  )
  const args = ['--units', 'm', '--moving', 'cad-0002-*', '--moving', 'gate']
  const field = convert(path, ...args)
  const ids = ['cad-0002-arm', 'cad-0004-gate', 'cad-0005-gate']
  expect(field.fixtures.filter((f) => f.moving).map((f) => f.id)).toEqual(ids)
  const mesh = field.mesh!
  expect(mesh.groups).toEqual([
    { start: 0, count: 72, surface: 'aluminum' },
    ...ids.map((fixture, i) => ({
      start: 72 + 36 * i,
      count: 36,
      surface: 'aluminum' as const,
      fixture,
    })),
  ])
  for (const group of mesh.groups.slice(1)) {
    const { start, count, fixture } = group
    const xs = mesh.indices.slice(start, start + count).map((i) => mesh.positions[i * 3])
    const center = field.fixtures.find((f) => f.id === fixture)!.at![0]
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([center - 0.5, center + 0.5])
  }
  expect(convert(path, ...args, '--no-mesh').fixtures).toEqual(field.fixtures)
  const missing = cli(path, ...args, '--exclude', 'Gate', '-o', path + '.json')
  expect(missing.code).not.toBe(0)
  expect(missing.error).toContain("--moving 'gate'")
  const articulated = readFieldPackage({
    ...field,
    joints: [{ id: ids[0], type: 'slide', axis: [1, 0, 0], mass: 2, min: -0.15, max: 0.15 }],
  })
  await loadPhysics()
  const { physics } = compileFieldPackage(articulated)
  const world = new RigidWorld({ ...physics, pieces: {} })
  try {
    for (let i = 0; i < world.rate / 2; i++) {
      world.joints.get(ids[0])!.push(4)
      world.step()
    }
    const pose = world.fixturePose(ids[0])
    expect(pose.position[0]).toBeCloseTo(2.65, 3)
    expect(() => world.move(field.fixtures[0].id, pose)).toThrow(/fixed/)
  } finally {
    world.free()
  }
}, 15000)

test('binary STL shells touching at one vertex stay distinct after yaw and inch conversion', () => {
  function wedge(x: number) {
    const points: Vec3[] = [
      [x, 0, 0],
      [x + 20, 0, 0],
      [x, 10, 0],
      [x, 0, 30],
    ]
    return [
      [0, 2, 1],
      [0, 1, 3],
      [0, 3, 2],
      [1, 2, 3],
    ].map((face) => face.map((i) => points[i]))
  }
  // A collapsed triangle from the exporter must not create a third obstacle.
  const line: Triangle = [
    [0, 0, 0],
    [10, 10, 10],
    [20, 20, 20],
  ]
  const path = input('shells.STL', binary([...wedge(0), ...wedge(20), line]))
  const args = [
    '--units',
    'in',
    '--up',
    'y',
    '--yaw',
    '90',
    '--offset',
    '1',
    '2',
    '3',
    '--collider',
    'cad-0002-*=box',
    '--material',
    'cad-0002-*=foamBall',
  ]
  const field = convert(path, ...args)
  expect(field.fixtures).toHaveLength(2)
  expect(field.bounds).toEqual([0.119, 1.119, 3, 4.016])
  expect(field.fixtures[0].at).toEqual([0.619, 2.127, 3.254])
  const shape = field.fixtures[0].parts[0].shape
  expect(shape.type).toBe('hull')
  if (shape.type === 'hull') {
    expect(shape.points).toHaveLength(4)
    expect(shape.points).toContainEqual([0.381, -0.127, -0.254])
  }
  expect(field.fixtures[1].parts[0]).toEqual({
    surface: 'foamBall',
    shape: { type: 'box', half: [0.381, 0.127, 0.254] },
  })
  expect(volume(field.mesh!)).toBeCloseTo((20 * 10 * 30 * 0.0254 ** 3) / 6, 9)
  const one = convert(path, ...args, '--include', 'cad-0002-stl', '--no-mesh')
  expect(one.mesh).toBeUndefined()
  expect(one.fixtures).toEqual([field.fixtures[1]])
})

test('flat sheets and solids over the hull budget use enclosing boxes', () => {
  const ring = Array.from({ length: 65 }, (_, i): Vec3 => [
    0,
    Math.cos((i * 2 * Math.PI) / 65),
    Math.sin((i * 2 * Math.PI) / 65),
  ])
  const cone: Triangle[] = ring.map((p, i) => [[2, 0, 0], p, ring[(i + 1) % ring.length]])
  const flat: Triangle[] = [
    [
      [0, 0, 0],
      [0, 2, 0],
      [0, 2, 3],
    ],
  ]
  const path = input('detail.stl', ascii('Plate', flat) + ascii('Cone', cone))
  const field = convert(path, '--units', 'm', '--up', 'x')
  expect(field.fixtures[0].parts[0].shape).toEqual({ type: 'box', half: [1, 0.0001, 1.5] })
  expect(field.fixtures[1].parts[0].shape.type).toBe('box')
  const list = cli(path, '--units', 'm', '--max-faces', '20', '--material', 'Cone=steel', '--list')
  expect(list.code, list.error).toBe(0)
  expect(list.out).toContain('cad-0001-plate')
  expect(list.out).not.toContain('cad-0002-cone')
  expect(list.error).toContain("No selected solid matches override 'Cone'")
  const forced = cli(path, '--units', 'm', '--collider', 'Cone=hull', '-o', path + '.json')
  expect(forced.code).not.toBe(0)
  expect(forced.error).toContain('cad-0002-cone')
  expect(readFieldPackage(JSON.parse(readFileSync(path + '.json', 'utf8')))).toEqual(field)
})

test('bad dimensions, malformed exports, unknown materials and empty filters are actionable', () => {
  const path = input('valid.stl', ascii('wall', box(2, 1, 1)))
  const invalid = [
    [path, '--units is required'],
    [path, 'finite', '--units', 'm', '--offset', 'nan', '0', '0'],
    [path, '--up', '--units', 'm', '--up', 'xy'],
    [path, 'profile needs STEP', '--units', 'm', '--collider', 'wall=profile'],
    [path, '--max-faces must be positive', '--units', 'm', '--max-faces', '0'],
    [path, 'Bounds', '--units', 'm', '--bounds', '0', '1', '2', '2'],
    [path, '±100', '--units', 'm', '--offset', '101', '0', '0'],
    [path, 'No solids', '--units', 'm', '--exclude', '*'],
    [path, 'PATTERN=VALUE', '--units', 'm', '--material', 'wall=unknown'],
    [input('invalid.stl', 'solid wall\nfacet normal 0 0 0\n'), 'Truncated', '--units', 'm'],
    [input('cut.stl', binary(box(2, 1, 1)).subarray(0, -2)), 'triangle count', '--units', 'm'],
    [
      input(
        'bad.stl',
        binary([
          [
            [1, 2, 3],
            [1, 3, 4],
            [1, 4, NaN],
          ],
        ]),
      ),
      'Non-finite',
      '--units',
      'm',
    ],
    [input('bogus.step', 'not STEP'), 'omitted for STEP', '--units', 'mm'],
  ]
  for (const [source, expected, ...args] of invalid) {
    const r = cli(source, ...args, '-o', source + '.json')
    expect(r.code).not.toBe(0)
    expect(r.error).toContain(expected)
    expect(r.error).not.toContain('Traceback')
  }
}, 15000)

// Generate real, named inch-unit STEP files. Open Cascade stays optional.
function assembly(name: string, components: string) {
  const path = join(folder, name + '.stp')
  const write = python(
    '-c',
    `
from math import radians, pi
import sys
from OCP.BRep import BRep_Builder
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder, BRepPrimAPI_MakeSphere
from OCP.IFSelect import IFSelect_RetDone
from OCP.Interface import Interface_Static
from OCP.gp import gp_Ax1, gp_Ax2, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TCollection import TCollection_ExtendedString as Text
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS_Compound
from OCP.XCAFDoc import XCAFDoc_DocumentTool

doc = TDocStd_Document(Text("assembly"))
tools = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())

def named(label, name):
    TDataStd_Name.Set_s(label, Text(name))
    return label

def place(parent, child, name, x, y, z, angle=0, axis=(0,0,1)):
    t = gp_Trsf()
    t.SetRotation(gp_Ax1(gp_Pnt(), gp_Dir(*axis)), radians(angle))
    t.SetTranslationPart(gp_Vec(x,y,z))
    named(tools.AddComponent(parent, child, TopLoc_Location(t)), name)

field = named(tools.NewShape(), "Demo field")
${components}
tools.UpdateAssemblies()
writer = STEPCAFControl_Writer()
writer.SetNameMode(True)
assert Interface_Static.SetCVal_s("write.step.unit", "INCH")
assert writer.Transfer(doc, STEPControl_AsIs)
assert writer.Write(sys.argv[1]) == IFSelect_RetDone
`,
    path,
  )
  expect(write.code, write.error).toBe(0)
  expect(readFileSync(path, 'utf8')).toContain("CONVERSION_BASED_UNIT('INCH'")
  return path
}

const stepTest = test.skipIf(process.env.KICKOFF_STEP !== '1')

stepTest(
  'STEP auto preserves axis-aligned and rotated portals without splitting convex stock',
  () => {
    const path = assembly(
      'arch',
      `
blank = BRepPrimAPI_MakeBox(40,240,200).Shape()
cut = BRepPrimAPI_MakeBox(gp_Pnt(-1,40,-1),42,160,161).Shape()
arch = named(tools.AddShape(BRepAlgoAPI_Cut(blank,cut).Shape(),False), "Arch")
bar = named(tools.AddShape(blank,False), "Bar")
place(field, arch, "Entry", 0,0,0)
place(field, arch, "Exit", 1000,0,0,27)
place(field, bar, "Fixed", 2000,0,0)
place(field, bar, "Turned", 3000,0,0,27)
`,
    )
    const target = path + '.json'
    const auto = cli(path, '--no-mesh', '-o', target)
    expect(auto.code, auto.error).toBe(0)
    const field = readFieldPackage(JSON.parse(readFileSync(target, 'utf8')))
    expect(field.fixtures.map((f) => f.parts.length)).toEqual([3, 3, 1, 1])
    expect(field.fixtures.slice(2).map((f) => f.parts[0].shape.type)).toEqual(['box', 'hull'])
    const explicit = convert(path, '--collider', 'Arch=profile', '--no-mesh')
    expect(field.fixtures).toEqual(explicit.fixtures)
    const filled = convert(path, '--collider', 'Arch=box', '--no-mesh')
    expect(filled.fixtures.map((f) => f.parts.length)).toEqual([1, 1, 1, 1])
  },
  30000,
)

stepTest(
  'STEP auto stops on a blind pocket and keeps the previous export until filling it is explicit',
  () => {
    const path = assembly(
      'pocket',
      `
blank = BRepPrimAPI_MakeBox(40,240,200).Shape()
pocket = BRepPrimAPI_MakeBox(gp_Pnt(-1,40,20),31,160,160).Shape()
panel = named(tools.AddShape(BRepAlgoAPI_Cut(blank,pocket).Shape(),False), "Panel")
place(field, panel, "Blind pocket", 0,0,0)
`,
    )
    const target = path + '.json'
    const previous = convert(path, '--collider', 'Panel=box', '--no-mesh')
    expect(previous.fixtures[0].parts.map((p) => p.shape.type)).toEqual(['box'])
    const saved = readFileSync(target, 'utf8')
    const failure = cli(path, '--no-mesh', '-o', target)
    expect(failure.code).not.toBe(0)
    expect(failure.error).toContain(previous.fixtures[0].id)
    expect(failure.error).toContain('Split the stock in CAD')
    expect(failure.error).toContain('=box')
    expect(readFileSync(target, 'utf8')).toBe(saved)
  },
  30_000,
)

function closePoint(actual: Vec3, expected: Vec3) {
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 7))
}

stepTest(
  'STEP reports which repeated stock exhausts the contact budget and preserves prior output',
  () => {
    const path = assembly(
      'fasteners',
      `
wall = named(tools.AddShape(BRepPrimAPI_MakeBox(1000, 10, 500).Shape()), "Wall")
place(field, wall, "Window", 0,0,0)
ring = BRepAlgoAPI_Cut(BRepPrimAPI_MakeCylinder(10,2).Shape(),
                       BRepPrimAPI_MakeCylinder(5,2).Shape()).Shape()
washer = named(tools.AddShape(ring,False), "Washer")
for i in range(342):
    place(field, washer, "Fastener", 25*(i%40), 25*(1+i//40), 0)
`,
    )
    const previous = convert(path, '--no-mesh', '--min-span', '0.1')
    expect(previous.fixtures.map((f) => f.id)).toEqual(['cad-0001-wall'])
    const failure = cli(path, '--no-mesh', '-o', path + '.json')
    expect(failure.code).not.toBe(0)
    expect(failure.error).toContain('Over 8192 collision parts at cad-0343-washer')
    expect(failure.error).toContain("'Washer' (8208)")
    expect(failure.error).toContain('--no-mesh does not reduce collision parts')
    expect(readFieldPackage(JSON.parse(readFileSync(path + '.json', 'utf8')))).toEqual(previous)
  },
  90000,
)

stepTest(
  'STEP round stock follows signed occurrence axes and a ball clears only the open bore',
  async () => {
    const path = assembly(
      'stock',
      `
station = named(tools.NewShape(), "Station")
shaft = named(tools.AddShape(BRepPrimAPI_MakeCylinder(30,600).Shape()), "Shaft")
# Two hemispheres on the same sphere, with a seam at the equator.
centre = gp_Pnt(100,0,0)
stop = BRepAlgoAPI_Fuse(BRepPrimAPI_MakeSphere(centre,80,-pi/2,0).Shape(),
                        BRepPrimAPI_MakeSphere(centre,80,0,pi/2).Shape()).Shape()
ball = named(tools.AddShape(stop,False), "Stop")
# Cut from beyond the other end to give the bore an opposite axis and a different origin.
back = gp_Ax2(gp_Pnt(0,0,350), gp_Dir(0,0,-1))
wall = BRepAlgoAPI_Cut(BRepPrimAPI_MakeCylinder(115,300).Shape(),
                       BRepPrimAPI_MakeCylinder(back,100,400).Shape()).Shape()
sleeve = named(tools.AddShape(wall,False), "Sleeve")
place(station, shaft, "Tilted", 1000,500,700,-135,(0,1,0))
place(station, sleeve, "Chute", -150,0,0,90,(0,1,0))
place(field, station, "North", 0,0,1000,90)
place(field, shaft, "Inverted", -2000,0,600,180,(1,0,0))
place(field, ball, "End", 2500,0,300)
# A 0.25 mm wall over 2.5 m must still build in the single-precision solver.
thin = BRepAlgoAPI_Cut(BRepPrimAPI_MakeCylinder(5,2500).Shape(),
                       BRepPrimAPI_MakeCylinder(4.75,2500).Shape()).Shape()
place(field, named(tools.AddShape(thin,False),"Thin"), "Pipe", 3000,0,0)
`,
    )
    const args = [
      '--yaw',
      '30',
      '--offset',
      '1',
      '0.5',
      '2',
      '--bounds',
      '-4',
      '6',
      '-4',
      '6',
      '--moving',
      'Chute',
      '--material',
      'Sleeve=steel',
    ]
    const field = convert(path, ...args)
    const [tilted, tube, inverted, stop, thin] = field.fixtures
    expect(field.fixtures.map((f) => f.id)).toEqual([
      'cad-0001-shaft',
      'cad-0002-sleeve',
      'cad-0003-shaft',
      'cad-0004-stop',
      'cad-0005-thin',
    ])
    const c = Math.cos(Math.PI / 6),
      s = Math.SQRT1_2
    const direction: Vec3 = [-s / 2, -s, c * s]
    const base: Vec3 = [1.5 - c / 2, 2.2, 1.75 - c]
    closePoint(tilted.at!, add(base, direction, 0.3))
    closePoint(rotate(tilted.parts[0].rotation!, [0, 1, 0]), direction)
    closePoint(rotate(inverted.parts[0].rotation!, [0, 1, 0]), [0, -1, 0])
    closePoint(inverted.at!, [1 - 2 * c, 0.8, 1])
    for (const f of [tilted, inverted]) {
      expect(f.parts[0].shape).toEqual({ type: 'cylinder', radius: 0.03, halfHeight: 0.3 })
    }
    closePoint(stop.at!, [1 + 2.6 * c, 0.8, 3.3])
    expect(stop.parts[0].shape).toEqual({ type: 'ball', radius: 0.08 })
    expect(thin.parts).toHaveLength(24)
    const wall = thin.parts[0].shape
    if (wall.type !== 'box') throw new Error('Expected a thin tube panel')
    closePoint(wall.half, [0.000125, 1.25, 0.005 * Math.tan(Math.PI / 24)])
    const axis: Vec3 = [0.5, 0, -c]
    closePoint(tube.at!, [1, 1.5, 2])
    expect(tube.moving).toBeTrue()
    expect(tube.parts).toHaveLength(24)
    for (const part of tube.parts) {
      expect(part.surface).toBe('steel')
      closePoint(rotate(part.rotation!, [0, 1, 0]), axis)
      expect(part.shape.type).toBe('box')
      if (part.shape.type === 'box') {
        const [thickness, length, width] = part.shape.half
        expect(length).toBeCloseTo(0.15, 8)
        expect(Math.hypot(...part.at!) - thickness).toBeCloseTo(0.1, 8)
        expect(Math.hypot(...part.at!) + thickness).toBeCloseTo(0.115, 8)
        expect(width).toBeCloseTo(0.115 * Math.tan(Math.PI / 24), 8)
      }
    }
    const groups = field.mesh!.groups
    expect(groups.filter((g) => g.fixture)).toMatchObject([{ fixture: tube.id, surface: 'steel' }])
    const tubeVolume = volume(
      field.mesh!,
      groups.findIndex((g) => g.fixture === tube.id),
    )
    expect(tubeVolume).toBeCloseTo(Math.PI * (0.115 ** 2 - 0.1 ** 2) * 0.3, 3)
    expect(convert(path, ...args, '--no-mesh').fixtures).toEqual(field.fixtures)
    const forced = convert(path, ...args, '--shape', 'box', '--collider', 'End=auto', '--no-mesh')
    expect(forced.fixtures.map((f) => f.parts[0].shape.type)).toEqual([
      'box',
      'box',
      'box',
      'ball',
      'box',
    ])

    const { physics } = compileFieldPackage(field)
    await loadPhysics()
    const ball = {
      body: [{ shape: { type: 'ball', radius: 0.04 } as const }],
      mass: 0.1,
      inertia: [0.000064, 0.000064, 0.000064] as const,
      ...pieceMaterial('foam'),
    }
    for (const [rate, offset] of [
      [120, 0.04],
      [240, 0.05],
    ]) {
      const world = new RigidWorld({ ...physics, pieces: { ball }, rate })
      try {
        // Same flight, two lanes. At 4 m/s the ball travels 0.5 m in 0.125 s.
        // The smaller timestep also tests a tighter pass at the leading edge.
        const launch = (across: number) =>
          world.add('ball', {
            position: add(add(tube.at!, axis, -0.25), [c, 0, 0.5], across),
            velocity: add([0, 0.61, 0], axis, 4),
          })
        const clear = launch(offset),
          rim = launch(-0.108)
        let impact = 0
        for (let i = 0; i < world.rate / 8; i++) {
          world.step()
          expect(world.contacts(clear)).toHaveLength(0)
          for (const { other, force } of world.contacts(rim))
            if (other.type === 'fixture' && other.id === tube.id) impact = Math.max(impact, force)
        }
        const travel = (id: number) => dot(add(world.get(id)!.position, tube.at!, -1), axis)
        expect(travel(clear)).toBeCloseTo(0.25, 4)
        expect(impact).toBeGreaterThan(0)
        expect(travel(rim)).toBeLessThan(-0.15)
      } finally {
        world.free()
      }
    }
  },
  90000,
)

stepTest(
  'STEP auto skips trimmed and eccentric stock with explicit overrides and stable IDs',
  () => {
    const path = assembly(
      'cuts',
      `
post = BRepPrimAPI_MakeCylinder(80,300).Shape()
off = gp_Ax2(gp_Pnt(5,0,0), gp_Dir(0,0,1))
for i, (label, shape) in enumerate([
    ("Eccentric", BRepAlgoAPI_Cut(post, BRepPrimAPI_MakeCylinder(off,60,300).Shape()).Shape()),
    ("Blind", BRepAlgoAPI_Cut(post, BRepPrimAPI_MakeCylinder(60,250).Shape()).Shape()),
    ("Partial", BRepPrimAPI_MakeCylinder(80,300,pi).Shape()),
    ("Dome", BRepPrimAPI_MakeSphere(80,0,pi/2).Shape()),
    ("Hollow", BRepAlgoAPI_Cut(BRepPrimAPI_MakeSphere(80).Shape(), BRepPrimAPI_MakeSphere(70).Shape()).Shape()),
    ("Beam", BRepPrimAPI_MakeBox(200,200,200).Shape()),
]):
    part = named(tools.AddShape(shape,False), label)
    place(field, part, label, 500*i,0,0)
`,
    )
    const target = path + '.json'
    const result = cli(path, '-o', target)
    expect(result.code, result.error).toBe(0)
    for (const key of [
      '0001-eccentric',
      '0002-blind',
      '0003-partial',
      '0004-dome',
      '0005-hollow',
    ]) {
      expect(result.error).toContain(`Skipping cad-${key}`)
      expect(result.error).toContain(`--collider 'cad-${key}=box'`)
    }
    const data = readFieldPackage(JSON.parse(readFileSync(target, 'utf8')))
    expect(data.fixtures.map((f) => f.id)).toEqual(['cad-0006-beam'])
    expect(data.bounds).toEqual([2.1, 3.1, -0.6, 0.4])
    expect(data.mesh!.indices).toHaveLength(36)
    for (const args of [
      ['--include', 'Dome'],
      ['--moving', 'Blind'],
      ['--shape', 'hull'],
    ]) {
      const failed = cli(path, ...args, '-o', target)
      expect(failed.code).not.toBe(0)
      expect(failed.error).not.toContain('Traceback')
      expect(readFieldPackage(JSON.parse(readFileSync(target, 'utf8')))).toEqual(data)
    }
    const override = convert(path, '--collider', 'Eccentric=box', '--no-mesh')
    expect(override.fixtures.map((f) => f.id)).toEqual(['cad-0001-eccentric', 'cad-0006-beam'])
    expect(override.fixtures[0].parts[0].shape).toEqual({ type: 'box', half: [0.08, 0.15, 0.08] })
  },
  90000,
)

stepTest(
  'STEP transfers nested repeated parts, units and curved bounds',
  () => {
    const path = assembly(
      'practice',
      `
station = named(tools.NewShape(), "Station")
beam = named(tools.AddShape(BRepPrimAPI_MakeBox(2000,500,100).Shape()), "Beam")
post = named(tools.AddShape(BRepPrimAPI_MakeCylinder(75,600).Shape()), "Post")
builder, pair = BRep_Builder(), TopoDS_Compound()
builder.MakeCompound(pair)
for x in (0, 25):
    builder.Add(pair, BRepPrimAPI_MakeBox(gp_Pnt(x,0,0), 6,8,10).Shape())
bolt = named(tools.AddShape(pair, False), "Screw")
place(station, beam, "Rail", 100,200,300)
place(field, station, "North", 2500,1200,40,90)
place(field, station, "South", 4000,1000,0,30)
place(field, post, "Vertical", 5400,4300,0)
place(field, bolt, "Decor", 100,100,300)
`,
    )
    const args = ['--offset', '0', '0', '6', '--min-span', '0.02', '--material', 'Post=steel']
    const listing = cli(path, ...args, '--list')
    expect(listing.code, listing.error).toBe(0)
    expect(listing.out).toContain('Demo field / South / Station / Rail / Beam')
    expect(listing.out).not.toContain('Screw')
    expect(listing.error).toContain('3 of 5 solids selected')
    const field = convert(path, ...args)
    const [north, south, post] = field.fixtures
    expect(field.fixtures).toHaveLength(3)
    expect(north).toMatchObject({
      at: [2.05, 0.39, 3.7],
      parts: [{ shape: { type: 'box', half: [0.25, 0.05, 1] } }],
    })
    expect(south.at![0]).toBeCloseTo(4 + 1.1 * Math.cos(Math.PI / 6) - 0.45 * 0.5, 8)
    expect(south.at![1]).toBeCloseTo(0.35, 8)
    expect(south.at![2]).toBeCloseTo(5 - 1.1 * 0.5 - 0.45 * Math.cos(Math.PI / 6), 8)
    expect(south.parts[0].shape.type).toBe('hull')
    expect(post).toMatchObject({
      at: [5.4, 0.3, 1.7],
      parts: [{ surface: 'steel', shape: { type: 'cylinder', radius: 0.075, halfHeight: 0.3 } }],
    })
    const mesh = field.mesh!
    expect(mesh.groups[0]).toEqual({ start: 0, count: 72, surface: 'aluminum' })
    expect(volume(mesh)).toBeCloseTo(2 * 2 * 0.5 * 0.1, 7)
    expect(volume(mesh, 1)).toBeCloseTo(Math.PI * 0.075 ** 2 * 0.6, 3)
    const hull = south.parts[0].shape
    if (hull.type === 'hull')
      for (const point of hull.points) {
        expect(
          mesh.indices
            .slice(36, 72)
            .some((index) =>
              point.every(
                (v, k) => Math.abs(south.at![k] + v - mesh.positions[index * 3 + k]) < 1e-8,
              ),
            ),
        ).toBeTrue()
      }
    const moving = convert(path, ...args, '--include', 'Station', '--moving', 'South')
    expect(moving.fixtures).toEqual([north, { ...south, moving: true }])
    expect(moving.mesh!.groups).toEqual([
      { start: 0, count: 36, surface: 'aluminum' },
      { start: 36, count: 36, surface: 'aluminum', fixture: south.id },
    ])
  },
  90000,
)

stepTest(
  'opt-in STEP drill tolerance keeps rotated guards and cross-drilled bores open',
  () => {
    const path = assembly(
      'drilled-stock',
      `
def cut(shape, origin, axis, radius, length):
    tool = BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(*origin), gp_Dir(*axis)),radius,length)
    return BRepAlgoAPI_Cut(shape,tool.Shape()).Shape()

def add(shape, name, x, angle=0):
    place(field, named(tools.AddShape(shape,False),name), name, x,0,0,angle)

plate = BRepPrimAPI_MakeBox(1200,12,500).Shape()
add(cut(plate,(300,-10,120),(0,1,0),4,40), "Guard", -2000, 30)
add(cut(plate,(300,-10,120),(0,1,0),100,40), "Large opening", 0)
tube = cut(BRepPrimAPI_MakeCylinder(115,600).Shape(),(0,0,-10),(0,0,1),100,620)
add(cut(tube,(-150,0,200),(1,0,0),4,300), "Post", 2000)
add(cut(plate,(300,-10,120),(0,1,0),4,15), "Blind", 3000)
add(BRepPrimAPI_MakeBox(100,100,100).Shape(), "Control", 5000)
`,
    )
    const plain = convert(path)
    expect(plain.fixtures.map((f) => f.id)).toEqual(['cad-0005-control'])
    expect(convert(path, '--ignore-drills-mm', '7').fixtures).toEqual(plain.fixtures)
    const args = ['--ignore-drills-mm', '8', '--moving', 'Guard', '--material', 'Post=steel']
    const data = convert(path, ...args)
    expect(data.fixtures.map((f) => f.id)).toEqual([
      'cad-0001-guard',
      'cad-0003-post',
      'cad-0005-control',
    ])
    const [guard, post] = data.fixtures
    const shape = guard.parts[0].shape
    if (shape.type !== 'hull') throw new Error('Expected a rotated guard')
    expect(shape.points).toHaveLength(8)
    expect(post.parts).toHaveLength(24)
    for (const p of post.parts) {
      expect(p.surface).toBe('steel')
      if (p.shape.type !== 'box') throw new Error('Expected a panel')
      expect(Math.hypot(...p.at!) - p.shape.half[0]).toBeCloseTo(0.1, 8)
    }
    // The drawing still includes the actual hole.
    const group = data.mesh!.groups.findIndex((g) => g.fixture === guard.id)
    expect(volume(data.mesh!, group)).toBeLessThan(1.2 * 0.012 * 0.5 - 5e-7)
    expect(convert(path, ...args, '--no-mesh').fixtures).toEqual(data.fixtures)
    expect(cli(path, '--ignore-drills-mm', '0', '--list').code).not.toBe(0)
  },
  90000,
)

stepTest(
  'repeated STEP stock preserves nested translation, rotated bounds and independent solids',
  () => {
    const path = assembly(
      'repeated-rails',
      `
bay = named(tools.NewShape(), "Bay")
rail = named(tools.AddShape(BRepPrimAPI_MakeBox(1200, 40, 120).Shape()), "Rail")
other = named(tools.AddShape(BRepPrimAPI_MakeBox(240, 20, 80).Shape()), "Rail")
place(bay, rail, "Low", 0, 0, 0)
place(bay, rail, "High", 0, 0, 900)
place(bay, other, "Spacer", 0, 100, 0)
place(field, bay, "North", 500, 1200, 0)
place(field, bay, "South", -3500, -600, 200)
place(field, bay, "West", -900, -1200, 100, 90)
`,
    )
    const field = convert(path, '--offset', '1', '0.25', '2', '--no-mesh')
    const expected = [
      [2.1, 0.31, 0.78],
      [2.1, 1.21, 0.78],
      [1.62, 0.29, 0.69],
      [-1.9, 0.51, 2.58],
      [-1.9, 1.41, 2.58],
      [-2.38, 0.49, 2.49],
      [0.08, 0.41, 2.6],
      [0.08, 1.31, 2.6],
      [-0.01, 0.39, 3.08],
    ] as const
    expect(field.fixtures).toHaveLength(expected.length)
    for (const [i, fixture] of field.fixtures.entries()) {
      closePoint(fixture.at!, expected[i])
      const { shape } = fixture.parts[0]
      if (shape.type !== 'box') throw new Error('Expected orthogonal stock')
      const [a, b, c] = i % 3 === 2 ? [0.12, 0.04, 0.01] : [0.6, 0.06, 0.02]
      closePoint(shape.half, i < 6 ? [a, b, c] : [c, b, a])
    }
  },
  15000,
)

stepTest(
  'STEP profiles keep rounded and concave openings clear and reject nonuniform walls',
  async () => {
    const path = assembly(
      'profiles',
      `
from OCP.BRepAdaptor import BRepAdaptor_Curve
from OCP.BRepFilletAPI import BRepFilletAPI_MakeFillet
from OCP.BRepPrimAPI import BRepPrimAPI_MakeCone
from OCP.TopAbs import TopAbs_EDGE
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS

def rounded(x,y,z,r):
    raw=BRepPrimAPI_MakeBox(gp_Pnt(-x/2,-y/2,-z/2),x,y,z).Shape()
    fillet=BRepFilletAPI_MakeFillet(raw)
    edges=TopExp_Explorer(raw,TopAbs_EDGE)
    while edges.More():
        edge=TopoDS.Edge_s(edges.Current())
        if abs(BRepAdaptor_Curve(edge).Line().Direction().Z())>.99:
            fillet.Add(r,edge)
        edges.Next()
    return fillet.Shape()

def put(name,shape,x):
    part=named(tools.AddShape(shape,False),name)
    place(field,part,name,x,1000,0)

def cut(a,b):
    return BRepAlgoAPI_Cut(a,b).Shape()

plate=rounded(1200,1000,12,10)
put("Deck",plate,-2000)
window=cut(plate,rounded(600,440,40,100))
# One countersunk through drill measures 6 mm on the back and 12 mm on the front.
hole=gp_Ax2(gp_Pnt(450,300,-20),gp_Dir(0,0,1))
sink=gp_Ax2(gp_Pnt(450,300,2),gp_Dir(0,0,1))
window=cut(cut(window,BRepPrimAPI_MakeCylinder(hole,3,40).Shape()),
           BRepPrimAPI_MakeCone(sink,2,9,7).Shape())
put("Window",window,0)
plain=BRepPrimAPI_MakeBox(gp_Pnt(-600,-500,-6),1200,1000,12).Shape()
put("Gate",cut(plain,BRepPrimAPI_MakeBox(gp_Pnt(-450,-550,-20),900,900,40).Shape()),2000)
put("Blind",cut(plain,BRepPrimAPI_MakeCylinder(5,20).Shape()),4000)
put("Bore",cut(plain,BRepPrimAPI_MakeCylinder(hole,75,40).Shape()),6000)
# Valid solid, but the two circumscribed polygons would remove the thin web.
from math import sin,cos
web=plain
for t in (0,80.05):
    axis=gp_Ax2(gp_Pnt(t*cos(pi/32),t*sin(pi/32),-20),gp_Dir(0,0,1))
    web=cut(web,BRepPrimAPI_MakeCylinder(axis,40,40).Shape())
put("Web",web,8000)
`,
    )
    const args = [
      '--up',
      'y',
      '--yaw',
      '30',
      '--bounds',
      '-5',
      '10',
      '-4',
      '6',
      '--include',
      'Deck',
      '--include',
      'Window',
      '--include',
      'Gate',
      '--include',
      'Bore',
      '--collider',
      '*=profile',
      '--ignore-drills-mm',
      '12',
      '--moving',
      'Window',
      '--material',
      'Window=hdpe',
    ]
    const data = convert(path, ...args)
    expect(data.fixtures.map((f) => f.id)).toEqual([
      'cad-0001-deck',
      'cad-0002-window',
      'cad-0003-gate',
      'cad-0005-bore',
    ])
    const [deck, window, gate, bore] = data.fixtures
    expect(deck.parts).toHaveLength(1)
    expect(deck.parts[0].shape.type).toBe('hull')
    expect(gate.parts).toHaveLength(3)
    expect(window.parts.every((p) => p.surface === 'hdpe')).toBeTrue()
    expect(data.mesh!.groups.filter((g) => g.fixture)).toMatchObject([
      { fixture: window.id, surface: 'hdpe' },
    ])
    expect(convert(path, ...args, '--no-mesh').fixtures).toEqual(data.fixtures)

    const c = Math.sqrt(3) / 2
    const across: Vec3 = [c, 0, 0.5],
      axis: Vec3 = [-0.5, 0, c]
    // The lower right corner is a 100 mm arc. Check that no chord intrudes
    // into the aperture and no tangent widens it by more than 0.2 mm.
    const slabs = window.parts.map((part) => {
      const distance = distanceTo(part.shape)
      const sample = { x: 0, y: 0, z: 0, d: 0, part: 0 }
      return (p: Vec3) => {
        distance(...rotate(conjugate(part.rotation!), add(p, part.at!, -1)), sample)
        return sample.d <= 1e-8
      }
    })
    for (let degrees = 0; degrees <= 90; degrees++) {
      const angle = (degrees * Math.PI) / 180
      const hit = (r: number) =>
        slabs.some((inside) =>
          inside(add([0, -0.12 - r * Math.sin(angle), 0], across, 0.2 + r * Math.cos(angle))),
        )
      expect(hit(0.099999)).toBeFalse()
      expect(hit(0.100201)).toBeTrue()
    }
    const { physics } = compileFieldPackage(data)
    await loadPhysics()
    const ball = {
      body: [{ shape: { type: 'ball', radius: 0.005 } as const }],
      mass: 0.01,
      inertia: [1e-7, 1e-7, 1e-7] as const,
      ...pieceMaterial('foam'),
    }
    for (const rate of [120, 240]) {
      const world = new RigidWorld({ ...physics, rate, pieces: { ball } })
      try {
        const launch = (fixture: typeof deck, x: number, y: number) =>
          world.add('ball', {
            position: add(add(add(fixture.at!, across, x), [0, 1, 0], y), axis, -0.07),
            velocity: add([0, 0.17, 0], axis, 2),
          })
        const probes = [
          launch(window, 0, 0),
          launch(window, 0.44, 0),
          launch(window, 0.285, 0.205),
          launch(window, 0.254, 0.174),
          launch(gate, 0, 0),
          launch(gate, 0.5, 0),
          launch(bore, 0.45, 0.3),
          launch(bore, 0.35, 0.3),
          launch(deck, 0, 0),
        ]
        const hits = probes.map(() => false)
        for (let i = 0; i < rate / 12; i++) {
          world.step()
          probes.forEach((id, j) => {
            if (world.contacts(id).some((c) => c.force > 0 && c.other.type === 'fixture'))
              hits[j] = true
          })
        }
        expect(hits).toEqual([false, true, true, false, false, true, false, true, true])
      } finally {
        world.free()
      }
    }
    const target = path + '.json'
    const previous = readFileSync(target, 'utf8')
    for (const [label, limit, reason] of [
      ['Blind', '12', 'opposite flat ends'],
      ['Window', '11.9', 'countersink'],
      ['Bore', '150', 'volume'],
      ['Web', '12', 'separate boundaries'],
    ]) {
      const result = cli(
        path,
        '--include',
        label,
        '--shape',
        'profile',
        '--ignore-drills-mm',
        limit,
        '-o',
        target,
      )
      expect(result.code).not.toBe(0)
      expect(result.error).toContain(reason)
      expect(result.error).not.toContain('Traceback')
      expect(readFileSync(target, 'utf8')).toBe(previous)
    }
  },
  90000,
)
