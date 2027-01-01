import { expect, test } from 'bun:test'
import * as T from 'three'
import {
  compileFieldPackage,
  readFieldPackage,
  type FieldPackage,
} from '../shared/game/fieldPackage'
import { loadPhysics, RigidWorld, turn } from '../shared/physics/rigid'
import { createFrcMaterials } from '../shared/view/frcMaterials'
import { carpetSize, ground } from '../shared/view/ground'
import { importedField } from '../src/bench/renderer/imported'

function compile(options: Partial<FieldPackage>) {
  return compileFieldPackage(
    readFieldPackage({
      version: 1,
      name: 'Kickoff',
      bounds: [9, 17, -10, -4],
      fixtures: [],
      ...options,
    }),
  )
}

function meshes(root: T.Object3D) {
  const result: T.Mesh[] = []
  root.traverse((node) => {
    if (node instanceof T.Mesh) result.push(node)
  })
  return result
}

const cad: Partial<FieldPackage> = {
  fixtures: [
    {
      id: 'support',
      at: [11, 0.25, -7],
      parts: [{ shape: { type: 'box', half: [0.45, 0.25, 0.4] }, surface: 'rubber' }],
    },
  ],
  terrain: [
    {
      id: 'deck',
      at: [14, 0.4, -7],
      length: 2,
      width: 1,
      thickness: 0.1,
      pitch: 0.3,
      surface: 'plywood',
    },
  ],
  mesh: {
    positions: [
      [11, 0.25, -7],
      [12, 0.25, -7],
      [11, 1.25, -7],
      [11, 0.25, -6],
      [13, 0, -7],
      [13, 6.5, -7],
      [13, 0, -6],
      [9, 0, -10],
      [9, 0, -4],
      [17, 0, -10],
    ].flat(),
    indices: [0, 1, 2, 4, 5, 6, 0, 2, 3, 7, 8, 9],
    groups: [
      { start: 0, count: 3, surface: 'steel', fixture: 'support' },
      { start: 3, count: 3, surface: 'polycarbonate' },
      { start: 6, count: 3, surface: 'steel' },
      { start: 9, count: 3, surface: 'carpet' },
    ],
  },
}

test('CAD keeps world metres, sharp edges and one draw per finish alongside generated terrain', () => {
  const field = compile(cad)
  const paint = createFrcMaterials()
  const view = importedField(field, paint)
  try {
    const parts = meshes(view.fixed!)
    expect(parts).toHaveLength(3)
    expect(meshes(view.root)).toHaveLength(parts.length)
    const steel = parts.find((part) => part.material === paint.get('steel'))!
    const clear = parts.find((part) => part.material === paint.get('polycarbonate'))!
    const deck = parts.find((part) => part.material === paint.get('plywood')) as T.InstancedMesh
    expect(steel.castShadow).toBeTrue()
    expect(clear.castShadow).toBeFalse()
    for (const part of parts) {
      expect(part.receiveShadow).toBeTrue()
      expect(part.layers.isEnabled(1)).toBeTrue()
    }
    expect(new T.Box3().setFromObject(clear).max.toArray()).toEqual([13, 6.5, -6])
    const { index, attributes } = steel.geometry
    expect(index!.count).toBe(6)
    const values = (key: string, corner: number) =>
      new T.Vector3().fromBufferAttribute(attributes[key], index!.getX(corner)).toArray()
    expect(values('position', 0)).toEqual([11, 0.25, -7])
    expect(values('position', 3)).toEqual(values('position', 0))
    expect(values('normal', 0)).toEqual([0, 0, 1])
    expect(values('normal', 3)).toEqual([1, 0, 0])
    const transform = new T.Matrix4()
    deck.getMatrixAt(0, transform)
    const top = new T.Vector3(0, 1, 0).applyMatrix4(transform)
    expect(top.distanceTo(new T.Vector3(14, 0.4, -7))).toBeLessThan(1e-6)
    expect(transform.elements[1]).toBeCloseTo(Math.sin(0.3))
    expect(field.package.mesh).toEqual(cad.mesh)
  } finally {
    view.dispose()
    paint.dispose()
  }
})

