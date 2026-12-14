import * as T from 'three'
type Capsule = {
  body: T.Group
  x: number
  y: number
  z: number
  radius: number
  half: number
  axis: number
}
type Emitter = { kind: 1 | 2 | 3; object: T.Object3D }
const common = (BUMPER: number) => /* glsl */ `
  uniform vec4 tube[TUBE_COUNT], axisLength[TUBE_COUNT];
  uniform mat4 toBase, toPiece;
  uniform int pieceKind;
  const float bumperHalf = ${BUMPER};
  uniform vec3 bumperColor;
  const vec3 vinylColor = vec3(.33,.049,.88);
  const vec3 coneColor = vec3(1.18,.55,.018);

  // Closest point on the projected segment to the ray. A projected distance
  // below the radius means a hit (including the round end caps). Integrate
  // its silhouette over the growing cone to filter the reflection or shadow.
  float tubeHit(vec3 delta, vec3 ray, vec4 axis, float radius, float slope) {
    float k = dot(ray,axis.xyz);
    float t = dot(ray,delta);
    float s = (t*k-dot(delta,axis.xyz))/max(1.-k*k,.00001);
    vec3 toHit = delta+axis.xyz*clamp(s,-axis.w,axis.w);
    float travel = dot(toHit,ray);
    float gap = length(toHit-travel*ray);
    float width = .0015 + slope*max(0.,travel);
    float coverage = 1.-smoothstep(radius-width,radius+width,gap);
    return coverage*min(1.,radius/width)*smoothstep(0.,radius,travel);
  }

  // A soft sky visibility term from the projected solid angle of each tube.
  // The broad overhead fill gets a separate visibility ray. Its angular size
  // naturally softens a high wrist's shadow while keeping contact edges tight.
  float visibility(vec3 p, vec3 n, vec3 fill) {
    float ambient = 1., blocked = 0.;
    for(int i=0; i<TUBE_COUNT; ++i) {
      vec4 axis = axisLength[i];
      vec3 delta = tube[i].xyz-p;
      float r = tube[i].w;
      vec3 v = delta-axis.xyz*clamp(dot(delta,axis.xyz),-axis.w,axis.w);
      float d2 = dot(v,v)+.000001;
      float cosTheta = max(dot(n,v)*inversesqrt(d2),0.);
      float solidAngle = min(1.,r*min(r+axis.w,sqrt(d2))/d2)*(1.-smoothstep(.07,.48,d2));
      ambient *= 1.-.68*solidAngle*cosTheta;
      blocked = max(blocked, tubeHit(delta,fill,axis,r,.36)*smoothstep(.65*r,r,sqrt(d2)));
    }
    return max(.23,ambient*(1.-.46*blocked*max(dot(n,fill),0.)));
  }

  // Distance from the receiver to a rounded vinyl cube or tapered cone.
  // Sample the closest part of the emitter for diffuse interreflection.
  void pieceLight(vec3 p, vec3 n, out float cover, out vec3 pieceBounce) {
    cover = 0.;
    pieceBounce = vec3(0.);
    if(pieceKind==0) return;
    vec3 q = (toPiece*vec4(p,1.)).xyz;
    vec3 v;
    float radius;
    if(pieceKind==3){
      // Closest point on a Note centreline in its local XZ plane.
      v=vec3(q.x,0.,q.z)*(.1524/max(.0001,length(q.xz)))-q;
      radius=.0254;
    } else if(pieceKind==1) {
      v = clamp(q,vec3(-.082),vec3(.082))-q;
      radius = .039;
    } else {
      float y = clamp(q.y,.055,.302);
      v = vec3(0.,y,0.)-q;
      radius = .086-.207*y;
    }
    float dist = max(length(v),.0001);
    float facing = max(dot(mat3(toPiece)*n,v)/dist,0.);
    float separation = max(dist-radius,0.);
    cover = facing*pow2(radius/(radius+.73*separation));
    pieceBounce = cover*(pieceKind==3 ? vec3(1.1,.15,.006) : pieceKind==1 ? vinylColor : coneColor);
  }
`

