import { expect, test } from 'bun:test'

import { stop, type Body } from '../shared/physics'
import { Transit } from '../src/2024/transit'
import { rollingPath } from '../shared/planning'
import { Auto2024 } from '../src/2024/auto'
import { Evasion } from '../src/2024/evasion'
import { X, sides, sign } from '../src/2024/field'
import { sourceStop } from '../src/2024/notes'
import { encore } from '../src/2024/robots/encore'
import { clearFloor, field, Game2024, place, run, tick } from './encoreSetup'

const { hypot, abs } = Math
test('a live time spline carries endpoint velocity and one continuous tangent through both bends', () => {
  const options = {
    maxSpeed: 4.7,
    acceleration: 5.7,
    velocity: [1, 0] as [number, number],
    exitSpeed: 1.25,
  }
  expect(() => rollingPath([], [], options)).toThrow(RangeError)
  expect(() =>
    rollingPath(
      [
        [0, 0],
        [1, 1],
      ],
      [],
      { ...options, spacing: 0 },
    ),
  ).toThrow(RangeError)
  expect(() =>
    rollingPath(
      [
        [0, 0],
        [1, 1],
      ],
      [],
      { ...options, exitSpeed: -1 },
    ),
  ).toThrow(RangeError)
  const line = rollingPath(
    [
      [0, 0],
      [3, 0],
      [5, 2],
      [8, 2],
    ],
    [],
    options,
  )!
  expect(line.at(0).vx).toBeCloseTo(1, 2)
  expect(line.at(line.duration).vx).toBeCloseTo(1.25, 2)
  let peak = 0,
    delta = 0,
    cruise = Infinity
  for (let i = 1; i < 1000; i++) {
    const t = (line.duration * i) / 1000
    const { vx, vz } = line.at(t)
    const before = line.at(t - 0.00001),
      after = line.at(t + 0.00001)
    peak = Math.max(peak, hypot(vx, vz))
    cruise = Math.min(cruise, hypot(vx, vz))
    delta = Math.max(
      delta,
      hypot(vx - (after.x - before.x) / 0.00002, vz - (after.z - before.z) / 0.00002),
    )
  }
  expect(delta).toBeLessThan(0.001)
  expect(cruise).toBeGreaterThan(0.95)
  expect(peak).toBeGreaterThan(3)
  expect(peak).toBeLessThan(4.71)
  expect(
    rollingPath(
      [
        [0, 0],
        [6, 0],
      ],
      [],
      { ...options, spanClear: (l, r) => r < 2.99 || l > 3.01 },
    ),
  ).toBeUndefined()
})

test('the cleanup pilot carries speed around Stage posts to the Source on both colors', () => {
  for (const side of sides)
    for (const [x, z] of [
      [2.1, 1.15],
      [2, 4.9],
      [6, 4.15],
      [2.55, 2.95],
    ]) {
      const g = new Game2024({ side, traffic: false })
      const b = g.robot,
        p = g.home.lead
      clearFloor(g)
      place(g, p, { x: X(side, x), z }, false)
      g.match.elapsed = 35
      const auto = new Auto2024(),
        goal = sourceStop(side)
      let steps = 0,
        peak = 0,
        rolling = Infinity,
        curved = 0
      for (; steps < 150; steps++) {
        const d = hypot(b.x - goal.x, b.z - goal.z)
        if (d < 0.2) break
        p.command = auto.command({
          side,
          seed: 1,
          time: 35 + steps / 30,
          robot: b,
          match: g.match,
          traffic: false,
          canClimb: false,
          notes: [],
          peers: [],
          held: undefined,
          autoAmplify: true,
          passes: 3,
          passTarget: p.passTarget,
          solution: p.solution,
          margin: 0,
          target: 'speaker',
          ready: false,
        })
        if (auto.path[2]?.plannedSpeed !== undefined) curved++
        const v = hypot(b.vx, b.vz)
        peak = Math.max(peak, v)
        if (steps > 30 && d > 1.5) rolling = Math.min(rolling, v)
        run(g, 1 / 30, [p])
      }
      expect(curved).toBeGreaterThan(40)
      expect(peak).toBeGreaterThan(4.3)
      expect(rolling).toBeGreaterThan(1.8)
      expect(steps / 30).toBeLessThan(4.3)
    }
}, 60_000)

test('a crossing guard triggers a cut on the first delivered sighting and pressure cancels it immediately', () => {
  for (const side of sides) {
    const u = sign(side)
    const b = { ...new Game2024({ side }).robot, x: X(side, 8.2), z: 6.98, vx: u * 2 }
    const block = { x: b.x + u * 2.3, z: b.z }
    const cmd = { vx: u * 4, vz: 0, intake: true }
    const drive = new Evasion()
    drive.observe(28, b, [block])
    const plan = [b, { x: b.x + 4 * u, z: b.z }]
    const next = (t: number) => drive.apply(t, side, b, cmd, plan, true)
    expect(next(28.079)).toBe(cmd)
    const dodge = next(28.08)
    expect(drive.action).toBe('Dodge defender')
    expect(abs(dodge.vz!)).toBeGreaterThan(1)
    const hitZ = Math.sign(dodge.vz!)
    drive.hit(0, -hitZ, 1)
    const turn = next(28.1)
    expect(drive.action).toBe('Break contact')
    expect(turn.vz! * hitZ).toBeLessThan(0)
    expect(turn.intake).toBeTrue()
    expect(next(28.75)).toBe(cmd)
  }
})

