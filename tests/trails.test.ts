import { expect, test } from 'bun:test'
import { Scene, Color, Mesh, Vector3, type ShaderMaterial, type BufferAttribute } from 'three'
import { DriveRibbon, speedColor, Trails, objectCenter } from '../src/2023/renderer/trails'
import {
  plan,
  defaults,
  fk,
  folded,
  GRID,
  BUMPER,
  DRIVE_SPEED,
  DRIVE_ACCEL,
  startingBase,
  type Plan,
  type Pose,
} from '../src/2023/motion'
import { stations, terrainHeight, terrainPose, maxTilt } from '../src/2023/terrain'
import { Match, nodeInfo, redirect } from '../src/2023/match'
import { Driver } from '../src/2023/drive'
import {
  contactReplay,
  observedDrive,
  restoreContact,
  type ContactData,
} from '../src/2023/contacts'
import { revise } from '../src/2023/rolling'
import { interval, type Intent } from '../src/2023/passing'
import { decisionPeriod } from '../src/2023/perception'
import { playback } from '../src/2023/rejoin'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'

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
  const at = { x: -5, z: 1, yaw: 0, vx: 0, vz: 0, omega: 0 }
  driver.read({ ...at, omega: -3.3 })
  expect(driver.sample().speed).toBeCloseTo(0, 7)
  expect(driver.wheels[0].rpm).toBeGreaterThan(0)
  driver.read({ ...at, vz: 0.4 })
  expect(driver.sample().speed).toBeCloseTo(0.4, 7)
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
    const stopped = p.phases.find((ph) => ph.name === 'Deploy')!.approach!.stop
    const dt = (stopped - p.driveStart) / 4000
    const midpoint = p.sample((p.driveStart + stopped) / 2).q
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
    trails.record({ ...p.sample(0), ...driver.sample() }, defaults.piece, x + 1)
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

// Move the landing and slow the future samples on the same lap clock.
function corrected(p: Plan, from: number, offset: number): Plan {
  return {
    ...p,
    sample(t) {
      const s = p.sample(t)
      if (t <= from) return s
      const v = Math.min(1, (t - from) / 0.52)
      const u = v * v * (3 - 2 * v)
      const q: Pose = [...s.q],
        cargo = [...s.cargo]
      q[4] += offset * u
      cargo[2] += offset * u
      return { ...s, q, cargo, speed: s.speed * (1 - 0.4 * u) }
    },
  }
}

function strip(mesh: Mesh) {
  const g = mesh.geometry
  const n = (g.drawRange.count / 24 + 1) * 5
  const values = (name: string) => {
    const a = g.getAttribute(name)
    return a.array.slice(0, n * a.itemSize)
  }
  return { positions: values('position'), colors: values('color'), arc: values('arcLength') }
}

function landing(mesh: Mesh) {
  const g = mesh.geometry
  const i = (g.drawRange.count / 24 - 4) * 5 + 2
  return {
    z: g.getAttribute('position').getZ(i),
    color: new Color().fromBufferAttribute(g.getAttribute('color'), i).getHex(),
  }
}

