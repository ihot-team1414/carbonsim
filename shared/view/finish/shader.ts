import * as T from 'three'
import { ground, groundLight, underLamps } from '../ground'

// The basis strips translation and rotation out of the texture coordinates,
// retaining the actual scale of a unit box or an instanced sphere. Keep the
// rest position so shader-side dents carry the skin along with the ball.
const varying = /* glsl */ `
  varying vec3 frcPart;
  flat varying mat3 frcAxes;
  #ifdef FRC_PLY
    flat varying vec3 frcThin;
  #endif
  #ifdef FRC_GORES
    varying float frcRadius;
  #endif
`
const projection = /* glsl */ `
  mat3 basis = mat3(modelViewMatrix);
  #ifdef USE_INSTANCING
    basis *= mat3(instanceMatrix);
  #endif
  #ifdef USE_BATCHING
    basis *= mat3(batchingMatrix);
  #endif
  vec3 metres = max(vec3(length(basis[0]), length(basis[1]), length(basis[2])), vec3(1.e-7));
  frcPart = position * metres;
  frcAxes = mat3(basis[0]/metres.x, basis[1]/metres.y, basis[2]/metres.z);
  #ifdef FRC_GORES
    frcRadius = length(frcPart);
  #endif
  #ifdef FRC_PLY
    // On a centred stock box all eight vertices agree on the sheet thickness.
    vec3 h = abs(frcPart);
    frcThin = h.y <= min(h.x,h.z) ? vec3(0,1,0) : h.x < h.z ? vec3(1,0,0) : vec3(0,0,1);
  #endif
`

const surface = /* glsl */ `
  // The packed texture is sampled below. Leave Three's normal-map hook in
  // place for other layers, including the printed team bumper's drape.
  #undef USE_NORMALMAP_TANGENTSPACE
  #undef USE_NORMALMAP_OBJECTSPACE
  uniform vec2 frcRepeat, frcVariation;
  #ifdef FRC_MIXED
    uniform sampler2D frcMolded;
    uniform vec2 frcMoldedRepeat;
  #endif
  #ifdef FRC_FOLDS
    uniform sampler2D frcFolds;
    uniform vec2 frcFoldRepeat;
  #endif

  // Filter each projection in its own plane. A box face needs just one tap.
  // On curved surfaces blend the gradients, not UVs or tangent-space normals.
  void frcGrain(sampler2D tile, vec2 rate, vec3 w, out vec3 slope, out vec2 finish) {
    #ifdef FRC_GORES
    // Fold eight panels onto one 45-degree sector. Measure along the central
    // meridian and across it, keeping the tooling straight up to each seam.
    vec3 q = normalize(frcPart) * frcRadius;
    float rho = max(.00001, length(q.xz));
    vec2 across = abs(q.x) > abs(q.z) ? vec2(-.3826834,.9238795) : vec2(.9238795,-.3826834);
    vec2 uv = vec2(dot(across,abs(q.xz)), frcRadius*atan(q.y,rho));
    vec4 marks = texture2D(tile, uv*rate) - .5;
    vec3 along = vec3(-q.x*q.y/rho,rho,-q.z*q.y/rho) / max(frcRadius,.00001);
    slope = 2. * (marks.r * vec3(across*sign(q.xz),0.).xzy + marks.g * along);
    finish = marks.ba * smoothstep(.155, .18, rho/max(frcRadius,.00001));
    #else
    vec3 dx = dFdx(frcPart);
    vec3 dy = dFdy(frcPart);
    vec4 x = vec4(0.), y = vec4(0.), z = vec4(0.);
    if(w.x > 0.) x = w.x * (textureGrad(tile, frcPart.zy*rate, dx.zy*rate, dy.zy*rate) - .5);
    if(w.y > 0.) y = w.y * (textureGrad(tile, frcPart.xz*rate, dx.xz*rate, dy.xz*rate) - .5);
    if(w.z > 0.) z = w.z * (textureGrad(tile, frcPart.xy*rate, dx.xy*rate, dy.xy*rate) - .5);
    slope = 2. * vec3(y.r+z.r, x.g+z.g, x.r+y.g);
    finish = x.ba + y.ba + z.ba;
    #endif
  }

  // Integrate a narrow band across the pixel footprint. A seam narrower than
  // one pixel should lose contrast as it recedes instead of blinking on/off.
  float frcBand(float d, float halfWidth, float pixel) {
    float p = max(pixel, .00001);
    return saturate((min(d+.5*p, halfWidth)-max(d-.5*p, -halfWidth))/p);
  }
`

