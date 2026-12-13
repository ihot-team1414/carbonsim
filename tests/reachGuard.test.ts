import { expect, test } from 'bun:test'
import { reachGap, toolFront } from '../src/approach'
import { clearance, type Forecast } from '../src/avoidance'
import { observedDrive, restoreContact, type ContactData } from '../src/contacts'
import { departure, Match, nodeInfo } from '../src/match'
import { BUMPER, BUMPER_EXIT_SPEED, defaults, GRID, inside, laneZ, plan } from '../src/motion'
import { Perception } from '../src/perception'
import { approachingRamp } from '../src/reachGuard'
import { checkRoute } from '../src/rejoin'
import { switchField } from '../src/switching'
import { terrainPose } from '../src/terrain'
import { Traffic } from '../src/traffic'
import { packContact, unpackContact } from '../src/trafficWorker'
import { zebraMatches } from '../src/zebra'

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

test('a shove back toward a ramp counts even if the selected route stays on carpet', () => {
  const retreat = { x: 0.85, z: 0, yaw: 0, vx: -1, vz: 0 }
  expect(approachingRamp(retreat)).toBeTrue()
  expect(approachingRamp({ ...retreat, vx: 1 })).toBeFalse()
  expect(approachingRamp({ ...retreat, z: 2.1 })).toBeFalse()
})

test('SF8 pulls in the empty rollers before a fast side strike during a rolling catch', () => {
  const traffic = new Traffic(true, zebraMatches[3], 5460)
  traffic.now = 149.42581568730938
  const base = { x: 1.0768417633534333, z: -1.1176, yaw: 0 }
  const previous = plan(
    { ...defaults, ...nodeInfo(2), seed: 1437400615, gap: 0.04230823664656689, toss: true },
    { ...base, mode: 'score' },
  )
  const brake = departure(previous, previous.stowed - 0.5917002678101397)
  const raw = plan(
    {
      ...defaults,
      ...nodeInfo(16),
      piece: 'cube',
      distance: 0.8,
      seed: 2271680883,
      gap: 0.0034589111122820186,
      toss: true,
    },
    { ...base, mode: 'cycle', brake },
  )
  const run = checkRoute(traffic.start(raw, 0, new Match()), traffic.world())
  const p = run.plan
  const front = (time: number) => {
    const s = p.sample(time)
    return toolFront(s.q, p.c, s.held) - BUMPER
  }
  expect(front(4)).toBeGreaterThan(0.5)
  const hit = run.impacts!.first!.time
  expect(hit).toBeCloseTo(4.8, 1)
  expect(front(hit)).toBeLessThan(0.04)
  for (let i = 18; i <= 54; i++) expect(front(hit + i / 180)).toBeLessThanOrEqual(0)
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
})

test('SF4 retracts a loaded reach before a shove puts the chassis back on the ramp', () => {
  const traffic = new Traffic(true, zebraMatches[1], 2075)
  traffic.now = 296.80892074399117
  const base = { x: 1.0649611487926707, z: 0.5588, yaw: 0 }
  const prior = plan(
    { ...defaults, ...nodeInfo(23), seed: 891394312, gap: 0.054188851207329414, toss: true },
    { ...base, mode: 'score' },
  )
  const brake = departure(prior, prior.stowed - 0.4900351833483203)
  const raw = plan(
    {
      ...defaults,
      ...nodeInfo(22),
      piece: 'cube',
      distance: 0.8,
      gap: 0.024626981546327087,
      seed: 3323190024,
      toss: true,
    },
    { ...base, mode: 'cycle', brake },
  )
  const board = new Match()
  for (let id = 0; id < 27; id++)
    if (![9, 11, 18, 19, 20, 22, 24, 25, 26].includes(id))
      board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  // Prime the delayed camera with the preceding second at the previous dock.
  const camera = new Perception(1, { seed: 1, elapsed: 291.2596337944337, frames: [] })
  for (let i = 180; i > 0; i--)
    camera.record(-i / 180, { own: base, peers: traffic.replay.at(traffic.now - i / 180) })
  const initial = { camera: camera.memory(0), peers: [] }
  const first = traffic.start(raw, 0, board, true, initial.camera)
  const p = checkRoute(first, traffic.world(), 0, true, undefined, initial, board).plan
  const reaching = p.sample(27.3)
  expect(reaching.held).toBeTrue()
  expect(toolFront(reaching.q, p.c, true) - BUMPER).toBeGreaterThan(0.25)
  let deck = 0
  for (let i = 28.1 * 180; i <= 30.5 * 180; i++) {
    const s = p.sample(i / 180)
    if (terrainPose(s.q[3], s.q[4], s.yaw).surface !== 'charge station') continue
    deck++
    expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
  }
  expect(deck).toBeGreaterThan(100)
  expect(p.flight.scored).toBeTrue()
}, 15000)

