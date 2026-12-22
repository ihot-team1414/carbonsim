import { expect, test } from 'bun:test'
import * as T from 'three'
import { createVenue } from '../src/2023/renderer/venue'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz } from '../src/2023/fieldLayout'

test('only lightweight walls and lighting surround the carpet', () => {
  const scene = new T.Scene()
  createVenue(scene)
  expect(scene.getObjectByName('Venue · crowd')).toBeUndefined()
  expect(scene.getObjectByName('Venue · seating platforms')).toBeUndefined()
  let triangles = 0
  scene.traverse((object) => {
    if (!(object instanceof T.Mesh)) return
    const g = object.geometry
    const count = g.index?.count ?? g.attributes.position.count
    triangles += (count / 3) * (object instanceof T.InstancedMesh ? object.count : 1)
    expect(object.castShadow).toBe(false)
    expect(object.receiveShadow).toBe(false)
  })
  // Count all four walls, including instanced trusses, before camera culling.
  expect(scene.getObjectsByProperty('name', 'Venue · drape and truss')).toHaveLength(4)
  expect(triangles).toBeLessThan(100_000)
})

test('venue stays clear of the playing area when the camera leaves the hall', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const update = createVenue(scene)
  scene.updateMatrixWorld()
  const ray = new T.Raycaster()
  for (const [x, y, z] of [
    [0, 21, 0.02],
    [0, 60, 0.06],
    [0, 3, 10],
    [0, 2, -12],
    [16, 1, 0],
    [-18, 4, 0],
    [17, 4, 16],
    [-17, 2, -16],
    [-5, 2, -9],
    [6, 1, 6.5],
  ]) {
    camera.position.set(cx + x, y, cz + z)
    update(camera)
    const visible = scene.children.filter((o) => o.visible)
    expect(visible.length).toBeGreaterThanOrEqual(2)
    for (const gx of [-8.28, 0, 8.28]) {
      for (const gz of [-4.01, 0, 4.01]) {
        const delta = new T.Vector3(cx + gx, 0.4, cz + gz).sub(camera.position)
        ray.far = delta.length()
        ray.set(camera.position, delta.normalize())
        expect(ray.intersectObjects(visible)).toHaveLength(0)
      }
    }
  }
})
