// What people do around a robot: hand over a piece, take one back, and put a
// different robot in a slot. And an arm that moves as one.
import { expect, test } from 'bun:test'
import { RigidWorld, type Vec3 } from '../../shared/physics/rigid'
import { carbon, chargedUp, tray } from '../../src/2023/pieces'
import { HumanPlayers } from '../../src/2023/pieces/play'
import { robots } from '../../src/2023/robots'
import { field, load, open, play, speed } from './setup'

test('a player carries a piece in by hand, lets go, and can take it back', () => {
  const world = field()
  const id = 'blue shelf 1 cone'
  const outside: Vec3 = [-13.9, tray.top + 0.05, 3.2],
    on: Vec3 = [-13.37, tray.top + 0.01, 3.2]
  const cone = world.feed(id, { position: outside, gate: true })!
  expect(world.waiting(id)).toBe(cone)
  // Through the door in the wall. The hand sets the pace, not the solver.
  for (let k = 1; k <= 60; k++) {
    const at = outside.map((v, i) => v + ((on[i] - v) * k) / 60) as unknown as Vec3
    world.present(id, { position: at, rotation: [0, 0, 0, 1] })
    world.step()
    world.get(cone)!.position.forEach((v, i) => expect(v).toBeCloseTo(at[i], 4))
  }
  // A hand that stops keeps it still, and the network has nothing to send.
  const held = world.get(cone)!.position
  world.advance(0.2)
  expect(world.get(cone)!.position).toBe(held)
  expect(world.open(id)).toBe(cone)
  play(world, 0.8)
  expect(world.get(cone)!.position[1]).toBeCloseTo(tray.top, 2)
  expect(world.get(cone)!.gate).toBeUndefined()

  expect(world.take(id, cone)).toBeTrue()
  expect(world.get(cone)!.gate).toBe(id)
  expect(world.take(id, cone)).toBeFalse()
  world.present(id, { position: outside, rotation: [0, 0, 0, 1] })
  world.step()
  expect(world.get(cone)!.position[0]).toBeCloseTo(outside[0], 4)
  world.free()
})

test('nobody takes a piece out of a robot', () => {
  const world = field()
  const robot = world.addRobot(carbon, { x: open[0], z: open[2], yaw: 0 }, 'stow')
  const cone = load(world, robot, 'cone')
  expect(world.take('blue chute', cone)).toBeFalse()
  expect(robot.held[0].id).toBe(cone)
  world.free()
})

test('a new robot in a slot lets go of the old one’s piece and works like any other', () => {
  const world = field()
  const [x, , z] = open
  const first = world.addRobot(carbon, { x, z, yaw: 0 }, 'stow')
  const cone = load(world, first, 'cone')
  const at = world.get(cone)!.position
  const next = world.swapRobot(0, robots[3494], 'stow')
  expect(world.robots).toEqual([next])
  expect(next.spec.id).toBe('3494')
  expect(world.get(cone)!.holder).toBeUndefined()
  expect(world.get(cone)!.position).toEqual(at)
  // Where the two overlap it slides out. It is not fired out.
  let fastest = 0
  play(world, 2, () => (fastest = Math.max(fastest, speed(world.get(cone)!.velocity))))
  expect(fastest).toBeLessThan(5)
  // No contact of the old robot is left behind to block a region.
  next.drive({ x: x - 0.02, z, yaw: 0 })
  world.swapRobot(0, robots[3494], 'stow', { x: x + 3, z: z + 1, yaw: 0 })
  play(world, 1.5)
  expect(world.touching(cone).filter((p) => p.type === 'robot')).toEqual([])
  // A copy carries the change along.
  const copy = world.fork()
  play(world, 0.5)
  play(copy, 0.5)
  expect(copy.hash()).toBe(world.hash())
  copy.free()
  world.free()
})

test('joints told to move together arrive together, however slowly', () => {
  const run = (together: boolean, pace?: number) => {
    const world = new RigidWorld({ pieces: {} })
    const robot = world.addRobot(carbon, { x: 0, z: 0, yaw: 0 }, 'stow')
    // A long way for the slow shoulder and a short one for the quick wrist.
    const [a, b, c] = carbon.poses.stow
    const goal = [a - 0.9, b + 0.4, c - 0.4]
    robot.aim(goal, together, pace)
    const done: number[] = []
    while (!robot.arrived && world.time < 8) {
      // Asking again on the way must not start the move over.
      robot.aim(goal, together, pace)
      world.step()
      robot.joints.forEach((q, i) => {
        if (Math.abs(q - goal[i]) < 0.004) done[i] ??= world.time
      })
    }
    expect(robot.arrived).toBeTrue()
    world.free()
    return { last: Math.max(...done), spread: Math.max(...done) - Math.min(...done) }
  }
  const apart = run(false),
    as1 = run(true),
    slow = run(true, 0.5)
  expect(apart.spread).toBeGreaterThan(0.25)
  expect(as1.spread).toBeLessThan(0.12)
  expect(as1.last).toBeLessThan(apart.last + 0.05)
  expect(slow.last / as1.last).toBeGreaterThan(1.7)
  expect(slow.last / as1.last).toBeLessThan(2.3)
})

test('human players keep both trays stocked, and carry on from a copy', () => {
  const world = field()
  const crew = new HumanPlayers(world, { cubes: 0 })
  const run = (w: RigidWorld, c: HumanPlayers, seconds: number) => {
    for (let k = 0; k < seconds * 60; k++) {
      c.step()
      w.advance(1 / 60)
    }
  }
  run(world, crew, 1.5)
  expect(world.pieces.map((p) => p.kind).sort()).toEqual(['cone', 'cone', 'cube', 'cube'])
  world.remove(world.pieces[0].id)
  crew.offer('red', 0, 'cube')
  run(world, crew, 0.4)
  const copy = world.fork()
  const other = new HumanPlayers(copy, { cubes: 0 }, structuredClone(crew.state))
  run(world, crew, 4)
  run(copy, other, 4)
  expect(copy.hash()).toBe(world.hash())
  expect(world.pieces.map((p) => p.kind).sort()).toEqual(['cone', 'cube', 'cube', 'cube'])
  copy.free()
  world.free()
})

test('a fast piece never passes a thin wall, even after a spell with nothing loose', () => {
  const pane = {
    at: [1.5, 0.5, 0] as Vec3,
    shape: { type: 'box' as const, half: [0.003, 0.5, 1] as Vec3 },
  }
  for (const speed of [2.2, 6, 30]) {
    const world = new RigidWorld({
      pieces: chargedUp.pieces,
      fixtures: [{ id: 'pane', parts: [pane] }],
    })
    const robot = world.addRobot(carbon, { x: -1, z: 0, yaw: Math.PI }, 'stow')
    load(world, robot, 'cone')
    play(world, 0.3)
    for (const [kind, z] of [
      ['cube', 0],
      ['cone', 0.5],
    ] as const) {
      const id = world.add(kind, { position: [0.6, 0.5, z], velocity: [speed, 0.6, 0] })
      play(world, 0.5)
      expect(world.get(id)!.position[0], `${kind} at ${speed} m/s`).toBeLessThan(1.5)
    }
    world.free()
  }
})
