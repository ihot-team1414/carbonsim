// Nothing but the shooter's motors and a chain gets Encore off the carpet.
import { expect, test } from 'bun:test'
import { gravity } from '../shared/physics/rigid'
import { climbSpots } from '../src/2024/climb'
import { CHAIN, CHAINS, sides, X } from '../src/2024/field'
import { chainId, crescendo } from '../src/2024/pieces'
import { clearFloor, Game2024, place, skipTo } from './encoreSetup'

test('each chain hangs at the height in the manual, clear of a robot with its arm down', () => {
  for (const side of sides)
    for (const [i, chain] of CHAINS[side].entries()) {
      const fixture = crescendo.fixtures!.find((f) => f.id === chainId(side, i))!
      const low = Math.min(...fixture.parts.map((p) => p.at![1]))
      expect(low).toBeGreaterThan(CHAIN.low)
      expect(low).toBeLessThan(CHAIN.low + 0.03)
      const middle = climbSpots(side)[i]
      expect(Math.cos(middle.yaw - chain.yaw)).toBeCloseTo(-1, 9)
    }
})

test('a driver can hook the chain, hang from it, come down and drive away', () => {
  for (const side of sides) {
    const g = new Game2024({ side, traffic: false, mode: 'manual' })
    skipTo(g, 131)
    clearFloor(g)
    const spot = climbSpots(side)[2]
    place(g, g.home.lead, { x: spot.x, z: spot.z - 0.2, yaw: spot.yaw + 0.15 }, false)
    const { robot, climber } = g.home.lead
    const height = () => robot.link('base').position[1]
    let highest = 0,
      fastest = 0
    const points: string[] = []
    for (let i = 0; i < 60; i++) {
      const before = height()
      g.step(0.1, { climb: true })
      fastest = Math.max(fastest, Math.abs(height() - before) / 0.1)
      highest = Math.max(highest, height())
      points.push(g.match.endgame)
    }
    // It gets three points only once the chain has all of it.
    expect(points[0]).toBe('none')
    expect(g.match.endgame).toBe('climb')
    expect(climber.onstage).toBeTrue()
    expect(height()).toBeGreaterThan(0.15)
    expect(highest).toBeLessThan(0.35)
    // Two Krakens lifting 52 kg, not a jump.
    expect(fastest).toBeLessThan(1)
    const carried = robot.hanging!.loads.reduce((sum, l) => sum + l.force, 0)
    expect(carried).toBeGreaterThan(0.6 * robot.spec.mass * gravity)
    expect(robot.hanging!.floor).toBe(0)
    expect(robot.hanging!.bars).toContain(chainId(side, 2))
    // Let go of the button and it lowers itself, unhooks and drives off.
    for (let i = 0; i < 50 && climber.active; i++) g.step(0.1, {})
    expect(climber.active).toBeFalse()
    expect(g.match.endgame).toBe('none')
    expect(height()).toBeLessThan(0.02)
    const from = X(side, g.robot.x)
    g.step(0.6, { vx: side === 'blue' ? -2 : 2 })
    expect(from - X(side, g.robot.x)).toBeGreaterThan(0.5)
  }
}, 90_000)

test('a robot with no chain over it stays on the carpet', () => {
  const g = new Game2024({ traffic: false, mode: 'manual' })
  skipTo(g, 131)
  place(g, g.home.lead, { x: 8, z: 1.5, yaw: 0 }, false)
  g.step(2, { climb: true })
  expect(g.home.lead.climber.active).toBeFalse()
  expect(g.match.endgame).toBe('none')
  expect(g.home.lead.robot.link('base').position[1]).toBeLessThan(0.02)
})
