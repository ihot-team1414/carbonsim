import * as T from 'three'
import { layerShader } from './cloth'
import { underLamps } from './ground'

// Capture the real rails, carpet, grids and walls in the HDR lighting rig.
// The fixed probe is prefiltered once. Projecting rays onto the arena box
// gives nearby steel parallax as the robot translates across the carpet.
export function arenaProbe(
  FIELD_CENTER_X: number,
  FIELD_CENTER_Z: number,
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  base: T.Group,
  exclude: T.Object3D[],
) {
  const origin = new T.Vector3(FIELD_CENTER_X, 1.05, FIELD_CENTER_Z)
  function capture() {
    const generator = new T.PMREMGenerator(renderer)
    const background = scene.background,
      fog = scene.fog
    const hidden = [base, ...exclude].filter((o) => o.visible)
    hidden.forEach((o) => (o.visible = false))
    scene.background = scene.environment
    scene.fog = null
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.needsUpdate = true
    try {
      return generator.fromScene(scene, 0, 0.04, 32, { position: origin, size: 256 }).texture
    } finally {
      renderer.shadowMap.autoUpdate = true
      scene.background = background
      scene.fog = fog
      hidden.forEach((o) => (o.visible = true))
      generator.dispose()
    }
  }
  // Keep the uniform object stable when the GPU loses its prefiltered map.
  const probe = { value: capture() }
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    probe.value = capture()
  })
  const ibl = T.ShaderChunk.envmap_physical_pars_fragment.replace(
    'vec4 envMapColor = textureLod( envMap, envMapRotation * reflectVec, roughnessToMip( roughness ) );',
    `
      vec3 P = cameraPosition - transpose(mat3(viewMatrix))*vViewPosition - probeCenter;
      vec3 halfSize=vec3(8.28,4.4,4.05);
      vec3 O = P-vec3(0.,3.35,0.);
      vec3 side = mix(-halfSize,halfSize,step(vec3(0.),reflectVec));
      vec3 farFace = (side-O) / (reflectVec+vec3(1.e-6));
      float travel=max(0.,min(min(farFace.x,farFace.y),farFace.z));
      vec3 hit = P + travel*reflectVec;
      float level=roughnessToMip(roughness);
      vec4 arena = textureLod(arenaMap,hit,level);
      vec4 sky = textureLod(envMap,envMapRotation * reflectVec,level);
      vec4 envMapColor=mix(arena,sky,.22+.78*smoothstep(.1,.5,reflectVec.y));
    `,
  )
  const seen = new Set<T.MeshStandardMaterial>()
  base.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const m = o.material
    if (
      !(m instanceof T.MeshStandardMaterial) ||
      seen.has(m) ||
      (m.metalness < 0.45 && !(m instanceof T.MeshPhysicalMaterial))
    )
      return
    seen.add(m)
    // Retain the difference between machined edges and the dull cast faces.
    if (m.metalness >= 0.45) m.roughness = T.MathUtils.clamp(m.roughness, 0.22, 0.42)
    layerShader(m, 'arena', (shader) => {
      shader.uniforms.arenaMap = probe
      shader.uniforms.probeCenter = { value: origin }
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <envmap_physical_pars_fragment>',
        'uniform samplerCube arenaMap; uniform vec3 probeCenter;\n' + ibl,
      )
    })
  })
}

// An off-axis camera fits just the square of the deck. The mirrored eye
// looks along local +Y with +X right and +Z up. The physical top surface
// itself is the near plane, so parts below the deck never leak through.
// This also works with a tilted chassis or an asymmetric panel viewport.
export function mirrorProjection(
  camera: T.PerspectiveCamera,
  world: T.Matrix4,
  eye: T.Vector3,
  half: number,
  top: number,
) {
  const local = eye.clone().applyMatrix4(world.clone().invert())
  const { x, z } = local
  const distance = local.y - top
  if (distance <= 0.002) return false
  camera.position.set(local.x, top - distance, local.z).applyMatrix4(world)
  camera.up.set(0, 0, 1).transformDirection(world)
  camera.lookAt(local.setY(top).applyMatrix4(world))
  camera.updateMatrixWorld()
  camera.near = distance
  camera.far = distance + 32
  camera.projectionMatrix.makePerspective(
    -half - x,
    half - x,
    half - z,
    -half - z,
    camera.near,
    camera.far,
  )
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  return true
}

