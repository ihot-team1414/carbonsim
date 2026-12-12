import * as THREE from 'three'
import { createVenue, floorY, frontRow } from './venue'
import { createFinish } from './finish'
import { bindRayLighting, type RobotLights } from './rayLighting'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz, FIELD_MAX_X, FIELD_MAX_Z } from './fieldLayout'

const width = 22.5552
const depth = 9.144
const house = 0x111621

// Capture the overhead banks and side reflectors once. They appear in the
// brushed metal even when the camera is looking straight down at the field.
function reflections(renderer: THREE.WebGLRenderer) {
  const rig = new THREE.Scene()
  rig.background = new THREE.Color(0x202329)
  const plane = new THREE.PlaneGeometry()
  const panel = (color: number, intensity: number) =>
    new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) })
  const key = panel(0xfff7e9, 31)
  const cool = panel(0xd1e7ff, 29)
  const bounce = panel(0xf5f7fa, 2.55)
  function bank(
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    aimX = 0,
  ) {
    const light = new THREE.Mesh(plane, mat)
    light.scale.set(w, h, 1)
    light.position.set(x, y, z)
    light.lookAt(aimX, 0, 0)
    rig.add(light)
  }
  for (const x of [-4.3, 0, 4.3]) {
    bank(key, x, 8, 3.6, 3.6, 0.62, x)
    bank(cool, x, 8, -3.6, 3.6, 0.62, x)
  }
  for (const side of [-1, 1]) {
    bank(bounce, 9 * side, 1.5, 0, 1.8, 5.6)
    // Long strip boxes break into bright streaks on shafts and rolled edges.
    bank(cool, 8 * side, 4.2, 0, 9, 0.52)
    bank(key, 0, 4, side * 8, 12, 0.45)
    bank(bounce, 0, 1.2, 9 * side, 8, 1.1)
    bank(cool, side * 4.5, 2.45, side * 6, 0.24, 3.8)
    bank(key, -side * 5.9, 2.5, side * 4, 0.38, 3.3)
  }
  const generator = new THREE.PMREMGenerator(renderer)
  const map = generator.fromScene(rig, 0.022)
  generator.dispose()
  plane.dispose()
  for (const mat of [key, cool, bounce]) mat.dispose()
  return map.texture
}

// Short, irregular tufts over a coarser heather. Mipmaps let the fine pile
// disappear naturally in the overhead shot without shimmering during motion.
function floorTexture(surface: 'carpet' | 'concrete') {
  const size = 512
  const pixels = new Uint8Array(size * size * 4)
  const flecks = new Float32Array(size * size)
  let seed = 2023
  for (let i = 0; i < flecks.length; i++) {
    seed = (seed * 16807) % 2147483647
    flecks[i] = seed / 2147483647 - 0.5
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const previous = (i + flecks.length - size) % flecks.length
      const tuft = flecks[i] + 0.64 * flecks[previous]
      const heather = flecks[(y >> 2) * (size >> 2) + (x >> 2)]
      let shade = 189 + 61 * tuft + 34 * heather
      if (surface === 'concrete') {
        // Saw-cut expansion joints and exposed aggregate in the service aisle.
        const patch = flecks[(y >> 5) * (size >> 5) + (x >> 5)]
        shade = 211 + 42 * tuft + 19 * heather + 7 * patch
        if (x < 2 || y < 2) shade *= 0.48
        else if (x === 2 || y === 2) shade += 19
      }
      pixels[i * 4] = pixels[i * 4 + 1] = pixels[i * 4 + 2] = Math.min(255, shade)
      pixels[i * 4 + 3] = 255
    }
  }
  const map = new THREE.DataTexture(pixels, size, size)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  if (surface === 'carpet') map.repeat.set(width / 1.28, depth / 1.28)
  else map.repeat.set(36 / 3.05, 28 / 3.05)
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}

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

