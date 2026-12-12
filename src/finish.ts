import * as T from 'three'

// Opposing depth slopes cancel on a plane, including the tilted station.
// Restrict the search to nearby geometry so the arm cannot draw a dark
// silhouette on the carpet beneath it. No neighbouring colour is sampled.
const contacts = /* glsl */ `
  uniform sampler2D sceneDepth;
  uniform vec2 depthScale, pixelScale;
  float distanceAt(vec2 uv) {
    return depthScale.x / (depthScale.y - texture2D(sceneDepth,uv).r);
  }
  float crease(vec2 offset, float depth, float radius) {
    vec2 dz = depth - vec2(distanceAt(coord+offset),distanceAt(coord-offset));
    float extent = max(abs(dz.x),abs(dz.y));
    vec2 slope = dz * inversesqrt(dz*dz + radius*radius);
    return max(0.,slope.x+slope.y-.09)*(1.-smoothstep(.045,.115,extent));
  }
  float contactLight() {
    float depth = distanceAt(coord);
    if(depth > 13.) return 1.;
    // Separate a short contact core from the softer surrounding shadow.
    // Cap screen reach at close range to avoid projecting the pattern
    // of individual depth taps onto the intake rollers.
    vec2 uv = pixelScale/max(depth,2.5);
    float narrow = crease(vec2(.008*uv.x,0.),depth,.008)
                 + crease(vec2(0.,.008*uv.y),depth,.008);
    float wide = crease(.016*uv,depth,.02263)
               + crease(.016*uv*vec2(1.,-1.),depth,.02263);
    float blocked = min(.44,.145*narrow+.10*wide);
    return 1.-blocked*(1.-smoothstep(8.,13.,depth));
  }
`

// One geometry pass. Keep the depth resolve optional on lower-end hardware.
export function createFinish(renderer: T.WebGLRenderer, contactsEnabled: boolean) {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const samples: Int32Array | null = renderer.extensions.has('EXT_color_buffer_float')
    ? gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES)
    : null
  if (!samples?.length) {
    return (scene: T.Scene, camera: T.PerspectiveCamera) => renderer.render(scene, camera)
  }
  const frame = new T.WebGLRenderTarget(1, 1, {
    type: T.HalfFloatType,
    samples: Math.min(4, samples[0]),
    resolveDepthBuffer: contactsEnabled,
    depthTexture: contactsEnabled ? new T.DepthTexture(1, 1) : null,
  })
  const size = new T.Vector2()
  const uniforms = {
    beauty: { value: frame.texture },
    sceneDepth: { value: frame.depthTexture },
    depthScale: { value: new T.Vector2() },
    pixelScale: { value: new T.Vector2() },
    center: { value: new T.Vector2(0.5, 0.5) },
  }
  const vertexShader = `
    varying vec2 coord;
    void main(){
      coord=uv;
      gl_Position=vec4(position.xy,0.,1.);
    }`
  // Resolve MSAA in linear light, then tone-map each pixel independently.
  // Sampling adjacent highlights here creates halos on thin CAD edges.
  const finish = new T.ShaderMaterial({
    vertexShader,
    uniforms,
    toneMapped: true,
    depthTest: false,
    depthWrite: false,
    fragmentShader: `
      varying vec2 coord;
      uniform sampler2D beauty;
      uniform vec2 center;
      ${contactsEnabled ? contacts : ''}
      void main(){
      vec3 c=texture2D(beauty,coord).rgb;
      ${contactsEnabled ? 'c*=contactLight();' : ''}
      vec2 p=(coord-center)*vec2(.91,1.);
      float edge=smoothstep(.12,.8,length(p));
      c*=1.-.32*edge;
      // Preserve detail in dark carbon and avoid dyeing the white tape.
      c=c*vec3(1.008,1.004,1.)+vec3(.001,.0012,.0015);
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <dithering_fragment>
    }`,
  })
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), finish)
  quad.frustumCulled = false
  const lens = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  return (scene: T.Scene, camera: T.PerspectiveCamera) => {
    renderer.getDrawingBufferSize(size)
    const w = size.x,
      h = size.y
    if (!w || !h) return
    if (frame.width !== w || frame.height !== h) {
      frame.setSize(w, h)
    }
    const proj = camera.projectionMatrix.elements
    uniforms.center.value.set(0.5 - 0.5 * proj[8], 0.5 - 0.5 * proj[9])
    renderer.setRenderTarget(frame)
    renderer.render(scene, camera)
    const { near, far } = camera
    uniforms.depthScale.value.set((near * far) / (far - near), far / (far - near))
    uniforms.pixelScale.value.set(0.5 * proj[0], 0.5 * proj[5])
    renderer.setRenderTarget(null)
    renderer.render(quad, lens)
  }
}
