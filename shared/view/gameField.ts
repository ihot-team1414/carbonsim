// A fixture and all its trim share a single frame. Batch the fixed parts of
// the arena together, keeping movable sections and indicator lights separate.
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Detail, GameField, Score } from '../game'
import type { Pose, Shape, Vec3 } from '../physics/rigid'
import { layerShader } from './cloth'
import type { createFrcMaterials } from './frcMaterials'
import { fieldTreads, geometryOf } from './shapes'

type Stock = 'box' | 'cylinder' | 'ball'
type Batch = {
  parent: T.Group
  material: T.Material
  instances: Map<Stock, T.Matrix4[]>
  custom: T.BufferGeometry[]
}
const stock = {
  box: () => new T.BoxGeometry(2, 2, 2),
  cylinder: () => new T.CylinderGeometry(1, 1, 2, 24),
  ball: () => new T.SphereGeometry(1, 20, 14),
}
function size(shape: Shape): [Stock, Vec3] | undefined {
  if (shape.type === 'box' && !shape.round) return ['box', shape.half]
  if (shape.type === 'cylinder') return ['cylinder', [shape.radius, shape.halfHeight, shape.radius]]
  if (shape.type === 'ball') return ['ball', [shape.radius, shape.radius, shape.radius]]
}
function at(part: Pick<Detail, 'at' | 'rotation'>) {
  return new T.Matrix4().compose(
    new T.Vector3(...(part.at ?? [0, 0, 0])),
    new T.Quaternion(...(part.rotation ?? [0, 0, 0, 1])),
    new T.Vector3(1, 1, 1),
  )
}
// A wall between the follow camera and the robot can fill the entire
// viewport. Reveal the driver through just that part. Neither the shadow
// map nor the colliders change, and other views show the whole field.
function cutaway(source: T.MeshStandardMaterial, focus: T.Vector4) {
  return layerShader(source.clone(), 'window', (shader) => {
    shader.uniforms.frontalWindow = { value: focus }
    shader.fragmentShader =
      'uniform vec4 frontalWindow;\n' +
      shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        `
      #include <clipping_planes_fragment>
      if (frontalWindow.w>0.) {
        vec3 target = -(viewMatrix * vec4(frontalWindow.xyz,1.)).xyz;
        float along = dot(target,vViewPosition)/max(1.e-6,dot(target,target));
        float gap = (1.-along)*length(target);
        if (along>0. && gap>.35) {
          float radial = length(vViewPosition/along-target);
          // Near the lens a single column can obscure the whole route.
          // Widen the opening there, keeping the rails beside the wheels.
          float atLens = 1.-smoothstep(.48,1.45,length(vViewPosition));
          // Project onto world up to leave the deck beneath the wheels
          // intact even when the camera is alongside a raised platform.
          float above = dot(target-vViewPosition,viewMatrix[1].xyz);
          float shade = smoothstep(-.42,-.34,above) * smoothstep(.35,.68,gap) *
            (1.-smoothstep(.74,1.08,radial/(frontalWindow.w*(1.+atLens))));
          float grain = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(.067111,.005838))));
          if (shade>grain) discard;
        }
      }`,
      )
  })
}

