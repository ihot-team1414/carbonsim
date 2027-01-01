import { expect, test } from 'bun:test'
import { stop } from '../shared/physics'
import { emptyField, RigidWorld, Simulation, turn, type Vec3 } from '../shared/physics/rigid'
import { add, compose, dot, identity, relative, rotate } from '../shared/physics/rigid/math'
import design from '../src/2025/design.json'
import { pieces } from '../src/2025/pieces'
import { atoll } from '../src/2025/robots/atoll'
import { expectPose } from './posed'

const inch = 0.0254
const degree = Math.PI / 180
const { arm, reef } = design
const inches = (x: number, y: number, z: number): Vec3 => [x * inch, y * inch, z * inch]
const field = { ...emptyField, pieces: { algae: pieces.algae.spec } }
const home = { x: 0, z: 0, yaw: 0 }
const pocket = atoll.pockets.find((p) => p.piece === 'algae')!

test('the rest supports the ball at the drawing datum until the jaws open', () => {
  const world = new RigidWorld(field)
  try {
    const robot = world.addRobot(atoll, home, 'algae_low')
    // Test the original CAD centre independently of the compressed preload.
    const slot = atoll.pockets.find((p) => p.piece === 'coral' && p.link === 'arm')!
    const at = add(slot.at, inches(0, -arm.algae_centre_outward, arm.algae_centre_from_slot))
    const start = compose(robot.link('arm'), { position: at, rotation: identity })
    const id = world.add('algae', start)
    world.step()
    expect(
      world
        .contacts(id)
        .some(({ other, force }) => other.type === 'robot' && other.link === 'arm' && force > 0),
    ).toBe(true)
    world.advance(2)
    expect(robot.held[0]?.id).toBe(id)
    expect(Math.hypot(...add(world.get(id)!.position, start.position, -1))).toBeLessThan(0.01)
    const open = robot.joints
    open[4] = atoll.joints.find((j) => j.id === 'jawFront')!.max
    robot.aim(open)
    world.advance(0.6)
    expect(robot.held).toHaveLength(0)
    expect(world.get(id)!.position[1]).toBeLessThan(start.position[1] - 0.4)
  } finally {
    world.free()
  }
})

test('the measured Algae preload stays in the hand through carry and lift, then ejects', () => {
  const world = new RigidWorld(field)
  try {
    const robot = world.addRobot(atoll, home, 'algae_low')
    const id = world.add(
      'algae',
      compose(robot.link(pocket.link), {
        position: pocket.at,
        rotation: identity,
      }),
    )
    const ball = world.get(id)!
    const inHand = () => relative(robot.link(pocket.link), ball).position
    world.advance(0.2)
    expect(robot.grips[0]?.limit).toBeGreaterThan(2 * pieces.algae.spec.mass * 9.81)
    for (const pose of ['algae_low', 'algae_high', 'carry_algae', 'net']) {
      robot.aim(pose, true)
      for (let i = 0; i < 1.5 * world.rate; i++) {
        world.step()
        expect(robot.held[0]?.id, pose).toBe(id)
        expect(Math.hypot(...add(inHand(), pocket.at, -1)), pose).toBeLessThan(0.01)
      }
      expectPose(robot, atoll.poses[pose])
    }
    expect(ball.position[1]).toBeGreaterThan(2.3)
    // The rig has driven joints. Let the jaws close behind the departing
    // ball as the springs do, while the powered treads push it up the mouth.
    const close = robot.joints
    close[4] = 0
    robot.eject(1, 'algae out')
    robot.aim(close)
    let exit = 0
    const along = rotate(robot.link('arm').rotation, [0, 0, 1])
    for (let i = 0; i < Math.ceil(0.16 * world.rate); i++) {
      world.step()
      exit = Math.max(exit, dot(along, ball.velocity))
    }
    const reference = design.joints.wheels.algae_out_fps * 12 * inch
    expect(Math.abs(exit - reference)).toBeLessThan(0.05 * reference)

    expect(robot.held).toHaveLength(0)
    expect(robot.gripping).toHaveLength(0)
    expect(inHand()[2] - pocket.at[2]).toBeGreaterThan(0.18)
    expect(ball.velocity[1]).toBeGreaterThan(0)
  } finally {
    world.free()
  }
})

