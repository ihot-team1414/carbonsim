import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import * as T from 'three'
import {
  emptyField,
  RigidWorld,
  Track,
  turn,
  type Pose,
  type Shape,
  type TrackedRobot,
} from '../shared/physics/rigid'
import { compose, identity } from '../shared/physics/rigid/math'
import { Mechanism } from '../shared/physics/rigid/mechanism'
import { field, type Surface } from '../shared/physics/rigid/shapes'
import { checkRobot, type RobotSpec, type Roller } from '../shared/robot'
import {
  buildRobot,
  createRobotView,
  decodeAssembly,
  geometryOf,
  loadRobot,
  outlineOf,
  robotModel,
  robotOutline,
  robotShapes,
} from '../shared/view'
import { createFrcMaterials } from '../shared/view/frcMaterials'
import { matchRobot } from '../shared/view/gameRobot'
import { clothPrint } from '../shared/view/traffic'
import { checkMesh, loadFiles, releaseRobotFile } from '../src/bench/renderer/loadRobot'
import { loadRobotView } from '../src/bench/renderer/robotView'
import { disposeOutlines, solidsOutline } from '../src/bench/renderer/shapes'
import { robots } from '../src/bench/robots'
import { describe, restore } from '../src/bench/setup'

const shaft: Roller = {
  id: 'near',
  link: 'wrist',
  at: [0.14, 0.03, -0.1],
  rotation: turn([1, 0, 0], 0.71),
  axis: [0.6, 0.8, 0],
  inward: -1,
  radius: 0.034,
  width: 0.029,
  wheels: [-0.105, -0.025, 0.086],
  speed: 3,
  stiffness: 1200,
  friction: 0.8,
}
const slide = {
  type: 'prismatic',
  axis: [0, 1, 0],
  min: 0,
  max: 2,
  rate: 2,
  acceleration: 4,
} as const
const plate = { type: 'box', half: [0.16, 0.02, 0.03], round: 0.008 } as const
const design: RobotSpec = {
  id: 'cascade',
  name: 'Test lift',
  team: 415,
  credit: { url: '', terms: '' },
  half: 0.36,
  halfLength: 0.45,
  mass: 53,
  joints: [
    { ...slide, id: 'stage', origin: [-0.07, 0.21, -0.025] },
    {
      ...slide,
      id: 'carriage',
      parent: 'stage',
      origin: [0.02, 0.07, 0],
      follows: { joint: 'stage', ratio: 0.8, offset: 0.05 },
    },
    {
      ...slide,
      type: 'revolute',
      id: 'elbow',
      parent: 'carriage',
      origin: [0, 0.15, 0],
      axis: [0, 0, 1],
    },
    {
      ...slide,
      type: 'revolute',
      id: 'wrist',
      parent: 'elbow',
      origin: [0.56, 0, 0.1],
      axis: [0, 0.6, 0.8],
      min: -2,
      follows: { joint: 'elbow', ratio: -0.6, offset: 0.25 },
    },
  ],
  colliders: [
    { link: 'wrist', at: [0.13, 0.07, 0.12], rotation: turn([0, 1, 0], 0.42), shape: plate },
    { link: 'elbow', at: [0.18, 0.02, -0.1], shape: { ...plate } },
  ],
  shell: [
    {
      link: 'carriage',
      at: [0.08, 0, 0.06],
      rotation: turn([1, 0, 0], 1),
      shape: { type: 'cylinder', halfHeight: 0.035, radius: 0.07 },
    },
  ],
  rollers: [
    shaft,
    {
      ...shaft,
      id: 'far',
      link: 'stage',
      rotation: undefined,
      axis: [0, -1, 0],
      inward: 1,
      width: undefined,
    },
  ],
  pockets: [],
  handles: {},
  poses: { home: [0.16, 0.72], high: [1.84, 1.29] },
}
const chassis = { x: 1.2, z: 2.7, y: 0.14, yaw: 0.89, pitch: 0.17, roll: -0.09 }
const mechanism = new Mechanism(design)
const pos = (o: T.Object3D) => o.getWorldPosition(new T.Vector3())
const rot = (o: T.Object3D) => o.getWorldQuaternion(new T.Quaternion())
function samePose(object: T.Object3D, expected: Pose) {
  expect(pos(object).distanceTo(new T.Vector3(...expected.position))).toBeLessThan(1e-8)
  expect(rot(object).angleTo(new T.Quaternion(...expected.rotation))).toBeLessThan(1e-7)
}
function sample(m: Mechanism, q: readonly number[]): TrackedRobot {
  const solved = m.solve(chassis, q)
  const links = Object.fromEntries(m.links.map((id, i) => [id, solved[i]]))
  return {
    id: 0,
    chassis,
    joints: [...q],
    links,
    treads: m.spec.rollers.map((r, i) => r.speed * (i ? -0.6 : 0.9)),
  }
}

