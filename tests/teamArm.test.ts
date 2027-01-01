// How Carbon's arm behaves around the field in a match: it goes round, waits or
// backs off, and leaves what it has placed alone.
import { expect, test } from 'bun:test'
import { rotate } from '../shared/physics/rigid/math'
import type { Quat } from '../shared/physics/rigid'
import { robots } from '../src/2023/robots'
import { designOf, gridGoal, shelfGoal } from '../src/2023/team/alignment'
import { bit, idle } from '../src/2023/team/controls'
import { draw } from '../src/2023/variation'
import { carbon } from '../src/2023/pieces/carbon'
import { bare } from '../tools/robots/mesh'
import { clearFloor, crewed, short } from './teamSetup'
import { clips } from './rigid/clips'

const { cos, sin, PI, SQRT1_2: h } = Math
const deepest = (world: Parameters<typeof clips>[0]) =>
  clips(world, 1).reduce((m, c) => (/^(cone|cube)/.test(c.part) ? m : Math.max(m, c.depth)), 0)

test('holding align takes a fallen cone by its point, whichever way the robot comes', () => {
  const { game, seats, tick } = crewed()
  game.step(1 / 60, seats)
  const at = [-5, 2.2]
  for (let k = 0; k < 8; k++) {
    clearFloor(game)
    const a = (k * PI) / 4
    const flat: Quat = [h * sin(a / 2), h * sin(a / 2), h * cos(a / 2), h * cos(a / 2)]
    const id = game.world.add('cone', { position: [at[0], 0.112, at[1]], rotation: flat })
    game.place(1, { x: at[0] + 1.4, z: at[1], yaw: PI })
    game.robots[1].mode = 'cone'
    seats[1].driver!.align = true
    seats[1].operator = bit('cone')
    tick(10)
    seats[1].operator = 0
    for (let t = 0; t < 420 && !game.robots[1].held; t++) tick(1)
    expect(game.robots[1].held, `point at ${k * 45}°`).toBe('cone')
    expect(game.world.robots[1].held[0].id).toBe(id)
    // It sits straight, so it can go on a post.
    tick(90)
    const { rotation } = game.world.robots[1].link('wrist')
    const way = rotate(rotation, [-1, 0, 0])
    const axis = rotate(game.world.get(id)!.rotation, [0, 1, 0])
    expect(way.reduce((s, v, i) => s + v * axis[i], 0)).toBeGreaterThan(0.94)
  }
}, 180000)

test('a hand over the wrong end of a fallen cone stays up and says why', () => {
  const { game, seats, tick } = crewed()
  game.step(1 / 60, seats)
  clearFloor(game)
  // The base faces the robot.
  game.world.add('cone', { position: [-5, 0.112, 2.2], rotation: [0, 0, h, h] })
  game.place(1, { x: -4, z: 2.2, yaw: PI })
  seats[1].operator = bit('cone')
  tick(60)
  // High enough for the wheels to pass over the 21 cm of its flange.
  expect(game.world.robots[1].link('wrist').position[1]).toBeGreaterThan(0.55)
  expect(game.robots[1].status).toContain('faces away')
  expect(game.robots[1].held).toBeNull()
})

test('a driver who steers by eye gets most pieces, however fast they come', () => {
  const { game, seats, tick } = crewed()
  game.step(1 / 60, seats)
  const at = [-5, 2.2]
  for (const piece of ['cone', 'cube'] as const) {
    let got = 0
    for (let k = 0; k < 16; k++) {
      clearFloor(game)
      const way = 2 * PI * draw(k, 1),
        turn = draw(k, 2) * PI,
        top = [0.8, 1.6, 2.4][k % 3]
      const rotation: Quat = [0, sin(turn / 2), 0, cos(turn / 2)]
      const height = piece === 'cone' ? 0 : 0.121
      const id = game.world.add(piece, { position: [at[0], height, at[1]], rotation })
      const from = { x: at[0] - 1.5 * cos(way), z: at[1] - 1.5 * sin(way) }
      game.place(1, { ...from, yaw: way + draw(k, 3) - 0.5 })
      const b = game.robots[1]
      b.mode = piece
      seats[1].operator = bit(piece === 'cone' ? 'cone' : 'ground')
      // They bring the hand over the piece and slow down as it gets there.
      const out = piece === 'cone' ? 0.65 : 0.89
      tick(240, () => {
        const [x, , z] = game.world.get(id)!.position
        const dx = x - b.x - out * cos(b.yaw),
          dz = z - b.z - out * sin(b.yaw)
        const far = Math.hypot(dx, dz) || 1
        // With the piece in hand there is nothing left to steer at.
        const v = b.held ? 0 : Math.min(top, 3 * far) / (2 * far)
        const facing = game.driverHeading(1)
        seats[1].driver!.forward = v * (dx * cos(facing) + dz * sin(facing))
        seats[1].driver!.right = v * (dz * cos(facing) - dx * sin(facing))
      })
      if (b.held === piece) got++
      // Fingers off, so that the next press counts.
      seats[1] = { driver: idle().drive, operator: 0 }
      tick(3)
    }
    expect(got, piece).toBeGreaterThan(13)
  }
}, 180000)

test('an arm without room waits, and goes up as soon as the chassis backs off', () => {
  const { game, seats, tick } = crewed()
  // Up against the wall of the substation, asking for a post at the other end.
  const goal = shelfGoal(1, 'cone', designOf('carbon'))!
  game.place(1, short(goal, 0.01), 'cone')
  seats[1].operator = bit('high')
  tick(45)
  expect(game.robots[1].status).toContain('no room')
  expect(deepest(game.world)).toBeLessThan(0.006)
  seats[1].driver!.forward = -0.3
  tick(70)
  seats[1].driver!.forward = 0
  tick(70)
  expect(game.robots[1].status).toBe('High node')
  expect(game.world.robots[1].link('wrist').position[1]).toBeGreaterThan(1.4)
  expect(game.robots[1].held).toBe('cone')
})

test('the hand leaves a placed cone standing, even if its driver never moves', () => {
  for (const [row, node] of [
    ['high', 5],
    ['mid', 14],
    ['hybrid', 23],
  ] as const) {
    const { game, seats, tick } = crewed()
    const goal = gridGoal(1, node, 'cone', carbon)!
    game.place(1, short(goal, 0.4), 'cone')
    const id = game.world.robots[1].held[0].id
    seats[1].driver!.align = true
    seats[1].operator = row === 'hybrid' ? 0 : bit(row)
    tick(170)
    seats[1].driver!.align = false
    seats[1].operator = bit('place')
    let deep = 0
    tick(240, () => (deep = Math.max(deep, deepest(game.world))))
    expect(deep, row).toBeLessThan(0.006)
    expect(game.robots[1].task, row).toBe('stow')
    expect(game.grids[0].scores.get(node), row).toBe('cone')
    expect(rotate(game.world.get(id)!.rotation, [0, 1, 0])[1], row).toBeGreaterThan(0.98)
  }
}, 180000)

test('nothing of a robot on screen is missing from what stops it', () => {
  for (const id of ['carbon', ...Object.keys(robots)])
    expect(bare(designOf(id)), id).toBeLessThan(0.014)
}, 240000)
