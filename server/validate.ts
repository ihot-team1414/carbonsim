import { gunzipSync, gzipSync } from 'node:zlib'
import { inNode, linkCount, values } from '../src/2023/gridPoints.js'
import { z } from 'zod'
import { cleanName } from '../shared/multiplayer/name.js'
import { openTape, storedTape, summarize, type Tape } from '../src/2023/team/recording.js'
import type { Frame, LostPiece, ScoredPiece } from '../src/2023/team/game.js'
import { decodeFrames, unpack, type WireFrame } from '../src/2023/team/wire.js'

// Only persist the public match schema. Never store a peer packet or an
// uninspected compressed stream. Bounds apply before and after decompression.
const n = z.number().min(-10000).max(10000)
const int = z.int().nonnegative()
const time = z.number().min(0).max(135)
const piece = z.enum(['cone', 'cube'])
const node = int.max(26)
const point = { x: n, z: n }
const contact = z.object({ time, strength: n, wall: z.boolean().optional() }).optional()
const body = {
  ...point,
  yaw: n,
  vx: n,
  vz: n,
  omega: n,
  half: n,
  mass: n,
  y: n.optional(),
  pitch: n.optional(),
  roll: n.optional(),
  held: piece.nullable(),
  mode: piece,
  task: z.enum(['ground', 'high', 'mid', 'hybrid', 'single', 'shelf', 'stow']),
  status: z.string().max(48),
  docking: z.string().max(48).optional(),
  alignment: z.string().max(100).optional(),
  limited: z.boolean(),
  placed: z.array(node).max(27),
  rollerAngle: n.optional(),
  collectedAt: time.optional(),
  scoredAt: time.optional(),
  linkedAt: time.optional(),
  stationHit: contact,
  scrape: contact,
  hit: contact,
  cubeHit: contact,
  onStation: z.boolean().optional(),
}
const oldRobot = z.object({ ...body, q: z.tuple([n, n, n, n, n]) })
const robot = z.object({
  ...body,
  design: z.string().regex(/^[a-z0-9]{1,16}$/),
  joints: z.array(n).min(1).max(8),
})
const call = z.object({
  id: node,
  piece,
  points: int.max(10),
  link: z.boolean(),
  pending: z.boolean(),
  arm: z.enum(['select', 'moving', 'ready']),
  blocked: z.boolean().optional(),
  alternative: z.boolean().optional(),
  objection: z.boolean().optional(),
  pickupId: node.optional(),
  pickup: z
    .object({
      ...point,
      piece,
      source: z.enum(['floor', 'single', 'double']),
      item: int.max(99999).optional(),
    })
    .optional(),
})
const shared = {
  time,
  tilts: z.array(n).length(2),
  scores: z.array(int.max(200)).length(2),
  floorCount: int.max(256).optional(),
  coach: z
    .array(
      z.object({
        board: z.array(piece.nullable()).length(27),
        calls: z.array(call.nullable()).length(3),
      }),
    )
    .length(2),
}
const oldFrame = z.object({
  ...shared,
  robots: z.array(oldRobot).length(6),
  pieces: z
    .array(
      z.object({
        ...point,
        piece,
        y: n,
        roll: n,
        yaw: n.optional(),
        orientation: z.tuple([n, n, n, n]).optional(),
      }),
    )
    .max(128),
})
// Kind, position, rotation and, while held, the robot.
const wirePiece = z.array(n).min(8).max(9)
const frame = z.object({
  ...shared,
  robots: z.array(robot).length(6),
  pieces: z.record(z.string().regex(/^\d{1,5}$/), wirePiece),
})
const person = z.object({
  id: int.max(1000000),
  name: z.string().max(64).transform(cleanName).pipe(z.string().min(1)),
})
const rosterList = z
  .array(
    z.object({
      time,
      teams: z.array(int.max(99999)).length(6),
      seats: z.array(person.nullable()).length(12),
    }),
  )
  .min(1)
  .max(512)
const oldPlay = z.object({
  robot: int.max(5),
  node,
  piece,
  points: int.max(10),
  release: time,
  time,
})
const item = int.max(99999)
const side = int.max(1)
const header = { id: z.uuid(), started: int, rosters: rosterList }
const oldSchema = z.object({
  version: z.literal(1),
  ...header,
  frames: z.array(oldFrame).min(2).max(2027),
  plays: z.array(oldPlay).max(54),
})
// A piece can be knocked off and scored again, so allow more plays than nodes.
const schema = z.object({
  version: z.literal(2),
  ...header,
  frames: z.array(z.unknown()).min(2).max(2027),
  plays: z.array(oldPlay.extend({ side, item })).max(512),
  losses: z.array(z.object({ side, node, item, time })).max(512),
})
const mostPieces = 200

/** Check a recording and return the bytes to publish. Every score has to follow
 *  from what the frames show. */