test('a correction moves one strip in place while the wheels and piece follow the new motion', () => {
  // A cube, because the bumps of the deck can shake a cone loose.
  const c = { ...defaults, piece: 'cube', col: 1, passage: 'station' } as const
  const score = plan(c, { mode: 'score', x: -6, z: 0, yaw: 0 })
  // End this test segment in motion so the cap has a measurable velocity.
  const p = {
    ...score,
    total: score.phases.find((s) => s.name === 'Deploy')!.approach!.stop - 0.55,
  }
  const from = 1.4
  const next = corrected(p, from, 0.5)
  const { trails, out, back, history, spare, tail } = setup()
  const show = (t: number) => trails.show(true, true, true, true, false, t, true)
  trails.plan(p, false)
  show(from)
  const before = strip(out),
    start = landing(out),
    initial = reveal(out)
  const arc = out.geometry.getAttribute('arcLength') as BufferAttribute
  const original = arc.version
  arc.clearUpdateRanges() // Simulate uploading the original strip.
  const calls: number[] = []
  trails.revise(
    {
      ...next,
      sample(t) {
        calls.push(t)
        return next.sample(t)
      },
    },
    from,
  )
  expect(Math.min(...calls)).toBeGreaterThanOrEqual(from)
  calls.length = 0
  show(from)
  expect(strip(out)).toEqual(before)
  expect(reveal(out)).toEqual(initial)
  expect(head(tail).distanceTo(objectCenter(next.sample(from), p.c.piece))).toBeLessThan(1e-5)
  expect(arc.version).toBe(original)
  const mid = from + 0.16
  // The scene says how far the deck leans under the line.
  const over = next.sample(mid)
  trails.tilts = terrainPose(over.q[3], over.q[4], over.yaw).tilts
  show(mid)
  expect(out.visible).toBe(true)
  expect(back.visible || history.visible || spare.visible).toBe(false)
  expect(landing(out).z).toBeCloseTo(start.z + 0.25, 5)
  expect(landing(out).color).toBe(speedColor(p.sample(p.total).speed * 0.8).getHex())
  const partial = strip(out)
  expect(arc.updateRanges[0].start).toBeGreaterThan(100 * 5)
  expect(reveal(out).front).toBeCloseTo(partial.arc.at(-21)!, 5)
  expect(reveal(out).glow).toBe(0)
  expect(reveal(out).fade).toBe(1)
  expect(partial.positions.slice(0, 100 * 5 * 3)).toEqual(before.positions.slice(0, 100 * 5 * 3))
  const s = next.sample(mid)
  expect(head(tail).distanceTo(objectCenter(s, p.c.piece))).toBeLessThan(0.002)
  const tilts = terrainPose(s.q[3], s.q[4], s.yaw).tilts
  expect(Math.abs(tilts[0])).toBeGreaterThan(0.05)
  const pos = out.geometry.getAttribute('position')
  for (let i = 0; i < partial.arc.length; i++)
    expect(pos.getY(i)).toBeCloseTo(terrainHeight(pos.getX(i), pos.getZ(i), tilts) + 0.013, 5)
  const inFlight = arc.version
  show(mid)
  expect(arc.version).toBe(inFlight)
  expect(calls).toEqual([from, mid, mid])
  show(from + 0.35)
  const target = setup()
  target.trails.plan(next, false)
  target.trails.tilts = trails.tilts
  target.trails.show(true, false, true, true, false, from + 0.35, true)
  expect(strip(out)).toEqual(strip(target.out))
  const settled = arc.version
  show(from + 0.5)
  expect(arc.version).toBe(settled)
  show(mid)
  expect(strip(out)).toEqual(partial)
})

test('overlapping revisions start at the visible curve and keep both legs on the lap clock', () => {
  const p = plan(defaults, { mode: 'cycle', x: 0, z: 0, yaw: 0 })
  const { trails, back, out, spare } = setup()
  const show = (t: number, animate = true) =>
    trails.show(true, false, true, true, t < p.grab, t, animate)
  const a = corrected(p, 1.5, 0.8)
  const b = corrected(a, 1.62, -1.1)
  trails.plan(p, false)
  show(1.5)
  const start = landing(back).z
  trails.revise(a, 1.5)
  show(1.62)
  const frozen = strip(back)
  expect(landing(back).z).toBeGreaterThan(start)
  expect(landing(back).z).toBeLessThan(start + 0.8)
  show(1.56)
  trails.revise({ ...a }, 1.56)
  show(1.62)
  expect(strip(back)).toEqual(frozen)
  trails.revise(b, 1.62)
  show(1.62)
  expect(strip(back)).toEqual(frozen)
  expect(spare.visible || out.visible).toBe(false)
  show(1.62, false)
  expect(landing(back).z).toBeCloseTo(start - 0.3, 5)
  show(1.62)
  expect(strip(back)).toEqual(frozen)
  show(p.grab)
  expect(landing(back).z).toBeCloseTo(start - 0.3, 5)
  expect(reveal(out).front).toBe(0)
  expect(out.geometry.getAttribute('position').getZ(22)).toBeCloseTo(b.sample(p.grab).q[4], 5)
  show(p.grab + 1.6)
  expect(back.visible || spare.visible).toBe(false)
  expect(landing(out).z).toBeCloseTo(b.sample(b.total).q[4], 5)
})

test('an unseen revision hands the corrected endpoint and the original history back to Live', () => {
  const p = plan(defaults, { mode: 'pickup', x: 0, z: 0, yaw: 0 })
  const next = corrected(p, 1.5, 0.35)
  const { trails, history, tail, out } = setup()
  const driver = new Driver()
  for (const x of [-0.96, 0]) {
    driver.pose = { x, z: 0, yaw: 0 }
    trails.record({ ...p.sample(0), ...driver.sample() }, p.c.piece, x + 1)
  }
  trails.plan(p, false)
  trails.revise(next, 1.5)
  trails.show(false, true, true, true, false, next.total, true)
  const end = head(tail)
  trails.finish(next)
  const pose = next.sample(next.total)
  trails.record(pose, p.c.piece, 50)
  trails.show(true, true, false, true, false, 0)
  expect(out.visible).toBe(false)
  expect(history.geometry.getAttribute('position').getX(22)).toBeCloseTo(-0.96, 5)
  expect(landing(history).z).toBeCloseTo(pose.q[4], 5)
  expect(head(tail).distanceTo(end)).toBeLessThan(0.001)
})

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
  expect(speed).toBeGreaterThan(0.1)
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
  // The game adds where the piece really is. Here it sits right in the hand.
  const frame = () => {
    const f = driver.sample()
    const { x, y } = fk(f.q, 'cube')
    const out = x - f.q[3]
    const cargo = [f.q[3] + Math.cos(f.yaw) * out, y, f.q[4] + Math.sin(f.yaw) * out]
    return { ...f, cargo, cargoYaw: f.yaw, roll: 0, bank: 0 }
  }
  const show = () => trails.show(true, true, false, true, false, 0)
  driver.pose = { x: 0.4, z: 0, yaw: Math.PI / 2 }
  trails.record(frame(), 'cube', 100)
  driver.pose.x += 0.2
  trails.record(frame(), 'cube', 100.1)
  show()
  expect(history.visible).toBe(true)
  expect(head(tail).x).toBeCloseTo(0.6, 5)
  const g = tail.geometry
  const count = g.drawRange.count
  expect(count).toBeGreaterThan(0)
  driver.held = true
  trails.record(frame(), 'cube', 100.2)
  show()
  expect(g.drawRange.count).toBe(count)
  driver.pose.z += 0.2
  const f = frame()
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

