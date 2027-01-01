// A setup as plain data, for a link, a file and the browser's own storage. It
// comes back from strangers, so everything is checked on the way in.
import type { FieldPackage } from '../../shared/game/fieldPackage'
import { packBend, unpackBend, type Quat, type Vec3 } from '../../shared/physics/rigid'
import { length } from '../../shared/physics/rigid/math'
import { drivenJoints, type RobotSpec } from '../../shared/robot'
import { fieldIds, localField, type FieldChoice, type FieldId } from './fields'
import { readSpec } from './spec'
import { invent, parseDraft, seasonPieces, type Piece } from './pieces'
import { robots, type Robot } from './robots'
import {
  rate,
  isPhysicsRate,
  wheelModes,
  type Change,
  type Run,
  type Placed,
  type Start,
} from '../../shared/trial'

export type { Run } from '../../shared/trial'
export type Sample = {
  mode: 'typical' | 'limits' | 'nominal'
  seed: number
  /** Refine free sphere transits and motor spin-up. Saved with recorded inputs. */
  sweptTreads?: boolean
  /** Whole-system integration frequency. Saved commands always use 120 Hz. */
  physicsRate?: number
  /** Order of the original shafts when a hardware revision changes their indices. */
  shaftOrder?: readonly string[]
}

export function pairedSample(sample: Sample | undefined, original: RobotSpec, next: RobotSpec) {
  if (!sample || sample.shaftOrder || original === next) return sample
  const order = original.rollers.map((r) => r.id)
  if (order.length === next.rollers.length && order.every((id, i) => id === next.rollers[i].id))
    return sample
  return { ...sample, shaftOrder: order }
}
export const freshSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]

/** Browser query parameters and CLI switches select the same specimen. Only
 * draw a new seed when the caller supplied neither a seed nor a recording. */
export function trialSample(
  mode?: string | null,
  value?: string | null,
  previous?: Sample,
): Sample {
  const name = mode ?? previous?.mode ?? 'typical'
  if (name !== 'typical' && name !== 'limits' && name !== 'nominal')
    throw new RangeError('Choose a sample mode of typical, limits or nominal.')
  if (value != null && (!/^\d+$/.test(value) || Number(value) > 0xffffffff))
    throw new RangeError('Choose a seed between 0 and 4294967295.')
  const seed =
    value != null ? Number(value) : (previous?.seed ?? (name === 'nominal' ? 0 : freshSeed()))
  return { ...previous, mode: name, seed }
}

export function querySample(query: URLSearchParams, recorded?: Sample): Sample {
  const sample = trialSample(query.get('sample'), query.get('seed'), recorded)
  const hz = query.get('physicsRate')
  if (hz !== null) {
    if (!/^\d+$/.test(hz) || !isPhysicsRate(Number(hz)))
      throw new RangeError('Invalid physics rate.')
    sample.physicsRate = Number(hz)
  }
  const refine = query.get('sweptTreads')
  if (refine === '1') sample.sweptTreads = true
  else if (refine === '0') delete sample.sweptTreads
  else if (refine !== null) throw new RangeError('Choose 0 or 1 for sweptTreads.')
  return sample
}

/** Keep the same specimen and solver. Shaft indices belong to the previous machine. */
export function freshRigSample(sample: Sample): Sample {
  const { shaftOrder: _, ...settings } = sample
  return settings
}

export type Setup = {
  robot: Robot
  piece: string
  place: FieldChoice
  sample?: Sample
  invented: Piece[]
  start: Start
  pose: string
  run?: Run
}
// Local files can include a field's CAD as well as the recording.
export const maxFieldBytes = 64 * 1024 ** 2
export const maxSetupBytes = maxFieldBytes + 8 * 1024 ** 2
const version = 1
const { min, max, round } = Math
const maxTicks = rate * 600

