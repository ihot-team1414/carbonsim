import { test, expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import {
  defaults,
  DRIVE_SPEED,
  DRIVE_ACCEL,
  EXTEND_SPEED,
  sourcePoint,
  plan,
  inside,
  blocked,
  fk,
  folded,
  GRID,
  laneZ,
  BUMPER,
  STEP,
  RAD,
  type Config,
} from '../src/2023/motion'
import { Driver, INCH, extent } from '../src/2023/drive'
import { chassis, swerve, dynamics } from '../src/2023/physics'
test('swerve inverse and forward maps round trip field-relative body twists', () => {
  for (const yaw of [-2.7, -0.52, 0, 0.5, 3])
    for (const t of [
      { vx: 1, vz: 0.34, omega: 1.91 },
      { vx: 0.45, vz: -0.3, omega: 0 },
      { vx: 0, vz: 0, omega: -1.2 },
    ]) {
      const actual = chassis(swerve(t, yaw), yaw)
      for (const key of ['vx', 'vz', 'omega'] as const) expect(actual[key]).toBeCloseTo(t[key], 9)
    }
})
test('driver reaches the bumper stop and can strafe along the grid', () => {
  const d = new Driver()
  d.held = true
  for (let i = 0; i < 150; i++) d.step(defaults, new Set(['KeyD']), 0.02)
  expect(d.pose.x).toBeCloseTo(GRID - BUMPER, 8)
  for (let i = 0; i < 20; i++) d.step(defaults, new Set(['KeyS']), 0.02)
  expect(d.pose.z).toBeGreaterThan(0.15)
  expect(d.pose.x).toBeCloseTo(GRID - BUMPER, 8)
  for (let i = 0; i < 25; i++) d.step(defaults, new Set(['KeyE']), 0.02)
  expect(d.pose.x + extent(d.pose.yaw)).toBeLessThanOrEqual(GRID + 1e-7)
})
test('all vertices of the folded STEP links fit the four vertical bumper planes', () => {
  const file = gunzipSync(readFileSync('public/assembly.bin'))
  const header = file.readUInt32LE()
  let k = 4 + header,
    checked = 0
  for (const [body, _, count, indices] of JSON.parse(file.subarray(4, k).toString())) {
    if (['upper', 'lower', 'hand'].includes(body)) {
      const q = folded()
      const f = fk(q, 'cone')
      const [x, angle] =
        body === 'upper' ? [0, q[0]] : body === 'lower' ? [f.ex, q[0] + q[1]] : [f.wx, f.pitch]
      let maxX = 0,
        maxZ = 0
      for (let i = 0; i < count; i++) {
        const a = file.readInt16LE(k + 12 * i) / 10000,
          b = file.readInt16LE(k + 12 * i + 2) / 10000,
          z = file.readInt16LE(k + 12 * i + 4) / 10000
        maxX = Math.max(maxX, Math.abs(x + a * Math.cos(angle * RAD) - b * Math.sin(angle * RAD)))
        maxZ = Math.max(maxZ, Math.abs(z))
      }
      expect(maxX).toBeLessThan(BUMPER)
      expect(maxZ).toBeLessThan(BUMPER)
      checked += count
      for (const p of ['cone', 'cube'] as const) expect(inside(q, p, true)).toBe(true)
    }
    k += (count * 12 + indices * 4 + count + 3) & ~3
  }
  expect(checked).toBeGreaterThan(100000)
})
test('the middle row is reached at contact, two inches behind, and two inches laterally off', () => {
  for (const piece of ['cone', 'cube'] as const)
    for (const gap of [0, 2 * INCH])
      for (const lateral of [-2 * INCH, 0, 2 * INCH]) {
        const c = { ...defaults, piece, gap, row: 1, col: piece === 'cube' ? 1 : 0 }
        const x = GRID - BUMPER - gap,
          z = (c.col - 1) * STEP + lateral
        const path = plan(c, { mode: 'score', x, z })
        expect(path.dock[3]).toBeCloseTo(x, 8)
        expect(path.place[3]).toBeCloseTo(x, 8)
        expect(path.flight.scored).toBeTrue()
        // A cone hangs a little crooked on its post. A cube lies where it rolls.
        expect(Math.abs(path.sample(path.total).cargo[0] - path.goal.x)).toBeLessThan(
          piece === 'cone' ? 0.06 : 0.15,
        )
        expect(path.sample(path.drop).f.z).toBeCloseTo(path.goal.z, 8)
        expect(path.sample(path.total).q[3]).toBeCloseTo(x, 8)
      }
})
test('both loading stations, all twelve piece/node choices, alignment errors and stopped contact', () => {
  let count = 0
  for (const source of ['low', 'high', 'floor'] as const)
    for (const side of (source === 'floor' ? [-1, 1] : [-1]) as (1 | -1)[])
      for (const piece of ['cone', 'cube'] as const)
        for (const row of [0, 1, 2])
          for (const col of row === 2 ? [0, 1, 2] : piece === 'cone' ? [0, 2] : [1])
            for (const gap of [0, 2 * INCH, 6 * INCH])
              for (const lateral of [-2 * INCH, 2 * INCH]) {
                const c: Config = { ...defaults, source, side, piece, row, col, gap, lateral }
                const path = plan(c),
                  grasp = path.sample(path.grab)
                const point = sourcePoint(c)
                // The hand comes down where the piece is, give or take what a
                // driver is off to one side. At a station it goes past the tip
                // of a cone, or draws the piece in from the front.
                const reach = grasp.f.x - grasp.q[3]
                expect(reach).toBeGreaterThan(0)
                const off = (x: number, z: number) => Math.hypot(x - point[0], z - point[2])
                const { x, z } = {
                  x: grasp.q[3] + reach * Math.cos(grasp.yaw),
                  z: grasp.q[4] + reach * Math.sin(grasp.yaw),
                }
                expect(off(x, z)).toBeLessThan(source === 'floor' ? 0.05 : 0.19)
                expect(grasp.speed).toBe(0)
                const held = path.sample(path.driveStart)
                expect(held.held).toBe(true)
                const after = path.sample(path.total)
                expect(inside(after.q, piece, false)).toBe(true)
                expect(path.flight.scored).toBeTrue()
                // On its base, its side or against the divider of a shelf.
                expect(after.cargo[1] - path.goal.rest).toBeWithin(-0.02, row === 2 ? 0.04 : 0.09)
                expect(Math.abs(after.cargo[0] - path.goal.x)).toBeLessThan(0.3)
                // Give or take how far off the middle of the hand the chute leaves it.
                expect(Math.abs(path.sample(path.drop).f.z - path.goal.z)).toBeLessThan(0.011)
                expect(path.phases.find((s) => s.name === 'Strafe')).toBeDefined()
                for (let t = 0; t < path.total; t += 0.012) {
                  const { phase, held, q, yaw, speed } = path.sample(t)
                  const issue = blocked(q, c, held)
                  if (issue) throw Error(JSON.stringify({ c, issue, t, phase: phase.name }))
                  if (
                    (speed > EXTEND_SPEED || (t >= path.driveStart && t < path.deploy)) &&
                    !inside(q, piece, held)
                  )
                    throw Error('The arm left the bumper during driving')
                  if (q[1] >= 0 || q[3] + extent(yaw) > GRID + 1e-6)
                    throw Error('Arm flipped or chassis crossed the grid')
                  // The stroke starts as the last of the drive is braked away.
                  const rolling = t < path.intakeStart + 0.15
                  if (
                    phase.name === 'Intake' &&
                    (speed > (rolling ? 0.65 : 1e-7) ||
                      Math.abs(yaw - grasp.yaw) > (rolling ? 0.01 : 1e-7))
                  )
                    throw Error('The base moved during intake')
                  if (t >= path.deploy && t < path.stowed && speed > EXTEND_SPEED)
                    throw Error('Deployment began above the extension speed')
                  if (
                    ['Place', 'Release', 'Clear', 'Stow'].includes(phase.name) &&
                    // The low row counts once the bumper has backed off it.
                    !(phase.name === 'Stow' && row === 2 && q[3] > path.dock[3] - 0.081) &&
                    (speed > 1e-7 ||
                      Math.abs(Math.cos(yaw) - 1) > 1e-7 ||
                      Math.abs(q[3] - path.dock[3]) > 1e-6 ||
                      Math.abs(q[4] - path.dock[4]) > 1e-6)
                  )
                    throw Error('The base moved while scoring')
                }
                count++
              }
  expect(count).toBe(288)
}, 60000)
test('measured approach with nonzero yaw squares up before deployment', () => {
  const p = plan(defaults, { mode: 'score', x: 0.81, z: 0.44, yaw: 1.2 })
  expect(p.sample(0).yaw).toBeCloseTo(1.2, 7)
  expect(p.sample(p.deploy).yaw).toBeCloseTo(0)
  expect(p.sample(p.drop).q[4]).toBeCloseTo(p.goal.z)
})
test('the SDS MK5 R2 driver accelerates toward 16.9 ft/s under motor limits', () => {
  expect(DRIVE_SPEED).toBeCloseTo(16.9 * 0.3048, 8)
  const driver = new Driver()
  driver.held = true
  const keys = new Set(['KeyA'])
  let peakAccel = 0
  for (let i = 0; i < 180; i++) {
    const before = driver.twist.vx
    driver.step(defaults, keys, 0.01)
    const accel = (before - driver.twist.vx) / 0.01
    peakAccel = Math.max(peakAccel, accel)
    expect(accel).toBeLessThanOrEqual(DRIVE_ACCEL + 1e-7)
    expect(-driver.twist.vx).toBeLessThanOrEqual(DRIVE_SPEED + 1e-7)
    for (const w of driver.wheels) expect(w.usage).toBeLessThanOrEqual(1 + 1e-7)
  }
  expect(peakAccel).toBeGreaterThan(6)
  expect(-driver.twist.vx).toBeGreaterThan(0.9 * DRIVE_SPEED)
})

test('loaded Auto launches reach the target acceleration on short and long straight drives', () => {
  const c = { ...defaults, section: 1 }
  // The short move uses the direct profile. The longer one uses a timed spline.
  for (const [metres, minimum] of [
    [3.2, 6],
    [8.5, 5.65],
  ]) {
    const p = plan(c, { mode: 'score', x: GRID - BUMPER - metres, z: laneZ(c.section, c.col) })
    const dt = 0.005
    let peak = 0
    for (let i = 1; i <= 120; i++) {
      const t = i * dt
      const before = p.sample(t - dt).q[3],
        x = p.sample(t).q[3],
        after = p.sample(t + dt).q[3]
      peak = Math.max(peak, (after - 2 * x + before) / dt ** 2)
      expect(p.forces(t).usage).toBeLessThanOrEqual(1)
    }
    expect(peak).toBeGreaterThan(minimum)
    expect(peak).toBeLessThanOrEqual(DRIVE_ACCEL)
  }
})

test('both reaches start at speed and the final brake stops the chassis before contact', () => {
  const p = plan({ ...defaults, source: 'high' }, { mode: 'cycle', roundTrip: true })
  for (const name of ['Deploy', 'Approach']) {
    const ph = p.phases.find((ph) => ph.name === name)!
    if (name === 'Deploy') expect(ph.start).toBe(p.deploy)
    const start = p.sample(ph.start),
      end = p.sample(ph.approach!.stop)
    expect(start.speed).toBeGreaterThan(3)
    expect(ph.approach!.distance).toBeGreaterThan(1.5)
    expect(start.speed).toBeLessThanOrEqual(EXTEND_SPEED)
    for (let i = 0; i < 3; i++) expect(start.q[i]).toBeCloseTo(folded()[i], 8)
    let overlapped = false,
      previous = start.speed
    for (let t = ph.start; t < ph.end; t += 0.005) {
      const s = p.sample(t)
      // A curved approach can accelerate again as the bend straightens.
      if (t >= ph.approach!.stop - 0.5) expect(s.speed).toBeLessThanOrEqual(previous + 1e-7)
      expect(s.speed).toBeLessThanOrEqual(EXTEND_SPEED)
      previous = s.speed
      if (s.speed > 1e-4 && s.q.slice(0, 3).some((v, i) => Math.abs(v - start.q[i]) > 1e-4))
        overlapped = true
    }
    expect(overlapped).toBe(true)
    expect(end.speed).toBe(0)
    expect(Math.hypot(end.q[3] - start.q[3], end.q[4] - start.q[4])).toBeGreaterThan(0.001)
  }
})

test('a heavier arm raises static torque, light ballast lowers the tipping margin', () => {
  const p = plan(defaults)
  const q = p.place
  const a = dynamics(defaults, true, q, q, q, 0.01)
  const b = dynamics({ ...defaults, massScale: 1.5, ballast: 20 }, true, q, q, q, 0.01)
  expect(a.arm[0].torque).toBeCloseTo(a.arm[0].gravity, 7)
  expect(b.tip).toBeLessThan(a.tip)
  expect(b.arm[0].torque).toBeGreaterThan(a.arm[0].torque)
  expect(a.arm[0].rpm).toBe(0)
  expect(a.arm[2].current).toBeGreaterThan(0)
  expect(a.mass).toBeCloseTo(52.603)
  const p2 = plan({ ...defaults, ballast: 20, massScale: 1.6 })
  expect(p2.total).toBeGreaterThan(p.total)
})

test('motor and support limits hold through the short acceleration peaks of hybrid transfers', () => {
  let checked = 0
  for (const piece of ['cone', 'cube'] as const)
    for (const col of [0, 1, 2])
      for (const gap of [0, 2 * INCH, 6 * INCH]) {
        const p = plan({ ...defaults, piece, row: 2, col, gap, lateral: 2 * INCH })
        let peak = 0
        for (let t = 0; t < p.total; t += 0.01) {
          const { usage, roller, arm, wheels } = p.forces(t)
          // The very first sample has the rollers starting up from rest.
          peak = Math.max(peak, t ? usage : 0, ...[...arm, ...wheels].map((m) => m.usage))
          if (!t) expect(roller.usage).toBeLessThan(1.15)
        }
        expect(peak).toBeLessThanOrEqual(1)
        checked++
      }
  expect(checked).toBe(18)
}, 20000)

test('the extended double-station shelf leaves a clear opening for the full intake width', () => {
  const bytes = gunzipSync(readFileSync('public/assembly.bin'))
  let start = 4 + bytes.readUInt32LE(0)
  let deckHeight = 0,
    guardEdge = Infinity
  for (const [body, material, vertices, indices] of JSON.parse(
    bytes.subarray(4, start).toString(),
  )) {
    if (body === 'high') {
      for (let i = 0; i < vertices; i++) {
        const [x, y, z] = [0, 2, 4].map(
          (offset) => bytes.readInt16LE(start + 12 * i + offset) / 10000,
        )
        // Coordinates are relative to the front of the station and the pickup lane.
        if (material === 'dark' && x > -0.33 && Math.abs(z) <= 0.18)
          deckHeight = Math.max(y, deckHeight)
        if (material === 'glass' && x > -0.33 && y > 1.0)
          guardEdge = Math.min(guardEdge, Math.abs(z))
      }
    }
    start += (vertices * 12 + indices * 4 + vertices + 3) & ~3
  }
  expect(deckHeight).toBeCloseTo(0.948, 3)
  expect(guardEdge).toBeLessThan(0.5)
  expect(guardEdge).toBeGreaterThan(0.27)
})