const specular = /* glsl */ `
  // Slab intersection in object space. Smooth the entry/exit overlap
  // over the reflection footprint and reject rays launched inside a box.
  float boxHit(vec3 o, vec3 ray, vec3 extent, float slope) {
    vec3 inv = mix(vec3(-1.),vec3(1.),step(vec3(0.),ray))/max(abs(ray),vec3(.00001));
    vec3 mid = -o*inv;
    vec3 halfSpan = extent*abs(inv);
    vec3 a = mid-halfSpan, b = mid+halfSpan;
    float entry = max(a.x,max(a.y,a.z));
    float exitDist = min(b.x,min(b.y,b.z));
    float w = .003+slope*max(0.,entry);
    return smoothstep(0.,.012,entry)*smoothstep(-w,w,exitDist-entry);
  }

  vec3 traceLocal(vec3 p, vec3 ray, float rough, vec3 sky) {
    float slope = .025+rough*rough*1.6;
    vec3 o = (toBase*vec4(p,1.)).xyz-vec3(0.,.126,0.);
    vec3 d = mat3(toBase)*ray;
    float baseHit = boxHit(o,d,vec3(bumperHalf,.061,bumperHalf),slope);
    vec2 top = o.xz+d.xz*(.061-o.y)/min(d.y,-.001);
    float deck = (1.-smoothstep(.34,.38,max(abs(top.x),abs(top.y))))*step(.061,o.y);
    vec3 result = mix(sky,mix(bumperColor,vec3(.092,.098,.11),deck),.84*baseHit);
    if(pieceKind!=0) {
      vec3 q = (toPiece*vec4(p,1.)).xyz;
      vec3 r = mat3(toPiece)*ray;
      float hit = pieceKind==1 ? boxHit(q,r,vec3(.112),slope) :
        max(tubeHit(vec3(0.,.099,0.)-q,r,vec4(0.,1.,0.,.04),.066,slope),
            tubeHit(vec3(0.,.223,0.)-q,r,vec4(0.,1.,0.,.079),.032,slope));
      if(pieceKind==3){
        float t=clamp(-q.y/(abs(r.y)>.001?r.y:.001),0.,2.);
        float gap=abs(length(q.xz+t*r.xz)-.1524);
        hit=step(.001,t)*(1.-smoothstep(.025,.033+slope*t,gap));
      }
      result = mix(result,pieceKind==3 ? vec3(1.1,.15,.006) : pieceKind==1 ? vinylColor : coneColor,hit*.93);
    }
    float cut = 0.;
    for(int i=0;i<TUBE_COUNT;++i)
      cut = max(cut,tubeHit(tube[i].xyz-p,ray,axisLength[i],tube[i].w,slope));
    return mix(result,vec3(.025,.028,.033),.9*cut);
  }
`

const lighting = /* glsl */ `
  vec3 posWS = cameraPosition-transpose(mat3(viewMatrix))*vViewPosition;
  vec3 nWS = transpose(mat3(viewMatrix))*geometryNormal;
  float visibleSky = 1.;
  #ifndef TRACE_PIECE
    vec3 local = (toBase*vec4(posWS,1.)).xyz;
  #endif
  #ifdef TRACE_CARPET
    // The large planar receiver also sees the entire underside of the robot.
    // Approximate its cosine-weighted footprint using the distance to the
    // chassis in its own frame. The penumbra widens up on a tilted bridge.
    float clearance = max(.04,.062-local.y);
    // Integrate a soft edge on both sides of the bumper footprint. The
    // narrower wheel contacts are supplied by the four module decals.
    vec2 edge = abs(local.xz)-(bumperHalf-.012);
    float edgeDist = length(max(edge,vec2(0.))) + min(max(edge.x,edge.y),0.);
    float reach = edgeDist/clearance;
    float coverage = .5-.5*reach*inversesqrt(1.+reach*reach);
    visibleSky -= .85*coverage/(1.+5.*clearance*clearance);
    float proximity = 1.-smoothstep(5.,8.,dot(local,local));
  #else
    const float proximity = 1.;
    #ifndef TRACE_PIECE
      // Carpet closes off the lower hemisphere under the cloth. Above the
      // chassis, the deck blocks the same fill on the inward-facing parts
      // of the shoulder. Follow the support plane when a station tilts.
      vec3 nBase = mat3(toBase)*nWS;
      float ground = 1.-smoothstep(.008,.19,local.y);
      visibleSky *= 1.-.42*ground*(1.-nBase.y);
      vec3 panel = clamp(local,vec3(-.368,.189,-.368),vec3(.368,.189,.368))-local;
      float d2 = dot(panel,panel)+.0001;
      float facing = max(dot(panel,nBase)*inversesqrt(d2),0.);
      visibleSky *= 1.-.65*facing/(1.+12.*d2);
    #endif
  #endif
  if(proximity>0.) {
    float sky = visibility(posWS,nWS,normalize(vec3(.24,1.,-.38)));
    visibleSky *= mix(1.,sky,proximity);
  }
  #ifdef TRACE_METAL
    vec3 rayWS = reflect(-transpose(mat3(viewMatrix))*geometryViewDir,nWS);
    radiance = traceLocal(posWS+.001*nWS,rayWS,material.roughness,radiance);
  #endif
  #ifndef TRACE_PIECE
    float cover;
    vec3 pieceBounce;
    pieceLight(posWS,nWS,cover,pieceBounce);
    visibleSky *= 1.-.5*cover;
    iblIrradiance += PI*.6*pieceBounce;
  #else
    visibleSky *= .53+.47*smoothstep(0.,.059,posWS.y);
  #endif
  iblIrradiance *= visibleSky;
  radiance *= mix(.43,1.,visibleSky);
  reflectedLight.directDiffuse *= mix(.26,1.,visibleSky);
  reflectedLight.directSpecular *= mix(.6,1.,visibleSky);
`

