import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { decodeAssembly } from '../shared/view/assembly'
import { STEP_SECONDS } from '../shared/sim'
import { Game2024 } from '../src/2024/game'
import { Match2024, MATCH_SECONDS } from '../src/2024/rules'
import { AMPS, NOTE_RADIUS, SPEAKERS, sides, X } from '../src/2024/field'
import { robot2024 as cad } from '../src/2024/calibration'
import {
  floorNote,
  loose,
  release,
  separateNotes,
  solveShot,
  stagingSpots,
} from '../src/2024/notes'

const robot = { x: 1.4, z: 2.67, half: cad.halfWidth, yaw: 0 }
test('Auto and teleop have distinct credits. Charge persists until explicitly spent or the horn', () => {
  const m = new Match2024()
  expect(m.scoreNote('speaker')).toBe(5)
  expect(m.scoreNote('amp')).toBe(2)
  expect(m.amplify()).toBeFalse()
  m.tick(15, { ...robot, x: 3 })
  expect(m.left).toBeTrue()
  expect(m.scoreNote('speaker')).toBe(5)
  m.tick(0.1, robot)
  expect(m.scoreNote('amp')).toBe(1)
  m.tick(25, robot)
  expect(m.charge).toBe(2)
  expect(m.scoreNote('speaker')).toBe(2)
  expect(m.amplify()).toBeTrue()
  expect(m.amplify()).toBeFalse()
  m.scoreNote('amp')
  expect(m.charge).toBe(0)
  for (let i = 0; i < 4; i++) {
    m.tick(1, robot)
    expect(m.scoreNote('speaker')).toBe(5)
  }
  expect(m.amplified).toBeFalse()
  expect(m.lastWindow?.shots).toEqual([1, 2, 3, 4])
  expect(m.scoreNote('speaker')).toBe(2)
  m.scoreNote('amp')
  m.scoreNote('amp')
  m.amplify()
  m.tick(9.99, robot)
  expect(m.scoreNote('speaker')).toBe(5)
  m.tick(0.01, robot)
  expect(m.scoreNote('speaker')).toBe(2)
  m.tick(140, robot)
  expect(m.phase).toBe('done')
  expect(m.scoreNote('amp')).toBe(0)
})

test('both alliances use the real sector axis, the Note must clear the aperture', () => {
  for (const side of sides) {
    const g = new Game2024({ side, mode: 'manual', traffic: false })
    const b = g.robot
    for (const goal of ['amp', 'speaker'] as const) {
      const p = goal === 'amp' ? AMPS[side] : SPEAKERS[side]
      b.x = goal === 'amp' ? p.x : X(side, 2.3)
      b.z = goal === 'amp' ? 0.605 : p.z
      const sol = solveShot(b, side, goal)
      expect(sol.reachable).toBeTrue()
      if (goal === 'amp') expect(sol.pitch).toBeGreaterThan(Math.PI / 2)
      b.yaw = sol.yaw
      const n = floorNote(0, b)
      release(n, b, sol.pitch, sol.speed)
      const [x, y] = cad.shooterPivot
      const px = b.x + x * Math.cos(b.yaw),
        pz = b.z + x * Math.sin(b.yaw)
      expect(Math.hypot(n.x - px, n.z - pz, n.y - y)).toBeCloseTo(
        Math.hypot(x - cad.exit[0], y - cad.exit[1]),
        9,
      )
      const missed = { ...n }
      if (goal === 'amp') missed.x += 0.2
      else missed.z += 0.46
      let score, miss
      for (let i = 0; i < 100; i++) {
        score ??= loose(n, side, [], STEP_SECONDS)
        miss ??= loose(missed, side, [], STEP_SECONDS)
      }
      expect(score).toBe(goal)
      expect(miss).toBeUndefined()
    }
  }
})

test('a pass traverses the field, settles on carpet and can displace another Note', () => {
  const g = new Game2024({ traffic: false, mode: 'manual' })
  Object.assign(g.robot, { x: 9.4, z: 6.24 })
  const target = stagingSpots(g.side)[0]
  const sol = solveShot(g.robot, g.side, 'pass', target)
  const n = floorNote(100, g.robot)
  g.robot.yaw = sol.yaw
  release(n, g.robot, sol.pitch, sol.speed)
  for (let i = 0; i < 540; i++) expect(loose(n, g.side, [], STEP_SECONDS)).toBeUndefined()
  expect(n.state).toBe('floor')
  expect(Math.hypot(n.x - target.x, n.z - target.z)).toBeLessThan(0.12)
  const other = floorNote(101, target)
  separateNotes([n, other])
  expect(Math.hypot(n.x - other.x, n.z - other.z)).toBeCloseTo(2 * NOTE_RADIUS, 6)
})

