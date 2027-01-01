import { expect, test } from 'bun:test'
import { clearance } from './approachGeometry'
import { Compliance } from '../src/2023/compliance'
import { community, loading } from '../src/2023/approach'
import { FIELD_CENTER_X, FIELD_MAX_Z } from '../src/2023/fieldLayout'
import { Match } from '../src/2023/match'
import {
  BUMPER,
  DRIVE_ACCEL,
  EXTEND_SPEED,
  GRID,
  RAD,
  blocked,
  cubeExtent,
  defaults,
  extent,
  fk,
  folded,
  inside,
  laneZ,
  limits,
  plan,
  startingBase,
  windUp,
  type Plan,
} from '../src/2023/motion'
import { terrainPose } from '../src/2023/terrain'
import { Traffic } from '../src/2023/traffic'

function checkReach(p: Plan, name: 'Deploy' | 'Approach') {
  const phase = p.phases.find((ph) => ph.name === name)!
  const { distance, stop, duration, span } = phase.approach!
  const initial = p.sample(phase.start)
  expect(initial.q.slice(0, 3)).toEqual(folded().slice(0, 3))
  expect(p.sample(stop).speed).toBe(0)
  // A stroke down onto a piece may start as the last few centimetres are braked.
  expect(stop).toBeLessThanOrEqual(phase.end + (name === 'Approach' ? 0.15 + 1e-9 : 0))
  expect(span).toBeGreaterThanOrEqual(duration)
  const dock = phase.at(phase.end)
  const start = fk(folded(), p.c.piece)
  const dt = 0.0025
  let length = 0,
    opened = 0,
    progress = 0
  for (let t = phase.start; t < stop; t += dt) {
    const { q, yaw, speed, held, f } = p.sample(t)
    const a = p.sample(t - dt).q,
      b = p.sample(t + dt).q
    length += Math.hypot(b[3] - q[3], b[4] - q[4])
    expect(
      Math.hypot(a[3] + b[3] - 2 * q[3], a[4] + b[4] - 2 * q[4]) / dt ** 2,
    ).toBeLessThanOrEqual(DRIVE_ACCEL)
    const remaining = Math.hypot(q[3] - dock[3], q[4] - dock[4])
    // Measure physical roller movement relative to the frame. Relabeling
    // more of the drive as Deploy must not satisfy the lead requirement.
    const travel = Math.hypot(f.mx - q[3] - start.mx, f.my - start.my)
    if (!opened && travel >= 0.05) opened = remaining
    if (remaining > 1) progress = Math.max(progress, travel)
    const mirror = 2 * FIELD_CENTER_X - q[3]
    expect(community(mirror, q[4], extent(yaw))).toBeFalse()
    expect(loading(mirror, q[4], extent(yaw))).toBeFalse()
    expect(blocked(q, p.c, held)).toBe('')
    expect(speed).toBeLessThanOrEqual(EXTEND_SPEED)
    const ground = terrainPose(q[3], q[4], yaw)
    expect(ground.surface).not.toBe('charge station')
    if (!inside(q, p.c.piece, held)) {
      const error = Math.abs(yaw - phase.yaw(stop))
      const size = p.c.piece === 'cone' ? 0.122 : cubeExtent(f.pitch)
      const front = Math.max(f.mx + 0.074, f.wx + 0.081, held ? f.x + size : q[3]) - q[3]
      expect(error).toBeLessThan(0.41)
      expect((front - BUMPER) * Math.sin(error)).toBeLessThan(0.09)
      if (speed > 3.8) expect(front - BUMPER).toBeLessThan(0.65)
    }
    const load = p.forces(t)
    expect(load.usage).toBeLessThanOrEqual(1)
    expect(load.tip).toBeGreaterThan(0.028)
  }
  expect(length).toBeCloseTo(distance, 4)
  // At a wall the hand stays inside the bumper, and needs a third of a second. Off the
  // station the robot has only just picked up speed again.
  if (name === 'Approach') expect(opened).toBeGreaterThan(p.c.passage === 'station' ? 0.5 : 0.9)
  else expect(opened).toBeGreaterThan(p.c.passage === 'station' ? 1.4 : 1.75)
  if (name !== 'Approach') expect(progress).toBeGreaterThan(0.2)
}

test('Auto opens several metres out and arrives ready to place', () => {
  const p = new Match().auto(defaults, startingBase(defaults))!
  const start = p.sample(p.deploy)
  expect(start.speed).toBeGreaterThan(3)
  expect(start.phase.approach!.distance).toBeGreaterThan(3)
  const { stop } = start.phase.approach!
  const ready = p.sample(stop - 0.05).q
  const parked = p.sample(stop).q
  for (let i = 0; i < 3; i++) expect(ready[i]).toBeCloseTo(parked[i], 9)
  expect(p.sample(stop).phase.name).toBe('Place')
  expect(p.settled).toBeLessThan(6.55)
  checkReach(p, 'Deploy')
})

