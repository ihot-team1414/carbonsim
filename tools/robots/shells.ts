// Boxes around the parts of a robot's arm that its colliders leave out, taken from
// the mesh on screen. Colliders are kept few and simple, because every piece meets
// them. What an arm runs into has to match what people see.
//
//   bun tools/robots/shells.ts          writes src/2023/robots/shells.ts
//
// Run it after a change to a mesh or to a robot's colliders.
import { writeFileSync } from 'node:fs'
import type { Vector3 } from 'three'
import type { LinkCollider, Vec3 } from '../../shared/robot'
import { carbon } from '../../src/2023/pieces/carbon'
import { robots } from '../../src/2023/robots'
import { outside, surfaces } from './mesh'

const { max, min } = Math
/** What may stick out, metres. Nobody sees a bolt head brush a post. */
const spare = 0.008
/** Boxes for one link at most, and litres of air to put up with in each. */
const most = 16
const air = 0.5
type Box = { low: number[]; high: number[]; points: Vector3[] }

function around(points: Vector3[]): Box {
  const of = (pick: (...v: number[]) => number, start: number) =>
    [0, 1, 2].map((k) => points.reduce((m, p) => pick(m, p.getComponent(k)), start))
  return { low: of(min, Infinity), high: of(max, -Infinity), points }
}
// A sheet has no volume but is still in the way, so count a little thickness.
const volume = ({ low, high }: Box) => low.reduce((v, l, k) => v * (high[k] - l + 0.02), 1)
/** The cut that leaves the least empty space, or nothing if none is worth it. */
function split(box: Box) {
  let best: { saved: number; halves: [Box, Box] } | undefined
  for (let k = 0; k < 3; k++)
    for (let i = 1; i < 12; i++) {
      const at = box.low[k] + ((box.high[k] - box.low[k]) * i) / 12
      const left = box.points.filter((p) => p.getComponent(k) <= at)
      if (!left.length || left.length === box.points.length) continue
      const right = box.points.filter((p) => p.getComponent(k) > at)
      const halves: [Box, Box] = [around(left), around(right)]
      const saved = volume(box) - volume(halves[0]) - volume(halves[1])
      if (saved > (best?.saved ?? 0)) best = { saved, halves }
    }
  return best
}
/** Litres of a box that are nowhere near the mesh. */
function hollow({ low, high }: Box, mesh: ReadonlySet<string>) {
  let empty = 0
  for (let x = low[0] + cell / 2; x < high[0]; x += cell)
    for (let y = low[1] + cell / 2; y < high[1]; y += cell)
      for (let z = low[2] + cell / 2; z < high[2]; z += cell) if (!beside([x, y, z], mesh)) empty++
  return 1000 * empty * cell ** 3
}
const cell = 0.025
const cellOf = (at: number[]) => at.map((v) => Math.floor(v / cell))
function beside(at: number[], mesh: ReadonlySet<string>) {
  const [x, y, z] = cellOf(at)
  for (let i = -1; i < 2; i++)
    for (let j = -1; j < 2; j++)
      for (let k = -1; k < 2; k++) if (mesh.has(`${x + i} ${y + j} ${z + k}`)) return true
  return false
}
/** Boxes around some points, cut up until hardly any of them is empty. A tube that
 *  runs at a slant takes several. */
function cover(points: Vector3[], mesh: ReadonlySet<string>) {
  let boxes = [around(points)]
  while (boxes.length < most) {
    const [worst] = boxes
      .map((box) => ({ box, empty: hollow(box, mesh) }))
      .toSorted((a, b) => b.empty - a.empty)
    const cut = worst.empty > air ? split(worst.box) : undefined
    if (!cut) break
    boxes = [...boxes.filter((b) => b !== worst.box), ...cut.halves]
  }
  return boxes
}
const round = (v: number) => +v.toFixed(3)

const shells: Record<string, LinkCollider[]> = {}
for (const spec of [carbon, ...Object.values(robots)]) {
  const own: LinkCollider[] = []
  for (const [link, points] of surfaces(spec)) {
    const away = outside(spec, link)
    // One point for each cell of a fine grid says as much as all of them.
    const cells = new Map<string, Vector3>()
    for (const p of points)
      cells.set(
        `${Math.round(p.x / 0.004)} ${Math.round(p.y / 0.004)} ${Math.round(p.z / 0.004)}`,
        p,
      )
    const bare = [...cells.values()].filter((p) => away(p) > spare)
    if (!bare.length) continue
    const mesh = new Set(points.map((p) => cellOf([p.x, p.y, p.z]).join(' ')))
    for (const { low, high } of cover(bare, mesh))
      own.push({
        link,
        at: low.map((v, k) => round((v + high[k]) / 2)) as unknown as Vec3,
        shape: {
          type: 'box',
          half: low.map((v, k) => max(0.002, round((high[k] - v) / 2))) as unknown as Vec3,
        },
      })
  }
  shells[spec.id] = own
  console.log(spec.id, own.length, 'boxes')
}
writeFileSync(
  'src/2023/robots/shells.ts',
  `// Written by tools/robots/shells.ts from the meshes on screen. What sticks out of
// each robot's colliders. An arm runs into things with these as well, but pieces
// do not meet them.
import type { LinkCollider } from '../../../shared/robot'

export const shells: Record<string, LinkCollider[]> = ${JSON.stringify(shells)}
`,
)
