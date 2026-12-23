// Hand the static field to Blender as plain coloured geometry.
import * as T from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
const season = new URLSearchParams(location.search).get('season')
const scene = new T.Scene()
let keep: T.Object3D[] = []
if (season === '2023') {
  const { carbonRig, gridDetails, finishField } = await import('../../src/2023/renderer/carbon')
  const { createTerrain } = await import('../../src/2023/renderer/terrainModel')
  const terrain = createTerrain(scene)
  const rig = carbonRig(scene)
  gridDetails(rig.field)
  await rig.robot
  finishField(scene, rig.field, rig.high, rig.low)
  rig.base.visible = false
  terrain.update([0, 0])
} else {
  const { createArena } = await import('../../src/2024/renderer/arena')
  createArena(scene)
}
scene.updateMatrixWorld(true)
const out = new T.Scene()
const mats = new Map<string, T.MeshStandardMaterial>()
const m4 = new T.Matrix4()
scene.traverseVisible((o) => {
  if (!(o instanceof T.Mesh)) return
  if (o.parent?.name === 'Rule overlays') return
  const src = (Array.isArray(o.material) ? o.material[0] : o.material) as T.MeshStandardMaterial
  if (src.type === 'MeshBasicMaterial' && src.transparent) return // blob shadows
  const add = (matrix: T.Matrix4, tint?: T.Color) => {
    const c = (src.color ?? new T.Color(1, 1, 1)).clone()
    if (tint) c.multiply(tint)
    if (src.map && !src.name) c.setRGB(0.5, 0.5, 0.5)
    const clear = src.transparent
    const key = [c.getHexString(), (src.metalness ?? 0).toFixed(1), clear].join('_')
    if (!mats.has(key)) {
      const m = new T.MeshStandardMaterial({
        color: c,
        metalness: src.metalness ?? 0,
        roughness: src.roughness ?? 0.6,
      })
      m.name = (clear ? 'clear' : (src.metalness ?? 0) > 0.4 ? 'metal' : 'solid') + '_' + key
      mats.set(key, m)
    }
    const g = new T.BufferGeometry()
    // Tape and mats lie on the carpet. They would print black lines in its light.
    const pos = o.geometry.attributes.position,
      idx = o.geometry.index
    const n = idx ? idx.count : pos.count,
      keepers: number[] = [],
      v = new T.Vector3()
    for (let i = 0; i < n; i += 3) {
      const tri = [0, 1, 2].map((k) => (idx ? idx.getX(i + k) : i + k))
      if (tri.some((k) => v.fromBufferAttribute(pos, k).applyMatrix4(matrix).y > 0.012))
        keepers.push(...tri)
    }
    if (!keepers.length) return
    g.setAttribute('position', pos)
    g.setIndex(keepers)
    const mesh = new T.Mesh(g, mats.get(key))
    mesh.name = o.name || 'mesh'
    mesh.matrixAutoUpdate = false
    mesh.matrix.copy(matrix)
    matrix.decompose(mesh.position, mesh.quaternion, mesh.scale)
    out.add(mesh)
  }
  if (o instanceof T.InstancedMesh) {
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m4)
      const c = new T.Color(1, 1, 1)
      if (o.instanceColor) o.getColorAt(i, c)
      add(new T.Matrix4().multiplyMatrices(o.matrixWorld, m4), c)
    }
  } else add(o.matrixWorld.clone())
})
const glb = (await new GLTFExporter().parseAsync(out, {
  binary: true,
  onlyVisible: false,
})) as ArrayBuffer
;(window as any).glb = glb
document.title = 'done ' + glb.byteLength + ' ' + out.children.length
