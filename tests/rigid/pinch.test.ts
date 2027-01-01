import { expect, test } from 'bun:test'
import { emptyField, loadPhysics, RigidWorld, type PieceSpec } from '../../shared/physics/rigid'
import type { RobotSpec, Roller } from '../../shared/robot'

await loadPhysics()

test('a bumper that yielded in a pinch stops supporting the wheel on the very next step', () => {
  const radius = 0.1,
    stiffness = 1500,
    firm = 0.008
  const ball: PieceSpec = {
    body: [{ shape: { type: 'ball', radius } }],
    mass: 0.2,
    inertia: [0.0008, 0.0008, 0.0008],
    material: { friction: 0, restitution: 0 },
    skin: { stiffness, firm },
  }
  const bumper: RobotSpec = {
    id: 'bumper',
    team: 0,
    name: 'Bumper',
    credit: { url: '', terms: '' },
    half: 0.3,
    mass: 50,
    joints: [],
    colliders: [],
    rollers: [],
    pockets: [],
    poses: { stow: [] },
    handles: {},
  }
  const wheel: Roller = {
    id: 'wheel',
    link: 'base',
    at: [0.45, radius, 0],
    axis: [0, 0, 1],
    wheels: [0],
    radius: 0.05,
    width: 0.02,
    stiffness,
    friction: 0,
    inward: 1,
    speed: 1,
  }
  const at = (x: number) => ({ x, z: 0, yaw: 0 })
  const world = new RigidWorld({ ...emptyField, pieces: { ball } })
  const id = world.add('ball', { position: [0, radius, 0] })
  // Both start tangent. Push 6 cm into the unpowered wheel at 1.2 m/s.
  const left = -wheel.at[0] - wheel.radius - radius
  const right = bumper.half + radius
  const hand = world.addRobot({ ...bumper, id: 'hand', rollers: [wheel] }, at(left), 'stow')
  const pusher = world.addRobot(bumper, at(right), 'stow')
  pusher.drive(at(right - 0.06))
  world.advance(0.05)
  const free = world.fork()
  try {
    const contact = world
      .contacts(id)
      .find((c) => c.other.type === 'robot' && c.other.id === pusher.id)
    expect(contact?.depth).toBeGreaterThan(2 * firm)
    // The centre tread sees the largest dent. Integrate the spring law for
    // two equal springs in series to bound the work it can return.
    const d = -world.get(id)!.position[0]
    const stored = (stiffness / 2) * d ** 2 * (0.5 + 0.25 * (d / firm) ** 2)
    const before = world.energy()
    // Moving the bumper away entirely must give the same release as yielding.
    free.swapRobot(pusher.id, bumper, 'stow', at(3))
    free.step()
    world.step()
    expect(world.get(id)!.velocity[0]).toBeGreaterThan(0)
    expect(world.energy() - before).toBeLessThanOrEqual(stored)
    expect(world.get(id)!.velocity).toEqual(free.get(id)!.velocity)
    expect(hand.gripping).toEqual(free.robots[hand.id].gripping)
  } finally {
    free.free()
    world.free()
  }
})
