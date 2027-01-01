import { describe, expect, test } from 'bun:test'
import {
  defaults,
  plan,
  blocked,
  fk,
  ik,
  grip,
  optimizePickup,
  minReach,
  sourcePoint,
  floorClear,
  type Plan,
  type Config,
  type Pose,
  type Piece,
  windUp,
} from '../src/2023/motion'
import { pickup as stroke } from '../src/2023/pieces'

describe('Arm geometry', () => {
  test('both mathematical IK branches recover the grip point, but only negative elbows can execute', () => {
    const q: Pose = [100, -84, -26, 0, 0]
    for (const p of ['cone', 'cube'] as const) {
      const target = fk(q, p)
      for (const elbow of [1, -1]) {
        const solution = ik(target.x, target.y, target.pitch, elbow, p)!
        expect(Math.sign(solution[1])).toBe(elbow)
        expect(blocked(solution, { ...defaults, piece: p })).toBe(elbow > 0 ? 'Elbow limit' : '')
        const solved = fk(solution, p)
        expect(solved.x).toBeCloseTo(target.x, 9)
        expect(solved.y).toBeCloseTo(target.y, 9)
        expect(solved.pitch).toBeCloseTo(target.pitch, 9)
      }
    }
  })
  test('reject impossible targets instead of silently clipping joint angles', () => {
    expect(ik(3, 2, 0, -1, 'cube')).toBeNull()
    expect(ik(0.458, 0.146, 0, 1, 'cone')).toBeNull()
  })
  test('the straight line to a hybrid cone node clips the grid and needs a detour', () => {
    const cycle = plan({ ...defaults, row: 2, col: 1, piece: 'cone' })
    const blockedSample = cycle.comparison.find((s) => s.reason)
    expect(blockedSample?.reason).toBe('Piece near grid')
    expect(cycle.route.length).toBeGreaterThan(2)
  })
  test('pickup optimization respects the reach of each floor grip', () => {
    const floor = { ...defaults, source: 'floor' } as const
    const cone = optimizePickup(floor)
    const cube = optimizePickup({ ...floor, piece: 'cube', col: 1 })
    expect(cone).toBeGreaterThanOrEqual(minReach('cone'))
    expect(cube).toBeGreaterThan(minReach('cube'))
    function timeAt(distance: number, piece: Piece = 'cube') {
      const c = { ...floor, piece, col: piece === 'cube' ? 1 : 2, distance }
      const [x, , z] = sourcePoint(c)
      return plan(c, { mode: 'pickup', x: x + distance, z, yaw: Math.PI }).total
    }
    // Compare the full approach, intake, lift and tuck. A small penalty for
    // angular travel can break ties between nearly equal pickup times.
    const chosen = timeAt(cube)
    const alternatives = [0.8, 0.83, 0.86, 0.89, 0.95, 1, 1.08, 1.2, 1.34].map((d) => timeAt(d))
    expect(chosen).toBeLessThan(Math.min(...alternatives) + 0.002)
    expect(chosen).toBeLessThan(2.25)
    // From straight down, a cone takes the same time at any short reach. The
    // search picks one of them.
    const near = [0.62, 0.65, 0.7, 0.8].map((d) => timeAt(d, 'cone'))
    expect(timeAt(cone, 'cone')).toBeLessThan(Math.min(...near) + 0.005)
    expect(cone).toBeLessThan(0.7)
  })
})
function checkJoins(cycle: Plan) {
  const dt = 1e-5
  for (let i = 1; i < cycle.phases.length; i++) {
    const next = cycle.phases[i],
      prior = cycle.phases[i - 1],
      t = next.start
    expect(prior.end).toBeCloseTo(t, 9)
    expect(prior.speed(t)).toBeCloseTo(next.speed(t), 7)
    const pose = (ph: typeof next, time: number) => [...ph.at(time), ph.yaw(time)]
    const before = pose(prior, t - dt),
      left = pose(prior, t)
    const right = pose(next, t),
      after = pose(next, t + dt)
    // Lift and Tuck can meet under acceleration on the same curve.
    // Compare velocities at the boundary instead of half a tick apart.
    const rising = prior.name === 'Lift' && next.name === 'Tuck'
    for (let n = 0; n < left.length; n++) {
      expect(right[n]).toBeCloseTo(left[n], 8)
      if (rising) {
        const a = (3 * left[n] - 4 * before[n] + pose(prior, t - 2 * dt)[n]) / (2 * dt)
        const b = (4 * after[n] - 3 * right[n] - pose(next, t + 2 * dt)[n]) / (2 * dt)
        expect(b).toBeCloseTo(a, 3)
      } else expect((after[n] - right[n]) / dt).toBeCloseTo((left[n] - before[n]) / dt, 3)
    }
  }
}

function checkFront(cycle: Plan, t: number) {
  const { q, f, phase, held } = cycle.robot(t)
  if (q[1] >= 0 || Math.min(f.wx, f.mx) < q[3] - 1e-6)
    throw Error(`Arm flipped during ${phase.name} at ${t}`)
  const error = blocked(q, cycle.c, held)
  if (error) throw Error(JSON.stringify({ c: cycle.c, t, phase: phase.name, error }))
}

