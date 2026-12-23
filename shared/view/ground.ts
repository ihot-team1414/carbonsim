import * as T from 'three'
import { photo } from './photo'
import { hall, washPitch } from './rig'
import carpetPhoto from './photo/carpet.webp'
import slabPhoto from './photo/slab.webp'

/** Season images. Bakes cover the carpet or the whole slab, seen from above. */
export type GroundPhotos = { light: string; floor: string; wear: string; probe: string }

export const carpetSize = new T.Vector2(22.5552, 9.144)
export const slabSize = new T.Vector2(60, 50)
export const floorY = -0.035
/** Heights where the lamp volume is measured, one per channel. */
export const lampLevels = [0.1, 0.45, 0.95, 1.75]

// One scene per page. Field materials are created before the stage, so they
// share these uniforms and pick up the textures once the stage exists.
export const ground = {
  groundLight: { value: null as T.Texture | null },
  groundWear: { value: null as T.Texture | null },
  lampShade: { value: null as T.Texture | null },
  lampVolume: { value: null as T.Texture | null },
  lampHeights: { value: null as T.Texture | null },
  groundCentre: { value: new T.Vector2() },
  /** 1 for the full set of texture taps, 0 on slower machines. */
  fine: { value: 1 },
  /** The broadcast picture, which the polished floor reflects. */
  feed: { value: null as T.Texture | null },
}

// Path-traced light arriving at the carpet, 1 in the open middle of the field,
// less whatever the robots are blocking right now.
export const groundLight = /* glsl */ `
  uniform sampler2D groundLight, groundWear, lampShade;
  vec2 carpetUv(vec2 p) { return vec2(.5) + p*vec2(1.,-1.)/vec2(${carpetSize.x}, ${carpetSize.y}); }
  float lampLight(vec2 uv) {
    // Each texel tests a quarter of the lamps. Four taps bring back all of them.
    vec2 px = .5/vec2(textureSize(lampShade,0));
    return .25*(texture2D(lampShade,uv+px).r+texture2D(lampShade,uv-px).r
      +texture2D(lampShade,uv+vec2(px.x,-px.y)).r+texture2D(lampShade,uv+vec2(-px.x,px.y)).r);
  }
  vec3 floorIrradiance(vec2 p) {
    vec2 uv = carpetUv(p);
    vec3 baked = texture2D(groundLight,uv).rgb;
    return baked*baked*1.6*mix(.05,1.,lampLight(uv));
  }
`

// Everything lit on this page stands under the same lamps. Put the soft shadows
// of robots, trusses and walls into every standard material, including ones made
// by other modules, by extending the hook they all inherit.
const lampHead = /* glsl */ `
  #define UNDER_LAMPS
  uniform sampler2D lampVolume, lampHeights;
  uniform vec2 groundCentre;
  uniform float fine;
  float lampsAt(vec3 world) {
    vec2 p = world.xz-groundCentre;
    vec2 uv = vec2(.5)+p*vec2(1.,-1.)/vec2(${carpetSize.x}, ${carpetSize.y});
    // Two taps between texels bring back both halves of the rig, and keep a
    // thin wall from printing the grid on itself.
    vec2 px = .6/vec2(${carpetSize.x * 10}, ${carpetSize.y * 10});
    vec4 open = .5*(texture2D(lampVolume,uv+px)+texture2D(lampVolume,uv-px));
    float y = world.y;
    float seen = y<.45 ? mix(open.x,open.y,clamp((y-.1)/.35,0.,1.))
      : y<.95 ? mix(open.y,open.z,(y-.45)/.5) : mix(open.z,open.w,clamp((y-.95)/.8,0.,1.));
    seen = mix(seen,1.,clamp((y-1.75)/.6,0.,1.));
    // The heads are focused on the field and shuttered off the hall.
    vec2 beyond = abs(p)-vec2(8.9,4.7);
    return seen*mix(1.,.14,smoothstep(0.,1.9,max(beyond.x,beyond.y)));
  }
`
const lampBody = /* glsl */ `
  {
    vec3 stand = cameraPosition-transpose(mat3(viewMatrix))*vViewPosition;
    #ifdef FLAT_SHADED
      vec3 out_ = transpose(mat3(viewMatrix))*geometryNormal;
    #else
      // The smooth normal. Following every wrinkle would tear the soft shadow.
      vec3 out_ = transpose(mat3(viewMatrix))*normalize(vNormal);
    #endif
    #ifdef DOUBLE_SIDED
      out_ *= gl_FrontFacing ? 1. : -1.;
    #endif
    // Step off the surface, so a part does not stand in its own shadow.
    float seen = lampsAt(stand+out_*.18+vec3(0.,.03,0.));
    // Below a tabletop there is only light off the carpet.
    float under = mix(1.,.62,smoothstep(.1,-.6,out_.y));
    iblIrradiance *= mix(.16,1.,seen)*under;
    radiance *= mix(.34,1.,seen);
    #ifdef USE_CLEARCOAT
      clearcoatRadiance *= mix(.5,1.,seen);
    #endif
  }
  #include <lights_fragment_end>
`
export function underLamps(shader: T.WebGLProgramParametersWithUniforms) {
  shader.uniforms.lampVolume = ground.lampVolume
  shader.uniforms.lampHeights = ground.lampHeights
  shader.uniforms.groundCentre = ground.groundCentre
  shader.uniforms.fine = ground.fine
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + lampHead)
    .replace('#include <lights_fragment_end>', lampBody)
}
T.MeshStandardMaterial.prototype.onBeforeCompile = underLamps

