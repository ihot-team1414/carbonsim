import { expect, test } from 'bun:test'
import {
  defaults,
  GRID,
  BUMPER,
  EXTEND_SPEED,
  type Plan,
  CUBE_REACH,
  minReach,
  CUBE_OFFSET,
  CUBE_GAP,
  REAR_RADIUS,
  plan,
  blocked,
  nearest,
  matches,
  laneZ,
  RAD,
  CONE_HEIGHT,
  REAR_ROLLER,
  FEED,
  HAND,
  CONE_REACH,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
  inside,
} from '../src/2023/motion'
import { objectCenter } from '../src/2023/renderer/trails'
import { squeeze } from '../src/2023/intake'
import { idOf } from '../src/2023/match'
import { nodeRegion } from '../src/2023/pieces'
import { regions } from '../src/2023/pieces/field'

function nodeBox(node: number) {
  const { volume } = regions.find((r) => r.id === nodeRegion('blue', node))!
  if (volume.shape.type !== 'box') throw Error('Nodes are boxes')
  return { center: volume.at!, half: volume.shape.half }
}
test('the shell fits each roller gap and relaxes away from the rollers', () => {
  const [x, z] = squeeze(CONE_REACH - HAND, 0.063, 1)
  expect(x * 0.063).toBeCloseTo(ROLLER_HALF_SPACING - ROLLER_RADIUS, 6)
  expect(z).toBeGreaterThan(1)
  expect(squeeze(CONE_HEIGHT, 0.017, 1)[0] * 0.017).toBeCloseTo(0.0254 - 0.01585, 6)
  expect(squeeze(CONE_REACH - HAND, 0.063, 0)).toEqual([1, 1])
  expect(squeeze(0.04, 0.075, 1)).toEqual([1, 1])
})
const { abs, cos, hypot, sin } = Math
const sources = ['floor', 'low', 'high'] as const
/** Every way to collect a kind of piece and every row to take it to. */
function each(piece: 'cone' | 'cube', check: (p: Plan) => void) {
  for (const source of sources)
    for (const side of source === 'floor' ? ([-1, 1] as const) : ([-1] as const))
      for (const row of [0, 1, 2]) {
        const col = piece === 'cube' ? 1 : 2
        check(plan({ ...defaults, piece, source, side, row, col, distance: minReach(piece) }))
      }
}
/** The seat a piece is carried in. It must not wander while the arm swings. */
function carried(p: Plan, slip: number) {
  const { position, rotation } = p.sample(p.driveStart).grasp!
  for (let t = p.driveStart; t < p.drop; t += 0.02) {
    const s = p.sample(t)
    expect(s.held).toBeTrue()
    expect(s.insertion).toBeGreaterThan(0.97)
    expect(hypot(...s.grasp!.position.map((v, i) => v - position[i]))).toBeLessThan(slip)
    const turned = s.grasp!.rotation.reduce((sum, v, i) => sum + v * rotation[i], 0)
    expect(abs(turned)).toBeGreaterThan(0.999)
    if (t < p.deploy) expect(inside(s.q, p.c.piece, true)).toBe(true)
  }
  return { position, rotation }
}

test('a cone goes in on the axis of the rollers, rides there and leaves the same way', () => {
  each('cone', (p) => {
    const { position, rotation: q } = carried(p, 0.01)
    // Point first between the pairs, no deeper than its flange allows.
    const [out, up, across] = position
    expect(out).toBeWithin(HAND, CONE_REACH + 0.01)
    expect(abs(up)).toBeLessThan(0.04)
    expect(abs(across)).toBeLessThan(0.035)
    const axis = [2 * (q[0] * q[1] - q[2] * q[3]), 1 - 2 * (q[0] ** 2 + q[2] ** 2)]
    // A station leaves it 11 to 13 degrees nose down.
    expect(axis[0]).toBeLessThan(-cos(16 * RAD))
    // Before the hand comes down on it, it stands or lies out of reach.
    expect(p.sample(p.intakeStart).insertion).toBe(0)
    expect(p.sample(p.free).insertion).toBeLessThan(0.5)
    expect(p.sample(p.free).held).toBeFalse()
    // The post holds it by the inside of its tip, a few degrees off upright. In the low
    // row it may tip over.
    if (p.c.row < 2) expect(abs(p.sample(p.total).roll)).toBeLessThan(0.17)
    expect(p.forces((p.intakeStart + p.grab) / 2).roller.rpm).toBeGreaterThan(0)
    expect(p.forces((p.drop + p.free) / 2).roller.rpm).toBeLessThan(0)
  })
})