// The two pipes under the ball and the upright behind each, from the reef
// fixture in tools/2025/physics/algae.py. +Z is back toward the robot.
const radius = 0.6575 * inch
const pitch = 35 * degree
const branches = [-1, 1].flatMap((side) => {
  const x = side * reef.branch_y
  const c = Math.cos(pitch),
    s = Math.sin(pitch)
  const along = (d: number) => inches(x, -6.19 * c + d * s, 6.19 * s + d * c)
  const pipe = (at: Vec3, half: number, angle = 0) => ({
    at,
    surface: 'pipe',
    rotation: turn([1, 0, 0], angle),
    shape: { type: 'cylinder' as const, radius, halfHeight: half * inch },
  })
  return [
    pipe(inches(x, 2, -5.93), 10),
    pipe(along(-7.65), 8.35, Math.PI / 2 - pitch),
    { at: along(0.7), surface: 'pipe', shape: { type: 'ball' as const, radius } },
  ]
})

for (const level of ['low', 'high'] as const) {
  test(`Atoll takes a loose ball off the ${level} reef with the rollers and backs away`, () => {
    const [depth, height] = reef.algae_centre[level]
    const at = inches(arm.plane_x, height, depth - reef.face_from_centre - atoll.half / inch)
    const sim = new Simulation({
      ...field,
      walls: { bounds: [-4, 4, -atoll.half, 4] },
      fixtures: [...emptyField.fixtures!, { id: 'reef', parts: branches, at }],
      surfaces: {
        pipe: { friction: 0.35 / pieces.algae.spec.material.friction, restitution: 0.45 },
      },
    })
    try {
      const pose = 'algae_' + level
      const approach = [...atoll.poses[pose]]
      approach[4] = 27 * degree // estimated first bite before the ball spreads the jaws
      const robot = sim.addRobot(atoll, { ...home, z: 5 * inch }, approach)
      const id = sim.world.add('algae', { position: at })
      const drive = (vz: number) => sim.step([{ ...stop, vz }])
      for (let i = 0; i < 0.2 * sim.world.rate; i++) drive(0)
      expect(
        sim.world.contacts(id).some((c) => c.other.type === 'fixture' && c.other.id === 'reef'),
      ).toBe(true)
      expect(robot.gripping).toHaveLength(0)
      robot.intake('algae')
      // Approximate jaw spring deflection from local roller load alone.
      const load = 2 * arm.jaw.press_lb * 4.4482
      for (let i = 0; i < sim.world.rate && (robot.gripping[0]?.force ?? 0) < load; i++) drive(-0.6)
      expect(robot.gripping[0]?.force).toBeGreaterThanOrEqual(load)
      // The loaded ball pushes the sprung jaws apart more slowly than they
      // snap shut during ejection. Use the intake's loaded opening rate.
      robot.aim(pose, true, 0.55)
      // Keep approaching as the geared jaws open. Reversing on the first
      // load spike can leave the ball resting on the branches.
      for (let i = 0; i < sim.world.rate && robot.joints[4] < 39 * degree; i++) drive(-0.6)
      // Let the treads draw it in before backing away.
      for (let i = 0; i < sim.world.rate / 6; i++) drive(0)
      for (let i = 0; i < 1.4 * sim.world.rate; i++) drive(0.3)
      robot.stop()
      expect(robot.held[0]?.id).toBe(id)
      robot.aim('carry_algae', true)
      for (let i = 0; i < sim.world.rate; i++) {
        drive(0)
        expect(robot.held[0]?.id).toBe(id)
      }
      expectPose(robot, atoll.poses.carry_algae)
      const ball = sim.world.get(id)!
      expect(ball.position[2] - at[2]).toBeGreaterThan(0.25)
      robot.aim('processor', true)
      for (let i = 0; i < sim.world.rate; i++) drive(0)
      expect(robot.held[0]?.id).toBe(id)
      expectPose(robot, atoll.poses.processor)
      const from = ball.position
      robot.eject(1, 'algae')
      for (let i = 0; i < sim.world.rate / 2; i++) drive(0)
      expect(robot.held).toHaveLength(0)
      expect(robot.gripping).toHaveLength(0)
      expect(from[2] - ball.position[2]).toBeGreaterThan(0.2)
    } finally {
      sim.free()
    }
  })
}
