import * as T from 'three'
import { solveLinks, type RobotSpec } from '../robot'
import { loadAssembly } from './assembly'
import { layerShader } from './cloth'
import { addDetail } from './detail'
import { initialJoints, placeLinks, type WorldLinks } from './robotLinks'
import { SHADOW_ONLY } from './shadows'

/** Metalness, roughness and glow of each surface tools/robots/pack.py names.
 * The values follow the finishes of the same name in fieldMaterials.ts. */
const surfaces: Record<string, [number, number, number]> = {
  metal: [0.88, 0.42, 0],
  painted: [0.12, 0.42, 0],
  plastic: [0, 0.6, 0],
  carbon: [0.15, 0.36, 0],
  rubber: [0, 0.82, 0],
  light: [0, 0.4, 0.9],
  clear: [0, 0.14, 0],
}
/** The packer's surface names, including the separately printed bumper. */
export function isRobotSurface(surface: string) {
  const name = surface.split('#')[0]
  return (
    (name === 'bumper' || Object.hasOwn(surfaces, name)) && /^[a-z]+#[0-9a-fA-F]{6}$/.test(surface)
  )
}

// Surface error of the coarser meshes, metres. The file itself is within 2 mm.
const levels = [0.002, 0.0035, 0.008, 0.014, 0.03]
// The lamps blur a shadow by more than this once it reaches the carpet.
const shadowDetail = 0.014
// Pixels of error at the corner of a wide view. It is half that in the middle.
const tolerance = 0.9

type Batch = { body: string; surface: string; geometry: T.BufferGeometry }
export type RobotMesh = {
  solid: T.BufferGeometry
  clear?: T.BufferGeometry
  bumper?: T.BufferGeometry
  bumperLink?: string
  /** Furthest packed vertex from each link origin, in link order. */
  reach?: readonly number[]
}

/** Link origins in the robot frame with every joint at zero. */
function rest(spec: RobotSpec) {
  const origins = new Map([['base', new T.Vector3()]])
  for (const { id, parent = 'base', origin } of spec.joints)
    origins.set(id, new T.Vector3(...origin).add(origins.get(parent)!))
  return origins
}

// Draw the shell before what it hides, so that covered pixels are never shaded.
// Runs of neighbouring triangles stay together for the vertex cache.
function outsideFirst(index: Uint32Array, position: Float32Array) {
  const run = 3 * 48
  const [a, b, c, middle, normal] = Array.from({ length: 5 }, () => new T.Vector3())
  const centre = new T.Vector3(0, 0.4, 0)
  const runs: { from: number; facing: number }[] = []
  for (let from = 0; from < index.length; from += run) {
    let out = 0
    let area = 0
    for (let i = from; i < Math.min(from + run, index.length); i += 3) {
      a.fromArray(position, 3 * index[i])
      b.fromArray(position, 3 * index[i + 1])
      c.fromArray(position, 3 * index[i + 2])
      middle.copy(a).add(b).add(c).divideScalar(3).sub(centre)
      normal.crossVectors(b.sub(a), c.sub(a))
      out += normal.dot(middle)
      area += normal.length()
    }
    runs.push({ from, facing: out / (area || 1) })
  }
  runs.sort((a, b) => b.facing - a.facing)
  const sorted = new Uint32Array(index.length)
  let at = 0
  for (const { from } of runs) {
    const part = index.subarray(from, from + run)
    sorted.set(part, at)
    at += part.length
  }
  return sorted
}

