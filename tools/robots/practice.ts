// Lets a robot practise a job until it works, the way a drive team would: move
// the stop, the stroke, the speed or the arm a little, try again, keep what
// worked. bun tools/robots/practice.ts 2910 ground:cone,high:cone
// Writes one JSON file per job to output/practice. `--write` gathers them into
// src/2023/pieces/drills.ts and tests/rigid/holds.json. Nothing here runs during
// a match.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { Vector3 } from 'three'
import {
  drivenJoints,
  mounted,
  solveLinks,
  type LinkPose,
  type RobotSpec,
} from '../../shared/robot'
import { robots } from '../../src/2023/robots'
import { rotate } from '../../shared/physics/rigid/math'
import { footprint, overlap } from '../../src/2023/robots/reach'
import { carbon } from '../../src/2023/pieces'
import { drills, seats } from '../../src/2023/pieces/drills'
import {
  isRow,
  carryPose,
  rigWith,
  technique,
  untried,
  type Drill,
  type Job,
  type Row,
  type Seat,
} from '../../src/2023/pieces/technique'
import { poseName, type Kind } from '../../src/2023/pieces/play'
import { leaves, pickup, score, type Result } from '../../tests/rigid/robotTrials'

const folder = 'output/practice'
mkdirSync(folder, { recursive: true })
// Seats change while a robot learns, and the trials read the same table.
for (const file of readdirSync(folder)) {
  const [id, kind] = file.replace(/\.\w+$/, '').split(' ')
  const read = () => JSON.parse(readFileSync(`${folder}/${file}`, 'utf8'))
  if (file.endsWith('.seat')) (seats[id] ??= {})[kind] = read()
  if (file.endsWith('.holds')) (leaves[id] ??= {})[kind] = read()
}
const rigs = new Map<string, RobotSpec>()
function rigged(spec: RobotSpec) {
  let rig = rigs.get(spec.id)
  if (!rig) rigs.set(spec.id, (rig = rigWith(spec, seats[spec.id])))
  return rig
}
const designs: Record<string, RobotSpec> = { ...robots, carbon }
// Placing starts from wherever the pickups leave a piece, so those come first.
const jobs: Job[] = ['ground', 'shelf', 'fallen', 'single', 'high', 'mid', 'hybrid']

type Knob = { name: string; from: number; spread: number; min: number; max: number }
const { max, min, abs, hypot } = Math

function run(
  spec: RobotSpec,
  job: Job,
  kind: Kind,
  seed: number,
  drill: Drill,
  free = false,
): Result {
  const t = technique(spec, job, kind, { ...drill, rate: undefined })!
  return isRow(job)
    ? score(spec, job, kind, seed, t, undefined, seats[spec.id]?.[kind]?.play)
    : pickup(spec, job, kind, seed, t, undefined, free)
}

function start(
  source: RobotSpec,
  job: Job,
  kind: Kind,
  above = 0,
): { drill: Drill; knobs: Knob[] } {
  const spec = rigged(source)
  const base = untried(source, job, kind)!
  const joints = drivenJoints(source)
  let q = [...base.pose]
  let { reach } = base
  if (isRow(job) && source !== rigged(source)) {
    // The seat moved, so find joints that put the piece back where it was.
    const at = (s: RobotSpec, v: readonly number[]) =>
      mounted(
        solveLinks(s, v),
        s.pockets.find((p) => p.piece === kind)!,
      )
    const goal = at(source, q)
    const sign = spec.rear?.includes(poseName(source, job, kind)!) ? -1 : 1
    const cost = (v: number[], r: number) => {
      const now = at(spec, v)
      const off = now.position.clone().sub(goal.position)
      off.x -= sign * (r - base.reach)
      const lean = kind === 'cone' ? now.rotation.angleTo(goal.rotation) : 0
      return off.lengthSq() + (0.12 * lean) ** 2 + 0.01 * (r - base.reach) ** 2
    }
    let best = cost(q, reach)
    for (let k = 0, size = 1; k < 6000; k++) {
      if (k % 1000 === 999) size *= 0.4
      const v = q.map((x, i) =>
        min(joints[i].max, max(joints[i].min, x + size * 0.25 * (Math.random() - 0.5))),
      )
      const r = max(source.half + 0.02, reach + size * 0.12 * (Math.random() - 0.5))
      const c = cost(v, r)
      if (c < best) {
        best = c
        q = v
        reach = r
      }
    }
  }
  const knobs: Knob[] = []
  const knob = (name: string, from: number, spread: number, lo: number, hi: number) =>
    knobs.push({ name, from, spread, min: lo, max: hi })
  joints.forEach((j, i) =>
    knob(`pose${i}`, q[i], j.type === 'revolute' ? 0.09 : 0.035, j.min, j.max),
  )
  knob('haul', 0.75, 0.25, 0.15, 1)
  knob('reach', reach, 0.05, isRow(job) || job === 'shelf' ? spec.half + 0.015 : 0.2, 1.7)
  if (isRow(job)) {
    knob('eject', base.eject, 0.35 * base.eject, 0.05, 1)
    knob('wait', 0.4, 0.15, 0.1, 0.9)
    // Draw the hand off a cone the way it points, and up off a cube.
    const off = drawn(spec, kind, q, kind === 'cone' ? 0.2 : 0.06)
    joints.forEach((j, i) =>
      knob(`lift${i}`, off[i] - q[i], j.type === 'revolute' ? 0.1 : 0.04, -1.2, 1.2),
    )
  } else {
    const over = above ? raised(spec, kind, q, above) : q
    joints.forEach((j, i) =>
      knob(`ready${i}`, over[i] - q[i], j.type === 'revolute' ? 0.1 : 0.04, -2, 2),
    )
    knob('past', 0.12, 0.08, 0, 0.5)
    knob('lead', 0.02, 0.06, -0.1, 0.35)
    knob('close', 1.2, 0.5, 0.2, 2.5)
    knob('intake', 0.8, 0.25, 0.15, 1)
  }
  return { drill: base, knobs }
}

