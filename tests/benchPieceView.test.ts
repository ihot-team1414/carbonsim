import { afterAll, afterEach, expect, test } from 'bun:test'
import * as T from 'three'
import { bindMesh, dents, type Dent } from '../shared/physics/rigid'
import {
  Compression,
  deformPoint,
  type CompressionShape,
} from '../shared/physics/rigid/compression'
import { mounted, solveLinks, type LinkPose } from '../shared/robot'
import { createFrcMaterials } from '../shared/view/frcMaterials'
import { pieces } from '../src/2025/pieces'
import { atoll } from '../src/2025/robots/atoll'
import { invent, seasonPieces, startingDraft } from '../src/bench/pieces'
import { PieceKit, PieceView } from '../src/bench/renderer/pieceView'

const paint = createFrcMaterials()
const kit = new PieceKit(paint)
const algae = seasonPieces.find((p) => p.id === 'algae')!
const radius = pieces.algae.spec.body[0].shape.radius
const views = new Set<PieceView>()
const originals = new Set<T.BufferGeometry>()
const relaxed: CompressionShape = { strain: [0, 0, 0, 0, 0, 0], bulkVolumeRatio: 1, faces: [] }

function surface(view = kit.create(algae)) {
  views.add(view)
  const mesh = view.root.getObjectByProperty('isMesh', true) as T.Mesh
  const rest = mesh.geometry
  originals.add(rest)
  return { view, mesh, rest }
}
afterEach(() => {
  for (const view of views) view.dispose()
  views.clear()
})
afterAll(() => {
  for (const geometry of originals) geometry.dispose()
  paint.dispose()
})

function bounds(view: PieceView) {
  return new T.Box3().setFromObject(view.root, true)
}

function version(mesh: T.Mesh) {
  const { position } = mesh.geometry.attributes
  return position instanceof T.BufferAttribute ? position.version : position.data.version
}

test('a sized specimen shares the original until loaded and replays plate compression from rest', () => {
  const { view, mesh, rest } = surface()
  const other = surface()
  const scale = 1.12
  const r = radius * scale
  view.shape([], atoll, [], undefined, scale)
  expect(mesh.geometry).toBe(other.mesh.geometry)
  expect(bounds(view).max.y).toBeCloseTo(r, 6)
  const { shape } = new Compression({ radius: r, mass: 1, stiffness: 2100 }).step(
    1 / 240,
    { position: [0, 0, 0], velocity: [0, 0, 0] },
    [{ id: 'floor', at: [0, -r + 0.04, 0], normal: [0, -1, 0] }],
  )
  view.shape([], atoll, [], shape, scale)
  const own = mesh.geometry
  expect(own).not.toBe(rest)
  expect(own.attributes.uv).toBe(rest.attributes.uv)
  expect(other.mesh.geometry).toBe(rest)
  expect(bounds(other.view).min.y).toBeCloseTo(-radius, 6)
  expect(bounds(view).min.y).toBeCloseTo(-r + 0.04, 6)
  expect(bounds(view).max.z).toBeGreaterThan(r)
  const { position, normal } = own.attributes
  const original = new T.Vector3(),
    actual = new T.Vector3()
  let error = 0,
    normalError = 0,
    flat = 0
  for (let i = 0; i < position.count; i++) {
    original.fromBufferAttribute(rest.attributes.position, i).multiplyScalar(scale)
    original.fromArray(deformPoint(shape, original.toArray()))
    actual.fromBufferAttribute(position, i).multiplyScalar(scale)
    error = Math.max(error, original.distanceTo(actual))
    if (Math.abs(actual.y - (-r + 0.04)) < 1e-7) {
      flat++
      normalError = Math.max(normalError, Math.abs(normal.getY(i) + 1))
    }
    normalError = Math.max(
      normalError,
      Math.abs(actual.fromBufferAttribute(normal, i).length() - 1),
    )
  }
  expect(error).toBeLessThan(1e-7)
  expect(flat).toBeGreaterThan(10)
  expect(normalError).toBeLessThan(1e-6)
  const held = version(mesh)
  const replay = position.array.slice()
  view.shape([], atoll, [], structuredClone(shape), scale)
  expect(version(mesh)).toBe(held)
  view.shape([], atoll, [], shape, 1.2)
  expect(bounds(view).min.y).toBeCloseTo(-r + 0.04, 6)
  view.shape([], atoll, [], shape, scale)
  expect(position.array).toEqual(replay)
  view.shape([], atoll, [], relaxed)
  expect(mesh.geometry).toBe(rest)
  expect(bounds(view).max.y).toBeCloseTo(radius, 6)
  let disposals = 0
  own.addEventListener('dispose', () => disposals++)
  new T.Group().add(view.root)
  view.dispose()
  views.delete(view)
  expect(view.root.parent).toBeNull()
  expect(disposals).toBe(1)
})