test('the first bumper impulse changes an offensive command before any camera frame arrives', () => {
  for (const side of sides) {
    const u = sign(side)
    const g = new Game2024({ side, role: 'passer', homeDefense: 'double', defense: 'single' })
    g.match.elapsed = g.away!.match.elapsed = 35
    const p = g.home.lead,
      b = p.body
    const yaw = side === 'blue' ? 0 : Math.PI
    place(g, p, { x: X(side, 9.5), z: 7, vx: u * 2, yaw }, false)
    const gap = 2 * b.half + 0.006
    place(g, g.away!.designatedDefender!, { x: b.x + u * gap, z: 7, vx: -u, yaw })
    for (let i = 0; i < 12 && !p.impact; i++) g.step(tick)
    expect(p.impact).toBeGreaterThan(0)
    expect(p.command.vx! * u).toBeGreaterThan(0)
    expect(p.request().vx * u).toBeLessThan(0.01)
    g.step(6 * tick)
    expect(g.action).toBe('Break contact')
    expect(p.command.vx! * u).toBeLessThan(0)
    expect(g.path.at(-1)!.z).toBeLessThan(7)
  }
})

test('one sustained cut clears a stationary rail guard on either color without leaning on it', () => {
  for (const side of sides)
    for (const z of [6.4, 6.8, 7.48]) {
      const { sim } = field()
      const start = { x: X(side, 8.1), z, yaw: side === 'blue' ? 0 : Math.PI }
      sim.addRobot(encore, start)
      sim.addRobot(encore, { ...start, x: X(side, 11.5) })
      sim.rig(0).state.velocity = [sign(side) * 2, 0, 0]
      const [b, guard] = sim.bodies as Body[]
      const goal = { x: X(side, 14), z }
      const e = new Evasion(),
        drive = new Transit()
      let request = { ...stop },
        bumps = 0,
        first = Infinity,
        elapsed = 0
      for (let i = 0; i < 4 / tick; i++) {
        elapsed = i * tick
        const time = 35 + elapsed
        e.observe(time, b, [guard])
        if (i % 4 === 0) {
          const leg = drive.follow(time, b, [goal])
          const cmd = leg ?? { vx: sign(side) * 3, vz: 0 }
          const next = e.apply(time, side, b, cmd, leg?.path ?? [b, goal], true)
          request = { vx: next.vx!, vz: next.vz!, omega: 0 }
          if (e.action) {
            drive.reset()
            first = Math.min(first, elapsed)
          }
        }
        sim.step([request, stop], () => bumps++)
        if (X(side, b.x) > 13.3) break
      }
      expect(first).toBeLessThan(0.2)
      expect(bumps).toBe(0)
      expect(elapsed).toBeLessThan(3.4)
      sim.free()
    }
}, 60_000)

test('a detour ends when the delivered guard moves away, with no prediction beyond a stop', () => {
  const b = { ...new Game2024().robot, x: 8, z: 6.8, vx: 2 }
  const drive = new Evasion(),
    cmd = { vx: 4, vz: 0 },
    plan = [b, { x: 14, z: 6.8 }]
  const guard = { x: 11.5, z: 6.8 }
  drive.observe(30, b, [guard])
  drive.observe(30.05, b, [guard])
  drive.apply(30.08, 'blue', b, cmd, plan, true)
  drive.apply(30.14, 'blue', b, cmd, plan, true)
  expect(drive.path.length).toBeGreaterThan(4)
  drive.observe(30.15, b, [{ x: 11.5, z: 5.95 }])
  expect(drive.apply(30.21, 'blue', b, cmd, plan, true)).not.toBe(cmd)
  expect(drive.apply(30.24, 'blue', b, cmd, plan, true)).toBe(cmd)
  const brake = new Evasion()
  brake.observe(32, b, [{ x: 10, z: 6.8 }])
  expect(brake.apply(32.09, 'blue', b, cmd, [b, { x: 8.65, z: 6.8 }], true)).toBe(cmd)
})

test('a scorer pushed against the home rail rounds the posts and abandons the turn on a new hit', () => {
  for (const side of sides) {
    const u = sign(side)
    const b = { ...new Game2024({ side }).robot, x: X(side, 4.1), z: 6.94, vx: u * 2 }
    const guard = { x: b.x, z: 5.8 }
    const drive = new Evasion()
    const plan = [b, { x: X(side, 1.85), z: 0.6 }]
    const cmd = { vx: -u, vz: -2.8, target: 'amp' as const }
    drive.observe(60, b, [guard])
    drive.hit(0, 1, 12)
    const away = drive.apply(60.09, side, b, cmd, plan, true)
    expect(away.vz!).toBeGreaterThanOrEqual(0)
    expect(away.vx! * u).toBeGreaterThan(0)
    drive.apply(60.13, side, b, cmd, plan, true)
    expect(drive.action).toBe('Dodge defender')
    expect(drive.path.some((p) => X(side, p.x) > 6.45 && p.z < 4.5)).toBeTrue()
    drive.hit(-u, 0, 1)
    const cut = drive.apply(60.16, side, b, cmd, plan, true)
    expect(drive.action).toBe('Break contact')
    expect(cut.vx! * u).toBeLessThanOrEqual(0)
  }
})

test('a passer keeps its outside shoulder before and during Stage protection', () => {
  for (const time of [129.3, 133])
    for (const side of sides) {
      const u = sign(side)
      const b = { ...new Game2024({ side }).robot, x: X(side, 11.9), z: 7.41, vx: -u * 2.5 }
      const drive = new Evasion()
      drive.observe(time, b, [{ x: X(side, 10.25), z: 6.75 }])
      const next = drive.apply(
        time + 0.09,
        side,
        b,
        { vx: -4 * u, vz: 0 },
        [b, { x: X(side, 9.85), z: 7.48 }],
        true,
      )
      expect(drive.action).toBe('Dodge defender')
      expect(drive.path.at(-1)!.z).toBeGreaterThanOrEqual(7.32)
      expect(next.vx! * u).toBeGreaterThan(-4)
    }
})
