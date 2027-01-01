// A driver brings Carbon up against a wall and pushes. That has to be enough to
// collect and to place, as it was on the real robot, and it has to be quick.
import { expect, test } from 'bun:test'
import { BUMPER, GRID, HIGH_X } from '../src/2023/motion'
import { FIELD_MAX_Z } from '../src/2023/fieldLayout'
import { multiply, turn } from '../shared/physics/rigid/math'
import type { Quat } from '../shared/physics/rigid'
import { drills, seats } from '../src/2023/pieces/drills'
import { trayStop } from '../src/2023/pieces/field'
import { chuteGoal, designOf, gridGoal, shelfGoal, type Goal } from '../src/2023/team/alignment'
import { bit, idle } from '../src/2023/team/controls'
import type { TeamGame } from '../src/2023/team/game'
import { draw } from '../src/2023/variation'
import { clearFloor, crewed, short } from './teamSetup'

const spec = designOf('carbon')
const { cos, sin, max, min, hypot } = Math

/** Push the stick along a heading, easing off as the wall comes closer. */
function push(game: TeamGame, g: Goal, most = 0.55) {
  const b = game.robots[1]
  const left = (g.x - b.x) * cos(g.heading) + (g.z - b.z) * sin(g.heading)
  const v = max(0.12, min(most, 0.9 * left)),
    way = g.heading - game.driverHeading(1)
  return { ...idle().drive, forward: v * cos(way), right: v * sin(way) }
}
/** Clearance between the bumper and what it should be touching, metres. */
function space(game: TeamGame, g: Goal) {
  const b = game.robots[1]
  const r = BUMPER * (Math.abs(cos(b.yaw)) + Math.abs(sin(b.yaw)))
  if (g.task === 'shelf') return b.x - r - HIGH_X + trayStop
  if (g.task === 'single') return FIELD_MAX_Z - b.z - r
  return GRID - b.x - r
}

const stations = [
  ['shelf cone', shelfGoal(1, 'cone', spec)!],
  ['shelf cube', shelfGoal(1, 'cube', spec)!],
  ['chute cone', chuteGoal(1, spec)!],
] as const

for (const [name, g] of stations)
  for (const align of [false, true])
    test(`${name}, ${align ? 'holding align' : 'only pushing the stick'}: bumper on the wall, piece in hand, arm folded there`, () => {
      const { game, seats, tick } = crewed()
      game.step(1 / 60, seats)
      for (let k = 0; k < 4; k++) {
        const aside = (draw(k, 1) - 0.5) * (align ? 0.25 : 0.05),
          turn = (draw(k, 2) - 0.5) * (align ? 0.2 : 0.04)
        game.place(1, short(g, 1.2, aside, turn))
        const b = game.robots[1]
        b.mode = g.piece
        seats[1] = { driver: idle().drive, operator: 0 }
        tick(90)
        const began = game.time
        seats[1].operator = bit(g.task === 'shelf' ? 'shelf' : 'ground')
        let had = 0,
          folded = 0,
          nearest = Infinity
        tick(330, () => {
          if (game.time > began + 0.2) seats[1].operator = 0
          seats[1].driver = b.held
            ? idle().drive
            : align
              ? { ...idle().drive, align: true }
              : push(game, g)
          nearest = min(nearest, space(game, g))
          if (!had && b.held) had = game.time - began
          if (had && !folded && b.status === 'Stowed') folded = game.time - began
        })
        const label = `${name} ${k}`
        expect(b.held, label).toBe(g.piece)
        expect(nearest, label).toBeLessThan(0.012)
        expect(had, label).toBeGreaterThan(0)
        expect(had, label).toBeLessThan(2)
        // Nobody backed out to make room.
        expect(folded, label).toBeGreaterThan(0)
        expect(folded - had, label).toBeLessThan(1.4)
        expect(space(game, g), label).toBeLessThan(0.05)
      }
    }, 180000)

