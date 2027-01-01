// Design-time geometry. Let the commanded motion pass through a stop so we
// can measure the interference, without changing gameplay or its contacts.
import { Quaternion, Vector3 } from 'three'
import {
  checkField,
  loadPhysics,
  mechanismOf,
  support,
  type Chassis,
  type Fixture,
  type Pose,
  type Solid,
} from '../physics/rigid'
import { chassisOf, jointsOf } from '../physics/rigid/inputs'
import { add, compose, conjugate, identity, rotate } from '../physics/rigid/math'
import { gap, placed, type Placed } from '../physics/rigid/rapier'
import type { RobotSpec, Vec3 } from './index'
import { treadShape } from './treadGeometry'

export type ClearanceOptions = {
  /** Stationary physical solids in field coordinates. No implicit floor. */
  fixtures?: readonly Fixture[]
  /** Each pair checks every solid on one link against every solid on the other. */
  pairs?: RobotSpec['selfCollisions']
  chassis?: Chassis
  /** Desired air gap, metres. */
  margin?: number
  /** Target travel between probes, metres. Does not change the motor clock. */
  spacing?: number
}

export type JointSample = { seconds: number; joints: readonly number[] }
export type Clearance = JointSample & {
  kind: 'fixture' | 'self'
  link: string
  part: string
  obstacle: string
  otherPart: string
  /** Signed surface gap in metres. Negative means penetration. */
  distance: number
  /** distance minus the requested air gap. */
  margin: number
  /** Point on the obstacle and direction out of it, in the field frame. */
  at: Vec3
  normal: Vec3
  /** Local separation needed along the normal at this sample, in metres. */
  adjustment?: Vec3
  /** If present, a nearby contact supplied a conservative gap estimate. */
  probeShift?: number
}

export type ClearanceSweep = {
  status: 'collision' | 'tight' | 'clear'
  closest: Clearance
  samples: number
  estimates: number
  issues: Clearance[]
}

const zero: Vec3 = [0, 0, 0]
const axes: Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
const rate = 120

type Body = { owner: string; name: string; frame: Pose; shapes: Placed[]; bounds: number[] }

// A separating axis can eliminate a distant field part without a WASM call.
// Rapier approximates tapers and tori with 16-sided rings outside their ideal
// surfaces. A cylinder of twice the radius encloses even the tangent capsules.
function part(owner: string, name: string, solid: Solid) {
  const shapes = placed(solid)
  const s = solid.shape
  const shape: Solid['shape'] =
    s.type === 'taper'
      ? { type: 'cylinder', radius: 2 * Math.max(s.bottom, s.top), halfHeight: s.halfHeight }
      : s.type === 'torus'
        ? { type: 'cylinder', radius: 2 * s.radius + s.tube, halfHeight: s.tube }
        : s
  const local = { position: solid.at ?? zero, rotation: solid.rotation ?? identity }
  return (frame: Pose): Body => {
    const bounds: number[] = []
    const { position, rotation } = compose(frame, local)
    const inverse = conjugate(rotation)
    for (const [i, axis] of axes.entries()) {
      const direction = rotate(inverse, axis)
      bounds[i] = position[i] - support(shape, add(zero, direction, -1))
      bounds[i + 3] = position[i] + support(shape, direction)
    }
    return { owner, name, frame, shapes, bounds }
  }
}

function apart(a: number[], b: number[], room: number) {
  for (let i = 0; i < 3; i++) if (a[i] > b[i + 3] + room || b[i] > a[i + 3] + room) return true
  return false
}

function measure(a: Placed, frame: Pose, b: Placed, other: Pose) {
  const hit = gap(a, frame, b, other, Infinity)
  if (hit && Number.isFinite(hit.distance)) return hit
  // Rapier can fail to find a normal near tangency (e.g. a wheel grazing
  // a box corner). A translation of d can change separation by at most d.
  // Keep the tightest lower estimate. Never treat a failed query as clear.
  for (const probeShift of [0.0001, 0.001]) {
    let best: typeof hit
    for (const axis of axes)
      for (const d of [probeShift, -probeShift]) {
        const shifted = { ...frame, position: add(frame.position, axis, d) }
        const near = gap(a, shifted, b, other, Infinity)
        if (near && Number.isFinite(near.distance) && (!best || near.distance > best.distance))
          best = near
      }
    if (best) return { ...best, distance: best.distance - probeShift, probeShift }
  }
}

function robotParts(spec: RobotSpec) {
  const all = new Map<string, ReturnType<typeof part>[]>()
  function mount(link: string, name: string, solid: Solid) {
    const group = all.get(link) ?? []
    group.push(part(link, name, solid))
    all.set(link, group)
  }
  spec.colliders.forEach((c, i) => mount(c.link, `colliders[${i}]`, c))
  // Same fallback footprint as the rigid world's link collision model.
  if (!all.has('base'))
    mount('base', 'bumper', {
      at: [0, 0.127, 0],
      shape: { type: 'box', half: [spec.halfLength ?? spec.half, 0.0635, spec.half] },
    })
  spec.shell?.forEach((c, i) => mount(c.link, `shell[${i}]`, c))
  // A clearance drawing needs the uncompressed outside of each tread. Leave
  // the spaces between wheels empty unless a shaft is explicitly modelled.
  for (const r of spec.rollers) {
    const axis = rotate(r.rotation ?? identity, r.axis)
    const rotation = new Quaternion()
      .setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...axis).normalize())
      .toArray()
    r.wheels.forEach((offset, i) =>
      mount(r.link, `roller ${r.id}[${i}]`, {
        at: add(r.at, axis, offset),
        rotation,
        shape: treadShape(r, i),
      }),
    )
  }
  return all
}

