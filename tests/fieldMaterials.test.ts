import { expect, test } from 'bun:test'
import * as T from 'three'
import { createField } from '../src/2023/renderer/field'
import { fieldMaterial, floorIrradiance } from '../src/2023/renderer/fieldMaterials'
import { createTerrain } from '../src/2023/renderer/terrainModel'

test('field and station finishes share small mipmapped textures without a DOM', () => {
  const scene = new T.Scene()
  createField(scene, new T.Group(), new T.Group(), new T.Group())
  createTerrain(scene)
  const maps = new Set<T.DataTexture>()
  scene.traverse((o) => {
    if (o instanceof T.Mesh && o.material.normalMap) maps.add(o.material.normalMap)
  })
  expect(maps.size).toBe(5)
  for (const map of maps) {
    expect(map).toBeInstanceOf(T.DataTexture)
    expect(map.image.data?.byteLength).toBeLessThanOrEqual(128 * 128 * 4)
    expect(map.generateMipmaps).toBe(true)
    expect(map.minFilter).toBe(T.LinearMipmapLinearFilter)
  }
  const wall = scene.getObjectByName('wall · clear') as T.Mesh<
    T.BufferGeometry,
    T.MeshStandardMaterial
  >
  expect(wall.castShadow).toBe(false)
  expect(wall.material.depthWrite).toBe(false)
  expect(wall.material.opacity).toBeLessThan(0.1)
  expect(wall.material.metalness).toBe(0)
})

test('cloned bay finishes keep projection and the glass reflection shader', () => {
  for (const surface of ['rail', 'steel', 'pole', 'ramp', 'glass', 'tape'] as const) {
    const source = fieldMaterial(surface)
    if (surface === 'glass') source.side = T.DoubleSide
    const copy = source.clone()
    expect(copy.normalMap).toBe(source.normalMap)
    if (surface === 'glass') {
      expect(copy.side).toBe(T.DoubleSide)
      expect(copy.forceSinglePass).toBe(true)
    }
    const shader = { ...T.ShaderLib.standard } as T.WebGLProgramParametersWithUniforms
    copy.onBeforeCompile(shader, {} as T.WebGLRenderer)
    expect(shader.vertexShader).toContain('planeUV')
    expect(shader.fragmentShader).toContain('texture2D(normalMap, vNormalMapUv)')
    expect(shader.fragmentShader.includes('totalSpecular /')).toBe(surface === 'glass')
    expect(shader.fragmentShader.includes(floorIrradiance)).toBe(surface !== 'glass')
  }
})