test('prototype and outline put mounted parts and individual wheels at their solved world poses', () => {
  expect(checkRobot(design)).toEqual([])
  const frame = sample(mechanism, design.poses.high)
  const shafts = mechanism.shafts(mechanism.links.map((id) => frame.links[id]))
  for (const view of [robotShapes(design), robotOutline(design)]) {
    view.pose(frame.links, frame.treads, 0)
    view.root.updateMatrixWorld(true)
    for (const id of mechanism.links) samePose(view.root.getObjectByName(id)!, frame.links[id])
    for (const part of [...design.colliders, ...design.shell!]) {
      const link = view.root.getObjectByName(part.link)!
      samePose(
        link.children[0],
        compose(frame.links[part.link], { position: part.at, rotation: part.rotation ?? identity }),
      )
    }
    const bumper = view.root.getObjectByName('Bumper') as T.Mesh
    samePose(bumper, compose(frame.links.base, { position: [0, 0.127, 0], rotation: identity }))
    bumper.geometry.computeBoundingBox()
    const size = bumper.geometry.boundingBox!.getSize(new T.Vector3())
    expect(size.x).toBeCloseTo(2 * design.halfLength!, 6)
    expect(size.z).toBeCloseTo(2 * design.half, 6)

    const wheels = design.rollers.map((r) => view.root.getObjectByName(r.id)!.children[0])
    const before = wheels.map(rot)
    // More than a half-radian per frame, on opposite mountings.
    const seconds = 0.037
    view.pose(frame.links, frame.treads, seconds)
    for (const [i, axis] of wheels.entries()) {
      const r = design.rollers[i]
      const s = shafts[i]
      const direction = new T.Vector3(...s.axis)
      expect(pos(axis).distanceTo(new T.Vector3(...s.center))).toBeLessThan(1e-8)
      expect(new T.Vector3(0, 1, 0).applyQuaternion(rot(axis)).distanceTo(direction)).toBeLessThan(
        1e-8,
      )
      const angle = (r.inward * frame.treads[i] * seconds) / s.radius
      const expected = new T.Quaternion().setFromAxisAngle(direction, angle).multiply(before[i])
      expect(rot(axis).angleTo(expected)).toBeLessThan(1e-7)
      for (const [j, wheel] of (axis.children as T.Mesh[]).entries()) {
        const center = new T.Vector3(...s.center).addScaledVector(direction, s.wheels[j])
        expect(pos(wheel).distanceTo(center)).toBeLessThan(1e-8)
        wheel.geometry.computeBoundingBox()
        const size = wheel.geometry.boundingBox!.getSize(new T.Vector3())
        expect(size.y).toBeCloseTo(s.width, 7)
        expect(size.x).toBeCloseTo(2 * s.radius, 7)
        expect(size.z).toBeCloseTo(2 * s.radius, 7)
      }
    }
    view.pose(frame.links, frame.treads, -seconds)
    for (const [i, wheel] of wheels.entries())
      expect(rot(wheel).angleTo(before[i])).toBeLessThan(1e-7)
    view.dispose()
  }
})