export function bindLocalLighting(
  base: T.Group,
  cargo: T.Group[],
  parts: Capsule[],
  half: number,
  carpet: T.MeshStandardMaterial,
  stableShadows: string,
  emitter: () => Emitter | undefined,
  bumperColor = new T.Color(0.032, 0.112, 0.72),
) {
  const tube = parts.map(() => new T.Vector4())
  const axisLength = parts.map(() => new T.Vector4())
  const uniforms = {
    tube: { value: tube },
    bumperColor: { value: bumperColor },
    axisLength: { value: axisLength },
    toBase: { value: new T.Matrix4() },
    toPiece: { value: new T.Matrix4() },
    pieceKind: { value: 0 },
  }
  const seen = new Set<T.MeshStandardMaterial>()
  function patch(mat: T.MeshStandardMaterial, kind: 'carpet' | 'metal' | 'piece' | 'body') {
    if (seen.has(mat)) return
    seen.add(mat)
    // Compose *after* the arena probe. It supplies radiance for every miss.
    // The deck has a dedicated mirror pass and remains entirely independent.
    // Spread strip reflections across the textured vinyl and moulded plastic.
    if (kind === 'piece') mat.roughness = Math.max(0.49, mat.roughness)
    const previous = mat.onBeforeCompile
    const key = mat.customProgramCacheKey()
    mat.customProgramCacheKey = () => key + '-rays-' + kind
    mat.onBeforeCompile = function (shader, renderer) {
      previous.call(this, shader, renderer)
      Object.assign(shader.uniforms, uniforms)
      shader.defines = { ...shader.defines, TUBE_COUNT: parts.length }
      if (kind === 'metal') shader.defines.TRACE_METAL = 1
      if (kind === 'carpet') shader.defines.TRACE_CARPET = 1
      if (kind === 'piece') shader.defines.TRACE_PIECE = 1
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <shadowmap_pars_fragment>', stableShadows)
        .replace(
          '#include <common>',
          '#include <common>\n' + common(half) + (kind === 'metal' ? specular : ''),
        )
        .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + lighting)
    }
    mat.needsUpdate = true
  }
  patch(carpet, 'carpet')
  for (const root of [base, ...cargo])
    root.traverse((obj) => {
      if (!(obj instanceof T.Mesh) || !(obj.material instanceof T.MeshStandardMaterial)) return
      patch(
        obj.material,
        root !== base ? 'piece' : obj.material.metalness >= 0.45 ? 'metal' : 'body',
      )
    })

  const v = new T.Vector3()
  return () => {
    base.updateWorldMatrix(true, true)
    uniforms.toBase.value.copy(base.matrixWorld).invert()
    const source = emitter()
    uniforms.pieceKind.value = source?.kind ?? 0
    if (source) {
      const piece = source.object
      piece.updateWorldMatrix(true, false)
      uniforms.toPiece.value.copy(piece.matrixWorld).invert()
    }
    parts.forEach(({ body, x, y, z, radius, half, axis }, i) => {
      v.set(x, y, z).applyMatrix4(body.matrixWorld)
      tube[i].set(v.x, v.y, v.z, radius)
      v.setFromMatrixColumn(body.matrixWorld, axis).normalize()
      axisLength[i].set(v.x, v.y, v.z, half)
    })
  }
}
