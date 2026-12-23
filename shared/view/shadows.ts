import * as T from 'three'

// Layers used only by the shadow camera. 0 is the scene and 1 the mirror.
const STATIC = 5, // casters in the baked map
  BAKED = 6, // the sheet that lays the baked depth into each frame
  BAKE = 7 // the camera of the bake itself, which sees no meshes
/** Layer for a simpler stand-in that only the shadow map should draw. */
export const SHADOW_ONLY = BAKED

const roots = new WeakMap<T.Scene, T.Object3D[]>()

/** Mark fixtures whose shadows can be reused between frames. Moving, hiding or
 * showing one rebakes the map. Anything that moves continuously, or deforms,
 * does not belong here. Call once, after the fixtures are complete. */
export function staticShadows(scene: T.Scene, ...fixtures: T.Object3D[]) {
  roots.set(scene, fixtures)
}

type Caster = { mesh: T.Mesh; chain: T.Object3D[]; matrix: T.Matrix4; shown: boolean }

// The CAD field casts most of the triangles in the shadow map and never moves.
// Keep its depth in a second map of the same size. Every frame starts from that
// depth, then three draws the robots and game pieces over it as usual. The
// nearest depth wins, so the result matches drawing every caster again.
export function createShadowCache(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  light: T.DirectionalLight,
) {
  const { shadow } = light
  const lens = shadow.camera.layers
  const everyFrame = lens.mask | (1 << BAKED)
  const eye = new T.Camera()
  eye.layers.set(BAKE)
  let casters: Caster[] | undefined
  let baked: T.WebGLRenderTarget
  let blank: T.WebGLRenderTarget
  let stale = true
  renderer.domElement.addEventListener('webglcontextrestored', () => (stale = true))

  function prepare(fixtures: T.Object3D[]) {
    const list: Caster[] = []
    for (const root of fixtures)
      root.traverse((mesh) => {
        if (!(mesh instanceof T.Mesh) || !mesh.castShadow) return
        const chain: T.Object3D[] = []
        for (let o: T.Object3D | null = mesh; o; o = o.parent) chain.push(o)
        mesh.layers.enable(STATIC)
        mesh.castShadow = false
        list.push({ mesh, chain, matrix: new T.Matrix4(), shown: false })
      })
    const { x, y } = shadow.mapSize
    // No comparison function, so the sheet can read the raw depth.
    baked = new T.WebGLRenderTarget(x, y, {
      depthTexture: new T.DepthTexture(x, y, T.UnsignedIntType),
    })
    blank = new T.WebGLRenderTarget(1, 1, { depthBuffer: false })
    const triangle = new T.BufferGeometry()
    triangle.setAttribute(
      'position',
      new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3),
    )
    const sheet = new T.Mesh(triangle, new T.MeshBasicMaterial({ side: T.DoubleSide }))
    sheet.name = 'Baked field shadows'
    sheet.frustumCulled = false
    sheet.castShadow = true
    sheet.layers.set(BAKED)
    sheet.customDepthMaterial = new T.ShaderMaterial({
      uniforms: { baked: { value: baked.depthTexture } },
      vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: `
        uniform highp sampler2D baked;
        void main(){
          gl_FragDepth=texelFetch(baked,ivec2(gl_FragCoord.xy),0).r;
          gl_FragColor=vec4(1.);
        }`,
    })
    scene.add(sheet)
    light.layers.enable(BAKE)
    return list
  }

  function bake(list: Caster[]) {
    const live = shadow.map
    const target = renderer.getRenderTarget()
    const background = scene.background
    try {
      for (const { mesh } of list) mesh.castShadow = true
      shadow.map = baked
      lens.set(STATIC)
      scene.background = null
      renderer.setRenderTarget(blank)
      renderer.render(scene, eye)
    } finally {
      for (const { mesh } of list) mesh.castShadow = false
      shadow.map = live
      lens.mask = everyFrame
      scene.background = background
      renderer.setRenderTarget(target)
    }
  }

  // World matrices must be current.
  return () => {
    if (!casters) {
      const fixtures = roots.get(scene)
      if (!fixtures) return
      casters = prepare(fixtures)
    }
    for (const caster of casters) {
      const shown = caster.chain.every((o) => o.visible)
      const moved = shown && !caster.matrix.equals(caster.mesh.matrixWorld)
      if (shown === caster.shown && !moved) continue
      caster.shown = shown
      caster.matrix.copy(caster.mesh.matrixWorld)
      stale = true
    }
    if (!stale) return
    bake(casters)
    stale = false
  }
}
