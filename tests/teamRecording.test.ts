import { expect, test } from 'bun:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { openTape, Recorder, snapshotAt, storedTape, summarize } from '../src/2023/team/recording'
import { nodeRegion, regions } from '../src/2023/pieces/field'
import { nodeSpace } from '../src/2023/gridPoints'
import { diff, pack, patch, reader, unpack } from '../src/2023/team/wire'
import { carbonGame } from './teamSetup'
import { Session } from '../src/2023/team/session'
import { idle } from '../src/2023/team/controls'
import { compressReplay } from '../server/replay'
import { validate } from '../server/validate'
import matches from '../api/matches'

test('ownership at release survives a same-tick driver change, rename and disconnect', () => {
  const s = new Session()
  s.receive(0, { name: 'One' }, 0)
  s.receive(1, { name: 'Two' }, 0)
  s.receive(2, { name: 'One' }, 0)
  s.receive(3, { name: 'Spectator' }, 0)
  s.receive(0, { seat: 0 }, 0)
  s.receive(1, { seat: 1 }, 0)
  const recorder = new Recorder(s.snapshot())
  const robot = s.game.robots[0]
  const first = robot.x
  s.game.time = 1
  robot.x += 2
  robot.vx = 2
  recorder.capture(s.snapshot().frame)
  s.disconnect(0)
  recorder.roster(s.snapshot())
  s.receive(2, { seat: 0 }, 0)
  recorder.roster(s.snapshot())
  s.game.time = 2
  robot.x += 1
  robot.vx = 1
  recorder.capture(s.snapshot().frame)
  s.receive(2, { name: 'New' }, 0)
  recorder.roster(s.snapshot())
  s.game.time = 3
  const play = { robot: 0, side: 0, points: 5 }
  const tape = recorder.finish(
    s.snapshot().frame,
    [
      { ...play, piece: 'cone', item: 9, node: 0, release: 1, time: 1.1 },
      { ...play, piece: 'cube', item: 10, node: 1, release: 2.1, time: 2.2 },
      // Knocked off again, so nobody gets credit for it.
      { ...play, piece: 'cube', item: 11, node: 4, release: 2.1, time: 2.3 },
    ],
    [{ side: 0, node: 4, item: 11, time: 2.6 }],
  )
  expect(JSON.stringify(tape)).not.toContain('Spectator')
  expect(snapshotAt(tape, 0.999).frame.robots[0].x).toBeCloseTo(first, 3)
  expect(snapshotAt(tape, 0).owners.slice(0, 2)).toEqual([0, 1])
  expect(snapshotAt(tape, 1).owners.slice(0, 2)).toEqual([2, 1])
  expect(snapshotAt(tape, 2).players?.[2]).toEqual('New')
  expect(
    summarize(tape).stints.map((s) => [s.person.name, s.person.id, s.pieces, s.points, s.meters]),
  ).toEqual([
    ['One', 0, 1, 5, 2],
    ['Two', 1, 2, 10, 3],
    ['One', 2, 0, 0, 1],
    ['New', 2, 1, 5, 0],
  ])
})