const nodes = [
  ['high', 5, 'cone'],
  ['mid', 14, 'cone'],
  ['hybrid', 23, 'cone'],
  ['high', 4, 'cube'],
  ['mid', 13, 'cube'],
  ['hybrid', 22, 'cube'],
] as const
test('pushing up against the grid is all a driver has to do to place', () => {
  for (const [row, id, piece] of nodes)
    for (const operator of ['person', 'AI'] as const) {
      const { game, seats, tick } = crewed()
      for (const i of [0, 2]) game.place(i, { x: -2, z: i ? 3 : -2, yaw: 0 })
      const g = gridGoal(1, id, piece, spec)!
      const side = operator === 'AI' ? 0.03 : -0.03
      game.place(1, short(g, 0.55, side, 0.015), piece)
      tick(40)
      const b = game.robots[1]
      const began = game.time
      let gone = 0
      tick(400, () => {
        const t = game.time - began
        const there = space(game, g) < 0.02 && hypot(b.vx, b.vz) < 0.15
        const place = there && t > 0.4 && b.held ? bit('place') : 0
        seats[1] = {
          driver: gone ? idle().drive : push(game, g),
          operator: operator === 'AI' ? undefined : t < 0.2 && row !== 'hybrid' ? bit(row) : place,
        }
        if (!gone && !b.held) gone = t
      })
      const label = `${operator} ${row} ${piece}`
      expect(gone, label).toBeGreaterThan(0)
      expect(gone, label).toBeLessThan(2.6)
      // An AI operator picks the best node in reach by itself.
      const { scores } = game.grids[0]
      expect(operator === 'AI' ? scores.size > 0 : scores.has(id), label).toBeTrue()
      expect(b.status, label).not.toContain('Back up')
    }
}, 240000)

test('floor pieces come in at any speed, with the button pressed on the way', () => {
  const { game, seats, tick } = crewed()
  game.step(1 / 60, seats)
  const got = { cone: 0, cube: 0 }
  for (const piece of ['cone', 'cube'] as const)
    for (let k = 0; k < 12; k++) {
      clearFloor(game)
      const turn = draw(k, 2) * 1.6,
        aside = (draw(k, 3) - 0.5) * 0.09
      game.world.add(piece, {
        position: [-5, piece === 'cone' ? 0 : 0.121, 2.2],
        rotation: [0, sin(turn / 2), 0, cos(turn / 2)],
      })
      game.place(1, { x: -6.3, z: 2.2 + aside, yaw: 0 })
      const b = game.robots[1]
      b.mode = piece
      const stick = [0.12, 0.2, 0.3][k % 3]
      let t = 0
      tick(200, () => {
        const way = -game.driverHeading(1)
        seats[1].driver = b.held
          ? idle().drive
          : { ...idle().drive, forward: stick * cos(way), right: stick * sin(way) }
        seats[1].operator = t > 5 && t < 18 ? bit(piece === 'cone' ? 'cone' : 'ground') : 0
        t++
      })
      if (b.held === piece) got[piece]++
    }
  expect(got.cone).toBeGreaterThan(10)
  expect(got.cube).toBeGreaterThan(10)
}, 240000)

test('Carbon’s arm is where the team’s own setpoints had it', () => {
  // Shoulder, elbow and wrist from Primitives.java on justin/rerefactor, in degrees.
  // The shoulder counts from the folded pose, the elbow from the ground, and the
  // wrist is straight at 127. Gives the angle of each link from level.
  const setpoint = (s: number, e: number, w: number) => [106 - s, e - 61, e + 66 - w]
  const links = (q: readonly number[]) =>
    q.map((_, i) => (q.slice(0, i + 1).reduce((sum, v) => sum + v, 0) * 180) / Math.PI)
  const table = drills.carbon
  const [cone, floor, chute] = ['shelf:cone', 'ground:cone', 'single:cone'].map((job) =>
    links(table[job].pose),
  )
  const near = (now: number[], real: number[], most: number) =>
    now.forEach((v, i) => expect(Math.abs(v - real[i]), `${v} for ${real[i]}`).toBeLessThan(most))
  // The hand comes in with its wheels just as steep. The shoulder of the shelf move
  // sweeps from -10 to 20 there, and stops as soon as the wheels have the cone.
  near(cone, setpoint(-4, 95, 210), 12)
  near(floor, setpoint(6, 19, 118), 20)
  near(chute, setpoint(8.5, 4, 19), 14)
  for (const [job, { snug, reach }] of Object.entries(table))
    if (!/^(ground|fallen|over)/.test(job)) {
      expect(snug, job).toBeTrue()
      // Whatever is not on the wall is at most half a centimetre from it.
      if (!/^(shelf|single)/.test(job)) expect(reach - BUMPER, job).toBeLessThan(0.006)
    }
})

