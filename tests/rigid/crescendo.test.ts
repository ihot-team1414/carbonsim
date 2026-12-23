// Encore's intake and the 2024 field, on nothing but contact.
import { expect, test } from 'bun:test'
import { emptyField, gravity, RigidWorld } from '../../shared/physics/rigid'
import { compose } from '../../shared/physics/rigid/math'
import { checkRobot } from '../../shared/robot'
import { robot2024 as cad } from '../../src/2024/calibration'
import { LENGTH, WIDTH } from '../../src/2024/field'
import { crescendo, pieces, staging } from '../../src/2024/pieces'
import { encore } from '../../src/2024/robots/encore'
import { collect, cycle } from './encoreTrials'
import { play } from './setup'

const weight = pieces.note.mass * gravity

test('Encore is a complete description with its shooter where the CAD has it', () => {
  expect(checkRobot(encore)).toEqual([])
  const world = new RigidWorld({ ...emptyField, pieces })
  const robot = world.addRobot(encore, { x: 0, z: 0, yaw: 0 }, 'stow')
  // The carried Note of the CAD pose, through the shooter's joint.
  const seat = encore.pockets.find((p) => p.link === 'shooter')!
  const at = compose(robot.link('shooter'), { position: seat.at, rotation: seat.rotation! })
  at.position.forEach((v, i) => expect(v).toBeCloseTo(cad.held[i], 4))
  world.free()
})

test('Encore folds a Note off the carpet up into its shooter and drives away with it', () => {
  const short: string[] = []
  for (const pace of [0.6, 1.2, 2.5, 4])
    for (const side of [-0.2, -0.1, -0.03, 0, 0.06, 0.15]) {
      const seen = collect(side, pace)
      const label = `${side} m off centre at ${pace} m/s`
      expect(seen.kept, label).toBeTrue()
      expect(seen.grip, label).toBeGreaterThan(10 * weight)
      expect(seen.bend, label).toBeGreaterThan(0.1)
      // Where the CAD carries it, squeezed into an oval by the channel.
      const off = Math.hypot(seen.seat[0] - cad.held[0], seen.seat[1] - cad.held[1])
      expect(off, label).toBeLessThan(0.08)
      if (off > 0.03) short.push(label)
    }
  // About one in twenty, mostly a wide one, stops a few centimetres short of it.
  expect(short.length, short.join(', ')).toBeLessThan(6)
}, 60_000)

test('the same rollers cannot get a rigid ring into the shooter', () => {
  const { bends: _, ...rest } = pieces.note
  const rigid = {
    ...rest,
    body: [{ shape: { type: 'torus', radius: 0.1524, tube: 0.0254 } as const }],
  }
  for (const side of [-0.15, -0.05, 0, 0.05, 0.15]) {
    const world = new RigidWorld({ ...emptyField, pieces: { note: rigid } })
    const id = world.add('note', { position: [1.1, 0.0254, side] })
    const robot = world.addRobot(encore, { x: 0, z: 0, yaw: 0 }, 'intake')
    robot.intake()
    for (let i = 0; i < 240; i++) {
      robot.drive({ x: Math.min(0.9, i / 120), z: 0, yaw: 0 })
      world.step()
    }
    // It stops in the front rollers, or tips under the channel.
    const { position } = world.get(id)!
    const base = robot.link('base').position
    const off = Math.hypot(position[0] - base[0] - cad.held[0], position[1] - cad.held[1])
    expect(off, `${side} m off centre`).toBeGreaterThan(0.1)
    world.free()
  }
})

test('Encore picks Notes up and shoots them into the Speaker and the Amp', () => {
  for (const goal of ['speaker', 'amp'] as const) {
    const shots = [-0.12, -0.07, -0.03, 0, 0.04, 0.08, 0.13, 0.17].flatMap((side) =>
      [-0.02, 0.02].map((error) => cycle(goal, side, error)),
    )
    const why = shots.map((s) => s.why ?? 'scored').join(', ')
    // Every Note is picked up and carried. A few jam or miss, as on a real field.
    expect(why).not.toContain('never')
    expect(why).not.toContain('dropped')
    expect(shots.filter((s) => s.scored).length, why).toBeGreaterThanOrEqual(12)
    for (const { feed, speed } of shots) {
      if (!feed) continue
      if (goal === 'speaker') {
        // `SHOOTER.feedSeconds` in the game is 0.13 s.
        expect(feed).toBeLessThan(0.45)
        expect(speed).toBeGreaterThan(7)
      } else expect(speed).toBeLessThan(4)
    }
  }
}, 90_000)

test('Notes start flat, and a Source hands one to the carpet', () => {
  const world = new RigidWorld(crescendo)
  const ids = staging.map((position) => world.add('note', { position }))
  play(world, 1.5)
  for (const [i, id] of ids.entries()) {
    expect(world.get(id)!.asleep).toBeTrue()
    world.get(id)!.position.forEach((v, k) => expect(v).toBeCloseTo(staging[i][k], 2))
  }
  for (const side of ['blue', 'red'])
    for (const bay of [1, 2, 3]) {
      const feeder = `${side} source ${bay}`
      const id = world.feed(feeder)!
      play(world, 0.3)
      expect(world.waiting(feeder)).toBe(id)
      world.open(feeder)
      play(world, 3)
      const [x, y, z] = world.get(id)!.position
      expect(y, feeder).toBeLessThan(0.2)
      expect(x > 0 && x < LENGTH && z < WIDTH, feeder).toBeTrue()
      // Out of the chute and onto the field, near its own end.
      expect(side === 'blue' ? x > LENGTH - 4 : x < 4, feeder).toBeTrue()
      world.remove(id)
    }
  world.free()
})

test('nothing gets out of the 2024 field at floor level', () => {
  const world = new RigidWorld(crescendo)
  const ids: number[] = []
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * 2 * Math.PI
    ids.push(
      world.add('note', {
        position: [
          LENGTH / 2 + 2 * Math.cos(a),
          0.04 + 0.06 * (i % 3),
          WIDTH / 2 + 2 * Math.sin(a),
        ],
        velocity: [14 * Math.cos(a), 0, 14 * Math.sin(a)],
      }),
    )
  }
  for (let i = 0; i < 300; i++) world.step()
  for (const id of ids) {
    const [x, y, z] = world.get(id)!.position
    expect(x > 0 && x < LENGTH && z > 0 && z < WIDTH && y > 0, `${x}, ${y}, ${z}`).toBeTrue()
  }
  world.free()
})
