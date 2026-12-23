// A setup as plain data, for a link, a file and the browser's own storage. It
// comes back from strangers, so everything is checked on the way in.
import { packBend, unpackBend, type Quat, type Vec3 } from '../../shared/physics/rigid'
import { drivenJoints } from '../../shared/robot'
import { places, type FieldId } from './fields'
import { readSpec } from './spec'
import { invent, parseDraft, seasonPieces, type Piece } from './pieces'
import { robots, type Robot } from './robots'
import type { Change, Command, Placed, Start } from './sim'

export type Run = { log: { step: number; command: Command }[]; changes: Change[]; length: number }
export type Setup = {
  robot: Robot
  piece: string
  place: FieldId
  invented: Piece[]
  start: Start
  pose: string
  run?: Run
}
const version = 1
const { min, max, round } = Math
const thin = (v: number) => round(v * 1e4) / 1e4

type Packed = [
  kind: string,
  position: Vec3,
  rotation: Quat,
  velocity?: Vec3 | 0,
  spin?: Vec3 | 0,
  bend?: number[],
]
const pack = ({ kind, position, rotation, velocity, spin, bend }: Placed): Packed => {
  const all: Packed = [
    kind,
    position.map(thin) as unknown as Vec3,
    // More digits, so that a flat piece stays flat.
    rotation.map((v) => round(v * 1e6) / 1e6) as unknown as Quat,
  ]
  if (velocity || spin || bend) all.push(velocity ? (velocity.map(thin) as unknown as Vec3) : 0)
  if (spin || bend) all.push(spin ? (spin.map(thin) as unknown as Vec3) : 0)
  if (bend) all.push([...packBend(bend)])
  return all
}

export function describe(setup: Setup) {
  const { robot, piece, place, invented, start, pose, run } = setup
  const used = new Set([
    piece,
    ...start.pieces.map((p) => p.kind),
    ...(run?.changes.flatMap((c) => (c.add ? [c.add.kind] : [])) ?? []),
  ])
  let joints: readonly number[] = []
  return {
    v: version,
    // A loaded robot travels as its description. Its mesh stays behind.
    robot: robot.loaded ? { ...robot.spec, mesh: undefined } : robot.id,
    piece,
    place,
    invented: invented.filter((p) => used.has(p.id)).map((p) => [p.id, p.draft] as const),
    pose,
    at: [start.robot.x, start.robot.z, start.robot.yaw].map(thin),
    joints: start.joints.map(thin),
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
          ['stop', 'in', 'out'].indexOf(c.wheels),
          c.output,
          c.program ?? 0,
          ...(moved ? [c.joints] : []),
        ]
      }),
      changes: run.changes.map((c) => [c.step, c.add ? pack(c.add) : (c.remove ?? 0)]),
    },
  }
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
  const n = Math.hypot(...q)
  return n > 0.1 ? (q.map((c) => c / n) as unknown as Quat) : [0, 0, 0, 1]
}

// Three numbers for each solid of a piece that bends, none past half a turn.
function bendOf(v: unknown, count: number) {
  if (!Array.isArray(v) || v.length !== count) return
  const bend = unpackBend(v.map((n) => finite(n, -32767, 32767)))
  for (let i = 0; i < count; i += 3) {
    const size = Math.hypot(bend[i], bend[i + 1], bend[i + 2])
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
  let robot: Robot | undefined
  if (typeof d.robot === 'string') {
    robot = robots.get(d.robot)
    if (!robot) return `This setup uses a robot this bench does not have: ${d.robot.slice(0, 40)}.`
  } else {
    const { spec, problems } = readSpec(d.robot)
    if (!spec) return `The robot in this setup cannot be used. ${problems[0]}.`
    robot = { id: `local-${spec.id}`, spec, from: 'Shared', look: 'shapes', loaded: true }
  }
  const place = String(d.place) as FieldId
  if (!Object.hasOwn(places, place)) return 'This setup uses a field this bench does not have.'
  const invented = (Array.isArray(d.invented) ? d.invented : []).slice(0, 12).flatMap((entry) => {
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
  const list = (v: unknown, most: number): unknown[] => (Array.isArray(v) ? v.slice(0, most) : [])
  const start: Start = {
    robot: { x: finite(at[0], -40, 40), z: finite(at[1], -40, 40), yaw: finite(at[2], -100, 100) },
    joints: joints(d.joints),
    pieces: list(d.pieces, 60).flatMap((p) => placed(p) ?? []),
  }
  const pose = typeof d.pose === 'string' && Object.hasOwn(spec.poses, d.pose) ? d.pose : ''
  return {
    robot,
    piece: kinds.has(String(d.piece)) ? String(d.piece) : 'note',
    place,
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
  const steps = round(finite(length, 0, 120 * 600))
  if (!steps || !Array.isArray(log) || log.length > 80_000) return
  let last: number[] | undefined
  let before = -1
  const commands: Run['log'] = []
  for (const entry of log) {
    if (!Array.isArray(entry)) return
    const step = round(finite(entry[0], 0, steps))
    if (step <= before) return
    before = step
    if (entry[7] || !last) last = joints(entry[7])
    commands.push({
      step,
      command: {
        vx: finite(entry[1], -8, 8),
        vz: finite(entry[2], -8, 8),
        omega: finite(entry[3], -15, 15),
        wheels: (['stop', 'in', 'out'] as const)[finite(entry[4], 0, 2)] ?? 'stop',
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
    changes: (Array.isArray(changes) ? changes.slice(0, 200) : []).flatMap((c): Change[] => {
      if (!Array.isArray(c)) return []
      const step = round(finite(c[0], 0, steps))
      if (typeof c[1] === 'number') return [{ step, remove: c[1] }]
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