// One draw per robot. Each vertex names its link and carries its own finish,
// so neither the number of joints nor the number of materials costs a call.
function merge(spec: RobotSpec, batches: Batch[], reach: number[], simplify: boolean) {
  const origins = rest(spec)
  const links = [...origins.keys()]
  const vertices = batches.reduce((n, b) => n + b.geometry.attributes.position.count, 0)
  const corners = batches.reduce((n, b) => n + b.geometry.index!.count, 0)
  const position = new Float32Array(3 * vertices)
  const normal = new Float32Array(3 * vertices)
  const paint = new Uint8Array(4 * vertices)
  const finish = new Uint8Array(4 * vertices)
  const joint = links.length <= 256 ? new Uint8Array(4 * vertices) : new Uint16Array(4 * vertices)
  const weight = new Uint8Array(4 * vertices)
  const index = new Uint32Array(corners)
  let at = 0,
    next = 0
  batches.forEach(({ body, surface, geometry }, k) => {
    const link = links.indexOf(body)
    if (link < 0) throw new Error(`${spec.id} has no link ${body}`)
    const [name, hex] = surface.split('#')
    const rgb = parseInt(hex, 16)
    const [metal, rough, glow] = surfaces[name] ?? surfaces.painted
    const origin = origins.get(body)!
    const from = geometry.attributes
    const shade = from.color.array
    let far = 0
    // A micron apart, so that simplifying never joins two finishes.
    const offset = simplify ? k * 1e-6 : 0
    for (let i = 0; i < from.position.count; i++) {
      const j = at + i
      const x = from.position.getX(i),
        y = from.position.getY(i),
        z = from.position.getZ(i)
      far = Math.max(far, x * x + y * y + z * z)
      position[3 * j] = x + origin.x + offset
      position[3 * j + 1] = y + origin.y
      position[3 * j + 2] = z + origin.z
      normal.set(from.normal.array.subarray(3 * i, 3 * i + 3), 3 * j)
      paint.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, shade[3 * i]], 4 * j)
      finish.set([255 * metal, 255 * rough, 255 * glow, 0], 4 * j)
      joint[4 * j] = link
      weight[4 * j] = 255
    }
    reach[link] = Math.max(reach[link], Math.sqrt(far) + offset)
    const faces = geometry.index!.array
    for (let i = 0; i < faces.length; i++) index[next + i] = faces[i] + at
    at += from.position.count
    next += faces.length
  })
  const merged = new T.BufferGeometry()
  merged.setAttribute('position', new T.BufferAttribute(position, 3))
  merged.setAttribute('normal', new T.BufferAttribute(normal, 3))
  merged.setAttribute('paint', new T.BufferAttribute(paint, 4, true))
  merged.setAttribute('finish', new T.BufferAttribute(finish, 4, true))
  merged.setAttribute('skinIndex', new T.BufferAttribute(joint, 4))
  merged.setAttribute('skinWeight', new T.BufferAttribute(weight, 4, true))
  merged.setIndex(new T.BufferAttribute(outsideFirst(index, position), 1))
  return merged
}

/** Layout of the printed cloth: number on the face, stitching on the top. */
export type Print = { width: number; height: number; depth: number; band: number }

// Print the number upright on each side, reading left to right from outside.
// A side with an opening in the middle stays plain.
function wrap(source: T.BufferGeometry, { width, height, depth, band }: Print) {
  const g = source.toNonIndexed()
  const { position, normal } = g.attributes
  const uv = new Float32Array(2 * position.count)
  const p = new T.Vector3()
  const n = new T.Vector3()
  const box = new T.Box3().setFromBufferAttribute(position as T.BufferAttribute)
  const sides = [
    { along: new T.Vector3(0, 0, -1), out: new T.Vector3(1, 0, 0), reach: box.max.x },
    { along: new T.Vector3(0, 0, 1), out: new T.Vector3(-1, 0, 0), reach: -box.min.x },
    { along: new T.Vector3(1, 0, 0), out: new T.Vector3(0, 0, 1), reach: box.max.z },
    { along: new T.Vector3(-1, 0, 0), out: new T.Vector3(0, 0, -1), reach: -box.min.z },
  ].map((side) => ({ ...side, low: Infinity, high: -Infinity, centred: false }))
  const faces: (number | 'top' | undefined)[] = []
  for (let i = 0; i < position.count; i += 3) {
    n.set(0, 0, 0)
    p.set(0, 0, 0)
    for (let j = i; j < i + 3; j++) {
      n.add(new T.Vector3().fromBufferAttribute(normal, j))
      p.add(new T.Vector3().fromBufferAttribute(position, j))
    }
    n.normalize()
    p.divideScalar(3)
    if (n.y > 0.7) {
      faces.push('top')
      continue
    }
    const k = sides.findIndex(({ out, reach }) => n.dot(out) > 0.8 && p.dot(out) > reach - 0.04)
    if (k < 0) {
      // Seams and engraved lettering have small walls that face along the side.
      const near = sides.findIndex(({ out, reach }) => p.dot(out) > reach - 0.012)
      faces.push(near < 0 ? undefined : near)
      continue
    }
    faces.push(k)
    const side = sides[k]
    const across = [0, 1, 2].map((j) => p.fromBufferAttribute(position, i + j).dot(side.along))
    if (Math.min(...across) > 0.12 || Math.max(...across) < -0.12) continue
    side.centred = true
    for (let j = i; j < i + 3; j++) {
      side.low = Math.min(side.low, position.getY(j))
      side.high = Math.max(side.high, position.getY(j))
    }
  }
  faces.forEach((face, t) => {
    for (let j = 3 * t; j < 3 * t + 3; j++) {
      p.fromBufferAttribute(position, j)
      n.fromBufferAttribute(normal, j)
      let u = -1,
        v = band / 2
      if (face === 'top') {
        const wide = Math.abs(p.x) / box.max.x > Math.abs(p.z) / box.max.z
        const edge = wide ? box.max.x - Math.abs(p.x) : box.max.z - Math.abs(p.z)
        u = 0.5 + (wide ? p.z : p.x) / width
        v = band * Math.min(1, edge / depth)
      } else if (face !== undefined && sides[face].centred) {
        const side = sides[face]
        u = 0.5 + p.dot(side.along) / width
        v = band + (1 - band) * (0.5 + (p.y - (side.low + side.high) / 2) / height)
      }
      uv.set([u, v], 2 * j)
    }
  })
  g.setAttribute('uv', new T.BufferAttribute(uv, 2))
  g.deleteAttribute('color')
  return g
}

