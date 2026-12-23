import { expect, test } from 'bun:test'
import { RigidWorld, type Vec3 } from '../../shared/physics/rigid'
import { checkRobot } from '../../shared/robot'
import { FIELD_CENTER_X, FIELD_CENTER_Z, GRID, LOW_X, LOW_Z } from '../../src/2023/fieldLayout'
import {
  carbon,
  chargedUp,
  nodeRegion,
  posts,
  seated,
  slide,
  staging,
  stationPoses,
  tray,
} from '../../src/2023/pieces'
import { ik, RAD } from '../../src/2023/kinematics'
import { stationProfile } from '../../src/2023/terrain'
import { dock, field, inside, load, open, play, speed, upright } from './setup'
import { bare } from './trials'

const reach = (x: number, y: number, pitch: number) =>
  ik(x, y, pitch, -1, 'cone')!
    .slice(0, 3)
    .map((v) => v * RAD)
const lane = (id: number) => (id % 9) * 0.5588 - 4 * 0.5588

test("Carbon's description holds together", () => {
  expect(checkRobot(carbon)).toEqual([])
})

test('a robot drives through a standing cone and shoves what lies behind it', () => {
  const [x, , z] = open
  const run = (pace: number, side = 0) => {
    const world = field()
    const cones = [0, 1.1].map((d) => world.add('cone', { position: [x + d, 0, z + side] }))
    const cube = world.add('cube', { position: [x + 0.7, 0.121, z + side] })
    const robot = world.addRobot(bare, { x: x - 1.5, z, yaw: 0 }, 'stow')
    let at = x - 1.5,
      lowest = 1
    const hits: number[] = []
    play(world, 1.9 / pace + 4, () => {
      at = Math.min(x + 0.4, at + pace / 120)
      robot.drive({ x: at, z, yaw: 0 })
      lowest = Math.min(lowest, ...cones.map((id) => upright(world.get(id)!)))
      for (const k of world.knocks)
        if (k.fresh && k.other.type === 'robot' && k.piece === cones[0]) hits.push(k.impulse)
    })
    const moved = [...cones, cube].map((id, i) => world.get(id)!.position[0] - x - [0, 1.1, 0.7][i])
    const calm = world.pieces.every((p) => p.asleep)
    world.free()
    return { moved, lowest, calm, hit: Math.max(...hits) }
  }
  const slow = run(0.5),
    fast = run(4.5)
  // A nudge slides the cone along on its base, into the others.
  expect(slow.lowest).toBeGreaterThan(0.95)
  for (const m of slow.moved) expect(m).toBeGreaterThan(0.05)
  // A hit at speed throws them further, can put one on its side, and all settle.
  const tipped = [fast, run(4.5, 0.2), run(5), run(5, 0.3)].map((r) => r.lowest)
  expect(Math.min(...tipped)).toBeLessThan(0.4)
  fast.moved.forEach((m, i) => expect(m).toBeGreaterThan(slow.moved[i]))
  expect(slow.calm && fast.calm).toBeTrue()
  // The blow is close to the momentum the cone picks up.
  expect(fast.hit).toBeGreaterThan(0.653 * 4.5 * 0.6)
  expect(fast.hit).toBeLessThan(0.653 * 4.5 * 1.8)
})

function fallen(world: RigidWorld, x: number, z: number) {
  const a = (Math.PI / 2 + 0.25) / 2
  const id = world.add('cone', {
    position: [x, 0.108, z],
    rotation: [0, 0, Math.sin(a), Math.cos(a)],
  })
  play(world, 1)
  return id
}
test('a fallen cone goes in point first if the hand can get down to it', () => {
  const world = field()
  const [x, , z] = open
  const id = fallen(world, x + 1.4, z)
  const robot = world.addRobot(bare, { x: x - 0.3, z, yaw: 0 }, 'fallen cone')
  robot.intake()
  let at = x - 0.3
  play(world, 1.6, () => {
    at = Math.min(x + 0.4, at + 1 / 120)
    robot.drive({ x: at, z, yaw: 0 })
  })
  expect(robot.held[0]?.id).toBe(id)
  // Straight up first. Swinging the arm would drag the base over the carpet.
  play(world, 1.2, (i) => robot.follow(reach(1.05, 0.08 + 0.62 * Math.min(1, i / 90), -3)))
  expect(robot.held[0]?.id).toBe(id)
  expect(world.get(id)!.position[1]).toBeGreaterThan(0.6)
  world.free()
})

