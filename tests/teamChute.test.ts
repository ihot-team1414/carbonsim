import { test, expect } from 'bun:test'
import { reflect } from '../src/2023/team/game'
import { chuteGoal } from '../src/2023/team/alignment'
import { bit } from '../src/2023/team/controls'
import { carbon } from '../src/2023/pieces/carbon'
import { LOW_X } from '../src/2023/fieldLayout'
import { ArmFlex } from '../src/2023/renderer/team/armFlex'
import { carbonGame, clearFloor, crewed, short } from './teamSetup'

function setup(...indices: number[]) {
  const { game, seats, tick } = crewed()
  clearFloor(game)
  for (const i of indices) {
    game.place(i, short(chuteGoal(i, carbon)!, 0.3))
    game.robots[i].mode = 'cone'
    seats[i].operator = bit('ground')
    seats[i].driver!.align = true
  }
  const cones = () => game.frame(false).pieces.filter((p) => p.piece === 'cone' && p.at[2] > 4.5)
  return { game, seats, tick, cones }
}

test('both stations bring one cone each, which slides into the wheels by itself', () => {
  const { game, tick, cones } = setup(0, 3)
  const heights = new Map<number, number>()
  let sliding = 0
  for (let k = 0; k < 330 && !(game.robots[0].held && game.robots[3].held); k++) {
    tick(1)
    for (const p of cones()) {
      if (p.by !== undefined) continue
      const last = heights.get(p.id)
      if (last !== undefined && p.at[1] < last - 1e-4) sliding++
      heights.set(p.id, p.at[1])
      expect(
        Math.min(Math.abs(p.at[0] - LOW_X), Math.abs(p.at[0] - reflect(LOW_X, 3))),
      ).toBeLessThan(0.2)
    }
  }
  for (const i of [0, 3]) {
    expect(game.robots[i].held).toBe('cone')
    expect(heights.has(game.world.robots[i].held[0].id)).toBe(true)
  }
  expect(sliding).toBeGreaterThan(20)
}, 20000)

test('if the hand is taken away the cone comes down to the carpet', () => {
  const { game, seats, tick, cones } = setup(0)
  let released: number | undefined
  for (let k = 0; k < 330 && released === undefined; k++) {
    tick(1)
    released = cones().find((p) => game.world.get(p.id)!.gate === undefined)?.id
  }
  expect(released).toBeDefined()
  // Stow and drive off as the player lets go.
  seats[0] = { driver: { ...seats[0].driver!, align: false, right: 1 }, operator: bit('stow') }
  tick(220)
  // An open hand can still catch something else, so ask about this cone.
  expect(game.world.get(released!)!.holder).toBeUndefined()
  expect(game.world.get(released!)!.position[1]).toBeLessThan(0.3)
  expect(game.floor.map((p) => p.id)).toContain(released!)
}, 20000)

test('arm compliance responds to acceleration, freezes on pause, resets on seeks and leaves commands untouched', () => {
  const b = carbonGame().robots[1]
  const joints = b.joints.slice()
  const q = joints.map((v) => (v * 180) / Math.PI)
  const arm = new ArmFlex()
  const data = Array.from({ length: 48 }, (_, i) => {
    b.x -= i < 15 ? 0.003 * i : 0
    b.z += i < 15 ? 0.002 * i : 0
    return arm.update(i / 30, b)
  })
  expect(data.some((sample) => Math.abs(sample.sway) > 0.001)).toBe(true)
  expect(data.some((sample) => Math.abs(sample.q[0] - q[0]) > 0.05)).toBe(true)
  expect(arm.update(47 / 30, b)).toEqual(data.at(-1)!)
  arm
    .update(0, b)
    .q.slice(0, 3)
    .forEach((v, k) => expect(v).toBeCloseTo(q[k], 9))
  expect(b.joints).toEqual(joints)
})