test('the wrist waits still, pointing up the slide, while the chute brings the cone tip first', () => {
  const p = plan({ ...defaults, source: 'low', piece: 'cone' })
  const start = p.intakeStart
  const end = p.sample(p.grab)
  // The slide is at 35 degrees, and the team’s own setpoint comes to 51.
  expect(end.f.pitch).toBeWithin(35, 52)
  const travel = (t: number) => {
    const { cargo } = p.sample(t)
    return hypot(...cargo.map((v, i) => v - end.cargo[i]))
  }
  // The piece does the moving. It has further to come than the rollers reach.
  expect(travel(p.feedStart)).toBeGreaterThan(FEED)
  let previous = Infinity
  for (let i = 0; i <= 80; i++) {
    const t = start + ((p.grab - start) * i) / 80
    const s = p.sample(t)
    for (let j = 0; j < 5; j++) expect(s.q[j]).toBeCloseTo(end.q[j], 8)
    expect(s.yaw).toBeCloseTo(end.yaw, 8)
    // Close to the plane of the hand, point down and towards it.
    if (s.insertion || travel(t) < CONE_HEIGHT)
      expect(abs(sin(s.cargoYaw - s.yaw))).toBeLessThan(0.1)
    expect(travel(t)).toBeLessThan(previous + 0.004)
    previous = travel(t)
  }
  expect(previous).toBeLessThan(1e-6)
})
test('snap chooses the closest compatible lane from either direction across all three grids', () => {
  for (const piece of ['cube', 'cone'] as const)
    for (let row = 0; row < 3; row++)
      for (let z = -2.65; z <= 2.65; z += 0.017) {
        const goal = nearest(piece, row, z)
        expect(matches(piece, row, goal.col)).toBe(true)
        const d = Math.abs(laneZ(goal.section, goal.col) - z)
        for (const section of [-1, 0, 1])
          for (const col of [0, 1, 2])
            if (matches(piece, row, col) && Math.abs(laneZ(section, col) - z) < d - 1e-9)
              throw Error('Skipped a closer node.')
      }
})
test('each of 27 nodes accepts its intended piece on the stopped robot with yaw and two-axis error', () => {
  let count = 0
  for (const section of [-1, 0, 1])
    for (const row of [0, 1, 2])
      for (const col of [0, 1, 2])
        for (const piece of ['cone', 'cube'] as const) {
          if (!matches(piece, row, col)) continue
          const c = { ...defaults, section, row, col, piece, gap: 0.0508 }
          const z = laneZ(section, col)
          const x = GRID - BUMPER - c.gap
          // At the two outer nodes the yawed bumper only fits on the inboard side.
          const lateral = z > 0 ? -0.0508 : 0.0508
          const p = plan(c, { mode: 'score', x, z: z + lateral, yaw: 0.074 })
          // Only a cube for the low row needs a little more room than this.
          const dock = p.dock[3]
          if (piece === 'cone' || row < 2) expect(dock).toBeCloseTo(x, 8)
          else expect(dock).toBeWithin(x - 0.12, x)
          expect(p.phases.some((ph) => ['Strafe', 'Drive'].includes(ph.name))).toBe(true)
          expect(Math.abs(p.sample(p.drop).cargo[2] - z)).toBeLessThan(0.015)
          expect(p.flight.scored).toBeTrue()
          // Where it stops is up to the post, the shelf and its own bounces.
          // The field counts it once it lies still in the volume of its node.
          const rest = p.recorded(p.total)
          const { position } = rest.tape.track.sample(rest.time).pieces[0]
          const { center, half } = nodeBox(idOf(c))
          expect(Math.abs(position[0] - center[0])).toBeLessThan(half[0] + 0.06)
          expect(Math.abs(position[2] - center[2])).toBeLessThan(half[2] + 0.06)
          if (piece === 'cone' && row < 2)
            expect(Math.hypot(position[0] - p.goal.x, position[2] - z)).toBeLessThan(0.06)
          for (let t = 0; t < p.total; t += 0.012) {
            const { q, yaw, held, phase, speed } = p.sample(t)
            const issue = blocked(q, c, held)
            if (issue) throw Error(JSON.stringify({ c, t, issue }))
            // A piece on the low row counts once the bumper has backed off it.
            const back = phase.name === 'Stow' && row === 2 ? 0.081 : 0
            if (
              ['Place', 'Release', 'Clear', 'Stow'].includes(phase.name) &&
              (q[3] > dock + 1e-5 ||
                q[3] < dock - back - 1e-5 ||
                Math.abs(q[4] - z) > 1e-6 ||
                Math.abs(yaw) > 1e-7 ||
                (speed > 1e-7 && !back))
            )
              throw Error('Base moved while scoring')
            if (t >= p.deploy) expect(speed).toBeLessThanOrEqual(EXTEND_SPEED)
          }
          count++
        }
  expect(count).toBe(36)
}, 30000)

