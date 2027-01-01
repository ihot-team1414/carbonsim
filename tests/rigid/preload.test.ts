import { expect, test } from 'bun:test'
import { readRobotSpec, type LinkFlex, type Vec3 } from '../../shared/robot'
import { LinkSprings, deflect } from '../../shared/physics/rigid/flex'
import { Spring } from '../../shared/physics/rigid/spring'
import { identity, turn, type Pose } from '../../shared/physics/rigid/math'
import { robot } from '../../src/2022/robot'

const zero: Vec3 = [0, 0, 0]
const hinge = { axis: 2, opens: 1, preload: 2 } as const
const mount: LinkFlex = {
  link: 'hood',
  center: zero,
  mass: 2,
  inertia: [0.06, 0.08, 0.03],
  stiffness: 1e5,
  damping: 100,
  travel: 0.01,
  angularStiffness: [700, 800, 10],
  angularDamping: [6, 7, 0.9],
  angularTravel: 0.4,
  hinge,
}

test('a one-sided spring round-trips and rejects unknown or invalid parameters', () => {
  const load = (hinge: unknown) => readRobotSpec({ ...robot, flex: [{ ...mount, hinge }] })
  expect(load(hinge).problems).toEqual([])
  expect(load(hinge).spec?.flex?.[0].hinge).toEqual(hinge)
  for (const invalid of [
    null,
    {},
    { axis: 3 },
    { axis: 1.5 },
    { opens: 0 },
    { opens: -2 },
    { preload: -1 },
    { preload: Infinity },
    { preload: undefined },
    { pretension: 1 },
  ]) {
    expect(
      load(invalid === null ? null : !Object.keys(invalid).length ? {} : { ...hinge, ...invalid })
        .problems.length,
    ).toBeGreaterThan(0)
  }
})

for (const opens of [-1, 1] as const) {
  test(
    'preload holds at home, opens progressively and cannot launch through either stop, sign ' +
      opens,
    () => {
      const rig = new LinkSprings(
        [{ ...mount, hinge: { ...hinge, opens } }],
        new Map([
          ['base', 0],
          ['hood', 1],
        ]),
        [0],
      )
      const base = { position: zero, rotation: identity }
      for (const rate of [60, 120, 240]) {
        const state = rig.start([base, base]),
          dt = 1 / rate
        const drive = (torque: number) => {
          rig.impulse(state, [base, deflect(base, state[0])], 1, zero, zero, [
            0,
            0,
            opens * dt * torque,
          ])
          rig.advance(state, [base, base], dt, zero)
          return rig.readings(state)[0]
        }
        for (const torque of [-10, 0, 1.999, 2]) expect(drive(torque).rotation[2]).toBe(0)
        for (let i = 0; i < 2 * rate; i++) drive(4)
        const open = drive(4)
        expect(open.rotation[2] * opens).toBeCloseTo(0.2, 8)
        expect(open.moment[2] * opens).toBeCloseTo(4, 7)
        const weight = mount.mass * 9.80665
        expect(open.displacement[1]).toBeCloseTo(-weight / 1e5, 10)
        const sag = (0.5 * weight ** 2) / 1e5
        expect(open.elastic - sag).toBeCloseTo(0.5 * 10 * 0.2 ** 2 + 2 * 0.2, 8)
        const far = drive(20000)
        expect(far.rotation[2] * opens).toBeCloseTo(0.4, 10)
        expect(Math.abs(far.spin[2])).toBeLessThan(1e-8)
        let energy = far.elastic
        for (let i = 0; i < rate; i++) {
          const d = drive(0)
          expect(d.rotation[2] * opens).toBeGreaterThanOrEqual(0)
          expect(d.kinetic + d.elastic).toBeLessThanOrEqual(energy + 1e-8)
          energy = d.kinetic + d.elastic
        }
        expect(energy).toBeCloseTo(sag, 8)
      }
    },
  )
}

test('only the blocked half of a stop loses angular mobility', () => {
  const spring = new Spring([1, 2, 3], 0, 1, 0.6, { axis: 0, opens: -1, preload: 4 })
  const dt = 1 / 120
  const outside = spring.response(zero, [1, 0, 0], dt, 1e-8)
  expect(outside.inverseMass).toBe(0)
  expect(outside.blocked).toBeTrue()
  expect(spring.response(zero, [-1, 0, 0], dt, 1e-8).inverseMass).toBeGreaterThan(0.99)
  const tangent = spring.response(zero, [1, 1, 0], dt, 1e-8)
  expect(tangent.speed[0]).toBe(0)
  expect(tangent.speed[1]).toBeGreaterThan(0.49)
  expect(spring.reach([-0.02, 0, 0], [1, 0, 0])).toBeCloseTo(0.02, 10)
  expect(spring.reach([-0.02, 0, 0], [-1, 0, 0])).toBeCloseTo(0.58, 10)
  expect(spring.reach([-0.02, 0, 0], [1, 2, 0])).toBeCloseTo(1.22, 10)
})

test('gravity opens an upside-down arm with the same spring that stays seated upright', () => {
  const lever = 0.2
  const rig = new LinkSprings(
    [{ ...mount, center: [lever, 0, 0] }],
    new Map([
      ['base', 0],
      ['hood', 1],
    ]),
    [0],
  )
  for (const down of [false, true]) {
    const pose: Pose = { position: zero, rotation: down ? turn([1, 0, 0], Math.PI) : identity }
    const poses = [pose, pose]
    const state = rig.start(poses)
    for (let tick = 0; tick < 480; tick++) rig.advance(state, poses, 1 / 120, zero)
    const [d] = rig.readings(state)
    if (down) {
      expect(d.rotation[2]).toBeGreaterThan(0.15)
      expect(d.moment[2]).toBeCloseTo(mount.mass * 9.80665 * lever * Math.cos(d.rotation[2]), 6)
    } else expect(d.rotation[2]).toBe(0)
  }
})
