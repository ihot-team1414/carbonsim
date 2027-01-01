import { afterEach, test, expect } from 'bun:test'
import { fieldClear } from '../src/2023/navigation'
import { BUMPER, GRID, defaults, extent, laneZ, plan } from '../src/2023/motion'
import { stations, terrainPose } from '../src/2023/terrain'
import { live, release } from './soloDrive'

afterEach(release)

test('the cable lane crosses the protector in both directions and clears the station guards', () => {
  for (const source of ['low', 'high', 'floor'] as const)
    for (let i = 0; i < 9; i++) {
      const section = Math.floor(i / 3) - 1,
        col = i % 3
      const piece = col === 1 ? 'cube' : 'cone'
      const c = { ...defaults, source, section, col, piece, passage: 'bump' } as const
      const p = plan(c, { mode: 'cycle', x: GRID - BUMPER, z: laneZ(section, col), yaw: 0 })
      const hits = new Set<string>()
      for (let t = 0; t <= p.total; t += 0.01) {
        const { q, yaw, speed } = p.sample(t)
        if (!fieldClear(q[3], q[4], extent(yaw))) throw Error('Station guard in route ' + i)
        const pose = terrainPose(q[3], q[4], yaw)
        if (pose.surface === 'cable bump') {
          expect(speed).toBeGreaterThan(0)
          hits.add(t < p.grab ? 'out' : 'back')
        }
        expect(pose.surface).not.toBe('charge station')
      }
      expect(hits.size).toBe(2)
      expect(p.flight.scored).toBe(true)
    }
})
test('Live drive can cross both protectors, lifting each axle in order', () => {
  for (const { x } of stations) {
    const { solo, driver, hold } = live({ x: x - 1.3, z: -2, yaw: 0 })
    let up = false,
      down = false
    hold(['KeyD'], 1.2, () => {
      const { pitch } = solo.field.robot.chassis
      if (pitch! > 0.01) up = true
      if (up && pitch! < -0.01) down = true
    })
    expect(down).toBe(true)
    expect(driver.pose.x).toBeGreaterThan(x + 0.8)
    hold([], 0.5)
    expect(Math.abs(solo.field.robot.chassis.y!)).toBeLessThan(0.01)
  }
})
