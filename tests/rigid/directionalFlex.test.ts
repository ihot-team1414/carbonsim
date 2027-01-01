import { expect, test } from 'bun:test'
import { readRobotSpec, type LinkFlex, type Vec3 } from '../../shared/robot'
import { deflect, LinkSprings, type Response } from '../../shared/physics/rigid/flex'
import { add, dot, identity, rotate, turn, type Pose } from '../../shared/physics/rigid/math'
import { robot } from '../../src/2022/robot'

const zero: Vec3 = [0, 0, 0]
const frame: Pose = { position: zero, rotation: identity }
const pose: Pose = { position: [0.6, 0.7, 0], rotation: turn([0, 1, 0], Math.PI / 3) }
const mounts = [frame, pose]
const mount = {
  link: 'hood',
  center: zero,
  mass: 2,
  inertia: [0.12, 0.03, 0.1],
  stiffness: [18000, 54000, 8000],
  damping: [180, 340, 95],
  travel: 0.02,
  angularStiffness: [710, 120, 930],
  angularDamping: [7, 2, 6],
  angularTravel: 0.075,
} as const satisfies LinkFlex
const springs = (p: LinkFlex = mount) =>
  new LinkSprings(
    [p],
    new Map([
      ['base', 0],
      ['hood', 1],
    ]),
    [0],
  )

test('directional rates survive a robot file and every component is checked', () => {
  const copy = readRobotSpec(JSON.parse(JSON.stringify({ ...robot, flex: [mount] })))
  expect(copy.problems).toEqual([])
  expect(copy.spec!.flex).toEqual([mount])
  for (const bad of [
    { damping: [1, -1, 3] },
    { inertia: [0.5, 0.01] },
    { stiffness: [120, 0, 320] },
    { angularStiffness: [42, 1, Infinity] },
    { angularDamping: [1, 2, '3'] },
  ]) {
    const check = readRobotSpec({ ...robot, flex: [{ ...mount, ...bad }] })
    expect(check.spec).toBeUndefined()
    expect(check.problems.length).toBeGreaterThan(0)
  }
})

test('steady force and moment use link-local stiffness in a turned mount', () => {
  const load: Vec3 = [63, -95, 44]
  for (const [rate, torque] of [
    [60, [1.3, 0, 0]],
    [120, [0, 2.3, 0]],
    [240, [0, 0, -2.5]],
  ] as const) {
    const rig = springs(),
      state = rig.start(mounts),
      dt = 1 / rate
    for (let tick = 0; tick < 3 * rate; tick++) {
      const bent = deflect(pose, state[0])
      rig.impulse(
        state,
        [frame, bent],
        1,
        bent.position,
        rotate(pose.rotation, add(zero, load, dt)),
        rotate(pose.rotation, add(zero, torque, dt)),
      )
      rig.advance(state, mounts, dt, zero)
    }
    const [d] = rig.readings(state)
    for (let i = 0; i < 3; i++) {
      expect(d.displacement[i]).toBeCloseTo(load[i] / mount.stiffness[i], 8)
      expect(d.rotation[i]).toBeCloseTo(torque[i] / mount.angularStiffness[i], 8)
      expect(d.force[i]).toBeCloseTo(load[i], 6)
      expect(d.moment[i]).toBeCloseTo(torque[i], 6)
    }
    expect(d.elastic).toBeCloseTo((dot(load, d.displacement) + dot(torque, d.rotation)) / 2, 9)
  }
})

test('travel stops on a soft axis dissipate energy even with unequal inertias', () => {
  for (const rate of [60, 120, 240]) {
    const rig = springs(),
      state = rig.start(mounts)
    const twist: Vec3 = [1.6, -1.3, 0.7]
    rig.impulse(state, mounts, 1, pose.position, zero, rotate(pose.rotation, twist))
    let energy = twist.reduce((e, v, i) => e + v ** 2 / (2 * mount.inertia[i]), 0),
      stopped = false
    for (let tick = 0; tick < rate; tick++) {
      rig.advance(state, mounts, 1 / rate, zero)
      const [d] = rig.readings(state)
      const angle = Math.hypot(...d.rotation)
      if (angle > mount.angularTravel - 1e-9) stopped = true
      expect(angle).toBeLessThanOrEqual(mount.angularTravel + 1e-9)
      expect(d.kinetic + d.elastic).toBeLessThanOrEqual(energy + 1e-9)
      energy = d.kinetic + d.elastic
    }
    expect(stopped).toBeTrue()
    expect(energy).toBeLessThan(1e-8)
  }
})

test('a contact at an angle uses the same mobility for the impulse and the swept solve', () => {
  const rig = springs()
  const dt = 1 / 120
  const normal: Vec3 = [0.6, 0.8, 0]
  const lever: Vec3 = [0, 0, 0.19]
  const torque: Vec3 = [-0.152, 0.114, 0]
  const point = add(pose.position, rotate(pose.rotation, lever))
  const push = rotate(pose.rotation, normal)
  const a = rig.start(mounts),
    b = rig.start(mounts)
  const list: Response[] = []
  rig.contact(list, a, mounts, 1, undefined, point, push, dt, 1, 1e-6)
  const [r] = list
  const expected = normal.reduce(
    (sum, n, i) =>
      sum +
      (n * n) / (mount.mass + dt * (mount.damping[i] + dt * mount.stiffness[i])) +
      torque[i] ** 2 /
        (mount.inertia[i] + dt * (mount.angularDamping[i] + dt * mount.angularStiffness[i])),
    0,
  )
  expect(r.inverseMass).toBeCloseTo(expected, 11)
  expect(dot(r.linear, r.linear) + dot(r.angular, r.angular)).toBeCloseTo(expected, 11)
  r.apply(0.1, 1)
  rig.impulse(b, mounts, 1, point, add(zero, push, 0.1))
  rig.advance(b, mounts, dt, zero)
  for (const prop of ['velocity', 'spin', 'rotation', 'displacement'] as const)
    for (let i = 0; i < 3; i++) expect(a[0][prop][i]).toBeCloseTo(b[0][prop][i], 12)
})
