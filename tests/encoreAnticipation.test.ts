import { test, expect } from 'bun:test'
import { STEP_SECONDS } from '../shared/sim'
import { robot2024 } from '../src/2024/calibration'
import { X, sides, NOTE_RADIUS } from '../src/2024/field'
import { FlightCamera } from '../src/2024/flights'
import { Game2024 } from '../src/2024/game'
import { floorNote, loose, solveShot, release } from '../src/2024/notes'
import { SupplyDefense } from '../src/2024/press'

test('two delayed 3D centers predict the playable bounce and slide on both colors', () => {
  for (const side of sides) {
    const eye = { x: X(side, 3), z: 1.6 }
    const n = floorNote(18, { x: X(side, 7.2), z: 2 })
    Object.assign(n, { state: 'flight', vx: side === 'blue' ? -4 : 4, vy: 2, vz: -0.45, y: 1.55 })
    const camera = new FlightCamera()
    camera.record(0, eye, [n])
    for (let k = 0; k < 9; k++) loose(n, side, [], STEP_SECONDS)
    camera.record(0.05, eye, [{ ...n, vx: 99, vy: -55, vz: 17 }])
    expect(camera.snapshot(0.129)).toHaveLength(0)
    const [p] = camera.snapshot(0.13)
    expect(p.id).toBe(n.id)
    expect(p.at).toBeGreaterThan(0.6)
    let at = 0.05
    while (at < 1.8 && n.state === 'flight') {
      loose(n, side, [], STEP_SECONDS)
      at += STEP_SECONDS
    }
    expect(n.state).toBe('floor')
    expect(Math.abs(at - p.at)).toBeLessThan(0.015)
    for (let i = 0; i < 180; i++) loose(n, side, [], STEP_SECONDS)
    expect(Math.hypot(n.x - p.x, n.z - p.z)).toBeLessThan(0.04)
    camera.record(0.1, eye, [])
    expect(camera.snapshot(0.179)).toEqual([p])
    expect(camera.snapshot(0.18)).toEqual([])
    expect(camera.snapshot(1)).toEqual([])
  }
})

test('a missing exposure or a fast shot cannot invent a landing', () => {
  const n = floorNote(6, { x: 13, z: 2 })
  n.y = 1.4
  n.state = 'flight'
  const eye = { x: 4, z: 2 }
  const camera = new FlightCamera()
  camera.record(0, eye, [n])
  n.x = 6
  camera.record(0.05, eye, [n])
  expect(camera.snapshot(0.13)).toEqual([])
  n.x = 5.1
  camera.record(0.1, eye, [n])
  expect(camera.snapshot(0.18)).toEqual([])
  camera.record(0.15, eye, [])
  n.x = 4.8
  camera.record(0.2, eye, [n])
  expect(camera.snapshot(0.28)).toEqual([])
})

test('lone supplier coverage follows the loaded inside cut, recovers under load and rejects a stale read', () => {
  for (const side of sides) {
    const p = new Game2024({ side }).home.lead
    Object.assign(p.body, { x: X(side, 6.9), z: 4.2 })
    p.held = undefined
    const guard = new SupplyDefense(0, 0, true)
    const runner = { x: X(side, 6.35), z: 4.2 }
    let action = ''
    const drive = (label: string) => {
      action = label
      return { vx: 0, vz: 0, omega: 0 }
    }
    const run = (time: number, seen: number, loaded: boolean) => {
      guard.command(time, p, [runner], drive, seen, [loaded], true)
      return action
    }
    expect(run(31, 30.9, true)).toBe('Cut off pass')
    expect(run(31.1, 31, false)).toBe('Guard Source exit')
    expect(run(32, 31, true)).not.toBe('Cut off pass')
    p.impact = 10
    for (let i = 0; i < 26; i++) run(33 + i * 0.1, 32.9 + i * 0.1, true)
    expect(action).toBe('Reset passing lane')
  }
})