const vertex = /* glsl */ `
  varying vec2 at;
  varying vec3 eyeward;
  uniform vec2 groundCentre;
  void main() {
    vec4 world = modelMatrix*vec4(position,1.);
    at = world.xz-groundCentre;
    eyeward = cameraPosition-world.xyz;
    gl_Position = projectionMatrix*viewMatrix*world;
  }
`

function carpetMaterial(photos: GroundPhotos, anisotropy: number) {
  return new T.ShaderMaterial({
    name: 'Carpet',
    uniforms: {
      ...ground,
      fibre: { value: photo(carpetPhoto, { repeat: true, anisotropy }) },
    },
    vertexShader: vertex,
    fragmentShader: /* glsl */ `
      varying vec2 at;
      varying vec3 eyeward;
      uniform vec2 groundCentre;
      uniform sampler2D fibre;
      ${groundLight}
      float decode(float v) { return 3.*pow(v,2.2); }
      void main() {
        // Two turned copies of the photographed pile, so its tile never shows.
        float a = decode(texture2D(fibre,at/.47).r);
        float b = decode(texture2D(fibre,mat2(.819,.574,-.574,.819)*at/.66+.37).r);
        float blend = smoothstep(.3,.7,texture2D(fibre,at*.071).r*1.6-.2);
        float pile = mix(a,b,blend);
        // Marks follow whole tufts, so fray their edges by a few millimetres.
        vec2 fray = clamp(vec2(a,b)-1.,-1.,1.5)*.004;
        vec3 used = texture2D(groundWear,carpetUv(at+fray)).rgb;
        vec3 eye = normalize(eyeward);

        // Charcoal yarn with paler and darker strands spun through it.
        float strand = pile/(.55+.45*pile);
        vec3 dye = vec3(.0880,.0884,.0888)*(.20+.82*strand);
        // Brushed one way the pile looks pale, the other way dark. It swaps
        // over as you walk round it.
        float brushed = used.g*2.-1.;
        dye *= 1.+.34*brushed*(.45+.55*dot(normalize(vec2(.83,.56)),eye.xz));
        dye *= .66+.68*used.b;
        // Rubber sits on the tips of the fibres and dulls them.
        dye = mix(dye,vec3(.0085,.0083,.0086),smoothstep(.04,.6,used.r)*clamp(.3+.6*strand,0.,.94));

        // Rolls butt together every twelve feet, with a little shadow between.
        float roll = at.x/3.6576;
        float seam = abs(fract(roll)-.5)*3.6576, line = max(.003,.7*fwidth(at.x));
        dye *= 1.+.035*(mod(floor(roll+.5),2.)*2.-1.);
        dye *= 1.-.34*(.003/line)*exp(-seam*seam/(line*line));

        vec3 light = floorIrradiance(at);
        // Fibre tips catch the far lamps when you look along the pile.
        float graze = pow(1.-eye.y,3.);
        gl_FragColor = vec4(dye*light*(1.+.4*graze)+.004*graze*light,1.);
      }
    `,
  })
}

// Light on the drapes, in metres along the cloth and up it. The polished floor
// asks for the same light when it reflects them, with the beams blurred.
export const washLight = /* glsl */ `
  uniform vec3 endWash[2];
  vec3 washAt(vec2 q, float side, bool end, float blur) {
    float pitch = end ? ${washPitch.end.toFixed(2)} : ${washPitch.side.toFixed(2)}, slot = q.x/pitch;
    float index = floor(slot), away = (fract(slot)-.5)*pitch, y = max(q.y,0.);
    float wide = .34+.40*y+blur;
    float beam = exp(-away*away/(wide*wide))*(.34/wide)*(.03+2.0*exp(-1.05*y));
    vec3 tone = end ? endWash[side>0.?1:0]
      : mix(vec3(.20,.035,.70),vec3(.03,.09,.80),mod(index,2.));
    return tone*(beam+.02*exp(-1.1*y));
  }
`

