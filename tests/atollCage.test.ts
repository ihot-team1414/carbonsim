import { expect, test } from 'bun:test'
import { mechanismOf } from '../shared/physics/rigid'
import { compose, identity } from '../shared/physics/rigid/math'
import { cageArmPin, cagePull, cageRobot, type CagePull, type CagePoint } from '../src/2025/cage'
import design from '../src/2025/design.json'
import { atoll } from '../src/2025/robots/atoll'

const inch = 0.0254
const deg = Math.PI / 180
const distance = (a: CagePoint, b: CagePoint) => Math.hypot(a[0] - b[0], a[1] - b[1])

test('the pin is the centre of the RobotSpec cross tube from stow through the whole pull', () => {
  const mechanism = mechanismOf(atoll)
  const tube = atoll.colliders.find((c) => c.link === 'climber' && c.at[2] === 0)!
  const local = { position: tube.at, rotation: identity }
  const stowed = mechanism.solve({ x: 0, z: 0, yaw: 0 }, atoll.poses.start)
  const index = mechanism.indexOf('climber')
  const initial = compose(stowed[index], local).position
  const pin = cageArmPin(design.joints.climber.start)
  expect(initial[0] / inch).toBeCloseTo(pin[0], 9)
  expect(initial[1] / inch).toBeCloseTo(pin[1], 9)
  expect(atoll.mass / 0.45359237).toBeCloseTo(cageRobot.massLb, 9)
  for (let step = 0; step <= 100; step++) {
    const progress = step / 100
    const pose = cagePull(progress)
    const q = atoll.poses.climb.map((v, i) => v + progress * (atoll.poses.pull[i] - v))
    const [x, h] = pose.origin
    const links = mechanism.solve(
      { x: x * inch, y: h * inch, z: 0, yaw: 0, pitch: -pose.pitchDeg * deg },
      q,
    )
    const actual = compose(links[index], local).position
    for (const axis of [0, 1]) {
      expect(links[index].position[axis] / inch).toBeCloseTo(pose.pivot[axis], 9)
      expect(actual[axis] / inch).toBeCloseTo(pose.pin[axis], 9)
    }
    expect(distance(pose.pivot, pose.pin)).toBeCloseTo(9.42, 9)
    expect(distance(pose.pin, pose.latch)).toBeCloseTo(2.82, 9)
  }
})

test('at take-up the chain carries only the upright cage and the axles carry Atoll', () => {
  const start = cagePull(0)
  expect(start.support).toBe('wheels')
  expect(start.prop).toBeNull()
  expect(start.armDeg).toBe(129)
  expect(start.pitchDeg).toBe(0)
  expect(start.leanDeg).toBe(0)
  expect(start.groundLbf).toBe(138.5)
  expect(start.chainLbf).toBe(21)
  expect(start.earsLbf + start.propLbf + start.slideLbf + start.torqueInLb + start.grip).toBe(0)
  expect(start.near[0][0]).toBe(3)
  expect(start.far[0][0]).toBe(-3)
  expect(start.near[0][1]).toBeCloseTo(3.13, 9)
  expect(start.near[1][1]).toBeCloseTo(27.1, 9)
  expect(start.latch[1]).toBeCloseTo(24.2489535315, 8)
  expect(start.groundPoint![0]).toBeCloseTo(start.robotCom[0], 9)
})

test('the full hang reproduces 44327ab cage.py, with wheel circles at the current axle centres', () => {
  const end = cagePull()
  expect(end.support).toBe('free')
  expect(end.prop).toBe('saddle')
  expect(end.chainLbf).toBe(159.5)
  expect(end.pitchDeg).toBeCloseTo(-1.311325472, 7)
  expect(end.leanDeg).toBeCloseTo(66.896184741, 7)
  expect(end.earsLbf).toBeCloseTo(197.53172469, 7)
  expect(end.propLbf).toBeCloseTo(71.41716145, 7)
  expect(end.torqueInLb).toBeCloseTo(149.3535616, 7)
  expect(end.slideLbf).toBeCloseTo(57.24829201, 7)
  expect(end.grip).toBeCloseTo(0.212859376, 7)
  expect(end.bumper[0][1]).toBeCloseTo(10.873707427, 7)
  expect(end.bumper[1][1]).toBeCloseTo(11.709008067, 7)
  // The old rear wheel was a point at (-12.9, 0.02). The drawing uses a
  // 4-inch tyre at (-12.375, 2), whose lowest point stays under its axle.
  expect(end.clearanceIn).toBeCloseTo(9.766464035, 1)
  expect(end.clearanceIn).toBeCloseTo(9.757960082, 7)
  expect(end.lowest[0]).toBeCloseTo(end.wheels[0][0], 8)

  // Two independent runs of hang(cg, robot) with a bumper as the low point.
  const rear = cagePull(1, { massLb: 120, xIn: -3, heightIn: 9 })
  expect(rear.pitchDeg).toBeCloseTo(-15.43449042, 7)
  expect(rear.clearanceIn).toBeCloseTo(7.57346725, 7)
  const front = cagePull(1, { massLb: 155, xIn: 3, heightIn: 15 })
  expect(front.pitchDeg).toBeCloseTo(33.49909827, 7)
  expect(front.clearanceIn).toBeCloseTo(3.06749289, 7)
})

