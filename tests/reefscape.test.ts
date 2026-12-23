import { expect, test } from 'bun:test'
import { segmentDistanceSquared } from '../shared/planning'
import { hang } from '../src/2025/climb'
import {
  algaeOnArm,
  coralInSlot,
  design,
  dock,
  inch,
  contactX,
  extension,
  onPath,
  pathLength,
  travelAt,
  poses,
  reefSpec,
  toField,
  turnToField,
  type PoseName,
} from '../src/2025/design'
import {
  BRANCHES,
  CORAL_BORE,
  CORAL_LENGTH,
  CORAL_RADIUS,
  FACES,
  FIELD,
  LENGTH,
  PIPE_RADIUS,
  REEFS,
  REEF_OUTLINES,
  STATIONS,
  WIDTH,
  branchLevels,
  overlaps,
  place,
  sides,
  stagedAlgae,
} from '../src/2025/field'
import { Joint, Lift, swept } from '../src/2025/mechanism'
import { obstacles, reefDock, route, stationDock } from '../src/2025/navigation'
import { Pieces } from '../src/2025/pieces'
import { Atoll, idle, intakeOdds } from '../src/2025/robot'
import { CORAL_POINTS, displayClock, enabled, HORN, phaseAt, Tally } from '../src/2025/rules'

const dt = 1 / 180

test('the point table matches the manual', () => {
  const t = new Tally('blue')
  const auto = 10,
    teleop = 60
  for (const [level, a, b] of [
    ['L1', 3, 2],
    ['L2', 4, 3],
    ['L3', 6, 4],
    ['L4', 7, 5],
  ] as const) {
    expect(CORAL_POINTS.auto[level]).toBe(a)
    expect(t.addCoral(level, auto)).toBe(a)
    expect(t.addCoral(level, teleop)).toBe(b)
  }
  expect(t.coralPoints).toBe(34)
  t.processor = 2
  t.net = 3
  expect(t.algaePoints).toBe(24)
  t.leaves.add(0).add(1)
  expect(t.leavePoints).toBe(6)
  t.barge = ['deep', 'park', 'shallow']
  expect(t.bargePoints).toBe(20)
  t.fouls = 6
  expect(t.score).toBe(34 + 24 + 6 + 20 + 6)
})

test('ranking points follow the thresholds and the Coopertition bonus', () => {
  const t = new Tally('red')
  expect(t.rankingPoints(3)).toEqual({ auto: false, coral: false, barge: false })
  for (let i = 0; i < 7; i++) for (const l of ['L2', 'L3', 'L4'] as const) t.addCoral(l, 40)
  expect(t.rankingPoints(3).coral).toBe(false)
  t.coop = true
  expect(t.rankingPoints(3).coral).toBe(true)
  t.coop = false
  for (let i = 0; i < 7; i++) t.addCoral('L1', 40)
  expect(t.rankingPoints(3).coral).toBe(true)
  t.barge = ['deep', 'park', 'park']
  expect(t.rankingPoints(3).barge).toBe(true)
  for (const i of [0, 1, 2]) t.leaves.add(i)
  expect(t.rankingPoints(3).auto).toBe(false)
  t.addCoral('L1', 17.9)
  expect(t.rankingPoints(3).auto).toBe(true)
})

test('the clock runs 15 s, a 3 s delay and 2:15', () => {
  expect(phaseAt(14.99)).toBe('auto')
  expect(phaseAt(16)).toBe('delay')
  expect(enabled(16)).toBe(false)
  expect(phaseAt(18)).toBe('teleop')
  expect(displayClock(18)).toBe(135)
  expect(phaseAt(HORN - 20)).toBe('endgame')
  expect(enabled(HORN)).toBe(false)
  expect(displayClock(HORN)).toBe(0)
})

test('both Reefs have 36 distinct Branches and a half-turn symmetry', () => {
  for (const side of sides) {
    const list = BRANCHES[side]
    expect(list).toHaveLength(36)
    expect(new Set(list.map((b) => b.letter + b.level)).size).toBe(36)
    for (const face of FACES[side]) expect(list.filter((b) => b.face === face.id)).toHaveLength(6)
  }
  BRANCHES.blue.forEach((b, i) => {
    const r = BRANCHES.red[i]
    expect(b.letter + b.level).toBe(r.letter + r.level)
    const p = place('red', b.tip.x, b.tip.z)
    expect(p.x).toBeCloseTo(r.tip.x, 9)
    expect(p.z).toBeCloseTo(r.tip.z, 9)
  })
  // Figure 5-8: A is left of B from the blue drivers, who look along +X.
  const at = (name: string) => BRANCHES.blue.find((b) => b.letter + b.level === name)!.tip
  expect(at('AL4').x).toBeLessThan(REEFS.blue.x)
  expect(at('AL4').z).toBeLessThan(at('BL4').z)
  expect(at('GL4').x).toBeGreaterThan(REEFS.blue.x)
})

