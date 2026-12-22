import * as T from 'three'
import { texture } from './model'
export function bumperWeave() {
  // Interlaced warp and weft. The same yarn height also modulates the dye,
  // so the weave still reads when the light hits the bumper head-on.
  const weave = texture(256, 256, (ctx) => {
    const pixels = ctx.createImageData(256, 256)
    let seed = 1414
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        const across = ((x >> 2) + (y >> 2)) % 2
        const thread = Math.sin(((((across ? y : x) % 4) + 0.5) * Math.PI) / 4)
        seed = (seed * 16807) % 2147483647
        const value = 144 + thread * 81 + (seed % 31)
        pixels.data.set([value, value, value, 255], (y * 256 + x) * 4)
      }
    ctx.putImageData(pixels, 0, 0)
  })
  weave.colorSpace = T.NoColorSpace
  weave.wrapS = weave.wrapT = T.RepeatWrapping
  weave.repeat.set(8, 4)

  return weave
}

// Extend a finish without dropping the shader changes it already carries.
// Each layer needs its own key, since every wrapper has identical source.
export function layerShader<M extends T.Material>(
  material: M,
  name: string,
  patch: (shader: T.WebGLProgramParametersWithUniforms) => void,
) {
  const previous = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => key + '-' + name
  material.onBeforeCompile = function (shader, renderer) {
    previous.call(this, shader, renderer)
    patch(shader)
  }
  material.needsUpdate = true
  return material
}

// Relief sampled in part space, so it needs no UVs and stays fixed to the
// surface as it moves. The screen derivatives fade it out with distance.
const relief = /* glsl */ `
  varying vec3 partPosition;
  float hash3(vec3 p) {
    p=fract(p*vec3(.1031,.103,.0973));
    p+=dot(p,p.yxz+33.33);
    return fract((p.x+p.y)*p.z);
  }
  float lumps(vec3 p) {
    vec3 i=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    vec4 x=mix(
      vec4(hash3(i),hash3(i+vec3(0,1,0)),hash3(i+vec3(0,0,1)),hash3(i+vec3(0,1,1))),
      vec4(hash3(i+vec3(1,0,0)),hash3(i+vec3(1,1,0)),hash3(i+vec3(1,0,1)),hash3(i+vec3(1))),f.x);
    vec2 y=mix(x.xz,x.yw,f.y);
    return mix(y.x,y.y,f.z);
  }
  vec3 raised(vec3 n, float height) {
    vec3 across=dFdx(-vViewPosition), up=dFdy(-vViewPosition);
    vec3 r1=cross(up,n), r2=cross(n,across);
    float det=dot(across,r1);
    vec3 slope=sign(det)*(dFdx(height)*r1+dFdy(height)*r2);
    return normalize(max(abs(det),1.e-9)*n-slope);
  }
`
function embossed<M extends T.Material>(material: M, name: string, body: string) {
  return layerShader(material, name, (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 partPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\npartPosition=position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + relief)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n{' + body + '}')
  })
}

// Cordura pulled over pool noodles. Long horizontal sags follow the two
// noodles, broken up by diagonal pulls between the staples.
export function drape<M extends T.Material>(material: M) {
  return embossed(
    material,
    'drape',
    `
      vec3 p=partPosition;
      float along=p.x+p.z;
      vec3 q=vec3(p.x*7.,p.y*34.+1.6*sin(along*9.),p.z*7.);
      float pull=lumps(q+vec3(0.,along*5.,0.));
      float crease=1.-abs(2.*lumps(q.yzx*vec3(.8,1.7,1.7)+7.)-1.);
      float noodles=cos((p.y-.13)*92.);
      normal=raised(normal,.0062*pull+.0034*crease*crease+.0012*noodles);
      diffuseColor.rgb*=.8+.2*pull+.08*crease;
    `,
  )
}

// Closed-cell EVA, with moulded pits and scuffed high spots.
export function foam<M extends T.Material>(material: M) {
  return embossed(
    material,
    'foam',
    `
      vec3 p=partPosition;
      float cells=lumps(p*520.)*.6+lumps(p*1130.)*.4;
      float scuff=smoothstep(.56,.8,lumps(p*vec3(34.,60.,34.)+3.));
      float near=1.-smoothstep(1.5,5.,vViewPosition.z);
      normal=raised(normal,near*.00026*cells);
      diffuseColor.rgb*=1.-near*.2*(1.-cells);
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.78,.62,.6),.35*scuff);
    `,
  )
}

export function bumperCloth(weave: T.Texture, ink: T.Texture | null = null) {
  return drape(
    new T.MeshPhysicalMaterial({
      map: ink,
      roughness: 0.94,
      bumpMap: weave,
      bumpScale: 0.00036,
      // Dyed nylon only lifts at the silhouette. A strong sheen would wash
      // the alliance colour out under the overhead banks.
      sheen: 0.22,
      sheenRoughness: 0.7,
      sheenColor: 0x708ddd,
      specularIntensity: 0.6,
    }),
  )
}