test('two-pickup routes carry speed into the first intake, release first and finish both goals', () => {
  for (const side of sides)
    for (const target of ['amp', 'speaker'] as const)
      for (const offset of [0, 0.5, 1, 1.5]) {
        for (const wide of target === 'speaker' ? [false, true] : [false]) {
          const g = new Game2024({ side, traffic: false, seed: 1414 })
          const lead = g.home.lead
          lead.held = undefined
          lead.passes = 3
          Object.assign(lead.body, {
            x: X(side, 4.56),
            z: 1.65 + offset,
            yaw: side === 'blue' ? Math.PI : 0,
          })
          g.notes.length = 0
          g.notes.push(
            floorNote(0, { x: X(side, 3.08), z: 1.65 + offset }),
            floorNote(
              1,
              wide ? { x: X(side, 2.4), z: 4.4 } : { x: X(side, 2.42), z: 2.96 - offset * 0.5 },
            ),
          )
          g.match.elapsed = 35
          lead.observe(34.9, g.notes)
          if (target === 'speaker') {
            g.match.charge = 2
            g.match.amplify()
          }
          g.step(0.2)
          expect(g.path.length).toBeGreaterThanOrEqual(3)
          let firstSpeed = 0
          for (let i = 0; i < 210 && g.credits.length < 2; i++) {
            g.step(1 / 30)
            if (!firstSpeed && lead.held?.id === 0)
              firstSpeed = Math.hypot(lead.body.vx, lead.body.vz)
            if (lead.held?.id === 1) expect(g.launches[0]?.id).toBe(0)
          }
          expect(firstSpeed).toBeGreaterThan(1.1)
          expect(g.launches.map((l) => [l.id, l.scored])).toEqual([
            [0, target],
            [1, target],
          ])
          if (wide) expect(g.movingGoals).toBe(2)
          expect(g.credits[1] - 35).toBeLessThan(target === 'amp' ? 6 : 4.5)
        }
      }
})

test('a pass meets the moving rollers, with room to run up on both alliances', () => {
  for (const side of sides)
    for (const [x, z, sx, sz] of [
      [3.4, 1.5, 9, 1.5],
      [2.66, 1.3, 8.5, 3.3],
      [2.26, 2.33, 8.5, 1.3],
      [3.1, 2.7, 8.8, 1.3],
      [3.65, 1.2, 9.2, 4.8],
      [3.15, 2.16, 9, 2.2],
    ]) {
      const g = new Game2024({ side, traffic: false })
      const p = g.home.lead,
        b = g.robot
      p.held = undefined
      p.passes = 3
      Object.assign(b, { x: X(side, 1.75), z: 1.58 })
      const passer = { ...b, x: X(side, sx), z: sz }
      const launch = solveShot(passer, side, 'pass', { x: X(side, x), z })
      const note = floorNote(0, passer)
      release(note, { ...passer, yaw: launch.yaw }, launch.pitch, launch.speed)
      g.notes.length = 0
      g.notes.push(note)
      g.match.elapsed = 35
      p.observe(34.9, [])
      const free = { ...note }
      let checked = false,
        delay = 0
      for (let i = 0; i < 360 && !p.held; i++) {
        g.step(STEP_SECONDS)
        loose(free, side, [], STEP_SECONDS)
        if (free.state === 'floor') delay += STEP_SECONDS
        if (g.action === 'Meet incoming pass' && !checked) {
          const point = g.path.at(-1)!,
            mark = g.insight.options[0]
          expect(mark.label).toBe('Landing')
          expect(Math.hypot(point.x - mark.x, point.z - mark.z)).toBeCloseTo(
            robot2024.intakeX + NOTE_RADIUS,
            4,
          )
          expect('plannedSpeed' in point && point.plannedSpeed).toBeGreaterThan(0.8)
          checked = true
        }
        if (free.state === 'flight')
          expect(Math.hypot(note.x - free.x, note.z - free.z)).toBeLessThan(0.01)
      }
      expect(checked).toBeTrue()
      expect(free.state).toBe('floor')
      expect(delay).toBeLessThan(0.12)
      expect(note.state).toBe('intake')
      expect(Math.abs(note.caught!.z)).toBeLessThan(0.05)
      expect(b.vx * Math.cos(b.yaw) + b.vz * Math.sin(b.yaw)).toBeGreaterThan(1)
    }
})