test('a tube has smooth normals independent of panel diagonals and CAD groups', () => {
  const field = compile({
    mesh: {
      positions: [
        [11, 0, -7],
        [12, 0, -7.2],
        [11, 1, -7],
        [10, 0, -7.2],
        [12, 1, -7.2],
        [10, 1, -7.2],
      ].flat(),
      indices: [0, 1, 2, 1, 4, 2, 3, 0, 5, 0, 2, 5],
      groups: [
        { start: 0, count: 6, surface: 'aluminum' },
        { start: 6, count: 6, surface: 'aluminum' },
      ],
    },
  })
  const paint = createFrcMaterials()
  const view = importedField(field, paint)
  try {
    const [tube] = meshes(view.root)
    const { attributes, index } = tube.geometry
    expect(attributes.position.count).toBe(6)
    expect(index!.getX(0)).toBe(index!.getX(9))
    for (const corner of [0, 2]) {
      const n = new T.Vector3().fromBufferAttribute(attributes.normal, index!.getX(corner))
      expect(n.distanceTo(new T.Vector3(0, 0, 1))).toBeLessThan(1e-6)
    }
  } finally {
    view.dispose()
    paint.dispose()
  }
})

test('moving CAD follows the solver around an offset hinge and rewinds in field axes', async () => {
  await loadPhysics()
  const field = compile({
    fixtures: [
      {
        id: 'gate',
        moving: true,
        at: [12, 1, -7],
        rotation: turn([0, 1, 0], -Math.PI / 2),
        parts: [{ shape: { type: 'box', half: [1, 0.1, 0.1] } }],
      },
    ],
    joints: [
      {
        id: 'gate',
        type: 'hinge',
        axis: [0, 0, 1],
        pivot: [11, 1, -7],
        mass: 1,
        inertia: 2,
        min: 0,
        max: Math.PI / 2,
      },
    ],
    mesh: {
      positions: [
        [12, 1, -6],
        [12, 2, -6],
        [11, 1, -6],
        [11, 2, -6],
        [10, 1, -7],
        [10, 2, -7],
        [10, 1, -6],
      ].flat(),
      indices: [0, 1, 2, 1, 3, 2, 4, 5, 6],
      groups: [
        { start: 0, count: 3, surface: 'steel', fixture: 'gate' },
        { start: 3, count: 3, surface: 'acrylic', fixture: 'gate' },
        { start: 6, count: 3, surface: 'steel' },
      ],
    },
  })
  const paint = createFrcMaterials()
  const view = importedField(field, paint)
  const world = new RigidWorld({ ...field.physics, pieces: {} })
  try {
    const closed = world.fixturePose('gate')
    const fixed = meshes(view.fixed!)
    const gate = meshes(view.root).filter((part) => !fixed.includes(part))
    expect(fixed).toHaveLength(1)
    expect(gate).toHaveLength(2)
    const door = gate.find((part) => part.material === paint.get('steel'))!
    const pane = gate.find((part) => part.material === paint.get('acrylic'))!
    expect(door.castShadow).toBeTrue()
    expect(pane.castShadow).toBeFalse()
    const point = (part: T.Mesh) =>
      part.localToWorld(new T.Vector3().fromBufferAttribute(part.geometry.attributes.position, 0))
    const home = new T.Vector3(12, 1, -6)
    expect(point(door).distanceTo(home)).toBeLessThan(1e-6)
    for (let i = 0; i < 90; i++) {
      world.joints.get('gate')!.push(30)
      world.step()
    }
    view.setFixtures({ gate: world.fixturePose('gate') })
    // The stop gives a little under 30 N m.
    expect(point(door).distanceTo(new T.Vector3(11, 2, -6))).toBeLessThan(0.02)
    expect(point(pane).distanceTo(new T.Vector3(10, 2, -6))).toBeLessThan(0.02)
    expect(point(fixed[0]).toArray()).toEqual([10, 1, -7])
    view.setFixtures({ gate: closed })
    expect(point(door).distanceTo(home)).toBeLessThan(1e-6)
  } finally {
    world.free()
    view.dispose()
    paint.dispose()
  }
})

