import { arenaLights, floorTexture } from './lighting'
import * as THREE from 'three'
import { createVenue, floorY, frontRow } from './venue'
import { createFinish } from './finish'
const width = 22.5552
const depth = 9.144
const house = 0x0f1319

// The default shadow kernel rotates with the screen pixel. Under close-up
// cameras that reads as moving grit on the carpet. Combine pairs of texels
// with hardware PCF. The 20.4 x 12.9 m frustum needs a wider filter in Y
// to match the physical width in X. Weights are [1,3,4,3,1] and [1,2,3,4,3,2,1].
const carpetShadows = THREE.ShaderChunk.shadowmap_pars_fragment.replace(
  /\/\/ Hardware PCF[\s\S]*?\) \* 0\.2;/,
  `
    vec2 texel = shadowCoord.xy * shadowMapSize + .5;
    vec2 anchor = floor(texel);
    vec2 s = texel - anchor;
    vec3 wx = vec3(4.-3.*s.x,7.,1.+3.*s.x);
    vec4 wy = vec4(3.-2.*s.y,7.-2.*s.y,5.+2.*s.y,1.+2.*s.y);
    vec3 ux = vec3((3.-2.*s.x)/wx.x-2.,(3.+s.x)/7.,s.x/wx.z+2.);
    vec4 uy = vec4((2.-s.y)/wy.x-3.,(4.-s.y)/wy.y-1.,
                   (2.+s.y)/wy.z+1.,s.y/wy.w+3.);
    shadow = 0.;
    for(int j=0;j<4;j++) for(int i=0;i<3;i++) {
      vec2 uv=(anchor-.5+vec2(ux[i],uy[j]))/shadowMapSize;
      shadow += wx[i]*wy[j]*texture(shadowMap,vec3(uv,shadowCoord.z));
    }
    shadow /= 192.;
  `,
)

// The rig is several banks wide. Add a broad tent around the tight kernel,
// so truss shadows keep a core and feather out over about 10 cm. A fixed
// grid of hardware-filtered taps stays still as the camera moves.
const bankShadows = carpetShadows.replace(
  'shadow /= 192.;',
  `
    shadow /= 192.;
    float bank = 0.;
    for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++) {
      vec2 uv = shadowCoord.xy+vec2(i,j)*1.9/shadowMapSize;
      bank += float((3-abs(i))*(3-abs(j)))*texture(shadowMap,vec3(uv,shadowCoord.z));
    }
    shadow = mix(shadow,bank/81.,.58);
  `,
)

export type HallOptions = {
  /** Which end wall carries the blue wash. Matches fieldSurfaces. */
  blueAtLeft?: boolean
  /** Ground the scoring table that the game places on the -Z side. */
  desk?: boolean
}