test('a fallen cone lying base first is only pushed along', () => {
  const world = field()
  const [x, , z] = open
  const a = -(Math.PI / 2 + 0.25) / 2
  const id = world.add('cone', {
    position: [x + 1.1, 0.108, z],
    rotation: [0, 0, Math.sin(a), Math.cos(a)],
  })
  play(world, 1)
  const start = world.get(id)!.position[0]
  const robot = world.addRobot(bare, { x: x - 0.4, z, yaw: 0 }, 'fallen cone')
  robot.intake()
  let at = x - 0.4
  play(world, 1.8, () => {
    at = Math.min(x + 0.7, at + 1 / 120)
    robot.drive({ x: at, z, yaw: 0 })
  })
  expect(robot.held).toEqual([])
  expect(world.get(id)!.position[0]).toBeGreaterThan(start + 0.2)
  expect(world.get(id)!.position[1]).toBeLessThan(0.25)
  world.free()
})

test('a cone slides down the chute into the wheels, or drops to the carpet', () => {
  for (const waiting of [true, false]) {
    const world = field()
    const robot = waiting
      ? world.addRobot(bare, { x: LOW_X, z: LOW_Z - 0.94, yaw: Math.PI / 2 }, 'chute')
      : undefined
    robot?.intake('cone')
    const id = world.feed('blue chute')!
    expect(world.feed('blue chute')).toBeUndefined()
    play(world, 0.1)
    const start = world.get(id)!.position
    play(world, 0.5)
    // The player keeps hold of it until the gate opens.
    expect(world.get(id)!.position).toEqual(start)
    expect(world.waiting('blue chute')).toBe(id)
    world.open('blue chute')
    play(world, 2.5)
    const end = world.get(id)!
    if (robot) expect(robot.held[0]?.id).toBe(id)
    else {
      expect(end.asleep).toBeTrue()
      expect(end.position[1]).toBeLessThan(0.12)
      expect(inside(end.position)).toBeTrue()
    }
    world.free()
  }
})

test('both substation trays hold a piece within reach of a robot', () => {
  const world = field()
  const cone = world.feed('blue shelf 1 cone')!,
    cube = world.feed('blue shelf 2 cube')!
  play(world, 1)
  expect(world.get(cone)!.position[1]).toBeCloseTo(tray.top, 2)
  expect(world.get(cube)!.position[1]).toBeCloseTo(tray.top + 0.121, 2)
  const [x, , z] = world.get(cone)!.position
  // Straight down over the point.
  const height = (i: number) => 1.2 - 0.156 * Math.min(1, i / 60)
  const over = reach(1.095, height(0), -90)
  const robot = world.addRobot(bare, { x: x + 1.095, z, yaw: Math.PI }, over)
  robot.intake()
  play(world, 1, (i) => robot.follow(reach(1.095, height(i), -90)))
  expect(robot.held[0]?.id).toBe(cone)
  world.free()
})

test('a cone let go over a post seats, hangs or falls by where it is released', () => {
  const post = posts[0]
  const drop = (off: number, side = 0, velocity: Vec3 = [0, 0, 0]) => {
    const world = field()
    const id = world.add('cone', {
      position: [GRID + post.x + off, seated.high + 0.32, lane(5) + side],
      velocity,
    })
    play(world, 3)
    const end = { ...world.get(id)! }
    const scored = world.settled(nodeRegion('blue', 5)).includes(id)
    world.free()
    return { ...end, scored }
  }
  for (const off of [0, 0.03, -0.05]) {
    const cone = drop(off, -off / 2)
    expect(cone.scored).toBeTrue()
    expect(cone.position[1]).toBeCloseTo(seated.high, 2)
    expect(upright(cone)).toBeGreaterThan(0.98)
  }
  // Half off, the rim lands on the cap and the cone tips over beside it.
  const caught = drop(0.1)
  expect(caught.scored).toBeFalse()
  expect(upright(caught)).toBeLessThan(0.9)
  // Thrown past the post, it ends up on the ramp or the carpet.
  const past = drop(0, 0.16, [0, 0, 1])
  expect(past.scored).toBeFalse()
  expect(past.position[1]).toBeLessThan(0.7)
})

test('a cube settles on its shelf, catches the lip, or rolls back out', () => {
  const throwAt = (x: number, y: number, velocity: Vec3) => {
    const world = field()
    const id = world.add('cube', { position: [GRID + x, y, lane(4)], velocity, spin: [0, 0, -2] })
    play(world, 4)
    const rows = [4, 13, 22].filter((n) => world.settled(nodeRegion('blue', n)).includes(id))
    const end = world.get(id)!.position
    world.free()
    return { rows, end }
  }
  expect(throwAt(1, 1.1, [0, 0, 0]).rows).toEqual([4])
  expect(throwAt(0.55, 0.8, [0, 0, 0]).rows).toEqual([13])
  // Short of the high shelf, the lip turns it back down to the middle one.
  expect(throwAt(0.68, 1.02, [0.3, 0, 0]).rows).toEqual([13])
  // Too low, it bounces off the front of the shelf and stays out of the lane.
  const out = throwAt(-0.3, 0.45, [4, 0, 0])
  expect(out.rows).toEqual([])
  expect(out.end[0]).toBeLessThan(GRID + 0.3)
})