test('all three passages open on the drive, but only after the rear wheels leave the station', () => {
  for (const passage of ['bump', 'station', 'clear'] as const) {
    const p = plan({ ...defaults, section: 1, passage }, { mode: 'cycle', roundTrip: true })
    let crossings = 0,
      onDeck = false
    for (let i = 0; i / 360 <= p.total; i++) {
      const { q, yaw } = p.sample(i / 360)
      const riding = terrainPose(q[3], q[4], yaw).surface === 'charge station'
      if (riding && !onDeck) crossings++
      if (riding) expect(q.slice(0, 3)).toEqual(folded().slice(0, 3))
      onDeck = riding
    }
    expect(crossings).toBe(passage === 'station' ? 2 : 0)
    checkReach(p, 'Deploy')
    checkReach(p, 'Approach')
  }
})

test('even short cube reaches and Live assists begin well before the stop', () => {
  for (const row of [0, 1, 2]) {
    const c = {
      ...defaults,
      piece: 'cube' as const,
      toss: true,
      col: 1,
      row,
      section: 1,
      seed: 1414,
    }
    const p = plan(c, { mode: 'cycle', x: GRID - BUMPER, z: 0, yaw: 0 })
    checkReach(p, 'Approach')
    checkReach(p, 'Deploy')
    // Two centimetres short of it.
    expect(p.sample(p.intakeStart).speed).toBeLessThan(0.35)
    expect(p.sample(p.grab).speed).toBe(0)
    expect(p.sample(p.drop).speed).toBe(0)
  }
  const live = plan({ ...defaults, section: 1 }, { mode: 'score', x: -6, z: 0.3, yaw: 1.3 })
  checkReach(live, 'Deploy')
})

test('a low hybrid reach stretches the checked wrist path and finishes before stopping', () => {
  const c = { ...defaults, row: 2, section: 1, passage: 'clear' as const, seed: 1 }
  const z = laneZ(1, 2)
  const p = plan(c, {
    mode: 'cycle',
    x: GRID - BUMPER,
    z,
    yaw: 0,
    predict: () => [{ x: -5, z: 4.7, yaw: 0 }],
  })
  checkReach(p, 'Deploy')
  const reach = p.sample(p.deploy).phase
  const { stop, duration, span } = reach.approach!
  const parked = plan(c, { mode: 'score', x: p.dock[3], z, yaw: 0 })
  expect(reach.start + span).toBeLessThan(stop - 0.05)
  for (let t = reach.start; t < reach.end; t += 0.005) {
    const q = parked.sample(duration * Math.min(1, (t - reach.start) / span)).q
    for (let i = 0; i < 3; i++) expect(reach.at(t)[i]).toBeCloseTo(q[i], 8)
  }
})

test('even a legacy low cube request reaches for a thrown cube before stopping', () => {
  const c = { ...defaults, piece: 'cube' as const, col: 1, distance: 0.8, seed: 1414, toss: false }
  const p = plan(c, { mode: 'pickup', x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 })
  // Called at once. The player still has to wind up.
  expect(p.feedStart).toBeCloseTo(windUp, 10)
  const flight = p.incoming!
  // It lies still by the time the hand starts down onto it.
  expect(flight.duration).toBeLessThan(p.intakeStart)
  const release = flight.at(0).cargo
  const bounce = flight.at(flight.impact).cargo
  expect(release[1] - bounce[1]).toBeGreaterThan(0.5)
  expect(bounce[0] - release[0]).toBeGreaterThan(1)
  checkReach(p, 'Approach')
  const phase = p.phases.find((phase) => phase.name === 'Approach')!
  const start = phase.start
  const entry = p.sample(p.intakeStart)
  expect(p.sample(p.intakeStart - 0.2).speed).toBeGreaterThan(0.5)
  // The stroke starts while the last few centimetres are braked away.
  expect(entry.speed).toBeWithin(0, 0.2)
  expect(p.sample(phase.approach!.stop).speed).toBeCloseTo(0, 6)
  expect(p.pick[3] - entry.q[3]).toBeWithin(-0.02, 0.02)
  // The hand arrives at its full reach well above the cube.
  expect(entry.f.y).toBeGreaterThan(0.121 + 0.061)
  const flex = new Compliance(c.seed)
  let lowest = Infinity,
    lastHeight = Infinity
  const parked = p.sample(p.intakeStart)
  for (let i = Math.floor(start * 360); i <= Math.ceil(p.intakeStart * 360); i++) {
    const t = Math.min(p.intakeStart, Math.max(start, i / 360))
    const s = p.sample(t)
    if (t > p.feedStart + flight.duration + 1 / 60)
      for (let j = 0; j < 3; j++) expect(s.cargo[j]).toBeCloseTo(parked.cargo[j], 4)
    expect(s.held).toBeFalse()
    lowest = Math.min(lowest, clearance(p, t, flex))
    for (const [j, [lo, hi]] of limits.entries()) {
      expect(s.q[j]).toBeGreaterThanOrEqual(lo)
      expect(s.q[j]).toBeLessThanOrEqual(hi)
    }
    if (t >= p.intakeStart - 0.3) {
      expect(s.f.y).toBeLessThanOrEqual(lastHeight + 1e-9)
      lastHeight = s.f.y
    }
  }
  expect(lowest).toBeGreaterThan(0)
  expect(p.sample(p.driveStart).held).toBeTrue()
})

