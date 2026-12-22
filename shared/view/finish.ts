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

// Broad occlusion at half resolution. Sample a rotated spiral over the
// hemisphere around each point, so wheel wells, the Stage and the driver
// walls darken where they close off the overhead banks.
const occlusionRadius = 0.34
const occlusion = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D sceneDepth;
  uniform vec2 depthScale, focal, shift;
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
    float turn = 6.2831853*fract(52.9829189*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
    float sum = 0.;
    for(int i=0;i<12;i++) {
      float u = (float(i)+.5)/12.;
      float a = turn+float(i)*2.3999632;
      vec3 v = at(px+ivec2(reach*u*vec2(cos(a),sin(a))))-p;
      float len2 = dot(v,v)+.00001;
      float open = max(0.,1.-len2/(radius*radius));
      sum += max(0.,dot(v,n)*inversesqrt(len2)-.1)*open;
    }
    float light = clamp(1.-1.75*sum/12.,0.,1.);
    gl_FragColor = vec4(mix(light,1.,smoothstep(30.,45.,d)),d,0.,1.);
  }
`
// The spiral repeats every few pixels. Average one period of the rotation,
// rejecting samples across a depth edge.
const smoothing = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D source;
  void main() {
    ivec2 px=ivec2(gl_FragCoord.xy), limit=textureSize(source,0)-1;
    float d=texelFetch(source,px,0).g, sum=0., total=0.;
    for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++) {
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

// Lamps, LEDs and glints spill light in the lens. Halve the frame into a
// short chain, then add each level back up with a tent filter.
const levels = 5
const brightPass = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D source;
  uniform float first;
  vec3 tap(vec2 offset) {
    vec3 c=max(vec3(0.),texture2D(source,coord+offset/vec2(textureSize(source,0))).rgb);
    if(first<.5) return c;
    float peak=max(c.r,max(c.g,c.b));
    // Bound a single glint so a moving edge does not make the halo flash.
    c*=smoothstep(1.3,2.4,peak)*min(1.,7./max(peak,.001));
    return c/(1.+.25*peak);
  }
  void main() {
    vec3 c=.25*tap(vec2(0.));
    for(int i=0;i<4;i++) {
      vec2 s=vec2(i&1,i>>1)*2.-1.;
      c+=.125*tap(s)+.0625*tap(2.*vec2(i<2?s.x:0.,i<2?0.:s.x));
    }
    gl_FragColor=vec4(c,1.);
  }
`
const spread = /* glsl */ `
  varying vec2 coord;
  uniform sampler2D source;
  void main() {
    vec2 px=1./vec2(textureSize(source,0));
    vec3 c=vec3(0.);
    for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++)
      c+=texture2D(source,coord+vec2(x,y)*px).rgb*float((2-abs(x))*(2-abs(y)));
    gl_FragColor=vec4(c/16.,1.);
  }
`