test('staged Algae alternates and blocks what it touches', () => {
  const p = new Pieces(1)
  expect(p.algae).toHaveLength(18)
  // Figure 6-3 and the STEP: the face toward the blue drivers holds a high ball.
  const drivers = FACES.blue.find((f) => f.n.x < -0.9)!
  expect(drivers.staged).toBe('high')
  expect(stagedAlgae('blue', drivers).y).toBeCloseTo(51.72 * inch, 6)
  for (const b of BRANCHES.blue) {
    const high = FACES.blue[b.face].staged === 'high'
    expect(p.open('blue', b), b.letter + b.level).toBe(
      b.level === 'L4' || (high && b.level === 'L2'),
    )
  }
  p.faceAlgae('blue', drivers.id)!.state = 'held'
  expect(BRANCHES.blue.filter((b) => b.face === drivers.id && p.open('blue', b))).toHaveLength(6)
})

// Dock against a face at the nominal pose, then run one tube out of the slot.
function placeCoral(level: 'L2' | 'L3' | 'L4', offset = 0, gap = 0, side = 'blue' as const) {
  const pieces = new Pieces(2)
  for (const a of pieces.algae) if (a.state === 'reef') a.state = 'held'
  const branch = BRANCHES[side].find((b) => b.level === level)!
  const pose = reefDock(side, FACES[side][branch.face], branch.hand * reefSpec.branch + offset, gap)
  const c = pieces.addCoral(side, 'exit')
  for (let travel = 0; travel < CORAL_LENGTH; travel += 0.004) {
    const s = coralInSlot(poses[level], travel)
    Object.assign(c, toField(pose, s.at))
    c.dir = turnToField(pose.yaw, s.dir)
    const hit = pieces.thread(c, side)
    if (hit) return { hit, pieces, branch, c }
  }
  return { hit: undefined, pieces, branch, c }
}

test('the L2, L3 and L4 poses put the bore on the measured Branch tips', () => {
  for (const level of branchLevels) {
    const { at, dir } = coralInSlot(poses[level])
    const tip = {
      y: design.half + reefSpec.face - reefSpec.tips[level].r,
      z: reefSpec.tips[level].y,
    }
    const along = (tip.y - at[1]) * dir[1] + (tip.z - at[2]) * dir[2]
    const off = Math.hypot(tip.y - at[1] - along * dir[1], tip.z - at[2] - along * dir[2])
    // Flush against the base, the tip waits just outside the lower rim.
    expect(off, level).toBeLessThan(CORAL_BORE - PIPE_RADIUS)
    expect(off, level).toBeLessThan(0.25 * inch)
    expect(along - CORAL_LENGTH / 2, level).toBeGreaterThan(0)
    expect(along - CORAL_LENGTH / 2, level).toBeLessThan(1 * inch)
    const { hit, pieces, branch, c } = placeCoral(level)
    expect(hit, level).toBe('threaded')
    for (let i = 0; i < 60; i++) pieces.step(dt, [])
    expect(c.state).toBe('scored')
    expect(pieces.scores).toHaveLength(1)
    expect(Math.hypot(c.x - branch.seat.x, c.y - branch.seat.y, c.z - branch.seat.z)).toBeLessThan(
      1e-6,
    )
  }
})

test('a Coral only scores when the bore clears the pipe', () => {
  const clearance = CORAL_BORE - PIPE_RADIUS
  for (const level of branchLevels) {
    expect(placeCoral(level, clearance - 0.002).hit, level).toBe('threaded')
    expect(placeCoral(level, clearance + 0.003).hit, level).toBe('hit')
    expect(placeCoral(level, 0.16).hit, level).toBeUndefined()
    // Far from the base the tube never reaches the tip.
    expect(placeCoral(level, 0, 0.5).hit, level).toBeUndefined()
  }
})

test('one Coral fits on each Branch', () => {
  const { pieces, branch, c } = placeCoral('L4')
  expect(pieces.occupied.blue[branch.id]).toBe(c.id)
  expect(pieces.open('blue', branch)).toBe(false)
  const second = pieces.addCoral('blue', 'exit')
  Object.assign(second, {
    x: branch.tip.x,
    y: branch.tip.y + CORAL_LENGTH / 2 - 0.004,
    z: branch.tip.z,
    dir: { x: 0, y: -1, z: 0 },
  })
  expect(pieces.thread(second, 'blue')).toBe('hit')
  expect(pieces.occupied.blue[branch.id]).toBe(c.id)
})