/** Joints that lift the hand straight up from a pose, as far as they can. */
const raised = (spec: RobotSpec, kind: Kind, q: number[], by: number) =>
  shifted(spec, kind, q, ({ position }) => (position.y += by))
/** Joints that pull the hand back off a piece it has just let go of: along the
 *  axis of a cone, toward its point, or straight up from a cube. */
const drawn = (spec: RobotSpec, kind: Kind, q: number[], by: number, rise = 0) =>
  shifted(spec, kind, q, ({ position, rotation }) => {
    const up = new Vector3(0, 1, 0)
    if (kind === 'cone') up.applyQuaternion(rotation)
    position.addScaledVector(up, by)
    position.y += rise
  })
/** A drill that puts the piece in the right place but takes the hand away badly.
 *  Keep all of it but the last move. */
function letGo(source: RobotSpec, job: Job, kind: Kind, old: Saved): Saved | undefined {
  const spec = rigged(source)
  const few = Array.from({ length: 8 }, (_, i) => 1 + i)
  const ways = [0.12, 0.2, 0.28].flatMap((by) =>
    [0, 0.08, 0.16].flatMap((rise) => {
      const lift = drawn(spec, kind, [...old.pose], by, rise).map((v) => Math.round(v * 1e4) / 1e4)
      return [0.14, 0.3].map((wait): Saved => ({ ...old, lift, wait }))
    }),
  )
  const best = ways
    .map((drill) => ({ drill, merit: merit(spec, job, kind, drill, few).merit }))
    .toSorted((a, b) => b.merit - a.merit)
  for (const { drill } of best.slice(0, 2)) {
    const seeds = Array.from({ length: 40 }, (_, i) => 1 + i)
    const { good, scrape } = merit(spec, job, kind, drill, seeds)
    if (good >= 0.93) return { ...drill, rate: good, scrape: +scrape.toFixed(3) }
  }
}
function shifted(spec: RobotSpec, kind: Kind, q: number[], shift: (goal: LinkPose) => void) {
  const joints = drivenJoints(spec)
  const pocket = spec.pockets.find((p) => p.piece === kind)!
  const goal = mounted(solveLinks(spec, q), pocket)
  shift(goal)
  const cost = (v: number[]) => {
    const now = mounted(solveLinks(spec, v), pocket)
    return (
      now.position.distanceToSquared(goal.position) +
      (0.1 * now.rotation.angleTo(goal.rotation)) ** 2
    )
  }
  let best = q,
    least = cost(q)
  for (let k = 0, size = 1; k < 5000; k++) {
    if (k % 1000 === 999) size *= 0.4
    const v = best.map((x, i) =>
      min(joints[i].max, max(joints[i].min, x + size * 0.4 * (Math.random() - 0.5))),
    )
    const c = cost(v)
    if (c < least) {
      least = c
      best = v
    }
  }
  return best
}