const grain = /* glsl */ `
  #include <normal_fragment_maps>
  vec3 p = frcPart, n = nonPerturbedNormal * frcAxes;
  vec3 w = n*n;
  w *= w;
  w = max(w*w - .0002, vec3(0.));
  w /= max(dot(w, vec3(1.)), 1.e-6);
  vec3 slope;
  vec2 finish;
  frcGrain(normalMap, frcRepeat, w, slope, finish);
  slope *= normalScale.x;
  #ifdef FRC_MIXED
    // One skinned robot draw combines bare rails with rubber rollers and
    // painted housings. Use the finish carried by each triangle.
    float bare = smoothstep(.1,.78,metalnessFactor);
    slope *= bare;
    finish *= bare;
    if (fine > .5) {
      vec3 peelSlope;
      vec2 peel;
      frcGrain(frcMolded, frcMoldedRepeat, w, peelSlope, peel);
      slope += (1.-bare) * (.05 + .15*roughnessFactor) * peelSlope;
      finish += (1.-bare) * .77 * peel;
    }
  #endif
  diffuseColor.rgb *= 1. + frcVariation.x * finish.x;
  roughnessFactor += frcVariation.y * finish.y;
`

const treatment = {
  plain: '',
  clear: '',
  floor: '',
  cloth: /* glsl */ `
    // The larger gathers persist after the individual stitches disappear.
    if (fine > .5) {
      vec3 foldSlope;
      vec2 folds;
      frcGrain(frcFolds, frcFoldRepeat, w, foldSlope, folds);
      slope += .31 * foldSlope;
      diffuseColor.rgb *= 1. + .33 * folds.x;
      roughnessFactor += .19 * folds.y;
    }
  `,
  plywood: /* glsl */ `
    float across = dot(p, frcThin);
    float edge = 1. - abs(dot(n, frcThin));
    float stripe = across * 1963.495; // alternating 1.6 mm veneers
    float thin = 1. - smoothstep(.0004, .0017, fwidth(across));
    float plies = cos(stripe);
    float glue = 1. - smoothstep(.03, .39, abs(plies));
    diffuseColor.rgb *= 1. - edge * (.105 + thin * (.17*plies + .22*glue));
    slope += frcThin * .08 * thin * edge * sin(stripe);
  `,
  printed: /* glsl */ `
    // Fused filament ridges on vertical faces and infill across the top.
    vec3 run = w.y > .5 ? vec3(.7071,0,.7071) : vec3(0,1,0);
    float row = dot(run,p) / .00028;
    float close = 1. - smoothstep(.17,.75,fwidth(row));
    slope += run * (.21 * close * sin(row*6.2831853));
    diffuseColor.rgb *= 1. + .14 * close * cos(row*6.2831853);
  `,
  tennis: /* glsl */ `
    // The bond between two dumbbell-shaped felt pieces is a single continuous
    // curve. Project its gradient onto the sphere to keep a constant width.
    float r = max(.001, length(p));
    vec3 unit = p/r;
    vec3 g = vec3(-2.7*unit.x, 1., 2.7*unit.z);
    g -= unit * dot(unit,g);
    float norm = max(.1, length(g));
    float d = (p.y - 1.35 * (p.x*p.x-p.z*p.z)/r) / norm;
    float width = .027*r, pixel = fwidth(d);
    float bond = frcBand(d, width, pixel);
    float lip = frcBand(abs(d)-width, .38*width, pixel);
    slope = slope * (1.-.88*bond) + .34 * lip * sign(d) * g/norm;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.81,.78,.68), .93*bond) * (1.-.25*lip);
    roughnessFactor -= .23*bond;
  `,
  moldedBall: /* glsl */ `
    // A shallow parting line with a small raised flash and a round pour gate.
    float d = p.y, pixel = fwidth(d);
    float line = frcBand(d, .00077, pixel);
    float rim = frcBand(abs(d)-.0011, .00036, pixel);
    float pole = length(p.xz);
    float gate = frcBand(pole-.0031, .00051, fwidth(pole)) * step(0., p.y);
    slope.y -= .2 * line * sign(d);
    diffuseColor.rgb *= 1. - .23*line + .1*rim - .26*gate;
    roughnessFactor -= .16 * (line+gate);
  `,
  playground: /* glsl */ `
    // Eight molded gores terminate at a circular patch. The valve on one
    // patch and the panel channels make rotation visible even from the side.
    vec2 dir = abs(p.x) < abs(p.z) ? vec2(1,0) : vec2(0,1);
    vec2 diagonal = vec2(.707107, p.x*p.z > 0. ? -.707107 : .707107);
    if(abs(dot(p.xz,diagonal)) < abs(dot(p.xz,dir))) dir = diagonal;
    float pole = length(p.xz);
    float cap = pole - length(p)*.17;
    float cut = dot(p.xz,dir);
    float pixel = fwidth(cap);
    float span = abs(dot(dFdx(p.xz),dir)) + abs(dot(dFdy(p.xz),dir));
    float groove = frcBand(cut, .0017, span) * smoothstep(-.001,.002,cap);
    float ring = frcBand(cap, .0019, pixel);
    vec2 radial = p.xz / max(.0001,pole);
    float valve = step(0., p.y) * (.76 * frcBand(pole, .0052, pixel) + .22 * frcBand(pole, .0019, pixel));
    float recess = max(groove, ring);
    slope *= 1. - .84 * max(recess, 1. - smoothstep(-.001,.003,cap));
    slope.xz += .34 * (dir * groove * sign(cut) + radial * ring * sign(cap));
    diffuseColor.rgb *= (1.-.42*recess) * (1.-valve);
    roughnessFactor -= .21*recess + .12*valve;
  `,
  net: /* glsl */ `
    // Project an open knotted mesh onto the collision envelope. Rotate the
    // strands 45 degrees and round their normals so the lamps catch the braid.
    vec3 u = w.x > max(w.y,w.z) ? vec3(0,0,1) : vec3(1,0,0);
    vec3 v = w.y > max(w.x,w.z) ? vec3(0,0,1) : vec3(0,1,0);
    vec2 panel = vec2(dot(p,u), dot(p,v));
    mat2 turn = mat2(.707107,.707107,-.707107,.707107);
    vec2 strand = turn*panel, pixel = fwidth(strand);
    vec2 d = (fract(strand/.046+.5)-.5) * .046;
    float a = frcBand(d.x, .00155, pixel.x);
    float b = frcBand(d.y, .00155, pixel.y);
    float knot = frcBand(length(d), .0036, max(pixel.x,pixel.y));
    float cover = max(a+b-a*b, knot);
    cover = mix(cover, .134, smoothstep(.016,.046,max(pixel.x,pixel.y)));
    diffuseColor.a *= cover;
    // Only one layer of cord on a closed box or prism. A zero-thickness
    // plane through the part origin still shows the braid from either side.
    if (diffuseColor.a < .002 || (!gl_FrontFacing && abs(dot(p,n)) > .0001)) discard;
    vec2 braid = (a > b ? vec2(d.x*a,0.) : vec2(0.,d.y*b)) * turn;
    slope -= (u*braid.x + v*braid.y) * (1.-knot) * 580.;
    diffuseColor.rgb *= 1.-.23*knot;
  `,
}
export type Treatment = keyof typeof treatment

