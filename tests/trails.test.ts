import { expect, test } from 'bun:test'
import { Scene, Color, Mesh, Vector3, type ShaderMaterial, type BufferAttribute } from 'three'
import { DriveRibbon, speedColor, Trails, objectCenter } from '../src/trails'
import { plan, defaults, GRID, BUMPER, DRIVE_SPEED, DRIVE_ACCEL, startingBase } from '../src/motion'
import { stations, terrainHeight, maxTilt } from '../src/terrain'
import { Match, redirect } from '../src/match'
import { Driver } from '../src/drive'

test('speed colors run from cyan through mint, yellow and orange to red', () => {
  const scale = [0x66e5ff, 0x72ffb9, 0xe8ff76, 0xffbc72, 0xff5558]
  scale.forEach((value, i) =>
    expect(speedColor((i * DRIVE_SPEED) / (scale.length - 1)).getHex()).toBe(value),
  )
  expect(speedColor(DRIVE_SPEED + 1).equals(speedColor(DRIVE_SPEED))).toBe(true)
  expect(speedColor(-0.1).equals(speedColor(0))).toBe(true)
})

test('shaft speed is independent of the path color, which follows chassis translation', () => {
  const driver = new Driver()
  for (let n = 0; n < 100; n++) driver.step(defaults, new Set(['KeyQ']), 0.01)
  expect(driver.sample(defaults).speed).toBeCloseTo(0, 7)
  expect(driver.wheels[0].rpm).toBeGreaterThan(0)
  for (let n = 0; n < 100; n++) driver.step(defaults, new Set(['KeyS', 'ShiftLeft']), 0.01)
  expect(driver.sample(defaults).speed).toBeCloseTo(0.4, 7)
  const p = plan({ ...defaults, section: 1, lateral: -0.0508 })
  for (const ph of p.phases) {
    for (const fraction of [0.04, 0.23, 0.5, 0.6, 0.93]) {
      const t = ph.start + (ph.end - ph.start) * fraction
      const dt = 0.0001
      const a = p.sample(t - dt),
        b = p.sample(t + dt)
      expect(p.sample(t).speed).toBeCloseTo(
        Math.hypot(b.q[3] - a.q[3], b.q[4] - a.q[4]) / (2 * dt),
        5,
      )
    }
    expect(p.sample(ph.end).speed).toBeCloseTo(ph.speed(ph.end), 7)
  }
})

function centers(ribbon: DriveRibbon) {
  const g = ribbon.mesh.geometry
  const points = g.getAttribute('position')
  return Array.from({ length: g.drawRange.count / 24 + 1 - 8 }, (_, j) => {
    const i = (j + 4) * 5
    const dx = points.getX(i) - points.getX(i + 4)
    const dz = points.getZ(i) - points.getZ(i + 4)
    expect(Math.hypot(dx, dz)).toBeCloseTo(0.32, 5)
    return {
      x: (points.getX(i) + points.getX(i + 4)) / 2,
      z: (points.getZ(i) + points.getZ(i + 4)) / 2,
    }
  })
}

test('the live-to-auto handoff rounds a corner without moving the endpoints or changing history', () => {
  const parent = new Scene(),
    live = new DriveRibbon(parent),
    pending = new DriveRibbon(parent)
  live.point(0, 0, 0)
  live.point(0.64, 0, DRIVE_SPEED)
  live.point(0.96, 0, 0)
  live.show(true)
  const before = centers(live)
  pending.continueFrom(live)
  pending.point(0.96, 0, 0, false)
  pending.point(0.96, 0.96, 0, false)
  pending.show(true)
  const path = centers(pending)
  expect(path.length).toBe(61)
  expect(path[0]).toEqual({ x: 0, z: 0 })
  expect(path[30].x).toBeLessThan(0.94)
  expect(path[30].z).toBeGreaterThan(0.02)
  expect(path.at(-1)!.x).toBeCloseTo(0.96, 6)
  expect(path.at(-1)!.z).toBeCloseTo(0.96, 6)
  expect(centers(live)).toEqual(before)
  const color = pending.mesh.geometry.getAttribute('color')
  expect(new Color().fromBufferAttribute(color, 0).getHex()).toBe(speedColor(0).getHex())
  expect(new Color().fromBufferAttribute(color, 120).getHex()).toBe(
    speedColor(DRIVE_SPEED).getHex(),
  )
  expect(new Color().fromBufferAttribute(color, 170).getHex()).toBe(speedColor(0).getHex())
  expect(parent.children).toEqual([live.mesh, pending.mesh])
  pending.show(false)
  expect(pending.mesh.visible).toBe(false)
})