function build(spec: RobotSpec, job: Job, knobs: Knob[], v: number[]): Drill {
  const get = new Map(knobs.map((k, i) => [k.name, v[i]]))
  const joints = drivenJoints(spec)
  const round = (x: number) => Math.round(x * 1e4) / 1e4
  const all = (name: string, base?: number[]) =>
    joints.map((j, i) => round(min(j.max, max(j.min, (base?.[i] ?? 0) + get.get(`${name}${i}`)!))))
  const pose = all('pose')
  const value = (name: string) => round(get.get(name)!)
  if (isRow(job))
    return {
      pose,
      lift: all('lift', pose),
      reach: value('reach'),
      close: 0.8,
      intake: 1,
      eject: value('eject'),
      wait: value('wait'),
      haul: value('haul'),
    }
  return {
    pose,
    ready: all('ready', pose),
    reach: value('reach'),
    past: value('past'),
    lead: value('lead'),
    close: value('close'),
    intake: value('intake'),
    eject: 1,
    haul: value('haul'),
  }
}

/** Where the pose checks think the chassis stops. */
const nominalReach = (spec: RobotSpec, job: Job, kind: Kind) =>
  spec.id === 'carbon' ? carbonReach(job) : untried(spec, job, kind)!.reach
const carbonReach = (job: Job) =>
  ({ ground: 0.85, fallen: 0.85, shelf: 0.97, single: 0.94 })[job as string] ?? 0.49085

/** 1 for a clean run. Otherwise how close it came, less for scraping the field. */
function merit(spec: RobotSpec, job: Job, kind: Kind, drill: Drill, seeds: number[], free = false) {
  const base = nominalReach(spec, job, kind)
  const task = job === 'fallen' ? 'ground' : job
  let scrape = 0
  for (const q of [drill.pose, drill.ready ?? drill.pose, isRow(job) ? drill.lift! : drill.pose])
    scrape = max(scrape, overlap(spec, q, task, kind, drill.reach - base + 0))
  let sum = 0,
    good = 0,
    tries = 0
  const holds: NonNullable<Result['sits']>[] = []
  for (const seed of seeds) {
    const r = run(spec, job, kind, seed, drill, free)
    if (r.why === 'no preload') {
      r.world.free()
      continue
    }
    tries++
    if (r.ok && r.sits) holds.push(r.sits)
    if (r.ok) {
      // A quick approach is worth a little more still, as on the real field.
      const quick = isRow(job) ? 1 : min(1, drill.close / 2.5)
      sum += 0.96 + 0.08 * quick - 0.05 * (1 - (drill.haul ?? 1))
      sum -= 0.02 * max(0, (r.seconds ?? 3) - 3)
      // Get out of the way of the next robot, and leave a low cone standing.
      if (isRow(job)) sum -= 0.05 * min(2, max(0, (r.folded ?? 3) - 0.6))
      if (job === 'hybrid' && kind === 'cone' && r.upright! < 0.9) sum -= 0.3
      good++
    } else
      sum +=
        ({ scraped: 0.5, 'lost on the way': 0.4, crooked: 0.45, jammed: 0.15 }[r.why!] ?? 0) +
        0.3 * max(0, 1 - (r.near ?? 1) / 0.35)
    sum -= min(0.4, 1.5 * (r.scraped ?? 0)) + min(0.2, r.nudged ?? 0)
    r.world.free()
  }
  // The same place every time is worth more than a deep one.
  let spread = 0
  if (holds.length > 1) {
    const middle = median(holds.map((h) => h.along))
    spread = holds.reduce((m, h) => m + abs(h.along - middle), 0) / holds.length
    if (free) {
      const lean = median(holds.map((h) => h.lean))
      spread += (0.1 * holds.reduce((m, h) => m + abs(h.lean - lean), 0)) / holds.length
    }
  }
  // A hand that reaches past the bumper has no need to run over what it picks up.
  const [size, out] = [kind === 'cone' ? 0.106 : 0.121, untried(spec, job, kind)!.reach]
  const carpet = job === 'ground' || (job === 'fallen' && kind === 'cone')
  const room = spec.half + size + 0.02
  const over = carpet && out > room ? max(0, room - (drill.reach - (drill.past ?? 0))) : 0
  return {
    merit:
      -6 * over + sum / max(1, tries) - 12 * max(0, scrape - 0.015) - 3 * max(0, spread - 0.008),
    good: good / max(1, tries),
    scrape,
    holds,
  }
}

const median = (v: number[]) => v.toSorted((a, b) => a - b)[v.length >> 1]
function gauss() {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random())
}
type Tried = { v: number[]; merit: number; good: number }

/** Look widely before settling down: other heights, other angles, faster and
 *  slower, from above and head on. Returns a few starts worth working on. */