// Replay a pickup from a known dock and camera clock without relying on
// how Auto chose to fill the preceding nodes.
function sf6Pickup(epoch: number, stow: number, target: number, filled: number[]) {
  const traffic = new Traffic(true, zebraMatches[0], 2075)
  const elapsed = epoch - traffic.now
  traffic.now = epoch
  const node = nodeInfo(filled.at(-1)!)
  const base = { x: GRID - BUMPER, z: laneZ(node.section, node.col), yaw: 0 }
  const cfg = { ...defaults, piece: 'cube' as const, distance: 0.8, toss: true, seed: 0 }
  const prior = plan({ ...cfg, ...node }, { ...base, mode: 'score' })
  const brake = departure(prior, prior.stowed - stow)
  const raw = plan({ ...cfg, ...nodeInfo(target) }, { ...base, mode: 'cycle', brake })
  const board = new Match()
  for (const id of filled) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const initial = { camera: { seed: 0, elapsed, frames: [] }, peers: [] }
  const first = traffic.start(raw, 0, board, true, initial.camera)
  return checkRoute(first, traffic.world(), 0, true, undefined, initial, board)
}

test('SF6 sidesteps a closing robot while lifting a gripped cube', () => {
  const run = sf6Pickup(51.58947625532349, 0.5545964934996537, 1, [8, 7, 6, 4])
  const p = run.plan
  const start = p.sample(6.8)
  expect(start.held).toBeTrue()
  expect(p.sample(7.4).phase.name).toBe('Lift')
  expect(start.q[4] - p.sample(7.4).q[4]).toBeGreaterThan(0.7)
  let previous = start.q
  for (let i = 1; i <= 108; i++) {
    const s = p.sample(6.8 + i / 180)
    expect(s.held).toBeTrue()
    const speed = 180 * Math.hypot(s.q[3] - previous[3], s.q[4] - previous[4])
    expect(speed).toBeLessThanOrEqual(BUMPER_EXIT_SPEED)
    previous = s.q
  }
  expect(run.impacts!.first?.time ?? Infinity).toBeGreaterThan(7.5)
  expect(p.flight.scored).toBeTrue()
})

test('SF6 clears the rollers when a slower robot turns back toward the gripped cube', () => {
  const { plan: p, impacts } = sf6Pickup(
    230.79907836627157,
    0.2673158844913779,
    10,
    [8, 7, 6, 4, 16, 1, 15, 17, 5, 3, 14, 0, 2, 25, 13, 12, 26, 24],
  )
  const start = p.sample(5.1)
  expect(start.phase.name).toBe('Lift')
  expect(start.held).toBeTrue()
  expect(start.q[4] - p.sample(5.6).q[4]).toBeGreaterThan(0.5)
  // Team 973 originally passed through the hand between 5.74 and 5.96 s,
  // even though its bumpers stayed clear of the chassis.
  let closest = Infinity
  for (let i = 0; i <= 54; i++) {
    const t = 5.7 + i / 180
    const s = p.sample(t)
    const front = toolFront(s.q, p.c, s.held)
    const gap = reachGap(s.q[3], s.q[4], s.yaw, front, impacts!.sample(t)!.peers)
    closest = Math.min(closest, gap)
  }
  expect(closest).toBeGreaterThan(0.1)
  expect(p.flight.scored).toBeTrue()
})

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