function floor(scene: THREE.Scene) {
  const carpet = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({
      color: 0x474950,
      map: floorTexture('carpet'),
      roughness: 0.98,
    }),
  )
  // The arena carpet catches broad overhead pools and soft colored
  // bounce from the two driver stations. Fade towards the venue floor.
  carpet.material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <shadowmap_pars_fragment>', carpetShadows)
      .replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        // A second, oblique sample at the scale of compressed carpet pile.
        vec2 nap = mat2(.138, .019, -.019, .138) * vMapUv;
        diffuseColor.rgb *= .60 + .54 * texture2D(map, nap).r;
      `,
      )
      .replace(
        '#include <opaque_fragment>',
        `
      vec2 p=(vMapUv*1.28-vec2(11.2776,4.572));
      vec2 d=abs(p);
      float facing=smoothstep(5.,8.3,d.x);
      vec3 bounce=mix(vec3(1.,.18,.08),vec3(.035,.33,1.),step(0.,p.x));
      vec2 beam=vec2(p.x-6.4*clamp(floor(p.x/6.4+.5),-1.,1.),p.y-.28);
      float pool=exp(-dot(beam,beam)*.245);
      float perimeter=1.-.56*smoothstep(.65,1.12,max(d.x/8.3,d.y/4.07));
      // The perimeter rail and end walls block low-angle arena fill.
      vec2 gap = d - vec2(${FIELD_MAX_X - cx},${FIELD_MAX_Z - cz});
      float contact = abs(max(gap.x,gap.y));
      float shade = .32/(1.+190.*contact*contact);
      outgoingLight*=perimeter*(.54+.55*pool)*(1.-shade);
      outgoingLight+=.008*bounce*facing*perimeter;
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
  const lit = new THREE.Color(0x414754)
  const color = new THREE.Color()
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i))
    const z = -pos.getY(i)
    const distance = Math.hypot(Math.max(0, x - width / 2), Math.max(0, Math.abs(z) - depth / 2))
    color.lerpColors(lit, dark, THREE.MathUtils.smoothstep(distance, 0, 5.5))
    // Ground the skirted desk, bleacher risers and carpet lip. These are
    // outside the dynamic shadow frustum, so sample their footprints once.
    const desk = Math.hypot(Math.max(0, x - 3.05), Math.max(0, Math.abs(z + 5.87) - 0.38))
    const seats = Math.hypot(Math.max(0, x - 12), Math.max(0, frontRow - z))
    const contact = Math.min(distance * 2.6, desk, seats)
    color.multiplyScalar(0.38 + 0.62 * THREE.MathUtils.smoothstep(contact, 0, 0.46))
    color.toArray(colors, i * 3)
  }
  apron.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const surround = new THREE.Mesh(
    apron,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      map: floorTexture('concrete'),
      toneMapped: false,
    }),
  )
  surround.position.set(cx, floorY, cz)
  surround.rotation.x = -Math.PI / 2
  scene.add(surround)
  return carpet.material
}

export function createLighting(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.NeutralToneMapping
  renderer.toneMappingExposure = 1.01
  scene.background = new THREE.Color(house)
  const fog = new THREE.Fog(house, 6, 31)
  scene.fog = fog
  scene.environment = reflections(renderer)
  scene.environmentIntensity = 0.56

  // One fixed shadow frustum for the entire field. Align the long edge with
  // field X to keep texel density high and prevent swimming while tracking.
  const key = new THREE.DirectionalLight(0xfff5e9, 4.55)
  key.target.position.set(cx, 0, cz)
  key.position.set(cx - 5.8, 12, cz + 5.8)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.bias = -0.00024
  key.shadow.normalBias = 0.003
  key.shadow.radius = 1.05
  const shadow = key.shadow.camera
  shadow.up.set(0, 0, -1)
  Object.assign(shadow, { left: -10.2, right: 10.2, bottom: -6.15, top: 6.75, near: 4, far: 24 })
  shadow.updateProjectionMatrix()
  scene.add(key, key.target)

  const rim = new THREE.DirectionalLight(0xc5e0ff, 2.34)
  rim.position.set(2.2, 1.25, -5)
  scene.add(rim, new THREE.HemisphereLight(0xf0f4ff, 0x868693, 0.19))
  for (const offset of [-6, 0, 6]) {
    const pool = new THREE.PointLight(0xe1ecff, 15, 8)
    pool.position.set(cx + offset, 4.45, cz - 0.36)
    scene.add(pool)
  }
  // Cool, grazing back light traces the carbon tubes and warms the
  // carpet very little. The falloff is relative to the moving chassis.
  const edge = new THREE.PointLight(0xd0e6ff, 12, 4.2)
  scene.add(edge)
  const carpet = floor(scene)
  const updateVenue = createVenue(scene)
  const rays =
    new URLSearchParams(location.search).get('quality') !== 'low' &&
    renderer.capabilities.maxFragmentUniforms >= 256
  let updateRays: (() => void) | undefined
  const render = createFinish(renderer, rays)
  return {
    render,
    bindRobot(robot: RobotLights) {
      if (rays) updateRays = bindRayLighting(robot, carpet, carpetShadows)
    },
    update(camera: THREE.PerspectiveCamera, target: THREE.Vector3, robot: THREE.Vector3) {
      updateVenue(camera)
      updateRays?.()
      edge.position.set(robot.x + 0.2, robot.y + 2.6, robot.z + 1.25)
      fog.near = Math.max(5, camera.position.distanceTo(target) + 0.7)
      fog.far = fog.near + 18.5
    },
  }
}