test('a live robot and an interpolated recording drive the same view without a stow pose', async () => {
  const world = new RigidWorld({ ...emptyField, pieces: {} })
  const robot = world.addRobot(design, chassis, 'home')
  const view = await createRobotView(design)
  const track = new Track()
  const wrist = view.root.getObjectByName('wrist')!
  try {
    track.record(world)
    robot.aim('high')
    robot.drive({ ...chassis, yaw: -1.04, x: 2.1 })
    world.advance(0.125)
    track.record(world)
    view.pose(robot)
    samePose(wrist, robot.link('wrist'))
    for (const time of [0, 0.025, track.end, 0.025]) {
      const recorded = track.robot(0, time)
      view.pose(recorded)
      samePose(wrist, recorded.links.wrist)
    }
  } finally {
    view.dispose()
    world.free()
  }
})

test('the prototype option works before a mesh or presets exist and respects the alliance', async () => {
  const spec = { ...design, mesh: 'unpacked.bin', poses: {} }
  const view = await createRobotView(spec, { shapes: true, alliance: 'red' })
  const bumper = view.root.getObjectByName('Bumper') as T.Mesh<
    T.BufferGeometry,
    T.MeshStandardMaterial
  >
  expect(bumper.material.color.getHex()).toBe(0xb51526)
  const initial = mechanism.solve({ x: 0, z: 0, yaw: 0 }, [0, 0])
  samePose(view.root.getObjectByName('wrist')!, initial[mechanism.indexOf('wrist')])
  view.dispose()
})

test('solid and outline vertices touch the signed-distance surface for every shape', () => {
  const shapes: Shape[] = [
    plate,
    { type: 'box', half: [0.1, 0.15, 0.2] },
    { type: 'ball', radius: 0.11 },
    { type: 'cylinder', radius: 0.13, halfHeight: 0.036 },
    { type: 'capsule', radius: 0.024, halfHeight: 0.14 },
    { type: 'taper', bottom: 0.09, top: 0.04, halfHeight: 0.16 },
    { type: 'torus', radius: 0.15, tube: 0.02 },
    {
      type: 'hull',
      points: [
        [0, 0, 0],
        [0.11, 0, 0],
        [0, 0.12, 0],
        [0, 0, 0.13],
      ],
    },
  ]
  for (const shape of shapes) {
    const distance = field(shape)
    const hit: Surface = { d: 0, x: 0, y: 0, z: 0, part: 0 }
    for (const geometry of [geometryOf(shape), outlineOf(shape)]) {
      const p = geometry.attributes.position
      expect(p.count, shape.type).toBeGreaterThan(0)
      let error = 0
      for (let i = 0; i < p.count; i++) {
        distance(p.getX(i), p.getY(i), p.getZ(i), hit)
        error = Math.max(error, Math.abs(hit.d))
      }
      expect(error, shape.type).toBeLessThan(1e-6)
      geometry.dispose()
    }
  }
})

test('identical wheels and plates reuse buffers and dispose once without affecting siblings', () => {
  for (const make of [robotShapes, robotOutline]) {
    const a = make(design)
    const b = make(design)
    const scene = new T.Scene()
    scene.add(a.root, b.root)
    const wheels = a.root.getObjectByName('near')!.children[0].children as T.Mesh[]
    expect(wheels[0].geometry).toBe(wheels[1].geometry)
    expect(wheels[0].material).toBe(wheels[1].material)
    const plate = (id: string) => (a.root.getObjectByName(id)!.children[0] as T.Mesh).geometry
    expect(plate('elbow')).toBe(plate('wrist'))
    const counts = new Map<T.BufferGeometry | T.Material, number>()
    for (const root of [a.root, b.root]) {
      root.traverse((part) => {
        if (!(part instanceof T.Mesh || part instanceof T.LineSegments)) return
        for (const resource of [part.geometry, part.material as T.Material]) {
          if (counts.has(resource)) continue
          counts.set(resource, 0)
          resource.addEventListener('dispose', () =>
            counts.set(resource, counts.get(resource)! + 1),
          )
        }
      })
    }
    a.dispose()
    a.dispose()
    expect(scene.children).toEqual([b.root])
    expect(counts.get(wheels[0].geometry)).toBe(1)
    const other = b.root.getObjectByName('near')!.children[0].children[0] as T.Mesh
    expect(counts.get(other.geometry)).toBe(0)
    expect(counts.get(other.material as T.Material)).toBe(0)
    b.dispose()
    expect([...counts.values()].every((n) => n === 1)).toBe(true)
  }
})

