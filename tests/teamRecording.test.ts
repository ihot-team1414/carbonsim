import { expect, test } from 'bun:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { Recorder, snapshotAt, summarize } from '../src/2023/team/recording'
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
  const tape = recorder.finish(s.snapshot().frame, [
    { robot: 0, piece: 'cone', node: 0, release: 1, time: 1.1, points: 5 },
    { robot: 0, piece: 'cube', node: 1, release: 2.1, time: 2.2, points: 5 },
  ])
  expect(JSON.stringify(tape)).not.toContain('Spectator')
  expect(snapshotAt(tape, 0.999).frame.robots[0].x).toBe(first)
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
  const tape = recorder.finish(host.snapshot().frame, host.game.plays)
  expect(tape.frames.length).toBe(2026)
  const raw = { ...tape, invite: 'private-room', buttons: [1] }
  const checked = validate(await compressReplay(raw))
  const saved = JSON.parse(gunzipSync(checked.bytes).toString())
  expect(saved.invite).toBeUndefined()
  expect(saved.buttons).toBeUndefined()
  expect(checked.result.stints[0].meters).toBeGreaterThan(5)
  expect(checked.result.stints[0].peak).toBeGreaterThan(1)
  expect(checked.result.stints[0].points).toBe(5)
  expect(snapshotAt(saved, 135).frame.scores).toEqual(host.snapshot().frame.scores)
  const prior = snapshotAt(saved, 5).frame
  expect(prior.time).toBeCloseTo(5, 1)
  expect(prior.robots[0].x).toBe(snapshotAt(tape, 5).frame.robots[0].x)
  host.reset()
  expect(host.matchId).not.toEqual(saved.id)
  expect(host.record).toBeUndefined()
  expect(snapshotAt(saved, 0).frame.scores).toEqual([0, 0])
  saved.plays[0].points = 0
  expect(() => validate(gzipSync(JSON.stringify(saved)))).toThrow('Invalid points')
  saved.frames.splice(10, 1)
  expect(() => validate(gzipSync(JSON.stringify(saved)))).toThrow('Missing frame')
}, 30000)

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