// Sealed and polished concrete. Between the pools of colour it is dark enough
// to work as a mirror for the drapes, the screen and the heads on the trusses.
function slabMaterial(photos: GroundPhotos, anisotropy: number, endWash: T.Color[]) {
  return new T.ShaderMaterial({
    name: 'Venue floor',
    uniforms: {
      ...ground,
      slab: { value: photo(slabPhoto, { repeat: true, anisotropy }) },
      floorLight: { value: photo(photos.floor, { mipmaps: false }) },
      endWash: { value: endWash },
    },
    vertexShader: vertex,
    fragmentShader: /* glsl */ `
      varying vec2 at;
      varying vec3 eyeward;
      uniform sampler2D slab, floorLight, feed;
      ${washLight}
      void main() {
        vec3 near = texture2D(slab,at/3.1).rgb, wide = texture2D(slab,mat2(.6,.8,-.8,.6)*at/11.7).rgb;
        float stone = 3.*pow(near.r,2.2), cloud = 3.*pow(wide.r,2.2);
        // Saw cuts, and the grime that collects along them.
        vec2 cell = abs(fract(at/4.572+.21)-.5)*4.572;
        float cut = min(cell.x,cell.y), line = max(.004,.7*max(fwidth(at.x),fwidth(at.y)));
        float joint = (.004/line)*exp(-cut*cut/(line*line));
        vec3 albedo = vec3(.046,.0455,.046)*mix(.5,1.,stone)*mix(.55,1.06,cloud)*(1.-.75*joint);

        vec3 baked = texture2D(floorLight,vec2(.5)+at*vec2(1.,-1.)/vec2(${slabSize.x}.,${slabSize.y}.)).rgb;
        vec3 light = baked*baked*1.6;
        vec3 eye = normalize(eyeward);
        vec3 ray = vec3(-eye.x,max(eye.y,.025),-eye.z);
        float rough = (.045+.07*near.g)*(1.+.8*cloud);

        // Whichever drape the mirrored ray reaches first.
        vec2 reach = (sign(ray.xz)*vec2(${hall.halfWidth.toFixed(1)},${hall.halfDepth.toFixed(1)})-at)/(ray.xz+vec2(1.e-4)*sign(ray.xz));
        bool end = reach.x<reach.y;
        float far = max(0.,min(reach.x,reach.y)), up = far*ray.y;
        vec2 cloth = vec2(end ? at.y+far*ray.z : at.x+far*ray.x,up);
        vec3 mirrored = washAt(cloth,end ? ray.x : ray.z,end,rough*far*1.6)*.42*(1.-smoothstep(4.2,5.4+rough*far,up));

        // The screen stands just in front of the far drape.
        float t = (-${(hall.halfDepth - 0.62).toFixed(2)}-at.y)/min(ray.z,-1.e-3);
        vec2 pane = (vec2(at.x+t*ray.x,t*ray.y)-vec2(0.,3.35))/vec2(5.12,2.88);
        vec2 soft = vec2(.02+rough*t*.22);
        vec2 inside = smoothstep(vec2(.5)+soft,vec2(.5)-soft,abs(pane))*step(0.,t);
        // Looking down on the field the screen is out of frame, and its blurred
        // reflection alone reads as a stain on the floor.
        inside *= smoothstep(.55,.3,ray.y);
        mirrored = mix(mirrored,textureLod(feed,clamp(pane+.5,0.,1.),4.5).rgb*1.5,inside.x*inside.y);

        // Two rows of heads, stretched by the polish.
        vec2 lamp = at+ray.xz*6.9/ray.y;
        float spill = .16+rough*6.9/ray.y;
        vec2 head = vec2((abs(fract(lamp.x/2.45)-.5))*2.45,abs(lamp.y)-5.9);
        float glint = exp(-dot(head,head)/(spill*spill))*step(abs(lamp.x),9.8);
        mirrored += vec3(1.,.965,.92)*glint*.55/(spill*spill+.02);

        float fresnel = .05+.75*pow(1.-ray.y,5.);
        gl_FragColor = vec4(albedo*light+mirrored*fresnel*(.5+.5*stone)*(1.-.6*joint),1.);
      }
    `,
  })
}

export function createGround(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  cx: number,
  cz: number,
  photos: GroundPhotos,
  endWash: T.Color[],
) {
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  ground.groundCentre.value.set(cx, cz)
  ground.groundLight.value = photo(photos.light, { mipmaps: false })
  ground.groundWear.value = photo(photos.wear, { anisotropy })
  const carpet = new T.Mesh(
    new T.PlaneGeometry(carpetSize.x, carpetSize.y),
    carpetMaterial(photos, anisotropy),
  )
  carpet.name = 'Carpet'
  carpet.rotation.x = -Math.PI / 2
  carpet.position.set(cx, 0, cz)
  carpet.layers.enable(1)
  const slab = new T.Mesh(
    new T.PlaneGeometry(slabSize.x, slabSize.y),
    slabMaterial(photos, anisotropy, endWash),
  )
  slab.name = 'Venue · floor'
  slab.rotation.x = -Math.PI / 2
  slab.position.set(cx, floorY, cz)
  scene.add(carpet, slab)
}
