import { expect, test } from 'bun:test'
import { Game2024 } from '../src/2024/game'
import { X, sign, sides, type Alliance } from '../src/2024/field'

function fixture(side: Alliance, loaded = false) {
  const g = new Game2024({ side, role: 'passer', homeDefense: 'double', defense: 'single' })
  const [rail, stage] = g.home.passers
  const guard = g.away!.designatedDefender!
  const b = g.robot
  if (!loaded) rail.player.held = undefined
  stage.player.held = undefined
  Object.assign(stage.player.body, { x: X(side, 10.19), z: 4.22 })
  Object.assign(b, { x: X(side, loaded ? 12 : 9.45), z: 6.89 })
  Object.assign(guard.body, { x: X(side, loaded ? 9.92 : 11.66), z: 6.91 })
  const see = (t: number) => rail.observe(t, stage.player, [guard])
  const drive = (t: number) => rail.command(t, false, false, 'split', g.match)
  return { rail, stage: stage.player.body, b, guard: guard.body, see, drive }
}

test('an occupied truss prompts a feint, then a roll away from delivered lateral motion', () => {
  for (const side of sides)
    for (const loaded of [false, true])
      for (const drift of [1, -1]) {
        const { rail, guard, see, drive } = fixture(side, loaded)
        see(40)
        guard.z += drift * 0.16
        see(40.05)
        guard.z -= drift * 2 // live position is now on the opposite side
        drive(40.07)
        expect(rail.action).not.toBe('Feint on rail')
        drive(40.09)
        expect(rail.action).toBe('Feint on rail')
        expect(rail.path).toHaveLength(3)
        drive(40.12)
        expect(rail.action).toBe('Feint on rail')
        const cmd = drive(40.14)
        expect(rail.action).toBe('Roll past guard')
        expect(cmd.vz! * drift).toBeLessThan(0)
        expect(cmd.vx! * sign(side) * (loaded ? -1 : 1)).toBeGreaterThan(0)
        expect(rail.candidates[0].label).toBe('Other edge')
        drive(40.32)
        expect(rail.action).not.toBe('Roll past guard')
        expect(rail.candidates).toEqual([])
      }
})

test('the rail passer staggers, yields a blocked merge and takes a vacated truss', () => {
  for (const side of sides) {
    const { b, stage, rail, guard, see, drive } = fixture(side, true)
    Object.assign(guard, { x: X(side, 10.85), z: 7.48 })
    Object.assign(b, { x: X(side, 13.7), z: 7.2 })
    for (const t of [30, 30.32, 30.9]) {
      see(t)
      drive(t + 0.09)
      expect(rail.action).toBe(
        t === 30 ? 'Feint on rail' : t === 30.32 ? 'Stagger at truss' : 'Roll past guard',
      )
    }
    stage.x = X(side, 6)
    see(31)
    drive(31.07)
    expect(rail.action).not.toBe('Cut under Stage')
    drive(31.09)
    expect(rail.action).toBe('Cut under Stage')
  }
})

test('a guard following the empty cut changes the route before protected Stage contact', () => {
  for (const side of sides)
    for (const pursuit of [false, true]) {
      const { b, stage, rail, guard, see, drive } = fixture(side)
      stage.x = X(side, 6)
      see(131)
      drive(131.09)
      expect(rail.action).toBe('Bypass rail guard')
      expect(rail.path.length).toBeGreaterThan(2)
      Object.assign(b, { x: X(side, 9.38), z: 4.1 })
      Object.assign(guard, { x: X(side, 9.17), z: pursuit ? 5.35 : 6.62 })
      see(132)
      const cmd = drive(132.09)
      expect(rail.action).toBe(pursuit ? 'Round pursuing guard' : 'Bypass rail guard')
      if (pursuit) expect(cmd.vz).toBeLessThan(-1)
      else expect(cmd.vx! * sign(side)).toBeGreaterThan(2)
    }
})

test('a mate stuck on the outside rail leaves the truss free once seen', () => {
  for (const side of sides) {
    const { b, stage, rail, guard, see, drive } = fixture(side, true)
    Object.assign(b, { x: X(side, 13.7), z: 7.2 })
    Object.assign(guard, { x: X(side, 10.78), z: 6.24 })
    Object.assign(stage, { x: X(side, 9.72), z: 6.53 })
    see(30)
    drive(30.07)
    expect(rail.action).not.toBe('Cut under Stage')
    drive(30.09)
    expect(rail.action).toBe('Cut under Stage')
  }
})

test('the paired outside runner keeps clearance to turn for only this possession', () => {
  for (const side of sides) {
    const { b, rail, guard, see, drive } = fixture(side, true)
    Object.assign(b, { x: X(side, 9.9), z: 6.9 })
    Object.assign(guard, { x: X(side, 10.94), z: 6.82 })
    const launchX = (time: number) => {
      drive(time)
      return X(side, rail.path.at(-1)!.x)
    }
    see(30)
    const normal = launchX(30.07)
    const clear = launchX(30.09)
    expect(clear).toBeLessThan(normal - 1)
    expect(launchX(30.4)).toBeCloseTo(clear)
    const held = rail.player.held
    rail.player.held = undefined
    drive(30.5)
    rail.player.held = held
    expect(launchX(30.6)).toBeCloseTo(normal)
  }
})

test('a loaded rail runner can go all the way around an occupied Stage after contact', () => {
  for (const side of sides) {
    const { b, rail, guard, see, drive } = fixture(side, true)
    Object.assign(b, { x: X(side, 12.9), z: 6.9 })
    Object.assign(guard, { x: X(side, 11.9), z: 6.9 })
    rail.player.impact = 12
    see(40)
    drive(40.07)
    expect(rail.action).not.toBe('Round rail guard')
    drive(40.09)
    expect(rail.action).toBe('Round rail guard')
    expect(rail.path.some((p) => X(side, p.x) > 13 && p.z < 2)).toBeTrue()
    expect(X(side, rail.path.at(-1)!.x)).toBeLessThan(10)
    rail.player.held = undefined
    drive(40.12)
    expect(rail.action).not.toBe('Round rail guard')
  }
})
