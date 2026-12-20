import { expect, test } from 'bun:test'
import { clearance, otherHalf } from '../src/2023/avoidance'
import { pathCost } from '../src/2023/availability'
import { LiveContact, observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { pickupRequest } from '../src/2023/loading'
import { fromBase, redirect } from '../src/2023/match'
import { Perception } from '../src/2023/perception'
import { rejoin } from '../src/2023/rejoin'
import { scoreRequest } from '../src/2023/scoring'
import { switchField } from '../src/2023/switching'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { Driver } from '../src/2023/drive'
import { clearExit, constrainField } from '../src/2023/fieldContact'
import {
  FIELD_CENTER_X,
  FIELD_MAX_Z,
  FIELD_MIN_Z,
  HIGH_X,
  GRID,
  stations,
} from '../src/2023/fieldLayout'
import {
  BUMPER,
  defaults,
  extent,
  folded,
  withdrawFrom,
  blocked,
  type Pose,
  plan,
  brakeTail,
  inside,
  plannedBumperClear,
  DRIVE_SPEED,
  type Plan,
} from '../src/2023/motion'
import { fieldBarriers, fieldClear } from '../src/2023/navigation'
import type { Base, Twist } from '../src/2023/physics'

const { abs, min, max, hypot, cos, sin, PI } = Math
const mirror = (x: number) => 2 * FIELD_CENTER_X - x
const dt = 1 / 180
type Bumper = Base & Twist & { half: number }
type Vertex = [number, number]
type Box = [number, number, number, number]
// Independent inside faces in metres, including the forbidden scoring bay.
const boxes: Box[] = [
  [-0.411, GRID, 2.739, 2.752],
  [mirror(GRID), mirror(-0.411), 2.739, 2.752],
  [HIGH_X, mirror(GRID), -3, 2.74],
]
for (const center of [-0.938274, -9.706926])
  for (const z of [-1.239382, 1.224418])
    boxes.push([center - 0.6604, center + 0.6604, z, z + 0.00635])

// Derive normals and extrema from polygon vertices, independently of the
// support-radius calculations in the solver.
function gap({ x, z, yaw, half }: Base & { half: number }) {
  const u = half * cos(yaw),
    v = half * sin(yaw)
  const corners: Vertex[] = [
    [x - u + v, z - v - u],
    [x + u + v, z + v - u],
    [x + u - v, z + v + u],
    [x - u - v, z - v + u],
  ]
  let free = Infinity
  for (const [x, z] of corners)
    free = min(free, x - HIGH_X, GRID - x, z - FIELD_MIN_Z, FIELD_MAX_Z - z)
  for (const [a, b, c, d] of boxes) {
    const obstacle: Vertex[] = [
      [a, c],
      [b, c],
      [b, d],
      [a, d],
    ]
    let distance = -Infinity
    for (const polygon of [corners, obstacle])
      for (let i = 0; i < 2; i++) {
        const dx = polygon[i + 1][0] - polygon[i][0],
          dz = polygon[i + 1][1] - polygon[i][1]
        const project = ([x, z]: Vertex) => (dz * x - dx * z) / hypot(dx, dz)
        const l = corners.map(project),
          r = obstacle.map(project)
        distance = max(distance, min(...l) - max(...r), min(...r) - max(...l))
      }
    free = min(free, distance)
  }
  return free
}
function sweepGap(a: Base, b: Bumper, n = 24) {
  let closest = Infinity
  for (let i = 0; i <= n; i++) {
    const t = i / n
    closest = min(
      closest,
      gap({
        x: a.x + t * (b.x - a.x),
        z: a.z + t * (b.z - a.z),
        yaw: a.yaw + t * (b.yaw - a.yaw),
        half: b.half,
      }),
    )
  }
  return closest
}
function move(b: Bumper, t: number): Bumper {
  return { ...b, x: b.x + t * b.vx, z: b.z + t * b.vz, yaw: b.yaw + t * b.omega }
}

test('static contact uses the same guard dimensions and leaves the ramp entrances open', () => {
  for (const [i, box] of fieldBarriers.entries())
    for (const [j, v] of box.entries()) expect(v).toBeCloseTo(boxes[i][j], 10)
  expect(fieldBarriers.length).toBe(boxes.length)
  for (const s of stations)
    for (const vx of [-4, 4]) {
      const a = { x: s.x - 0.42 * vx, z: s.z, yaw: PI / 4, vx, vz: 0, omega: 0, half: BUMPER }
      const b = move(a, 0.84),
        before = { ...b }
      constrainField(b, a)
      expect(b).toEqual(before)
    }
})

test('recorded guard near misses clear the rotated bumper even inside the planner envelope', () => {
  // Pre-projection poses from SF12 lap 3, then public d01 and d03.
  for (const [x, z, yaw, vx, vz, omega, free] of [
    [-2.2243, 1.74196, 0.69617, 1.88728, 1.30038, 0.64297, 0.34259],
    [-2.21998, 1.8606, 0.79681, 3.40287, 0.79971, -2.79938, 0.43371],
    [0.31204, 0.74557, 1.98743, -1.12796, 0.87796, 1.46577, 0.22576],
    [-2.21592, -0.68872, 0.54135, 4.08996, 0.04284, -1.03564, 0.3337],
  ])
    for (const side of [1, -1]) {
      const b = {
        x: side > 0 ? x : mirror(x),
        z,
        yaw: side * yaw,
        vx: vx * side,
        vz,
        omega: omega * side,
        half: BUMPER,
      }
      const before = { ...b }
      expect(fieldClear(b.x, z, extent(yaw))).toBeFalse()
      expect(gap(b)).toBeCloseTo(free, 4)
      constrainField(b, move(b, -dt))
      constrainField(b)
      expect(b).toEqual(before)
    }
})

test('an exposed tool retains the reserved corner clearance during a shove', () => {
  const a = {
    x: -2.26,
    z: 1.74,
    yaw: 0.7,
    vx: 3,
    vz: 0.1,
    omega: 0.8,
    half: BUMPER,
  }
  const free = move(a, 0.024)
  const protectedPose = { ...free }
  expect(fieldClear(a.x, a.z, extent(a.yaw))).toBeTrue()
  expect(gap(free)).toBeGreaterThan(0.3)
  constrainField(protectedPose, a, true)
  expect(protectedPose.vx).toBe(0)
  expect(protectedPose.vz).toBe(a.vz)
  for (let i = 0; i <= 24; i++) {
    const u = i / 24
    const x = a.x + (protectedPose.x - a.x) * u
    const z = a.z + (protectedPose.z - a.z) * u
    const yaw = a.yaw + (protectedPose.yaw - a.yaw) * u
    expect(fieldClear(x, z, extent(yaw))).toBeTrue()
  }
  constrainField(free, a)
  expect(free).toEqual(move(a, 0.024))
})

test('the recorded top and bottom rail impacts retain the normal stop and tangential motion', () => {
  for (const b of [
    { x: -6.4844, z: 4.78401, yaw: 1.47308, vx: -1.4202, vz: 2.3753, omega: 0.15016, half: BUMPER },
    {
      x: -1.87856,
      z: -2.12808,
      yaw: -5.72985,
      vx: 3.39992,
      vz: -2.48488,
      omega: -1.82462,
      half: BUMPER,
    },
  ]) {
    const a = move(b, -dt),
      { x, vx, yaw, omega } = b
    expect(gap(b)).toBeLessThan(0)
    constrainField(b, a)
    expect(b).toEqual({ x, vx, yaw, omega, half: BUMPER, vz: 0, z: b.z })
    expect(gap(b)).toBeCloseTo(0, 10)
    expect(sweepGap(a, b)).toBeGreaterThan(-1e-8)
  }
})

test('a guard or divider tip bears on the correct bumper face and permits sliding away', () => {
  for (const half of [BUMPER, otherHalf])
    for (const [i, [a, b, c, d]] of boxes.entries()) {
      if (i === 2) continue
      for (const sx of [-1, 1])
        for (const sz of [-1, 1]) {
          if ((i === 0 && sx === 1) || (i === 1 && sx === -1)) continue
          const nx = sx * Math.SQRT1_2,
            nz = sz * Math.SQRT1_2
          const x = sx > 0 ? b : a,
            z = sz > 0 ? d : c
          const q = {
            x: x + nx * half,
            z: z + nz * half,
            yaw: PI / 4,
            vx: -2 * nx - nz,
            vz: -2 * nz + nx,
            omega: 0,
            half,
          }
          const start = move(q, -dt),
            end = move(q, dt)
          constrainField(end, start)
          expect(end.vx).toBeCloseTo(-nz, 9)
          expect(end.vz).toBeCloseTo(nx, 9)
          expect(end.x).toBeCloseTo(q.x - nz * dt, 9)
          expect(end.z).toBeCloseTo(q.z + nx * dt, 9)
          expect(sweepGap(start, end)).toBeGreaterThan(-1e-8)
          const leaving = { ...q, vx: nx, vz: nz }
          const overlap = move(leaving, -0.001)
          constrainField(overlap)
          expect(overlap.vx).toBe(nx)
          expect(overlap.vz).toBe(nz)
          expect(gap(overlap)).toBeCloseTo(0, 9)
          const tangent = {
            x: x + sx * half,
            z: z + sz * half,
            yaw: 0,
            vx: -sx,
            vz: 0,
            omega: 0,
            half,
          }
          constrainField(tangent)
          expect(tangent.vx).toBe(-sx)
        }
    }
})

test('a short diagonal corner cut, a fast crossing and a full turn cannot tunnel between clear endpoints', () => {
  const half = BUMPER
  const cornerX = -1.598674,
    cornerZ = 1.230768
  const spin = { vx: 0, vz: 0, omega: 2 * PI, yaw: PI / 4, half }
  for (const a of [
    {
      x: cornerX - half - 0.01,
      z: cornerZ + half - 0.02,
      vx: 0.03,
      vz: 0.03,
      yaw: 0,
      omega: 0,
      half,
    },
    { x: -1, z: 0.55, vx: 0, vz: 1.4, yaw: 0, omega: 0, half },
    { x: cornerX - 0.385, z: cornerZ + 0.385, ...spin },
    { x: -5, z: FIELD_MAX_Z - 0.55, ...spin, yaw: 0, omega: -2 * PI },
  ]) {
    const b = move(a, 1)
    expect(gap(a)).toBeGreaterThan(0)
    expect(gap(b)).toBeGreaterThan(0)
    expect(sweepGap(a, b, 96)).toBeLessThan(-0.001)
    constrainField(b, a)
    expect(sweepGap(a, b, 96)).toBeGreaterThan(-1e-8)
    if (a.omega) {
      expect(abs(b.yaw - a.yaw)).toBeLessThan(PI / 4)
      expect(b.omega).toBe(0)
    }
  }
})

test('the guard stops a sustained external push on either chassis without passing through the bumper', () => {
  const x = stations[0].x,
    z = 1.224418
  for (const ownAgainstGuard of [true, false]) {
    const d = new Driver(),
      world = new LiveContact()
    d.held = true
    const front = z - (ownAgainstGuard ? BUMPER : otherHalf) - 0.01
    const rear = front - BUMPER - otherHalf - 0.012
    d.pose = { x, z: ownAgainstGuard ? front : rear, yaw: 0 }
    d.twist = { vx: 0, vz: ownAgainstGuard ? 0 : 2, omega: 0 }
    const at = (t: number) => [
      { x, z: ownAgainstGuard ? rear + 2 * t : front, vx: 0, vz: ownAgainstGuard ? 2 : 0, yaw: 0 },
    ]
    const keys = new Set(ownAgainstGuard ? [] : ['KeyS'])
    let contact = false
    for (let i = 0; i < 90; i++) {
      const prior = d.pose
      d.step(defaults, keys, dt, undefined, (t, h) => world.advance(d, defaults, at, i * dt + t, h))
      const b = world.peers![0]
      expect(gap({ ...d.pose, half: BUMPER })).toBeGreaterThan(-1e-8)
      expect(gap(b)).toBeGreaterThan(-1e-8)
      expect(clearance(d.pose, b)).toBeGreaterThan(-0.002)
      expect(hypot(d.pose.x - prior.x, d.pose.z - prior.z)).toBeLessThan(0.03)
      contact ||= !!world.last
    }
    expect(contact).toBeTrue()
    expect(ownAgainstGuard ? d.pose.z + BUMPER : world.peers![0].z + otherHalf).toBeCloseTo(z, 7)
  }
})

test('independent polygon sweeps cover glancing and rotating steps on both sides of the field', () => {
  let state = 107739
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const signed = (scale: number) => (2 * random() - 1) * scale
  let hits = 0,
    misses = 0
  for (let i = 0; i < 960; i++) {
    const [x1, x2, z1, z2] = boxes[i % boxes.length]
    const x = random() < 0.5 ? x1 : x2,
      z = random() < 0.5 ? z1 : z2
    const half = i % 2 ? BUMPER : otherHalf,
      angle = signed(PI),
      r = half + 0.12 + signed(0.17)
    const a = {
      x: x + r * cos(angle),
      z: z + r * sin(angle),
      yaw: signed(2 * PI),
      half,
      vx: signed(5),
      vz: signed(5),
      omega: signed(12),
    }
    if (gap(a) < 0) continue
    const b = move(a, [dt, 0.01, 0.05, 0.12][i % 4]),
      prior = { ...b }
    const raw = sweepGap(a, b, 16)
    constrainField(b, a)
    expect(sweepGap(a, b, 24)).toBeGreaterThan(-1.1e-8)
    expect(hypot(b.vx, b.vz)).toBeLessThanOrEqual(hypot(a.vx, a.vz) + 1e-9)
    expect(abs(b.omega)).toBeLessThanOrEqual(abs(a.omega))
    if (raw < -0.0001) hits++
    // A lower bound using travel to the nearest reference sample.
    const radius =
      (hypot(prior.x - a.x, prior.z - a.z) + half * Math.SQRT2 * abs(prior.yaw - a.yaw)) / 32
    if (raw > radius) {
      expect(b).toEqual(prior)
      misses++
    }
  }
  expect(hits).toBeGreaterThan(30)
  expect(misses).toBeGreaterThan(90)
})

test('Live preserves a clean diagonal pass, time continuity, and heading through a gyro wrap', () => {
  const d = new Driver(),
    world = new LiveContact()
  d.held = true
  d.pose = { x: -2.21998, z: 1.8606, yaw: 0.79681 }
  d.twist = { vx: 3.40287, vz: 0.79971, omega: -2.79938 }
  const prior = d.pose
  d.step(defaults, new Set(['KeyD', 'KeyQ']), dt, undefined, (t, h) =>
    world.advance(d, defaults, () => [], t, h),
  )
  expect(d.pose.x - prior.x).toBeGreaterThan(0.018)
  expect(hypot(d.twist.vx - 3.40287, d.twist.vz - 0.79971)).toBeLessThan(0.035)
  const wrap = new Driver(),
    contacts = new LiveContact()
  wrap.held = true
  wrap.pose = { x: -5, z: FIELD_MAX_Z - 0.51, yaw: PI - 0.004 }
  wrap.twist = { vx: 0, vz: 0, omega: 0.45 }
  for (let i = 0; i < 4; i++)
    wrap.step(defaults, new Set(['KeyE', 'ShiftLeft']), dt, undefined, (t, h) =>
      contacts.advance(wrap, defaults, () => [], i * dt + t, h),
    )
  expect(wrap.pose.yaw).toBeCloseTo(-PI + 0.006, 9)
  expect(wrap.twist.omega).toBeCloseTo(0.45, 10)
})

test('the public d08 and d01 near misses become real impacts only after the remaining approach', () => {
  for (const [x, z, yaw, vx, vz, omega, clear, tick] of [
    [-2.21175, 1.7881, 0.5958, 3.64132, -0.45179, -1.89945, 0.35449, 33],
    [0.31204, 0.74557, 1.98743, -1.12796, 0.87796, 1.46577, 0.22576, 39],
  ]) {
    const a = { x, z, yaw, vx, vz, omega, half: BUMPER }
    expect(gap(a)).toBeCloseTo(clear, 4)
    expect(fieldClear(x, z, extent(yaw))).toBeFalse()
    let b = move(a, -dt)
    for (let i = 0; i <= tick; i++) {
      const previous = b
      b = move(a, i * dt)
      const raw = { ...b }
      constrainField(b, previous)
      if (i < tick) {
        expect(gap(raw)).toBeGreaterThan(0)
        expect(b).toEqual(raw)
      } else {
        expect(gap(raw)).toBeLessThan(0)
        expect(hypot(b.vx - vx, b.vz - vz)).toBeGreaterThan(1)
        const swept = { ...raw }
        constrainField(swept, a)
        expect(swept.vx).toBeCloseTo(b.vx, 7)
        expect(swept.vz).toBeCloseTo(b.vz, 7)
        expect(sweepGap(a, swept, 120)).toBeGreaterThan(-1.1e-8)
      }
      expect(sweepGap(previous, b, 6)).toBeGreaterThan(-1.1e-8)
    }
  }
})

const deep = { x: -1.98, z: 1.59, yaw: 0.7854 }
const cases = [
  { x: -2.2243, z: 1.74196, yaw: 0.69617, vx: 1.88728, vz: 1.30038, omega: 0.64297 },
  { x: 0.31204, z: 0.74557, yaw: 1.98743, vx: -1.12796, vz: 0.87796, omega: 1.46577 },
  { x: -2.21175, z: 1.7881, yaw: 0.5958, vx: 3.64132, vz: -0.45179, omega: -1.89945 },
  { ...deep, vx: 0.8, vz: 0.5, omega: 0.4 },
]
function priorPlan(b: Bumper) {
  const raw = plan(defaults, { mode: 'score', x: 0.95, z: 0, yaw: 0 })
  return {
    ...raw,
    total: 0,
    sample(t: number) {
      const { x, z, yaw } = move(b, t)
      return { ...raw.sample(0), q: folded(x, z), yaw }
    },
  }
}

function checkDeparture(p: Plan, b: Base) {
  let previous = p.sample(0)
  expect(previous.q.slice(3)).toEqual([b.x, b.z])
  expect(previous.yaw).toBe(b.yaw)
  expect(pathCost(p, { time: 0, tracks: [], predict: () => [] }, 1)).toBeFinite()
  let closest = 1,
    overspeed = 0,
    largest = 0,
    exposed = false
  const h = 1 / 720
  for (let k = 1; k <= 720; k++) {
    const s = p.sample(k * h)
    const rate = hypot(s.q[3] - previous.q[3], s.q[4] - previous.q[4]) / h
    largest = max(largest, rate)
    overspeed = max(overspeed, rate - max(s.speed, previous.speed))
    closest = min(closest, gap({ x: s.q[3], z: s.q[4], yaw: s.yaw, half: BUMPER }))
    if (s.phase.measuredExit && !inside(s.q, p.c.piece, s.held)) exposed = true
    previous = s
  }
  expect(exposed).toBeFalse()
  expect(closest).toBeGreaterThan(-1.1e-8)
  expect(largest).toBeLessThanOrEqual(DRIVE_SPEED + 1e-6)
  expect(overspeed).toBeLessThan(0.0001)
}

test('a measured stop keeps the actual pose, brakes through real contact and rejoins the reserved route', () => {
  for (const [i, q] of cases.entries()) {
    const b = { ...q, half: BUMPER }
    const prior = priorPlan(b)
    const request = i % 2 ? pickupRequest(prior) : scoreRequest(prior)
    const brake = request.brake!
    expect(brake.vx).toBeCloseTo(b.vx, 9)
    expect(brake.vz).toBeCloseTo(b.vz, 9)
    expect(brake.omega).toBeCloseTo(b.omega, 9)
    expect(brake.phase.at(0)).toEqual(folded(b.x, b.z))
    expect(brake.phase.yaw(0)).toBe(b.yaw)
    const next = plan(defaults, request)
    checkDeparture(next, b)
    const restored = plan(defaults, request, structuredClone(next.prepared))
    for (const t of [0, dt, 0.18, brake.phase.end, 1])
      expect(restored.sample(t).q).toEqual(next.sample(t).q)
  }
})

test('Live and repeated redirects leave a legal corner without snapping to the envelope', () => {
  for (const sign of [1, -1]) {
    const b = { x: sign === 1 ? deep.x : mirror(deep.x), z: deep.z, yaw: deep.yaw * sign }
    const p = fromBase(defaults, b, true)
    checkDeparture(p, b)
    expect(p.phases[0].name).toBe('Turn space')
    expect(p.phases[0].peak).toBeLessThanOrEqual(1)
    const end = p.sample(p.phases[0].end)
    expect(fieldClear(end.q[3], end.q[4], extent(end.yaw))).toBeTrue()
    const s = p.sample(0.04)
    const again = redirect(p, 0.04, defaults, 'score')!
    checkDeparture(again, { x: s.q[3], z: s.q[4], yaw: s.yaw })
    const brake = brakeTail(defaults, b.x, b.z, b.yaw, -0.35 * sign, 0.35, true)
    expect(brake).toBeDefined()
    checkDeparture(plan(defaults, { ...b, mode: 'score', brake }), b)
    // The ordinary route cannot inherit a measured departure exemption.
    expect(
      plannedBumperClear(p.sample(0).q, b.yaw, { ...p.phases[0], measuredExit: false }),
    ).toBeFalse()
  }
})

test('a handoff preserves the measured twist with or without a saved chassis and through worker playback', () => {
  const b = { ...cases[2], half: BUMPER }
  const raw = plan(defaults, scoreRequest(priorPlan(b)))
  const at = () => [{ x: -5, z: 4.4, yaw: 0, vx: 0, vz: 0 }]
  const own = { ...b, mass: 52.603 }
  for (const measured of [own, undefined]) {
    let data!: ContactData
    const initial = { own: measured, peers: [], camera: new Perception(1).memory(0) }
    const r = observedDrive(raw, at, 0, false, (d) => (data = d), initial, 0.85)!
    const first = r.sample(0)!.own
    for (const k of ['x', 'z', 'yaw', 'vx', 'vz', 'omega'] as const)
      expect(first[k]).toBeCloseTo(b[k], 9)
    const packed = structuredClone(packContact(data))
    const replay = restoreContact(raw, unpackContact(packed))
    let closest = 1,
      maxStep = 0
    for (let i = 1; i <= 540; i++) {
      const t = i / 720
      const a = r.sample(t - 1 / 720)!.own,
        current = r.sample(t)!.own
      closest = min(closest, gap(current))
      maxStep = max(maxStep, hypot(current.x - a.x, current.z - a.z) * 720)
      if (i % 10 === 0) expect(replay.sample(t)).toEqual(r.sample(t))
    }
    expect(closest).toBeGreaterThan(-1.1e-8)
    expect(maxStep).toBeLessThanOrEqual(hypot(b.vx, b.vz) + 1e-6)
    for (const cut of [0, 0.00004, 0.013]) {
      const a = r.sample(cut)!.own
      const restart = redirect(r.plan, cut, defaults, 'score')!
      expect(restart.sample(0).q).toEqual(r.plan.sample(cut).q)
      expect(restart.sample(0).yaw).toBe(a.yaw)
      expect(restart.sample(0).speed).toBeCloseTo(hypot(a.vx, a.vz), 9)
      for (const key of ['vx', 'vz', 'omega'] as const)
        expect(restart.req.brake![key]).toBeCloseTo(a[key], 9)
    }
    const cut = 0.013
    const changed = switchField(r.plan, cut, at, true, true, r)
    expect(changed.impacts!.sample(cut)!.own).toEqual(r.sample(cut)!.own)
  }
})

test('measured departures cannot cross a guard, a reserved chassis or a projected corner on another obstacle', () => {
  expect(() => fromBase(defaults, { x: -1, z: 1.3, yaw: 0.2 }, true)).toThrow()
  expect(() =>
    plan(defaults, { ...deep, mode: 'score', parked: [{ x: -2.6, z: 1.65, radius: otherHalf }] }),
  ).toThrow()
  expect(clearExit(deep, -1, 0.2, BUMPER)).toBeFalse()
  // This segment clears the actual second corner, but still needs its
  // ordinary planning margin because it started away from that corner.
  const a = { x: -2.7, z: 1.73, yaw: PI / 4 }
  const b = { x: -2.15, z: 1.78, yaw: PI / 4, vx: 0, vz: 0, omega: 0, half: BUMPER }
  expect(sweepGap(a, b)).toBeGreaterThan(0.1)
  expect(clearExit(a, b.x, b.z, BUMPER)).toBeFalse()
})

test('a stopped or still moving wrist can finish folding only within the measured bumper', () => {
  const prior = priorPlan({ ...deep, vx: 0, vz: 0, omega: 0, half: BUMPER })
  for (const loaded of [false, true]) {
    const q = folded(deep.x, deep.z)
    q[2] -= 2
    expect(inside(q, defaults.piece, loaded)).toBeTrue()
    expect(blocked(q, defaults, loaded)).toBe('Field boundary')
    const fold = withdrawFrom(q, deep.yaw, defaults, loaded)!
    expect(fold.phase.at(0)).toEqual(q)
    expect(fold.phase.peak).toBeLessThanOrEqual(1)
    expect(fold.final).toEqual(folded(deep.x, deep.z))
    const measured = {
      ...prior,
      sample(t: number) {
        const pose: Pose = [...q]
        pose[2] += 1.8 * t
        return { ...prior.sample(t), q: pose, held: loaded }
      },
    }
    const req = loaded ? scoreRequest(measured) : pickupRequest(measured)
    const next = plan(defaults, req)
    expect(next.sample(0).q).toEqual(q)
    expect(next.req.brake!.final).toEqual(fold.final)
    checkDeparture(next, deep)
    const out: Pose = [...prior.sample(0).q]
    out[2] = 500
    expect(() => withdrawFrom(out, deep.yaw, defaults, loaded)).toThrow()
  }
})

test('an immediate redirect and a rejoin retain motion when a stop begins inside a guard corner', () => {
  const b = { ...cases[2], half: BUMPER }
  const prior = priorPlan(b)
  const p = plan(defaults, scoreRequest(prior))
  for (const next of [redirect(p, 0, defaults, 'score')!, rejoin(prior)]) {
    checkDeparture(next, b)
    for (const key of ['vx', 'vz', 'omega'] as const)
      expect(next.req.brake![key]).toBeCloseTo(b[key], 9)
  }
})
