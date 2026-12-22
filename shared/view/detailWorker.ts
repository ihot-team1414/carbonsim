import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js'

export type DetailJob = {
  id: number
  points: Float32Array
  shading: Float32Array
  indices: Uint32Array
  limit: number
}
export type DetailIndex = { error: number; indices: Uint32Array<ArrayBuffer> }
export type DetailReply = { id: number; levels: DetailIndex[] }

// Bound changes to the surface in metres. Thin wire guards can opt out
// of the second pass. Keep the fine edges where little would be saved.
export function simplify({ points, shading, indices, limit }: DetailJob) {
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