function explore(source: RobotSpec, job: Job, kind: Kind, free: boolean, count: number): Tried[] {
  const spec = rigged(source)
  const joints = drivenJoints(source)
  const plans = [0, 0.15, 0.3].map(
    (above) => start(source, job, kind, isRow(job) ? 0 : above).knobs,
  )
  const [knobs] = plans
  const any = (k: Knob) => k.min + (k.max - k.min) * Math.random()
  const wide = (k: Knob, i: number) => {
    const slides = joints[i]?.type === 'prismatic'
    return k.from + gauss() * (slides ? 0.09 : 0.32) * (Math.random() < 0.4 ? 0.3 : 1)
  }
  const inside = (k: Knob, v: number) => min(k.max, max(k.min, v))
  const first = Array.from({ length: count }, (_, n) => {
    const plan = plans[n % plans.length]
    return plan.map((k) => {
      const i = Number(k.name.at(-1))
      if (k.name.startsWith('pose')) return inside(k, wide(k, i))
      if (/^(ready|lift)/.test(k.name)) return inside(k, k.from + gauss() * k.spread)
      if (k.name === 'reach') return inside(k, k.from + gauss() * (isRow(job) ? 0.06 : 0.14))
      if (/^(past|close|intake)$/.test(k.name)) return any(k)
      return inside(k, k.from + gauss() * k.spread * 1.5)
    })
  })
  const rank = (list: number[][], seeds: number[]) =>
    list
      .map((v): Tried => ({
        v,
        ...merit(spec, job, kind, build(source, job, knobs, v), seeds, free),
      }))
      .sort((a, b) => b.merit - a.merit)
  const good = rank(first, [901]).slice(0, 30)
  return rank(
    good.map((g) => g.v),
    [902, 903, 904],
  )
}
/** Work on one way of doing it until it is reliable. */
function refine(
  source: RobotSpec,
  job: Job,
  kind: Kind,
  rounds: number,
  from: number[],
  wide: number,
  free = false,
) {
  const spec = rigged(source)
  const { knobs } = start(source, job, kind)
  let mean = from
  let spread = knobs.map((k) => k.spread * wide)
  const count = 24,
    keep = 6
  let top: Tried[] = []
  let quiet = 0
  for (let g = 0; g < rounds; g++) {
    const seeds = Array.from({ length: g < 4 ? 3 : 5 }, (_, i) => 1000 + g * 17 + i)
    const tried = Array.from({ length: count }, (_, i): Tried => {
      const v =
        i === 0
          ? mean
          : mean.map((m, k) => {
              const far = Math.random() < 0.12 ? 2.5 : 1
              return min(knobs[k].max, max(knobs[k].min, m + gauss() * spread[k] * far))
            })
      return { v, ...merit(spec, job, kind, build(source, job, knobs, v), seeds, free) }
    }).sort((a, b) => b.merit - a.merit)
    top = tried.slice(0, keep)
    mean = mean.map((m, k) => 0.2 * m + (0.8 * top.reduce((s, t) => s + t.v[k], 0)) / keep)
    spread = spread.map((s, k) => {
      const now = Math.sqrt(top.reduce((sum, t) => sum + (t.v[k] - mean[k]) ** 2, 0) / keep)
      return max(0.08 * knobs[k].spread, 0.35 * s + 0.65 * now)
    })
    quiet = top[keep - 1].good === 1 ? quiet + 1 : 0
    // Good enough, or going nowhere.
    if (quiet >= 3 || (g === 3 && top[0].good < 0.3) || (g === 5 && top[0].good < 0.5)) break
  }
  // Judge the finalists on runs none of them has seen.
  const seeds = Array.from({ length: 40 }, (_, i) => 1 + i)
  const finalists = [mean, ...top.slice(0, 4).map((t) => t.v)].map((v) => {
    const drill = build(source, job, knobs, v)
    return { v, drill, ...merit(spec, job, kind, drill, seeds, free) }
  })
  finalists.sort((a, b) => b.merit - a.merit)
  const { v, drill, good, scrape, holds } = finalists[0]
  return { ...drill, v, rate: good, scrape: +scrape.toFixed(3), holds }
}
/** The numbers behind a drill, to carry on from. */
function numbers(source: RobotSpec, job: Job, kind: Kind, from: Drill) {
  const f = from as unknown as Record<string, number>
  return start(source, job, kind).knobs.map((k) => {
    const i = Number(k.name.at(-1))
    if (k.name.startsWith('pose')) return from.pose[i]
    if (k.name.startsWith('ready')) return from.ready![i] - from.pose[i]
    if (k.name.startsWith('lift')) return from.lift![i] - from.pose[i]
    return f[k.name] ?? k.from
  })
}