export function createReflections(
  FIELD_CENTER_X: number,
  FIELD_CENTER_Z: number,
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  base: T.Group,
  deck: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial[] | T.MeshStandardMaterial>,
  exclude: T.Object3D[],
  half = 0.368,
) {
  arenaProbe(FIELD_CENTER_X, FIELD_CENTER_Z, renderer, scene, base, exclude)
  const camera = new T.PerspectiveCamera()
  // Keep instructional overlays and predicted paths out of the optical image.
  camera.layers.set(1)
  scene.traverse((o) => {
    if (
      o instanceof T.Light ||
      (o instanceof T.Mesh && o.material instanceof T.MeshStandardMaterial)
    )
      o.layers.enable(1)
  })
  const hdr = renderer.extensions.has('EXT_color_buffer_float')
  const rt = new T.WebGLRenderTarget(512, 512, {
    type: hdr ? T.HalfFloatType : T.UnsignedByteType,
    minFilter: T.LinearMipmapLinearFilter,
    generateMipmaps: true,
    anisotropy: 4,
  })
  deck.layers.disable(1)
  const surface = Array.isArray(deck.material) ? deck.material[0] : deck.material
  deck.geometry.computeBoundingBox()
  const top = deck.geometry.boundingBox!.max.y
  const weight = { value: 1 }
  // The mirror replaces the probe on this one sheet. Give it a separate
  // program, since the probe's key would match the other clear-coated parts.
  surface.customProgramCacheKey = () => 'deck-mirror'
  surface.onBeforeCompile = (shader) => {
    underLamps(shader)
    shader.vertexShader =
      'varying vec2 mirrorUv;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      mirrorUv=vec2(.5)+position.xz/${2 * half};
    `,
      )
    shader.uniforms.mirror = { value: rt.texture }
    shader.uniforms.mirrorOn = weight
    shader.fragmentShader =
      'varying vec2 mirrorUv; uniform sampler2D mirror; uniform float mirrorOn;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
        // Printed ink under a polished tinted sheet. Reflections strengthen
        // at grazing angles, while the artwork stays visible through the coat.
        float glancing=1.-clamp(dot(normal,geometryViewDir),0.,1.);
        float f=(.095+.87*pow(glancing,5.))*mirrorOn;
        vec3 mirrored=texture2D(mirror,mirrorUv,.55).rgb;
        outgoingLight=mix(outgoingLight,mirrored,f);
        #include <opaque_fragment>
      `,
      )
  }
  const frustum = new T.Frustum()
  const matrix = new T.Matrix4()
  return function render(cameraEye: T.PerspectiveCamera, beauty: () => void, live = true) {
    if (!live) {
      weight.value = 0
      beauty()
      return
    }
    cameraEye.updateMatrixWorld()
    deck.updateWorldMatrix(true, false)
    frustum.setFromProjectionMatrix(
      matrix.multiplyMatrices(cameraEye.projectionMatrix, cameraEye.matrixWorldInverse),
    )
    if (
      !frustum.intersectsObject(deck) ||
      !mirrorProjection(camera, deck.matrixWorld, cameraEye.position, half, top)
    ) {
      weight.value = 0
      beauty()
      return
    }
    weight.value = 1
    const previous = scene.background
    const previousTarget = renderer.getRenderTarget()
    const update = renderer.shadowMap.autoUpdate
    try {
      scene.background = scene.environment
      renderer.setRenderTarget(rt)
      renderer.shadowMap.autoUpdate = false
      renderer.render(scene, camera)
    } finally {
      renderer.shadowMap.autoUpdate = update
      renderer.setRenderTarget(previousTarget)
      scene.background = previous
    }
    beauty()
  }
}