test('Algae poses reach both staged heights and the processor opening', () => {
  for (const [pose, height] of [
    ['algae_low', 'low'],
    ['algae_high', 'high'],
  ] as const) {
    const { at } = algaeOnArm(poses[pose])
    const ball = reefSpec.algae[height]
    expect(Math.abs(at[1] - (design.half + reefSpec.face - ball.r))).toBeLessThan(0.75 * inch)
    expect(Math.abs(at[2] - ball.y)).toBeLessThan(0.75 * inch)
  }
  const [, , z] = algaeOnArm(poses.processor).at
  expect(z - 8.125 * inch).toBeGreaterThan(7 * inch)
  expect(z + 8.125 * inch).toBeLessThan(27 * inch)
})

test('the intake path runs from the carpet, over the bumper, to the crosswise dock', () => {
  const [x, z] = onPath(0)
  expect(x).toBeCloseTo(contactX, 9)
  expect(z).toBeLessThan(CORAL_RADIUS + 0.2 * inch)
  // Roller A touches a tube that still lies on the carpet.
  const [ax, az] = design.rollers[0]
  expect(Math.hypot(ax - x, az - z)).toBeLessThan(CORAL_RADIUS + 1.3 * inch)
  for (let s = 0; s <= pathLength; s += 0.005) {
    const [px, pz] = onPath(s)
    // The tube may squeeze the pad a little, but never cuts through it.
    const gapX = Math.max(0, px - design.nose),
      gapZ = Math.max(0, pz - design.bumperZ[1], design.bumperZ[0] - pz)
    expect(Math.hypot(gapX, gapZ)).toBeGreaterThan(CORAL_RADIUS - 0.3 * inch)
    expect(travelAt(px)).toBeGreaterThanOrEqual(0)
  }
  const [ex, ez] = onPath(pathLength)
  expect(Math.hypot(ex - dock.at[0], ez - dock.at[2])).toBeLessThan(0.25 * inch)
  expect(Math.abs(dock.dir[1])).toBeCloseTo(1, 9)
})

test('the measured odds favour a crosswise tube inside the mouth', () => {
  const odds = (deg: number, offset = 0, speed = 9) =>
    intakeOdds((deg * Math.PI) / 180, offset * inch, speed * 0.3048)
  expect(odds(0)).toBeGreaterThan(0.95)
  expect(odds(40)).toBeLessThan(odds(20))
  expect(odds(90)).toBeLessThan(0.1)
  expect(odds(0, 4)).toBeGreaterThan(0.85)
  expect(odds(0, 9)).toBe(0)
  expect(odds(0, 0, 3)).toBeLessThan(odds(0))
  expect(odds(0, 0, 15)).toBeGreaterThan(0.95)
})

test('the rollers stay inside the G415 reach through the whole swing', () => {
  for (const name of Object.keys(poses) as PoseName[])
    for (let q = design.intake.min; q <= design.intake.max; q += 0.02)
      expect(extension(poses[name], q)).toBeLessThan(18 * inch)
})

test('the L1 pose drops a tube into the trough from the middle of a face', () => {
  let scored = 0
  for (let seed = 1; seed <= 20; seed++) {
    const g = new Pieces(seed)
    const face = FACES.blue[seed % 6]
    const pose = reefDock('blue', face, 0)
    const robot = new Atoll('blue', pose, seed)
    robot.lift.elevator.q = poses.L1.lift
    robot.lift.arm.q = poses.L1.arm
    robot.preload(g.preload('blue', 0))
    robot.command = { ...idle, pose: 'L1', eject: true }
    for (let i = 0; i < 180; i++) {
      robot.advance(dt, g, true)
      g.step(dt, [robot.body])
    }
    if (g.scores.some((s) => s.kind === 'coral' && s.level === 'L1')) scored++
  }
  expect(scored).toBeGreaterThanOrEqual(16)
})

test('dropped Coral comes to rest on the carpet in front of the station', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const p = new Pieces(seed)
    const c = p.feed('blue', (seed % 2) as 0 | 1, 0, 0.1)!
    for (let i = 0; i < 180 * 5; i++) p.step(dt, [])
    expect(c.state).toBe('floor')
    expect(Math.abs(c.dir.y)).toBeLessThan(1e-3)
    const s = STATIONS.blue[seed % 2]
    const out = (c.x - s.center.x) * s.inward.x + (c.z - s.center.z) * s.inward.z
    expect(out).toBeGreaterThan(0.4)
    expect(out).toBeLessThan(1.8)
  }
})