const [ids, wanted, rounds = '14'] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
type Found = ReturnType<typeof refine>
type Saved = Drill & { rate: number; scrape: number }

/** Carry a piece as fast as the grip really allows. */
function hurry<T extends Drill & { rate: number }>(
  source: RobotSpec,
  job: Job,
  kind: Kind,
  drill: T,
): T {
  const seeds = Array.from({ length: 40 }, (_, i) => 201 + i)
  for (const haul of [1, 0.85, 0.7, 0.55]) {
    if (haul <= (drill.haul ?? 1) + 0.05) break
    const { good } = merit(rigged(source), job, kind, { ...drill, haul }, seeds)
    if (good >= min(drill.rate, 0.975)) return { ...drill, haul }
  }
  return drill
}
/** Joints to drive around with, clear of the robot's own frame and close to how
 *  it folds. */
function carrying(source: RobotSpec, kind: Kind) {
  const spec = rigged(source)
  const joints = drivenJoints(spec)
  const seat = seats[source.id]?.[kind]
  // Carbon's boxes are rough, and the real robot folds this way.
  if (!seat || source.id === 'carbon') return
  const folded = spec.poses[poseName(spec, 'stow', kind)!]
  const inside = (q: readonly number[]) => overlap(spec, q, 'stow', kind)
  if (inside(folded) < 0.02) {
    delete seat.carry
    return
  }
  const cost = (q: readonly number[]) => {
    const { out, top } = footprint(spec, q)
    const way = max(...joints.map((j, i) => abs(q[i] - folded[i]) / j.rate))
    return 60 * max(0, inside(q) - 0.008) + out + 0.4 * top + 0.5 * way
  }
  let best = [...folded]
  let least = cost(best)
  for (let k = 0, size = 1; k < 1500; k++) {
    if (k % 300 === 299) size *= 0.5
    const q = best.map((v, i) =>
      min(
        joints[i].max,
        max(joints[i].min, v + size * 0.12 * (joints[i].max - joints[i].min) * gauss()),
      ),
    )
    const c = cost(q)
    if (c < least) {
      least = c
      best = q
    }
  }
  seat.carry = best.map((v) => Math.round(v * 1e4) / 1e4)
  console.log(
    source.id,
    kind,
    `folds ${(100 * inside(folded)).toFixed(1)} cm into itself, carries at ${seat.carry.join(', ')}`,
    `with ${(100 * inside(seat.carry)).toFixed(1)}`,
  )
}
function learn(source: RobotSpec, job: Job, kind: Kind) {
  // Some robots simply cannot do some jobs. Do not go over that every time.
  const known = drills[source.id]?.[`${job}:${kind}`]?.rate ?? 0
  if (process.argv.includes('--known') && known < 0.5) return
  const file = `${folder}/${source.id} ${job} ${kind}.json`
  const old: Saved | undefined = existsSync(file)
    ? JSON.parse(readFileSync(file, 'utf8'))
    : undefined
  if (old) {
    // Still true? The robot, the wheels or the trial may have changed since.
    const seeds = Array.from({ length: 40 }, (_, i) => 1 + i)
    old.rate = merit(rigged(source), job, kind, old, seeds).good
    if (old.rate >= 0.95 && !process.argv.includes('--again')) {
      writeFileSync(file, JSON.stringify(hurry(source, job, kind, old)))
      return
    }
  }
  const began = performance.now()
  if (old && isRow(job)) {
    const patched = letGo(source, job, kind, old)
    if (patched) {
      writeFileSync(file, JSON.stringify(patched))
      console.log(source.id, `${job}:${kind}`, `${Math.round(patched.rate * 100)}%, lets go better`)
      return
    }
  }
  const seat = `${folder}/${source.id} ${kind}.seat`
  // The first job of a kind also finds out where the piece ends up in the hand.
  const free = source.id !== 'carbon' && !existsSync(seat) && !isRow(job)
  const most = Number(rounds)
  let best: Found | undefined
  const better = (next: Found) => {
    if (!best || next.rate > best.rate + 0.02) best = next
  }
  // Carry on from what half works. Otherwise look around first.
  if (old && old.rate > 0.3)
    better(refine(source, job, kind, most, numbers(source, job, kind, old), 0.6, free))
  for (let look = 0; look < 3 && !(best && best.rate >= 0.93); look++) {
    const found = explore(source, job, kind, free, 240)
    for (const { v } of found.slice(0, 3)) {
      if (best && best.rate >= 0.93) break
      better(refine(source, job, kind, most, v, 0.7, free))
    }
  }
  if (!best) return
  if (free && best.rate >= 0.6) {
    settle(source, kind, best.holds, seat)
    // The wheels stop somewhere else now. Get used to that.
    best = refine(source, job, kind, most, best.v, 0.6)
  }
  const { holds, v: _, ...found } = best
  const drill = hurry(source, job, kind, found)
  // The old one keeps its place unless this is better, at the rate it has now.
  const again = process.argv.includes('--again') && best.rate >= 0.95
  writeFileSync(file, JSON.stringify(!old || again || best.rate > old.rate ? drill : old))
  if (!isRow(job) && best.rate >= 0.6) widen(source, kind, holds, seat)
  console.log(
    source.id,
    `${job}:${kind}`,
    `${Math.round(best.rate * 100)}%`,
    old ? `(was ${Math.round(old.rate * 100)}%)` : '',
    isRow(job) ? '' : `${best.close.toFixed(1)} m/s`,
    `arm ${Math.round(100 * (drill.haul ?? 1))}%`,
    `scrape ${best.scrape}`,
    `${Math.round((performance.now() - began) / 1000)} s`,
  )
}
/** Take the seat from where real pickups left the piece. */
function settle(source: RobotSpec, kind: Kind, holds: Found['holds'], file: string) {
  const middle = median(holds.map((h) => h.along))
  const { pose } = holds.toSorted((a, b) => abs(a.along - middle) - abs(b.along - middle))[0]
  const old = rigged(source).pockets.find((p) => p.piece === kind)!
  // Centred, and in the plane of the arm. The rest is as measured.
  const at = pose.position.map((v, k) => (abs(old.at[k]) < 1e-9 ? 0 : v)) as unknown as Seat['at']
  let { rotation } = old
  const [ux, uy, uz] = rotate(pose.rotation, [0, 1, 0])
  const planar = !rotation || (abs(rotation[0]) < 1e-6 && abs(rotation[1]) < 1e-6)
  if (kind === 'cone' && planar && abs(uz) < 0.35) {
    const angle = Math.atan2(-ux, uy)
    rotation = [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)]
  }
  const seat: Seat = { at, rotation, play: [0.012, 0.03, 0.05] }
  ;(seats[source.id] ??= {})[kind] = seat
  rigs.delete(source.id)
  carrying(source, kind)
  writeFileSync(file, JSON.stringify(seat))
  console.log(source.id, kind, 'sits at', at.map((v) => v.toFixed(3)).join(', '))
}
/** Placing has to work with whatever the pickups leave in the hand. */
function widen(source: RobotSpec, kind: Kind, holds: Found['holds'], file: string) {
  const pocket = rigged(source).pockets.find((p) => p.piece === kind)!
  const seat: Seat = seats[source.id]?.[kind] ?? { at: pocket.at, rotation: pocket.rotation }
  const most = (pick: (h: Found['holds'][number]) => number, from: number, cap: number) => {
    const all = holds.map((h) => abs(pick(h))).toSorted((a, b) => a - b)
    return min(cap, max(from, all[Math.floor(0.9 * (all.length - 1))] ?? 0))
  }
  const [a, b, c] = seat.play ?? [0.012, 0.03, 0.05]
  const play = [
    most((h) => h.along, a, 0.05),
    most((h) => h.across, b, 0.06),
    most((h) => h.lean, c, 0.25),
  ] as const
  ;(seats[source.id] ??= {})[kind] = { ...seat, play }
  writeFileSync(file, JSON.stringify({ ...seat, play }))
}

