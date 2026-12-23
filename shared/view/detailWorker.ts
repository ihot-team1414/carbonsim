import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js'

export type DetailJob = {
  id: number
  points: Float32Array
  shading: Float32Array
  indices: Uint32Array
  limit: number
  errors?: number[]
}
export type DetailIndex = { error: number; indices: Uint32Array<ArrayBuffer> }
export type DetailReply = { id: number; levels: DetailIndex[] }

// Simplify the welded shape, then give every corner the original vertex whose
// normal suits its new face. Attributes would lock each hard edge in place.
function simplifyShape({ points, shading, indices }: DetailJob, errors: number[]) {
  const levels: DetailIndex[] = []
  const first = MeshoptSimplifier.generatePositionRemap(points, 3)
  const welded = new Int32Array(first.length).fill(-1)
  const shape: number[] = []
  const twins: number[][] = []
  for (const vertex of indices) {
    const owner = first[vertex]
    if (welded[owner] < 0) {
      welded[owner] = twins.length
      twins.push([])
      shape.push(points[3 * owner], points[3 * owner + 1], points[3 * owner + 2])
    }
    const corner = twins[welded[owner]]
    if (!corner.includes(vertex)) corner.push(vertex)
  }
  const positions = Float32Array.from(shape)
  let faces = indices.map((vertex) => welded[first[vertex]])
  for (const error of errors) {
    const [next] = MeshoptSimplifier.simplify(faces, positions, 3, 0, error, [
      'ErrorAbsolute',
      'Prune',
    ])
    if (!next.length || next.length > faces.length * 0.85) continue
    faces = Uint32Array.from(next)
    const out = new Uint32Array(faces.length)
    for (let i = 0; i < faces.length; i += 3) {
      const [a, b, c] = [3 * faces[i], 3 * faces[i + 1], 3 * faces[i + 2]]
      const u = [0, 1, 2].map((k) => shape[b + k] - shape[a + k])
      const v = [0, 1, 2].map((k) => shape[c + k] - shape[a + k])
      const x = u[1] * v[2] - u[2] * v[1],
        y = u[2] * v[0] - u[0] * v[2],
        z = u[0] * v[1] - u[1] * v[0]
      for (let j = i; j < i + 3; j++) {
        let best = -Infinity
        for (const vertex of twins[faces[j]]) {
          const n = 4 * vertex
          const match = x * shading[n] + y * shading[n + 1] + z * shading[n + 2]
          if (match <= best) continue
          best = match
          out[j] = vertex
        }
      }
    }
    levels.push({ error, indices: out })
  }
  return levels
}

// Bound changes to the surface in metres. Thin wire guards can opt out
// of the second pass. Keep the fine edges where little would be saved.
export function simplify(job: DetailJob) {
  if (job.errors) return simplifyShape(job, job.errors)
  const { points, shading, limit } = job
  let { indices } = job
  const levels: DetailIndex[] = []
  for (const error of [0.0003, 0.0015]) {
    if (error > limit) break
    const [next] = MeshoptSimplifier.simplifyWithAttributes(
      indices,
      points,
      3,
      shading,
      4,
      Array(4).fill(error * 4),
      null,
      0,
      error,
      ['ErrorAbsolute'],
    )
    if (!next.length || next.length > indices.length * 0.85) continue
    const copy = Uint32Array.from(next)
    indices = copy
    levels.push({ error, indices: copy })
  }
  return levels
}

if ('WorkerGlobalScope' in globalThis) {
  const ready = MeshoptSimplifier.ready?.then(
    () => true,
    () => false,
  )
  self.onmessage = async ({ data }: MessageEvent<DetailJob>) => {
    const levels = (await ready) ? simplify(data) : []
    self.postMessage({ id: data.id, levels } satisfies DetailReply, {
      transfer: levels.map((level) => level.indices.buffer),
    })
  }
}