const meshes = new Map<string, Promise<RobotMesh>>()

/** Fetched once per page however many times a robot is on the field. A
 * standalone page carries the same bytes in a script tag named after the file. */
export function loadRobot(spec: RobotSpec, print: Print, cache = true) {
  const url = spec.mesh
  if (!url) return Promise.reject(new Error(`${spec.id} has no mesh`))
  const load = () => {
    return loadAssembly(url).then((parts) => buildRobot(spec, [...parts], print, cache))
  }
  // File previews need full detail and a finite lifetime. Do not enqueue a
  // worker that might attach lower-detail buffers after the preview is gone.
  if (!cache) return load()
  // Bind indices and rest positions are baked in, as is the bumper print.
  const key = JSON.stringify([
    url,
    spec.joints.map(({ id, parent, origin }) => [id, parent, origin]),
    print,
  ])
  let mesh = meshes.get(key)
  if (!mesh) {
    mesh = load()
    mesh.catch(() => meshes.delete(key))
    meshes.set(key, mesh)
  }
  return mesh
}

export function buildRobot(
  spec: RobotSpec,
  batches: Batch[],
  print: Print,
  simplify = true,
): RobotMesh {
  const pads = batches.filter((b) => b.surface.startsWith('bumper'))
  const clear = batches.filter((b) => b.surface.startsWith('clear'))
  const solid = batches.filter((b) => !pads.includes(b) && !clear.includes(b))
  if (pads.length > 1) throw new Error(`${spec.id} has more than one bumper batch`)
  const bumperLink = pads[0]?.body
  if (
    bumperLink !== undefined &&
    bumperLink !== 'base' &&
    !spec.joints.some((j) => j.id === bumperLink)
  )
    throw new Error(`${spec.id} has no link ${bumperLink}`)
  const reach = Array<number>(spec.joints.length + 1).fill(0)
  const mesh: RobotMesh = {
    solid: merge(spec, solid, reach, simplify),
    bumper: pads.length ? wrap(pads[0].geometry, print) : undefined,
    bumperLink,
    clear: clear.length ? merge(spec, clear, reach, simplify) : undefined,
    reach,
  }
  if (simplify) addDetail(mesh.solid, Infinity, levels)
  return mesh
}

// Each vertex follows one link, so skip the other three that three.js blends.
function rigid(shader: { vertexShader: string }) {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <skinbase_vertex>',
      'mat4 link=bindMatrixInverse*getBoneMatrix(skinIndex.x);',
    )
    .replace('#include <skinnormal_vertex>', 'objectNormal=mat3(link)*objectNormal;')
    .replace('#include <skinning_vertex>', 'transformed=(link*vec4(transformed,1.)).xyz;')
}

