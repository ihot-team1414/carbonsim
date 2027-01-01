// A crew on the charge station. Nobody is placed on it: they drive up its ramps, and it
// tips and comes level under their weight.
import { expect, test } from 'bun:test'
import { duration, names } from '../src/2023/team/game'
import { endgame } from '../src/2023/team/balance'
import { idle } from '../src/2023/team/controls'
import { roomToTurn, route, straight } from '../src/2023/team/routes'
import { FIELD_MAX_Z, GRID, stations } from '../src/2023/fieldLayout'
import { crewed } from './teamSetup'

const [blue] = stations
const balance = { ...idle().drive, balance: true }

test('two robots come level side by side, and make room for a third that comes later', () => {
  const { game, seats, tick } = crewed()
  const horn = () => {
    const { time } = game
    game.time = duration
    const [points] = game.frame().scores
    game.time = time
    return points
  }
  game.time = duration - endgame
  game.place(0, { x: blue.x - 3.2, z: 1.3, yaw: 0 })
  game.place(1, { x: blue.x - 2.6, z: -0.8, yaw: Math.PI / 2 })
  game.place(2, { x: blue.x - 5.4, z: 3.6, yaw: Math.PI })
  seats[0].driver = seats[1].driver = balance
  tick(60 * 10)
  expect(game.robots.slice(0, 2).map((b) => b.docking)).toEqual(['Balanced', 'Balanced'])
  expect(horn()).toBe(20)
  seats[2].driver = balance
  tick(60 * 15)
  expect(game.robots.slice(0, 3).map((b) => b.docking)).toEqual(Array(3).fill('Balanced'))
  expect(horn()).toBe(30)
}, 180000)

test('a robot on its side is left out, and the others still come level', () => {
  const { game, seats, tick } = crewed()
  game.time = duration - endgame
  game.place(0, { x: blue.x - 3, z: 0.6, yaw: 0 })
  const fallen = game.robots[2]
  Object.assign(fallen, { roll: Math.PI / 2 })
  // The pose is read back from the physics every tick, so keep saying so.
  for (const i of [0, 2]) seats[i].driver = balance
  tick(60 * 8, () => (fallen.roll = Math.PI / 2))
  expect(fallen.docking).toBeUndefined()
  expect(game.robots[0].docking).toBe('Balanced')
}, 180000)

test('routes keep clear of the sides of the ramps, and corners need room to turn', () => {
  const { game } = crewed()
  const b = { ...game.robots[0], yaw: 0 }
  // Out in the open, and beside the ramp, the rail and the grid.
  expect(roomToTurn(b, blue.x - 3, 1)).toBe(true)
  for (const [x, z] of [
    [blue.x, blue.z + blue.halfWidth + b.half + 0.1],
    [blue.x - 4, FIELD_MAX_Z - b.half - 0.05],
    [GRID - b.half, 0],
  ])
    expect(roomToTurn(b, x, z)).toBe(false)
  // From the lane beside the station to a node behind it, round the end of its ramp.
  Object.assign(b, { x: blue.x + 0.2, z: blue.z - blue.halfWidth - b.half - 0.06 })
  const goal = { x: GRID - 1.05, z: -1.12 }
  expect(straight(b, goal)).toBe(false)
  const robots = names.map((_, i) => (i ? { ...b, x: -12, z: 4.5 } : b))
  const [x] = route(0, robots, goal)
  expect(x - b.half).toBeGreaterThan(blue.x + 0.9)
})
