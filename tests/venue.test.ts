import { expect, test } from 'bun:test'
import * as T from 'three'
import { createVenue } from '../src/2023/renderer/venue'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz } from '../src/2023/fieldLayout'

test('one static riser batch shades the feet of all eight seats in each bank', () => {
  const scene = new T.Scene()
  createVenue(scene)
  const risers = scene.getObjectByName('Venue · seating platforms') as T.InstancedMesh
  expect(risers.count).toBe(20)
  expect(risers.castShadow).toBe(false)
  expect(risers.receiveShadow).toBe(false)
  const { position, normal, color } = risers.geometry.attributes
  const matrix = new T.Matrix4()
  risers.getMatrixAt(0, matrix)
  const size = new T.Vector3().setFromMatrixScale(matrix)
  const sample = (x: number, z: number) => {
    let nearest = Infinity
    let light = NaN
    for (let i = 0; i < position.count; i++) {
      if (normal.getY(i) < 1) continue
      const d = Math.hypot(position.getX(i) * size.x - x, (position.getZ(i) + 0.5) * size.z - z)
      if (d < nearest) {
        nearest = d
        light = color.getX(i)
      }
    }
    return light
  }
  for (let i = 0; i < 8; i++) {
    const x = (i - 3.5) * 0.5
    const foot = sample(x, 0.54)
    expect(foot).toBeGreaterThan(0)
    expect(foot).toBeLessThan(sample(x, 0.08) / 2)
    expect(foot).toBeLessThan(sample(x + 0.23, 0.54))
  }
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