test('rewinding an observed pass clears the later steering and restores the original ribbon', () => {
  const raw = plan(
    { ...defaults, seed: 1414, row: 0, section: 1, col: 2 },
    { mode: 'score', x: -8.4, z: 2.13, yaw: 0 },
  )
  const { q } = raw.sample(1.53)
  const { plan: p } = observedDrive(raw, () => [{ x: q[3], z: q[4], vx: 0, vz: 0, yaw: 0 }])!
  const a = setup(),
    b = setup()
  a.trails.plan(p, false)
  b.trails.plan(p, false)
  const show = (item: typeof a, t: number, animate = true) =>
    item.trails.show(true, true, true, false, false, t, animate)
  show(a, 0.2)
  for (let i = 0; i < 130; i++) show(a, 0.2 + i / 60)
  const turn = strip(a.out)
  show(a, 0.44, false)
  show(b, 0.44, false)
  const early = strip(b.out)
  expect(early.positions.length).toBeGreaterThan(100)
  expect(turn).not.toEqual(early)
  expect(strip(a.out)).toEqual(early)
  show(a, p.total, false)
  show(a, 0.44, false)
  expect(strip(a.out)).toEqual(early)
})

// What the drive solver measured, for a stage whose plan is under test.
const driven = (p: Plan) => observedDrive(p, () => [])

test('an observed scoring splice replaces the abandoned lane on the exact command frame', () => {
  // The last two commands on the SF12 divider pass targeted nodes 11 and
  // 26, 3.35 m apart. Exercise the same playback splice between render ticks.
  const first = plan(
    { ...defaults, ...nodeInfo(11), seed: 204639954 },
    { mode: 'score', x: -9.6, z: 2.13, yaw: 0 },
  )
  const cut = 1.537
  const next = redirect(first, cut, { ...first.c, ...nodeInfo(26) }, 'score')!
  const p = playback([
    { start: 0, command: first, plan: { ...first, total: cut }, response: driven(first) },
    { start: cut, command: next, plan: next, response: driven(next) },
  ]).plan
  const a = setup(),
    b = setup()
  a.trails.plan(p, false)
  b.trails.plan(p, false)
  const show = (scene: typeof a, t: number, animate = true) =>
    scene.trails.show(true, false, true, true, false, t, animate)
  show(a, cut - 0.016)
  expect(landing(a.out).z).toBeCloseTo(first.dock[4], 5)
  const before = strip(a.out)
  show(a, cut)
  expect(landing(a.out).z).toBeCloseTo(next.dock[4], 5)
  expect(a.back.visible || a.history.visible || a.spare.visible).toBeFalse()
  const switched = strip(a.out)
  show(b, cut, false)
  expect(switched).toEqual(strip(b.out))
  const position = a.out.geometry.getAttribute('position') as BufferAttribute
  const version = position.version
  show(a, cut)
  expect(position.version).toBe(version)
  for (const dt of [0.017, 0.067, 0.12, 0.41, 1.11]) {
    show(a, cut + dt)
    expect(landing(a.out).z).toBeCloseTo(next.dock[4], 5)
    show(b, cut + dt, false)
    expect(strip(a.out)).toEqual(strip(b.out))
  }
  show(a, p.total)
  show(a, cut - 0.016)
  expect(strip(a.out)).toEqual(before)
  show(a, cut)
  expect(strip(a.out)).toEqual(switched)
})