export function validate(data: Uint8Array) {
  if (data.byteLength > 3500000) throw Error('Replay too large')
  const json = JSON.parse(gunzipSync(data, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8'))
  if (json?.version === 1) {
    const old = oldSchema.parse(json)
    timeline(old.frames, old.rosters)
    scoresBeforeIds(old as unknown as OldTape)
    return publish(old, openTape(old))
  }
  const raw = schema.parse(json)
  // Expand first. The changes alone could hide anything between two frames.
  const wire = decodeFrames(raw.frames, mostPieces).map((f) => frame.parse(f) as WireFrame)
  timeline(wire, raw.rosters)
  follow(wire, raw.plays, raw.losses)
  const tape: Tape = { ...raw, frames: wire.map(unpack) }
  return publish(storedTape(tape), tape)
}
function publish(stored: unknown, tape: Tape) {
  const bytes = gzipSync(JSON.stringify(stored))
  if (bytes.length > 3500000) throw Error('Replay too large')
  return { bytes, result: summarize(tape) }
}

function timeline(frames: { time: number }[], rosters: { time: number }[]) {
  if (frames[0].time !== 0 || rosters[0].time !== 0 || frames.at(-1)!.time !== 135)
    throw Error('Incomplete match')
  for (const series of [frames, rosters]) {
    if (series.some((s, i) => i > 0 && s.time <= series[i - 1].time))
      throw Error('Invalid timeline')
  }
  if (frames.some((f, i) => i > 0 && f.time - frames[i - 1].time > 0.068))
    throw Error('Missing frame')
}
// Zero to three robots can dock. At the horn they all see the same tilt and
// earn either six each or ten each.
function checkStation(points: number, last: boolean) {
  if (points !== 0 && (!last || ![6, 10, 12, 18, 20, 30].includes(points)))
    throw Error('Invalid score')
}
const worth = (nodes: Iterable<number>) => {
  const occupied = new Set(nodes)
  let points = 5 * linkCount(occupied)
  for (const id of occupied) points += values[Math.floor(id / 9)]
  return points
}

/** Replay every play and loss, and look for the piece behind each point. */
function follow(
  frames: readonly WireFrame[],
  plays: readonly ScoredPiece[],
  losses: readonly LostPiece[],
) {
  for (const list of [plays, losses])
    if (list.some((e, i) => i > 0 && e.time < list[i - 1].time)) throw Error('Invalid timeline')
  const boards = [new Map<number, number>(), new Map<number, number>()]
  const kinds = new Map<number, string>()
  let j = 0,
    k = 0
  for (const frame of frames) {
    const { time } = frame
    while (plays[j]?.time <= time || losses[k]?.time <= time) {
      // A node empties before it fills again within the same tick.
      const loss = losses[k]
      if (loss && loss.time <= time && !(plays[j]?.time < loss.time)) {
        k++
        if (boards[loss.side].get(loss.node) !== loss.item) throw Error('Invalid loss')
        boards[loss.side].delete(loss.node)
        continue
      }
      const p = plays[j++]
      const board = boards[p.side]
      const cube = p.node % 3 === 1
      if (
        p.release >= p.time ||
        board.has(p.node) ||
        (p.node < 18 && cube !== (p.piece === 'cube')) ||
        boards.some((b) => [...b.values()].includes(p.item))
      )
        throw Error('Invalid play')
      const before = worth(board.keys())
      board.set(p.node, p.item)
      if (worth(board.keys()) - before !== p.points) throw Error('Invalid points')
      kinds.set(p.item, p.piece)
    }
    for (const [side, board] of boards.entries()) {
      const shown = frame.coach[side].board
      if (shown.some((piece, id) => piece !== (board.has(id) ? kinds.get(board.get(id)!) : null)))
        throw Error('Invalid board')
      for (const [id, item] of board) {
        const found = frame.pieces[item]
        const kind = kinds.get(item) as 'cone' | 'cube'
        if (
          !found ||
          found.length > 8 ||
          found[0] !== +(kind === 'cube') ||
          !inNode(side, id, kind, found.slice(1, 4), found.slice(4, 8))
        )
          throw Error('Invalid piece')
      }
      checkStation(frame.scores[side] - worth(board.keys()), frame === frames.at(-1))
    }
  }
  if (j < plays.length || k < losses.length) throw Error('Invalid timeline')
}

type OldTape = Pick<Tape, 'plays'> & { frames: Frame[] }
/** Version 1 has no IDs and nothing ever left a node. */
function scoresBeforeIds({ frames, plays }: OldTape) {
  const final = frames.at(-1)!
  const boards = [new Set<number>(), new Set<number>()]
  const earned = [0, 0]
  let j = 0
  for (const frame of frames) {
    while (j < plays.length && plays[j].time <= frame.time) {
      const p = plays[j++]
      const side = Math.floor(p.robot / 3),
        occupied = boards[side]
      if (
        p.release >= p.time ||
        occupied.has(p.node) ||
        final.coach[side].board[p.node] !== p.piece
      )
        throw Error('Invalid play')
      const before = linkCount(occupied)
      occupied.add(p.node)
      const points = values[Math.floor(p.node / 9)] + 5 * (linkCount(occupied) - before)
      if (points !== p.points) throw Error('Invalid points')
      earned[side] += points
    }
    for (const [side, score] of frame.scores.entries()) {
      const board = frame.coach[side].board
      if (
        board.some(
          (piece, index) =>
            piece !== (boards[side].has(index) ? final.coach[side].board[index] : null),
        )
      )
        throw Error('Invalid board')
      checkStation(score - earned[side], frame === final)
    }
  }
}
