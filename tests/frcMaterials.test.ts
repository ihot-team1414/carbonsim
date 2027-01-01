import { expect, test } from 'bun:test'
import * as T from 'three'
import { materialIds, materials } from '../shared/materials'
import { drape } from '../shared/view/cloth'
import { createFrcMaterials } from '../shared/view/frcMaterials'
import { ground } from '../shared/view/ground'

function compile(material: T.MeshStandardMaterial, skinning = false) {
  const shader = {
    ...T.ShaderLib.physical,
    skinning,
    uniforms: { ...T.ShaderLib.physical.uniforms },
  } as T.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  return shader
}

test('each contact preset keeps its sRGB finish and shares draws across colours', () => {
  const kit = createFrcMaterials()
  const programs = new Map<string, string>()
  const textures = new Set<T.DataTexture>()
  for (const id of materialIds) {
    const { name, color, metalness, roughness } = materials[id]
    const material = kit.get(id)
    expect(material).toBeInstanceOf(T.MeshStandardMaterial)
    expect(material.name).toBe(name)
    expect(material.color.getHex()).toBe(color)
    expect(material.metalness).toBe(metalness)
    expect(material.roughness).toBe(roughness)
    expect(kit.get(id, color)).toBe(material)
    const black = kit.get(id, 0)
    expect(black.color.getHex()).toBe(0)
    expect(black.normalMap).toBe(material.normalMap)
    expect(black.customProgramCacheKey()).toBe(material.customProgramCacheKey())
    const shader = compile(material)
    const key = material.customProgramCacheKey()
    const source = shader.vertexShader + shader.fragmentShader
    // A cache key must never send a previously compiled shader to a different
    // treatment, even when the underlying Three feature flags are identical.
    if (programs.has(key)) expect(source).toBe(programs.get(key)!)
    programs.set(key, source)
    textures.add(material.normalMap as T.DataTexture)
    if (shader.uniforms.frcFolds) textures.add(shader.uniforms.frcFolds.value)
  }
  expect(programs.size).toBeLessThan(materialIds.length / 2)
  let bytes = 0
  for (const texture of textures) {
    expect(texture).toBeInstanceOf(T.DataTexture)
    expect(texture.colorSpace).toBe(T.NoColorSpace)
    expect(texture.wrapS).toBe(T.RepeatWrapping)
    expect(texture.wrapT).toBe(T.RepeatWrapping)
    expect(texture.generateMipmaps).toBe(true)
    expect(texture.minFilter).toBe(T.LinearMipmapLinearFilter)
    expect(Math.min(texture.repeat.x, texture.repeat.y)).toBeGreaterThan(1)
    bytes += texture.image.data!.byteLength
  }
  expect(bytes).toBeLessThan(2 * 1024 * 1024)
  kit.dispose()
})

test('robot paint can add printed bumper folds and change stock within a single skin', () => {
  const kit = createFrcMaterials()
  const bumper = drape(kit.get('bumper', 0xffffff).clone())
  const printed = compile(bumper)
  expect(printed.fragmentShader).toContain('normal=raised(')
  expect(printed.fragmentShader).toContain('material.sheenColor *=')
  const rail = kit.get('aluminum').clone()
  expect(compile(rail).uniforms.frcMolded).toBeUndefined()
  const robot = compile(rail, true)
  expect(robot.uniforms.frcMolded.value).toBe(kit.get('abs').normalMap)
  expect(robot.fragmentShader).toContain('#define FRC_MIXED')
  expect(robot.uniforms.lampVolume).toBe(ground.lampVolume)
  bumper.dispose()
  rail.dispose()
  kit.dispose()
})

