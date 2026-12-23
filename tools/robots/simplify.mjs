// Spend one triangle budget across a whole robot. A single error bound for
// every part keeps the detail where the eye can see it. Called by pack.py.
import { readFileSync, writeFileSync } from 'node:fs'
import { MeshoptSimplifier as M } from 'three/addons/libs/meshopt_simplifier.module.js'

await M.ready
const [input, output, budget] = process.argv.slice(2)
const file = readFileSync(input)
const size = file.readUInt32LE(0)
const groups = JSON.parse(file.toString('utf8', 4, 4 + size))
let offset = 4 + size
const read = (Type, count) => {
  const bytes = Uint8Array.from(file.subarray(offset, offset + count * 4))
  offset += count * 4
  return new Type(bytes.buffer)
}
// Positions are millimetres, with one vertex per corner of the shape.
for (const g of groups) {
  g.positions = read(Float32Array, g.vertices * 3)
  g.indices = read(Uint32Array, g.triangles * 3)
}

// `error` is the bound in millimetres before a group's own weight.
function reduce(error) {
  return groups.map((g) => {
    if (!g.triangles) return g.indices
    const bound = error * g.weight
    const [indices] = M.simplify(g.indices, g.positions, 3, 0, bound, ['ErrorAbsolute', 'Prune'])
    return indices
  })
}
const count = (list) => list.reduce((n, a) => n + a.length / 3, 0)
// Detail finer than this cannot be seen. A simple robot stays under budget.
let low = 0.9,
  high = 12,
  best
for (let i = 0; i < 12; i++) {
  const mid = Math.sqrt(low * high)
  const next = reduce(mid)
  if (count(next) > budget) low = mid
  else {
    high = mid
    best = next
  }
}
best ??= reduce(high)
console.log(JSON.stringify({ error: +high.toFixed(3), triangles: count(best) }))
writeFileSync(
  output,
  Buffer.concat([
    Buffer.from(Uint32Array.from(best.map((a) => a.length)).buffer),
    ...best.map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)),
  ]),
)