const normals = /* glsl */ `
  // Project the height gradient onto the surface before returning to view
  // space. A flat normal map leaves the original smooth normal unchanged.
  normal = normalize(normal - frcAxes * (slope - n*dot(n,slope)));
  #ifdef USE_ANISOTROPY
    // Brush along the rail, or around the circumference of a turned shaft.
    vec3 along = abs(n.y) < .94 ? cross(vec3(0,1,0),n) : vec3(1,0,0);
    vec3 tangent = normalize(cross(frcAxes*along, normal));
    tbn = mat3(cross(normal,tangent), -tangent, normal);
  #endif
`

const reflection = /* glsl */ `
  #include <lights_physical_fragment>
  #ifdef USE_SHEEN
    // Follow ink, instance colours and the actual yarn, including a coloured
    // number print mapped onto an otherwise white piece of cloth.
    material.sheenColor *= mix(saturate(diffuseColor.rgb), vec3(1.), .24);
  #endif
  #if defined(FRC_MIXED) && defined(USE_ANISOTROPY)
    material.anisotropy *= bare;
    material.alphaT = mix(pow2(material.roughness),material.alphaT,bare);
  #endif
`

// Share the reflected light between the two faces of sheet stock. Direct and
// environment highlights retain their energy as the clear layer thins out.
const transparent = /* glsl */ `
  float graze = pow(1. - saturate(dot(normal, geometryViewDir)), 5.);
  float marks = max(0., finish.x + .5);
  float film = min(.24, .115*marks + .021*smoothstep(.03,.45,finish.y));
  float sheet = mix(diffuseColor.a, .53, graze);
  diffuseColor.a = sheet + (1.-sheet)*film;
  outgoingLight = (totalDiffuse*(.13*sheet + .39*film) + .5*totalSpecular)/max(diffuseColor.a,.001);
`
const floor = /* glsl */ `
  // Tape lying on the actual field shares the carpet's light and rubber wear.
  // On an unbaked bench or a vertical surface retain the physical lighting.
  vec3 world = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
  if (world.y < .012 && dot(viewMatrix[1].xyz, nonPerturbedNormal) > .5 && textureSize(groundLight,0).x > 1) {
    vec2 at = world.xz - groundCentre;
    float used = texture2D(groundWear, carpetUv(at)).r;
    outgoingLight = mix(diffuseColor.rgb, vec3(.012), .75*(1.-exp(-1.5*used))) * floorIrradiance(at);
  }
`