/** Let one material draw every painted, plastic and metal part. */
export function robotFinish<M extends T.MeshStandardMaterial>(material: M) {
  return layerShader(material, 'robot', (shader) => {
    rigid(shader)
    // A field material dims the light that reaches a corner, so bare metal in
    // the open keeps its highlights. Any other material gets darker paint.
    const lit = shader.fragmentShader.includes('open_')
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec4 paint, finish; varying vec4 vPaint; varying vec3 vFinish;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPaint=paint; vFinish=finish.xyz;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vPaint; varying vec3 vFinish;')
      .replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        vec3 dye=mix(pow((vPaint.rgb+.055)/1.055,vec3(2.4)),vPaint.rgb/12.92,step(vPaint.rgb,vec3(.04045)));
        diffuseColor.rgb*=dye;
        ${lit ? 'open_=clamp(vPaint.a,0.,1.);' : 'diffuseColor.rgb*=vPaint.a;'}
      `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor=vFinish.y;',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor=vFinish.x;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance+=dye*vFinish.z;',
      )
  })
}

const depthOnly = new T.MeshBasicMaterial()
const shadow = layerShader(new T.MeshDepthMaterial(), 'robot', rigid)

/** A jointed robot in its own frame. Move `group`, then call `pose`. */
export function robotModel(
  spec: RobotSpec,
  mesh: RobotMesh,
  materials: { solid: T.Material; clear: T.Material; cloth: T.Material },
) {
  const group = new T.Group()
  group.name = spec.name
  const origins = rest(spec)
  const bones = [...origins.keys()].map((id) => {
    const bone = new T.Bone()
    bone.name = id
    bone.matrixAutoUpdate = false
    group.add(bone)
    return bone
  })
  const skeleton = new T.Skeleton(
    bones,
    [...origins.values()].map((v) => new T.Matrix4().makeTranslation(-v.x, -v.y, -v.z)),
  )
  // Keep the original framing for compact robots. A tall lift or long arm can
  // extend past it. Bound each posed link without skinning vertices on the CPU.
  const bounds = new T.Sphere(new T.Vector3(0.3, 0.8, 0), 1.75)
  function updateBounds() {
    if (!mesh.reach) return
    let radius = 1.75
    for (let i = 0; i < bones.length; i++)
      radius = Math.max(radius, bones[i].position.distanceTo(bounds.center) + mesh.reach[i])
    bounds.radius = radius
  }
  function skinned(geometry: T.BufferGeometry, material: T.Material) {
    const part = new T.SkinnedMesh(geometry, material)
    part.bind(skeleton, new T.Matrix4())
    part.boundingSphere = bounds
    group.add(part)
    return part
  }
  const body = skinned(mesh.solid, materials.solid)
  body.receiveShadow = true
  body.userData.tolerance = tolerance
  const shade = skinned(mesh.solid, depthOnly)
  shade.castShadow = true
  shade.customDepthMaterial = shadow
  shade.layers.set(SHADOW_ONLY)
  shade.userData.detail = shadowDetail
  if (mesh.clear) skinned(mesh.clear, materials.clear).receiveShadow = true
  const bumper = mesh.bumper && new T.Mesh(mesh.bumper, materials.cloth)
  if (bumper) {
    bumper.name = 'Bumper'
    bumper.castShadow = bumper.receiveShadow = true
    const parent =
      mesh.bumperLink && mesh.bumperLink !== 'base'
        ? bones.find((bone) => bone.name === mesh.bumperLink)!
        : group
    parent.add(bumper)
    bumper.layers.enable(1)
  }
  for (const part of group.children) if (part !== shade) part.layers.enable(1)

  let last: readonly number[] | undefined
  let links: ReturnType<typeof solveLinks>
  function pose(q: readonly number[]) {
    if (last?.length === q.length && q.every((v, i) => v === last![i])) return links
    last = q.slice()
    links = solveLinks(spec, q)
    for (const bone of bones) {
      const { position, rotation } = links.get(bone.name)!
      bone.position.copy(position)
      bone.quaternion.copy(rotation)
      bone.updateMatrix()
    }
    updateBounds()
    return links
  }
  /** Use the actual link frames from a world or replay, including the base. */
  function poseLinks(world: WorldLinks) {
    last = undefined
    placeLinks(group, bones, world)
    updateBounds()
  }
  pose(initialJoints(spec))
  /** Remove it from the scene. The mesh stays cached for the next one. */
  function dispose() {
    group.removeFromParent()
    skeleton.dispose()
  }
  return { group, bumper, pose, poseLinks, dispose }
}
export type RobotModel = ReturnType<typeof robotModel>
