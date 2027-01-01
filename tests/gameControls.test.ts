import { expect, test } from 'bun:test'
import { cameraDrive, gameControls } from '../shared/ui/game/controls'
import { seasonsByYear } from '../src/bench/seasons'

test('screen-relative controls handle rotation, diagonals, key releases and taps', () => {
  const up = -Math.PI / 2
  expect(cameraDrive(1, 0, 0, up, 5, 2).vz).toBeCloseTo(-5)
  expect(cameraDrive(0, 1, 0, up, 5, 2).vx).toBeCloseTo(5)
  expect(cameraDrive(0, 1, 0, 0, 5, 2).vz).toBeCloseTo(5)
  const { vx, vz, omega } = cameraDrive(1, -1, 1, up, 4, 2)
  expect(Math.hypot(vx, vz)).toBeCloseTo(4)
  expect(omega).toBe(2)
  const c = gameControls(seasonsByYear[2022])
  c.key('KeyW', true)
  c.key('KeyV', true)
  c.touch('assist', true)
  c.select(1)
  expect(c.sample(up, undefined)).toMatchObject({ assist: true, pose: 'lower', eject: true })
  expect(c.sample(up, undefined).pose).toBeUndefined()
  c.clear()
  expect(c.sample(up, undefined)).toMatchObject({ assist: false, vz: 0, eject: false })
})