test('arm transfers stay within joint and load limits across pickup sources and grid rows', () => {
  const rates = [78, 290, 510]
  let elapsed = 0,
    count = 0,
    peakRate = 0,
    peakLoad = 0
  for (const source of ['low', 'high', 'floor'] as const)
    for (const piece of ['cone', 'cube'] as const)
      for (const row of [0, 1, 2]) {
        const p = plan({ ...defaults, source, piece, col: piece === 'cone' ? 2 : 1, row })
        checkJoins(p)
        for (const phase of p.phases) {
          if (['Approach', 'Tuck', 'Deploy', 'Stow'].includes(phase.name)) {
            // Count the checked joint transfer, independent of any time
            // spread over the approach or spent ready before the stop.
            elapsed += phase.approach?.duration ?? phase.end - phase.start
            count++
          } else if (!['Intake', 'Lift', 'Place', 'Release'].includes(phase.name)) continue
          for (let t = phase.start; t < phase.end; t += 0.002) {
            const dt = 0.0001
            const a = phase.at(t - dt),
              b = phase.at(t + dt)
            for (let j = 0; j < rates.length; j++)
              peakRate = Math.max(peakRate, Math.abs(b[j] - a[j]) / (2 * dt * rates[j]))
            peakLoad = Math.max(peakLoad, p.forces(t).usage)
            checkFront(p, t)
          }
        }
      }
  expect(count).toBe(18 * 4)
  expect(peakRate).toBeLessThanOrEqual(1)
  expect(peakLoad).toBeLessThanOrEqual(1)
  // The previous distance-based timing averaged 2.89 s for all four moves.
  expect(elapsed / 18).toBeLessThan(2.45)
}, 15000)

const scenarios: Config[] = []
for (const piece of ['cone', 'cube'] as const) {
  for (const side of [-1, 1] as const) {
    for (const row of [0, 1, 2]) {
      for (const col of row === 2 ? [0, 1, 2] : piece === 'cone' ? [0, 2] : [1]) {
        scenarios.push({ ...defaults, source: 'floor', piece, side, row, col })
      }
    }
  }
}
for (const config of scenarios) {
  const { piece, row, col, side } = config
  test(`${piece} from the ${side < 0 ? '−X' : '+X'} floor piece to row ${row}, column ${col}`, () => {
    const cycle = plan(config)
    const { q, f, cargo, yaw } = cycle.sample(cycle.grab)
    const { ahead } = stroke[piece]
    const reach = Math.max(config.distance, minReach(piece))
    const source = sourcePoint(config)
    expect(f.x - q[3]).toBeCloseTo(reach + ahead, 7)
    expect(Math.cos(yaw)).toBeCloseTo(side, 7)
    expect(q[3] + reach * Math.cos(yaw)).toBeCloseTo(source[0], 7)
    // The wheels take a cone straight up, and pull a cube a little way in.
    for (const i of [0, 2])
      expect(Math.abs(cargo[i] - source[i])).toBeLessThan(piece === 'cone' ? 0.005 : 0.02)
    expect(cargo[1]).toBeGreaterThan(source[1] + 0.025)
    const before = cycle.sample(cycle.intakeStart)
    for (const i of [0, 1, 2]) expect(before.cargo[i]).toBeCloseTo(source[i], 3)
    expect(before.held).toBeFalse()
    expect(q[4]).toBeCloseTo(source[2], 7)
    const carried = cycle.sample(cycle.driveStart)
    expect(carried.held).toBeTrue()
    const out = carried.f.x - carried.q[3]
    const hand = [
      carried.q[3] + Math.cos(carried.yaw) * out,
      carried.f.y - grip(piece),
      carried.q[4] + Math.sin(carried.yaw) * out,
    ]
    expect(Math.hypot(...hand.map((v, i) => v - carried.cargo[i]))).toBeLessThan(0.15)
    const score = cycle.sample(cycle.drop)
    const free = cycle.sample(cycle.free)
    // The wheels push the piece out, forward or down, before the hand is clear.
    expect(
      Math.hypot(free.cargo[0] - score.cargo[0], free.cargo[1] - score.cargo[1]),
    ).toBeGreaterThan(0.1)
    expect(score.f.z).toBeCloseTo(cycle.goal.z, 7)
    expect(score.f.y - grip(piece)).toBeGreaterThan(cycle.goal.y)
    const final = cycle.sample(cycle.total).cargo
    // "Scored" is the node's own volume. A cone leans against its post, and a
    // cube stops anywhere along its shelf.
    expect(cycle.flight.scored).toBeTrue()
    expect(cycle.flight.impacts).toBeGreaterThan(0)
    const room = piece === 'cube' ? 0.25 : row === 2 ? 0.08 : 0.05
    expect(Math.abs(final[0] - cycle.goal.x)).toBeLessThan(room)
    expect(Math.abs(final[1] - cycle.goal.rest)).toBeLessThan(
      // On its base, or on its side in the low row.
      piece === 'cube' || row === 2 ? 0.12 : 0.02,
    )
    expect(Math.abs(final[2] - cycle.goal.z)).toBeLessThan(piece === 'cube' ? 0.12 : 0.05)
    checkJoins(cycle)
    for (let t = 0; t <= cycle.total; t += 0.01) checkFront(cycle, t)
  })
}
test('480 combinations of grid, distance, and height clear at 12 ms intervals', () => {
  let count = 0
  for (const scenario of scenarios)
    for (const limit of [1.7, 1.84, 1.96, 2.2])
      for (const distance of [0.94, 1.04, 1.14, 1.24, 1.34]) {
        const c = { ...scenario, distance, limit }
        const path = plan(c)
        for (let t = 0; t <= path.total; t += 0.012) checkFront(path, t)
        count++
      }
  expect(count).toBe(480)
}, 45000)