test('the rounded ends extend by one radius at every cadence, with no extra geometry at rest', () => {
  for (const frames of [5, 60, 200]) {
    const track = new DriveRibbon(new Scene())
    for (let i = 0; i < frames; i++) track.point(0, 0, 0)
    track.show(true)
    expect(track.mesh.geometry.drawRange.count).toBe(0)
    for (let i = 0; i <= frames; i++) track.point((-i * 1.92) / frames, 0, 0.4)
    track.show(true)
    const path = centers(track)
    expect(path.length).toBe(61)
    path.forEach((p, i) => expect(p.x).toBeCloseTo(-i * 0.032, 5))
    const g = track.mesh.geometry
    const end = (g.drawRange.count / 24) * 5 + 2
    const pos = g.getAttribute('position'),
      uv = g.getAttribute('uv')
    expect(pos.getX(2)).toBeCloseTo(0.16, 5)
    expect(pos.getX(end)).toBeCloseTo(-2.08, 5)
    expect(uv.getY(2)).toBe(-1)
    expect(uv.getY(end)).toBe(1)
    expect(uv.getY(22)).toBe(0)
    expect(uv.getY(end - 20)).toBe(0)
  }
})

test('the full width and caps follow the rocking charge station', () => {
  const track = new DriveRibbon(new Scene())
  const { x, z } = stations[0]
  track.point(x + 0.6, z, 0)
  track.point(x + 0.6, z + 0.5, 1)
  const g = track.mesh.geometry
  for (const tilt of [0, maxTilt, -maxTilt, 0]) {
    track.show(true, [tilt, 0])
    const pos = g.getAttribute('position')
    for (let i = 0; i < (g.drawRange.count / 24 + 1) * 5; i++) {
      expect(pos.getY(i)).toBeCloseTo(terrainHeight(pos.getX(i), pos.getZ(i), [tilt, 0]) + 0.013, 5)
    }
  }
})

test('the drawn centerline follows the curved motion with speed and acceleration limits in both directions', () => {
  for (const section of [-1, 1]) {
    // Start on the deck. Leaving the ramp before strafing is a real
    // clearance constraint, unlike an arbitrary bend on open carpet.
    const x = stations[0].x
    const p = plan({ ...defaults, section, col: section === 1 ? 2 : 0 }, { mode: 'score', x, z: 0 })
    // Translation continues through the start of Deploy.
    const stopped = p.phases.find((ph) => ph.name === 'Place')!.start
    const dt = (stopped - p.driveStart) / 4000
    const midpoint = p.sample(p.driveStart + (p.deploy - p.driveStart) / 2).q
    expect((midpoint[3] - x) / (p.dock[3] - x) - midpoint[4] / p.dock[4]).toBeGreaterThan(0.08)
    let maxSpeed = 0,
      maxAccel = 0,
      furthest = 0
    const dense = Array.from({ length: 4001 }, (_, i) => p.sample(p.driveStart + i * dt).q)
    for (let i = 1; i < dense.length - 1; i++) {
      const a = dense[i - 1],
        b = dense[i],
        c = dense[i + 1]
      const accel = Math.hypot(c[3] - 2 * b[3] + a[3], c[4] - 2 * b[4] + a[4]) / dt ** 2
      maxSpeed = Math.max(maxSpeed, p.sample(p.driveStart + i * dt).speed)
      maxAccel = Math.max(maxAccel, accel)
      furthest = Math.max(furthest, b[3] + BUMPER)
    }
    expect(maxSpeed).toBeLessThanOrEqual(DRIVE_SPEED + 1e-7)
    expect(maxAccel).toBeLessThanOrEqual(DRIVE_ACCEL + 1e-6)
    expect(furthest).toBeLessThanOrEqual(GRID)
    const track = new DriveRibbon(new Scene())
    const n = Math.ceil(p.total / 0.018)
    for (let i = 0; i <= n; i++) {
      const s = p.sample((i * p.total) / n)
      track.point(s.q[3], s.q[4], s.speed, false)
    }
    track.show(true)
    for (const pt of centers(track)) {
      const miss = Math.min(...dense.map((q) => Math.hypot(q[3] - pt.x, q[4] - pt.z)))
      expect(miss).toBeLessThan(0.002)
    }
    for (let t = stopped; t < p.stowed; t += 0.05) {
      const f = p.sample(t)
      expect(f.speed).toBe(0)
      expect(f.q[3]).toBeCloseTo(p.dock[3], 7)
      expect(f.q[4]).toBeCloseTo(p.dock[4], 7)
    }
  }
})