test('clearing a field releases its outline buffers and keeps the shared line material', () => {
  const scene = new T.Group()
  const fixtures = solidsOutline(design.colliders, 'fixture')
  scene.add(fixtures)
  const lines = fixtures.children as T.LineSegments<T.BufferGeometry, T.LineBasicMaterial>[]
  const material = lines[0].material
  let disposed = 0
  for (const line of lines) line.geometry.addEventListener('dispose', () => disposed++)
  const onDispose = () => disposed++
  material.addEventListener('dispose', onDispose)
  disposeOutlines(scene)
  disposeOutlines(scene)
  material.removeEventListener('dispose', onDispose)
  expect(scene.children).toHaveLength(0)
  expect(disposed).toBe(design.colliders.length)
})

function skins(root: T.Object3D) {
  return root.children.filter((o): o is T.SkinnedMesh => o instanceof T.SkinnedMesh)
}

test('the bench competition models turn on the same shafts as their collision outlines', async () => {
  const paint = createFrcMaterials()
  const roster = [...robots.values()].filter((r) => r.look === 'competition')
  expect(roster.length).toBeGreaterThan(0)
  for (const robot of roster) {
    const { spec } = robot
    const model = await loadRobotView(robot, paint)
    const outline = robotOutline(spec)
    const m = new Mechanism(spec)
    try {
      expect(skins(model.root)).toHaveLength(1)
      for (const q of Object.values(spec.poses)) {
        const frame = sample(m, q)
        model.pose(frame, 0.037)
        outline.pose(frame.links, frame.treads, 0.037)
        for (const { id } of spec.rollers) {
          const shaft = model.root.getObjectByName(id)!
          const shown = outline.root.getObjectByName(id)!.children[0]
          expect(pos(shaft).distanceTo(pos(shown)), spec.id + ' ' + id).toBeLessThan(1e-7)
          expect(rot(shaft).angleTo(rot(shown)), spec.id + ' ' + id).toBeLessThan(1e-7)
        }
      }
    } finally {
      model.dispose()
      outline.dispose()
    }
  }
  paint.dispose()
})

