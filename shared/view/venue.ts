import * as T from 'three'
import { floorY, washLight } from './ground'
import { photo } from './photo'
import { fieldLamps, hall, roofLamps, washPitch } from './rig'
import drapePhoto from './photo/drape.webp'
import hallPhoto from './photo/hall.webp'

export { floorY } from './ground'
const { halfWidth, halfDepth, drape: drapeHeight } = hall

/** Light from the fixtures behind each alliance. The field at full light is 1. */
export const washes = {
  blue: new T.Color(0.02, 0.1, 0.95),
  red: new T.Color(0.95, 0.018, 0.03),
}
const violet = new T.Color(0.2, 0.035, 0.7)
const indigo = new T.Color(0.03, 0.09, 0.8)

// The hall behind the drape is a photograph of a real roof. Pin it to walls and
// a ceiling at their own distance, so it shifts as the camera crosses the field.
export function createBackdrop(cx: number, cz: number) {
  const dome = new T.Mesh(
    new T.SphereGeometry(1, 48, 32),
    new T.ShaderMaterial({
      name: 'Hall',
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        hall: { value: photo(hallPhoto, { mipmaps: false, repeat: true }) },
        centre: { value: new T.Vector2(cx, cz) },
      },
      vertexShader: `
        varying vec3 ray;
        void main(){
          ray=position;
          vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
          gl_Position=p.xyww;
        }`,
      fragmentShader: `
        varying vec3 ray;
        uniform sampler2D hall;
        uniform vec2 centre;
        void main(){
          vec3 d=normalize(ray);
          vec3 room=vec3(29.,13.,24.), eye=cameraPosition-vec3(centre.x,0.,centre.y);
          vec3 at=clamp(eye,vec3(-24.,1.,-19.),vec3(24.,9.,19.));
          vec3 face=(mix(-room,room,step(vec3(0.),d))-at)/(d+vec3(1.e-5));
          vec3 hit=at+d*min(face.x,min(face.z,d.y>0.?face.y:1.e4))-vec3(0.,1.7,0.);
          d=normalize(hit);
          float v=asin(d.y)*.63661977;
          vec3 c=pow(textureLod(hall,vec2(atan(d.z,d.x)*.15915494+.523,clamp(v,.002,.998)),0.).rgb,vec3(2.4));
          // Hardly lit at all. The drapes throw a little violet up the walls.
          c*=vec3(.010,.013,.022)+vec3(.022,.008,.055)*exp(-v*11.);
          gl_FragColor=vec4(mix(vec3(.0012),c,smoothstep(-.02,.03,v)),1.);
        }`,
    }),
  )
  dome.name = 'Hall'
  dome.frustumCulled = false
  dome.renderOrder = 10
  return dome
}

// Static dressing is lit once, by hand, in its vertex colours. The hall needs
// neither extra lights nor shadow-map draws.
function dressing(shape: T.BufferGeometry, material: T.Material) {
  const transforms: T.Matrix4[] = []
  const colors: T.Color[] = []
  function box(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tilt = 0,
    roll = 0,
    light = 1,
  ) {
    const matrix = new T.Matrix4().makeRotationFromEuler(new T.Euler(tilt, 0, roll))
    matrix.scale(new T.Vector3(w, h, d)).setPosition(x, y, z)
    transforms.push(matrix)
    colors.push(new T.Color(color).multiplyScalar(light))
  }
  function finish() {
    const mesh = new T.InstancedMesh(shape, material, transforms.length)
    transforms.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, colors[i])
    })
    return mesh
  }
  return { box, finish }
}
type Box = ReturnType<typeof dressing>['box']