/** The middle of where the pickups leave a piece. A preload goes in there. */
function average(id: string, kind: Kind) {
  const all = Object.values(leaves[id]?.[kind] ?? {}).flat()
  if (!all.length) return
  const pocket = designs[id].pockets.find((p) => p.piece === kind)!
  const seat = ((seats[id] ??= {})[kind] ??= { at: pocket.at, rotation: pocket.rotation })
  seat.usual = [0, 1, 2].map(
    (k) => all.reduce((sum, p) => sum + p.position[k], 0) / all.length,
  ) as unknown as Seat['at']
}
/** Note where each pickup that works leaves the piece, for the placing trials. */
function remember(source: RobotSpec, kind: Kind) {
  const all: Record<string, NonNullable<Result['sits']>['pose'][]> = {}
  for (const job of jobs.filter((j) => !isRow(j))) {
    const file = `${folder}/${source.id} ${job} ${kind}.json`
    if (!existsSync(file)) continue
    const drill: Saved = JSON.parse(readFileSync(file, 'utf8'))
    if (drill.rate < 0.5) continue
    const seeds = Array.from({ length: 12 }, (_, i) => 401 + i)
    const { holds } = merit(rigged(source), job, kind, drill, seeds)
    // A few that cover the range, from shallow to deep.
    const order = holds.toSorted((a, b) => a.along - b.along)
    if (order.length < 4) continue
    all[job] = [0.1, 0.35, 0.65, 0.9].map((q) => order[Math.floor(q * order.length)].pose)
  }
  ;(leaves[source.id] ??= {})[kind] = all
  average(source.id, kind)
  writeFileSync(`${folder}/${source.id} ${kind}.holds`, JSON.stringify(all))
}