test('the Atoll sleeves wrap the stock CAD and spin at the revised collision radius', async () => {
  const revision = robots.get('atoll-sleeves-3-32')!
  const stock = revision.sleevesOver!
  const { spec } = revision
  const url = URL.createObjectURL(new Blob([readFileSync('public/' + stock.mesh)]))
  const model = await loadRobotView({ ...revision, sleevesOver: { ...stock, mesh: url } })
  const mechanism = new Mechanism(spec)
  let disposed = 0
  try {
    expect(skins(model.root).length).toBeGreaterThan(0)
    const bands = model.root
      .getObjectsByProperty('type', 'Mesh')
      .filter((o) => o.name.endsWith(' sleeve'))
    expect(bands).toHaveLength(2)
    for (const band of bands)
      (band as T.Mesh).geometry.addEventListener('dispose', () => disposed++)
    for (const pose of [spec.poses.algae_low, spec.poses.net]) {
      const frame = sample(mechanism, pose)
      const shafts = mechanism.shafts(mechanism.links.map((id) => frame.links[id]))
      model.pose(frame, 0)
      const before = bands.map(rot)
      const dt = 0.037
      model.pose(frame, dt)
      for (const id of ['rearBack', 'rearForward']) {
        const i = spec.rollers.findIndex((r) => r.id === id)
        const r = shafts[i]
        const band = model.root.getObjectByName(id + ' sleeve') as T.Mesh
        const direction = new T.Vector3(...r.axis)
        const center = new T.Vector3(...r.center).addScaledVector(direction, r.wheels[0])
        expect(pos(band).distanceTo(center)).toBeLessThan(1e-8)
        const angle = (spec.rollers[i].inward * frame.treads[i] * dt) / r.radius
        const expected = new T.Quaternion()
          .setFromAxisAngle(direction, angle)
          .multiply(before[bands.indexOf(band)])
        expect(rot(band).angleTo(expected)).toBeLessThan(1e-7)
        band.geometry.computeBoundingBox()
        const size = band.geometry.boundingBox!.getSize(new T.Vector3())
        expect(size.y).toBeCloseTo(r.width, 7)
        expect(size.x).toBeCloseTo(2 * r.radius, 7)
        expect(size.z).toBeCloseTo(2 * r.radius, 7)
        expect(size.x / 2 - stock.rollers[i].radius).toBeCloseTo((3 / 32) * 0.0254, 7)
      }
    }
  } finally {
    model.dispose()
    model.dispose()
    URL.revokeObjectURL(url)
  }
  expect(disposed).toBe(2)
})

test('every packed bench robot skins opaque and clear CAD batches in the solved link frames', () => {
  for (const { look, spec, sleevesOver } of robots.values()) {
    if (look !== 'mesh') continue
    const bytes = gunzipSync(readFileSync('public/' + (sleevesOver ?? spec).mesh))
    const batches = [...decodeAssembly(new Uint8Array(bytes).buffer)]
    const mesh = buildRobot(spec, batches, clothPrint)
    const paint = new T.MeshStandardMaterial()
    const model = robotModel(spec, mesh, { solid: paint, clear: paint, cloth: paint })
    const [solid, shadow, clear] = skins(model.group)
    expect(shadow.geometry).toBe(solid.geometry)
    expect(shadow.skeleton).toBe(solid.skeleton)
    const m = new Mechanism(spec)
    const presets = Object.values(spec.poses)
    for (const q of [presets[0], presets.at(-1)!]) {
      const { links } = sample(m, q)
      model.poseLinks(links)
      model.group.updateMatrixWorld(true)
      solid.skeleton.update()
      let opaque = 0,
        transparent = 0
      for (const { body, surface, geometry } of batches) {
        if (surface.startsWith('bumper')) {
          samePose(model.bumper!, links[body])
          continue
        }
        const glass = surface.startsWith('clear')
        const part = glass ? clear : solid
        const start = glass ? transparent : opaque
        const { position, rotation } = links[body]
        const source = geometry.attributes.position
        for (const i of [0, source.count - 1]) {
          const expected = new T.Vector3()
            .fromBufferAttribute(source, i)
            .applyQuaternion(new T.Quaternion(...rotation))
            .add(new T.Vector3(...position))
          const shown = part.getVertexPosition(start + i, new T.Vector3())
          expect(part.boundingSphere!.containsPoint(shown), spec.name).toBe(true)
          expect(
            shown.applyMatrix4(part.matrixWorld).distanceTo(expected),
            spec.id + ' ' + body,
          ).toBeLessThan(2e-4)
        }
        if (glass) transparent += source.count
        else opaque += source.count
      }
    }
    model.dispose()
    paint.dispose()
    mesh.solid.dispose()
    mesh.clear?.dispose()
    mesh.bumper?.dispose()
  }
})