// Apply the same bounds at both ends of a file or link. A complete field of
// loose pieces fits without truncating the start or the later feed commands.
function recordingProblem(pieces: unknown, designs: unknown, run: unknown) {
  const { changes, length, log } = (run ?? {}) as Record<string, unknown>
  if (Array.isArray(pieces) && pieces.length > 1024)
    return 'This setup exceeds 1024 starting pieces.'
  if (Array.isArray(designs) && designs.length > 128)
    return 'This setup exceeds 128 custom designs.'
  if (Array.isArray(changes) && changes.length > 4096)
    return 'This recording exceeds 4096 piece edits.'
  if (
    Array.isArray(log) &&
    (log.length > maxTicks ||
      (log[0]?.[0] === 0 && typeof length === 'number' && length > maxTicks))
  )
    return 'This recording exceeds ten minutes. Pin a new start for a shorter run.'
  const invalid = (p: unknown) =>
    Array.isArray(p) &&
    p[6] !== undefined &&
    (!Number.isSafeInteger(p[6]) || p[6] < 1 || p[6] > 0xffffffff)
  if (
    (Array.isArray(pieces) && pieces.some(invalid)) ||
    (Array.isArray(changes) && changes.some((c) => Array.isArray(c) && invalid(c[1])))
  )
    return 'A piece in this setup has an invalid specimen number.'
}

type Packed = [
  kind: string,
  position: Vec3,
  rotation: Quat,
  velocity?: Vec3 | 0,
  spin?: Vec3 | 0,
  bend?: number[] | 0,
  specimen?: number,
]
const pack = ({ kind, position, rotation, velocity, spin, bend, specimen }: Placed): Packed => {
  // Keep the exact initial conditions. Even a small angle change can move
  // a loaded shaft off its contact patch and alter the entire replay.
  const all: Packed = [kind, position, rotation]
  if (velocity || spin || bend || specimen !== undefined) all.push(velocity ?? 0)
  if (spin || bend || specimen !== undefined) all.push(spin ?? 0)
  if (bend || specimen !== undefined) all.push(bend ? [...packBend(bend)] : 0)
  if (specimen !== undefined) all.push(specimen)
  return all
}

function describeField(place: FieldChoice, forLink: boolean): FieldId | FieldPackage {
  if (typeof place === 'string') return place
  if (!forLink) return place.package
  const { mesh, ...field } = place.package
  return field
}

export function describe(setup: Setup, forLink = false) {
  const { robot, piece, place, sample, invented, start, pose, run } = setup
  const used = new Set([
    piece,
    ...start.pieces.map((p) => p.kind),
    ...(run?.changes.flatMap((c) => (c.add ? [c.add.kind] : [])) ?? []),
  ])
  let joints: readonly number[] = []
  const data = {
    v: version,
    // A loaded robot travels as its description. Its mesh stays behind.
    robot: robot.loaded ? { ...robot.spec, mesh: undefined } : robot.id,
    piece,
    place: describeField(place, forLink),
    ...(sample && { sample }),
    invented: invented.filter((p) => used.has(p.id)).map((p) => [p.id, p.draft] as const),
    pose,
    at: [start.robot.x, start.robot.z, start.robot.yaw],
    joints: start.joints,
    pieces: start.pieces.map(pack),
    run: run && {
      length: run.length,
      // Each entry says only what changed about the arm.
      log: run.log.map(({ step, command: c }) => {
        const moved = c.joints.some((v, i) => v !== joints[i])
        joints = c.joints
        return [
          step,
          c.vx,
          c.vz,
          c.omega,
          wheelModes.indexOf(c.wheels),
          c.output,
          c.program ?? 0,
          ...(moved || c.together ? [moved ? c.joints : 0] : []),
          ...(c.together ? [c.pace ?? true] : []),
        ]
      }),
      changes: run.changes.map((c) => [c.step, c.add ? pack(c.add) : (c.remove ?? 0)]),
    },
  }
  const problem = recordingProblem(data.pieces, data.invented, data.run)
  if (problem) throw new RangeError(problem)
  return data
}
export type Described = ReturnType<typeof describe>

const finite = (v: unknown, low: number, high: number, other = 0) =>
  typeof v === 'number' && Number.isFinite(v) ? min(high, max(low, v)) : other
const vector = (v: unknown, limit: number): Vec3 | undefined =>
  Array.isArray(v) && v.length === 3
    ? (v.map((n) => finite(n, -limit, limit)) as unknown as Vec3)
    : undefined
function rotationOf(v: unknown): Quat {
  if (!Array.isArray(v) || v.length !== 4) return [0, 0, 0, 1]
  const q = v.map((n) => finite(n, -1, 1))
  // The four components are bounded by 1, including poses from a saved trial.
  const [x, y, z, w] = q
  const n = Math.sqrt(x * x + y * y + z * z + w * w)
  if (Math.abs(n - 1) < 1e-10) return q as unknown as Quat
  return n > 0.1 ? (q.map((c) => c / n) as unknown as Quat) : [0, 0, 0, 1]
}