test('without a mesh, compound and moving fixtures appear at their physical poses', () => {
  const field = compile({
    fixtures: [
      {
        id: 'frame',
        at: [11, 0, -7],
        rotation: turn([0, 1, 0], -Math.PI / 2),
        parts: [
          { at: [1, 1, 0], shape: { type: 'box', half: [0.12, 1, 0.12] }, surface: 'acrylic' },
          { at: [0, 1, 0], shape: { type: 'cylinder', radius: 0.1, halfHeight: 1 } },
          { at: [-1, 1, 0], shape: { type: 'cylinder', radius: 0.1, halfHeight: 1 } },
        ],
      },
      {
        id: 'gate',
        at: [15, 1, -7],
        moving: true,
        parts: [{ shape: { type: 'torus', radius: 0.4, tube: 0.05 }, surface: 'carpet' }],
      },
    ],
  })
  const paint = createFrcMaterials()
  const view = importedField(field, paint)
  try {
    expect(meshes(view.fixed!)).toHaveLength(2)
    const parts = meshes(view.root)
    expect(parts).toHaveLength(3)
    const clear = parts.find((part) => part.material === paint.get('acrylic'))!
    expect(clear.castShadow).toBeFalse()
    const box = new T.Box3().setFromObject(view.root)
    expect(box.min.x).toBeCloseTo(10.88)
    expect(box.max.x).toBeCloseTo(15.45)
    expect(new T.Box3().setFromObject(clear).getCenter(new T.Vector3()).toArray()).toEqual([
      11, 1, -6,
    ])
    const posts = parts.find((part) => part.material === paint.get('aluminum')) as T.InstancedMesh
    expect(posts.count).toBe(2)
    expect(posts.castShadow).toBeTrue()
    const gate = parts.find((part) => part.material === paint.get('carpet'))!
    view.setFixtures({ gate: { position: [14, 2, -7], rotation: [0, 0, 0, 1] } })
    expect(gate.getWorldPosition(new T.Vector3()).toArray()).toEqual([14, 2, -7])
    view.setFixtures({})
    expect(gate.getWorldPosition(new T.Vector3()).toArray()).toEqual([15, 1, -7])
  } finally {
    view.dispose()
    paint.dispose()
  }
})

test('activation alone binds the centered carpet and disposal respects the next field and shared paint', () => {
  const paint = createFrcMaterials()
  const before = [ground.groundLight.value, ground.groundWear.value]
  const view = importedField(compile(cad), paint)
  const stage = new T.Group()
  stage.add(view.root)
  const steel = paint.get('steel')
  let borrowed = 0
  steel.addEventListener('dispose', () => borrowed++)
  steel.normalMap!.addEventListener('dispose', () => borrowed++)
  const releases: string[] = []
  try {
    expect(ground.groundLight.value).toBe(before[0])
    expect(ground.groundWear.value).toBe(before[1])
    view.layCarpet()
    const light = ground.groundLight.value as T.DataTexture
    const wear = ground.groundWear.value as T.DataTexture
    const { width, height, data } = light.image
    const level = (x: number) =>
      data![4 * ((height / 2) * width + Math.floor((0.5 + x / carpetSize.x) * width))]
    expect(level(-2)).toBeLessThan(65)
    expect(level(0)).toBeGreaterThan(160)
    for (const texture of [light, wear])
      texture.addEventListener('dispose', () => releases.push(texture.uuid))
    for (const part of meshes(view.root)) {
      part.geometry.addEventListener('dispose', () => releases.push(part.geometry.uuid))
      if (part instanceof T.InstancedMesh)
        part.addEventListener('dispose', () => releases.push(part.uuid))
    }
    const next = importedField(compile({}), paint)
    try {
      expect(ground.groundLight.value).toBe(light)
      expect(ground.groundWear.value).toBe(wear)
      next.layCarpet()
      const active = [ground.groundLight.value, ground.groundWear.value]
      view.dispose()
      view.dispose()
      view.layCarpet()
      expect(stage.children).toHaveLength(0)
      expect(ground.groundLight.value).toBe(active[0])
      expect(ground.groundWear.value).toBe(active[1])
      expect(releases).toHaveLength(6)
      expect(new Set(releases).size).toBe(6)
      expect(borrowed).toBe(0)
      expect(paint.get('steel')).toBe(steel)
    } finally {
      next.dispose()
    }
    expect(ground.groundLight.value).toBeNull()
    expect(ground.groundWear.value).toBeNull()
  } finally {
    view.dispose()
    paint.dispose()
    ground.groundLight.value = before[0]
    ground.groundWear.value = before[1]
  }
  expect(borrowed).toBe(2)
})
