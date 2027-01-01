import { test, expect } from 'bun:test'
import { bit, idle } from '../src/2023/team/controls'
import {
  chuteGoal,
  floorGoal,
  gridGoal,
  settled,
  shelfGoal,
  type Goal,
} from '../src/2023/team/alignment'
import { carbon } from '../src/2023/pieces/carbon'
import type { Piece } from '../src/2023/kinematics'
import { robots } from '../src/2023/robots'
import { names, TeamGame } from '../src/2023/team/game'
import { Session } from '../src/2023/team/session'
import { clearFloor, crewed, short } from './teamSetup'

/** One driver with an AI operator. Everybody else has their hands off. */
function practice(index: number) {
  const { game, seats, tick } = crewed()
  seats[index].operator = undefined
  return { game, b: game.robots[index], seats, drive: seats[index].driver!, tick }
}
const home = (i: number, piece: Piece) =>
  gridGoal(i, { 0: 8, 1: 4, 3: 0, 4: 4 }[i]!, piece, carbon)!

test('RB closes a small grid offset under power, releasing it or braking gives control back', () => {
  const { game, b, drive, tick } = practice(1)
  const goal = home(1, 'cube')
  game.place(1, short(goal, 0.36, 0.14), 'cube')
  const start = b.x
  tick(90)
  expect(b.held).toBe('cube')
  // The arm that went up weighs 8 kg, and rocks the chassis back a little.
  expect(Math.abs(b.x - start)).toBeLessThan(0.012)
  drive.align = true
  tick(1)
  expect(b.alignment).toContain('Aligning')
  expect(Math.hypot(b.vx, b.vz)).toBeGreaterThan(0)
  expect(Math.hypot(b.vx, b.vz)).toBeLessThan(0.25)
  drive.align = false
  tick(14)
  expect(b.vx).toBeCloseTo(0)
  expect(Math.abs(b.x - start)).toBeLessThan(0.05)
  drive.align = true
  drive.lock = true
  tick(12)
  expect(b.vx).toBeCloseTo(0)
  drive.lock = false
  drive.forward = 1
  tick(8)
  expect(b.vx).toBeLessThan(-0.6)
  drive.forward = 0
  tick(330)
  expect(game.grids[0].scores.get(4)).toBe('cube')
})

test('the AI closes offset floor approaches with both pieces and mirrored headings', () => {
  for (const i of [0, 1, 3, 4])
    for (const lateral of [-0.2, 0.2]) {
      const { game, b, drive, tick } = practice(i)
      const piece = i % 3 ? 'cube' : 'cone'
      clearFloor(game)
      const spot = { x: -5.2, z: 2.6 }
      const id = game.world.add(piece, {
        position: [spot.x, piece === 'cube' ? 0.121 : 0, spot.z],
      })
      const goal = floorGoal({ id, piece, ...spot }, i < 3 ? Math.PI : 0, carbon)!
      game.place(i, short(goal, 0.35, lateral, 0.2))
      drive.align = true
      tick(230)
      expect(b.held, `${piece} by ${i}`).toBe(piece)
      expect(game.world.robots[i].held[0].id).toBe(id)
      expect(game.floor.map((p) => p.id)).not.toContain(id)
    }
}, 90000)

test('both loading stations accept a coarse approach, never an intake pointed away', () => {
  for (const i of [1, 4])
    for (const [goal, piece] of [
      [shelfGoal(i, 'cone', carbon), 'cone'],
      [shelfGoal(i, 'cube', carbon), 'cube'],
      [chuteGoal(i, carbon), 'cone'],
    ] as [Goal | undefined, Piece][]) {
      const { game, b, drive, tick } = practice(i)
      clearFloor(game)
      // Beside a tray there is a wall 4 cm from the bumper, so come from the other side.
      const open = (i === 1 ? -1 : 1) * (goal!.task === 'shelf' && piece === 'cube' ? -1 : 1)
      game.place(i, short(goal!, 0.35, 0.18 * open, 0.18))
      drive.align = true
      tick(300)
      expect(b.held, `${goal!.task} ${piece} by ${i}`).toBe(piece)
    }
  const { game, b, tick, drive } = practice(1)
  clearFloor(game)
  game.world.add('cube', { position: [-5.8, 0.121, 2.6] })
  game.place(1, { x: -5, z: 2.6, yaw: 0 })
  drive.align = true
  tick(90)
  expect(b.held).toBeNull()
  expect(b.x).toBeCloseTo(-5, 5)
}, 90000)

test('distance, chassis speed, yaw and the place of the piece must all settle to release', () => {
  for (const i of [0, 1, 3, 4]) {
    const { game, b, drive, tick } = practice(i)
    const piece: Piece = i % 3 ? 'cube' : 'cone'
    const goal = home(i, piece)
    // Toward the middle of the field. The outer nodes have a wall next to them.
    game.place(i, short(goal, 0, i % 3 ? 0.17 : -0.17), piece)
    tick(110)
    expect(b.held).toBe(piece)
    expect(settled(b, goal)).toBe(false)
    const ready = { ...b, x: goal.x, z: goal.z, yaw: goal.yaw }
    expect(settled(ready, goal)).toBe(true)
    // A piece that sits off centre in the hand moves the place to stop.
    expect(settled(ready, goal, 0.1)).toBe(false)
    expect(settled({ ...ready, omega: 0.25 }, goal)).toBe(false)
    expect(settled({ ...ready, vz: 0.25 }, goal)).toBe(false)
    expect(settled({ ...ready, x: ready.x - (i < 3 ? 0.04 : -0.04) }, goal)).toBe(false)
    expect(settled({ ...ready, yaw: ready.yaw + 0.07 }, goal)).toBe(false)
    drive.align = true
    tick(330)
    expect(game.grids[Math.floor(i / 3)].scores.get(goal.id!)).toBe(piece)
  }
}, 90000)