function floor(
  scene: THREE.Scene,
  cx: number,
  cz: number,
  floorIrradiance: string,
  { desk: hasDesk }: HallOptions,
) {
  const carpet = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({
      color: 0x45474c,
      map: floorTexture('carpet', width, depth),
      roughness: 0.98,
    }),
  )
  // The arena carpet catches broad overhead pools and soft colored
  // bounce from the two driver stations. Fade towards the venue floor.
  carpet.material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + floorIrradiance)
      .replace('#include <shadowmap_pars_fragment>', bankShadows)
      .replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        // The opaque carpet stores the nap in alpha. Layer a longer, oblique
        // pass over the short fibres using the same two mipmapped samples.
        vec2 napUv = mat2(.158, .029, -.038, .253) * vMapUv;
        vec4 nap = texture2D(map, napUv);
        diffuseColor.rgb *= .71 + .39*nap.r + .24*(sampledDiffuseColor.a-.5) + .23*(nap.a-.5);
        // Twelve-foot rolls laid across the field. The pile leans a
        // different way on each, with a tight butt seam between them.
        vec2 metres = (vMapUv * 1.28 - vec2(${width / 2}, ${depth / 2})) * vec2(1., -1.);
        float roll = metres.x/3.6576;
        float seam = abs(fract(roll)-.5)*3.6576;
        float line = max(.0035,.7*fwidth(metres.x));
        diffuseColor.rgb *= 1.+.03*(mod(floor(roll+.5),2.)*2.-1.);
        diffuseColor.rgb *= 1.-.3*(.0035/line)*exp(-seam*seam/(line*line));
        // Traffic flattens and polishes broad, irregular lanes.
        float worn = texture2D(map,metres*vec2(.031,.047)).a + texture2D(map,metres.yx*.083).a-1.;
        diffuseColor.rgb *= 1.+.17*worn;
      `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
        // Stand the tufts up from the same mipmapped height. The relief
        // averages out with distance instead of sparkling.
        vec2 texel = vec2(1./512.,0.);
        vec2 pileSlope = vec2(
          texture2D(map,vMapUv-texel.xy).r-texture2D(map,vMapUv+texel.xy).r,
          texture2D(map,vMapUv+texel.yx).r-texture2D(map,vMapUv-texel.yx).r);
        normal = normalize((viewMatrix*vec4(.62*pileSlope.x,1.,.62*pileSlope.y,0.)).xyz);
      `,
      )
      .replace(
        '#include <opaque_fragment>',
        `
      outgoingLight *= floorIrradiance(metres);
      // Fibre tips catch the rig when seen along the pile.
      outgoingLight *= 1.+.45*pow(1.-saturate(dot(geometryViewDir,normalize(vNormal))),3.);
      #include <opaque_fragment>
    `,
      )
  }
  carpet.rotation.x = -Math.PI / 2
  carpet.position.set(cx, 0, cz)
  carpet.receiveShadow = true
  scene.add(carpet)

  // Diffuse spill onto the venue floor fades to the same color as the horizon.
  const apron = new THREE.PlaneGeometry(36, 28, 144, 112)
  const pos = apron.attributes.position
  const colors = new Float32Array(pos.count * 3)
  const dark = new THREE.Color(house)
  const lit = new THREE.Color(0x41454c)
  const color = new THREE.Color()
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i))
    const z = -pos.getY(i)
    const distance = Math.hypot(Math.max(0, x - width / 2), Math.max(0, Math.abs(z) - depth / 2))
    color.lerpColors(lit, dark, THREE.MathUtils.smoothstep(distance, 0, 5.5))
    // Ground the skirted desk, bleacher risers and carpet lip. These are
    // outside the dynamic shadow frustum, so sample their footprints once.
    const desk = hasDesk
      ? Math.hypot(Math.max(0, x - 3.05), Math.max(0, Math.abs(z + 5.87) - 0.38))
      : Infinity
    const seats = Math.hypot(Math.max(0, x - 12), Math.max(0, frontRow - Math.abs(z)))
    const contact = Math.min(distance * 2.6, desk, seats)
    color.multiplyScalar(0.38 + 0.62 * THREE.MathUtils.smoothstep(contact, 0, 0.46))
    color.toArray(colors, i * 3)
  }
  apron.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const sealed = new THREE.MeshBasicMaterial({
    vertexColors: true,
    map: floorTexture('concrete', width, depth),
    toneMapped: false,
  })
  // Sealed concrete mirrors the battens as long smears. Trace the view ray
  // to their plane, spreading each lamp with the unevenness of the slab.
  sealed.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 hall;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nhall=(modelMatrix*vec4(position,1.)).xyz;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 hall;')
      .replace(
        '#include <opaque_fragment>',
        `
        vec3 ray=normalize(hall-cameraPosition);
        ray.y=max(.02,abs(ray.y));
        vec2 lamp=abs(hall.xz+ray.xz*(4.1-hall.y)/ray.y-vec2(${cx},${cz}));
        float spill=.35+.12/ray.y;
        vec2 bay=abs(fract(lamp/vec2(5.,5.5))-.5)*vec2(5.,5.5);
        float smear=exp(-pow2((lamp.y-10.4)/spill))*exp(-pow2(bay.x/1.5))*step(lamp.x,15.)
          +exp(-pow2((lamp.x-14.4)/spill))*exp(-pow2(bay.y/1.5))*step(lamp.y,11.);
        float polish=(.05+.6*pow(1.-ray.y,4.))*(.4+.8*sampledDiffuseColor.r);
        outgoingLight+=smear*polish*vec3(.5,.56,.66)*smoothstep(0.,.3,vColor.g*4.);
        #include <opaque_fragment>
      `,
      )
  }
  const surround = new THREE.Mesh(apron, sealed)
  surround.position.set(cx, floorY, cz)
  surround.rotation.x = -Math.PI / 2
  scene.add(surround)
  return carpet.material
}

export function stageLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  cx: number,
  cz: number,
  floorIrradiance: string,
  hall: HallOptions = {},
) {
  const fog = arenaLights(scene, renderer, cx, cz, house)
  const carpet = floor(scene, cx, cz, floorIrradiance, hall)
  const updateVenue = createVenue(scene, cx, cz, hall.blueAtLeft)
  const rays =
    new URLSearchParams(location.search).get('quality') !== 'low' &&
    renderer.capabilities.maxFragmentUniforms >= 256
  return {
    carpet,
    carpetShadows,
    rays,
    render: createFinish(renderer, rays),
    update(camera: THREE.PerspectiveCamera, target: THREE.Vector3) {
      updateVenue(camera)
      fog.near = Math.max(5, camera.position.distanceTo(target) + 0.7)
      fog.far = fog.near + 18.5
    },
  }
}
