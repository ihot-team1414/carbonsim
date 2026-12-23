import * as T from 'three'
import * as Inline from './detailWorker.ts?worker&inline'
import type { DetailJob, DetailIndex, DetailReply } from './detailWorker'

const minTriangles = 2000
// Largest surface error on screen, in drawing-buffer pixels.
const tolerance = 0.35

type Level = { error: number; geometry: T.BufferGeometry }
const families = new WeakMap<T.BufferGeometry, Level[]>()

// Start with full detail. Never hold up the first frame for simplification.
// Release the worker and its WebAssembly heap after the last mesh is ready.
const pending = new Map<number, T.BufferGeometry>()
let worker: Worker | undefined
let enabled = typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined'
let haveLevels = false

function stop() {
  worker?.terminate()
  worker = undefined
  pending.clear()
}

function prepare() {
  const w = new Inline.default()
  w.onmessage = ({ data }: MessageEvent<DetailReply>) => {
    const full = pending.get(data.id)
    if (full && data.levels.length) attach(full, data.levels)
    pending.delete(data.id)
    if (!pending.size) stop()
  }
  w.onerror = w.onmessageerror = () => {
    enabled = false
    stop()
  }
  return w
}

// Coarser levels only add an index. They share the original vertices, so
// normals, baked occlusion and the split hard edges stay as authored.
// Pass a smaller limit for wire guards, whose bars are only millimetres thick.
// Pass your own errors, in metres, for a dense part that is seen from far away.
// Those levels follow the shape alone and may cross a hard edge.
export function addDetail(full: T.BufferGeometry, limit = Infinity, errors?: number[]) {
  const { index, attributes } = full
  if (
    !enabled ||
    !index ||
    index.count < minTriangles * 3 ||
    families.has(full) ||
    pending.has(full.id)
  )
    return
  try {
    worker ??= prepare()
  } catch {
    // Sites that disallow blob workers can still draw the original meshes.
    enabled = false
    return
  }
  const { position, normal, color } = attributes
  const points = new Float32Array(position.count * 3)
  const shading = new Float32Array(position.count * 4)
  for (let i = 0; i < position.count; i++) {
    points[3 * i] = position.getX(i)
    points[3 * i + 1] = position.getY(i)
    points[3 * i + 2] = position.getZ(i)
    shading[4 * i] = normal.getX(i)
    shading[4 * i + 1] = normal.getY(i)
    shading[4 * i + 2] = normal.getZ(i)
    shading[4 * i + 3] = color ? color.getX(i) : 1
  }
  const indices = Uint32Array.from(index.array)
  pending.set(full.id, full)
  worker.postMessage({ id: full.id, points, shading, indices, limit, errors } satisfies DetailJob, [
    points.buffer,
    shading.buffer,
    indices.buffer,
  ])
}

function attach(full: T.BufferGeometry, reduced: DetailIndex[]) {
  const { attributes } = full
  const { position } = attributes
  full.computeBoundingBox()
  full.computeBoundingSphere()
  const levels: Level[] = [{ error: 0, geometry: full }]
  for (const { error, indices } of reduced) {
    const geometry = new T.BufferGeometry()
    for (const [name, attribute] of Object.entries(attributes))
      geometry.setAttribute(name, attribute)
    geometry.setIndex(
      new T.BufferAttribute(position.count < 65536 ? Uint16Array.from(indices) : indices, 1),
    )
    geometry.boundingBox = full.boundingBox
    geometry.boundingSphere = full.boundingSphere
    levels.push({ error, geometry })
  }
  haveLevels = true
  for (const { geometry } of levels) families.set(geometry, levels)
}

// Give each mesh the coarsest level whose error stays below a fraction of a
// pixel. World matrices must be current. Clones are picked up by geometry.
// Set userData.detail to accept a larger error, in metres, at any distance, or
// userData.tolerance to accept more of a pixel.
export function createDetail(renderer: T.WebGLRenderer) {
  const box = new T.Box3()
  const size = new T.Vector2()
  return (scene: T.Scene, camera: T.PerspectiveCamera) => {
    if (!haveLevels) return
    const eye = camera.position
    const proj = camera.projectionMatrix.elements
    // A pixel covers less of a surface toward the corners of a wide lens.
    const corner = Math.hypot(1, 1 / proj[0], 1 / proj[5])
    const pixel = 2 / (proj[5] * renderer.getDrawingBufferSize(size).y * corner)
    scene.traverseVisible((o) => {
      if (!(o instanceof T.Mesh)) return
      const levels = families.get(o.geometry)
      if (!levels) return
      const distance = box
        .copy(levels[0].geometry.boundingBox!)
        .applyMatrix4(o.matrixWorld)
        .distanceToPoint(eye)
      const allowed = Math.max(
        o.userData.detail ?? 0,
        ((o.userData.tolerance ?? tolerance) * pixel * distance) /
          o.matrixWorld.getMaxScaleOnAxis(),
      )
      let best = levels[0]
      for (const level of levels) if (level.error <= allowed) best = level
      o.geometry = best.geometry
    })
  }
}