test('an oblique approach leaves room for the front roller ends beside the glass', () => {
  for (const seed of [373620760, 298054209, 683, 886, 921, 26]) {
    const c = { ...defaults, piece: 'cube' as const, toss: true, col: 1, seed }
    const p = plan(c, { mode: 'pickup', x: GRID - BUMPER, z: 1.6764, yaw: 0 })
    expect(p.missed).toBeFalse()
    const reach = p.phases.find((ph) => ph.name === 'Approach')!
    expect(reach.approach!.distance).toBeGreaterThan(1)
    for (let t = reach.start; t <= p.grab; t += 0.0025) {
      const { q, f, yaw } = p.sample(t)
      // End of the front axle in the STEP, relative to the roller axis.
      const front = f.mx - q[3] + 0.0234 * Math.cos(f.pitch * RAD)
      const edge = q[4] + front * Math.sin(yaw) + 0.2614 * Math.abs(Math.cos(yaw))
      expect(edge).toBeLessThanOrEqual(FIELD_MAX_Z)
    }
  }
})

test('a crossing robot delays the arm without slowing the drive', () => {
  const config = { ...defaults, section: 1 }
  const p = plan(config)
  const stop = p.sample(p.deploy).phase.approach!.stop
  const delayed = plan(config, {
    mode: 'cycle',
    predict: (t) => {
      if (t < stop - 0.52 || t > stop - 0.45) return []
      const { q } = p.sample(t)
      return [{ x: q[3] + 1.03, z: q[4], yaw: 0 }]
    },
  })
  expect(delayed.deploy).toBeGreaterThan(p.deploy + 0.1)
  for (let t = p.driveStart; t <= stop; t += 0.005) {
    const a = p.sample(t),
      b = delayed.sample(t)
    expect(a.q.slice(3)).toEqual(b.q.slice(3))
    expect(a.speed).toEqual(b.speed)
    expect(a.yaw).toEqual(b.yaw)
  }
})

test('switching recordings preserves the played arm and cannot anticipate a later opening', () => {
  const config = { ...defaults, section: 1 }
  const early = plan(config)
  const stop = early.sample(early.deploy).phase.approach!.stop
  const crossing = (t: number) => {
    if (t < stop - 0.52 || t > stop - 0.45) return []
    const { q } = early.sample(t)
    return [{ x: q[3] + 1.03, z: q[4], yaw: 0, vx: 0, vz: 0 }]
  }
  const late = plan(config, { mode: 'cycle', predict: crossing })
  const cursor = (early.deploy + late.deploy) / 2
  const recording = new Traffic(true)
  recording.now = cursor
  recording.replay.at = crossing
  const committed = recording.start(early, cursor)
  recording.replay.at = () => []
  const available = recording.start(late, cursor)
  expect(available.deploy).toBeGreaterThanOrEqual(cursor)
  // Both commands keep the reach that was already issued. An empty
  // recording supplies no information about what happens beyond now.
  expect(available.deploy).toBe(late.deploy)
  expect(committed.deploy).toBe(early.deploy)
  for (let t = 0; t <= cursor; t += 0.01) {
    expect(available.sample(t).q).toEqual(late.sample(t).q)
    expect(committed.sample(t).q).toEqual(early.sample(t).q)
  }
  expect(committed.sample(cursor).q).toEqual(early.sample(cursor).q)
})

test('a full turn into the grid has no angular impulse when the arm finishes stowing', () => {
  const c = {
    ...defaults,
    piece: 'cube' as const,
    seed: 2712291345,
    section: -1,
    col: 1,
    row: 1,
    gap: 0.045,
  }
  const p = plan(c, { mode: 'score', x: -4, z: -1.5, yaw: 2 * Math.PI })
  expect(p.settled).toBeGreaterThan(p.stowed)
  expect(p.sample(p.stowed).yaw).toBeCloseTo(p.sample(p.stowed - 0.01).yaw, 10)
  expect(p.forces(p.stowed).usage).toBeLessThan(1)
})
