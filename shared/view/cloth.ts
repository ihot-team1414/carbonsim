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

// Cordura stapled over pool noodles. It lies almost flat along each side with a
// shallow sag between the noodles. Short sharp pleats gather where it turns a
// corner, and handling leaves faint pale rubs along the top edge.
export function drape<M extends T.Material>(material: M) {
  return embossed(
    material,
    'drape',
    `
      vec3 p=partPosition;
      float along=p.x+p.z, corner=smoothstep(.31,.43,min(abs(p.x),abs(p.z)));
      // Long soft hollows, with a few short tucks running off at a slant.
      float sag=lumps(vec3(p.x*6.,p.y*13.,p.z*6.));
      float slant=p.y*30.+along*5.*sin(along*3.1+2.*sag);
      float tuck=1.-abs(2.*lumps(vec3(p.x*9.,slant,p.z*9.)+11.)-1.);
      tuck*=tuck; tuck*=tuck*smoothstep(.45,.75,lumps(p*vec3(4.,9.,4.)+3.));
      float pleat=1.-abs(2.*lumps(vec3((p.x-p.z)*46.,p.y*9.,along*7.))-1.);
      float close=1.-smoothstep(1.2,4.5,vViewPosition.z);
      vec2 yarn=sin(vec2(along,p.y)*5200.);
      normal=raised(normal,.0050*sag+.0016*tuck+corner*.0019*pleat*pleat
        +.0008*cos((p.y-.125)*98.)+close*.000035*yarn.x*yarn.y);
      diffuseColor.rgb*=.90+.14*sag-.10*tuck-.15*corner*(1.-pleat)*(1.-pleat);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(dot(diffuseColor.rgb,vec3(.33)))+.015,.10*smoothstep(.55,.8,lumps(p*vec3(21.,60.,21.)+5.)));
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
      roughness: 0.78,
      bumpMap: weave,
      bumpScale: 0.00036,
      // Dyed nylon only lifts at the silhouette. A strong sheen would wash
      // the alliance colour out under the overhead banks.
      sheen: 0.3,
      sheenRoughness: 0.7,
      sheenColor: 0x708ddd,
      specularIntensity: 0.75,
    }),
  )
}
