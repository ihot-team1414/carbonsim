// Checks a robot description from a file or a link. It can hold anything, so
// look at its layout before the physics or checkRobot sees it.
import { checkRobot, drivenJoints, solveLinks, type RobotSpec } from '../../shared/robot'

type Json = Record<string, unknown>
const most = { joints: 24, colliders: 400, rollers: 40, wheels: 60, points: 64 }

class Reader {
  readonly problems: string[] = []
  say(text: string) {
    if (this.problems.length < 12) this.problems.push(text)
  }
  object(value: unknown, path: string): Json | undefined {
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Json
    this.say(`${path} should be an object`)
  }
  list(value: unknown, path: string, limit: number): unknown[] {
    if (!Array.isArray(value)) this.say(`${path} should be a list`)
    else if (value.length > limit)
      this.say(`${path} has ${value.length} entries, more than ${limit}`)
    else return value
    return []
  }
  text(value: unknown, path: string) {
    if (typeof value !== 'string' || !value) this.say(`${path} should be text`)
  }
  number(value: unknown, path: string, low = -1000, high = 1000) {
    if (typeof value !== 'number' || !Number.isFinite(value)) this.say(`${path} should be a number`)
    else if (value < low || value > high)
      this.say(`${path} is ${value}. It should be between ${low} and ${high}`)
  }
  numbers(value: unknown, path: string, count: number) {
    if (!Array.isArray(value) || value.length !== count || !value.every(Number.isFinite))
      this.say(`${path} should be ${count} numbers`)
  }
}

function shape(r: Reader, value: unknown, path: string) {
  const s = r.object(value, path)
  if (!s) return
  if (s.type === 'box') r.numbers(s.half, `${path}.half`, 3)
  else if (s.type === 'cylinder') {
    r.number(s.halfHeight, `${path}.halfHeight`, 0.0001, 5)
    r.number(s.radius, `${path}.radius`, 0.0001, 5)
  } else if (s.type === 'ball') r.number(s.radius, `${path}.radius`, 0.0001, 5)
  else if (s.type === 'hull')
    r.list(s.points, `${path}.points`, most.points).forEach((p, i) =>
      r.numbers(p, `${path}.points[${i}]`, 3),
    )
  else r.say(`${path}.type is ${JSON.stringify(s.type)}. Use box, cylinder, ball or hull`)
}
function mount(r: Reader, part: Json, path: string) {
  r.text(part.link, `${path}.link`)
  r.numbers(part.at, `${path}.at`, 3)
  if (part.rotation !== undefined) r.numbers(part.rotation, `${path}.rotation`, 4)
}
/** Every complaint about the layout of a description, in words. */
export function checkLayout(value: unknown): string[] {
  const r = new Reader()
  const spec = r.object(value, 'The description')
  if (!spec) return r.problems
  r.text(spec.id, 'id')
  r.text(spec.name, 'name')
  r.number(spec.team, 'team', 0, 99999)
  r.number(spec.half, 'half', 0.1, 1)
  r.number(spec.mass, 'mass', 5, 200)
  r.list(spec.joints, 'joints', most.joints).forEach((value, i) => {
    const path = `joints[${i}]`
    const j = r.object(value, path)
    if (!j) return
    r.text(j.id, `${path}.id`)
    if (j.type !== 'revolute' && j.type !== 'prismatic')
      r.say(`${path}.type should be revolute or prismatic`)
    r.numbers(j.origin, `${path}.origin`, 3)
    r.numbers(j.axis, `${path}.axis`, 3)
    for (const key of ['min', 'max', 'rate', 'acceleration']) r.number(j[key], `${path}.${key}`)
    if (j.follows === undefined) return
    const follows = r.object(j.follows, `${path}.follows`)
    if (follows) {
      r.text(follows.joint, `${path}.follows.joint`)
      r.number(follows.ratio, `${path}.follows.ratio`)
    }
  })
  r.list(spec.colliders, 'colliders', most.colliders).forEach((value, i) => {
    const path = `colliders[${i}]`
    const part = r.object(value, path)
    if (!part) return
    mount(r, part, path)
    shape(r, part.shape, `${path}.shape`)
  })
  r.list(spec.rollers, 'rollers', most.rollers).forEach((value, i) => {
    const path = `rollers[${i}]`
    const roller = r.object(value, path)
    if (!roller) return
    r.text(roller.id, `${path}.id`)
    mount(r, roller, path)
    r.numbers(roller.axis, `${path}.axis`, 3)
    r.number(roller.radius, `${path}.radius`, 0.002, 0.5)
    r.number(roller.stiffness, `${path}.stiffness`, 1, 1e6)
    r.number(roller.friction, `${path}.friction`, 0, 5)
    r.number(roller.speed, `${path}.speed`, 0, 60)
    if (roller.inward !== 1 && roller.inward !== -1) r.say(`${path}.inward should be 1 or -1`)
    r.list(roller.wheels, `${path}.wheels`, most.wheels).forEach((w, k) =>
      r.number(w, `${path}.wheels[${k}]`, -2, 2),
    )
  })
  r.list(spec.pockets, 'pockets', 100).forEach((value, i) => {
    const part = r.object(value, `pockets[${i}]`)
    if (!part) return
    r.text(part.piece, `pockets[${i}].piece`)
    mount(r, part, `pockets[${i}]`)
  })
  const poses = r.object(spec.poses, 'poses')
  for (const [name, q] of Object.entries(poses ?? {}))
    r.list(q, `poses.${name}`, most.joints).forEach((v, i) => r.number(v, `poses.${name}[${i}]`))
  const handles = r.object(spec.handles, 'handles')
  for (const [piece, names] of Object.entries(handles ?? {}))
    r.list(names, `handles.${piece}`, 200).forEach((v, i) => r.text(v, `handles.${piece}[${i}]`))
  return r.problems
}

/** A description from a file, a link or a saved setup. */
export function readSpec(value: unknown): { spec?: RobotSpec; problems: string[] } {
  // `tools/robots/config.ts` prints the description beside the packer's data.
  const inner = value && typeof value === 'object' && 'spec' in value ? value.spec : value
  if (inner && typeof inner === 'object' && 'zero' in inner && !('joints' in inner))
    return {
      problems: [
        'This is the packer’s own data. Print it again with the current tools/robots/config.ts',
      ],
    }
  const problems = checkLayout(inner)
  if (problems.length) return { problems }
  const given = inner as RobotSpec
  // checkRobot wants unit vectors to six decimals. It says so clearly itself.
  const found = checkRobot(given)
  if (found.length) return { problems: found }
  const driven = drivenJoints(given)
  const poses = { ...given.poses }
  // Something has to be the folded pose, for the model and for the start.
  poses.stow ??= Object.values(poses)[0] ?? driven.map((j) => Math.min(j.max, Math.max(j.min, 0)))
  const spec: RobotSpec = {
    ...given,
    credit: given.credit ?? { url: '', terms: '' },
    poses,
    mesh: undefined,
  }
  try {
    solveLinks(spec, spec.poses.stow)
  } catch (error) {
    return { problems: [String(error)] }
  }
  return { spec, problems: [] }
}
