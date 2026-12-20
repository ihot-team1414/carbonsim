import { gunzipSync, gzipSync } from 'node:zlib'
import { linkCount, values } from '../src/2023/gridPoints.js'
import { z } from 'zod'
import { cleanName } from '../shared/multiplayer/name.js'
import { summarize, type Tape } from '../src/2023/team/recording.js'

// Only persist the public match schema. Never store a peer packet or an
// uninspected compressed stream. Bounds apply before and after decompression.
const n = z.number().min(-10000).max(10000)
const int = z.int().nonnegative()
const time = z.number().min(0).max(135)
const piece = z.enum(['cone', 'cube'])
const node = int.max(26)
const point = { x: n, z: n }
const contact = z.object({ time, strength: n, wall: z.boolean().optional() }).optional()
const robot = z.object({
  ...point,
  yaw: n,
  vx: n,
  vz: n,
  omega: n,
  half: n,
  mass: n,
  q: z.tuple([n, n, n, n, n]),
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
  pickup: z.object({ ...point, piece, source: z.enum(['floor', 'single', 'double']) }).optional(),
})
const frame = z.object({
  time,
  robots: z.array(robot).length(6),
  tilts: z.array(n).length(2),
  scores: z.array(int.max(200)).length(2),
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
  floorCount: int.max(128).optional(),
  coach: z
    .array(
      z.object({
        board: z.array(piece.nullable()).length(27),
        calls: z.array(call.nullable()).length(3),
      }),
    )
    .length(2),
})
const person = z.object({
  id: int.max(1000000),
  name: z.string().max(64).transform(cleanName).pipe(z.string().min(1)),
})
const schema = z.object({
  version: z.literal(1),
  id: z.uuid(),
  started: int,
  frames: z.array(frame).min(2).max(2027),
  rosters: z
    .array(
      z.object({
        time,
        teams: z.array(int.max(99999)).length(6),
        seats: z.array(person.nullable()).length(12),
      }),
    )
    .min(1)
    .max(512),
  plays: z
    .array(z.object({ robot: int.max(5), node, piece, points: int.max(10), release: time, time }))
    .max(54),
})

export function validate(data: Uint8Array) {
  if (data.byteLength > 3500000) throw Error('Replay too large')
  const json = JSON.parse(gunzipSync(data, { maxOutputLength: 32 * 1024 * 1024 }).toString('utf8'))
  const tape: Tape = schema.parse(json)
  const { frames, rosters, plays } = tape
  if (frames[0].time !== 0 || rosters[0].time !== 0 || frames.at(-1)!.time !== 135)
    throw Error('Incomplete match')
  for (const series of [frames, rosters]) {
    if (series.some((s, i) => i > 0 && s.time <= series[i - 1].time))
      throw Error('Invalid timeline')
  }
  if (frames.some((f, i) => i > 0 && f.time - frames[i - 1].time > 0.068))
    throw Error('Missing frame')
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
      // Zero to three robots can dock. At the horn they all see the
      // same tilt and earn either six each or ten each.
      const station = score - earned[side]
      if (station !== 0 && (frame !== final || ![6, 10, 12, 18, 20, 30].includes(station)))
        throw Error('Invalid score')
    }
  }
  const bytes = gzipSync(JSON.stringify(tape))
  if (bytes.length > 3500000) throw Error('Replay too large')
  return { bytes, result: summarize(tape) }
}