test('a human operator keeps release authority and the requested height through alignment', () => {
  const { game, b, drive, seats, tick } = practice(1)
  const goal = gridGoal(1, 13, 'cube', carbon)!
  game.place(1, short(goal, 0.28, 0.19), 'cube')
  seats[1].operator = bit('mid')
  drive.align = true
  tick(150)
  expect(b.held).toBe('cube')
  expect(Math.abs(b.x - goal.x)).toBeLessThan(0.06)
  expect(Math.abs(b.z - goal.z)).toBeLessThan(0.08)
  expect(game.frame().coach[0].calls[1]?.id).toBe(13)
  seats[1].operator = bit('place')
  tick(200)
  expect(game.grids[0].scores.get(13)).toBe('cube')
})

test('a driver can drop a moving piece anywhere without scoring or instantly recapturing it', () => {
  for (const i of [0, 1, 3, 4]) {
    const { game, b, drive, tick } = practice(i)
    const piece: Piece = i % 3 ? 'cube' : 'cone'
    clearFloor(game)
    game.place(i, { x: -5.6, z: 2.3, yaw: 0 }, piece)
    const { id } = game.world.robots[i].held[0]
    // One press is enough. The arm swings out over the bumper and lets go.
    drive.drop = true
    drive.forward = 0.2
    tick(2)
    drive.drop = false
    tick(70)
    expect(b.held).toBeNull()
    expect(b.status).toBe('Dropped')
    drive.forward = 0
    tick(200)
    const landed = game.world.get(id)!
    expect(landed.position[1]).toBeLessThan(0.3)
    expect(landed.kind).toBe(piece)
    expect(b.held).toBeNull()
    expect(game.frame().scores).toEqual([0, 0])
  }
}, 90000)

test('the driver drop wins over operator release even at a perfectly aligned high node', () => {
  const { game, seats, b, drive, tick } = practice(1)
  game.place(1, short(home(1, 'cube'), 0.45), 'cube')
  seats[1].operator = bit('high')
  tick(60)
  expect(b.held).toBe('cube')
  seats[1].operator = bit('place')
  drive.drop = true
  tick(3)
  // Out of the wheels at once, lined up or not, and nobody waits for a score.
  expect(b.held).toBeNull()
  expect(b.status).toBe('Dropped')
  expect(game.frame().coach[0].calls[1]?.pending).toBeFalsy()
})

test('a fresh align request can recover a deliberate outtake', () => {
  const { game, b, drive, tick } = practice(1)
  clearFloor(game)
  game.place(1, { x: -6.4, z: 2.6, yaw: 0 }, 'cube')
  const { id } = game.world.robots[1].held[0]
  drive.drop = true
  tick(2)
  drive.drop = false
  tick(260)
  expect(b.held).toBeNull()
  const item = game.floor.find((p) => p.id === id)!
  expect(item.piece).toBe('cube')
  // Turn to it, then ask.
  const goal = floorGoal(item, 0, carbon)!
  game.place(1, short(goal, 0.35))
  drive.align = true
  tick(230)
  expect(b.held).toBe('cube')
  expect(game.world.robots[1].held[0].id).toBe(id)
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
  for (let t = 100; t < 1300; t += 100) {
    s.receive(1, drop, t)
    s.advance(t + 100, 0.1)
  }
  expect(s.game.robots[1].held).toBeNull()
})

test('Align sees a floor pickup through, and does not chase a piece it already has', () => {
  const lean = -(Math.PI / 2 + 0.25) / 2
  for (const spec of [carbon, robots[2910]])
    for (const [kind, lying] of [
      ['cube', false],
      ['cone', false],
      ['cone', true],
    ] as const)
      for (const operator of spec === carbon && kind === 'cone'
        ? [undefined, bit('cone')]
        : [undefined]) {
        const { game, seats, tick } = crewed(
          new TeamGame(names.map((_, i) => (i === 1 ? spec : carbon))),
        )
        clearFloor(game)
        const item = game.world.add(kind, {
          position: [-5.3, kind === 'cube' ? 0.121 : lying ? 0.112 : 0, 2.6],
          rotation: lying ? [0, 0, Math.sin(lean), Math.cos(lean)] : undefined,
        })
        const spot = { id: item, piece: kind, x: -5.3, z: 2.6, point: lying ? 0 : undefined }
        const goal = floorGoal(spot, Math.PI, game.world.robots[1].spec)!
        game.place(1, short(goal, 0.7, 0.05, 0.03))
        const b = game.robots[1]
        b.mode = kind
        seats[1] = { driver: { ...seats[1].driver!, align: true }, operator }
        tick(200)
        const name = `${spec.id}, ${lying ? 'lying ' : ''}${kind}, ${operator ? 'operator' : 'AI'}`
        expect(game.world.robots[1].held[0]?.id, name).toBe(item)
        // It stops where the run ends, with the piece in hand.
        expect(Math.hypot(b.x - goal.x, b.z - goal.z), name).toBeLessThan(0.45)
        game.world.free()
      }
}, 90000)
