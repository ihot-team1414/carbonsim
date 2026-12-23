import * as T from 'three'
import { carpetSize, ground, lampLevels } from './ground'
import { fieldLamps } from './rig'

// Two dozen lamps cross the field, so a robot throws two dozen faint shadows
// that only add up to a dark one underneath it. The shadow map already holds
// the height of everything that moves. March from the carpet toward each lamp
// through those heights to find which lamps it can see.
const heights = /* glsl */ `
  uniform highp sampler2D live, still;
  uniform vec4 heightRow;
  uniform float cached;
  varying vec2 coord;
  float heightAt(vec2 uv, float d) { return d<.9999 ? dot(heightRow,vec4(vec3(uv,d)*2.-1.,1.)) : 0.; }
  void main() {
    float d = texture2D(live,coord).r, y = heightAt(coord,d), top = y;
    // Fixtures are in the baked light. Keep only what moves in front of them.
    float s = mix(1.,texture2D(still,coord).r,cached);
    // The tallest thing within a hand's width tells a shadow how far it fell.
    for(int i=0;i<4;i++) {
      vec2 uv = coord+(vec2(i&1,i>>1)*2.-1.)*vec2(.0045,.0071);
      top = max(top,heightAt(uv,texture2D(live,uv).r));
    }
    gl_FragColor = vec4(d<s-.00002 ? y : 0.,y,top,1.);
  }
`

const march = /* glsl */ `
  uniform sampler2D height;
  uniform mat4 toMap;
  uniform vec3 lamp[${fieldLamps.length}];
  uniform vec2 centre;
  varying vec2 coord;
  #ifdef VOLUME
    const int steps = 6, share = 2;
    const float lifts[6] = float[6](.06,.15,.29,.5,.82,1.25);
  #else
    const int steps = 7, share = 4;
    const float lifts[7] = float[7](.035,.09,.18,.32,.52,.85,1.35);
  #endif
  // Follow one ray up through the heights. Drive rails and bumpers are solid to
  // the floor. An arm or a truss overhead only blocks at its own level.
  float visible(vec2 base, float from) {
    ivec2 cell = ivec2(gl_FragCoord.xy)&1;
    int first = share==2 ? cell.x^cell.y : cell.x+2*cell.y;
    vec2 p = (coord-.5)*vec2(${carpetSize.x},${-carpetSize.y});
    float seen = 0., total = 0.;
    for(int j=first;j<${fieldLamps.length};j+=share) {
      vec3 l = lamp[j]-vec3(p.x,from,p.y);
      float weight = l.y*l.y/dot(l,l), open = 1.;
      vec2 lean = (toMap*vec4(l/l.y,0.)).xy;
      for(int i=0;i<steps;i++) {
        float y = from+lifts[i];
        float above = texture2D(height,base+lean*lifts[i]).CHANNEL-y;
        float thick = max(.34-y,.07+.42*lifts[i]);
        open = min(open,1.-smoothstep(-.012,.012,above)*(1.-smoothstep(thick*.7,thick*2.4,above)));
      }
      seen += weight*open;
      total += weight;
    }
    return seen/total;
  }
  vec2 mapAt(float y) {
    vec2 p = (coord-.5)*vec2(${carpetSize.x},${-carpetSize.y});
    return (toMap*vec4(p.x+centre.x,y,p.y+centre.y,1.)).xy;
  }
  void main() {
    #ifdef VOLUME
      gl_FragColor = vec4(${lampLevels.map((y) => `visible(mapAt(${y.toFixed(2)}),${y.toFixed(2)})`).join(',')});
    #else
      gl_FragColor = vec4(visible(mapAt(0.),0.),0.,0.,1.);
    #endif
  }
`

const vertexShader =
  'varying vec2 coord; void main(){ coord=uv; gl_Position=vec4(position.xy,0.,1.); }'
const LIGHTS_ONLY = 9