test('every move between poses obeys the joint limits and clears the dock', () => {
  const names = Object.keys(poses) as PoseName[]
  for (const from of names)
    for (const to of names) {
      const lift = new Lift(poses[from])
      let time = 0,
        v = 0,
        w = 0
      while (!lift.at(poses[to], 1e-4, 1e-4) && time < 3) {
        lift.step(dt, poses[to])
        time += dt
        const { elevator, arm } = lift
        const label = `${from} to ${to}`
        expect(Math.abs(elevator.v), label).toBeLessThanOrEqual(design.elevator.v + 1e-9)
        expect(Math.abs(arm.v), label).toBeLessThanOrEqual(design.arm.v + 1e-9)
        expect(Math.abs(elevator.v - v), label).toBeLessThanOrEqual(design.elevator.a * dt + 1e-9)
        expect(Math.abs(arm.v - w), label).toBeLessThanOrEqual(design.arm.a * dt + 1e-9)
        expect(swept(lift.pose), label).toBe(false)
        v = elevator.v
        w = arm.v
      }
      expect(time, `${from} to ${to}`).toBeLessThan(1.3)
    }
})

test('a joint profile takes the trapezoid time and never overshoots', () => {
  const j = new Joint(design.elevator)
  j.q = design.elevator.min
  const goal = design.elevator.max
  const predicted = j.eta(goal)
  let time = 0,
    top = 0
  while (Math.abs(j.q - goal) > 1e-6 && time < 3) {
    j.step(dt, goal)
    time += dt
    top = Math.max(top, j.q)
  }
  expect(top).toBeLessThanOrEqual(goal + 1e-6)
  expect(Math.abs(time - predicted)).toBeLessThan(0.05)
})

test('routes keep a turning robot out of the Reef', () => {
  for (const side of sides)
    for (const bay of [0, 1] as const)
      for (const face of FACES[side]) {
        const from = stationDock(side, bay, 0),
          to = reefDock(side, face, 0)
        const path = route(from, to, obstacles(side))
        // The circumscribed circle of the bumpers has to miss every edge.
        for (let i = 2; i < path.length - 1; i++)
          for (let k = 0; k <= 10; k++) {
            const x = path[i - 1].x + ((path[i].x - path[i - 1].x) * k) / 10,
              z = path[i - 1].z + ((path[i].z - path[i - 1].z) * k) / 10
            for (const [j, p] of REEF_OUTLINES[side].entries()) {
              const q = REEF_OUTLINES[side][(j + 1) % 6]
              const d = Math.sqrt(segmentDistanceSquared(x, z, p.x, p.z, q.x, q.z))
              expect(d).toBeGreaterThan(design.half * Math.SQRT2 - 1e-3)
            }
          }
      }
})

test('stations and field outline match the drawings', () => {
  expect(LENGTH / inch).toBeCloseTo(690.875, 3)
  expect(WIDTH / inch).toBeCloseTo(317, 3)
  expect(FIELD.segments).toHaveLength(16)
  for (const s of STATIONS.blue) {
    // The panel closes the corner between the guardrail and the wall.
    expect(Math.min(s.a.x, s.b.x)).toBeLessThan(0.05)
    expect(Math.min(s.a.z, s.b.z, WIDTH - s.a.z, WIDTH - s.b.z)).toBeLessThan(0.05)
  }
  const square = [
    { x: 0, z: 0 },
    { x: 1, z: 0 },
    { x: 1, z: 1 },
    { x: 0, z: 1 },
  ]
  expect(
    overlaps(
      square,
      square.map((p) => ({ x: p.x + 0.99, z: p.z })),
    ),
  ).toBe(true)
  expect(
    overlaps(
      square,
      square.map((p) => ({ x: p.x + 1.01, z: p.z })),
    ),
  ).toBe(false)
})

test('the hanging robot clears the carpet at every stage of the pull', () => {
  for (let p = 0; p <= 1.0001; p += 0.05) {
    const h = hang(Math.min(1, p))
    expect(h.clearance, `pull ${p.toFixed(2)}`).toBeGreaterThan(-1e-3)
    expect(h.lift).toBeGreaterThanOrEqual(0)
  }
  expect(hang(1).clearance).toBeGreaterThan(0)
})