test('a tall packed lift and a moving bumper survive switching between world and joint poses', () => {
  const geometry = new T.BoxGeometry(0.03, 0.04, 0.06)
  geometry.setAttribute(
    'color',
    new T.Uint8BufferAttribute(
      new Uint8Array(3 * geometry.attributes.position.count).fill(255),
      3,
      true,
    ),
  )
  const mesh = buildRobot(
    design,
    [
      { body: 'wrist', surface: 'metal#929292', geometry },
      { body: 'carriage', surface: 'bumper#ffffff', geometry },
    ],
    clothPrint,
  )
  const paint = new T.MeshStandardMaterial()
  const model = robotModel(design, mesh, { solid: paint, clear: paint, cloth: paint })
  const frame = sample(mechanism, design.poses.high)
  model.poseLinks(frame.links)
  model.group.updateMatrixWorld(true)
  samePose(model.bumper!, frame.links.carriage)
  const [body] = skins(model.group)
  const vertex = body.getVertexPosition(0, new T.Vector3())
  expect(vertex.y).toBeGreaterThan(3)
  expect(body.boundingSphere!.containsPoint(vertex)).toBe(true)
  model.pose(design.poses.home)
  samePose(model.bumper!, sample(mechanism, design.poses.home).links.carriage)
  model.dispose()
  geometry.dispose()
  paint.dispose()
  mesh.solid.dispose()
  mesh.bumper!.dispose()
})

test('cached CAD can be re-bound to a different pivot without changing the original', async () => {
  // A single packed triangle on the wrist. Its first vertex is the pivot.
  const table = JSON.stringify([['wrist', 'metal#ffffff', 3, 3]])
  const size = Math.ceil(table.length / 4) * 4
  const file = Buffer.alloc(4 + size + 3 * 12 + 3 * 4 + 4)
  file.writeUInt32LE(size)
  file.write(table.padEnd(size), 4)
  file.writeInt16LE(1000, 4 + size + 12)
  file.writeInt16LE(1000, 4 + size + 26)
  file.writeUInt32LE(1, 4 + size + 40)
  file.writeUInt32LE(2, 4 + size + 44)
  const spec = {
    ...design,
    mesh: 'data:application/octet-stream;base64,' + gzipSync(file).toString('base64'),
  }
  const original = await loadRobot(spec, clothPrint)
  const changed = structuredClone(spec)
  changed.joints = changed.joints.map((j) =>
    j.id === 'wrist' ? { ...j, origin: [j.origin[0] + 0.32, 0, 0] } : j,
  )
  const moved = await loadRobot(changed, clothPrint)
  expect(
    moved.solid.attributes.position.getX(0) - original.solid.attributes.position.getX(0),
  ).toBeCloseTo(0.32, 6)
  expect(await loadRobot(spec, clothPrint)).toBe(original)
})

test('two file views share buffers, free independent skeletons and restore the description after release', async () => {
  const { spec } = robots.get('2910')!
  const { robot, problems } = await loadFiles([
    new File([JSON.stringify(spec)], 'robot.json'),
    new File([readFileSync('public/' + spec.mesh)], 'robot.bin'),
  ])
  expect(problems).toEqual([])
  if (!robot) throw new Error('failed to load a packed robot')
  const setup = describe({
    robot,
    piece: 'note',
    place: 'empty',
    invented: [],
    pose: 'stow',
    start: { robot: chassis, joints: spec.poses.stow, pieces: [] },
  })
  const [first, second] = await Promise.all([
    loadRobotView(robot),
    createRobotView(robot.spec, { alliance: 'red' }),
  ])
  const [a] = skins(first.root)
  const [b] = skins(second.root)
  expect(a.geometry).toBe(b.geometry)
  expect(a.skeleton).not.toBe(b.skeleton)
  const cloth = (second.root.getObjectByName('Bumper') as T.Mesh).material as T.Material
  expect(cloth.name).toBe('red bumper · 2910')
  const sample1 = sample(new Mechanism(spec), spec.poses['high:cone'])
  // A renderer must use the measured poses even if stale commanded joints disagree.
  first.pose({ ...sample1, joints: [...spec.poses.stow] }, 0)
  samePose(first.root.getObjectByName('wrist')!, sample1.links.wrist)
  let textures = 0,
    geometries = 0,
    materials = 0
  for (const body of [a, b]) {
    body.skeleton.computeBoneTexture()
    body.skeleton.boneTexture!.addEventListener('dispose', () => textures++)
    ;(body.material as T.Material).addEventListener('dispose', () => materials++)
  }
  a.geometry.addEventListener('dispose', () => geometries++)
  first.dispose()
  first.dispose()
  expect([textures, geometries, materials]).toEqual([1, 0, 1])
  second.pose(sample1)
  samePose(second.root.getObjectByName('wrist')!, sample1.links.wrist)
  // A replacement can still be awaiting the same mesh when this view leaves.
  const replacement = loadRobotView(robot)
  second.dispose()
  expect([textures, geometries, materials]).toEqual([2, 0, 2])
  const next = await replacement
  expect(skins(next.root)[0].geometry).toBe(a.geometry)
  next.dispose()
  expect([textures, geometries, materials]).toEqual([2, 1, 2])
  releaseRobotFile(robot.spec)
  await expect(loadRobotView(robot)).rejects.toThrow()
  const restored = restore(JSON.parse(JSON.stringify(setup)))
  if (typeof restored === 'string') throw new Error(restored)
  expect(restored.robot.id).toBe(robot.id)
  expect(restored.robot.spec.mesh).toBeUndefined()
  const prototype = await loadRobotView(restored.robot)
  prototype.pose(sample1, 0)
  samePose(prototype.root.getObjectByName('wrist')!, sample1.links.wrist)
  prototype.dispose()
})