// One geometry pass. Keep the depth resolve and the lens optional on
// lower-end hardware. Stencil lets a cutaway blend once per pixel.
export function createFinish(renderer: T.WebGLRenderer, detailed: boolean) {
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
    stencilBuffer: true,
    resolveDepthBuffer: detailed,
    depthTexture: detailed
      ? new T.DepthTexture(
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
        )
      : null,
  })
  const target = () => new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false })
  const [rough, soft] = [target(), target()]
  rough.texture.minFilter = rough.texture.magFilter = T.NearestFilter
  soft.texture.minFilter = soft.texture.magFilter = T.NearestFilter
  const glow = Array.from({ length: levels }, target)
  const size = new T.Vector2()
  const depthScale = { value: new T.Vector2() }
  const sceneDepth = { value: frame.depthTexture }
  const uniforms = {
    beauty: { value: frame.texture },
    occluded: { value: soft.texture },
    halo: { value: glow[0].texture },
    sceneDepth,
    depthScale,
    pixelScale: { value: new T.Vector2() },
    center: { value: new T.Vector2(0.5, 0.5) },
  }
  const vertexShader = `
    varying vec2 coord;
    void main(){
      coord=uv;
      gl_Position=vec4(position.xy,0.,1.);
    }`
  const pass = (fragmentShader: string, values: Record<string, T.IUniform>, add = false) =>
    new T.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: values,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
      blending: add ? T.AdditiveBlending : T.NoBlending,
    })
  const focal = { value: new T.Vector2() }
  const shift = { value: new T.Vector2() }
  const source = { value: null as T.Texture | null }
  const first = { value: 0 }
  const shade = pass(occlusion, { sceneDepth, depthScale, focal, shift })
  const smooth = pass(smoothing, { source })
  const down = pass(brightPass, { source, first })
  const up = pass(spread, { source }, true)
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
      uniform sampler2D beauty, halo;
      uniform vec2 center;
      ${detailed ? contacts + wide : ''}
      void main(){
      vec3 c=texture2D(beauty,coord).rgb;
      ${
        detailed
          ? `
        // Lamps keep their own brightness in a corner. Coloured bounce
        // keeps an occluded blue bumper blue rather than grey.
        float lamp=smoothstep(1.2,2.6,max(c.r,max(c.g,c.b)));
        float room=mix(roomLight(),1.,lamp);
        c*=mix(vec3(room),vec3(1.),.22*clamp(c,0.,1.)*(1.-room));
        c*=mix(contactLight(),1.,lamp);
        c+=.055*texture2D(halo,coord).rgb;`
          : ''
      }
      vec2 p=(coord-center)*vec2(.91,1.);
      float edge=smoothstep(.2,.85,length(p));
      c*=1.-.24*edge;
      // Preserve detail in dark carbon and avoid dyeing the white tape.
      c=c*vec3(1.008,1.004,1.)+vec3(.001,.0012,.0015);
      gl_FragColor=vec4(c,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      // A gentle shoulder and toe in display space. Black and white stay put.
      vec3 v=clamp(gl_FragColor.rgb,0.,1.);
      gl_FragColor.rgb=mix(v,v*v*(3.-2.*v),.2);
      #include <dithering_fragment>
    }`,
  })
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), finish)
  quad.frustumCulled = false
  const lens = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  function draw(material: T.ShaderMaterial, to: T.WebGLRenderTarget | null) {
    quad.material = material
    renderer.setRenderTarget(to)
    renderer.render(quad, lens)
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
    const clear = renderer.autoClear
    renderer.autoClear = false
    for (let i = levels - 1; i > 0; i--) {
      source.value = glow[i].texture
      draw(up, glow[i - 1])
    }
    renderer.autoClear = clear
  }
  return (scene: T.Scene, camera: T.PerspectiveCamera) => {
    renderer.getDrawingBufferSize(size)
    const w = size.x,
      h = size.y
    if (!w || !h) return
    if (frame.width !== w || frame.height !== h) {
      frame.setSize(w, h)
      const half = (n: number, by: number) => Math.max(1, Math.ceil(n / by))
      rough.setSize(half(w, 2), half(h, 2))
      soft.setSize(half(w, 2), half(h, 2))
      glow.forEach((level, i) => level.setSize(half(w, 2 << i), half(h, 2 << i)))
    }
    const proj = camera.projectionMatrix.elements
    uniforms.center.value.set(0.5 - 0.5 * proj[8], 0.5 - 0.5 * proj[9])
    renderer.setRenderTarget(frame)
    renderer.render(scene, camera)
    const { near, far } = camera
    depthScale.value.set((near * far) / (far - near), far / (far - near))
    uniforms.pixelScale.value.set(0.5 * proj[0], 0.5 * proj[5])
    if (detailed) {
      focal.value.set(proj[0], proj[5])
      shift.value.set(proj[8], proj[9])
      draw(shade, rough)
      source.value = rough.texture
      draw(smooth, soft)
      lensLight()
    }
    draw(finish, null)
  }
}
