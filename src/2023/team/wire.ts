// A match frame as it crosses the network and sits in a replay: rounded, pieces
// by ID, and after the first one only what changed. It imports nothing at run
// time, so the game server, the archive function and the tools can all use it.
import type { Frame, FramePiece, Robot } from './game'

/** Kind (0 cone, 1 cube), position, rotation, and the robot holding it. */
export type WirePiece = number[]
export type WireFrame = Omit<Frame, 'pieces'> & { pieces: Record<string, WirePiece> }

const round = (v: number, digits: number) => {
  const r = Math.round(v * digits) / digits
  return r === 0 ? 0 : r
}
// Tenths of a millimetre for a chassis. A piece is drawn from a millimetre and
// a hundredth of a degree.
const digits: Partial<Record<keyof Robot, number>> = {
  vx: 1e3,
  vz: 1e3,
  omega: 1e3,
  mass: 1e2,
  y: 1e3,
  pitch: 1e3,
  roll: 1e3,
  rollerAngle: 1e2,
}
function tidy(value: unknown, places: number): unknown {
  if (typeof value === 'number') return Number.isInteger(value) ? value : round(value, places)
  if (Array.isArray(value)) return value.map((v) => tidy(v, places))
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, v] of Object.entries(value)) if (v !== undefined) out[key] = tidy(v, places)
  return out
}
// The engine keeps a resting piece's arrays, so its packed form is kept too.
const packed = new WeakMap<object, { turn: unknown; by?: number; wire: WirePiece }>()
function packPiece({ piece, at, turn, by }: FramePiece): WirePiece {
  const known = packed.get(at)
  if (known && known.turn === turn && known.by === by) return known.wire
  const wire = [
    +(piece === 'cube'),
    ...at.map((v) => round(v, 1e3)),
    ...turn.map((v) => round(v, 1e4)),
  ]
  if (by !== undefined) wire.push(by)
  packed.set(at, { turn, by, wire })
  return wire
}
export function pack({ robots, pieces, time, ...rest }: Frame): WireFrame {
  return {
    ...(tidy(rest, 1e4) as Omit<Frame, 'robots' | 'pieces' | 'time'>),
    time: round(time, 1e5),
    robots: robots.map((b) => {
      const out: Record<string, unknown> = {}
      for (const [key, v] of Object.entries(b))
        if (v !== undefined) out[key] = tidy(v, digits[key as keyof Robot] ?? 1e4)
      return out as Robot
    }),
    pieces: Object.fromEntries(pieces.map((p) => [p.id, packPiece(p)])),
  }
}
const opened = new WeakMap<WirePiece, FramePiece>()
export function unpack({ pieces, ...rest }: WireFrame): Frame {
  return {
    ...rest,
    pieces: Object.entries(pieces).map(([id, wire]) => {
      let piece = opened.get(wire)
      if (!piece) {
        const [kind, x, y, z, a, b, c, w, by] = wire
        piece = {
          id: Number(id),
          piece: kind ? 'cube' : 'cone',
          at: [x, y, z],
          turn: [a, b, c, w],
          by,
        }
        opened.set(wire, piece)
      }
      return piece
    }),
  }
}

// Differences ---------------------------------------------------------------
// A patch follows the shape of the data. Plain values and lists of plain values
// stand for themselves. In an object, '-' lists what is gone. '=' replaces a
// part as a whole, and '~' patches some entries of a list.

type Tree = Record<string, unknown>
const isTree = (v: unknown): v is Tree => !!v && typeof v === 'object' && !Array.isArray(v)
const plain = (list: unknown[]) => list.every((v) => v === null || typeof v !== 'object')

/** What turns `a` into `b`, or undefined if they are the same. */
export function diff(a: unknown, b: unknown): unknown {
  if (a === b) return
  if (Array.isArray(b)) {
    if (Array.isArray(a) && a.length === b.length) {
      if (plain(b)) return a.every((v, i) => v === b[i]) ? undefined : b
      const some: Tree = {}
      let any = false
      b.forEach((v, i) => {
        const change = diff(a[i], v)
        if (change === undefined) return
        some[i] = change
        any = true
      })
      return any ? { '~': some } : undefined
    }
    return plain(b) ? b : { '=': b }
  }
  if (!isTree(b)) return b
  if (!isTree(a)) return { '=': b }
  const out: Tree = {}
  let any = false
  for (const key of Object.keys(b)) {
    if (b[key] === undefined) continue
    const change = diff(a[key], b[key])
    if (change === undefined) continue
    out[key] = change
    any = true
  }
  const gone = Object.keys(a).filter((key) => a[key] !== undefined && b[key] === undefined)
  if (gone.length) out['-'] = gone
  return any || gone.length ? out : undefined
}

const unsafe = new Set(['__proto__', 'constructor', 'prototype'])
/** Apply a patch. Parts that did not change stay the same objects. */
export function patch(a: unknown, change: unknown): unknown {
  if (change === undefined) return a
  if (!isTree(change)) return change
  if ('=' in change) return change['=']
  if ('~' in change) {
    if (!Array.isArray(a) || !isTree(change['~'])) throw Error('Bad patch')
    const list = a.slice()
    for (const [i, v] of Object.entries(change['~'])) {
      if (!(Number(i) < list.length)) throw Error('Bad patch')
      list[Number(i)] = patch(a[Number(i)], v)
    }
    return list
  }
  if (!isTree(a)) throw Error('Bad patch')
  const out: Tree = { ...a }
  if (Array.isArray(change['-'])) for (const key of change['-']) delete out[String(key)]
  for (const [key, v] of Object.entries(change)) {
    if (unsafe.has(key)) throw Error('Bad patch')
    if (key !== '-') out[key] = patch(a[key], v)
  }
  return out
}

export type Packet = {
  /** Counts updates, so a gap shows. */
  n?: number
  full?: unknown
  changes?: unknown
}
/** Rebuilds updates from what the server sends: everything once, then changes.
 *  Any other message gives undefined. If an update went missing, nothing can be
 *  rebuilt until the next full one, so `ask` for that. */
export function reader<T>(ask?: () => void) {
  let last: T | undefined
  let seen = 0
  return (packet: Packet): T | undefined => {
    const { n = 0, full, changes } = packet
    if (full) {
      seen = n
      return (last = full as T)
    }
    if (!changes || last === undefined) return
    if (n === seen + 1) {
      seen = n
      return (last = patch(last, changes) as T)
    }
    last = undefined
    ask?.()
  }
}

/** Frames of a replay, one full and then changes only. */
export function* encodeFrames(frames: Iterable<Frame>) {
  let last: WireFrame | undefined
  for (const frame of frames) {
    const next = pack(frame)
    yield last ? (diff(last, next) ?? {}) : next
    last = next
  }
}
export function decodeFrames(list: readonly unknown[], most = Infinity) {
  let last: unknown
  return list.map((entry, i) => {
    last = i ? patch(last, entry) : entry
    const frame = last as WireFrame
    if (!isTree(frame) || !isTree(frame.pieces) || Object.keys(frame.pieces).length > most)
      throw Error('Bad frame')
    return frame
  })
}