test('the carpet reaction moves between axles, front tyres and bumper before lift-off', () => {
  const level = cagePull(0.05)
  expect(level.support).toBe('wheels')
  expect(level.chainLbf).toBeGreaterThan(21)
  expect(level.wheels[0][1]).toBeCloseTo(2, 8)
  expect(level.wheels[1][1]).toBeCloseTo(2, 8)
  expect(level.grip).toBeGreaterThan(1)
  const wheel = cagePull(0.2)
  expect(wheel.support).toBe('ground')
  expect(wheel.wheels[0][1]).toBeGreaterThan(2)
  expect(wheel.wheels[1][1]).toBeCloseTo(2, 8)
  expect(wheel.bumper[1][1]).toBeGreaterThan(0)
  const both = cagePull(0.35)
  expect(both.wheels[1][1]).toBeCloseTo(2, 8)
  expect(both.bumper[1][1]).toBeCloseTo(0, 8)
  expect(both.groundPoint![0]).toBeGreaterThan(both.wheels[1][0])
  expect(both.groundPoint![0]).toBeLessThan(both.bumper[1][0])
  const bumper = cagePull(0.5)
  expect(bumper.wheels[1][1]).toBeGreaterThan(2)
  expect(bumper.bumper[1][1]).toBeCloseTo(0, 8)
  // Resolve the last grounded sample to machine precision. A tiny ground
  // force still acts through the contact, even as the COM reaches the eye line.
  let lo = 0.79,
    hi = 0.8
  for (let i = 0; i < 48; i++) {
    const mid = (lo + hi) / 2
    if (cagePull(mid).groundLbf > 0) lo = mid
    else hi = mid
  }
  const last = cagePull(lo)
  expect(last.support).toBe('ground')
  expect(last.groundLbf).toBeLessThan(1e-8)
  expect(last.groundPoint![0]).toBeCloseTo(last.bumper[1][0], 8)
  expect(cagePull(hi).support).toBe('free')
  expect(cagePull(hi).groundPoint).toBeNull()
})

test('the latch can swivel clear, then the pipe bears first on the bumper and then the saddle', () => {
  expect(cagePull(0.38).prop).toBeNull()
  // Independently generated by pose(angle) in the CAD calculation.
  for (const [angle, prop, lean] of [
    [45, 'bumper', 29.64300242],
    [30, 'saddle', 49.86561981],
    [15, 'saddle', 63.07668651],
  ] as const) {
    const pull = cagePull(1 - angle / 129)
    expect(pull.prop).toBe(prop)
    expect(pull.leanDeg).toBeCloseTo(lean, 7)
  }
  // The highest loads occur during the pull. Projecting every load along
  // the final gravity direction, like the old Python sweep, misses them.
  const sweep = Array.from({ length: 1001 }, (_, i) => cagePull(i / 1000))
  expect(Math.max(...sweep.map((r) => r.earsLbf))).toBeCloseTo(302.26, 2)
  expect(Math.max(...sweep.map((r) => r.torqueInLb))).toBeCloseTo(2057.49, 2)
})

