import { expect, test } from 'bun:test'
import {
  defaults,
  GRID,
  BUMPER,
  EXTEND_SPEED,
  CHUTE_SLIDE,
  type Plan,
  CUBE_REACH,
  CUBE_FEED,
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
test('the shell fits each roller gap and relaxes away from the rollers', () => {
  const [x, z] = squeeze(CONE_REACH - HAND, 0.063, 1)
  expect(x * 0.063).toBeCloseTo(ROLLER_HALF_SPACING - ROLLER_RADIUS, 6)
  expect(z).toBeGreaterThan(1)
  expect(squeeze(CONE_HEIGHT, 0.017, 1)[0] * 0.017).toBeCloseTo(0.0254 - 0.01585, 6)
  expect(squeeze(CONE_REACH - HAND, 0.063, 0)).toEqual([1, 1])
  expect(squeeze(0.04, 0.075, 1)).toEqual([1, 1])
})
// Resolve a world point in the wrist frame. The planar FK x includes the chassis origin.
function wristFrame(s: ReturnType<Plan['sample']>, x: number, y: number, z: number) {
  const dx = x - s.q[3],
    dz = z - s.q[4]
  const forward = dx * Math.cos(s.yaw) + dz * Math.sin(s.yaw) - (s.f.wx - s.q[3])
  const up = y - s.f.wy
  expect(dz * Math.cos(s.yaw) - dx * Math.sin(s.yaw)).toBeCloseTo(0, 7)
  const u = Math.cos(s.f.pitch * RAD),
    v = Math.sin(s.f.pitch * RAD)
  return { along: forward * u + up * v, normal: up * u - forward * v }
}

test('cone feeds on axis, reaches the rear rollers, rotates rigidly and clears before seating', () => {
  for (const source of ['floor', 'low', 'high'] as const)
    for (const side of (source === 'floor' ? [-1, 1] : [-1]) as (1 | -1)[])
      for (const row of [0, 1, 2]) {
        const p = plan({ ...defaults, piece: 'cone', source, side, row })
        const start = p.phases.find((ph) => ph.name === 'Intake')!.start
        for (let i = 0; i <= 100; i++) {
          const t = start + ((p.free - start) * i) / 100
          const s = p.sample(t)
          const { cargo, cargoYaw, roll, insertion, q } = s
          const d = CONE_HEIGHT * Math.sin(roll)
          const tip = wristFrame(
            s,
            cargo[0] - d * Math.cos(cargoYaw),
            cargo[1] + CONE_HEIGHT * Math.cos(roll),
            cargo[2] - d * Math.sin(cargoYaw),
          )
          expect(tip.normal).toBeCloseTo(0, 7)
          const remaining = tip.along - REAR_ROLLER
          if (source === 'low' && t < p.grab && remaining > FEED) expect(insertion).toBe(0)
          else expect(remaining).toBeCloseTo((1 - insertion) * FEED, 7)
          if (t >= p.driveStart && t < p.deploy) expect(inside(q, 'cone', true)).toBe(true)
        }
        expect(p.sample(p.grab).insertion).toBe(1)
        expect(p.sample(p.free).insertion).toBeCloseTo(0)
        expect(p.sample(p.total).roll).toBeCloseTo(0)
        expect(p.forces((start + p.grab) / 2).roller.rpm).toBeGreaterThan(0)
        expect(p.forces((p.drop + p.free) / 2).roller.rpm).toBeLessThan(0)
      }
})

test('the single substation slides a cone tip first down 35 degrees into a fixed wrist', () => {
  const p = plan({ ...defaults, source: 'low', piece: 'cone' })
  const start = p.phases.find((ph) => ph.name === 'Intake')!.start
  const end = p.sample(p.grab)
  expect(end.f.pitch).toBeCloseTo(35, 8)
  expect(CHUTE_SLIDE).toBeGreaterThan(FEED)
  let previous = Infinity
  for (let i = 0; i <= 80; i++) {
    const s = p.sample(start + ((p.grab - start) * i) / 80)
    for (let j = 0; j < 5; j++) expect(s.q[j]).toBeCloseTo(end.q[j], 8)
    expect(s.yaw).toBeCloseTo(end.yaw, 8)
    expect(Math.cos(s.cargoYaw - s.yaw)).toBeCloseTo(1, 8)
    const base = wristFrame(s, s.cargo[0], s.cargo[1], s.cargo[2])
    const remaining = base.along - CONE_REACH
    expect(base.normal).toBeCloseTo(0, 8)
    expect(Math.sin(s.roll)).toBeCloseTo(Math.cos(35 * RAD), 8)
    expect(Math.cos(s.roll)).toBeCloseTo(-Math.sin(35 * RAD), 8)
    expect(remaining).toBeLessThan(previous)
    if (i === 0) expect(remaining).toBeCloseTo(CHUTE_SLIDE, 8)
    if (i === 80) expect(remaining).toBeCloseTo(0, 8)
    previous = remaining
  }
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
          expect(p.phases.some((ph) => ph.name === 'Strafe')).toBe(true)
          expect(p.sample(p.drop).cargo[2]).toBeCloseTo(z, 8)
          expect(p.flight.scored).toBeTrue()
          const rest=p.sample(p.total).cargo
          expect(rest[0]).toBe(p.flight.at(2).x)
          expect(rest[1]).toBeCloseTo(p.goal.rest,3)
          expect(Math.abs(rest[0]-p.goal.x)).toBeLessThan(piece==='cube'?.13:row===2?.03:.001)
          for (let t = 0; t < p.total; t += 0.012) {
            const { q, yaw, held, phase, speed } = p.sample(t)
            const issue = blocked(q, c, held)
            if (issue) throw Error(JSON.stringify({ c, t, issue }))
            if (
              ['Place', 'Release', 'Clear', 'Stow'].includes(phase.name) &&
              (Math.abs(q[3] - x) > 1e-5 ||
                Math.abs(q[4] - z) > 1e-6 ||
                Math.abs(yaw) > 1e-7 ||
                speed > 1e-7)
            )
              throw Error('Base moved while scoring')
            if (t >= p.deploy) expect(speed).toBeLessThanOrEqual(EXTEND_SPEED)
          }
          count++
        }
  expect(count).toBe(36)
}, 30000)

