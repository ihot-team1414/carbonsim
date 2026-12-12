import * as T from 'three'
import { FIELD_CENTER_X, FIELD_CENTER_Z } from './fieldLayout'

// Integrate a Gaussian volume along the visible length of a camera ray.
// The light banks favour a slight diagonal. Shearing the ray into the
// space of the beam reduces the integral to two smooth endpoint samples.
const shafts = /* glsl */ `
  uniform sampler2D sceneDepth;
  uniform mat4 clipToView,eyeToWorld;
  uniform vec3 arenaCenter;
  float scatter(vec3 origin,vec3 delta) {
    vec3 scale=vec3(.89,.38,.78);
    vec3 o=origin*scale;
    vec3 d=delta*scale;
    float len=max(.0001,length(d));
    d/=len;
    float t=-dot(o,d);
    vec3 radius=o+t*d;
    // Approximate erf at the entry and exit of the segment.
    vec2 s=vec2(t,len-t);
    vec2 integral=s*inversesqrt(1.+1.273*s*s);
    return exp(-dot(radius,radius))*(integral.x+integral.y);
  }
  vec3 inScattering(){
    float depth=texture2D(sceneDepth,coord).x;
    vec4 view=clipToView*vec4(coord*2.-1.,depth*2.-1.,1.);
    vec3 delta=mat3(eyeToWorld)*(view.xyz/view.w);
    vec3 origin=eyeToWorld[3].xyz-arenaCenter;
    // Keep the field map clear when looking straight down.
    float side=1.-smoothstep(.62,.96,abs(eyeToWorld[2].y));
    origin.xz+=origin.y*vec2(.26,-.19);
    delta.xz+=delta.y*vec2(.26,-.19);
    origin.y-=2.25;
    float mist=scatter(origin,delta)
      +scatter(origin-vec3(6.,0.,0.),delta)
      +scatter(origin+vec3(6.,0.,0.),delta);
    return vec3(.003,.004,.006)*side*mist;
  }
`

// One geometry pass. Keep the depth resolve optional on lower-end hardware.
export function createFinish(renderer: T.WebGLRenderer, atmosphere: boolean) {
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
    resolveDepthBuffer: atmosphere,
    depthTexture: atmosphere ? new T.DepthTexture(1, 1) : null,
  })
  const size = new T.Vector2()
  const uniforms = {
    beauty: { value: frame.texture },
    sceneDepth: { value: frame.depthTexture },
    clipToView: { value: new T.Matrix4() },
    eyeToWorld: { value: new T.Matrix4() },
    arenaCenter: { value: new T.Vector3(FIELD_CENTER_X, 0, FIELD_CENTER_Z) },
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
    vertexShader,uniforms,toneMapped:true,depthTest:false,depthWrite:false,
    fragmentShader: `
      varying vec2 coord;
      uniform sampler2D beauty;
      uniform vec2 center;
      ${atmosphere ? shafts : ''}
      void main(){
      vec3 c=texture2D(beauty,coord).rgb;
      ${atmosphere ? 'c+=inScattering();' : ''}
      vec2 p=(coord-center)*vec2(.91,1.);
      float edge=smoothstep(.12,.8,length(p));
      c*=1.-.4*edge;
      // Preserve detail in dark carbon and avoid dyeing the white tape.
      c=c*vec3(1.008,1.004,1.)+vec3(.002,.0022,.0026);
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
    uniforms.clipToView.value.copy(camera.projectionMatrixInverse)
    uniforms.eyeToWorld.value.copy(camera.matrixWorld)
    renderer.setRenderTarget(null)
    renderer.render(quad, lens)
  }
}
