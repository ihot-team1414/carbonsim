import * as T from 'three'
import type { Quality } from './quality'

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

// Broad occlusion at half resolution. Sample a rotated spiral over the
// hemisphere around each point, so wheel wells, the Stage and the driver
// walls darken where they close off the overhead banks.
const occlusionRadius = 0.34
const occlusion = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D sceneDepth;
  uniform vec2 depthScale, focal, shift;
  uniform float phase;
  ivec2 limit;
  float distanceTo(ivec2 p) {
    return depthScale.x / (depthScale.y - texelFetch(sceneDepth,clamp(p,ivec2(0),limit),0).r);
  }
  vec3 position(ivec2 p, float d) {
    vec2 ndc = (vec2(p)+.5)/vec2(limit+1)*2.-1.;
    return vec3((ndc+shift)*d/focal,-d);
  }
  vec3 at(ivec2 p) { return position(p,distanceTo(p)); }
  void main() {
    limit = textureSize(sceneDepth,0)-1;
    ivec2 px = ivec2(coord*vec2(limit+1));
    float d = distanceTo(px);
    vec3 p = position(px,d);
    // Take the flatter neighbour on each axis to keep silhouettes crisp.
    vec3 l=p-at(px-ivec2(1,0)), r=at(px+ivec2(1,0))-p;
    vec3 b=p-at(px-ivec2(0,1)), t=at(px+ivec2(0,1))-p;
    vec3 n = normalize(cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t));
    float reach = min(${occlusionRadius}*focal.y*.5*float(limit.y+1)/d, 150.);
    if(d>45. || reach<2.) { gl_FragColor=vec4(1.,d,0.,1.); return; }
    float radius = reach*d/(focal.y*.5*float(limit.y+1));
    // Sixteen turns of the spiral, laid out so any 4 x 4 block holds each once.
    ivec2 cell = ivec2(gl_FragCoord.xy)&3;
    float turn = 6.2831853*(phase+float((cell.x*5+cell.y*7+(cell.x&cell.y)*3)&15)/16.);
    float sum = 0.;
    for(int i=0;i<8;i++) {
      float u = (float(i)+.5)/8.;
      float a = turn+float(i)*2.3999632;
      vec3 v = at(px+ivec2(reach*u*vec2(cos(a),sin(a))))-p;
      float len2 = dot(v,v)+.00001;
      float open = max(0.,1.-len2/(radius*radius));
      sum += max(0.,dot(v,n)*inversesqrt(len2)-.1)*open;
    }
    float light = clamp(1.-1.75*sum/8.,0.,1.);
    gl_FragColor = vec4(mix(light,1.,smoothstep(30.,45.,d)),d,0.,1.);
  }
`
// Average one block of turns, rejecting samples across a depth edge.
const smoothing = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D source;
  void main() {
    ivec2 px=ivec2(gl_FragCoord.xy), limit=textureSize(source,0)-1;
    float d=texelFetch(source,px,0).g, sum=0., total=0.;
    for(int y=-2;y<2;y++) for(int x=-2;x<2;x++) {
      vec2 s=texelFetch(source,clamp(px+ivec2(x,y),ivec2(0),limit),0).rg;
      float w=max(.0001,1.-abs(s.g-d)/(.02*d+.02));
      sum+=w*s.r; total+=w;
    }
    gl_FragColor=vec4(sum/total,d,0.,1.);
  }
`
const wide = /* glsl */ `
  uniform sampler2D occluded;
  float roomLight() {
    float d=distanceAt(coord);
    vec2 size=vec2(textureSize(occluded,0)), p=coord*size-.5;
    ivec2 corner=ivec2(floor(p)), limit=ivec2(size)-1;
    vec2 f=fract(p);
    float sum=0., total=0.;
    for(int y=0;y<2;y++) for(int x=0;x<2;x++) {
      vec2 s=texelFetch(occluded,clamp(corner+ivec2(x,y),ivec2(0),limit),0).rg;
      vec2 b=mix(1.-f,f,vec2(x,y));
      float w=(b.x*b.y+.001)*max(.0001,1.-abs(s.g-d)/(.03*d+.02));
      sum+=w*s.r; total+=w;
    }
    return sum/total;
  }
`

