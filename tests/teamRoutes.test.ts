import { expect, test } from 'bun:test'
import { TeamGame, names } from '../src/2023/team/game'
import { route } from '../src/2023/team/routes'
import { stations } from '../src/2023/fieldLayout'
import { bumperClearance } from '../shared/physics'

test('unattended drivers split up on the way out and back through their own community', () => {
  const g = new TeamGame()
  const crossings = names.map(() => ({ preferred: 0, total: 0, last: -1 }))
  let closeTime = 0
  for (let tick = 0; tick < 126 * 60; tick++) {
    const before = g.robots.map((b) => b.x)
    g.step(1 / 60, [])
    g.robots.forEach((b, i) => {
      const station = stations[Math.floor(i / 3)]
      const c = crossings[i]
      if (
        (station.x - before[i]) * (station.x - b.x) <= 0 &&
        Math.abs(b.vx) > 0.1 &&
        g.time - c.last > 1
      ) {
        const lane =
          b.z > station.z + station.halfWidth
            ? 'clear'
            : b.z < station.z - station.halfWidth
              ? 'cable'
              : 'deck'
        if (lane === ['clear', 'deck', 'cable', 'cable', 'deck', 'clear'][i]) c.preferred++
        c.total++
        c.last = g.time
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
  for (const c of crossings) {
    expect(c.preferred).toBeGreaterThanOrEqual(7)
    expect(c.preferred / c.total).toBeGreaterThan(0.7)
  }
  expect(closeTime).toBeLessThan(6)
}, 15000)

test('a blocked preferred lane gives way to an open crossing and final balance stays reachable', () => {
  const g = new TeamGame(),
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
