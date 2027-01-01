import * as T from 'three'

// Layers used only by the shadow camera. 0 is the scene and 1 the mirror.
const STATIC = 5, // casters in the baked map
  BAKED = 6, // the sheet that lays the baked depth into each frame
  BAKE = 7 // the camera of the bake itself, which sees no meshes
/** Layer for a simpler stand-in that only the shadow map should draw. */
export const SHADOW_ONLY = BAKED

const roots = new WeakMap<T.Scene, T.Object3D[]>()

/** Replace the scene's fixed fixtures after loading them. Pass none to clear.
 * Moving or hiding a fixture rebakes the map. Leave continuously moving or
 * deforming objects in the live pass. */
export function staticShadows(scene: T.Scene, ...fixtures: T.Object3D[]) {
  if (fixtures.length) roots.set(scene, fixtures)
  else roots.delete(scene)
}

type Caster = { mesh: T.Mesh; matrix: T.Matrix4; shown: boolean; mask: number }

function visibleIn(scene: T.Scene, mesh: T.Mesh) {
  for (let o: T.Object3D | null = mesh; o?.visible; o = o.parent) {
    if (o === scene) return true
  }
  return false
}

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
  // Robot stand-ins use this layer even before a field has been loaded.
  lens.enable(SHADOW_ONLY)
  const eye = new T.Camera()
  eye.layers.set(BAKE)
  let bound: T.Object3D[] | undefined
  const casters: Caster[] = []
  let sheet: T.Mesh | undefined
  let baked: T.WebGLRenderTarget
  let blank: T.WebGLRenderTarget
  let stale = false
  renderer.domElement.addEventListener('webglcontextrestored', () => (stale = true))

  function bind(fixtures: T.Object3D[] | undefined) {
    // A field can return later, or a previous caster can become dynamic.
    for (const { mesh } of casters) mesh.castShadow = true
    // A loader can add meshes before registering the same root again.
    let count = 0
    for (const root of fixtures ?? [])
      root.traverse((mesh) => {
        if (!(mesh instanceof T.Mesh) || !mesh.castShadow || mesh === sheet) return
        mesh.castShadow = false
        const previous = casters[count++]
        if (previous?.mesh === mesh) return
        if (previous) previous.mesh = mesh
        else casters.push({ mesh, matrix: new T.Matrix4(), shown: false, mask: mesh.layers.mask })
        stale = true
      })
    stale ||= count !== casters.length
    casters.length = count
    bound = fixtures
  }

  function prepare() {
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
    return sheet
  }

  function bake() {
    const live = shadow.map
    const target = renderer.getRenderTarget()
    const background = scene.background
    const layers = lens.mask
    try {
      for (const caster of casters) {
        const { mesh } = caster
        caster.mask = mesh.layers.mask
        mesh.layers.set(STATIC)
        mesh.castShadow = true
      }
      shadow.map = baked
      lens.set(STATIC)
      scene.background = null
      renderer.setRenderTarget(blank)
      renderer.render(scene, eye)
    } finally {
      for (const { mesh, mask } of casters) {
        mesh.castShadow = false
        mesh.layers.mask = mask
      }
      shadow.map = live
      lens.mask = layers
      scene.background = background
      renderer.setRenderTarget(target)
    }
  }

  // World matrices must be current.
  return () => {
    const fixtures = roots.get(scene)
    if (bound !== fixtures) bind(fixtures)
    let anyShown = false
    for (const caster of casters) {
      const shown = visibleIn(scene, caster.mesh)
      anyShown ||= shown
      const moved = shown && !caster.matrix.equals(caster.mesh.matrixWorld)
      if (shown === caster.shown && !moved) continue
      caster.shown = shown
      caster.matrix.copy(caster.mesh.matrixWorld)
      stale = true
    }
    if (!stale || (!sheet && !anyShown)) return
    // The lamp pass keeps sampling this same texture. Bake once with no
    // casters to clear its depth when the last fixture leaves the scene.
    sheet ??= prepare()
    sheet.visible = anyShown
    bake()
    stale = false
  }
}
