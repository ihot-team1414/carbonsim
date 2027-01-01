import { expect, test } from 'bun:test'
import { names } from '../src/2023/team/game'
import { carbonGame } from './teamSetup'
import { route } from '../src/2023/team/routes'
import { stations } from '../src/2023/fieldLayout'
import { bumperClearance } from '../shared/physics'

test('unattended drivers split up on the way out and back through their own community', () => {
  const g = carbonGame()
  const crossings = names.map(() => ({ preferred: 0, total: 0, end: 0, lane: '' }))
  let closeTime = 0
  for (let tick = 0; tick < 126 * 60; tick++) {
    const before = g.robots.map((b) => b.x)
    g.step(1 / 60, [])
    g.robots.forEach((b, i) => {
      const station = stations[Math.floor(i / 3)]
      const c = crossings[i]
      const past = b.x - station.x
      if ((before[i] - station.x) * past <= 0) {
        c.lane =
          b.z > station.z + station.halfWidth
            ? 'clear'
            : b.z < station.z - station.halfWidth
              ? 'cable'
              : 'deck'
        // A cone does not survive the ramp, so the middle robots take it around.
        if (b.held === 'cone' && i % 3 === 1 && c.lane !== 'deck') c.lane = ''
      }
      // All the way across. Collecting something beside the station is no crossing.
      if (Math.abs(past) > 1.4 && Math.sign(past) !== c.end) {
        if (c.end && c.lane) {
          if (c.lane === ['clear', 'deck', 'cable', 'cable', 'deck', 'clear'][i]) c.preferred++
          c.total++
        }
        c.end = Math.sign(past)
      }
      for (let j = i + 1; j < Math.floor(i / 3) * 3 + 3; j++) {
        const a = g.robots[j]
        if (
          Math.abs((a.x + b.x) / 2 - station.x) < 1.6 &&
          bumperClearance(a, b, a.half, b.half) <= 0.01
        )
          closeTime += 1 / 60
      }
    })
  }
  // A detour around somebody is fine. A habit is not.
  const sum = (of: 'preferred' | 'total') => crossings.reduce((n, c) => n + c[of], 0)
  expect(sum('preferred') / sum('total')).toBeGreaterThan(0.75)
  expect(sum('total')).toBeGreaterThan(24)
  for (const c of crossings) expect(c.preferred).toBeGreaterThanOrEqual(3)
  // Bumper to bumper with a partner, over all six pairs. Quick cycles meet often.
  expect(closeTime).toBeLessThan(13)
}, 240000)

test('a blocked preferred lane gives way to an open crossing and final balance stays reachable', () => {
  const g = carbonGame(),
    s = stations[0]
  const [b, parked] = g.robots
  b.z = 0
  const goal = { x: s.x - 2, z: 0 }
  const open = route(0, [b], goal)
  expect(open[1]).toBeGreaterThan(s.z + s.halfWidth)
  parked.x = s.x
  parked.z = 1.97
  const detour = route(0, [b, parked], goal)
  expect(detour).toEqual([goal.x, goal.z])
  expect(route(0, [b], s)).toEqual([s.x, s.z])
})
