import { expect, test } from 'bun:test'
import { clearance, otherHalf } from '../src/2023/avoidance'
import { ContactEscape } from '../src/2023/contactTracking'
import { Match, idOf } from '../src/2023/match'
import { defaults, plan } from '../src/2023/motion'
import { Scoring } from '../src/2023/scoring'
import { terrainPose } from '../src/2023/terrain'
import { GRID, stations } from '../src/2023/fieldLayout'
import { BUMPER, extent, folded, inside } from '../src/2023/kinematics'
import { fieldBarriers, fieldClear } from '../src/2023/navigation'
import {
  decisionPeriod,
  forecast,
  latency,
  Perception,
  type Estimate,
  type Track,
} from '../src/2023/perception'
import { moved } from './moved'

const station = stations[0]
const [nose, , divider] = fieldBarriers[0]
const guard = station.z + station.halfWidth
const approach = station.x - station.guardHalfLength - BUMPER
const z = (guard + divider) / 2
const goal = { x: GRID - BUMPER, z }
const early = { x: approach - 0.9, z, yaw: 0, vx: 2.4, vz: 0, omega: 0, mass: 54, half: BUMPER }
const late = { ...early, x: approach - 0.5, vx: 3.2 }
const time = 1
const entering: Track = {
  x: nose + otherHalf,
  z,
  vx: -1.6,
  vz: 0,
  yaw: 0,
  omega: 0,
  index: 0,
  uncertainty: 0.03,
  seen: time - latency,
}
const crossing = { ...entering, x: GRID - 0.6, z: guard - 0.9, vx: -0.35, vz: 1.7, az: 2.5 }
const parked = { ...entering, x: station.x, z: station.z, vx: 0, index: 1 }
const view = (...tracks: Track[]): Estimate => ({ time, tracks, predict: forecast(tracks, time) })

test('an oncoming bumper before the guard offers a checked splice without steering on its own', () => {
  const escape = new ContactEscape()
  expect(escape.atDivider(early, goal, view(entering))).toBe('ramp')
  expect(escape.bypass(time)).toBeUndefined()
  expect(escape.steer(time, early, () => view(entering), goal, true)).toBeUndefined()
})

test('a late accelerating crossing brakes along the current path before turning', () => {
  const escape = new ContactEscape()
  expect(escape.atDivider(late, goal, view(crossing))).toBe('ramp')
  expect(escape.bypass(time)).toBe('ramp')
  expect(escape.steer(time + decisionPeriod, late, () => view(crossing), goal, true)).toEqual({
    x: late.x,
    z: late.z,
  })
  expect(escape.bypass(time + 2)).toBeUndefined()
})

test('free carpet, ordinary passes, stationary tracks and a blocked deck leave steering untouched', () => {
  for (const [own, peer] of [
    [early, entering],
    [late, crossing],
  ] as const) {
    const escape = new ContactEscape()
    for (const observation of [
      view(),
      view({ ...peer, stationary: peer }),
      view({ ...peer, uncertainty: 0.3 }),
      view({ ...peer, vx: 1.5 }),
      view(peer, { ...parked, stationary: parked }),
    ])
      expect(escape.atDivider(own, goal, observation)).toBeUndefined()
    expect(escape.atDivider({ ...own, z: station.z }, goal, view(peer))).toBeUndefined()
    expect(escape.atDivider({ ...own, vx: 0.3 }, goal, view(peer))).toBeUndefined()
    expect(escape.atDivider(own, { x: station.x, z }, view(peer))).toBeUndefined()
    expect(escape.bypass(time)).toBeUndefined()
  }
})

test('a glancing tip, an occupied stop, or fresh pressure cannot start the late brake', () => {
  const escape = new ContactEscape()
  expect(escape.atDivider(late, goal, view({ ...crossing, az: 0 }))).toBeUndefined()
  expect(escape.atDivider(late, goal, view({ ...crossing, vz: 0.2 }))).toBeUndefined()
  expect(escape.atDivider(late, goal, view({ ...crossing, vz: -1.7 }))).toBeUndefined()
  const stopped = { ...parked, x: late.x + 1.2, z }
  expect(escape.atDivider(late, goal, view(crossing, stopped))).toBeUndefined()
  escape.record(time - decisionPeriod / 4, {
    x: BUMPER,
    z: 0,
    dx: 0.5,
    dz: 0,
    impulse: 22,
    yaw: 0,
    vx: late.vx,
    vz: 0,
  })
  expect(escape.atDivider(late, goal, view(crossing))).toBeUndefined()
  expect(escape.bypass(time)).toBeUndefined()
})