test('from a standstill the hand gets to a piece at any distance it can reach', () => {
  // The driver stops somewhere in front of it, asks for it and may even push on.
  for (const [piece, gaps] of [
    ['cone', [0.6, 0.7, 0.8, 0.95, 1.1, 1.25]],
    ['cube', [0.84, 0.95, 1.1, 1.25]],
  ] as const)
    for (const [k, gap] of gaps.entries()) {
      const { game, seats, tick } = crewed()
      game.step(1 / 60, seats)
      clearFloor(game)
      const lift = piece === 'cone' ? 0 : 0.121
      const turn = k * 0.7
      game.world.add(piece, {
        position: [-5, lift, 2.2],
        rotation: [0, Math.sin(turn), 0, Math.cos(turn)],
      })
      const robot = game.robots[1]
      game.place(1, { x: -5 - gap, z: 2.2 + 0.05 * (-1) ** k, yaw: 0 })
      robot.mode = piece
      tick(6)
      const driver = seats[1].driver!
      seats[1].operator = bit(piece === 'cone' ? 'cone' : 'ground')
      let seconds = 0
      tick(100, () => {
        const facing = game.driverHeading(1)
        const push = k % 2 && !robot.held ? 0.3 : 0
        driver.forward = push * Math.cos(facing)
        driver.right = -push * Math.sin(facing)
        if (!robot.held) seconds += 1 / 60
      })
      expect(robot.held, `${piece} ${gap} m ahead`).toBe(piece)
      expect(seconds).toBeLessThan(1.6)
      game.dispose()
    }
}, 180000)

test('a cube leaves the hand and scores however it sits in there', () => {
  // Off the carpet it comes in at any angle, off the middle, and at times deep between
  // the wheels.
  const seat = seats.carbon.cube!,
    pocket = spec.pockets.find((p) => p.piece === 'cube')!
  const [usual, square] = [seat.usual, pocket.rotation]
  try {
    for (const [task, id] of [
      ['high', 4],
      ['mid', 13],
      ['hybrid', 22],
    ] as const) {
      let scored = 0
      for (let k = 0; k < 10; k++) {
        const twist = (draw(k, 1) - 0.5) * (Math.PI / 2)
        const up = -0.035 + 0.045 * draw(k, 2),
          aside = 0.13 * (draw(k, 3) - 0.5)
        Object.assign(seat, { usual: [usual![0], up, aside] })
        Object.assign(pocket, {
          rotation: multiply(turn([0, 1, 0], twist), square ?? [0, 0, 0, 1]) as Quat,
        })
        const { game, seats: crew, tick } = crewed()
        const g = gridGoal(1, id, 'cube', spec)!
        game.place(1, { x: g.x, z: g.z + 0.06 * (draw(k, 4) - 0.5), yaw: g.yaw }, 'cube')
        // The place button alone brings the arm down to a low node.
        crew[1].operator = task === 'hybrid' ? 0 : bit(task)
        tick(80)
        crew[1].operator = bit('place')
        tick(task === 'hybrid' ? 120 : 10)
        crew[1].operator = 0
        tick(200)
        const how = `${task}, ${((twist * 180) / Math.PI).toFixed(0)}° and ${up.toFixed(3)} m deep`
        expect(game.robots[1].held, how).toBeNull()
        if (game.grids[0].scores.has(id)) scored++
        game.dispose()
      }
      // One in a while may bounce back out of a low node.
      expect(scored, task).toBeGreaterThanOrEqual(task === 'hybrid' ? 9 : 10)
    }
  } finally {
    Object.assign(seat, { usual })
    Object.assign(pocket, { rotation: square })
  }
}, 180000)

test('a driver may leave the grid the moment the wheels let go', () => {
  for (const [task, piece, id] of [
    ['high', 'cone', 5],
    ['mid', 'cone', 14],
    ['hybrid', 'cone', 23],
    ['high', 'cube', 4],
    ['mid', 'cube', 13],
    ['hybrid', 'cube', 22],
  ] as const)
    for (const delay of [0, 0.15]) {
      const { game, seats: crew, tick } = crewed()
      const g = gridGoal(1, id, piece, spec)!
      game.place(1, { x: g.x - 0.01, z: g.z, yaw: g.yaw }, piece)
      const robot = game.robots[1]
      crew[1].operator = task === 'hybrid' ? 0 : bit(task)
      tick(80)
      crew[1].operator = bit('place')
      let gone = Infinity
      tick(280, () => {
        if (!robot.held && gone === Infinity) {
          gone = game.time
          crew[1].operator = 0
        }
        const since = game.time - gone
        const away = since >= delay && since < delay + 0.7 ? 1 : 0
        const facing = game.driverHeading(1)
        crew[1].driver = {
          ...idle().drive,
          forward: -away * cos(facing),
          right: away * sin(facing),
        }
      })
      expect(robot.x).toBeLessThan(g.x - 1)
      expect(game.grids[0].scores.has(id), `${task} ${piece}, off after ${delay} s`).toBeTrue()
      game.dispose()
    }
}, 180000)
