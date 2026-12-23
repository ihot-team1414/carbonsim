import * as T from 'three'
import { photo, photosReady } from './photo'
import { fieldLamps } from './rig'

// The path-traced view from the middle of the field, with its lamps put back at
// full strength. An 8-bit image cannot hold them, and they draw the small hard
// highlights along every tube and shaft.
function surroundings(renderer: T.WebGLRenderer, probe: T.Texture) {
  const rig = new T.Scene()
  const dome = new T.Mesh(
    new T.SphereGeometry(40, 48, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      uniforms: { probe: { value: probe } },
      vertexShader:
        'varying vec3 ray; void main(){ ray=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `
        varying vec3 ray;
        uniform sampler2D probe;
        void main(){
          vec3 d=normalize(ray);
          vec2 uv=vec2(atan(d.z,d.x)*.15915494+.5,asin(d.y)*.31830989+.5);
          vec3 c=pow(textureLod(probe,uv,0.).rgb,vec3(2.4))*1.2;
          // People, tables and stands round the field give metal something
          // to reflect besides black cloth.
          c+=vec3(.020,.019,.030)*exp(-pow((d.y-.06)/.16,2.));
          gl_FragColor=vec4(c,1.);
        }`,
    }),
  )
  rig.add(dome)
  // Larger and dimmer than the real lenses, with the same light. The map's
  // texels could not hold them otherwise.
  const glow = new T.MeshBasicMaterial({ color: new T.Color(1, 0.965, 0.92).multiplyScalar(26) })
  const disc = new T.CircleGeometry(0.3, 20)
  for (const { x, y, z, aim } of fieldLamps) {
    const lamp = new T.Mesh(disc, glow)
    lamp.position.set(x - 0.9, y - 0.7, z - 0.35)
    lamp.lookAt(x * 0.94, 0, aim)
    rig.add(lamp)
  }
  const generator = new T.PMREMGenerator(renderer)
  const map = generator.fromScene(rig, 0, 0.1, 100, { size: 256 })
  generator.dispose()
  rig.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    o.geometry.dispose()
    o.material.dispose()
  })
  return map.texture
}

export function arenaLights(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  cx: number,
  cz: number,
  probeUrl: string,
) {
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  // The finish pass develops the picture itself. This covers the plain fallback.
  renderer.toneMapping = T.AgXToneMapping
  renderer.toneMappingExposure = 1
  const house = 0x020203
  scene.background = new T.Color(house)
  // Stage haze catches the violet wash and just lifts the far blacks.
  scene.fog = new T.FogExp2(0x08070d, 0.0075)
  const probe = photo(probeUrl, { mipmaps: false })
  const light = () => (scene.environment = surroundings(renderer, probe))
  const ready = photosReady().then(light)
  // Rendered textures have no CPU copy for three to re-upload after a reset.
  renderer.domElement.addEventListener('webglcontextrestored', light)

  // The near truss is the key. It crosses the field at about 50 degrees, which
  // gives every tube a bright side and a dark side. The far truss rims shapes
  // from behind, a little cooler. The rest arrives from the surroundings. One
  // fixed frustum covers the field, aligned with its long side to keep texels
  // small and stop shadows swimming with the camera.
  const key = new T.DirectionalLight(0xfff4e4, 2.9)
  key.target.position.set(cx, 0, cz)
  key.position.set(cx - 4, 10.5, cz + 7.5)
  const rim = new T.DirectionalLight(0xd9e4ff, 1.5)
  rim.target = key.target
  rim.position.set(cx + 5, 7, cz - 8)
  scene.add(rim)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.bias = -0.00024
  key.shadow.normalBias = 0.004
  key.shadow.radius = 1.05
  key.shadow.intensity = 0.94
  const shadow = key.shadow.camera
  shadow.up.set(0, 0, -1)
  Object.assign(shadow, { left: -10.2, right: 10.2, bottom: -6.15, top: 6.75, near: 4, far: 24 })
  shadow.updateProjectionMatrix()
  scene.add(key, key.target)
  return { key, ready }
}