test('the bench refuses a bad finish, empty mesh or corrupt triangle before drawing', async () => {
  const spec = robots.get('2910')!.spec
  const bytes = gunzipSync(readFileSync('public/' + spec.mesh))
  const pack = (bytes: Uint8Array) => new Uint8Array(gzipSync(bytes)).buffer
  const end = 4 + bytes.readUInt32LE(0)
  const table = JSON.parse(bytes.subarray(4, end).toString())
  const bad = Buffer.from(bytes)
  bad.write('x', bytes.indexOf(table[0][1]))
  expect((await checkMesh(pack(bad), spec))[0]).toContain('finish')
  bad.set(bytes)
  bad.writeUInt32LE(table[0][2], end + 12 * table[0][2])
  expect((await checkMesh(pack(bad), spec))[0]).toContain('triangles')
  expect((await checkMesh(pack(Uint8Array.of(4, 0, 0, 0, 91, 93, 32, 32)), spec))[0]).toContain(
    'no parts',
  )
})

test('a match seat accepts moving CAD and discards superseded loads before the first draw', async () => {
  const { spec } = robots.get('atoll')!
  const file = readFileSync('public/' + spec.mesh)
  const url = URL.createObjectURL(new Blob([file]))
  const design = { ...spec, mesh: url }
  const paint = createFrcMaterials()
  let invalidations = 0
  const refresh = () => invalidations++
  const first = matchRobot(design, paint, 'blue', 1414, refresh)
  const next = matchRobot(design, paint, 'red', 1414, refresh)
  try {
    const mechanism = new Mechanism(spec)
    next.pose(sample(mechanism, spec.poses.load))
    const held = sample(mechanism, spec.poses.L4)
    next.pose(held)
    first.dispose()
    await Promise.all([first.ready, next.ready])
    expect(invalidations).toBe(1)
    expect(first.root.children).toHaveLength(0)
    expect(skins(next.root.children[0]).length).toBeGreaterThan(0)
    samePose(next.root.getObjectByName('arm')!, held.links.arm)
    const bumper = next.root.getObjectByName('Bumper') as T.Mesh<T.BufferGeometry, T.Material>
    expect(bumper.material.name).toBe('red bumper · 1414')
    const home = sample(mechanism, spec.poses.load)
    next.pose(home)
    samePose(next.root.getObjectByName('arm')!, home.links.arm)
  } finally {
    first.dispose()
    next.dispose()
    paint.dispose()
    URL.revokeObjectURL(url)
  }
})