test('an earlier stop in the unseen future cannot move either trail at the cursor', () => {
  const command = plan(defaults, { mode: 'score', x: -8.4, z: 2.13, yaw: 0 })
  const p: Plan = { ...command, observedAt: (t) => ({ plan: command, elapsed: t }) }
  const stop = 1.543
  const a = setup(),
    b = setup()
  a.trails.plan(p, false)
  b.trails.plan({ ...p, total: stop }, false)
  const draw = (scene: typeof a, t: number) => {
    scene.trails.show(true, true, true, false, false, t, true)
    const g = scene.tail.geometry
    const count = Math.max(...g.index!.array.slice(0, g.drawRange.count)) + 1
    return {
      drive: strip(scene.out),
      piece: g.getAttribute('position').array.slice(0, count * 3),
      colors: g.getAttribute('color').array.slice(0, count * 4),
    }
  }
  for (const t of [1.2, stop - 0.001, 0.617]) {
    expect(draw(a, t)).toEqual(draw(b, t))
    const tip = objectCenter(command.sample(t), command.c.piece)
    expect(head(a.tail).distanceTo(tip)).toBeLessThan(1e-6)
  }
})

function wheelRow(mesh: Mesh, s: ReturnType<Plan['sample']>) {
  const { driven } = (mesh.material as ShaderMaterial).uniforms
  const g = mesh.geometry
  const pos = g.getAttribute('position')
  const arc = g.getAttribute('arcLength')
  let i = 22
  while (i < (g.drawRange.count / 24 - 4) * 5 + 2 && arc.getX(i) < driven.value - 1e-6) i += 5
  expect(arc.getX(i)).toBeCloseTo(driven.value, 5)
  expect(pos.getX(i)).toBeCloseTo(s.q[3], 5)
  expect(pos.getZ(i)).toBeCloseTo(s.q[4], 5)
  return i
}

test('a local steering trial advances continuously through a knot and cannot move the driven strip', () => {
  const command = plan(defaults, { mode: 'score', x: -8.4, z: 2.13, yaw: 0 })
  const time = 0.8
  const draw = (side: number) => {
    const intent: Intent = {
      time,
      progress: time,
      goal: 1,
      knots: Array.from({ length: 24 }, (_, i) => {
        const dt = Math.max(0, i * interval - decisionPeriod)
        return {
          t: time + i * interval,
          rate: 1,
          x: 0,
          vx: 0,
          z: side * 2 * dt ** 2,
          vz: side * 4 * dt,
        }
      }),
    }
    const { trails, out } = setup()
    trails.plan(
      {
        ...command,
        observedAt: (t) => ({ plan: command, elapsed: t, drive: t, intent, since: t - time }),
      },
      false,
    )
    return (t: number) => {
      trails.show(true, false, true, true, false, t, false)
      const row = wheelRow(out, command.sample(t))
      const g = out.geometry
      const { forecast, driven } = (out.material as ShaderMaterial).uniforms
      const last = (g.drawRange.count / 24 - 4) * 5 + 2
      expect(forecast.value).toBeGreaterThan(0)
      expect(forecast.value + driven.value).toBeCloseTo(g.getAttribute('arcLength').getX(last), 5)
      return {
        z: landing(out).z,
        past: strip(out).positions.slice(0, (row + 3) * 3),
      }
    }
  }
  const t = time + interval
  const a = draw(1),
    b = draw(-1)
  const before = a(t - 1e-7),
    after = a(t + 1e-7)
  expect(before.z).toBeCloseTo(after.z, 5)
  const right = a(t),
    left = b(t)
  expect(right.past).toEqual(left.past)
  const until = t + 4 * decisionPeriod
  const z = command.sample(until).q[4]
  const bend = 2 * (until - time - decisionPeriod) ** 2
  expect(right.z).toBeCloseTo(z + bend, 5)
  expect(left.z).toBeCloseTo(z - bend, 5)
})

test('a shove cannot draw a connector back to the requested lane or erase measured motion', () => {
  const c = { ...defaults, seed: 0 }
  const raw = new Match().auto(c, startingBase(c))!
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf10m1')!,
  )
  let p = raw,
    t = 0,
    gap = 0
  // The first of these moments at which somebody still pushes it a metre off its line.
  for (const start of [20, 2, 38, 56, 47]) {
    traffic.now = start
    traffic.startPrepared()
    p = contactReplay(raw, traffic.world())!.plan
    gap = 0
    for (let now = 0; now < Math.min(p.total, p.drop); now += 1 / 60) {
      const view = p.observedAt!(now)
      const a = p.sample(now).q,
        b = view.plan.sample(view.drive ?? view.elapsed).q
      const d = Math.hypot(a[3] - b[3], a[4] - b[4])
      if (d > gap) {
        gap = d
        t = now
      }
    }
    if (gap > 1) break
  }
  expect(gap).toBeGreaterThan(1)
  const { trails, out } = setup()
  trails.plan(p, false)
  const draw = (time: number) => trails.show(true, false, true, false, false, time, true)
  draw(t)
  const row = wheelRow(out, p.sample(t))
  expect(row).toBeGreaterThan(22)
  expect(row).toBe((out.geometry.drawRange.count / 24 - 4) * 5 + 2)
  const actual = strip(out)
  draw(p.total)
  draw(t)
  expect(strip(out)).toEqual(actual)
})