test('live drive fires the preload, or launches a pass with no automatic points', () => {
  const shot = new Game2024({ traffic: false, mode: 'manual' })
  shot.step(1.4, { aim: true, shoot: true })
  expect(shot.match.counts.autoSpeaker).toBe(1)
  const g = new Game2024({ traffic: false, mode: 'manual' })
  Object.assign(g.robot, { x: 9.4, z: 6.24 })
  g.step(4, { target: 'pass', aim: true, shoot: true })
  expect(g.passes).toBe(1)
  expect(g.credits).toHaveLength(0)
  expect(g.held).toBeUndefined()
  expect(g.notes[11].state).toBe('floor')
})

test('manual timing banks a pair and the human can start the boost during Auto cycle', () => {
  const g = new Game2024({ traffic: true, seed: 1414 })
  g.autoAmplify = false
  g.step(44)
  expect(g.match.charge).toBe(2)
  expect(g.match.windows).toHaveLength(0)
  expect(g.held?.state).toBe('held')
  g.step(0.1, { amplify: true })
  expect(g.match.amplified).toBeTrue()
  g.step(10)
  expect(g.match.amplified).toBeFalse()
  expect(g.match.counts.amplified).toBeGreaterThanOrEqual(2)
}, 15000)

test('two passers supply the scorer. Frame partitioning preserves results and both sides finish', () => {
  const run = (side: 'blue' | 'red', step: number) => {
    const g = new Game2024({ traffic: true, side, seed: 23 })
    expect(g.peers).toHaveLength(5)
    for (let t = 0; t < MATCH_SECONDS; t += step) g.step(step)
    expect(g.time).toBe(150)
    expect(g.supplyPasses).toBeGreaterThan(12)
    expect(g.passes).toBe(0)
    expect(g.match.windows.some((w) => w.shots.length === 4)).toBeTrue()
    expect(g.match.windows.every((w) => w.shots.every((t) => t < 10))).toBeTrue()
    expect(g.match.counts.amplified).toBeGreaterThan(6)
    expect(g.match.endgame).toBe('climb')
    expect(g.match.score).toBeGreaterThan(40)
    expect(g.notes.filter((n) => n.state === 'scored')).toHaveLength(g.credits.length)
    return [g.credits, g.match.windows, g.robot, g.match.score]
  }
  expect(run('blue', 0.25)).toEqual(run('blue', 150))
  run('red', 3)
}, 30000)

test('solo Auto builds a cache through its own passes', () => {
  const g = new Game2024({ traffic: false, seed: 1414 })
  g.step(MATCH_SECONDS)
  expect(g.supplyPasses).toBe(0)
  expect(g.passes).toBeGreaterThanOrEqual(3)
  expect(g.match.counts.amplified).toBeGreaterThanOrEqual(3)
}, 10000)

test('the portable mesh retains the separate moving bodies and both deck surfaces', () => {
  const bytes = gunzipSync(readFileSync(new URL('../public/2024/robot.bin', import.meta.url)))
  const parts = Array.from(decodeAssembly(Uint8Array.from(bytes).buffer))
  const ids = new Set(parts.map((p) => p.body))
  for (const key of [
    'base',
    'shooter',
    'pinions',
    'hook',
    'roller',
    'fly0',
    'fly1',
    'fly2',
    'fly3',
  ])
    expect(ids.has(key)).toBeTrue()
  for (const name of ['deck', 'rear']) expect(parts.some((p) => p.surface === name)).toBeTrue()
  const count = parts.reduce((n, p) => n + p.geometry.index!.count / 3, 0)
  expect(count).toBeLessThan(600000)
  expect(count).toBeGreaterThan(100000)
})

test('a crossing before the horn survives a physics step ending at the horn', () => {
  const m = new Match2024()
  m.tick(MATCH_SECONDS - 9, robot)
  m.scoreNote('amp')
  m.scoreNote('amp')
  m.amplify()
  m.tick(9, robot)
  expect(m.scoreNote('speaker', MATCH_SECONDS - 0.002)).toBe(5)
  expect(m.scoreNote('speaker')).toBe(0)
})
