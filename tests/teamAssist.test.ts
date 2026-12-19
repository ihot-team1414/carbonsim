import { test, expect } from 'bun:test'
import { TeamGame, names, side, dock, reflect, type Crew } from '../src/2023/team/game'
import { bit, idle } from '../src/2023/team/controls'
import { chute, shelves, shelfReach, gridGoal, settled } from '../src/2023/team/alignment'
import { HIGH_X, fk } from '../src/2023/motion'
import { Session } from '../src/2023/team/session'

function practice(index: number) {
  const game = new TeamGame()
  const seats: Crew[] = names.map(() => ({ driver: idle().drive, operator: 0 }))
  seats[index].operator = undefined
  const b = game.robots[index]
  const drive = seats[index].driver!
  function tick(n: number) {
    for (let j = 0; j < n; j++) game.step(1 / 60, seats)
  }
  return { game, b, seats, drive, tick }
}

test('RB closes a small grid offset under power, releasing it or braking gives control back', () => {
  const { game, b, drive, tick } = practice(1)
  b.x -= 0.36
  b.z += 0.14
  tick(90)
  expect(b.held).toBe('cube')
  expect(b.x).toBeCloseTo(dock - 0.36)
  drive.align = true
  tick(1)
  expect(b.alignment).toContain('Aligning')
  expect(b.vx).toBeGreaterThan(0)
  expect(b.vx).toBeLessThan(0.2)
  drive.align = false
  tick(14)
  expect(b.vx).toBeCloseTo(0)
  expect(b.x).toBeLessThan(dock - 0.32)
  drive.align = true
  drive.lock = true
  tick(12)
  expect(b.vx).toBeCloseTo(0)
  drive.lock = false
  drive.forward = 1
  tick(8)
  expect(b.vx).toBeLessThan(-0.6)
  drive.forward = 0
  tick(155)
  expect(game.grids[0].scores.get(4)?.piece).toBe('cube')
})

test('the AI closes offset floor approaches with both pieces and mirrored headings', () => {
  for (const i of [0, 1, 3, 4])
    for (const lateral of [-0.26, 0.26]) {
      const { game, b, drive, tick } = practice(i)
      const piece = b.held!
      b.held = null
      b.x = -5
      b.z = lateral
      b.yaw = (i < 3 ? Math.PI : 0) + 0.25
      game.floor = [{ x: b.x - side(i) * 1.1, z: 0, piece }]
      drive.align = true
      tick(105)
      expect(b.held).toBe(piece)
      expect(game.floor.length).toBe(0)
    }
})

test('both loading stations accept a coarse approach, never an intake pointed away', () => {
  for (const i of [1, 4])
    for (const bay of [0, 1, 2]) {
      const { game, b, drive, tick } = practice(i)
      const single = bay === 2
      b.held = null
      b.x = reflect((single ? chute.x : HIGH_X - 0.133 + shelfReach) + 0.22, i)
      b.z = (single ? chute.z : shelves[bay]) + (bay === 0 ? 0.21 : -0.21)
      b.yaw = (single ? Math.PI / 2 : i === 1 ? Math.PI : 0) + 0.18
      game.floor = []
      drive.align = true
      tick(98)
      expect(b.held).toBe(bay === 1 ? 'cube' : 'cone')
    }
  const { b, tick, drive, game } = practice(1)
  b.held = null
  b.x = -5
  b.z = 0
  b.yaw = 0
  game.floor = [{ piece: 'cube', x: -5.8, z: 0 }]
  drive.align = true
  tick(90)
  expect(b.held).toBeNull()
  expect(b.x).toBe(-5)
})