export function createLampShade(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  key: T.DirectionalLight,
  cx: number,
  cz: number,
) {
  const clear = new T.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  clear.needsUpdate = true
  ground.lampShade.value = clear
  ground.lampVolume.value = clear
  const level = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
  level.needsUpdate = true
  ground.lampHeights.value = level
  if (!renderer.extensions.has('EXT_color_buffer_float')) return () => false
  const { shadow } = key
  // A camera that sees the lights and no meshes. Rendering it fills the shadow
  // map ahead of the frame, since the carpet needs the finished map.
  const eye = new T.Camera()
  eye.layers.set(LIGHTS_ONLY)
  shadow.camera.layers.enable(LIGHTS_ONLY)
  const blank = new T.WebGLRenderTarget(1, 1, { depthBuffer: false })
  const tall = new T.WebGLRenderTarget(1024, 648, {
    type: T.HalfFloatType,
    depthBuffer: false,
  })
  const shade = new T.WebGLRenderTarget(768, 312, { format: T.RedFormat, depthBuffer: false })
  shade.texture.name = 'Lamp shade'
  // The same test at four heights, one per channel, lights everything that
  // stands on the carpet.
  const volume = new T.WebGLRenderTarget(232, 96, { depthBuffer: false })
  volume.texture.name = 'Lamp volume'
  const uniforms = {
    live: { value: null as T.Texture | null },
    still: { value: clear as T.Texture },
    cached: { value: 0 },
    heightRow: { value: new T.Vector4() },
    toMap: { value: new T.Matrix4() },
    height: { value: tall.texture },
    centre: { value: new T.Vector2(cx, cz) },
    lamp: { value: fieldLamps.map((l) => new T.Vector3(l.x, l.y, l.z)) },
  }
  const pass = (fragmentShader: string, defines = {}) =>
    new T.ShaderMaterial({
      defines,
      uniforms,
      vertexShader,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
      blending: T.NoBlending,
    })
  const measure = pass(heights)
  const trace = pass(march, { CHANNEL: 'r' })
  const stack = pass(march, { CHANNEL: 'g', VOLUME: '' })
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), measure)
  quad.frustumCulled = false
  const lens = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const gl = renderer.getContext() as WebGL2RenderingContext
  // The map is set up for hardware comparison. Read its raw depth instead.
  function comparing(depth: T.Texture, on: boolean) {
    const { __webglTexture: texture } = renderer.properties.get(depth) as {
      __webglTexture: WebGLTexture
    }
    renderer.state.activeTexture(gl.TEXTURE0)
    renderer.state.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_COMPARE_MODE,
      on ? gl.COMPARE_REF_TO_TEXTURE : gl.NONE,
    )
    const filter = on ? gl.LINEAR : gl.NEAREST
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
  }
  let sheet: T.Mesh | undefined
  let frames = 0
  const toWorld = new T.Matrix4()
  // True when it has drawn this frame's shadow map, so nothing need draw it
  // again. The shadow on the carpet follows its robot on every frame. The light
  // on robots and fixtures changes slowly, and can wait on slow machines.
  return (every = 1) => {
    const relight = frames++ % every === 0
    scene.traverseVisible((o) => {
      if (o instanceof T.Light) o.layers.enable(LIGHTS_ONLY)
    })
    const target = renderer.getRenderTarget()
    const background = scene.background
    scene.background = null
    renderer.setRenderTarget(blank)
    renderer.render(scene, eye)
    scene.background = background
    const depth = shadow.map?.depthTexture
    if (depth) {
      sheet ??= scene.getObjectByName('Baked field shadows') as T.Mesh | undefined
      const baked = (sheet?.customDepthMaterial as T.ShaderMaterial | undefined)?.uniforms.baked
      if (baked) {
        uniforms.still.value = baked.value
        uniforms.cached.value = 1
      }
      const { camera } = shadow
      const e = toWorld.multiplyMatrices(
        camera.matrixWorld,
        camera.projectionMatrixInverse,
      ).elements
      uniforms.heightRow.value.set(e[1], e[5], e[9], e[13])
      uniforms.toMap.value
        .makeScale(0.5, 0.5, 0.5)
        .setPosition(0.5, 0.5, 0.5)
        .multiply(camera.projectionMatrix)
        .multiply(camera.matrixWorldInverse)
      uniforms.live.value = depth
      const auto = renderer.shadowMap.autoUpdate
      renderer.shadowMap.autoUpdate = false
      comparing(depth, false)
      quad.material = measure
      renderer.setRenderTarget(tall)
      renderer.render(quad, lens)
      comparing(depth, true)
      uniforms.live.value = null
      quad.material = trace
      renderer.setRenderTarget(shade)
      renderer.render(quad, lens)
      if (relight) {
        quad.material = stack
        renderer.setRenderTarget(volume)
        renderer.render(quad, lens)
      }
      renderer.shadowMap.autoUpdate = auto
      ground.lampShade.value = shade.texture
      ground.lampVolume.value = volume.texture
      ground.lampHeights.value = tall.texture
    }
    renderer.setRenderTarget(target)
    return true
  }
}