// Check the free bodies directly in world coordinates, independently of the
// angle solver. At a handoff the reaction can lie anywhere between contacts.
function checkBalance(p: CagePull, mass: number) {
  const [a, b] = p.near
  const length = distance(a, b)
  const u = (b[0] - a[0]) / length,
    v = (b[1] - a[1]) / length
  expect(length).toBeCloseTo(23.97, 8)
  expect(distance(a, p.far[0])).toBeCloseTo(6, 8)
  expect(distance(p.eye, p.cageCom)).toBeCloseTo(13.24, 8)
  expect(p.eye[0]).toBeCloseTo(0, 8)
  expect(p.eye[1]).toBeCloseTo(29.37, 8)
  const feet = [...p.wheels.map(([x, h]) => [x, h - 2]), p.bumper[0], p.bumper[1]]
  const low = Math.min(...feet.map(([, h]) => h))
  expect(low).toBeGreaterThanOrEqual(-1e-8)
  expect(p.clearanceIn).toBeCloseTo(low, 8)
  expect(p.chainLbf + p.groundLbf).toBeCloseTo(mass + 21, 8)
  expect(p.groundLbf).toBeGreaterThanOrEqual(0)
  expect(p.chainLbf).toBeGreaterThanOrEqual(21)
  if (p.groundPoint) {
    const contacts = feet.filter(([, h]) => h < 1e-8).map(([x]) => x)
    expect(p.groundPoint[0]).toBeGreaterThanOrEqual(Math.min(...contacts) - 1e-7)
    expect(p.groundPoint[0]).toBeLessThanOrEqual(Math.max(...contacts) + 1e-7)
  } else {
    expect(p.com[0]).toBeCloseTo(0, 8)
    expect(p.com[1]).toBeLessThan(p.eye[1])
  }
  expect(p.groundLbf * (p.groundPoint?.[0] ?? 0)).toBeCloseTo(
    mass * p.robotCom[0] + 21 * p.cageCom[0],
    7,
  )
  let moment = -p.latch[0] * p.chainLbf - (p.cageCom[0] - p.latch[0]) * 21
  for (const [prop, [x, h], radius] of [
    ['bumper', p.edge, 1],
    ['saddle', p.saddle, 0.5],
  ] as const) {
    const gap = (x - a[0]) * v - (h - a[1]) * u - radius - 0.6575
    expect(gap).toBeGreaterThanOrEqual(-1e-8)
    if (p.prop !== prop) continue
    expect(gap).toBeCloseTo(0, 8)
    const along = (x - a[0]) * u + (h - a[1]) * v
    expect(along).toBeGreaterThan(0)
    expect(along).toBeLessThan(length)
    moment -= p.propLbf * (distance(p.latch, a) - along)
  }
  expect(moment).toBeCloseTo(0, 7)
  expect(p.propLbf).toBeGreaterThanOrEqual(0)
  if (!p.prop) expect(p.propLbf).toBe(0)
  expect(p.earsLbf - p.propLbf).toBeCloseTo((p.chainLbf - 21) * u, 8)
  expect(p.slideLbf).toBeCloseTo(Math.abs((p.chainLbf - 21) * v), 8)
  expect(p.grip * (p.earsLbf + p.propLbf)).toBeCloseTo(p.slideLbf, 8)
  const lever = (p.pin[0] - p.pivot[0]) * u + (p.pin[1] - p.pivot[1]) * v
  expect(p.torqueInLb).toBeCloseTo(Math.abs(p.earsLbf * lever), 8)
}

test('forces, moments and unilateral contacts balance throughout the design range', () => {
  for (const massLb of [120, 155])
    for (const xIn of [-3, 3])
      for (const heightIn of [9, 15])
        for (let i = 0; i <= 200; i++)
          checkBalance(cagePull(i / 200, { massLb, xIn, heightIn }), massLb)
  // Near tangency, the distance from the chain line to the bumper's
  // reaction gets small. Do not continue through it into negative tension.
  for (const angle of [15.8, 15.78, 15.779, 15.77])
    checkBalance(cagePull(1 - angle / 129, { massLb: 155, xIn: 3, heightIn: 15 }), 155)
})

test('invalid input and unsupported hanging configurations fail explicitly', () => {
  for (const p of [-0.1, 1.01, NaN, Infinity]) expect(() => cagePull(p)).toThrow(RangeError)
  for (const robot of [
    { massLb: 0 },
    { massLb: NaN },
    { xIn: 13 },
    { heightIn: -1 },
    { heightIn: Infinity },
    { heightIn: 100 },
  ])
    expect(() => cagePull(1, robot)).toThrow(RangeError)
})
