import { afterAll, expect, test } from 'bun:test'
import { makeSimulation } from '../../shared/game'
import { stop, type Twist } from '../../shared/physics'
import { gravity, loadPhysics, mechanismOf } from '../../shared/physics/rigid'
import { solidsOf } from '../../shared/physics/rigid/clash'
import type { Vec3 } from '../../shared/physics/rigid/math'
import { Rig, stepRigs } from '../../shared/physics/rigid/rig'
import { chassisAt } from '../../shared/physics/rigid/mechanism'
import { pieces } from '../../src/2018/cubes'
import { center, mid, platformHeight, scaleEdge, trayHalfZ } from '../../src/2018/dimensions'
import { field } from '../../src/2018/field'
import { robot as spec, slide } from '../../src/2018/robot'

await loadPhysics()

const motors = spec.motors!
const weight = spec.mass * gravity
const sim = makeSimulation(field, pieces, 3)
sim.step([])
afterAll(() => sim.free())
const parts = solidsOf(mechanismOf(spec))
const make = (at: Vec3, pose = 'stow', drives = motors) =>
  new Rig(spec, parts, drives, { position: at, rotation: [0, 0, 0, 1] }, spec.poses[pose])

type Plan = { request?: Twist; goal?: readonly number[] }
/** Drive on the solid 2018 field. Nothing else holds the robots up. */
function drive(
  rigs: Rig[],
  seconds: number,
  plan: (t: number, i: number) => Plan,
  see?: (t: number) => void,
  hz = 120,
) {
  for (let n = 0; n < seconds * hz; n++) {
    const t = n / hz
    const inputs = rigs.map((r, i) => {
      const [x, y, z] = r.state.position
      const { request = stop, goal = spec.poses.stow } = plan(t, i)
      return { request, goal, walls: sim.world.solidsAround([x, y + 0.8, z], 1.9) }
    })
    stepRigs(rigs, inputs, 1 / hz)
    see?.(t)
  }
}

test('a parked robot rests on its tyres and its elevator motors hold the carriage up', () => {
  for (const hz of [60, 120, 240]) {
    const rig = make([3, 0.002, 6])
    drive([rig], 1, () => ({}), undefined, hz)
    const { x, y, z, pitch, roll } = chassisAt(rig.state)
    expect(rig.wheels.reduce((a, b) => a + b)).toBeWithin(0.99 * weight, 1.01 * weight)
    expect(y).toBeWithin(-0.0015, -0.0005)
    expect(Math.abs(pitch) + Math.abs(roll)).toBeLessThan(0.001)
    expect(Math.hypot(x - 3, z - 6)).toBeLessThan(0.001)
    // The lift bears its own mass, everything on it and half of the first stage.
    const mass = (link: string) => spec.balance!.moving!.find((m) => m.link === link)!.mass
    const carried = mass('lift') + mass('fork') + 2 * mass('leftJaw') + mass('stage') / 2
    expect(rig.efforts[0]).toBeCloseTo(carried * gravity, 0)
  }
})

test('grip and motor current set how fast it can start, not the request', () => {
  const rig = make([5.4, -0.001, 6.6])
  let fastest = 0
  let last = 0
  drive(
    [rig],
    0.5,
    (t) => ({ request: t > 0.1 ? { ...stop, vx: 4 } : stop }),
    (t) => {
      const [v] = rig.state.velocity
      if (t > 0.15) fastest = Math.max(fastest, (v - last) * 120)
      last = v
    },
  )
  expect(rig.state.velocity[0]).toBeWithin(1, 2.3)
  // One g is all that a tyre with a grip of one can push.
  expect(fastest).toBeLessThan(1.05 * gravity)
})

test('its tyres carry it up the real platform ramp and it stops on the deck', () => {
  const rig = make([5.6, -0.001, center + 0.95])
  let steepest = 0
  drive(
    [rig],
    3,
    (t) => ({ request: t > 0.2 && rig.state.position[0] < 7.25 ? { ...stop, vx: 1.2 } : stop }),
    () => (steepest = Math.max(steepest, chassisAt(rig.state).pitch)),
  )
  expect(steepest).toBeGreaterThan(0.1)
  const { y, pitch } = chassisAt(rig.state)
  expect(y).toBeCloseTo(platformHeight - 0.001, 3)
  expect(Math.abs(pitch)).toBeLessThan(0.002)
  expect(Math.hypot(...rig.state.velocity)).toBeLessThan(0.02)
})

test('whether a robot can hoist itself on the Scale plate depends on its gearing', () => {
  const at: Vec3 = [mid - 0.7, 0.03, center + scaleEdge - trayHalfZ]
  const goal = [0.524, slide, 1.15, 0, 0]
  const [fast, strong] = [4.5, 18].map((ratio) => {
    const lift = { ...motors.lift, ratio, currentLimit: 40 }
    const rig = make(at, 'scale', { ...motors, lift })
    const start = rig.machine.measure(rig.state, gravity).energy
    let work = 0
    let q = rig.state.q
    drive(
      [rig],
      4,
      () => ({ goal }),
      () => {
        rig.efforts.forEach((e, k) => (work += e * (rig.state.q[k] - q[k])))
        q = rig.state.q
        // The motors pay for every joule. The slack is one tick of sampling.
        const gained = rig.machine.measure(rig.state, gravity).energy - start
        expect(gained).toBeLessThan(work + 6)
      },
    )
    // The plate takes real weight either way.
    const pressed = rig.surfaces
      .filter((s) => s.party.id === 'scale')
      .reduce((sum, s) => sum - s.force[1], 0)
    expect(pressed).toBeGreaterThan(0.3 * weight)
    return chassisAt(rig.state).y
  })
  expect(fast).toBeLessThan(0.15)
  expect(strong).toBeGreaterThan(0.6)
})

test('robots that collide exchange momentum and never gain energy', () => {
  for (const hz of [60, 120]) {
    const pair = [make([2.2, -0.001, 6.6]), make([3.6, -0.001, 6.62])]
    const total = () => {
      const all = pair.map((r) => r.machine.measure(r.state, gravity))
      return {
        momentum: all.reduce((sum, m) => sum + m.momentum[0], 0),
        energy: all.reduce((sum, m) => sum + m.energy, 0),
      }
    }
    let before: ReturnType<typeof total> | undefined
    let met = 0
    let previous = total()
    drive(
      pair,
      1.2,
      (_, i) => ({ request: i ? stop : { ...stop, vx: 2.5 } }),
      () => {
        const now = total()
        if (pair[0].structure > 0) {
          before ??= previous
          met++
          if (met <= 3) {
            // Only the tyres can change the pair's momentum, by μ m g dt each.
            const grip = (2.2 * weight * met) / hz
            expect(Math.abs(now.momentum - before.momentum)).toBeLessThan(grip)
            // The driven robot's motors can add their own work and no more.
            expect(now.energy - before.energy).toBeLessThan((weight * 2.5 * met) / hz)
          }
        }
        previous = now
      },
      hz,
    )
    expect(met).toBeGreaterThan(2)
    expect(pair[1].state.position[0]).toBeGreaterThan(3.62)
  }
})