test('Carbon carries pieces to every row of the grid', () => {
  for (const [piece, id] of [
    ['cone', 5],
    ['cone', 14],
    ['cone', 23],
    ['cube', 4],
    ['cube', 13],
    ['cube', 22],
  ] as const) {
    const world = field()
    const row = ['high', 'mid', 'low'][Math.floor(id / 9)]
    const name = `${row} ${piece}`
    const stop = dock(0).x - (carbon.standoff?.[name] ?? 0)
    const robot = world.addRobot(bare, { ...dock(lane(id)), x: stop - 0.8 }, 'stow')
    const held = load(world, robot, piece)
    let { x } = robot.chassis
    robot.aim(name)
    play(world, 1.4, () => {
      x = Math.min(stop, x + 1 / 120)
      robot.drive({ ...dock(lane(id)), x })
    })
    expect(robot.held[0]?.id).toBe(held)
    robot.eject(0.6)
    play(world, 2)
    // Nothing counts while the hand is still on it. Back away, then look.
    robot.aim('stow')
    play(world, 1, () => {
      x -= 0.8 / 120
      robot.drive({ ...dock(lane(id)), x })
    })
    expect(world.settled(nodeRegion('blue', id)), `${piece} in ${row}`).toEqual([held])
    world.free()
  }
})

test('a scored piece can be knocked off, and its node opens again', () => {
  const world = field()
  const id = world.add('cone', { position: [GRID + posts[0].x, seated.high + 0.2, lane(5)] })
  play(world, 2)
  expect(world.settled(nodeRegion('blue', 5))).toEqual([id])
  expect(world.get(id)!.asleep).toBeTrue()
  // Bring a hand up under its flange, wheels pushing out, and back away.
  const under = 0.491 + 0.95 + 0.106
  const robot = world.addRobot(bare, dock(lane(5)), reach(under, 0.76, 0))
  robot.eject()
  robot.aim(reach(under, 1.32, 0))
  play(world, 1.2)
  expect(world.get(id)!.asleep).toBeFalse()
  let { x } = robot.chassis
  play(world, 2.5, () => {
    x = Math.max(-0.5, x - 1 / 120)
    robot.drive({ ...dock(lane(5)), x })
  })
  expect(world.settled(nodeRegion('blue', 5))).toEqual([])
  const [px, py] = world.get(id)!.position
  expect(Math.hypot(px - GRID - posts[0].x, py - seated.high)).toBeGreaterThan(0.15)
  world.free()
})

test('pieces ride a charge station as it tips', () => {
  const world = field()
  const [deck] = stationPoses('blue', 0)
  const [cx, , cz] = deck.pose.position
  const id = world.add('cube', { position: [cx + 0.3, deck.pose.position[1] + 0.13, cz] })
  play(world, 1)
  const level = world.get(id)!.position
  expect(level[1]).toBeCloseTo(deck.pose.position[1] + 0.121, 2)
  const tilt = 0.12
  play(world, 1.5, (i) => {
    const now = tilt * Math.min(1, i / 90)
    for (const { id: part, pose } of stationPoses('blue', now)) world.move(part, pose)
  })
  const p = stationProfile(tilt)
  expect(world.get(id)!.position[1] - level[1]).toBeGreaterThan(
    0.6 * 0.3 * Math.sin(tilt) + p.y - deck.pose.position[1],
  )
  expect(speed(world.get(id)!.velocity)).toBeLessThan(0.05)
  world.free()
})

test('red gets the mirror image of blue', () => {
  const world = new RigidWorld(chargedUp)
  const [blue, red] = (['blue', 'red'] as const).map((side) => staging(side)[1])
  expect(blue[0] + red[0]).toBeCloseTo(2 * FIELD_CENTER_X, 9)
  const mirror = (x: number) => 2 * FIELD_CENTER_X - x
  const y = seated.high + 0.25
  const ids = [
    world.add('cone', { position: [GRID + posts[0].x, y, lane(5)] }),
    world.add('cone', { position: [mirror(GRID + posts[0].x), y, lane(5)] }),
  ]
  play(world, 2)
  expect(world.settled(nodeRegion('blue', 5))).toEqual([ids[0]])
  expect(world.settled(nodeRegion('red', 5))).toEqual([ids[1]])
  const slidden = (['blue chute', 'red chute'] as const).map((id) => {
    const piece = world.feed(id)!
    world.open(id)
    return piece
  })
  play(world, 0.4)
  const [a, b] = slidden.map((id) => world.get(id)!.position)
  expect(a[0]).toBeCloseTo(mirror(b[0]), 2)
  expect(a[1]).toBeCloseTo(b[1], 2)
  expect(a[1]).toBeGreaterThan(slide.lip)
  expect(Math.abs(a[2] - FIELD_CENTER_Z)).toBeGreaterThan(slide.front)
  world.free()
})