test('the preview ends before the bumper would cross the wall, even at a crawl', () => {
  const x = GRID - BUMPER - 0.04
  const command = plan(defaults, { mode: 'score', x, z: 0, yaw: 0 })
  const intent: Intent = {
    time: 0,
    progress: 0,
    goal: 0,
    knots: Array.from({ length: 10 }, (_, i) => ({
      t: 0,
      rate: 0,
      x: 0.75 * interval * i,
      z: 0,
      vx: 0.75,
      vz: 0,
    })),
  }
  const { trails, out } = setup()
  trails.plan({ ...command, observedAt: () => ({ plan: command, elapsed: 0, intent }) }, false)
  trails.show(true, false, true, true, false, 0, false)
  const g = out.geometry
  const end = (g.drawRange.count / 24 - 4) * 5 + 2
  expect(g.getAttribute('position').getX(end)).toBeCloseTo(x + 0.75 * interval, 5)
  expect(g.getAttribute('position').getX(end) + BUMPER).toBeLessThan(GRID)
})

test('reversing within one ribbon row advances the measured distance on both visits', () => {
  const command = plan(defaults, { mode: 'score', x: -8.4, z: 2.13, yaw: 0 })
  const p: Plan = {
    ...command,
    sample(t) {
      const s = command.sample(t)
      const q: Pose = [...s.q]
      q[3] = -7.5 + 0.3 * Math.min(t, 0.12 - t)
      q[4] = 2.13
      return { ...s, q, speed: 0.3 }
    },
    observedAt: (t) => ({ plan: command, elapsed: t, drive: t }),
  }
  const { trails, out } = setup()
  trails.plan(p, false)
  for (const t of [0.036, 0.06, 0.084, 0.12, 0.036]) {
    trails.show(true, false, true, false, false, t, false)
    wheelRow(out, p.sample(t))
    expect((out.material as ShaderMaterial).uniforms.driven.value).toBeCloseTo(0.3 * t, 6)
  }
})

test('a clear steering packet ending midway over the assigned ramp keeps the issued dock', () => {
  const p = plan(
    { ...defaults, section: 1, col: 2 },
    {
      mode: 'score',
      x: -4,
      z: 0,
      yaw: 0,
      lanes: { Drive: 4 },
    },
  )
  const time = 0.8
  const intent: Intent = {
    time,
    progress: time,
    goal: 1,
    knots: Array.from({ length: 7 }, (_, i) => ({
      t: time + i * interval,
      rate: 1,
      x: 0,
      z: 0,
      vx: 0,
      vz: 0,
    })),
  }
  const { trails, out } = setup()
  trails.plan(
    {
      ...p,
      observedAt: (t) => ({
        plan: p,
        elapsed: t,
        drive: t,
        intent: t < time ? undefined : intent,
        since: t - time,
      }),
    },
    false,
  )
  for (const t of [time - 0.01, time, time + 0.03]) {
    trails.show(true, false, true, true, false, t, false)
    expect(landing(out).z).toBeCloseTo(p.dock[4], 5)
  }
})

test('an issued change of passage shows the real deck crossing immediately, including worker seeks', () => {
  const p = plan(
    { ...defaults, seed: 1414, row: 0, section: 1, piece: 'cube', col: 1 },
    { mode: 'score', x: -8.4, z: 2.13, yaw: 0 },
  )
  const station = stations[0]
  let data!: ContactData
  const result = observedDrive(
    p,
    () => [{ x: station.x, z: 2, yaw: 0, vx: 0, vz: 0 }],
    0,
    true,
    (recording) => (data = recording),
  )!
  const t = data.intents!.find((i) => i.passage !== undefined)!.time
  const worker = restoreContact(p, unpackContact(structuredClone(packContact(data))))
  function scene(plan: Plan) {
    const { trails, out } = setup()
    trails.plan(plan, false)
    return (now: number, animate: boolean) => {
      trails.show(true, false, true, true, false, now, animate)
      return out
    }
  }
  const local = scene(result.plan),
    replay = scene(worker.plan)
  const before = strip(local(t - 1e-5, true))
  const out = local(t, true)
  const pos = out.geometry.getAttribute('position')
  const row = wheelRow(out, result.plan.sample(t))
  let crossing = 0
  for (let i = row; i <= (out.geometry.drawRange.count / 24 - 4) * 5 + 2; i += 5) {
    if (Math.abs(pos.getX(i) - station.x) > 0.04) continue
    expect(Math.abs(pos.getZ(i) - station.z)).toBeLessThan(station.halfWidth - BUMPER)
    crossing++
  }
  expect(crossing).toBeGreaterThan(0)
  expect(landing(out).z).toBeCloseTo(p.dock[4], 5)
  replay(worker.plan.total, true)
  expect(strip(replay(t, false))).toEqual(strip(out))
  expect(strip(replay(t - 1e-5, false))).toEqual(before)
})