test('the projected tip, chassis speed, yaw and range must all settle to place', () => {
  for (const i of [0, 1, 3, 4]) {
    const { game, b, drive, tick } = practice(i)
    const id = i === 0 ? 8 : i === 3 ? 0 : 4
    const piece = b.held!
    const goal = gridGoal(i, id, piece)
    b.z += i % 3 === 1 ? 0.11 : 0.055
    tick(110)
    expect(b.held).toBe(piece)
    const reach = fk(b.q, piece).x
    expect(settled(b, goal, reach)).toBe(false)
    const ready = { ...b, ...goal }
    expect(settled(ready, goal, reach)).toBe(true)
    expect(settled({ ...ready, omega: 0.18 }, goal, reach)).toBe(false)
    expect(settled({ ...ready, vz: 0.2 }, goal, reach)).toBe(false)
    expect(settled({ ...ready, x: b.x - 0.04 }, goal, reach)).toBe(false)
    expect(settled({ ...ready, yaw: b.yaw + 0.05 }, goal, reach)).toBe(false)
    drive.align = true
    tick(145)
    expect(game.grids[Math.floor(i / 3)].scores.get(id)?.piece).toBe(piece)
  }
})

test('a human operator keeps release authority and the requested height through alignment', () => {
  const { game, b, drive, seats, tick } = practice(1)
  b.x -= 0.28
  b.z += 0.19
  seats[1].operator = bit('mid')
  drive.align = true
  tick(125)
  expect(b.held).toBe('cube')
  expect(b.x).toBeCloseTo(dock)
  expect(b.z).toBeCloseTo(0)
  expect(game.frame().coach[0].calls[1]?.id).toBe(13)
  seats[1].operator = bit('place')
  tick(75)
  expect(game.grids[0].scores.get(13)?.piece).toBe('cube')
})

test('a driver can drop a moving piece anywhere without scoring or instantly recapturing it', () => {
  for (const i of [0, 1, 3, 4]) {
    const { game, b, drive, tick } = practice(i)
    const piece = b.held
    game.floor = []
    Object.assign(b, { x: -5, z: 0, yaw: 0, vx: 0.8, vz: 0.7 })
    drive.drop = true
    tick(1)
    expect(b.held).toBeNull()
    expect(game.floor).toHaveLength(0)
    const airborne = game.frame().pieces[0]
    expect(airborne.y).toBeGreaterThan(0.5)
    drive.drop = false
    tick(100)
    expect(game.floor).toHaveLength(1)
    expect(game.floor[0].piece).toBe(piece)
    expect(game.floor[0].x).toBeGreaterThan(airborne.x)
    expect(game.floor[0].z).toBeGreaterThan(0.1)
    expect(b.held).toBeNull()
    expect(game.frame().scores).toEqual([0, 0])
  }
})

test('the driver drop wins over operator release even at a perfectly aligned high node', () => {
  const { game, seats, b, drive, tick } = practice(1)
  seats[1].operator = bit('high')
  tick(85)
  seats[1].operator = bit('place')
  drive.drop = true
  tick(100)
  expect(b.held).toBeNull()
  expect(game.grids[0].scores.size).toBe(0)
  expect(game.floor.filter((p) => p.source === undefined)).toHaveLength(9)
})
test('a fresh align request can recover a deliberate outtake', () => {
  const { game, b, drive, tick } = practice(1)
  game.floor = []
  Object.assign(b, { x: -5, z: 0, yaw: 0 })
  drive.drop = true
  tick(2)
  drive.drop = false
  tick(90)
  expect(b.held).toBeNull()
  const item = game.floor[0]
  expect(item.piece).toBe('cube')
  drive.align = true
  tick(100)
  expect(b.held).toBe('cube')
  expect(game.floor.includes(item)).toBe(false)
})
test('a remote operator cannot drop for the driver', () => {
  const s = new Session()
  s.receive(1, { seat: 2 }, 0)
  s.receive(2, { seat: 3 }, 0)
  s.running = true
  const drop = idle()
  drop.drive.drop = true
  s.receive(2, drop, 0)
  s.advance(100, 0.1)
  expect(s.game.robots[1].held).toBe('cube')
  s.receive(1, drop, 100)
  s.advance(200, 0.1)
  expect(s.game.robots[1].held).toBeNull()
})
