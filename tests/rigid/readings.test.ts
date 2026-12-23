// What a viewer can ask about a piece: contact points, wheel forces and the
// strength of a grip that has not set yet.
import { expect, test } from 'bun:test'
import { dents, emptyField, gravity, RigidWorld } from '../../shared/physics/rigid'
import { carbon, pieces as charged } from '../../src/2023/pieces'
import { compose, identity } from '../../shared/physics/rigid/math'
import { pieces as crescendo } from '../../src/2024/pieces'
import { play } from './setup'
import { bare, reach } from './trials'

const pieces = { ...charged, ...crescendo }
const weight = (piece: keyof typeof pieces) => pieces[piece].mass * gravity
const linksOf = (robot: ReturnType<RigidWorld['addRobot']>) =>
  Object.fromEntries(
    ['base', ...robot.spec.joints.map((j) => j.id)].map((id) => [id, robot.link(id)]),
  )

test('the carpet pushes back with the weight of a resting piece', () => {
  for (const piece of ['cone', 'cube', 'note'] as const) {
    const world = new RigidWorld({ ...emptyField, pieces })
    const id = world.add(piece, { position: [0, piece === 'cone' ? 0 : 0.13, 0] })
    // Averaged over the end, because a piece still rocks a little until it sleeps.
    const sums: number[] = []
    for (let i = 0; i < 240 && !world.get(id)!.asleep; i++) {
      world.step()
      let sum = 0
      for (const { other, normal, force } of world.contacts(id)) {
        expect(other).toEqual({ type: 'fixture', id: 'carpet' })
        expect(normal[1]).toBeLessThan(-0.9)
        sum += force
      }
      sums.push(sum)
    }
    const last = sums.slice(-40)
    const mean = last.reduce((a, b) => a + b, 0) / last.length
    expect(mean / weight(piece), piece).toBeCloseTo(1, 1)
    expect(world.contacts(id + 1)).toEqual([])
    world.free()
  }
})

test('the force of a wheel’s dent is what the solver pushed with', () => {
  const world = new RigidWorld({ ...emptyField, pieces })
  const id = world.add('cube', { position: [1, 0.121, 0] })
  const at = (y: number) => reach('cube', 1, y, 3)
  const robot = world.addRobot(bare, { x: 0, z: 0, yaw: 0 }, at(0.24))
  robot.intake()
  let seen = 0
  play(world, 1.2, (i) => {
    const t = Math.min(1, i / 60)
    robot.follow(at(0.24 + (0.112 - 0.24) * t))
    const [pressed] = robot.gripping
    if (!pressed || pressed.force < 10) return
    // The solver adds damping, so compare once the piece has slowed down.
    const p = world.get(id)!
    if (Math.hypot(...p.velocity) > 0.05) return
    const force = dents(pieces.cube, p, bare, linksOf(robot)).reduce(
      (s, d) => s + (d.force ?? 0),
      0,
    )
    expect(force / pressed.force).toBeGreaterThan(0.75)
    expect(force / pressed.force).toBeLessThan(1.25)
    seen++
  })
  expect(seen).toBeGreaterThan(3)
  // Friction has set, so the wheels no longer solve it. The dents still show why.
  expect(robot.gripping).toEqual([])
  expect(robot.held.map((p) => p.id)).toEqual([id])
  const held = dents(pieces.cube, world.get(id)!, bare, linksOf(robot))
  expect(held.reduce((s, d) => s + (d.force ?? 0), 0)).toBeGreaterThan(robot.grips[0].limit)
  world.free()
})

test('a robot can say what it would hold before it holds it', () => {
  const world = new RigidWorld({ ...emptyField, pieces })
  const robot = world.addRobot(carbon, { x: 0, z: 0, yaw: 0 }, 'stow')
  const far = world.add('note', { position: [2, 0.0254, 0] })
  // Seated between the wheels, before friction has had time to set.
  const seat = carbon.pockets.find((p) => p.piece === 'cube')!
  const id = world.add(
    'cube',
    compose(robot.link(seat.link), { position: seat.at, rotation: identity }),
  )
  world.step()
  expect(robot.held).toEqual([])
  const digest = world.hash()
  expect(robot.grasp(id)!.limit).toBeGreaterThan(5 * weight('cube'))
  expect(robot.grasp(far)).toBeUndefined()
  expect(robot.grasp(999)).toBeUndefined()
  // Asking changes nothing.
  expect(world.hash()).toBe(digest)
  play(world, 0.4)
  expect(robot.held.map((p) => p.id)).toEqual([id])
  world.free()
})
