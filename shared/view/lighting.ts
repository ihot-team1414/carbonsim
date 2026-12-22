import * as THREE from 'three'

// Capture the overhead banks and side reflectors once. They appear in the
// brushed metal even when the camera is looking straight down at the field.
function reflections(renderer: THREE.WebGLRenderer) {
  const rig = new THREE.Scene()
  rig.background = new THREE.Color(0x40434a)
  const plane = new THREE.PlaneGeometry()
  const panel = (color: number, intensity: number) =>
    new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) })
  const key = panel(0xfff8ee, 20)
  const cool = panel(0xe1edff, 18)
  const bounce = panel(0xf5f7fa, 2.1)
  const strip = panel(0xeef5ff, 6)
  function bank(
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    aimX = 0,
  ) {
    const light = new THREE.Mesh(plane, mat)
    light.scale.set(w, h, 1)
    light.position.set(x, y, z)
    light.lookAt(aimX, 0, 0)
    rig.add(light)
  }
  for (const x of [-4.3, 0, 4.3]) {
    bank(key, x, 8, 3.6, 3.6, 1.04, x)
    bank(cool, x, 8, -3.6, 3.6, 1.04, x)
  }
  for (const side of [-1, 1]) {
    bank(bounce, 9 * side, 1.5, 0, 1.8, 5.6)
    // Long strip boxes break into bright streaks on shafts and rolled edges.
    bank(cool, 8 * side, 4.2, 0, 9, 0.62)
    bank(key, 0, 4, side * 8, 12, 0.54)
    bank(bounce, 0, 1.2, 9 * side, 8, 1.1)
    bank(strip, side * 4.5, 2.45, side * 6, 0.45, 3.8)
    bank(strip, -side * 5.9, 2.5, side * 4, 0.62, 3.3)
  }
  const generator = new THREE.PMREMGenerator(renderer)
  const map = generator.fromScene(rig, 0.022)
  generator.dispose()
  plane.dispose()
  for (const mat of [key, cool, bounce, strip]) mat.dispose()
  return map.texture
}

// Short, irregular tufts over a coarser heather. Mipmaps let the fine pile
// disappear naturally in the overhead shot without shimmering during motion.
export function floorTexture(surface: 'carpet' | 'concrete', width: number, depth: number) {
  const size = 512
  const pixels = new Uint8Array(size * size * 4)
  const flecks = new Float32Array(size * size)
  let seed = 2023
  for (let i = 0; i < flecks.length; i++) {
    seed = (seed * 16807) % 2147483647
    flecks[i] = seed / 2147483647 - 0.5
  }
  // Aligned tufts lie flatter in patches of compressed pile. Interpolate on
  // a periodic 20 x 80 mm grid so no boundary is visible when the tile repeats.
  function pile(x: number, y: number) {
    const u = x & ~7
    const v = y & ~31
    const row = (j: number) =>
      THREE.MathUtils.lerp(flecks[j + u], flecks[j + ((u + 8) % size)], (x - u) / 8)
    return THREE.MathUtils.lerp(row(v * size), row(((v + 32) % size) * size), (y - v) / 32)
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const previous = (i + flecks.length - size) % flecks.length
      const tuft = flecks[i] + 0.64 * flecks[previous]
      const heather = flecks[(y >> 2) * (size >> 2) + (x >> 2)]
      let shade = 189 + 61 * tuft + 34 * heather
      if (surface === 'concrete') {
        // Saw-cut expansion joints and exposed aggregate in the service aisle.
        const patch = flecks[(y >> 5) * (size >> 5) + (x >> 5)]
        shade = 211 + 42 * tuft + 19 * heather + 7 * patch
        if (x < 2 || y < 2) shade *= 0.48
        else if (x === 2 || y === 2) shade += 19
      }
      pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = Math.min(255, shade)
      pixels[i * 4 + 3] = surface === 'concrete' ? 255 : 128 + 240 * pile(x, y)
    }
  }
  const map = new THREE.DataTexture(pixels, size, size)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  if (surface === 'carpet') map.repeat.set(width / 1.28, depth / 1.28)
  else map.repeat.set(36 / 3.05, 28 / 3.05)
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}

export function arenaLights(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  cx: number,
  cz: number,
  house = 0x0f1319,
) {
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1.01
  scene.background = new THREE.Color(house)
  const fog = new THREE.Fog(house, 6, 31)
  scene.fog = fog
  scene.environment = reflections(renderer)
  scene.environmentIntensity = 0.62
  // Rendered textures have no CPU copy for three to re-upload after a reset.
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    scene.environment = reflections(renderer)
  })

  // One fixed shadow frustum for the entire field. Align the long edge with
  // field X to keep texel density high and prevent swimming while tracking.
  const key = new THREE.DirectionalLight(0xfff1e0, 3.2)
  key.target.position.set(cx, 0, cz)
  key.position.set(cx - 4.1, 12, cz + 4.6)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.bias = -0.00024
  key.shadow.normalBias = 0.003
  key.shadow.radius = 1.05
  key.shadow.intensity = 0.88
  const shadow = key.shadow.camera
  shadow.up.set(0, 0, -1)
  Object.assign(shadow, { left: -10.2, right: 10.2, bottom: -6.15, top: 6.75, near: 4, far: 24 })
  shadow.updateProjectionMatrix()
  scene.add(key, key.target)

  const rim = new THREE.DirectionalLight(0xcfe2ff, 1.55)
  rim.position.set(2.2, 1.7, -5)
  scene.add(rim, new THREE.HemisphereLight(0xeaf0ff, 0x8f8b86, 0.5))
  for (const offset of [-6, 0, 6]) {
    const pool = new THREE.PointLight(0xeef2ff, 18, 9.5)
    pool.position.set(cx + offset, 5.15, cz - 0.36)
    scene.add(pool)
  }
  return { fog, key }
}
