import { expect, test } from 'bun:test'
import { reachGap, toolFront } from '../src/approach'
import { clearance, type Forecast } from '../src/avoidance'
import { observedDrive, restoreContact, type ContactData } from '../src/contacts'
import { BUMPER, defaults, plan } from '../src/motion'
import { Perception } from '../src/perception'
import { switchField } from '../src/switching'
import { packContact, unpackContact } from '../src/trafficWorker'

const c = { ...defaults, source: 'floor' as const, piece: 'cube' as const, col: 1, seed: 1414 }
const drive = plan(c, { mode: 'pickup' })
const [, , , x, z] = drive.pick
const parked = plan(c, { mode: 'pickup', x, z, yaw: drive.sample(drive.grab).yaw })
// The other robot is beside the cube. Both chassis fit, but the roller
// would sweep through its near corner during a normal pickup.
const crossing: Forecast = (t) => [
  {
    x: x - 1.18,
    z: z + 0.6 + Math.min(2, Math.max(0, t - 1.15) * 2.5),
    yaw: 0,
    vx: 0,
    vz: t > 1.15 && t < 1.95 ? 2.5 : 0,
  },
]
// Enable the camera at launch. The driver is already reaching when
// the first measurement makes it through the camera pipeline.
const cold = { camera: new Perception(c.seed).memory(0), peers: [] }

test('a parked pickup waits for the hand as well as the bumpers to clear', () => {
  let data!: ContactData
  const active = observedDrive(parked, crossing, 0, true, (d) => (data = d), cold)!
  const direct = observedDrive(parked, crossing, 0, false)!
  let body = Infinity,
    original = Infinity,
    guarded = Infinity,
    reverse = 0,
    peak = 0,
    previous = 0
  for (let i = 0; i / 180 < active.plan.grab; i++) {
    const t = i / 180
    const { own, peers } = active.sample(t)!
    const normal = direct.plan.sample(Math.min(t, parked.grab))
    const r = active.plan.sample(t)
    const front = toolFront(r.q, c, r.held)
    if (t < parked.grab) {
      original = Math.min(
        original,
        reachGap(x, z, normal.yaw, toolFront(normal.q, c, normal.held), peers),
      )
    }
    body = Math.min(body, clearance(own, peers[0]))
    guarded = Math.min(guarded, reachGap(x, z, r.yaw, front, peers))
    if (t < 1.15) reverse += Math.max(0, previous - front)
    previous = front
    peak = Math.max(peak, active.plan.forces(t).usage)
    if (i > 0 && data.times[i] < data.times[i - 1]) throw Error('Rewound pickup clock')
    if (r.held) throw Error('Grabbed a cube before grip')
  }
  expect(body).toBeGreaterThan(0.3)
  expect(original).toBeLessThan(-0.07)
  expect(guarded).toBeGreaterThan(0.15)
  expect(reverse).toBeGreaterThan(0.1)
  expect(peak).toBeLessThan(1)
  expect(active.last).toBeUndefined()
  expect(active.plan.grab).toBeGreaterThan(1.15)
  expect(active.plan.grab).toBeLessThan(3)
  expect(active.plan.sample(active.plan.grab).held).toBeTrue()
  expect(active.plan.sample(active.plan.grab).q).toEqual(parked.sample(parked.grab).q)
  const replay = restoreContact(parked, unpackContact(structuredClone(packContact(data))))
  for (let t = active.plan.total; t >= 0; t -= 0.031) {
    expect(replay.plan.sample(t).q).toEqual(active.plan.sample(t).q)
    expect(replay.plan.forces(t)).toEqual(active.plan.forces(t))
    expect(replay.plan.observedAt!(t).arm).toBe(active.plan.observedAt!(t).arm)
    expect(replay.plan.estimateAt!(t)?.tracks).toEqual(active.plan.estimateAt!(t)?.tracks)
  }
})

test('turning assist off in mid-retraction keeps the measured wrist and finishes the same pickup', () => {
  const active = observedDrive(parked, crossing, 0, true, undefined, cold)!
  const t = 0.31
  const at = active.plan.observedAt!(t)
  expect(at.drive! - at.arm!).toBeGreaterThan(0.08)
  const after = switchField(active.plan, t, () => [], false, false, active)
  for (let i = 0; i <= 20; i++) {
    const u = (t * i) / 20
    expect(after.plan.sample(u).q).toEqual(active.plan.sample(u).q)
    expect(after.plan.sample(u).cargo).toEqual(active.plan.sample(u).cargo)
  }
  expect(after.plan.sample(after.plan.grab).held).toBeTrue()
  expect(after.plan.grab).toBeLessThan(active.plan.grab)
})

test('a clear crossing keeps the original early shoulder and exact pickup time', () => {
  const clear = observedDrive(drive, () => [{ x: -11, z: 4, yaw: 0, vx: 0, vz: 0 }])!
  expect(clear.plan.grab).toBeCloseTo(drive.grab, 10)
  const approach = drive.phases.find((ph) => ph.name === 'Approach')!
  let out = 0
  for (let t = approach.start; t < approach.approach!.stop; t += 0.01) {
    const actual = clear.plan.sample(t),
      expected = drive.sample(t)
    for (let j = 0; j < 3; j++) expect(actual.q[j]).toBeCloseTo(expected.q[j], 8)
    if (toolFront(actual.q, c, false) > BUMPER)
      out = Math.max(out, Math.hypot(x - actual.q[3], z - actual.q[4]))
  }
  expect(out).toBeGreaterThan(1)
})