test('assisted recovery keeps the issued tip through 2 cm of slip, including packed reverse seeks', () => {
  // With a cube, because the engine can only start a cone at rest.
  const c = { ...defaults, piece: 'cube' as const, col: 1 }
  const raw = plan(c, { mode: 'score', x: -6, z: 0, yaw: 0 })
  const from = 0.82,
    h = 1 / 60
  const { q, yaw } = raw.sample(from)
  const a = raw.sample(from - 0.001).q,
    b = raw.sample(from + 0.001).q
  const own = {
    x: q[3],
    z: q[4] + 0.02,
    yaw,
    omega: 0,
    half: BUMPER,
    mass: 58,
    vx: (b[3] - a[3]) / 0.002,
    vz: (b[4] - a[4]) / 0.002,
  }
  let data!: ContactData
  const result = observedDrive(
    raw,
    () => [],
    from,
    true,
    (d) => (data = d),
    {
      own,
      peers: [],
      camera: { seed: 1414, elapsed: 0, frames: [] },
    },
    from + 0.25,
  )!
  const copy = restoreContact(raw, unpackContact(structuredClone(packContact(data))))
  const live = setup(),
    replay = setup()
  live.trails.plan(result.plan, false)
  replay.trails.plan(copy.plan, false)
  const at = (scene: typeof live, t: number, animate: boolean) => {
    scene.trails.show(true, false, true, true, false, t, animate)
    wheelRow(scene.out, result.plan.sample(t))
    return (scene.out.material as ShaderMaterial).uniforms.forecast.value as number
  }
  let previous = at(live, from, true)
  expect(previous).toBeGreaterThan(1)
  for (let i = 1; i <= 14; i++) {
    const t = from + i * h
    const length = at(live, t, true)
    expect(Math.abs(length - previous)).toBeLessThan(0.3)
    previous = length
  }
  expect(data.frames.some((f) => 'wheelRequest' in f || 'trackingError' in f)).toBeFalse()
  expect(data.trackingErrors?.length).toBe(data.wheelRequests!.length / 2)
  expect(copy.plan.observedAt!(from).trackingError).toBeUndefined()
  expect(copy.plan.observedAt!(from, true).trackingError).toBe(data.trackingErrors![0])
  const requestAt = (t: number) => copy.plan.observedAt!(t, true).wheelRequest
  expect(requestAt(from)).toBeDefined()
  expect(requestAt(from + h - 1e-9)).toEqual(requestAt(from))
  expect(requestAt(from + h)).toEqual(result.plan.observedAt!(from + h, true).wheelRequest)
  expect(requestAt(from + h)).not.toEqual(requestAt(from))
  for (const i of [12, 7, 0, 4, 13, 7]) {
    const t = from + i * h
    replay.trails.show(false, false, true, true, false, t, true)
    expect(at(replay, t, false)).toBe(at(live, t, true))
    expect(strip(replay.out)).toEqual(strip(live.out))
  }
})

test('without wheel requests a tracking error tapers the trial before it loses the lane', () => {
  const raw = plan(defaults, { mode: 'score', x: -6, z: 0, yaw: 0 })
  const p: Plan = {
    ...raw,
    sample(t) {
      const s = raw.sample(t)
      const q: Pose = [...s.q]
      q[4] += Math.max(0, Math.min(0.034, t - 0.8))
      return { ...s, q }
    },
    observedAt: (t) => ({ plan: raw, elapsed: t, drive: t }),
  }
  const { trails, out } = setup()
  trails.plan(p, false)
  let last = 0
  for (let mm = 16; mm <= 34; mm++) {
    const t = 0.8 + mm / 1000
    trails.show(true, false, true, true, false, t, false)
    wheelRow(out, p.sample(t))
    const next = (out.material as ShaderMaterial).uniforms.forecast.value
    if (mm === 16) expect(next).toBeGreaterThan(1)
    else expect(Math.abs(last - next)).toBeLessThan(0.2)
    last = next
  }
  expect(last).toBe(0)
})

test('the issued wheel request brakes on the command tick and can slide only along a clear wall', () => {
  const p = plan(defaults, { mode: 'score', x: -5, z: 0, yaw: 0 })
  const cut = 0.5
  const { trails, out } = setup()
  const drive = (x: number, vz: number) => {
    trails.plan(
      {
        ...p,
        sample(t) {
          const s = p.sample(t)
          const q: Pose = [...s.q]
          q[3] = x + 2.9 * Math.min(t - cut, 0)
          q[4] = vz * Math.min(t - cut, 0)
          return { ...s, q, yaw: 0, speed: Math.hypot(2.9, vz) }
        },
        observedAt: (t) => ({
          plan: p,
          elapsed: t,
          drive: t,
          twist: { vx: 2.9, vz, omega: 0 },
          wheelRequest: { vx: t < cut || vz ? 2 : -1.65, vz },
        }),
      },
      false,
    )
  }
  const draw = (t: number) => {
    trails.show(true, false, true, false, false, t, false)
    const g = out.geometry,
      last = (g.drawRange.count / 24 - 4) * 5 + 2
    const points = g.getAttribute('position')
    return [points.getX(last), points.getZ(last)]
  }
  drive(-5, 0)
  const before = draw(cut - 1e-8)
  expect(draw(cut)[0]).toBeCloseTo(-5 + 2.9 * 0.4 - 0.5 * 5.7 * 0.4 ** 2, 4)
  expect(before[0]).toBeGreaterThan(-4.15)
  expect(draw(cut - 1e-8)).toEqual(before)
  drive(GRID - BUMPER - 0.04, 2)
  const [x, z] = draw(cut)
  expect(x + BUMPER).toBeCloseTo(GRID, 5)
  expect(z).toBeGreaterThan(0.75)
})

