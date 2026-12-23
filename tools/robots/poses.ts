// Find joint values that put a held piece where each task needs it. Prints
// lines to paste into the robot's data file.
//
//   bun tools/robots/poses.ts src/2023/robots/team3494.ts [task:piece ...] [joint=value ...]
//
// Give a joint a value to hold it there, such as a jaw that a piece needs open.
// The season describes its own targets in a reach.ts beside the robots.
import { dirname, resolve } from 'node:path'
import { drivenJoints, type RobotSpec } from '../../shared/robot'

const [path, ...options] = process.argv.slice(2)
const only = options.filter((v) => !v.includes('='))
const held = new Map(
  options.filter((v) => v.includes('=')).map((v) => v.split('=') as [string, string]),
)
const file = resolve(path)
const exported = Object.values(await import(file)) as RobotSpec[]
const spec = exported.find((v) => 'joints' in v)!
const { footprint, overlap, report, tasks, touch } = await import(
  resolve(dirname(file), 'reach.ts')
)
const driven = drivenJoints(spec).map((j) => {
  const at = held.get(j.id)
  return at === undefined ? j : { ...j, min: +at, max: +at }
})

let seed = 7
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
const clamp = (v: number, i: number) => Math.min(driven[i].max, Math.max(driven[i].min, v))

type Found = { q: number[]; standoff: number; cost: number }
/** Without a piece, fold the mechanism inside the bumpers and under the limit. */
function folded(q: number[]) {
  const { out, top } = footprint(spec, q)
  return (out / 0.01) ** 2 + (Math.max(0, top - 1.35) / 0.01) ** 2 + top
}

function solve(task: string, piece?: string) {
  const picking = ['ground', 'shelf', 'single'].includes(task)
  const home = spec.poses.stow
  // The chassis can close the usual gap to a target, or drive right up to a
  // piece on the carpet.
  const nearest = task === 'ground' ? -0.7 : task === 'stow' ? 0 : -Math.max(0, 0.485 - spec.half)
  const farthest = task === 'stow' ? 0 : 0.4
  const bound = (v: number) => Math.min(farthest, Math.max(nearest, v))
  function cost(q: number[], standoff: number) {
    if (!piece) return folded(q) + (overlap(spec, q, task) / 0.003) ** 2
    const r = report(spec, q, task, piece, standoff)
    const travel = q.reduce(
      (sum, v, i) => sum + ((v - home[i]) / (driven[i].max - driven[i].min || 1)) ** 2,
      0,
    )
    let value =
      (r.miss / 0.004) ** 2 +
      (r.tilt / 0.5) ** 2 +
      0.3 * travel +
      (standoff / (task === 'ground' ? 0.3 : 0.08)) ** 2
    if (task === 'stow') value += (r.x / 0.4) ** 2 + r.y
    // The collision test costs far more than the rest. Skip hopeless poses.
    if (value > 4000) return value + 1e4
    value += (overlap(spec, q, task, piece, standoff) / 0.003) ** 2
    if (picking) value += (Math.max(0, touch(spec, q, task, piece, standoff) - 0.005) / 0.01) ** 2
    return value
  }
  let best: Found | undefined
  for (let start = 0; start < 70; start++) {
    let q = driven.map(({ min, max }, i) =>
      start ? min + (max - min) * random() : clamp(home[i], i),
    )
    let standoff = 0
    let value = cost(q, standoff)
    let step = 0.25
    while (step > 0.0005) {
      let better = false
      const attempt = (next: number[], back: number) => {
        const v = cost(next, back)
        if (v >= value) return
        ;[q, standoff, value, better] = [next, back, v, true]
      }
      driven.forEach(({ min, max }, i) => {
        for (const sign of [-1, 1])
          attempt(
            q.map((v, j) => (i === j ? clamp(v + sign * step * Math.min(max - min, 2), i) : v)),
            standoff,
          )
      })
      for (const sign of [-1, 1]) attempt(q, bound(standoff + sign * step * 0.4))
      // Two joints often have to trade off against each other.
      for (let k = 0; k < 5; k++)
        attempt(
          q.map((v, i) => {
            const { min, max } = driven[i]
            return clamp(v + (random() - 0.5) * 2 * step * Math.min(max - min, 2), i)
          }),
          bound(standoff + (random() - 0.5) * step * 0.4),
        )
      if (!better) step /= 2
    }
    if (!best || value < best.cost) best = { q, standoff, cost: value }
  }
  return best!
}

if (only.includes('stow')) {
  const { q } = solve('stow')
  const { out, top } = footprint(spec, q)
  console.log(`stow: [${q.map((v) => +v.toFixed(3)).join(', ')}], // out ${out} top ${top}`)
  process.exit()
}
const passes: Record<string, { q: number[]; standoff: number }> = {}
for (const piece of new Set(spec.pockets.map((p) => p.piece)))
  for (const task of tasks(piece)) {
    const name = `${task}:${piece}`
    if (only.length && !only.includes(name)) continue
    if (task === 'stow') {
      // Only a piece that does not fit the stowed robot needs its own pose.
      const at = spec.poses.stow
      if (report(spec, at, task, piece).miss < 0.004 && overlap(spec, at, task, piece) < 0.004)
        continue
    }
    const { q, standoff, cost } = solve(task, piece)
    const back = Math.abs(standoff) < 0.005 ? 0 : +standoff.toFixed(3)
    const r = report(spec, q, task, piece, back)
    const limit = task === 'single' ? 0.7 : ['high', 'mid'].includes(task) ? 1.31 : 2
    if (
      r.miss < 0.005 &&
      r.tilt < limit &&
      overlap(spec, q, task, piece, back) < 0.01 &&
      (!['ground', 'shelf', 'single'].includes(task) || touch(spec, q, task, piece, back) < 0.03)
    )
      passes[name] = { q: q.map((v, i) => clamp(+v.toFixed(3), i)), standoff: back }
    const mm = (v: number) => (1000 * v).toFixed(0)
    console.log(
      `'${name}': [${q.map((v, i) => clamp(+v.toFixed(3), i)).join(', ')}],`.padEnd(46),
      `// miss ${mm(r.miss)} tilt ${((r.tilt * 180) / Math.PI).toFixed(0)}°`,
      `overlap ${mm(overlap(spec, q, task, piece, back))}`,
      picked(q, task, piece, back),
      `standoff ${back} cost ${cost.toFixed(1)}`,
    )
  }
function picked(q: number[], task: string, piece: string, back: number) {
  if (!['ground', 'shelf', 'single'].includes(task)) return ''
  return `wheels ${(1000 * touch(spec, q, task, piece, back)).toFixed(0)}`
}
console.log('PASS ' + JSON.stringify(passes))