test('host telemetry survives frame skips and pause, validates and scrubs without replaying controls', async () => {
  const host = new Session()
  host.receive(0, { seat: 2 }, 0)
  host.receive(0, { name: 'Driver' }, 0)
  host.running = true
  const recorder = new Recorder(host.snapshot())
  host.record = recorder.capture
  for (let j = 0; j < 600 && host.running; j++) {
    const input = idle()
    if (j === 8) {
      host.running = false
      host.advance(5000, 1)
      expect(recorder.tape.frames.length).toBe(31)
      host.running = true
    }
    if (j > 40 && j < 85) input.drive.forward = 1
    host.receive(0, input, j * 250)
    host.advance(j * 250, 0.25)
  }
  const tape = recorder.finish(host.snapshot().frame, host.game.plays, host.game.losses)
  expect(tape.frames.length).toBe(2026)
  const raw = { ...tape, invite: 'private-room', buttons: [1] }
  const checked = validate(await compressReplay(raw))
  const stored = () => JSON.parse(gunzipSync(checked.bytes).toString())
  const saved = openTape(stored())
  expect(stored().invite).toBeUndefined()
  expect(stored().buttons).toBeUndefined()
  expect(checked.result.stints[0].meters).toBeGreaterThan(5)
  expect(checked.result.stints[0].peak).toBeGreaterThan(1)
  expect(snapshotAt(saved, 135).frame.scores).toEqual(host.snapshot().frame.scores)
  const prior = snapshotAt(saved, 5).frame
  expect(prior.time).toBeCloseTo(5, 1)
  expect(prior.robots[0].x).toBe(snapshotAt(tape, 5).frame.robots[0].x)
  host.reset()
  expect(host.matchId).not.toEqual(saved.id)
  expect(host.record).toBeUndefined()
  expect(snapshotAt(saved, 0).frame.scores).toEqual([0, 0])
  // Whatever somebody changes has to disagree with something else.
  type Stored = ReturnType<typeof stored>
  const tampered = (change: (tape: Stored) => void) => {
    const copy = stored()
    change(copy)
    return () => validate(gzipSync(JSON.stringify(copy)))
  }
  expect(tape.plays.length).toBeGreaterThan(0)
  expect(tampered(() => {})).not.toThrow()
  expect(tampered((t) => (t.plays[0].points += 1))).toThrow('Invalid points')
  expect(tampered((t) => (t.plays[0].node = (t.plays[0].node + 9) % 27))).toThrow()
  expect(tampered((t) => t.plays.pop())).toThrow()
  expect(tampered((t) => t.plays.push({ ...t.plays[0], time: 135, item: 999 }))).toThrow()
  expect(tampered((t) => t.losses.push({ side: 0, node: 0, item: 1, time: 120 }))).toThrow()
  expect(tampered((t) => (t.frames[0].scores = [40, 0]))).toThrow('Invalid score')
  // The piece has to lie in the node it counts for.
  expect(tampered((t) => (t.frames[0].pieces[t.plays[0].item][1] += 0))).not.toThrow()
  expect(
    tampered((t) => {
      const last = t.frames.at(-1)
      last.pieces = { ...last.pieces, [t.plays[0].item]: [1, 0, 0, 0, 0, 0, 0, 1] }
    }),
  ).toThrow('Invalid piece')
  expect(tampered((t) => t.frames.splice(10, 1))).toThrow('Missing frame')
  expect(tampered((t) => (t.frames[5] = { robots: { '~': { 9: 1 } } }))).toThrow()
  expect(tampered((t) => (t.version = 3))).toThrow()
}, 240000)

test('the node volumes of the validator are the regions of the field', () => {
  for (const [side, name] of (['blue', 'red'] as const).entries())
    for (let id = 0; id < 27; id++) {
      const { volume } = regions.find((r) => r.id === nodeRegion(name, id))!
      const space = nodeSpace(side, id)
      space.at.forEach((v, k) => expect(v).toBeCloseTo(volume.at![k], 3))
      if (volume.shape.type !== 'box') throw Error('Nodes are boxes')
      volume.shape.half.forEach((v, k) => expect(space.half[k]).toBeCloseTo(v, 3))
    }
})

test('changes rebuild every update exactly, and cost far less than the whole', () => {
  const game = carbonGame()
  let seen: unknown, last: unknown
  let whole = 0,
    changes = 0
  for (let k = 0; k < 900; k++) {
    game.step(1 / 60, [])
    if (k % 2) continue
    const next = pack(game.frame())
    const change = JSON.parse(JSON.stringify(last ? (diff(last, next) ?? {}) : next))
    seen = last ? patch(seen, change) : change
    expect(seen).toEqual(JSON.parse(JSON.stringify(next)))
    whole += JSON.stringify(next).length
    changes += JSON.stringify(change).length
    last = next
  }
  expect(changes).toBeLessThan(0.35 * whole)
  const frame = unpack(seen as Parameters<typeof unpack>[0])
  expect(frame.pieces.map((p) => p.id)).toEqual(game.world.pieces.map((p) => p.id))
  expect(() => patch({}, JSON.parse('{"__proto__":{"a":1}}'))).toThrow()
}, 90000)