export function finishShader(
  shader: T.WebGLProgramParametersWithUniforms,
  kind: Treatment,
  repeat: T.Vector2,
  variation: T.Vector2,
  folds?: T.Texture,
  molded?: T.Texture,
) {
  underLamps(shader)
  shader.uniforms.frcRepeat = { value: repeat }
  shader.uniforms.frcVariation = { value: variation }
  if (folds) {
    shader.uniforms.frcFolds = { value: folds }
    shader.uniforms.frcFoldRepeat = { value: folds.repeat }
  }
  const mixed = shader.skinning && molded
  if (mixed) {
    shader.uniforms.frcMolded = { value: mixed }
    shader.uniforms.frcMoldedRepeat = { value: mixed.repeat }
  }
  if (kind === 'floor') Object.assign(shader.uniforms, ground)
  const header =
    (kind === 'plywood' ? '#define FRC_PLY\n' : '') +
    (kind === 'playground' ? '#define FRC_GORES\n' : '') +
    (mixed ? '#define FRC_MIXED\n' : '') +
    (folds ? '#define FRC_FOLDS\n' : '') +
    varying
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\n' + header)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + projection)
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      '#include <common>\n' + header + surface + (kind === 'floor' ? groundLight : ''),
    )
    .replace('#include <normal_fragment_maps>', grain + treatment[kind] + normals)
    .replace('#include <lights_physical_fragment>', reflection)
    .replace(
      '#include <opaque_fragment>',
      (kind === 'clear' ? transparent : kind === 'floor' ? floor : '') +
        '\n#include <opaque_fragment>',
    )
}