// Three numbers for each solid of a piece that bends, none past half a turn.
function bendOf(v: unknown, count: number) {
  if (!Array.isArray(v) || v.length !== count) return
  const bend = unpackBend(v.map((n) => finite(n, -32767, 32767)))
  for (let i = 0; i < count; i += 3) {
    const size = length(bend[i], bend[i + 1], bend[i + 2])
    if (size > 1) for (let k = 0; k < 3; k++) bend[i + k] /= size
  }
  return bend
}

/** A setup from data of unknown origin, or the reason it cannot be opened. */
export function restore(value: unknown): Setup | string {
  if (!value || typeof value !== 'object') return 'That is not a bench setup.'
  const d = value as Record<string, unknown>
  if (d.v !== version)
    return typeof d.v === 'number' && d.v > version
      ? 'This setup is from a newer version of the bench.'
      : 'That is not a bench setup.'
  const problem = recordingProblem(d.pieces, d.invented, d.run)
  if (problem) return problem
  let robot: Robot | undefined
  if (typeof d.robot === 'string') {
    robot = robots.get(d.robot)
    if (!robot) return `This setup uses a robot this bench does not have: ${d.robot.slice(0, 40)}.`
  } else {
    const { spec, problems } = readSpec(d.robot)
    if (!spec) return `The robot in this setup cannot be used. ${problems[0]}.`
    robot = {
      id: `local-${spec.id}`,
      spec,
      from: 'Shared',
      look: spec.appearance ?? 'shapes',
      loaded: true,
    }
  }
  let place: FieldChoice
  // The original reader also accepted a season year as a number.
  const choice = typeof d.place === 'number' ? String(d.place) : d.place
  if (typeof choice === 'string') {
    const id = fieldIds.find((id) => id === choice)
    if (!id) return 'This setup uses a field this bench does not have.'
    place = id
  } else {
    try {
      place = localField(choice)
    } catch (error) {
      return error instanceof Error ? error.message : 'The field in this setup cannot be used.'
    }
  }
  let sample: Sample | undefined
  if (d.sample !== undefined) {
    if (!d.sample || typeof d.sample !== 'object' || Array.isArray(d.sample))
      return 'This setup needs a sample mode and seed.'
    const { mode, seed, shaftOrder, sweptTreads, physicsRate } = d.sample as Record<string, unknown>
    if (mode !== 'typical' && mode !== 'limits' && mode !== 'nominal')
      return 'Unknown sample mode in this setup.'
    if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
      return 'The sample seed must be an unsigned 32-bit integer.'
    sample = { mode, seed }
    if (physicsRate !== undefined) {
      if (!isPhysicsRate(physicsRate)) return 'Invalid physics rate in this setup.'
      sample.physicsRate = physicsRate
    }
    if (sweptTreads !== undefined) {
      if (typeof sweptTreads !== 'boolean')
        return 'Invalid roller integration setting in this setup.'
      sample.sweptTreads = sweptTreads
    }
    if (shaftOrder !== undefined) {
      if (
        !Array.isArray(shaftOrder) ||
        shaftOrder.length > 40 ||
        !shaftOrder.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 256) ||
        new Set(shaftOrder).size !== shaftOrder.length
      )
        return 'Invalid reference shaft order in this setup.'
      sample.shaftOrder = [...shaftOrder]
    }
  }
  const invented = (Array.isArray(d.invented) ? d.invented : []).flatMap((entry) => {
    const draft = Array.isArray(entry) ? parseDraft(entry[1]) : undefined
    const id = Array.isArray(entry) ? String(entry[0]).slice(0, 24) : ''
    return draft && /^mine-\w+$/.test(id) ? [invent(id, draft)] : []
  })
  const kinds = new Map([...seasonPieces, ...invented].map((p) => [p.id, p.spec]))
  const placed = (v: unknown): Placed | undefined => {
    if (!Array.isArray(v) || !kinds.has(v[0])) return
    const position = vector(v[1], 40)
    if (!position) return
    const velocity = vector(v[3], 30),
      spin = vector(v[4], 60)
    const { body, bends } = kinds.get(v[0])!
    const bend = bends && bendOf(v[5], 3 * body.length)
    return {
      kind: v[0],
      ...(v[6] !== undefined && { specimen: v[6] }),
      position,
      rotation: rotationOf(v[2]),
      ...(velocity && { velocity }),
      ...(spin && { spin }),
      ...(bend && { bend }),
    }
  }
  const { spec } = robot
  const driven = drivenJoints(spec)
  const joints = (v: unknown) =>
    driven.map((j, i) =>
      finite(Array.isArray(v) ? v[i] : undefined, j.min, j.max, spec.poses.stow?.[i] ?? j.min),
    )
  const at = Array.isArray(d.at) ? d.at : []
  const start: Start = {
    robot: { x: finite(at[0], -40, 40), z: finite(at[1], -40, 40), yaw: finite(at[2], -100, 100) },
    joints: joints(d.joints),
    pieces: (Array.isArray(d.pieces) ? d.pieces : []).flatMap((p) => placed(p) ?? []),
  }
  const pose = typeof d.pose === 'string' && Object.hasOwn(spec.poses, d.pose) ? d.pose : ''
  return {
    robot,
    piece: kinds.has(String(d.piece)) ? String(d.piece) : 'note',
    place,
    ...(sample && { sample }),
    invented,
    start,
    pose,
    run: readRun(d.run, joints, placed),
  }
}
function readRun(
  value: unknown,
  joints: (v: unknown) => number[],
  placed: (v: unknown) => Placed | undefined,
): Run | undefined {
  if (!value || typeof value !== 'object') return
  const { length, log, changes } = value as Record<string, unknown>
  const steps = round(finite(length, 0, maxTicks))
  if (!steps || !Array.isArray(log)) return
  let last: number[] | undefined
  let before = -1
  const commands: Run['log'] = []
  for (const entry of log) {
    if (!Array.isArray(entry)) return
    const step = round(finite(entry[0], 0, steps))
    if (step <= before || step >= steps) return
    before = step
    if (entry[7] || !last) last = joints(entry[7])
    commands.push({
      step,
      command: {
        vx: finite(entry[1], -8, 8),
        vz: finite(entry[2], -8, 8),
        omega: finite(entry[3], -15, 15),
        wheels: wheelModes[finite(entry[4], 0, wheelModes.length - 1)] ?? 'stop',
        ...(entry[8] && { together: true }),
        ...(typeof entry[8] === 'number' && { pace: finite(entry[8], 0.05, 1, 1) }),
        output: finite(entry[5], 0, 1, 1),
        program: typeof entry[6] === 'string' ? entry[6].slice(0, 40) : undefined,
        joints: last,
      },
    })
  }
  if (commands[0]?.step !== 0) return
  return {
    length: steps,
    log: commands,
    changes: (Array.isArray(changes) ? changes : []).flatMap((c): Change[] => {
      if (!Array.isArray(c)) return []
      const step = round(finite(c[0], 0, steps))
      if (typeof c[1] === 'number')
        return Number.isSafeInteger(c[1]) ? [{ step, remove: c[1] }] : []
      const add = placed(c[1])
      return add ? [{ step, add }] : []
    }),
  }
}