const alloy = 0x9aa0a8
/** A square lighting truss along local X, or along Z when `turned`. */
function truss(box: Box, x: number, y: number, z: number, length: number, turned = false) {
  const half = 0.14
  const put = (
    along: number,
    up: number,
    across: number,
    l: number,
    t: number,
    lean = 0,
    light = 1,
  ) =>
    turned
      ? box(alloy, x + across, y + up, z + along, t, lean ? l : t, lean ? t : l, lean, 0, light)
      : box(alloy, x + along, y + up, z + across, lean ? t : l, lean ? l : t, t, 0, lean, light)
  for (const up of [-half, half])
    for (const across of [-half, half]) put(0, up, across, length, 0.045, 0, up > 0 ? 0.8 : 0.42)
  const bays = Math.round(length / 0.34)
  for (let i = 0; i < bays; i++)
    for (const across of [-half, half])
      put(((i + 0.5) / bays - 0.5) * length, 0, across, 0.42, 0.02, i % 2 ? 0.86 : -0.86, 0.5)
}

function curtains(span: number, end: boolean, side: number, endWash: T.Color[], drape: T.Texture) {
  const cloth = new T.Mesh(
    new T.PlaneGeometry(span, drapeHeight),
    new T.ShaderMaterial({
      name: 'Velour drape',
      side: T.DoubleSide,
      uniforms: { drape: { value: drape }, endWash: { value: endWash } },
      vertexShader:
        'varying vec2 at; void main(){ at=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `
        varying vec2 at;
        uniform sampler2D drape;
        ${washLight}
        void main(){
          float x=at.x*${(span / 4).toFixed(2)}, y=at.y*${drapeHeight};
          float fold=pow(texture2D(drape,vec2(x,at.y)).r,2.2);
          // Panels overlap at each upright. Neighbours never hang alike.
          float panel=fract(sin(floor(x*1.3333)*41.7)*913.);
          float join=smoothstep(0.,.018,abs(fract(x*1.3333)-.5)*2.)*.5+.5;
          // Black velour drinks nearly all of it. What comes back is colour.
          vec3 light=washAt(vec2((at.x-.5)*${span.toFixed(1)},y),${side.toFixed(1)},${end},0.);
          float lit=fold*(.35+.65*fold)*join*(.8+.4*panel);
          gl_FragColor=vec4(light*lit*.24+vec3(.0012,.0012,.0014)*fold,1.);
        }`,
    }),
  )
  cloth.position.y = drapeHeight / 2
  cloth.rotation.y = Math.PI
  return cloth
}

// Haze makes each beam visible. One quad per beam turns about its own axis to
// face the camera and fades to nothing at its edges and its far end.
type Beam = { from: T.Vector3; to: T.Vector3; width: [number, number]; tone: T.Color }
function beams(list: Beam[]) {
  const attributes: Record<string, number[]> = { position: [], ray: [], corner: [], tone: [] }
  const index: number[] = []
  for (const { from, to, width, tone } of list) {
    const base = attributes.position.length / 3
    const ray = to.clone().sub(from)
    for (const t of [0, 1])
      for (const s of [-1, 1]) {
        attributes.position.push(...from.toArray())
        attributes.ray.push(...ray.toArray())
        attributes.corner.push(s, t, width[t])
        attributes.tone.push(tone.r, tone.g, tone.b)
      }
    index.push(base, base + 1, base + 2, base + 2, base + 1, base + 3)
  }
  const geometry = new T.BufferGeometry()
  for (const [name, values] of Object.entries(attributes))
    geometry.setAttribute(name, new T.Float32BufferAttribute(values, 3))
  geometry.setIndex(index)
  const mesh = new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      name: 'Haze',
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
      blending: T.AdditiveBlending,
      vertexShader: `
        attribute vec3 ray, corner, tone;
        varying vec2 across;
        varying vec3 light;
        void main(){
          vec3 from=(modelMatrix*vec4(position,1.)).xyz, along=mat3(modelMatrix)*ray;
          vec3 at=from+along*corner.y, eye=cameraPosition-at;
          vec3 side=normalize(cross(along,eye));
          across=corner.xy;
          // Looking down a beam, or standing in one, there is nothing to see.
          float turned=length(cross(normalize(along),normalize(eye)));
          light=tone*turned*smoothstep(1.,4.,length(eye));
          gl_Position=projectionMatrix*viewMatrix*vec4(at+side*corner.x*corner.z,1.);
        }`,
      fragmentShader: `
        varying vec2 across;
        varying vec3 light;
        void main(){
          float s=1.-across.x*across.x, t=across.y;
          gl_FragColor=vec4(light*s*s*(1.-t)*(1.-t)/(1.+5.*t),1.);
        }`,
    }),
  )
  mesh.name = 'Venue · haze'
  mesh.frustumCulled = false
  return mesh
}

// The heads on the trusses, and working lights far up in the dark roof.
function overhead(shape: T.BufferGeometry, material: T.Material, cx: number, cz: number) {
  const group = new T.Group()
  group.name = 'Venue · lighting rig'
  group.position.set(cx, 0, cz)
  const batch = dressing(shape, material)
  for (const z of [-5.9, 5.9]) truss(batch.box, 0, 7.35, z, 20.4)
  for (const x of [-10.2, 10.2]) truss(batch.box, x, 7.35, 0, 11.8, true)
  for (const z of [-1.3, 1.3]) truss(batch.box, 0, 8.55, z, 17)
  const glow = new T.InstancedMesh(
    new T.CircleGeometry(1, 20),
    new T.MeshBasicMaterial({ fog: false }),
    fieldLamps.length + roofLamps.length,
  )
  const pose = new T.Object3D()
  const color = new T.Color()
  const down = new T.Vector3()
  const haze: Beam[] = []
  fieldLamps.forEach(({ x, y, z, aim }, i) => {
    const from = new T.Vector3(x, y, z)
    down
      .set(x * 0.94, 0, aim)
      .sub(from)
      .normalize()
    const tilt = Math.atan2(down.z, -down.y)
    batch.box(0x33363b, x, y + 0.27, z, 0.34, 0.1, 0.2)
    batch.box(0x24262a, x, y + 0.08, z, 0.26, 0.34, 0.26, -tilt)
    pose.position.copy(from).addScaledVector(down, 0.1)
    pose.lookAt(from.clone().add(down))
    pose.scale.setScalar(0.105)
    pose.updateMatrix()
    glow.setMatrixAt(i, pose.matrix)
    // No two heads are quite the same white.
    const age = Math.sin(i * 12.9898) * 0.5 + 0.5
    glow.setColorAt(i, color.setRGB(1, 0.95 + 0.04 * age, 0.88 + 0.12 * age).multiplyScalar(34))
    haze.push({
      from: pose.position.clone(),
      to: from.clone().addScaledVector(down, 5.4),
      width: [0.1, 0.95],
      tone: color.setRGB(0.16, 0.158, 0.17).clone(),
    })
  })
  roofLamps.forEach(({ x, y, z }, i) => {
    pose.position.set(x, y, z)
    pose.rotation.set(Math.PI / 2, 0, 0)
    pose.scale.setScalar(0.11)
    pose.updateMatrix()
    glow.setMatrixAt(fieldLamps.length + i, pose.matrix)
    // Some are out.
    const on = Math.sin(i * 78.233) > -0.45 ? 2.4 : 0.02
    glow.setColorAt(fieldLamps.length + i, color.setRGB(on, 0.93 * on, 0.8 * on))
  })
  group.add(batch.finish(), glow, beams(haze))
  return group
}

// The screen behind the scoring table carries the broadcast, a moment late.
const screen = { width: 5.12, height: 2.88, y: 3.35 }
function broadcast(feed: T.Texture) {
  const panel = new T.Mesh(
    new T.PlaneGeometry(screen.width, screen.height),
    new T.ShaderMaterial({
      name: 'LED wall',
      uniforms: { feed: { value: feed } },
      vertexShader:
        'varying vec2 at; void main(){ at=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `
        varying vec2 at;
        uniform sampler2D feed;
        void main(){
          vec2 p=at;
          vec3 c=texture2D(feed,vec2(p.x,mix(.0,1.,(p.y-.13)/.87))).rgb;
          float bar=step(p.y,.13), side=p.x<.42?-1.:p.x>.58?1.:0.;
          vec3 strip=side<0.?vec3(.60,.010,.016):side>0.?vec3(.010,.06,.60):vec3(.01);
          c=mix(c,strip,bar);
          // Cabinets half a metre wide, never quite the same colour.
          vec2 cell=fract(p*vec2(10.24,5.76)), id=floor(p*vec2(10.24,5.76));
          c*=.95+.09*fract(sin(dot(id,vec2(12.9,78.2)))*437.5);
          c*=1.-.35*(1.-smoothstep(0.,.006+fwidth(p.x)*5.,min(cell.x,min(cell.y,min(1.-cell.x,1.-cell.y)))));
          gl_FragColor=vec4(c*1.55+.006,1.);
        }`,
    }),
  )
  panel.name = 'Venue · screen'
  return panel
}

export function createVenue(
  scene: T.Scene,
  cx: number,
  cz: number,
  endWash = [washes.red, washes.blue],
  feed?: T.Texture,
) {
  const material = new T.MeshBasicMaterial({ vertexColors: true })
  const shape = new T.BoxGeometry()
  const { normal, position } = shape.attributes
  const colors = new Float32Array(normal.count * 3)
  for (let i = 0; i < normal.count; i++) {
    const facing =
      normal.getY(i) > 0 ? 0.2 : normal.getZ(i) < 0 ? 0.085 : normal.getY(i) < 0 ? 0.015 : 0.045
    const shade = facing * (0.85 + 0.3 * position.getY(i))
    colors.fill(shade, 3 * i, 3 * i + 3)
  }
  shape.setAttribute('color', new T.BufferAttribute(colors, 3))
  const drape = photo(drapePhoto, { repeat: true, anisotropy: 4 })
  drape.wrapT = T.ClampToEdgeWrapping
  const walls: { wall: T.Group; normal: T.Vector3; nearest: number }[] = []
  for (let side = 0; side < 4; side++) {
    const end = side % 2 === 1
    const span = 2 * (end ? halfDepth : halfWidth)
    const depth = end ? halfWidth : halfDepth
    const wall = new T.Group()
    wall.name = 'Venue · drape and truss'
    wall.position.set(cx, floorY, cz)
    wall.rotation.y = (side * Math.PI) / 2
    // Sides 1 and 2 face +X and -Z. The wash needs to know which end it is on.
    const sign = side === 0 || side === 1 ? 1 : -1
    const cloth = curtains(span, end, sign, endWash, drape)
    cloth.position.z = depth
    const { box, finish } = dressing(shape, material)
    // Uprights stand in front of the joins on plates with sandbags.
    for (let x = -span / 2; x <= span / 2 + 0.01; x += 3) {
      box(alloy, x, drapeHeight / 2, depth + 0.05, 0.05, drapeHeight, 0.05, 0, 0, 0.2)
      box(0x2b2d31, x, 0.012, depth - 0.16, 0.45, 0.012, 0.45)
      if (Math.round(x) % 2) box(0x121316, x + 0.05, 0.06, depth - 0.2, 0.34, 0.1, 0.22)
    }
    box(alloy, 0, drapeHeight + 0.02, depth, span, 0.045, 0.045, 0, 0, 0.12)
    // Fixtures on the floor wash the cloth, and their beams climb past its top.
    const pitch = end ? washPitch.end : washPitch.side
    const count = Math.floor(span / pitch / 2)
    const rising: Beam[] = []
    for (let i = -count; i < count; i++) {
      const u = (i + 0.5) * pitch
      box(0x101114, u, 0.13, depth - 0.45, 0.3, 0.24, 0.24, -0.12)
      // The local X axis runs backwards along the cloth on the far sides.
      const across = side === 0 || side === 3 ? u : -u
      const slot = Math.floor(across / pitch)
      const tone = end ? endWash[sign > 0 ? 1 : 0] : ((slot % 2) + 2) % 2 ? indigo : violet
      rising.push({
        from: new T.Vector3(u, 0.27, depth - 0.45),
        to: new T.Vector3(u + 0.5 * Math.sin(i * 2.4), 7, depth - 1),
        width: [0.1, 1.05],
        tone: tone.clone().multiplyScalar(0.1),
      })
    }
    // Road cases, where the crew left them.
    const cases: [number, number, number, number][] = end
      ? [[-7.6, 0.62, 0.78, 1.2]]
      : side === 0
        ? [
            [-11.4, 0.62, 0.92, 1.2],
            [-9.9, 0.62, 0.62, 1.2],
            [11.2, 0.76, 1.05, 0.76],
          ]
        : [
            [9.3, 0.62, 0.92, 1.2],
            [10.8, 0.62, 0.92, 1.2],
            [-12, 0.76, 0.7, 1.1],
          ]
    for (const [i, [x, d, h, w]] of cases.entries()) {
      const z = depth - 0.75
      box(i % 2 ? 0x31343a : 0x26303f, x, 0.1 + h / 2, z, w, h, d)
      for (const dx of [-w / 2, w / 2])
        for (const dz of [-d / 2, d / 2]) box(alloy, x + dx, 0.1 + h / 2, z + dz, 0.03, h, 0.03)
      for (const y of [0.1, 0.1 + 0.72 * h, 0.1 + h])
        for (const dz of [-d / 2, d / 2]) box(alloy, x, y, z + dz, w, 0.028, 0.028)
      for (const dx of [-w / 2 + 0.09, w / 2 - 0.09])
        for (const dz of [-d / 2 + 0.09, d / 2 - 0.09])
          box(0x1b1c1f, x + dx, 0.05, z + dz, 0.05, 0.1, 0.08)
    }
    if (side === 2 && feed) {
      const { width, height, y } = screen
      const panel = broadcast(feed)
      panel.position.set(0, y, depth - 0.62)
      panel.rotation.y = Math.PI
      wall.add(panel)
      box(0x0c0d0f, 0, y, depth - 0.52, width + 0.1, height + 0.1, 0.16)
      for (const x of [-width / 2 - 0.3, width / 2 + 0.3]) {
        for (const dx of [-0.13, 0.13])
          for (const dz of [-0.13, 0.13])
            box(alloy, x + dx, 2.6, depth - 0.5 + dz, 0.045, 5.2, 0.045)
        for (let i = 0; i < 15; i++) {
          box(alloy, x, 0.2 + 0.34 * i, depth - 0.63, 0.02, 0.42, 0.02, 0, i % 2 ? 0.7 : -0.7, 0.8)
          box(
            alloy,
            x - 0.13,
            0.2 + 0.34 * i,
            depth - 0.5,
            0.02,
            0.42,
            0.02,
            i % 2 ? 0.7 : -0.7,
            0,
            0.6,
          )
        }
        box(0x2b2d31, x, 0.02, depth - 0.5, 0.8, 0.03, 0.8)
      }
    }
    wall.add(cloth, finish(), beams(rising))
    scene.add(wall)
    walls.push({
      wall,
      normal: new T.Vector3(0, 0, 1).applyQuaternion(wall.quaternion),
      nearest: depth - 0.75,
    })
  }
  const rig = overhead(shape, material, cx, cz)
  scene.add(rig)
  const eye = new T.Vector3()
  return (camera: T.Camera) => {
    // Orbit and portrait presets can place the eye outside the building.
    // Cut away only the sides between the eye and the playing surface.
    eye.set(camera.position.x - cx, 0, camera.position.z - cz)
    for (const { wall, normal, nearest } of walls) wall.visible = eye.dot(normal) < nearest - 0.12
    // From the stands the lamps hang above the eye. From higher, drop them.
    rig.visible = camera.position.y < 5.9
  }
}