test('shear transforms smooth normals in the piece frame even on a rotated, scaled child', () => {
  const model = new T.Group()
  const child = new T.Mesh(new T.SphereGeometry(radius, 24, 16), paint.get('algae'))
  child.position.set(0.03, -0.01, 0.02)
  child.rotation.set(0.2, -0.5, 0.7)
  model.add(child)
  model.scale.set(1.1, 0.7, 0.8)
  const { view, mesh, rest } = surface(new PieceView(model, algae.spec))
  const shape: CompressionShape = { ...relaxed, strain: [0, 0.15, 0, 0, 0, 0] }
  const scale = 0.81
  const before = child.matrixWorld.clone()
  view.shape([], atoll, [], shape, scale)
  view.root.updateMatrixWorld(true)
  const expected = new T.Matrix4().makeShear(-0.15, 0, -0.15, 0, 0, 0).multiply(before)
  const expectedNormal = new T.Matrix3().getNormalMatrix(expected)
  const actualNormal = new T.Matrix3().getNormalMatrix(mesh.matrixWorld)
  const a = new T.Vector3(),
    b = new T.Vector3()
  let error = 0
  for (let i = 0; i < rest.attributes.position.count; i++) {
    a.fromBufferAttribute(rest.attributes.position, i).applyMatrix4(expected).multiplyScalar(scale)
    b.fromBufferAttribute(mesh.geometry.attributes.position, i).applyMatrix4(mesh.matrixWorld)
    error = Math.max(error, a.distanceTo(b))
    a.fromBufferAttribute(rest.attributes.normal, i).applyNormalMatrix(expectedNormal)
    b.fromBufferAttribute(mesh.geometry.attributes.normal, i).applyNormalMatrix(actualNormal)
    error = Math.max(error, a.distanceTo(b))
  }
  expect(error).toBeLessThan(1e-6)
})

test('a moving finite pad updates its own patch and ignores collider dents already in the shape', () => {
  const { view, mesh } = surface()
  const x = radius - 0.03
  const pad = (y: number): CompressionShape => ({
    ...relaxed,
    faces: [
      { normal: [1, 0, 0], offset: x, pad: { center: [x, y, 0], depth: 0.03, radius: 0.04 } },
    ],
  })
  const collider: Dent = { at: [x, 0, 0], depth: 0.03, normal: [1, 0, 0], collider: 1 }
  view.shape([], atoll, [], pad(0))
  expect(bounds(view).max.x).toBeLessThan(radius - 0.005)
  const held = version(mesh)
  view.shape([collider], atoll, [], pad(0))
  expect(version(mesh)).toBe(held)
  view.shape([collider], atoll, [], pad(0.09))
  expect(bounds(view).max.x).toBeCloseTo(radius, 6)
})

