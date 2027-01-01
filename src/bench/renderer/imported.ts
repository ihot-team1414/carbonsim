import * as T from 'three'
import type { GameField } from '../../../shared/game'
import type { compileFieldPackage, FieldMesh } from '../../../shared/game/fieldPackage'
import type { createFrcMaterials } from '../../../shared/view/frcMaterials'
import { gameFieldModel } from '../../../shared/view/gameField'
import { fieldCarpet } from '../../../shared/view/gameHall'
import { ground } from '../../../shared/view/ground'
import type { FieldView } from './view'

// STEP splits vertices at patch boundaries. STL can share a vertex across all
// sides of a box. Keep the original seams and split sharp folds in welded stock
// while letting the highlights on a tube run smoothly around its circumference.
const crease = Math.cos(Math.PI / 5)

function triangles(
  { positions, indices }: FieldMesh,
  ranges: FieldMesh['groups'],
  first: Int32Array,
  fixed: boolean,
) {
  // Each source vertex heads a short list of normals, one per smooth patch.
  // Reset only this batch's vertices even on a field with many moving parts.
  let size = 0
  for (const { start, count } of ranges) {
    size += count
    for (let i = start; i < start + count; i++) first[indices[i]] = -1
  }
  const index = new Uint32Array(size)
  const sources = new Uint32Array(size)
  const normals = new Float32Array(3 * size)
  const next = new Int32Array(size)
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  const face = new T.Vector3(),
    normal = new T.Vector3()
  const dots = [0, 0, 0]
  let vertices = 0,
    used = 0
  for (const { start, count, surface } of ranges) {
    for (let i = start; i < start + count; i += 3) {
      a.fromArray(positions, 3 * indices[i])
      b.fromArray(positions, 3 * indices[i + 1])
      c.fromArray(positions, 3 * indices[i + 2])
      // The stage already draws the photographed pile at floor level.
      if (
        fixed &&
        surface === 'carpet' &&
        Math.max(Math.abs(a.y), Math.abs(b.y), Math.abs(c.y)) < 1e-5
      )
        continue
      const ab = b.sub(a),
        ac = c.sub(a)
      const area = face.crossVectors(ab, ac).length()
      if (!area) continue
      face.divideScalar(area)
      // Weight by the corner angle, so a diagonal through a quad doesn't
      // pull one end of a highlight towards the extra adjacent triangle.
      dots[0] = ab.dot(ac)
      dots[1] = ab.lengthSq() - dots[0]
      dots[2] = ac.lengthSq() - dots[0]
      for (let j = 0; j < 3; j++) {
        const source = indices[i + j]
        let v = first[source]
        while (v !== -1) {
          normal.fromArray(normals, 3 * v)
          if (normal.dot(face) >= crease * normal.length()) break
          v = next[v]
        }
        if (v === -1) {
          v = vertices++
          next[v] = first[source]
          first[source] = v
          sources[v] = source
        }
        index[used++] = v
        const angle = Math.atan2(area, dots[j])
        normals[3 * v] += angle * face.x
        normals[3 * v + 1] += angle * face.y
        normals[3 * v + 2] += angle * face.z
      }
    }
  }
  if (!used) return
  const points = new Float32Array(3 * vertices)
  for (let i = 0; i < vertices; i++) a.fromArray(positions, 3 * sources[i]).toArray(points, 3 * i)
  const geometry = new T.BufferGeometry()
  const faces = index.subarray(0, used)
  geometry.setIndex(new T.BufferAttribute(vertices < 65536 ? new Uint16Array(faces) : faces, 1))
  geometry.setAttribute('position', new T.BufferAttribute(points, 3))
  geometry.setAttribute(
    'normal',
    new T.BufferAttribute(vertices === size ? normals : normals.slice(0, 3 * vertices), 3),
  )
  geometry.normalizeNormals()
  return geometry
}

export function importedField(
  field: ReturnType<typeof compileFieldPackage>,
  paint: ReturnType<typeof createFrcMaterials>,
) {
  const { mesh, terrain } = field.package
  // The package reader checks both fixture and terrain surfaces against the
  // catalog. The physics library alone allows arbitrary surface names.
  const fixtures = field.physics.fixtures as GameField['fixtures']
  const panels = new Set(terrain?.map((panel) => panel.id))
  // Keep the shared model's moving frames even when CAD replaces the solids.
  const visible = mesh
    ? fixtures
        .filter((f) => f.moving || f.rollers?.length || panels.has(f.id))
        .map((f) => (panels.has(f.id) ? f : { ...f, parts: [] }))
    : fixtures
  const model = gameFieldModel({ walls: field.walls, fixtures: visible }, paint)
  const { root, fixed } = model
  root.name = field.name
  const owned: T.BufferGeometry[] = []
  function addCad(mesh: FieldMesh) {
    // Each named moving frame is a sibling of the fixed group. All static
    // ranges with the same finish can share a draw regardless of fixture id.
    const frames = new Map(root.children.filter((c) => c !== fixed).map((c) => [c.name, c]))
    const batches = new Map<string, { parent: T.Object3D; ranges: FieldMesh['groups'] }>()
    for (const group of mesh.groups) {
      const parent = frames.get(group.fixture ?? '') ?? fixed
      const key = parent.id + '/' + group.surface
      const batch = batches.get(key)
      if (batch) batch.ranges.push(group)
      else batches.set(key, { parent, ranges: [group] })
    }
    const first = new Int32Array(mesh.positions.length / 3)
    for (const { parent, ranges } of batches.values()) {
      const geometry = triangles(mesh, ranges, first, parent === fixed)
      if (!geometry) continue
      owned.push(geometry)
      // All CAD vertices start in field metres. Undo the authored frame once
      // so both live poses and replay can set absolute world transforms.
      if (parent !== fixed) {
        parent.updateMatrix()
        geometry.applyMatrix4(parent.matrix.clone().invert())
      }
      const material = paint.get(ranges[0].surface)
      const part = new T.Mesh(geometry, material)
      part.name = material.name
      part.castShadow = !material.transparent
      part.receiveShadow = true
      part.layers.enable(1)
      parent.add(part)
    }
  }
  function releaseModel() {
    model.dispose()
    for (const geometry of owned) geometry.dispose()
  }
  // A failed import never returns a view for the scene to dispose.
  let carpet: ReturnType<typeof fieldCarpet>
  try {
    if (mesh) addCad(mesh)
    carpet = fieldCarpet({ walls: field.walls, fixtures })
  } catch (error) {
    releaseModel()
    throw error
  }
  let disposed = false
  return {
    root,
    fixed,
    setFixtures(poses) {
      model.update({ fixtures: poses })
    },
    layCarpet() {
      if (disposed) return
      ground.groundLight.value = carpet.light
      ground.groundWear.value = carpet.wear
    },
    dispose() {
      if (disposed) return
      disposed = true
      releaseModel()
      if (ground.groundLight.value === carpet.light) ground.groundLight.value = null
      if (ground.groundWear.value === carpet.wear) ground.groundWear.value = null
      carpet.dispose()
    },
  } satisfies FieldView
}