test('cube grips from either side stay centered in the front-to-rear pocket through intake and release', () => {
  expect(CUBE_GAP).toBeCloseTo(0.18155, 7)
  expect(CUBE_REACH - CUBE_GAP / 2).toBeCloseTo(REAR_ROLLER + REAR_RADIUS, 8)
  expect(CUBE_REACH + CUBE_GAP / 2).toBeCloseTo(HAND - ROLLER_RADIUS, 8)
  for (const source of ['floor', 'high', 'low'] as const)
    for (const side of (source === 'floor' ? [-1, 1] : [-1]) as (1 | -1)[])
      for (const row of [0, 1, 2]) {
        const p = plan({ ...defaults, piece: 'cube', col: 1, row, source, side })
        const start = p.phases.find((ph) => ph.name === 'Intake')!.start
        for (let i = 0; i <= 150; i++) {
          const t = start + ((p.free - start) * i) / 150
          const s = p.sample(t)
          const center = objectCenter(s, 'cube')
          const { along, normal } = wristFrame(s, center.x, center.y, center.z)
          expect(along).toBeCloseTo(CUBE_REACH, 7)
          expect(normal).toBeCloseTo(-(CUBE_OFFSET + (1 - s.insertion) * CUBE_FEED), 7)
          if (t >= p.driveStart && t < p.deploy) expect(inside(s.q, 'cube', true)).toBe(true)
        }
        expect(p.sample(p.free).insertion).toBeCloseTo(0)
        expect(p.sample(p.total).roll).toBeCloseTo(p.sample(p.settled).roll, 8)
        expect(Math.sin(2 * p.sample(p.total).roll)).toBeCloseTo(0, 4)
      }
})
test('the 3D path tracks the cone center through yaw and terminates at its seated height', () => {
  const p = plan(defaults, { mode: 'score', x: -3.2, z: 0.57, yaw: 1.1 })
  const s = p.sample(0)
  const v = objectCenter(s, 'cone')
  const centerDistance = CONE_REACH - CONE_HEIGHT / 2
  const along = s.f.wx - s.q[3] + centerDistance * Math.cos(s.f.pitch * RAD)
  expect(v.x).toBeCloseTo(s.q[3] + along * Math.cos(s.yaw), 8)
  expect(v.z).toBeCloseTo(s.q[4] + along * Math.sin(s.yaw), 8)
  expect(v.y).toBeCloseTo(s.f.wy + centerDistance * Math.sin(s.f.pitch * RAD), 8)
  expect(objectCenter(p.sample(p.total), 'cone').y).toBeCloseTo(p.goal.rest + CONE_HEIGHT / 2, 3)
  expect(p.forces(0).roller.rpm).toBe(0)
})