test('opposed treads open the free sides once while retaining their local grooves and floor', () => {
  const { view, mesh, rest } = surface()
  const scale = 0.93
  const r = radius * scale
  const depth = 0.03
  const wheels: Dent[] = [-1, 1].map((sign, roller) => ({
    roller,
    normal: [sign, 0, 0],
    axis: [0, 1, 0],
    radius: 0.04,
    depth,
    at: [sign * (r - depth), 0, 0],
  }))
  const floor: CompressionShape = { ...relaxed, faces: [{ normal: [0, -1, 0], offset: r - 0.01 }] }
  view.shape(wheels, atoll, [], floor, scale)
  const box = bounds(view)
  expect(box.max.y).toBeGreaterThan(r + 0.001)
  expect(box.max.y).toBeLessThan(r + depth / 4)
  expect(box.max.z).toBeCloseTo(box.max.y, 6)
  expect(box.min.y).toBeCloseTo(-r + 0.01, 6)
  // The groove bottom follows the actual tread. Its shoulders stand proud.
  const { position } = mesh.geometry.attributes
  let contact = 0
  for (let i = 1; i < position.count; i++)
    if (rest.attributes.position.getX(i) > rest.attributes.position.getX(contact)) contact = i
  expect(position.getX(contact) * scale).toBeCloseTo(r - depth, 6)
  expect(box.max.x).toBeGreaterThan(r - depth / 2)
  const pressed = position.array.slice()
  view.shape([...wheels, wheels[0]], atoll, [], floor, scale)
  expect(position.array).toEqual(pressed)
  view.shape([], atoll, [], floor, scale)
  expect(bounds(view).max.z).toBeCloseTo(r, 6)

  // A surface at the same depth has already pushed the skin clear of this tread.
  const wall: CompressionShape = { ...relaxed, faces: [{ normal: [1, 0, 0], offset: r - depth }] }
  view.shape([], atoll, [], wall, scale)
  const flat = position.array.slice()
  const normals = mesh.geometry.attributes.normal.array.slice()
  view.shape([wheels[1]], atoll, [], wall, scale)
  expect(position.array).toEqual(flat)
  expect(mesh.geometry.attributes.normal.array).toEqual(normals)

  // The tread can sink past its own axle in a deep squeeze.
  const strong = wheels.map((wheel) => ({
    ...wheel,
    radius: 0.02,
    depth: 0.08,
    at: [wheel.normal[0] * (r - 0.08), 0, 0] as const,
  }))
  view.shape(strong, atoll, [], undefined, scale)
  expect(position.getX(contact) * scale).toBeCloseTo(r - 0.08, 6)
  expect(bounds(view).max.y).toBeLessThan(r * 1.036)
})

test('the Atoll grip leaves the ball outside each real tread with bounded lateral expansion', () => {
  const { view, mesh } = surface()
  const pocket = atoll.pockets.find((p) => p.piece === 'algae')!
  const links = solveLinks(atoll, atoll.poses.algae_low)
  const pose = ({ position, rotation }: LinkPose) => ({
    position: position.toArray(),
    rotation: rotation.toArray(),
  })
  const contacts = dents(
    algae.spec,
    pose(mounted(links, pocket)),
    atoll,
    Object.fromEntries(Array.from(links, ([id, link]) => [id, pose(link)])),
  )
  view.shape(contacts, atoll)
  const wheels = contacts.filter((d) => d.roller !== undefined)
  expect(wheels).toHaveLength(4)
  const side = bounds(view).max.y - radius
  expect(side).toBeGreaterThan(0.0003)
  expect(side).toBeLessThan(0.003)
  for (const { at, normal, roller, radius, axis } of wheels) {
    const along = new T.Vector3(...axis!)
    const out = new T.Vector3(...normal)
    out.addScaledVector(along, -out.dot(along)).normalize()
    const hub = new T.Vector3(...at).addScaledVector(out, radius!)
    // Test the triangle interiors. Two vertices can clear the cylinder while
    // the edge joining them passes through the tread.
    for (const fraction of [-0.5, 0, 0.5]) {
      const start = hub.clone().addScaledVector(along, fraction * atoll.rollers[roller!].width!)
      const ray = new T.Raycaster(start, out.clone().negate())
      const gap = ray.intersectObject(mesh)[0].distance - radius!
      expect(gap).toBeGreaterThan(-1e-7)
      expect(gap).toBeLessThan(0.002)
    }
  }
})

test('bend, specimen size and a measured strain act in order and release independently', () => {
  const noodle = invent('rope', startingDraft('noodle', 'Rope'))
  const { view, mesh, rest } = surface(kit.create(noodle))
  const bend = noodle.spec.body.flatMap((_, i) => [0, (i - 3) * 0.06, 0])
  const shape: CompressionShape = { ...relaxed, strain: [0.09, 0, 0.04, 0, 0, 0] }
  const points = Float32Array.from(rest.attributes.position.array)
  const bent = points.slice()
  bindMesh(noodle.spec, points)(bend, bent)
  const scale = 1.17
  view.shape([], atoll, bend, shape, scale)
  const { position } = mesh.geometry.attributes
  let error = 0
  for (let i = 0; i < position.count; i++) {
    const source = new T.Vector3().fromArray(bent, i * 3).multiplyScalar(scale)
    const expected = new T.Vector3(...deformPoint(shape, source.toArray()))
    const actual = new T.Vector3().fromBufferAttribute(position, i).multiplyScalar(scale)
    error = Math.max(error, actual.distanceTo(expected))
  }
  expect(error).toBeLessThan(1e-7)
  view.shape([], atoll, bend)
  expect(position.array).toEqual(bent)
  view.shape([], atoll)
  expect(mesh.geometry).toBe(rest)
})