for (const [id, kinds] of Object.entries(leaves))
  for (const kind of Object.keys(kinds)) average(id, kind as Kind)
if (process.argv.includes('--write')) gather()
else if (process.argv.includes('--carry'))
  for (const [id, kinds] of Object.entries(seats))
    for (const [kind, seat] of Object.entries(kinds)) {
      carrying(designs[id], kind as Kind)
      const file = `${folder}/${id} ${kind}.seat`
      if (existsSync(file)) writeFileSync(file, JSON.stringify(seat))
    }
else
  for (const id of ids === 'all' ? Object.keys(designs) : ids.split(','))
    for (const name of wanted === 'all' || !wanted
      ? (['cone', 'cube'] as const).flatMap((k) => jobs.map((j) => `${j}:${k}`))
      : wanted.split(',')) {
      const [job, kind] = name.split(':') as [Job, Kind]
      if (!untried(designs[id], job, kind)) continue
      if (isRow(job) && !leaves[id]?.[kind]?.fresh) {
        remember(designs[id], kind)
        Object.defineProperty(leaves[id][kind], 'fresh', { value: true })
      }
      learn(designs[id], job, kind)
    }

/** Deepest the arm or its piece passes into the robot or the carpet between two
 *  sets of joints that arrive together. */
function clash(spec: RobotSpec, a: readonly number[], b: readonly number[], kind: Kind) {
  let worst = 0
  for (let k = 0; k <= 16; k++) {
    const q = a.map((v, i) => v + ((b[i] - v) * k) / 16)
    worst = max(worst, overlap(spec, q, 'stow', kind))
  }
  return worst
}
/** A waypoint that keeps a move clear, if the straight one is not. */
function waypoint(spec: RobotSpec, a: readonly number[], b: readonly number[], kind: Kind) {
  const straight = clash(spec, a, b, kind)
  // Whatever overlaps at the ends themselves is there to stay.
  const ends = max(overlap(spec, a, 'stow', kind), overlap(spec, b, 'stow', kind))
  if (straight < max(0.015, ends + 0.008)) return { before: straight, after: straight }
  const joints = drivenJoints(spec)
  const length = (q: readonly number[]) =>
    max(...joints.map((j, i) => (abs(q[i] - a[i]) + abs(b[i] - q[i])) / j.rate))
  const cost = (q: readonly number[]) =>
    60 * max(0, max(clash(spec, a, q, kind), clash(spec, q, b, kind)) - max(0.01, ends)) +
    0.6 * length(q)
  let via: number[] = a.map((v, i) => (v + b[i]) / 2)
  let least = cost(via)
  for (let k = 0, size = 1; k < 700; k++) {
    if (k % 140 === 139) size *= 0.55
    const from = k < 200 ? a.map((v, i) => v + (b[i] - v) * Math.random()) : via
    const q = from.map((v, i) =>
      min(
        joints[i].max,
        max(joints[i].min, v + size * 0.5 * (joints[i].max - joints[i].min) * gauss() * 0.4),
      ),
    )
    const c = cost(q)
    if (c < least) {
      least = c
      via = q
    }
  }
  const after = max(clash(spec, a, via, kind), clash(spec, via, b, kind))
  return after < straight - 0.005
    ? { before: straight, after, via }
    : { before: straight, after: straight }
}
/** The way round is longer and swings the piece about more, so see what it does
 *  to the drill, and slow the arm if that helps. Better a scrape in a gap of a
 *  few centimetres than a piece on the carpet. */
function detour(spec: RobotSpec, job: Job, kind: Kind, drill: Drill): Partial<Drill> {
  const seeds = Array.from({ length: 24 }, (_, i) => 301 + i)
  const rate = (d: Drill) => merit(spec, job, kind, d, seeds).good
  const straight = rate({ ...drill, via: undefined })
  let best: Partial<Drill> = { via: undefined, rate: straight }
  for (const share of [1, 0.7, 0.45, 0.3]) {
    const haul = (drill.haul ?? 1) * share
    const good = rate({ ...drill, haul })
    if (good >= straight - 0.05) return { via: drill.via, haul, rate: good }
    if (good > (best.via ? best.rate! : straight - 0.15))
      best = { via: drill.via, haul, rate: good }
  }
  return best
}
/** People also raise the arm when they already stand at the node, with the post
 *  right in front of the piece. Look for a way up that clears it. */