test('delivered camera frames alone can choose the same bay via a legal ramp', () => {
  const sensed = new Perception().snapshot(time, (at) => {
    expect(at).toBeLessThanOrEqual(time - latency + 1e-9)
    return {
      own: { ...early, x: early.x + (at - time) * early.vx },
      peers: [{ x: entering.x + (at - time) * entering.vx, z, yaw: 0 }],
    }
  })
  expect(time - sensed.tracks[0].seen).toBeGreaterThanOrEqual(latency - 1e-9)
  // Only a cube goes over a ramp. The deck would throw a cone.
  const c = { ...defaults, section: 1 as const, piece: 'cube' as const, col: 1 }
  const p = plan(c, { mode: 'score', x: early.x, z, yaw: 0 })
  const escape = new ContactEscape()
  const choice = escape.atDivider(early, goal, sensed)
  expect(choice).toBe('ramp')
  const scorer = new Scoring(new Match().scoreboard())
  // Only the three preceding encoder readings are available to the splice.
  const measured = () =>
    moved({ ...p, total: time }, (at) => {
      expect(at).toBeLessThanOrEqual(time)
      return { ...p.sample(0), q: folded(early.x + (at - time) * early.vx, z), held: true }
    })
  expect(scorer.observe(p, early, sensed, false, measured, choice)).toBeTrue()
  const next = scorer.chosen!
  expect(next.req.lanes?.Drive).toBe(4)
  expect(idOf(next.c)).toBe(idOf(p.c))
  expect(next.flight.scored).toBeTrue()
  let deck = false
  for (let i = 0; i / 180 < next.drop; i++) {
    const t = i / 180
    const s = next.sample(t)
    const x = s.q[3],
      z = s.q[4]
    expect(fieldClear(x, z, extent(s.yaw) - 1e-6)).toBeTrue()
    if (t < 0.85)
      expect(clearance({ x, z, yaw: s.yaw }, sensed.predict(time + t)[0])).toBeGreaterThan(0)
    if (terrainPose(x, z, s.yaw).surface === 'charge station') {
      deck = true
      expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
    }
  }
  expect(deck).toBeTrue()
})

test('a chassis already clearing the nose continues, and a rotated bumper never brakes into the guard', () => {
  const escape = new ContactEscape()
  const through = { ...late, x: nose + BUMPER }
  expect(escape.atDivider(through, goal, view(crossing))).toBeUndefined()
  const turned = { ...late, z: guard + BUMPER + 0.025, yaw: Math.PI / 4 }
  expect(fieldClear(turned.x, turned.z, extent(turned.yaw))).toBeTrue()
  expect(escape.atDivider(turned, goal, view(crossing))).toBeUndefined()
  expect(escape.bypass(time)).toBeUndefined()
})

test('progress toward the clear side buys another observation only while the crossing is distant', () => {
  const moving = { ...early, x: approach - 0.4, vx: 2.6, vz: 0.7 }
  const bay = { ...goal, z: divider - BUMPER - 0.05 }
  const rising = { ...crossing, z: guard - 2.5, vz: 1.3 }
  const escape = new ContactEscape()
  expect(escape.atDivider(moving, bay, view(rising))).toBeUndefined()
  expect(escape.bypass(time)).toBeUndefined()
  // The same observation matters when our wheels are closing across the lane.
  expect(new ContactEscape().atDivider({ ...moving, vz: -moving.vz }, bay, view(rising))).toBe(
    'ramp',
  )
  // Do not let one safely distant track mask a second, immediate crossing.
  const near = { ...rising, index: 1, z: guard - 0.8 }
  expect(escape.atDivider(moving, bay, view(rising, near))).toBe('ramp')
  expect(escape.bypass(time)).toBe('ramp')
})