// Subdivide in joint space, then solve every intermediate pose afresh.
// A wrist on a pivot follows an arc even between adjacent motor ticks.
function* interpolate(
  mechanism: ReturnType<typeof mechanismOf>,
  path: readonly JointSample[],
  spacing: number,
): Generator<JointSample> {
  let total = 1
  for (const [i, sample] of path.entries()) {
    const { seconds, joints } = sample
    const before = path[i - 1]
    if (!Number.isFinite(seconds) || seconds < 0 || (before && seconds <= before.seconds))
      throw new RangeError('Expected increasing, nonnegative sample times in seconds')
    // A moving joint sinks a little into the bumper at either end.
    if (jointsOf(mechanism, joints).some((value, k) => Math.abs(value - joints[k]) > 0.01))
      throw new RangeError(`Joint sample ${i} is outside its travel`)
    if (before) {
      const count = Math.max(1, Math.ceil(mechanism.swing(before.joints, joints) / spacing))
      total += count
      if (!Number.isFinite(total) || total > 100_000)
        throw new RangeError(
          'Over 100000 samples in one sweep. Split the motion or increase spacing.',
        )
      for (let n = 1; n < count; n++) {
        const t = n / count
        yield {
          seconds: before.seconds + (seconds - before.seconds) * t,
          joints: before.joints.map((v, k) => v + (joints[k] - v) * t),
        }
      }
    }
    yield sample
  }
}

// Distant CAD fixtures can be eliminated once per sample for the entire arm.
function envelope(parts: readonly Body[]) {
  const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (const p of parts)
    for (let k = 0; k < 3; k++) {
      bounds[k] = Math.min(bounds[k], p.bounds[k])
      bounds[k + 3] = Math.max(bounds[k + 3], p.bounds[k + 3])
    }
  return bounds
}

function probe(spec: RobotSpec, options: ClearanceOptions) {
  const {
    fixtures = [],
    pairs = spec.selfCollisions ?? [],
    margin = 0.012,
    spacing = 0.005,
  } = options
  const chassis = chassisOf(options.chassis ?? { x: 0, z: 0, yaw: 0 })
  if (!Number.isFinite(margin) || margin < 0)
    throw new RangeError('Expected a nonnegative margin in metres')
  if (!Number.isFinite(spacing) || spacing <= 0)
    throw new RangeError('Expected positive spacing in metres')
  if (!fixtures.length && !pairs.length)
    throw new Error('Supply a fixture or a self-collision pair to check')
  // Contact stock has no bearing on geometry. It may be defined on the field
  // that owns these fixtures, outside this query.
  const problems = checkField({
    fixtures: fixtures.map((f) => ({ ...f, parts: f.parts.map(({ surface, ...p }) => p) })),
  })
  if (problems.length) throw new Error(problems.join('\n'))
  const mechanism = mechanismOf(spec)
  const parts = robotParts(spec)
  const mounted = mechanism.links.map((link) => parts.get(link) ?? [])
  const obstacles = fixtures.flatMap(({ id, parts, at = zero, rotation = identity }) =>
    parts.map((p, i) => part(id, `parts[${i}]`, p)({ position: at, rotation })),
  )
  const self = pairs.map(([a, b]) => {
    if (a === b) throw new Error(`Choose two distinct links for ${a}`)
    for (const link of [a, b]) {
      if (mechanism.indexOf(link) < 0) throw new Error(`Unknown link ${link}`)
      if (!parts.has(link))
        throw new Error(`Add a collider, shell or roller to ${link} before testing it`)
    }
    return [mechanism.indexOf(a), mechanism.indexOf(b)]
  })

  function sweep(path: readonly JointSample[]): ClearanceSweep {
    let closest: Clearance | undefined
    let samples = 0
    let estimates = 0
    const issues = new Map<string, Clearance>()
    const room = () => Math.max(margin, closest?.distance ?? Infinity) + 1e-5
    function compare(a: Body, b: Body, kind: Clearance['kind'], { seconds, joints }: JointSample) {
      if (apart(a.bounds, b.bounds, room())) return
      for (const p of a.shapes)
        for (const q of b.shapes) {
          const hit = measure(p, a.frame, q, b.frame)
          if (!hit)
            throw new Error(`Could not measure ${a.owner} ${a.name} against ${b.owner} ${b.name}`)
          if ('probeShift' in hit) estimates++
          const violation = hit.distance <= 0 || hit.distance < margin
          if (!violation && closest && hit.distance >= closest.distance) continue
          const found: Clearance = {
            kind,
            link: a.owner,
            part: a.name,
            obstacle: b.owner,
            otherPart: b.name,
            seconds,
            joints: [...joints],
            ...hit,
            margin: hit.distance - margin,
            ...(violation && { adjustment: add(zero, hit.normal, margin - hit.distance) }),
          }
          if (!closest || found.distance < closest.distance) closest = found
          if (violation) {
            const key = JSON.stringify([kind, a.owner, b.owner])
            if (found.distance < (issues.get(key)?.distance ?? Infinity)) issues.set(key, found)
          }
        }
    }

    // In a self check two links can move toward one another.
    for (const sample of interpolate(mechanism, path, self.length ? spacing / 2 : spacing)) {
      const links = mechanism.solve(chassis, sample.joints)
      const groups = mounted.map((list, i) => list.map((place) => place(links[i])))
      if (obstacles.length) {
        // The stationary base needs just the first fixture check.
        const moving = groups.slice(samples ? 1 : 0).flat()
        const bounds = envelope(moving)
        for (const q of obstacles) {
          if (apart(bounds, q.bounds, room())) continue
          for (const p of moving) compare(p, q, 'fixture', sample)
        }
      }
      for (const [left, right] of self)
        for (const p of groups[left]) for (const q of groups[right]) compare(p, q, 'self', sample)
      samples++
    }
    if (!closest) throw new Error('Supply at least one joint sample')
    const status = closest.distance <= 0 ? 'collision' : closest.margin < 0 ? 'tight' : 'clear'
    return { status, closest, samples, estimates, issues: [...issues.values()] }
  }
  const emptyLinks = mechanism.links.filter((id) => !parts.has(id))
  return { mechanism, sweep, chassis, pairs, margin, spacing, emptyLinks }
}