// Every lens scatters a little of the whole picture, and lamps make it visible.
// Shrink the frame to a quarter, halve it a few times, then add each level back.
// Four filtered taps cover the area a level needs, so the chain costs little.
const levels = 4
const shrinkLight = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D source;
  uniform float first;
  vec3 tap(vec2 offset) {
    vec3 c=max(vec3(0.),texture2D(source,coord+offset/vec2(textureSize(source,0))).rgb);
    // Bound a single glint so a moving edge does not make the halo flash.
    float peak=max(c.r,max(c.g,c.b));
    return first>.5 ? c*min(1.,9./max(peak,.001))/(1.+.12*peak) : c;
  }
  void main() {
    gl_FragColor=vec4(.25*(tap(vec2(1.,1.))+tap(vec2(-1.,1.))+tap(vec2(1.,-1.))+tap(vec2(-1.,-1.))),1.);
  }
`
const spread = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D source;
  void main() {
    vec2 px=.75/vec2(textureSize(source,0));
    gl_FragColor=vec4(.25*(texture2D(source,coord+px)+texture2D(source,coord-px)
      +texture2D(source,coord+vec2(px.x,-px.y))+texture2D(source,coord+vec2(-px.x,px.y))).rgb,1.);
  }
`

// Blur circle in drawing-buffer pixels, negative in front of the subject.
const circle = /* glsl */ `
  uniform sampler2D sceneDepth;
  uniform vec2 depthScale;
  uniform vec3 lens; // focus distance, blur at infinity, largest blur
  float blurAt(vec2 uv) {
    float d = depthScale.x/(depthScale.y-texture2D(sceneDepth,uv).r);
    return clamp(lens.y*(d-lens.x)/d,-lens.z,lens.z);
  }
`
const halve = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D source;
  ${circle}
  void main() {
    vec2 px=.5/vec2(textureSize(source,0));
    vec3 c=vec3(0.); float w=0.;
    for(int i=0;i<4;i++) {
      vec3 s=texture2D(source,coord+(vec2(i&1,i>>1)*2.-1.)*px).rgb;
      float k=1./(1.+max(s.r,max(s.g,s.b))); c+=s*k; w+=k;
    }
    gl_FragColor=vec4(min(c/w,vec3(24.)),.5*blurAt(coord));
  }
`
// Gather over a golden-angle spiral. A sharp subject never bleeds into the
// background, and a blurred rail in front spreads over what is behind it.
const defocus = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D source;
  void main() {
    vec2 px=1./vec2(textureSize(source,0));
    vec4 centre=texture2D(source,coord);
    float own=abs(centre.a), total=1., near=0.;
    vec3 sum=centre.rgb;
    float turn=6.2831853*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    float reach=min(REACH,max(own,3.)*1.2);
    for(int i=0;i<16;i++) {
      float r=reach*sqrt((float(i)+.5)/16.), a=turn+float(i)*2.3999632;
      vec4 s=texture2D(source,coord+r*vec2(cos(a),sin(a))*px);
      float size=abs(s.a);
      if(s.a>centre.a) size=min(size,own*2.);
      float m=smoothstep(r-.75,r+.75,size);
      sum+=mix(sum/total,s.rgb,m); total+=1.;
      if(s.a<-1.) near+=m;
    }
    gl_FragColor=vec4(sum/total,smoothstep(0.,.45,near/16.));
  }
`

// A camera's response in place of a display transform. Each channel runs along
// a gentle S and rolls off into white, sharing a little with the others first,
// so a lit bumper turns pale at the highlight instead of clipping to one hue.
const film = /* glsl */ `
  vec3 develop(vec3 c) {
    const mat3 share = mat3(.970,.012,.010, .020,.980,.018, .010,.008,.972);
    c = max(share*c*EXPOSURE,vec3(0.));
    vec4 x = pow(vec4(c,max(c.r,max(c.g,c.b))),vec4(1.36));
    x /= .915*x+.138;
    // Contrast on its own turns navy violet. Keep some of the hue it came with.
    vec3 d = mix(x.rgb,c*x.a/max(1.e-5,max(c.r,max(c.g,c.b))),.45);
    float grey = dot(d,vec3(.2126,.7152,.0722));
    return clamp(grey+1.16*(d-grey),0.,1.);
  }
`
const print = /* glsl */ `
  uniform float seed;
  float grain(vec2 p) {
    vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)+seed);
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  vec3 encode(vec3 c) {
    c = mix(c*12.92,1.055*pow(max(c,vec3(0.)),vec3(1./2.4))-.055,step(.0031308,c));
    // Sensor noise, strongest in the shadows and mostly in brightness.
    vec2 p=floor(gl_FragCoord.xy);
    float n=grain(p)+grain(p+71.7)-1., m=grain(p+33.1)-.5;
    float level=dot(c,vec3(.3,.6,.1));
    float amount=.016*(1.-.72*level)*smoothstep(0.,.08,level+.03);
    return c+amount*(n+vec3(.5,-.2,-.5)*m);
  }
`