test('the floor ribbon remains bounded on long drives, reversals and reset', () => {
  const track = new DriveRibbon(new Scene())
  for (let n = 0; n < 24500; n++) track.point(Math.abs((n % 200) - 100) / 100, 0, 0.5)
  track.show(true)
  const g = track.mesh.geometry
  expect(g.drawRange.count).toBeLessThanOrEqual(g.index!.count)
  expect(g.drawRange.count).toBeGreaterThan(72000)
  expect(g.getAttribute('position').array.every(Number.isFinite)).toBe(true)
  track.reset()
  expect(g.drawRange.count).toBe(0)
})

function setup() {
  const scene = new Scene(),
    trails = new Trails(scene)
  const [back, out, tail, history, spare] = scene.children as Mesh[]
  return { trails, back, out, tail, history, spare }
}

function reveal(mesh: Mesh) {
  const { front, glow, fade } = (mesh.material as ShaderMaterial).uniforms
  return { front: front.value, glow: glow.value, fade: fade.value }
}

test('opening Auto draws from the low chute during tuck and seeks without rebuilding the strip', () => {
  const p = new Match().auto(defaults, startingBase(defaults))!
  const { trails, out } = setup()
  trails.plan(p, false)
  const show = (t: number) => trails.show(true, false, true, true, t < p.grab, t, true)
  show(p.grab)
  expect(reveal(out)).toEqual({ front: 0, glow: 0, fade: 0 })
  const g = out.geometry
  const arc = g.getAttribute('arcLength') as BufferAttribute
  const version = arc.version
  const end = (g.drawRange.count / 24 - 4) * 5
  const length = arc.getX(end)
  expect(arc.getX(0)).toBeCloseTo(-0.16)
  expect(arc.getX(20)).toBe(0)
  expect(arc.getX(end + 20)).toBeCloseTo(length + 0.16)
  for (let i = 25; i <= end; i += 5) expect(arc.getX(i)).toBeGreaterThan(arc.getX(i - 5))
  const t = p.phases.find((phase) => phase.name === 'Tuck')!.start + 0.12
  show(t)
  const early = reveal(out)
  expect(early.front).toBeGreaterThan(0)
  expect(early.front).toBeLessThan(length)
  expect(early.glow).toBeGreaterThan(0)
  show(t)
  expect(reveal(out)).toEqual(early)
  show(p.grab + 1.5)
  expect(reveal(out).front).toBeCloseTo(length, 5)
  expect(reveal(out).glow).toBe(0)
  show(t)
  expect(reveal(out)).toEqual(early)
  expect(arc.version).toBe(version)
})

test('pickup and score reveal separately, with the outgoing path dissolving across the grab', () => {
  const p = plan(defaults, { mode: 'cycle', x: 0, z: 0, yaw: 0 })
  const { trails, back, out } = setup()
  trails.plan(p, false)
  const show = (t: number) => trails.show(true, false, true, true, t < p.grab, t, true)
  show(0.16)
  const start = reveal(back).front
  expect(start).toBeGreaterThan(0)
  expect(out.visible).toBe(false)
  show(p.grab)
  expect(reveal(back).front).toBeGreaterThan(start)
  expect(reveal(out).front).toBe(0)
  show(p.grab + 0.14)
  expect(back.visible && out.visible).toBe(true)
  expect(reveal(back).fade).toBeCloseTo(0.5)
  expect(reveal(out).front).toBeGreaterThan(0)
  show(p.grab + 0.4)
  expect(back.visible).toBe(false)
  show(0.16)
  expect(reveal(back).front).toBe(start)
})

