import { expect, test } from 'bun:test'
import * as T from 'three'
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js'
import { simplify } from '../shared/view/detailWorker'
import { createShadowCache, staticShadows } from '../shared/view/shadows'

test('a wire guard can cap simplification without changing the source mesh', async () => {
  await MeshoptSimplifier.ready
  const g = new T.SphereGeometry(0.22, 128, 96)
  const job = {
    id: g.id,
    points: Float32Array.from(g.attributes.position.array),
    shading: new Float32Array(g.attributes.position.count * 4),
    indices: Uint32Array.from(g.index!.array),
    limit: 0.0003,
  }
  const fine = simplify(job)
  const all = simplify({ ...job, limit: Infinity })
  expect(fine.map((x) => x.error)).toEqual([0.0003])
  expect(all.map((x) => x.error)).toEqual([0.0003, 0.0015])
  expect(fine[0].indices.length).toBeLessThan(job.indices.length)
  expect(all[1].indices.length).toBeLessThan(fine[0].indices.length)
  expect(all[1].indices.every((i) => i < g.attributes.position.count)).toBe(true)
  expect(job.indices).toEqual(Uint32Array.from(g.index!.array))
})

test('static shadows follow fixture transforms, visibility and graphics recovery only', () => {
  const scene = new T.Scene()
  const key = new T.DirectionalLight()
  const fixture = new T.Group()
  const fixed = new T.Mesh()
  fixture.add(fixed)
  const moving = new T.Mesh()
  fixed.castShadow = moving.castShadow = true
  scene.add(key, fixture, moving)
  const canvas = new EventTarget()
  const screen = new T.WebGLRenderTarget(2, 2)
  let target = screen
  let bakes = 0
  const renderer = {
    domElement: canvas,
    getRenderTarget: () => target,
    setRenderTarget: (next: T.WebGLRenderTarget) => {
      target = next
    },
    render: () => {
      expect(fixed.castShadow).toBe(true)
      expect(key.shadow.camera.layers.test(moving.layers)).toBe(false)
      bakes++
    },
  } as unknown as T.WebGLRenderer
  const update = createShadowCache(scene, renderer, key)
  update()
  expect(bakes).toBe(0)
  staticShadows(scene, fixture)
  const frame = () => {
    scene.updateMatrixWorld()
    update()
    expect(target).toBe(screen)
    expect(fixed.castShadow).toBe(false)
    expect(moving.castShadow).toBe(true)
    return bakes
  }
  expect(frame()).toBe(1)
  moving.position.z = 3
  expect(frame()).toBe(1)
  fixture.position.x = 1
  expect(frame()).toBe(2)
  fixture.visible = false
  expect(frame()).toBe(3)
  expect(frame()).toBe(3)
  fixture.visible = true
  expect(frame()).toBe(4)
  canvas.dispatchEvent(new Event('webglcontextrestored'))
  expect(frame()).toBe(5)
  expect(frame()).toBe(5)
})