export function gameFieldModel(
  field: GameField,
  paint: ReturnType<typeof createFrcMaterials>,
  focus?: T.Vector4,
) {
  const root = new T.Group()
  const fixed = new T.Group()
  root.add(fixed)
  const moving = new Map<string, { group: T.Group; home: Pose }>()
  const frames = new Map<string, { group: T.Group; matrix: T.Matrix4 }>()
  const indicators = new Map<string, T.MeshStandardMaterial>()
  const batches = new Map<string, Batch>()
  const windows = new Map<T.Material, T.Material>()
  const owned = new Set<T.BufferGeometry>()
  const shared = new Map<Stock, T.BufferGeometry>()
  const instances: T.InstancedMesh[] = []
  const outer = { group: fixed, matrix: new T.Matrix4() }
  function add(part: Detail, frame = outer) {
    if (part.hidden) return
    // The stage supplies a continuous carpet at y=0. Don't draw a coincident
    // top face, but do keep raised carpet, ramps and other horizontal surfaces.
    const transform = at(part).premultiply(frame.matrix)
    if (
      part.surface === 'carpet' &&
      part.shape.type === 'box' &&
      frame.group === fixed &&
      Math.abs(transform.elements[5] - 1) < 1e-6 &&
      Math.abs(transform.elements[13] + part.shape.half[1]) < 1e-5
    )
      return
    let material = paint.get(part.surface ?? 'aluminum', part.color)
    if (part.light) {
      const id = part.light
      if (!indicators.has(id)) {
        const lamp = new T.MeshStandardMaterial({
          color: 0x181d24,
          roughness: 0.32,
          metalness: 0.1,
        })
        lamp.name = id
        indicators.set(id, lamp)
      }
      material = indicators.get(id)!
    }
    const parent = frame.group
    const key = parent.id + '/' + material.id
    let batch = batches.get(key)
    if (!batch) {
      batch = { parent, material, instances: new Map(), custom: [] }
      batches.set(key, batch)
    }
    const dimensions = size(part.shape)
    if (dimensions) {
      const [kind, scale] = dimensions
      let matrices = batch.instances.get(kind)
      if (!matrices) batch.instances.set(kind, (matrices = []))
      matrices.push(transform.scale(new T.Vector3(...scale)))
    } else {
      const geometry = geometryOf(part.shape)
      const flat = geometry.index ? geometry.toNonIndexed() : geometry
      if (geometry !== flat) geometry.dispose()
      flat.deleteAttribute('uv')
      batch.custom.push(flat.applyMatrix4(transform))
    }
  }
  for (const f of field.fixtures) {
    let frame = { group: fixed, matrix: at(f) }
    if (f.moving) {
      const group = new T.Group()
      group.name = f.id
      root.add(group)
      const home: Pose = { position: f.at ?? [0, 0, 0], rotation: f.rotation ?? [0, 0, 0, 1] }
      moving.set(f.id, { group, home })
      frame = { group, matrix: new T.Matrix4() }
    }
    frames.set(f.id, frame)
    for (const part of f.parts) add(part, frame)
    for (const roller of f.rollers ?? []) for (const tread of fieldTreads(roller)) add(tread, frame)
  }
  for (const detail of field.details ?? []) {
    const frame = detail.fixture === undefined ? outer : frames.get(detail.fixture)
    if (!frame) throw new Error('No fixture for detail on ' + detail.fixture)
    add(detail, frame)
  }
  for (const { parent, material, instances: sets, custom } of batches.values()) {
    function attach(mesh: T.Mesh) {
      mesh.name = material.name
      if (focus && material instanceof T.MeshStandardMaterial) {
        if (!windows.has(material)) windows.set(material, cutaway(material, focus))
        mesh.material = windows.get(material)!
      }
      mesh.receiveShadow = true
      mesh.castShadow = !material.transparent
      mesh.layers.enable(1)
      parent.add(mesh)
      owned.add(mesh.geometry)
    }
    for (const [kind, matrices] of sets) {
      if (!shared.has(kind)) shared.set(kind, stock[kind]())
      const mesh = new T.InstancedMesh(shared.get(kind)!, material, matrices.length)
      matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix))
      mesh.computeBoundingSphere()
      instances.push(mesh)
      attach(mesh)
    }
    if (custom.length) {
      const geometry = mergeGeometries(custom)
      for (const entry of custom) entry.dispose()
      attach(new T.Mesh(geometry, material))
    }
  }
  function update({ fixtures, lights }: Pick<Score, 'fixtures' | 'lights'> = {}) {
    for (const [id, { group, home }] of moving) {
      const { position, rotation } = fixtures?.[id] ?? home
      group.position.set(...position)
      group.quaternion.set(...rotation)
    }
    for (const [id, lamp] of indicators) {
      const color = lights?.[id] ?? 0
      lamp.emissive.setHex(color)
      lamp.emissiveIntensity = 1.8
      const shown = windows.get(lamp)
      if (shown instanceof T.MeshStandardMaterial) {
        shown.emissive.copy(lamp.emissive)
        shown.emissiveIntensity = lamp.emissiveIntensity
      }
    }
  }
  update()
  return {
    root,
    fixed,
    update,
    dispose() {
      root.removeFromParent()
      for (const mesh of instances) mesh.dispose()
      for (const geometry of owned) geometry.dispose()
      for (const lamp of indicators.values()) lamp.dispose()
      for (const material of windows.values()) material.dispose()
    },
  }
}