test('a command keeps live history visible, and previews and reduced motion show the full route', () => {
  const p = plan(defaults, { mode: 'score', x: 0, z: 0, yaw: 0 })
  const { trails, out } = setup()
  const driver = new Driver()
  for (const x of [-0.96, 0]) {
    driver.pose = { x, z: 0, yaw: 0 }
    trails.record(driver.sample(defaults), defaults.piece, x + 1)
  }
  trails.plan(p, false)
  trails.show(true, false, true, true, false, 0, true)
  const join = out.geometry.getAttribute('arcLength').getX((4 + 30) * 5)
  expect(join).toBeCloseTo(0.96, 2)
  expect(reveal(out).front).toBeCloseTo(join, 6)
  expect(reveal(out).fade).toBe(1)
  trails.show(true, false, true, true, false, 0.12, true)
  const partial = reveal(out).front
  expect(partial).toBeGreaterThan(0.96)
  trails.show(true, false, true, true, false, 0)
  const full = reveal(out)
  expect(full.front).toBeGreaterThan(partial)
  expect(full.glow).toBe(0)
  trails.show(true, false, true, true, false, 0, false)
  expect(reveal(out)).toEqual(full)
})

test('redirects freeze and dissolve the cancelled route as the new one draws from the robot', () => {
  const p = plan(defaults, { mode: 'cycle', x: 0, z: 0, yaw: 0 })
  const t = p.phases.find((phase) => phase.name === 'To pickup')!.start + 0.2
  const next = redirect(p, t, { ...defaults, source: 'high' }, 'cycle')!
  const { trails, back, spare } = setup()
  trails.plan(p, false)
  trails.show(true, false, true, true, true, t, true)
  const old = reveal(back)
  trails.plan(next, false)
  const show = (time: number) => trails.show(true, false, true, true, true, time, true)
  show(0)
  expect(reveal(back)).toEqual(old)
  expect(reveal(spare).front).toBe(0)
  const pos = spare.geometry.getAttribute('position')
  expect(pos.getX(22)).toBeCloseTo(p.sample(t).q[3], 5)
  expect(pos.getZ(22)).toBeCloseTo(p.sample(t).q[4], 5)
  show(0.14)
  expect(reveal(back).front).toBe(old.front)
  expect(reveal(back).fade).toBeCloseTo(0.5)
  expect(reveal(spare).front).toBeGreaterThan(0)
  show(0.5)
  expect(back.visible).toBe(false)
})

function head(mesh: Mesh) {
  const g = mesh.geometry
  const last = g.index!.getX(g.drawRange.count - 1)
  const start = last - (last % 8)
  const center = new Vector3()
  for (let i = 0; i < 8; i++)
    center.add(new Vector3().fromBufferAttribute(g.getAttribute('position'), start + i))
  return center.divideScalar(8)
}

test('scrubbing clips the moving tube to the piece, with 3D velocity colors and a fading tail', () => {
  const p = plan(defaults)
  const { trails, tail, out } = setup()
  trails.plan(p, false)
  const show = (t: number) => trails.show(false, true, true, false, false, t)
  const g = tail.geometry
  show(0)
  expect(g.drawRange.count).toBe(0)
  const t = p.grab - 0.36
  show(t)
  expect(out.visible).toBe(false)
  expect(tail.visible).toBe(true)
  expect(head(tail).distanceTo(objectCenter(p.sample(t), 'cone'))).toBeLessThan(0.001)
  const colors = g.getAttribute('color')
  const end = g.index!.getX(g.drawRange.count - 1)
  expect(colors.getW(end)).toBeCloseTo(0.93, 5)
  expect(colors.getW(0)).toBeLessThan(colors.getW(end))
  const speed =
    objectCenter(p.sample(t - 0.008), 'cone').distanceTo(
      objectCenter(p.sample(t + 0.008), 'cone'),
    ) / 0.016
  expect(new Color().fromBufferAttribute(colors, end).g).toBeCloseTo(speedColor(speed).g, 2)
  expect(p.sample(t).speed).toBe(0)
  expect(speed).toBeGreaterThan(0.8)
  const before = g.drawRange.count
  for (const time of [p.driveStart + 0.6, (p.free + p.settled) / 2, t]) {
    show(time)
    expect(head(tail).distanceTo(objectCenter(p.sample(time), 'cone'))).toBeLessThan(0.002)
  }
  expect(g.drawRange.count).toBe(before)
  expect(trails.tickLive(99)).toBe(false)
  trails.show(true, false, true, false, false, t)
  expect(out.visible).toBe(true)
  expect(tail.visible).toBe(false)
})