test('a joined replay selects the wheel request on the absolute issue tick', () => {
  const raw = plan(defaults, { mode: 'score', x: -6, z: 0, yaw: 0 })
  const start = 1.9680239112898943,
    h = 1 / 60,
    at = start + 2 * h
  expect(at - start).toBeLessThan(2 * h)
  const own = { x: -6, z: 0, yaw: 0, vx: 0, vz: 0, omega: 0, mass: 58, half: BUMPER }
  const { tape, time } = raw.recorded(0)
  const data: ContactData = {
    tape,
    piece: { origin: time, notes: [] },
    start: 0,
    from: 0,
    maxOffset: 0,
    unaligned: Infinity,
    times: [0, h, 2 * h, 3 * h],
    frames: [0, 1, 2, 3].map(() => ({ own, peers: [], maxOffset: 0 })),
    wheelRequests: new Float64Array([0, 0, 0, 3, 0, -3, 0, -3]),
    trackingErrors: new Float32Array([0, 3, Infinity, 3]),
  }
  const packed = packContact({
    ...data,
    wheelRequests: data.wheelRequests!.slice(),
    trackingErrors: data.trackingErrors!.slice(),
  })
  const copy = unpackContact(
    structuredClone(packed, {
      transfer: [
        packed.samples.buffer,
        packed.wheelRequests!.buffer,
        packed.trackingErrors!.buffer,
      ],
    }),
  )
  for (const record of [data, copy]) {
    const response = restoreContact(raw, record)
    const p = playback([
      { start: 0, command: raw, plan: { ...raw, total: start }, response: driven(raw) },
      { start, command: raw, plan: response.plan, response: { ...response, news: undefined } },
    ]).plan
    const { trails, out } = setup()
    trails.plan(p, false)
    for (const dt of [1e-9, 0, -Number.EPSILON, Number.EPSILON, -1e-9, 0]) {
      const t = at + dt
      expect(p.observedAt!(t).wheelRequest).toBeUndefined()
      expect(p.observedAt!(t, true).wheelRequest?.vz).toBe(dt < 0 ? 3 : -3)
      expect(p.observedAt!(t, true).trackingError).toBe(dt < 0 ? 3 : Infinity)
      trails.show(true, false, true, true, false, t, dt > 0)
      wheelRow(out, p.sample(t))
      expect(landing(out).z).toBeCloseTo(own.z + (dt < 0 ? 1 : -1) * 0.456, 3)
    }
  }
})

