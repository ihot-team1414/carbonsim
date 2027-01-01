import { test, expect } from 'bun:test'
import { robot2024 } from '../src/2024/calibration'
import { X, sides, sign, NOTE_RADIUS } from '../src/2024/field'
import { FlightCamera } from '../src/2024/flights'
import { leaving, solveShot } from '../src/2024/notes'
import { SupplyDefense } from '../src/2024/press'
import { turn, type Vec3 } from '../shared/physics/rigid'
import { clearFloor, field, floorNote, Game2024, lay, place, tick } from './encoreSetup'

test('two delayed 3D centers predict where a real pass stops on both colors', () => {
  for (const side of sides)
    for (const [height, speed, rise] of [
      [1.55, 4, 2],
      [0.7, 6.5, 4.4],
      [2, 5, 0],
    ]) {
      const { sim, stock } = field()
      const way = -sign(side)
      const eye = { x: X(side, 3), z: 1.6 }
      const n = stock.add({
        position: [X(side, 8.2), height, 2],
        velocity: [way * speed, rise, -0.45],
      })
      const camera = new FlightCamera()
      expect(n.state).toBe('flight')
      camera.record(0, eye, [n])
      let time = 0
      const resting = () => n.state === 'floor' && Math.hypot(n.vx, n.vz) < 0.1
      const fly = (seconds: number) => {
        for (const end = time + seconds - tick / 2; time < end; time += tick) {
          sim.step([])
          stock.sync([], time)
        }
      }
      fly(0.05)
      // It may only use where the Note was seen.
      camera.record(0.05, eye, [{ ...n, vx: 99, vy: -55, vz: 17 }])
      expect(camera.snapshot(0.129)).toHaveLength(0)
      const [p] = camera.snapshot(0.13)
      expect(p.id).toBe(n.id)
      expect(p.at).toBeGreaterThan(0.4)
      while (time < 4 && !resting()) fly(tick)
      expect(resting()).toBeTrue()
      // An edge can catch the carpet first. Two Notes in the same air still
      // stop about this far apart.
      expect(Math.abs(time - p.at)).toBeLessThan(0.45)
      expect(Math.hypot(n.x - p.x, n.z - p.z)).toBeLessThan(0.55)
      camera.record(0.1, eye, [])
      expect(camera.snapshot(0.179)).toEqual([p])
      expect(camera.snapshot(0.18)).toEqual([])
      expect(camera.snapshot(1)).toEqual([])
      sim.free()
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
    for (const target of ['amp', 'speaker'] as const) {
      const g = new Game2024({ side, traffic: false, seed: 1414 })
      const lead = g.home.lead
      lead.passes = 3
      clearFloor(g)
      place(g, lead, { x: X(side, 4.56), z: 2.15, yaw: side === 'blue' ? Math.PI : 0 }, false)
      const first = lay(g, { x: X(side, 3.08), z: 2.15 })
      const second = lay(g, { x: X(side, 2.42), z: 2.71 })
      g.match.elapsed = 35
      lead.observe(34.9, g.notes)
      if (target === 'speaker') {
        g.match.charge = 2
        g.match.amplify()
      }
      g.step(0.2)
      expect(g.path.length).toBeGreaterThanOrEqual(3)
      let firstSpeed = 0
      for (let i = 0; i < 360 && g.credits.length < 2; i++) {
        g.step(1 / 30)
        const held = lead.held?.id
        if (!firstSpeed && held === first.id) firstSpeed = Math.hypot(lead.body.vx, lead.body.vz)
        if (held === second.id) expect(g.launches[0]?.id).toBe(first.id)
      }
      expect(firstSpeed).toBeGreaterThan(0.8)
      expect(g.launches.slice(0, 2).map((l) => l.id)).toEqual([first.id, second.id])
      expect(g.launches.filter((l) => l.scored).length).toBeGreaterThan(0)
      expect(g.launches[1].time - 35).toBeLessThan(target === 'amp' ? 9 : 7)
    }
}, 60_000)

test('a robot meets a real pass and takes it in on both alliances', () => {
  for (const side of sides)
    for (const [x, z, sx, sz] of [
      [3.4, 1.5, 9, 1.5],
      [2.66, 1.3, 8.5, 3.3],
      [3.1, 2.7, 8.8, 1.3],
    ]) {
      const g = new Game2024({ side, traffic: false })
      const p = g.home.lead
      p.passes = 3
      clearFloor(g)
      place(g, p, { x: X(side, 1.75), z: 1.58 }, false)
      // A pass as the shooter model expects it to leave a robot standing at (sx, sz).
      const passer = { ...g.robot, x: X(side, sx), z: sz, vx: 0, vz: 0, omega: 0 }
      const shot = solveShot(passer, side, 'pass', { x: X(side, x), z })
      expect(shot.reachable).toBeTrue()
      const out = leaving({ ...passer, yaw: shot.yaw }, shot.pitch, shot.speed)
      const level = Math.hypot(out.vx, out.vz)
      const tilt: Vec3 = [-out.vz / level, 0, out.vx / level]
      const n = g.stock.add({
        position: [out.x, out.y, out.z],
        rotation: turn(tilt, shot.pitch),
        velocity: [out.vx, out.vy, out.vz],
      })
      g.match.elapsed = 35
      p.observe(34.9, [])
      let met = false,
        down = 0,
        caught = 0
      for (let i = 0; i < 480 && !caught; i++) {
        g.step(tick)
        if (!down && n.state === 'floor') down = g.time
        if (p.held === n && n.state === 'held') caught = g.time
        if (g.action === 'Meet incoming pass' && !met) {
          const point = g.path.at(-1)!,
            mark = g.insight.options[0]
          expect(mark.label).toBe('Landing')
          expect(Math.hypot(point.x - mark.x, point.z - mark.z)).toBeCloseTo(
            robot2024.intakeX + NOTE_RADIUS,
            4,
          )
          expect('plannedSpeed' in point && point.plannedSpeed).toBeGreaterThan(0.8)
          met = true
        }
      }
      expect(met).toBeTrue()
      expect(caught).toBeGreaterThan(0)
      expect(caught - down).toBeLessThan(2)
    }
}, 60_000)