test('angled floor starts use the nearest radial pickup without moving the piece or flipping the arm', () => {
  for (const piece of ['cone', 'cube'] as const)
    for (const side of [-1, 1] as const)
      for (const angle of [-2.45, -0.53, 0.84, 2.16]) {
        const c: Config = {
          ...defaults,
          source: 'floor',
          side,
          piece,
          col: piece === 'cube' ? 1 : 0,
          distance: minReach(piece),
        }
        const [px, , pz] = sourcePoint(c)
        const x = px - 1.55 * Math.cos(angle),
          z = pz - 1.55 * Math.sin(angle),
          yaw = angle - 1.37
        const p = plan(c, { mode: 'pickup', x, z, yaw })
        expect(p.sample(0).yaw).toBeCloseTo(yaw, 8)
        let turnsWhileMoving = false
        for (let t = 0; t < p.grab; t += 0.01) {
          const s = p.sample(t)
          if (s.speed > 0.1 && Math.abs(p.sample(t + 0.01).yaw - s.yaw) > 0.001)
            turnsWhileMoving = true
          // It stands still until the hand is down on it, and then goes up.
          const moved = Math.hypot(s.cargo[0] - px, s.cargo[2] - pz)
          expect(moved).toBeLessThan(t < p.intakeStart ? 0.001 : 0.02)
          // The wheels press it a few millimetres into the carpet at most.
          expect(s.cargo[1]).toBeGreaterThan(-0.004)
          if (t < p.intakeStart) expect(s.cargo[1]).toBeLessThan(0.002)
          expect(floorClear(c, s.q[3], s.q[4], s.yaw)).toBe(true)
          checkFront(p, t)
        }
        expect(turnsWhileMoving).toBe(true)
        const s = p.sample(p.grab)
        expect(s.q[3]).toBeCloseTo(px - c.distance * Math.cos(angle), 8)
        expect(s.q[4]).toBeCloseTo(pz - c.distance * Math.sin(angle), 8)
        expect(Math.cos(s.yaw - angle)).toBeCloseTo(1, 8)
        expect(s.f.x - s.q[3]).toBeCloseTo(c.distance + stroke[piece].ahead, 8)
        expect(p.sample(p.total).held).toBeTrue()
        expect(s.speed).toBe(0)
      }
})

test('auto returns and approaches the next intake at the same stopped pose', () => {
  for (const source of ['floor', 'high', 'low'] as const)
    for (const piece of ['cone', 'cube'] as const) {
      const p = plan(
        { ...defaults, source, piece, col: piece === 'cube' ? 1 : 2 },
        { mode: 'cycle', roundTrip: true },
      )
      const returning = p.phases.filter((ph) => ph.start >= p.stowed)
      expect(returning.some((ph) => ph.name === 'Return')).toBe(true)
      expect(returning.at(-1)?.name).toBe('Approach')
      const first = p.sample(0),
        last = p.sample(p.total)
      if (source === 'low' && piece === 'cube') {
        // Called at once. The player winds up before the cube is in the air.
        expect(p.feedStart).toBeCloseTo(windUp, 9)
        expect(first.phase.name).toBe('Tracking')
        expect(first.cargo[1]).toBeGreaterThan(0.7)
        expect(p.intakeStart).toBeGreaterThan(p.incoming!.duration)
        const waiting = p.sample(p.intakeStart).cargo
        sourcePoint(p.c).forEach((v, i) => expect(waiting[i]).toBeCloseTo(v, 3))
      }
      const ready = p.sample(p.intakeStart)
      expect(ready.phase.name).toBe('Intake')
      expect(ready.q).toEqual(first.q)
      expect(ready.speed).toBe(0)
      expect(ready.held).toBeFalse()
      expect(first.speed).toBe(0)
      expect(last.speed).toBe(0)
      expect(first.held || last.held).toBe(false)
      for (let n = 0; n < 5; n++) expect(last.q[n]).toBeCloseTo(first.q[n], 8)
      expect(Math.cos(last.yaw - first.yaw)).toBeCloseTo(1, 8)
      checkJoins(p)
      for (let t = p.stowed; t < p.total; t += 0.01) checkFront(p, t)
    }
})
