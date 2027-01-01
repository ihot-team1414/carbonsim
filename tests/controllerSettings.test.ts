import { afterEach, expect, test } from 'bun:test'
import {
  assign,
  automaticPads,
  controllers,
  reconnect,
} from '../src/2023/ui/team/controllerSettings'
import { bit, readControls } from '../src/2023/team/controls'
import { defaults } from '../src/2023/motion'
import { live, release } from './soloDrive'
import { sticks } from '../shared/sim/gamepad'

afterEach(release)
const pad = (index: number, id = 'Xbox') => ({ index, id })
const assigned = () => controllers.read().assigned

test('explicit roles survive unplug, replacement at another index, and another controller using the vacated slot', () => {
  const ps = pad(1, 'PS5')
  reconnect([pad(0), ps], 0)
  assign(0, 0)
  assign(1, 1)
  reconnect([ps], 0)
  expect(assigned()).toEqual([-1, 1])
  reconnect([pad(0, 'Other'), ps, pad(3)], 0)
  expect(assigned()).toEqual([3, 1])
  reconnect([], 0)
  reconnect([pad(1), pad(0, 'PS5')], 1)
  expect(assigned()).toEqual([1, 0])
  assign(0, -1)
  reconnect([pad(1), pad(0, 'PS5')], 0)
  expect(assigned()).toEqual([-1, 0])
  automaticPads()
})

test('automatic role assignment handles one pad, both seats and two identical pads', () => {
  reconnect([], 0)
  reconnect([pad(1)], 1)
  expect(assigned()).toEqual([-1, 1])
  reconnect([pad(1)], 0, true)
  expect(assigned()).toEqual([1, 1])
  reconnect([pad(0), pad(1)], 0, true)
  expect(assigned()).toEqual([1, 0])
  reconnect([pad(0)], 0, true)
  expect(assigned()).toEqual([-1, 0])
  reconnect([pad(0), pad(2)], 0, true)
  expect(assigned()).toEqual([2, 0])
})

test('one pad in both seats can operate and drive without double-bound buttons', () => {
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }))
  const driver = { buttons, axes: [0, 0, 0, -1] }
  for (const [index, action] of [
    [2, 'mid'],
    [6, 'place'],
    [12, 'stow'],
  ] as const) {
    buttons[index].pressed = true
    const input = readControls(new Set(), driver, driver)
    expect(input.buttons).toBe(bit(action))
    expect(input.drive).toMatchObject({ forward: 1, lock: false, balance: false, align: false })
    buttons[index].pressed = false
  }
})

test('solo uses the same analog stick response and stops on lock', () => {
  const { driver, solo } = live({ x: -6.5, z: 2, yaw: 0 })
  const controls = {
    ...sticks([0, 0, 0.7, 0], { translation: 'right', curve: 'linear' }),
    lock: false,
    fine: false,
  }
  const step = () =>
    solo.advance(
      0.4,
      () => driver.ask(defaults, new Set(), { pad: controls }),
      undefined,
      () => driver.read(solo.body),
    )
  step()
  expect(driver.pose.x).toBeGreaterThan(-6.4)
  const { vx } = driver.twist
  expect(vx).toBeGreaterThan(1)
  controls.lock = true
  for (let i = 0; i < 5; i++) step()
  // The motors brake it, and then the encoders read nothing.
  expect(driver.twist.vx).toBe(0)
})