test('Live fades while idle, follows the empty rollers, and breaks when a cube is loaded', () => {
  const { trails, tail, history } = setup()
  const c = { ...defaults, piece: 'cube' as const, col: 1 }
  const driver = new Driver()
  const show = () => trails.show(true, true, false, true, false, 0)
  driver.pose = { x: 0.4, z: 0, yaw: Math.PI / 2 }
  trails.record(driver.sample(c), 'cube', 100)
  driver.pose.x += 0.2
  trails.record(driver.sample(c), 'cube', 100.1)
  show()
  expect(history.visible).toBe(true)
  expect(head(tail).x).toBeCloseTo(0.6, 5)
  const g = tail.geometry
  const count = g.drawRange.count
  expect(count).toBeGreaterThan(0)
  driver.held = true
  trails.record(driver.sample(c), 'cube', 100.2)
  show()
  expect(g.drawRange.count).toBe(count)
  driver.pose.z += 0.2
  const f = driver.sample(c)
  trails.record(f, 'cube', 100.3)
  show()
  expect(head(tail).distanceTo(objectCenter(f, 'cube'))).toBeLessThan(1e-5)
  expect(trails.tickLive(101.2)).toBe(true)
  expect(g.getAttribute('color').getW(0)).toBeLessThan(0.25)
  expect(trails.tickLive(102)).toBe(true)
  expect(g.drawRange.count).toBe(0)
  expect(trails.tickLive(103)).toBe(false)
})

test('planning keeps the entire blue comparison visible independent of playback time', () => {
  const p = plan(defaults)
  const { trails, tail } = setup()
  trails.plan(p, true)
  const g = tail.geometry
  for (const t of [0, p.total]) {
    trails.show(false, true, true, false, false, t)
    expect(g.drawRange.count).toBeGreaterThan(0)
    expect(new Color().fromBufferAttribute(g.getAttribute('color'), 0).getHex()).toBe(0x77bcff)
  }
})

test('a redirected cycle separates the path to pickup from the scoring leg', () => {
  const initial = plan(defaults, { mode: 'cycle', x: 0, z: 0, yaw: 0 })
  const approach = initial.phases.find((p) => p.name === 'To pickup')!
  const p = redirect(
    initial,
    (approach.start + approach.end) / 2,
    { ...defaults, source: 'high' },
    'cycle',
  )!
  const { trails, back, out, history } = setup()
  trails.plan(p, false)
  trails.show(true, true, true, true, true, 0.2)
  expect(back.visible).toBe(true)
  expect(back.geometry.drawRange.count).toBeGreaterThan(0)
  expect(out.visible || history.visible).toBe(false)
  trails.show(true, true, true, true, false, p.driveStart)
  expect(back.visible || history.visible).toBe(false)
  expect(out.visible).toBe(true)
  const pos = out.geometry.getAttribute('position')
  expect(pos.getX(22)).toBeCloseTo(p.pick[3], 4)
  expect(pos.getZ(22)).toBeCloseTo(p.pick[4], 4)
})

test('pickup hands its moving tail to Live, and reset clears both layers', () => {
  const p = plan(defaults, { mode: 'pickup', x: 0, z: 0, yaw: 0 })
  const { trails, tail, history } = setup()
  trails.plan(p, false)
  trails.show(true, true, true, true, false, p.total)
  const end = head(tail)
  trails.finish(p)
  trails.record(p.sample(p.total), p.c.piece, 800)
  trails.show(true, true, false, true, false, 0)
  expect(head(tail).distanceTo(end)).toBeLessThan(0.001)
  expect(history.geometry.drawRange.count).toBeGreaterThan(0)
  trails.reset()
  expect(tail.geometry.drawRange.count).toBe(0)
  expect(history.geometry.drawRange.count).toBe(0)
})