test('a cube sits between the front and rear rollers wherever it came from', () => {
  expect(CUBE_GAP).toBeCloseTo(0.18155, 7)
  expect(CUBE_REACH - CUBE_GAP / 2).toBeCloseTo(REAR_ROLLER + REAR_RADIUS, 8)
  expect(CUBE_REACH + CUBE_GAP / 2).toBeCloseTo(HAND - ROLLER_RADIUS, 8)
  each('cube', (p) => {
    const { position } = carried(p, 0.01)
    const [out, up, across] = position
    expect(out).toBeWithin(REAR_ROLLER, HAND)
    // Under the hand, pressed up against the lower pair, and off a tray in between.
    expect(up).toBeWithin(-CUBE_OFFSET, p.c.source === 'high' ? 0 : -0.03)
    expect(abs(across)).toBeLessThan(0.02)
    expect(p.sample(p.free).insertion).toBeLessThan(0.2)
    // Off a tray it is already in by the time the hand gets to where it stops.
    if (p.c.source !== 'high') expect(p.sample(p.intakeStart).insertion).toBe(0)
    // The upper pair turns the other way for a cube. It helps to push it out below, so
    // it goes on like that when the hand lets go.
    if (p.c.source !== 'high')
      expect(p.forces((p.intakeStart + p.grab) / 2).roller.rpm).toBeLessThan(0)
    expect(p.forces((p.drop + p.free) / 2).roller.rpm).toBeLessThan(0)
  })
})
test('the 3D path tracks the cone center through yaw and ends on the post', () => {
  const p = plan(defaults, { mode: 'score', x: -3.2, z: 0.57, yaw: 1.1 })
  const s = p.sample(0)
  const v = objectCenter(s, 'cone')
  // Out along the wrist and across it, from where the wheels hold the base.
  const { position, rotation: q } = s.grasp!
  const tilt = [2 * (q[0] * q[1] - q[2] * q[3]), 1 - 2 * (q[0] ** 2 + q[2] ** 2)]
  const [out, up] = [0, 1].map((i) => position[i] + (tilt[i] * CONE_HEIGHT) / 2)
  const pitch = s.f.pitch * RAD
  const along = s.f.wx - s.q[3] + out * cos(pitch) - up * sin(pitch)
  expect(v.x).toBeCloseTo(s.q[3] + along * cos(s.yaw) - position[2] * sin(s.yaw), 2)
  expect(v.z).toBeCloseTo(s.q[4] + along * sin(s.yaw) + position[2] * cos(s.yaw), 2)
  expect(v.y).toBeCloseTo(s.f.wy + out * sin(pitch) + up * cos(pitch), 2)
  const end = objectCenter(p.sample(p.total), 'cone')
  expect(Math.hypot(end.x - p.goal.x, end.z - laneZ(p.c.section, p.c.col))).toBeLessThan(0.05)
  expect(p.forces(0).roller.rpm).toBe(0)
})