test('a cloned finish retains the venue, the metre projection and physical response', () => {
  const kit = createFrcMaterials()
  for (const id of ['bumper', 'steel', 'acrylic', 'gaffer', 'algae', 'fuel'] as const) {
    const original = kit.get(id)
    const copy = original.clone()
    expect(copy.normalMap).toBe(original.normalMap)
    expect(copy.customProgramCacheKey()).toBe(original.customProgramCacheKey())
    const shader = compile(copy)
    const first = compile(original)
    expect(shader.fragmentShader).toBe(first.fragmentShader)
    expect(shader.vertexShader).toBe(first.vertexShader)
    expect(shader.uniforms.frcVariation.value).toEqual(first.uniforms.frcVariation.value)
    expect(shader.uniforms.frcRepeat.value).toEqual(first.uniforms.frcRepeat.value)
    expect(shader.uniforms.frcFolds?.value).toBe(first.uniforms.frcFolds?.value)
    expect(shader.uniforms.lampVolume).toBe(ground.lampVolume)
    expect(shader.uniforms.fine).toBe(ground.fine)
    expect(shader.fragmentShader.match(/#define UNDER_LAMPS/g)).toHaveLength(1)
    expect(shader.vertexShader).toContain('mat3(instanceMatrix)')
    expect(shader.vertexShader).toContain('position * metres')
    expect(shader.fragmentShader).toContain('roughnessFactor +=')
  }
  expect(compile(kit.get('gaffer')).uniforms.groundWear).toBe(ground.groundWear)
  expect((kit.get('steel') as T.MeshPhysicalMaterial).anisotropy).toBeGreaterThan(0)
  expect((kit.get('bumper') as T.MeshPhysicalMaterial).sheen).toBeGreaterThan(0)
  kit.dispose()
})

test('felt bonds, pebbled rubber, crosshatched rubber and foam remain distinct', () => {
  const kit = createFrcMaterials()
  const cargo = kit.get('cargo')
  const tennis = kit.get('tennis')
  const orange = kit.get('cargo2019')
  const algae = kit.get('algae')
  expect(cargo.normalMap).toBe(tennis.normalMap)
  expect(cargo.normalMap).toBe(kit.get('felt').normalMap)
  expect(cargo.customProgramCacheKey()).toBe(tennis.customProgramCacheKey())
  expect(cargo.customProgramCacheKey()).not.toBe(orange.customProgramCacheKey())
  expect(algae.customProgramCacheKey()).toBe(orange.customProgramCacheKey())
  expect(orange.normalMap).not.toBe(algae.normalMap)
  expect(kit.get('fuel').normalMap).toBe(kit.get('foam').normalMap)
  // Sample a run down each diagonal cut and across the raised diamonds.
  const { image } = algae.normalMap as T.DataTexture
  const pixels = image.data as Uint8Array
  const dye = (x: number, y: number) => pixels[(y * image.width + x) * 4 + 2]
  for (let x = 0; x < 64; x += 16) {
    expect(dye(x, 0)).toBeGreaterThan(dye(x + 4, 4))
    expect(dye(x, 0)).toBeGreaterThan(dye(x + 12, 4))
  }
  kit.dispose()
})

test('clear stock and open mesh pass light through without a second render pass', () => {
  const kit = createFrcMaterials()
  for (const id of ['acrylic', 'polycarbonate', 'net'] as const) {
    const material = kit.get(id) as T.MeshPhysicalMaterial
    expect(material.transparent).toBe(true)
    expect(material.depthWrite).toBe(false)
    expect(material.forceSinglePass).toBe(true)
    expect(material.side).toBe(T.DoubleSide)
    expect(material.transmission).toBe(0)
    if (id !== 'net') expect(material.opacity).toBeLessThan(0.1)
  }
  expect(compile(kit.get('net')).fragmentShader).toContain('discard')
  expect(kit.get('nylon').depthWrite).toBe(true)
  kit.dispose()
})

test('a rack of balls reuses its skin and releases every borrowed texture once', () => {
  const kit = createFrcMaterials()
  const fuel = kit.get('fuel')
  for (let i = 0; i < 504; i++) expect(kit.get('fuel')).toBe(fuel)
  const red = kit.get('bumper', 0xc12335)
  const blue = kit.get('bumper', 0x123aca)
  const folds = compile(red).uniforms.frcFolds.value
  expect(compile(blue).uniforms.frcFolds.value).toBe(folds)
  const released: string[] = []
  for (const resource of [fuel, red, blue, fuel.normalMap!, red.normalMap!, folds])
    resource.addEventListener('dispose', () => released.push(resource.uuid))
  kit.dispose()
  kit.dispose()
  expect(released).toHaveLength(6)
  expect(new Set(released).size).toBe(6)
  expect(() => kit.get('fuel')).toThrow(/disposed/)
  // Request order and the previous scene cannot affect the next scene's grain.
  const next = createFrcMaterials()
  for (const [a, b] of [
    [red, next.get('bumper')],
    [fuel, next.get('fuel')],
  ]) {
    expect(b.normalMap).not.toBe(a.normalMap)
    const data = (m: T.MeshStandardMaterial) =>
      (m.normalMap as T.DataTexture).image.data as Uint8Array
    expect(Buffer.compare(data(a), data(b))).toBe(0)
  }
  next.dispose()
})