/** Samples taken once nothing moves. The picture then keeps improving. */
const stillSamples = 40

export type Finish = {
  configure(quality: Quality): void
  render(scene: T.Scene, camera: T.PerspectiveCamera, focus?: number): void
  /** Add one sample to a still picture. False once it has settled. */
  refine(draw: () => void, camera: T.PerspectiveCamera): boolean
  /** Where the scene is drawn. Shaders differ by target. */
  target?: T.WebGLRenderTarget
  /** The last picture at low resolution, for the screen in the hall. */
  feed?: T.Texture
}

// One geometry pass. Keep the depth resolve and the lens optional on
// lower-end hardware. Stencil lets a cutaway blend once per pixel.
export function createFinish(renderer: T.WebGLRenderer): Finish {
  const gl = renderer.getContext() as WebGL2RenderingContext
  const samples: Int32Array | null = renderer.extensions.has('EXT_color_buffer_float')
    ? gl.getInternalformatParameter(gl.RENDERBUFFER, gl.R11F_G11F_B10F, gl.SAMPLES)
    : null
  if (!samples?.length) {
    return {
      configure() {},
      render: (scene, camera) => renderer.render(scene, camera),
      refine: () => false,
    }
  }
  // Three packed floats take half the memory of four half floats, which is most
  // of what a small integrated GPU spends on an antialiased frame. The grain
  // covers the coarser steps.
  const frame = new T.WebGLRenderTarget(1, 1, {
    type: T.UnsignedInt101111Type,
    format: T.RGBFormat,
    samples: Math.min(4, samples[0]),
    stencilBuffer: true,
    depthTexture: new T.DepthTexture(
      1,
      1,
      T.UnsignedInt248Type,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      T.DepthStencilFormat,
    ),
  })
  const target = () => new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false })
  const [rough, soft, small, blurred, still] = Array.from({ length: 5 }, target)
  rough.texture.minFilter = rough.texture.magFilter = T.NearestFilter
  soft.texture.minFilter = soft.texture.magFilter = T.NearestFilter
  const glow = Array.from({ length: levels }, target)
  const feed = new T.WebGLRenderTarget(512, 288, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const size = new T.Vector2()
  const depthScale = { value: new T.Vector2() }
  const sceneDepth = { value: frame.depthTexture }
  const lens = { value: new T.Vector3(6, 0, 0) }
  const seed = { value: 0 }
  const uniforms = {
    beauty: { value: frame.texture },
    occluded: { value: soft.texture },
    halo: { value: glow[0].texture },
    defocused: { value: blurred.texture },
    sceneDepth,
    depthScale,
    lens,
    seed,
    pixelScale: { value: new T.Vector2() },
    center: { value: new T.Vector2(0.5, 0.5) },
    /** Room occlusion, then contact creases. Each is 0 or 1. */
    close: { value: new T.Vector2(1, 1) },
  }
  const vertexShader = `
    varying vec2 coord;
    void main(){
      coord=uv;
      gl_Position=vec4(position.xy,0.,1.);
    }`
  const defines = { EXPOSURE: '.86', REACH: '12.' }
  const pass = (
    fragmentShader: string,
    values: Record<string, T.IUniform>,
    blending: T.Blending = T.NoBlending,
  ) =>
    new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: values,
      defines,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      transparent: blending !== T.NoBlending,
      blending,
    })
  const focal = { value: new T.Vector2() }
  const shift = { value: new T.Vector2() }
  const phase = { value: 0 }
  const source = { value: null as T.Texture | null }
  const first = { value: 0 }
  const weight = { value: 1 }
  const shade = pass(occlusion, { sceneDepth, depthScale, focal, shift, phase })
  const smooth = pass(smoothing, { source })
  const down = pass(shrinkLight, { source, first })
  const up = pass(spread, { source }, T.AdditiveBlending)
  const shrink = pass(halve, { source, sceneDepth, depthScale, lens })
  const bokeh = pass(defocus, { source })
  // Resolve MSAA in linear light, then develop each pixel independently.
  // Sampling adjacent highlights here creates halos on thin CAD edges.
  const exposure = (out: string) => `
    varying vec2 coord;
    uniform sampler2D beauty, halo, defocused;
    uniform vec2 center;
    uniform float weight;
    uniform vec2 close;
    ${contacts + wide + circle.replace(/uniform (sampler2D sceneDepth|vec2 depthScale);/g, '')}
    ${film}
    ${print}
    void main(){
      vec2 from=coord-center;
      vec3 c=texture2D(beauty,coord).rgb;
      float closed=1.;
      if(close.x>.5) {
        // Red and blue focus at very slightly different sizes toward the corners.
        vec2 fringe=from*dot(from,from)*.0022;
        c.r=texture2D(beauty,coord-fringe).r;
        c.b=texture2D(beauty,coord+fringe).b;
        // Lamps keep their own brightness in a corner. Coloured bounce
        // keeps an occluded blue bumper blue rather than grey.
        float lamp=smoothstep(1.2,2.6,max(c.r,max(c.g,c.b)));
        closed=roomLight();
        if(close.y>.5) closed*=contactLight();
        closed=mix(closed,1.,lamp);
        c*=mix(vec3(closed),vec3(1.),.3*clamp(c*2.,0.,1.)*(1.-closed));
      }
      if(lens.y>0.) {
        // Four taps clear the half-resolution grain left by the spiral.
        vec2 hp=.5/vec2(textureSize(defocused,0));
        vec4 out_=.25*(texture2D(defocused,coord+hp)+texture2D(defocused,coord-hp)
          +texture2D(defocused,coord+vec2(hp.x,-hp.y))+texture2D(defocused,coord+vec2(-hp.x,hp.y)));
        float amount=max(out_.a,smoothstep(.9,2.4,abs(blurAt(coord))));
        c=mix(c,out_.rgb*mix(1.,closed,.6),amount);
      }
      c=mix(c,texture2D(halo,coord).rgb*.25,.075);
      vec2 p=from*vec2(1.,.72);
      c*=1.-.42*smoothstep(.08,.85,dot(p,p)*1.9);
      c=develop(c);
      ${out}
    }`
  const finish = pass(exposure('gl_FragColor=vec4(encode(c),1.);'), uniforms)
  const gather = pass(
    exposure('gl_FragColor=vec4(c,weight);'),
    { ...uniforms, weight },
    T.NormalBlending,
  )
  const show = pass(
    `varying vec2 coord; uniform sampler2D source; ${print}
    void main(){ gl_FragColor=vec4(encode(texture2D(source,coord).rgb),1.); }`,
    { source, seed },
  )
  const copy = pass(
    `varying vec2 coord; uniform sampler2D source; ${film}
    void main(){ gl_FragColor=vec4(develop(min(texture2D(source,coord).rgb,vec3(8.))),1.); }`,
    { source },
  )
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), finish)
  quad.frustumCulled = false
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  function draw(material: T.ShaderMaterial, to: T.WebGLRenderTarget | null) {
    quad.material = material
    renderer.setRenderTarget(to)
    const clear = renderer.autoClear
    renderer.autoClear = false
    renderer.render(quad, flat)
    renderer.autoClear = clear
  }
  function lensLight() {
    first.value = 1
    source.value = frame.texture
    draw(down, glow[0])
    first.value = 0
    for (let i = 1; i < levels; i++) {
      source.value = glow[i - 1].texture
      draw(down, glow[i])
    }
    for (let i = levels - 1; i > 0; i--) {
      source.value = glow[i].texture
      draw(up, glow[i - 1])
    }
  }
  function expose(scene: T.Scene, camera: T.PerspectiveCamera, blur: boolean) {
    renderer.getDrawingBufferSize(size)
    const w = size.x,
      h = size.y
    if (!w || !h) return false
    if (frame.width !== w || frame.height !== h) {
      frame.setSize(w, h)
      const half = (n: number, by: number) => Math.max(1, Math.ceil(n / by))
      for (const map of [rough, soft, small, blurred]) map.setSize(half(w, 2), half(h, 2))
      glow.forEach((level, i) => level.setSize(half(w, 4 << i), half(h, 4 << i)))
      still.setSize(w, h)
    }
    const proj = camera.projectionMatrix.elements
    uniforms.center.value.set(0.5 - 0.5 * proj[8], 0.5 - 0.5 * proj[9])
    renderer.setRenderTarget(frame)
    renderer.render(scene, camera)
    const { near, far } = camera
    depthScale.value.set((near * far) / (far - near), far / (far - near))
    uniforms.pixelScale.value.set(0.5 * proj[0], 0.5 * proj[5])
    if (settings?.occlusion) {
      focal.value.set(proj[0], proj[5])
      shift.value.set(proj[8], proj[9])
      draw(shade, rough)
      source.value = rough.texture
      draw(smooth, soft)
    }
    lensLight()
    // A long lens has a shallow field. The wide view from behind the glass
    // stands in for an eye, which keeps everything it looks at sharp. Seen from
    // high in the stands the whole field is in focus, so skip the passes.
    const s = lens.value.x
    const length = 0.012 * proj[5]
    const open = length ** 2 / (stop(s) * Math.max(0.3, s - length)) / 0.024
    lens.value.y = blur && settings?.blur && proj[5] > 1.8 && open * h > 1.8 ? open * h : 0
    lens.value.z = Math.min(26, 0.016 * h)
    if (lens.value.y > 0) {
      source.value = frame.texture
      draw(shrink, small)
      source.value = small.texture
      draw(bokeh, blurred)
    }
    return true
  }
  // Stopped down up close, as anyone would to keep the whole robot sharp.
  const stop = (distance: number) => 3.2 * Math.max(1, 4.5 / distance)
  let settings: Quality | undefined
  let count = 0
  let frames = 0
  let last: T.Scene | undefined
  const halton = (i: number, base: number) => {
    let f = 1,
      r = 0
    for (let n = i; n > 0; n = Math.floor(n / base)) r += (f /= base) * (n % base)
    return r
  }
  return {
    target: frame,
    feed: feed.texture,
    configure(next) {
      settings = next
      uniforms.close.value.set(+next.occlusion, +next.blur)
      const wanted = Math.min(next.samples, samples[0])
      if (frame.samples === wanted && frame.resolveDepthBuffer === next.occlusion) return
      frame.samples = wanted
      frame.resolveDepthBuffer = next.occlusion
      // Three rebuilds the buffers on their next use.
      frame.dispose()
    },
    render(scene, camera, focus) {
      last = scene
      count = 0
      phase.value = 0
      if (focus) lens.value.x = focus
      seed.value = (seed.value + 0.6180339) % 1
      if (!expose(scene, camera, true)) return
      draw(finish, null)
      if (frames++ % 10 === 0) {
        source.value = frame.texture
        draw(copy, feed)
      }
    },
    refine(before, camera) {
      if (!settings?.extras || !last || count >= stillSamples) return false
      count++
      const position = camera.position.clone()
      const matrix = camera.projectionMatrix.clone()
      const inverse = camera.projectionMatrixInverse.clone()
      const m = camera.projectionMatrix.elements
      // Move the sample point around the pixel and across the glass.
      m[8] += (2 * halton(count, 2) - 1) / Math.max(1, frame.width)
      m[9] += (2 * halton(count, 3) - 1) / Math.max(1, frame.height)
      const s = lens.value.x
      const length = 0.012 * matrix.elements[5]
      const radius = matrix.elements[5] > 1.8 ? (0.5 * length) / stop(s) : 0
      const a = count * 2.3999632
      const r = radius * Math.sqrt((count - 0.5) / stillSamples)
      const [dx, dy] = [r * Math.cos(a), r * Math.sin(a)]
      m[8] -= (dx * m[0]) / s
      m[9] -= (dy * m[5]) / s
      camera.position.add(new T.Vector3(dx, dy, 0).applyQuaternion(camera.quaternion))
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
      camera.updateMatrixWorld(true)
      phase.value = halton(count, 5)
      try {
        before()
        expose(last, camera, false)
      } finally {
        camera.position.copy(position)
        camera.projectionMatrix.copy(matrix)
        camera.projectionMatrixInverse.copy(inverse)
        camera.updateMatrixWorld(true)
      }
      weight.value = 1 / count
      uniforms.center.value.set(0.5 - 0.5 * matrix.elements[8], 0.5 - 0.5 * matrix.elements[9])
      draw(gather, still)
      if (count >= 8) {
        source.value = still.texture
        draw(show, null)
      }
      return true
    },
  }
}