function upClose(spec: RobotSpec, row: Row, kind: Kind, drill: Drill) {
  const rate = (via: readonly number[] | undefined, room: number, count: number) => {
    const t = technique(spec, row, kind, { ...drill, via, rate: undefined })!
    const play = seats[spec.id]?.[kind]?.play
    let good = 0
    for (let seed = 701; seed < 701 + count; seed++) {
      const r = score(spec, row, kind, seed, t, undefined, play, room, true)
      if (r.ok) good++
      r.world.free()
    }
    return good / count
  }
  if (rate(drill.via, 0, 12) > 0.9) return drill.via
  const from = carryPose(spec, kind)
  let best: { via: number[]; good: number } | undefined
  for (const a of [0, 0.35])
    for (const b of [0.35, 0.55, 0.7, 1])
      for (const c of [0.5, 0.63, 0.75]) {
        const via = [a, b, c].map((k, i) => from[i] + (drill.pose[i] - from[i]) * k)
        if (rate(via, 0, 6) < 0.8) continue
        const good = rate(via, 0, 24) + rate(via, 0.6, 24)
        if (good > (best?.good ?? 1.7)) best = { via, good }
      }
  console.log(
    spec.id,
    row,
    kind,
    best ? `goes up past ${best.via.map((v) => v.toFixed(2)).join(', ')}` : 'needs room to go up',
  )
  return best?.via
}
function gather() {
  // Name robots and jobs to leave the rest of the table as it is.
  const some = ids && ids !== 'all'
  // Carbon's stops at a wall and its pickups on the move start from the setpoints in
  // the team's own code, and were tuned by hand from there.
  const byHand = (id: string, name: string) =>
    !!(drills[id]?.[name]?.snug || drills[id]?.[name]?.rolling || name.startsWith('over:'))
  const found: Record<string, Record<string, Drill>> = {}
  for (const [id, jobs] of Object.entries(drills))
    for (const [name, drill] of Object.entries(jobs))
      if (some || byHand(id, name)) (found[id] ??= {})[name] = structuredClone(drill)
  for (const file of readdirSync(folder)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const [id, job, kind] = file.slice(0, -5).split(' ')
    if (some && !ids.split(',').includes(id)) continue
    if (some && wanted && !wanted.split(',').includes(`${job}:${kind}`)) continue
    if (byHand(id, `${job}:${kind}`)) continue
    const { scrape: _, holds: __, ...drill } = JSON.parse(readFileSync(`${folder}/${file}`, 'utf8'))
    const source = designs[id]
    const spec = rigged(source)
    const folded = carryPose(spec, kind as Kind)
    if (drill.rate >= 0.5 && id !== 'carbon') {
      const { before, after, via } = waypoint(spec, folded, drill.ready ?? drill.pose, kind as Kind)
      if (via) Object.assign(drill, detour(spec, job as Job, kind as Kind, { ...drill, via }))
      if (before > 0.015)
        console.log(
          id,
          job,
          kind,
          `passes ${(100 * before).toFixed(1)} cm into itself, now ${(100 * (drill.via ? after : before)).toFixed(1)}`,
          drill.via
            ? `${Math.round(100 * drill.rate)}% that way, arm ${Math.round(100 * drill.haul)}%`
            : '',
        )
    }
    if (id === 'carbon' && isRow(job as Job)) {
      const via = upClose(spec, job as Row, kind as Kind, drill)
      if (via) drill.via = via
    }
    ;(found[id] ??= {})[`${job}:${kind}`] = drill
  }
  const text = (table: object) =>
    JSON.stringify(table, (_, v) => (typeof v === 'number' ? +v.toFixed(4) : v), 1)
  writeFileSync('tests/rigid/holds.json', text(leaves) + '\n')
  writeFileSync(
    'src/2023/pieces/drills.ts',
    `// Written by tools/robots/practice.ts. Run it again after a change to a robot,
// a wheel or the engine. Joint values are in the order of the robot's poses.
import type { Drill, Seat } from './technique'

export const seats: Record<string, Record<string, Seat>> = ${text(seats)}
export const drills: Record<string, Record<string, Drill>> = ${text(found)}
`,
  )
}
void abs
void hypot
