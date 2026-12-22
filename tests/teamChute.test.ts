import { test, expect } from 'bun:test'
import { TeamGame, names, reflect } from '../src/2023/team/game'
import { chute } from '../src/2023/team/alignment'
import { bit, idle } from '../src/2023/team/controls'
import { defaults, feedPoint } from '../src/2023/motion'
import { ArmFlex } from '../src/2023/renderer/team/armFlex'

function setup(...indices: number[]) {
  const game = new TeamGame()
  const seats = names.map(() => ({ driver: idle().drive, operator: 0 }))
  for (const i of indices) {
    Object.assign(game.robots[i], chute, { x: reflect(chute.x, i), held: null })
    seats[i].operator = bit('ground')
  }
  const tick = () => game.step(1 / 60, seats)
  const sliding = () =>
    game
      .frame(false)
      .pieces.slice(game.floor.length)
      .filter((p) => p.piece === 'cone')
  return { game, seats, tick, sliding }
}

test('both stations slide from the top through roller contact, then transfer exactly once', () => {
  const { game, tick, sliding } = setup(0, 3)
  const [x, y, z] = feedPoint(defaults, 1)
  let previousY = y,
    previousZ = z,
    moving = 0,
    roller = 0
  for (let i = 0; i < 100 && !game.robots[0].held; i++) {
    tick()
    const pieces = sliding()
    expect(sliding()).toEqual(pieces)
    if (!pieces.length) continue
    expect(pieces.length).toBe(2)
    const [blue, red] = pieces
    expect(blue.x).toBeCloseTo(x)
    expect(red.x).toBeCloseTo(reflect(x, 3))
    expect(red.z).toBeCloseTo(blue.z)
    expect(red.y).toBeCloseTo(blue.y)
    expect(blue.y).toBeLessThanOrEqual(previousY)
    expect(blue.z).toBeLessThanOrEqual(previousZ)
    if (blue.y < previousY) moving++
    previousY = blue.y
    previousZ = blue.z
    roller = Math.max(roller, game.robots[0].rollerAngle ?? 0)
  }
  expect(moving).toBeGreaterThan(30)
  expect(roller).toBeGreaterThan(6)
  expect(previousY).toBeCloseTo(feedPoint(defaults, 0)[1], 2)
  expect(game.robots[0].held).toBe('cone')
  expect(game.robots[3].held).toBe('cone')
  expect(sliding()).toHaveLength(0)
  expect(game.floor).toHaveLength(8)
})

test('a stowed receiver misses the released cone and it lands on the carpet', () => {
  const { game, seats, tick, sliding } = setup(0)
  for (let i = 0; i < 90 && !game.robots[0].rollerAngle; i++) tick()
  expect(game.robots[0].rollerAngle).toBeGreaterThan(0)
  seats[0].operator = bit('stow')
  for (let i = 0; i < 105; i++) tick()
  expect(game.robots[0].held).toBeNull()
  expect(game.floor.filter((p) => p.piece === 'cone')).toHaveLength(5)
  expect(sliding()).toHaveLength(0)
})

test('arm compliance responds to acceleration, freezes on pause, resets on seeks and leaves commands untouched', () => {
  const b = new TeamGame().robots[1]
  const q = b.q.slice()
  const arm = new ArmFlex()
  const data = Array.from({ length: 48 }, (_, i) => {
    b.x -= i < 15 ? 0.003 * i : 0
    b.z += i < 15 ? 0.002 * i : 0
    return arm.update(i / 30, b)
  })
  expect(data.some((sample) => Math.abs(sample.sway) > 0.001)).toBe(true)
  expect(data.some((sample) => Math.abs(sample.q[0] - q[0]) > 0.05)).toBe(true)
  expect(arm.update(47 / 30, b)).toEqual(data.at(-1)!)
  expect(arm.update(0, b).q.slice(0, 3)).toEqual(q.slice(0, 3))
  expect(b.q).toEqual(q)
})
