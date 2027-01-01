import { expect, test } from 'bun:test'
import { capture, Recording, interval } from '../src/2024/replay'
import { Game2024, skipTo } from './encoreSetup'

test('review keeps past scores, robot poses and choices independent of later frames', () => {
  const game = new Game2024({ seed: 51, homeDefense: 'adaptive', defense: 'random' })
  const record = () => capture(game, 'speaker', 1, '—')
  const tape = new Recording(record())
  game.step(interval)
  const first = record()
  tape.record(first)
  const poses = JSON.stringify([first.robot, first.peers, first.notes, first.insight])
  expect(first.insight.options.some((o) => o.chosen)).toBe(true)
  for (let i = 0; i < 90; i++) {
    game.step(interval)
    tape.record(record())
  }
  expect(tape.events.length).toBeGreaterThan(0)
  expect(tape.at(first.time)).toBe(first)
  expect(JSON.stringify([first.robot, first.peers, first.notes, first.insight])).toBe(poses)
  expect(tape.at(0).match.score).toBe(0)
  expect(tape.at(0).scout?.estimate).toBeUndefined()
  const event = tape.events[0]
  expect(tape.at(event.time - 1e-6).time).toBeLessThan(event.time)
  expect(tape.at(event.time).match.score).toBe(event.home)
  expect(tape.at(event.time).away?.match.score).toBe(event.away)
  expect(game.time).toBe(tape.head.time)
  expect(game.match.score).toBe(tape.head.match.score)
}, 120_000)

test('solo replay retains the real manual drive input outcome', () => {
  const game = new Game2024({ mode: 'manual', traffic: false })
  const tape = new Recording(capture(game, 'speaker', 1, '—'))
  game.step(0.5, { vx: 1, vz: 0 })
  tape.record(capture(game, 'pass', 1, '—'))
  expect(tape.at(0).robot.x).toBeLessThan(tape.head.robot.x)
  expect(tape.at(0).goal).toBe('speaker')
  expect(tape.head.goal).toBe('pass')
  expect(tape.head.robot.x).toBe(game.robot.x)
  expect(tape.head.insight.options).toEqual([])
  expect(tape.head.away).toBeUndefined()
})

test('a completed recording remains seekable across the automatic loop', () => {
  const game = new Game2024({ seed: 51, mode: 'manual', traffic: false })
  const first = new Recording(capture(game, 'speaker', 1, '—'))
  skipTo(game, 148.5)
  game.step(2)
  first.record(capture(game, 'speaker', 1, '—'))
  const next = game.nextMatch()
  const second = new Recording(capture(next, 'speaker', 2, 'Final'))
  expect(first.at(150).match.phase).toBe('done')
  expect(first.at(0).match.phase).toBe('auto')
  expect(first.at(0).lastResult).toBe('—')
  expect(second.head.match.phase).toBe('auto')
  expect(second.head.matchNumber).toBe(2)
  expect(second.head.time).toBe(0)
})

test('a sustained recovery is a single seekable play with its own saved motor data', () => {
  const game = new Game2024({ homeDefense: 'double' })
  const read = () => capture(game, 'speaker', 1, '—')
  const tape = new Recording(read())
  const passer = game.home.passers[1]
  passer.action = 'Back off · drive load'
  passer.player.load.torque = 3.75
  game.match.elapsed = 26
  tape.record(read())
  game.match.elapsed = 26.2
  passer.player.load.torque = 0
  tape.record(read())
  expect(tape.events.map((e) => e.label)).toEqual(['P2 backed off · drive load'])
  expect(tape.at(26).home.players[2].torque).toBe(3.75)
  expect(tape.head.home.players[2].torque).toBe(0)
})