/** Inspect recorded or planned driven-joint states, retaining their timestamps. */
export async function sweepClearance(
  spec: RobotSpec,
  path: readonly JointSample[],
  options: ClearanceOptions = {},
) {
  await loadPhysics()
  return probe(spec, options).sweep(path)
}

/** Search from the first selected pose, trying direct strokes before detours.
 * Every edge starts and ends at rest, like aim(goal, true). A reverse move
 * must be tested separately, since the motor profiles can be asymmetric. */
export async function checkClearance(
  spec: RobotSpec,
  options: ClearanceOptions & { poses?: readonly string[] } = {},
) {
  await loadPhysics()
  const { mechanism, sweep, ...settings } = probe(spec, options)
  const home = Object.hasOwn(spec.poses, 'stow') ? ['stow'] : []
  const names = options.poses ?? [
    ...home,
    ...Object.keys(spec.poses).filter((name) => name !== 'stow'),
  ]
  if (!names.length || new Set(names).size !== names.length)
    throw new Error('Select one or more distinct pose names')
  const poses = names.map((name) => {
    const joints = jointsOf(mechanism, name)
    return { name, joints, ...sweep([{ seconds: 0, joints }]) }
  })
  const start = poses[0]
  function move(from: typeof start, to: typeof start) {
    const trace = mechanism.trace(from.joints, [to.joints], 1 / rate)
    const end = trace.at(-1)!
    // trace has a fixed stop for runaway programs. A partial path cannot pass.
    if (trace.length >= 1200 || end.some((v, i) => v !== to.joints[i]))
      throw new Error(
        `${from.name} to ${to.name} did not settle within the motor trace. Check rates or add a nearer pose.`,
      )
    const path = trace.map((joints, i) => ({ seconds: i / rate, joints }))
    return { from: from.name, to: to.name, seconds: path.at(-1)!.seconds, ...sweep(path) }
  }
  const moves: ReturnType<typeof move>[] = []
  const routes = new Map<string, string[]>()
  const queue = [start]
  if (start.status === 'clear') routes.set(start.name, [start.name])
  for (const from of queue) {
    for (const to of poses) {
      if (from === to || routes.has(to.name) || (from !== start && to.status !== 'clear')) continue
      const result = move(from, to)
      moves.push(result)
      if (result.status === 'clear') {
        routes.set(to.name, [...routes.get(from.name)!, to.name])
        queue.push(to)
      }
    }
  }
  const disconnected = names.filter((name) => !routes.has(name))
  const colliding = poses.filter((p) => p.status === 'collision').map((p) => p.name)
  const ok = !disconnected.length && moves.every((m) => m.status === 'clear')
  const worst = [...poses, ...moves].reduce((a, b) =>
    b.closest.distance < a.closest.distance ? b : a,
  )
  return {
    id: spec.id,
    ok,
    rate,
    ...settings,
    fixtures: options.fixtures?.map((f) => f.id) ?? [],
    fixedAtStart: options.fixtures?.filter((f) => f.moving).map((f) => f.id) ?? [],
    closest: {
      ...worst.closest,
      ...('name' in worst ? { pose: worst.name } : { from: worst.from, to: worst.to }),
    },
    poses: poses.map(({ joints, ...p }) => ({ ...p, route: routes.get(p.name) ?? [] })),
    moves,
    disconnected,
    colliding,
  }
}