test('a client that misses an update asks for everything and carries on', () => {
  let asked = 0
  const read = reader<{ a: number; b: number[] }>(() => asked++)
  expect(read({ n: 4, changes: { a: 2 } })).toBeUndefined()
  expect(read({ n: 5, full: { a: 1, b: [1, 2] } })).toEqual({ a: 1, b: [1, 2] })
  expect(read({ n: 6, changes: { a: 2 } })).toEqual({ a: 2, b: [1, 2] })
  expect(read({ n: 8, changes: { a: 9 } })).toBeUndefined()
  expect(asked).toBe(1)
  // Nothing half built is ever shown.
  expect(read({ n: 9, changes: { b: [3, 4] } })).toBeUndefined()
  expect(read({ n: 10, full: { a: 3, b: [] } })).toEqual({ a: 3, b: [] })
  expect(asked).toBe(1)
})

test('recordings of version 1 still open, validate and play', () => {
  const robot = {
    x: 0,
    z: 0,
    yaw: 0,
    vx: 0,
    vz: 0,
    omega: 0,
    half: 0.45,
    mass: 52,
    q: [106, -157, 142.5, 0, 0],
    held: 'cone',
    mode: 'cone',
    task: 'stow',
    status: 'Stowed',
    limited: false,
    placed: [],
  }
  const frames = Array.from({ length: 2026 }, (_, k) => {
    const time = Math.min(135, k / 15)
    const board = Array(27).fill(null)
    if (time >= 10) board[5] = 'cone'
    return {
      time,
      robots: Array.from({ length: 6 }, () => ({ ...robot, x: time / 100 })),
      tilts: [0, 0],
      scores: [time >= 10 ? 5 : 0, 0],
      floorCount: 1,
      pieces: [{ piece: 'cube', x: 1, y: 0, z: 2, roll: 0, yaw: 0.2, orientation: [0, 0, 0, 1] }],
      coach: [
        { board, calls: [null, null, null] },
        { board: Array(27).fill(null), calls: [null, null, null] },
      ],
    }
  })
  const old = {
    version: 1,
    id: crypto.randomUUID(),
    started: 1,
    rosters: [{ time: 0, teams: [1414, 973, 4607, 5419, 3655, 6672], seats: Array(12).fill(null) }],
    frames,
    plays: [{ robot: 0, node: 5, piece: 'cone', points: 5, release: 9, time: 9.98 }],
  }
  const { bytes, result } = validate(gzipSync(JSON.stringify(old)))
  expect(result.scores).toEqual([5, 0])
  const tape = openTape(JSON.parse(gunzipSync(bytes).toString()))
  const { frame } = snapshotAt(tape, 60)
  expect(frame.old).toEqual(frames[0].pieces as never)
  expect(frame.pieces).toEqual([])
  expect(frame.robots[0].q).toEqual([106, -157, 142.5, 0, 0])
  expect(frame.coach[0].board[5]).toBe('cone')
  expect(summarize(tape).duration).toBe(135)
  old.plays[0].points = 3
  expect(() => validate(gzipSync(JSON.stringify(old)))).toThrow('Invalid points')
}, 90000)

test('archive rejects foreign origins, incomplete recordings and unrelated blob keys before storage', async () => {
  const url = 'https://example.com/api/matches'
  const post = (origin: string, body: Buffer) =>
    matches.fetch(
      new Request(url, {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/octet-stream',
          'content-length': String(body.length),
        },
        body,
      }),
    )
  expect((await post('https://elsewhere.example', gzipSync('{}'))).status).toBe(403)
  expect((await post('https://example.com', gzipSync('{}'))).status).toBe(422)
  expect((await matches.fetch(new Request(url + '?id=path/to/unrelated'))).status).toBe(400)
  expect((await matches.fetch(new Request(url, { method: 'DELETE' }))).status).toBe(405)
})