// Links ---------------------------------------------------------------------

const toText = (bytes: Uint8Array) => {
  let text = ''
  for (const b of bytes) text += String.fromCharCode(b)
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}
const fromText = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
const roomy = 20_000_000
// A short link can unpack to gigabytes. Stop reading before it does.
async function through(bytes: Uint8Array<ArrayBuffer>, stream: GenericTransformStream) {
  const reader = (
    new Blob([bytes]).stream().pipeThrough(stream) as ReadableStream<Uint8Array>
  ).getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > roomy) {
      await reader.cancel()
      throw new Error('That setup is too large to open.')
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    all.set(chunk, at)
    at += chunk.byteLength
  }
  return all
}
/** Longest fragment to put in a link. Chat apps cut off longer ones. */
export const longest = 7000
/** The part of a link after `#`. It never reaches a server. */
export async function toFragment(value: Described) {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  return 's=' + toText(await through(bytes, new CompressionStream('deflate-raw')))
}
export async function fromFragment(hash: string): Promise<unknown> {
  const text = new URLSearchParams(hash.replace(/^#/, '')).get('s')
  if (!text || text.length > 400_000) return
  const bytes = await through(fromText(text), new DecompressionStream('deflate-raw'))
  return JSON.parse(new TextDecoder().decode(bytes))
}
