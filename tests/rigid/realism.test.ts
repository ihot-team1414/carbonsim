// Checks against numbers worked out on paper. They use the constants in the
// piece and field data, so they test the solver and not the estimates.
import { expect, test } from 'bun:test'
import { gravity, type Vec3 } from '../../shared/physics/rigid'
import { cone, cube, pieces, slide } from '../../src/2023/pieces'
import { surfaces } from '../../src/2023/pieces/field'
import { field, open, play, speed, upright } from './setup'

test('a cone slides down the chute in the time friction allows', () => {
  const world = field()
  const id = world.feed('blue chute')!
  world.open('blue chute')
  const [, y0, z0] = world.get(id)!.position
  let time = 0
  // Stop short of the lip, while the whole cone is still on the slide.
  while (time === 0 && world.time < 3) {
    world.step()
    const [, y, z] = world.get(id)!.position
    if (Math.hypot(y - y0, z - z0) > 0.25) time = world.time
  }
  const c = 1 / Math.hypot(1, slide.slope)
  const mu = pieces.cone.material.friction * surfaces.chute.friction
  const pull = gravity * (slide.slope * c - mu * c)
  expect(time).toBeGreaterThan(0.97 * Math.sqrt((2 * 0.25) / pull))
  expect(time).toBeLessThan(1.05 * Math.sqrt((2 * 0.25) / pull))
  world.free()
})

test('a dropped cube bounces to the height its restitution gives', () => {
  const world = field()
  const height = 1
  const id = world.add('cube', { position: [open[0], cube.half + height, open[2]] })
  let landed = false,
    top = 0
  play(world, 1.2, () => {
    const p = world.get(id)!
    landed ||= p.velocity[1] > 0.2
    if (landed) top = Math.max(top, p.position[1] - cube.half)
  })
  // Air resistance takes a little speed on the way down.
  const { drag = 0, mass, material } = pieces.cube
  const fall = (mass / (2 * drag)) * (1 - Math.exp((-2 * drag * height) / mass))
  const e = material.restitution * surfaces.carpet.restitution
  // Rapier returns a flat face up to a quarter faster than a single point.
  expect(top).toBeGreaterThan(0.9 * e * e * fall)
  expect(top).toBeLessThan(1.25 ** 2 * e * e * fall)
  world.free()
})

test('a cube falls no faster than its drag allows', () => {
  const world = field()
  const id = world.add('cube', { position: [open[0], 14, open[2]] })
  let fastest = 0
  while (world.get(id)!.position[1] > 1) {
    world.step()
    fastest = Math.max(fastest, speed(world.get(id)!.velocity))
  }
  const terminal = Math.sqrt((pieces.cube.mass * gravity) / pieces.cube.drag!)
  expect(terminal).toBeCloseTo(5, 1)
  expect(fastest).toBeGreaterThan(0.97 * terminal)
  expect(fastest).toBeLessThan(1.01 * terminal)
  world.free()
})

test('a cone topples once its centre of mass passes the edge of its base', () => {
  const [, center] = pieces.cone.center!
  const limit = Math.atan(cone.flange / center)
  expect((limit * 180) / Math.PI).toBeCloseTo(45.8, 1)
  const lean = (angle: number) => {
    const world = field()
    // Balance it on one lower edge, still.
    const c = Math.cos(angle),
      s = Math.sin(angle)
    const at: Vec3 = [open[0] - cone.flange * c, cone.flange * s, open[2]]
    const id = world.add('cone', {
      position: at,
      rotation: [0, 0, Math.sin(-angle / 2), Math.cos(-angle / 2)],
    })
    play(world, 3)
    const end = upright(world.get(id)!)
    world.free()
    return end
  }
  const degree = Math.PI / 180
  expect(lean(limit - 2.5 * degree)).toBeGreaterThan(0.99)
  expect(lean(limit + 2.5 * degree)).toBeLessThan(0.1)
})

test('a sliding cone stops in the distance carpet friction gives', () => {
  for (const pace of [1, 2, 3]) {
    const world = field()
    const id = world.add('cone', { position: [open[0], 0, open[2]], velocity: [pace, 0, 0] })
    play(world, 2)
    const travel = world.get(id)!.position[0] - open[0]
    const expected = pace ** 2 / (2 * pieces.cone.material.friction * gravity)
    expect(upright(world.get(id)!)).toBeGreaterThan(0.99)
    expect(travel).toBeGreaterThan(0.93 * expected)
    expect(travel).toBeLessThan(1.05 * expected)
    world.free()
  }
})