test('a tracked braking phase keeps its issued deceleration through a small encoder correction', () => {
  const first = plan(defaults, { mode: 'cycle', x: -6, z: 0, yaw: 0 })
  const brake = {
    ...first.phases[0],
    name: 'Redirect' as const,
    start: 0,
    end: 0.6,
    at: (t: number): Pose => [0, 0, 0, -6 + 3 * t - 2.875 * t * t, 0],
    speed: (t: number) => 3 - 5.75 * t,
    yaw: () => 0,
  }
  const issued = { ...first, phases: [brake, ...first.phases.slice(1)] }
  const t = 0.009
  const { trails, out } = setup()
  const draw = (vx?: number, offset = 0, error?: number, intent?: Intent) => {
    trails.plan(
      {
        ...first,
        total: 0.45,
        req: { ...first.req, mode: 'score' },
        sample(time) {
          const q = brake.at(time)
          q[4] += offset
          return { ...first.sample(time), q, speed: brake.speed(time), yaw: 0 }
        },
        observedAt: (time) => ({
          plan: issued,
          elapsed: time,
          drive: time,
          twist: { vx: brake.speed(time), vz: 0, omega: 0 },
          wheelRequest: vx === undefined ? undefined : { vx, vz: 0 },
          trackingError: error ?? (vx === undefined ? undefined : Math.abs(vx - brake.speed(time))),
          intent,
          since: time,
        }),
      },
      false,
    )
    trails.show(true, false, true, true, false, t, false)
    const g = out.geometry,
      i = (g.drawRange.count / 24 - 4) * 5 + 2
    return g.getAttribute('position').getX(i)
  }
  const tracked = brake.speed(1 / 60) + 0.00021
  expect(draw(tracked)).toBe(draw())
  expect(draw(-2)).toBeCloseTo(brake.at(t)[3] + 0.4 * brake.speed(t) - 0.456, 5)
  expect(draw(4)).toBeGreaterThan(brake.at(t + 0.4)[3] + 0.5)
  expect(draw(tracked, 0.034)).toBeGreaterThan(brake.at(t + 0.4)[3] + 0.4)
  // A still-active trial may be tracked on any phase. An independent
  // steering override wins even when its first velocity is identical.
  issued.phases[0] = { ...brake, name: 'To pickup' }
  const intent: Intent = {
    time: 0,
    progress: 0,
    goal: 1,
    knots: Array.from({ length: 11 }, (_, i) => ({
      x: 0,
      z: 0,
      vx: 0,
      vz: 0,
      t: i * interval,
      rate: 1,
    })),
  }
  const speed = brake.speed(t)
  const trial = draw(undefined, 0, undefined, intent)
  expect(draw(speed, 0, 0, intent)).toBe(trial)
  expect(draw(speed, 0, Infinity, intent)).toBeGreaterThan(trial + 0.4)
  for (const velocity of [false, true]) {
    let prior = trial
    for (let mm = 0; mm <= 34; mm++) {
      const gap = mm / 1000
      const tip = draw(speed, velocity ? 0 : gap, velocity ? gap / decisionPeriod : 0, intent)
      expect(Math.abs(tip - prior)).toBeLessThan(0.05)
      prior = tip
    }
    expect(prior).toBeGreaterThan(trial + 0.4)
  }
})

test('a revised pickup can clear a guard on the bumper diagonal without losing the passage', () => {
  const p = plan(defaults, { mode: 'score', x: -6, z: 0, yaw: 0 })
  const station = stations[0]
  const x = station.x - station.guardHalfLength,
    z = station.z - station.halfWidth
  const issue = 0.1,
    end = 1.1,
    yaw = Math.PI / 4
  const intent: Intent = {
    time: 0,
    progress: 0,
    goal: 1,
    passage: 2,
    knots: Array.from({ length: 23 }, (_, i) => ({
      t: i * interval,
      rate: 1,
      x: 0,
      z: 0,
      vx: 0,
      vz: 0,
    })),
  }
  // The tucked chassis passes diagonally outside the lower guard. A small
  // throw correction moves the same passage inside its axis-aligned box.
  function show(distance: number, override = false, tilted = false) {
    const at = (t: number) => {
      const u = tilted ? 0.225 + (t - 0.6) * 0.16 : (t - 0.6) * 0.3
      return folded(x - distance * Math.SQRT1_2 - u, z - distance * Math.SQRT1_2 + u)
    }
    const phase = {
      ...p.phases[0],
      name: 'To pickup',
      start: 0,
      end,
      at,
      loaded: false,
      yaw: () => yaw,
      speed: () => (tilted ? 0.16 : 0.3) * Math.SQRT2,
    }
    const base: Plan = {
      ...p,
      req: { mode: 'cycle', x: at(0)[3], z: at(0)[4], yaw },
      phases: [phase],
      grab: end,
      total: end,
      sample: (t) => ({ ...p.sample(t), q: at(t), phase, yaw, held: false, speed: phase.speed() }),
    }
    const revised = revise(base, [
      { leg: 0, from: issue, until: end, x: 0.05, z: 0.05, reason: 'throw' },
    ])
    const { trails, back } = setup()
    trails.plan(
      {
        ...base,
        observedAt: (t) => ({
          plan: t < issue ? base : revised,
          elapsed: t,
          drive: t,
          since: t,
          intent,
          wheelRequest: override ? { vx: -0.3, vz: 0.3 } : undefined,
          trackingError: override ? Infinity : undefined,
        }),
      },
      false,
    )
    return (t: number) => {
      trails.show(true, false, true, true, true, t, false)
      return landing(back).z
    }
  }
  const draw = show(0.94)
  const before = draw(issue - 1e-8)
  expect(before).toBeCloseTo(z - 0.94 * Math.SQRT1_2 + 0.15, 5)
  expect(draw(issue)).toBeCloseTo(before, 5)
  expect(draw(issue + 0.017)).toBeCloseTo(before, 5)
  expect(draw(issue - 1e-8)).toBe(before)
  expect(show(0.94, true)(issue)).toBeLessThan(before - 0.1)
  const touch = BUMPER + 0.05 * Math.SQRT2
  for (const gap of [touch, touch - 0.02]) {
    const middle = z - gap * Math.SQRT1_2
    expect(show(gap)(issue)).toBeLessThan(middle)
    // Here the minimum-width square passes. The angled bumper still hits.
    expect(show(gap, false, true)(issue)).toBeLessThan(middle + 0.225)
  }
})
