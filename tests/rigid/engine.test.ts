import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Euler, Quaternion } from 'three'
import { RigidWorld, Track, type Vec3 } from '../../shared/physics/rigid'
import { cos, sin } from '../../shared/physics/rigid/math'
import { solveLinks } from '../../shared/robot'
import { FIELD_CENTER_X, FIELD_CENTER_Z, FIELD_MIN_Z, GRID } from '../../src/2023/fieldLayout'
import { carbon, chargedUp, nodeRegion, posts, seated, tray } from '../../src/2023/pieces'
import { strokeFor } from '../../src/2023/pieces/play'
import { field, inside, load, open, play, speed } from './setup'
import { expectPose } from '../posed'

test('our trigonometry agrees with the built in functions', () => {
  for (let i = -4000; i <= 4000; i++) {
    const x = i * 0.0317
    expect(Math.abs(sin(x) - Math.sin(x))).toBeLessThan(4e-16)
    expect(Math.abs(cos(x) - Math.cos(x))).toBeLessThan(4e-16)
  }
})

test('the mechanism puts links where the shared robot description does', () => {
  const world = field()
  const robot = world.addRobot(carbon, { x: 2, z: 3, yaw: 0.7 }, 'high cone')
  const links = solveLinks(carbon, robot.joints)
  for (const id of ['base', 'shoulder', 'elbow', 'wrist']) {
    const { x, y, z } = links.get(id)!.position
    const c = Math.cos(0.7),
      s = Math.sin(0.7)
    const at = robot.link(id).position
    expect(at[0]).toBeCloseTo(2 + c * x - s * z, 9)
    expect(at[1]).toBeCloseTo(y, 9)
    expect(at[2]).toBeCloseTo(3 + s * x + c * z, 9)
  }
  world.free()
})

test('a tilted chassis turns the way the terrain and the renderer do', () => {
  const [yaw, pitch, roll] = [0.7, 0.2, -0.13]
  const world = field()
  const robot = world.addRobot(carbon, { x: 2, z: 3, yaw, y: 0.1, pitch, roll }, 'stow')
  // The order that terrainPose documents.
  const q = new Quaternion().setFromEuler(new Euler(roll, -yaw, pitch, 'YZX'))
  robot.link('base').rotation.forEach((v, i) => expect(v).toBeCloseTo(q.toArray()[i], 9))
  world.free()
})

test('only one file knows which solver is underneath', () => {
  const folder = join(import.meta.dir, '../../shared/physics/rigid')
  const users = readdirSync(folder).filter((name) =>
    readFileSync(join(folder, name), 'utf8').includes('@dimforge'),
  )
  expect(users).toEqual(['rapier.ts'])
})

test('joints respect their limits on the way and stop on the pose', () => {
  const world = field()
  const robot = world.addRobot(carbon, { x: open[0], z: open[2], yaw: 0 }, 'stow')
  robot.aim('high cone')
  let last = robot.joints,
    rates = [0, 0, 0]
  while (!robot.arrived && world.time < 4) {
    world.step()
    const now = robot.joints
    now.forEach((q, i) => {
      const rate = (q - last[i]) * world.rate
      expect(Math.abs(rate)).toBeLessThan(carbon.joints[i].rate * 1.001)
      expect(Math.abs(rate - rates[i])).toBeLessThan(carbon.joints[i].acceleration / 120 + 0.02)
      rates[i] = rate
    })
    last = now
  }
  expectPose(robot, carbon.poses['high cone'])
  expect(world.time).toBeLessThan(2)
  world.free()
})

test('a falling pile only ever loses energy, then goes to sleep', () => {
  const world = field()
  for (let i = 0; i < 24; i++)
    world.add(i % 2 ? 'cube' : 'cone', {
      position: [open[0] + (i % 3) * 0.15, 0.4 + i * 0.35, open[2] + (i % 2) * 0.1],
      spin: [i % 5, 1, 2],
    })
  const start = world.energy()
  let last = start,
    gained = 0
  play(world, 12, () => {
    const now = world.energy()
    gained += Math.max(0, now - last)
    last = now
  })
  expect(gained).toBeLessThan(start * 1e-4)
  expect(world.pieces.filter((p) => !p.asleep)).toEqual([])
  // A sleeping piece keeps its vectors, so nothing needs sending again.
  const before = world.pieces.map((p) => p.position)
  play(world, 1)
  world.pieces.forEach((p, i) => expect(p.position).toBe(before[i]))
  world.free()
})

test('a full grid of scored pieces sleeps and stays scored', () => {
  const world = field()
  for (let id = 0; id < 27; id++) {
    const region = chargedUp.regions!.find((r) => r.id === nodeRegion('blue', id))!
    const cube = id % 3 === 1
    const [x, y, z] = region.volume.at!
    const height = id >= 18 ? (cube ? 0.13 : 0.01) : cube ? y : y - 0.09
    world.add(cube ? 'cube' : 'cone', { position: [x, height, z] })
  }
  play(world, 5)
  expect(world.pieces.filter((p) => !p.asleep).length).toBe(0)
  for (let id = 0; id < 27; id++)
    expect(world.settled(nodeRegion('blue', id)), `node ${id}`).toEqual([id + 1])
  world.free()
})

test('nothing gets through a wall, rail or shelf at match speeds', () => {
  const world = field()
  for (let k = 0; k < 160; k++) {
    const pace = [5, 9, 13, 16][k % 4]
    const angle = k * 0.7
    const from: Vec3 = [
      [FIELD_CENTER_X, 0.2, -11][k % 3],
      [0.2, 0.7, 1.1][k % 3],
      [0.5, 3.6, 1][(k >> 2) % 3],
    ]
    const id = world.add(k % 2 ? 'cube' : 'cone', {
      position: from,
      velocity: [pace * Math.cos(angle), 1, pace * Math.sin(angle)],
      spin: [k % 7, 3, 5 - (k % 9)],
    })
    let within = true
    play(world, 1, () => {
      const at = world.get(id)!.position
      // Leaving the field is allowed over the top of a rail or a wall.
      if (within && !inside(at, 0.06)) {
        const end = Math.abs(at[0] - FIELD_CENTER_X) > 8.27
        expect(at[1], `${k} at ${at}`).toBeGreaterThan(end ? 1.9 : 0.45)
        within = false
      }
      expect(at[1]).toBeGreaterThan(-0.02)
      expect(speed(world.get(id)!.velocity)).toBeLessThan(pace + 6)
    })
    world.remove(id)
  }
  // Straight down onto the thin edge of the field's shelves.
  for (const [x, z, top] of [
    [GRID + 1, 0, 0.8263],
    [GRID + 0.55, 0, 0.5223],
    [FIELD_CENTER_X - tray.x, FIELD_CENTER_Z + tray.z[0], tray.top],
  ] as const) {
    const id = world.add('cube', { position: [x, 2, z], velocity: [0, -14, 0] })
    play(world, 0.25, () => expect(world.get(id)!.position[1]).toBeGreaterThan(top + 0.1))
    world.remove(id)
  }
  world.free()
})

test('a piece pinned against the rail stays in the field and is not fired out', () => {
  for (const piece of ['cube', 'cone'])
    for (const pace of [1, 4.5]) {
      const world = field()
      const id = world.add(piece, {
        position: [-6, piece === 'cube' ? 0.121 : 0, FIELD_MIN_Z + 0.14],
      })
      const against = FIELD_MIN_Z + 0.451
      const robot = world.addRobot(carbon, { x: -6, z: 0, yaw: 0 }, 'stow')
      let z = 0,
        fastest = 0
      const watch = () => {
        const p = world.get(id)!
        fastest = Math.max(fastest, speed(p.velocity))
        expect(p.position[2]).toBeGreaterThan(FIELD_MIN_Z - 0.02)
      }
      for (let i = 0; i < 480; i++) {
        z = Math.max(against, z - pace / 120)
        robot.drive({ x: -6, z, yaw: 0 })
        world.step()
        watch()
      }
      // Drive off again. The piece must not spring out of the gap.
      for (let i = 0; i < 360; i++) {
        z += 1 / 120
        robot.drive({ x: -6, z, yaw: 0 })
        world.step()
        watch()
      }
      expect(fastest).toBeLessThan(1.8 * pace + 0.5)
      expect(world.get(id)!.position[1]).toBeLessThan(0.7)
      world.free()
    }
})

test('a copy looks ahead without touching the live world', () => {
  const world = field()
  const robot = world.addRobot(carbon, { x: open[0], z: open[2], yaw: 0 }, 'mid cube')
  const id = load(world, robot, 'cube')
  world.add('cone', { position: [open[0] + 1.6, 0.6, open[2]], spin: [3, 0, 1] })
  play(world, 0.1)
  const before = world.hash()
  const ahead = world.fork()
  expect(ahead.hash()).toBe(before)
  ahead.robots[0].eject()
  play(ahead, 1)
  expect(ahead.get(id)!.holder).toBeUndefined()
  expect(ahead.get(id)!.position[1]).toBeLessThan(0.3)
  ahead.free()
  expect(world.hash()).toBe(before)
  expect(world.get(id)!.holder).toBe(robot.id)
  // Left alone, a copy goes exactly where the original does.
  const twin = world.fork()
  play(twin, 1.5)
  play(world, 1.5)
  expect(twin.hash()).toBe(world.hash())
  twin.free()
  world.free()
})

test('the caller’s tick does not change the outcome', () => {
  const results = [1 / 120, 1 / 60, 1 / 50, 1 / 30].map((tick) => {
    const world = field()
    const robot = world.addRobot(carbon, { x: open[0], z: open[2], yaw: 0 }, 'mid cone')
    load(world, robot, 'cone')
    world.add('cube', { position: [open[0] + 1.4, 0.8, open[2]], velocity: [0, 0, 1] })
    robot.eject(0.7)
    robot.aim('stow')
    const start = world.time
    while (world.time - start < 2 - 1e-9) world.advance(tick)
    const hash = world.hash()
    world.free()
    return hash
  })
  expect(new Set(results).size).toBe(1)
})

test('a chassis reaches its target at the end of a longer tick, at one speed', () => {
  const world = field()
  const robot = world.addRobot(carbon, { x: -3, z: 2, yaw: 0 }, 'stow')
  robot.drive({ x: -2.9, z: 2, yaw: 0.2 })
  const seen: number[] = []
  const step = world.step.bind(world)
  world.step = () => {
    step()
    seen.push(robot.chassis.x)
  }
  world.advance(1 / 30)
  expect(seen.length).toBe(4)
  seen.forEach((x, i) => expect(x).toBeCloseTo(-3 + 0.025 * (i + 1), 9))
  expect(robot.chassis).toMatchObject({ x: -2.9, yaw: 0.2 })
  world.free()
})

test('a region waits for a piece to rest, alone if asked', () => {
  const world = field()
  const lane = 0.5588
  const node = nodeRegion('blue', 5)
  const id = world.add('cone', { position: [GRID + posts[0].x, seated.high + 0.2, lane] })
  let since = Infinity
  play(world, 2, () => {
    const p = world.get(id)!
    if (speed(p.velocity) > 0.05) since = Infinity
    else since = Math.min(since, world.time)
    if (world.settled(node).length) expect(world.time - since).toBeGreaterThan(0.2)
  })
  expect(world.settled(node)).toEqual([id])
  world.remove(id)
  expect(world.settled(node)).toEqual([])
  expect(world.get(id)).toBeUndefined()
  world.free()
})

test('a track plays back what happened, and can be cut and continued', () => {
  const world = field()
  const track = new Track()
  const robot = world.addRobot(carbon, { x: open[0], z: open[2], yaw: 0 }, 'mid cube')
  const id = load(world, robot, 'cube')
  const still = world.add('cone', { position: [open[0], 0, open[2] - 1.5] })
  track.record(world)
  const truth: { time: number; at: Vec3; hand: Vec3 }[] = []
  const go = (seconds: number) =>
    play(world, seconds, () => {
      track.record(world)
      truth.push({
        time: world.time,
        at: world.get(id)!.position,
        hand: robot.link('wrist').position,
      })
    })
  go(0.5)
  robot.eject()
  robot.aim('stow')
  const released = world.time
  go(1.5)
  world.remove(still)
  const gone = world.time
  go(0.5)
  const near = (a: Vec3, b: Vec3) =>
    a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(1e-5))
  for (const { time, at, hand } of truth) {
    const { pieces, robots } = track.sample(time)
    near(pieces.find((p) => p.id === id)!.position, at)
    near(robots[0].links.wrist.position, hand)
    expect(pieces.some((p) => p.id === still)).toBe(time < gone - 1e-9)
  }
  expect(track.sample(released - 0.1).pieces[0].holder).toBe(0)
  expect(track.sample(released + 0.1).pieces[0].holder).toBeUndefined()
  // Between two samples the pose lies between them.
  const [a, b] = [truth[80], truth[81]]
  const mid = track.sample((a.time + b.time) / 2).pieces.find((p) => p.id === id)!
  near(mid.position, a.at.map((v, i) => (v + b.at[i]) / 2) as unknown as Vec3)
  track.cut(released)
  expect(track.end).toBe(released)
  expect(track.sample(released + 1).pieces.some((p) => p.id === still)).toBeTrue()
  near(track.sample(99).pieces.find((p) => p.id === id)!.position, truth[59].at)
  world.free()
})

test('knocks say what was hit, how hard, and when it started', () => {
  const world = field()
  const id = world.add('cube', { position: [open[0], 1.2, FIELD_CENTER_Z + 1] })
  const seen: number[] = []
  play(world, 0.8, () => {
    for (const k of world.knocks)
      if (k.fresh) {
        expect(k.piece).toBe(id)
        expect(k.other).toEqual({ type: 'fixture', id: 'carpet' })
        seen.push(k.impulse)
      }
  })
  // One landing from 1.08 m at about 4.3 m/s, with a bounce.
  expect(seen[0]).toBeGreaterThan(0.071 * 4)
  expect(seen[0]).toBeLessThan(0.071 * 4.6 * 1.6)
  world.free()
})

test('mistakes in the data are named', () => {
  const world = field()
  expect(() => world.add('disc')).toThrow('Unknown piece disc')
  expect(() => world.addRobot(carbon, { x: 0, z: 0, yaw: 0 }, 'wave')).toThrow('no pose wave')
  expect(() => world.feed('moon')).toThrow('Unknown feeder moon')
  expect(() => new RigidWorld({ ...chargedUp, surfaces: {} })).toThrow('Unknown surface')
  for (let i = 0; i < 6; i++) world.addRobot(carbon, { x: -8 + 1.2 * i, z: 2.2, yaw: 0 }, 'stow')
  expect(() => world.addRobot(carbon, { x: 0, z: 0, yaw: 0 }, 'stow')).toThrow('6 robots')
  world.free()
})

test('a track survives the trip to a worker and reads the same there', () => {
  const world = field()
  const track = new Track()
  const robot = world.addRobot(carbon, { x: open[0] - 1, z: open[2], yaw: 0 }, 'stow')
  const id = world.add('cube', { position: [open[0], 1, open[2]], spin: [2, 0, 5] })
  const cone = world.add('cone', { position: [open[0] + 1, 0, open[2]] })
  play(world, 1, (i) => {
    robot.drive({ x: open[0] - 1 + i / 200, z: open[2], yaw: 0 })
    if (i === 60) world.remove(cone)
    track.record(world)
  })
  const copy = Track.from(structuredClone(track.pack()))
  expect(copy.end).toBe(track.end)
  for (const t of [0, 0.123, 0.5, 0.77, track.end]) {
    expect(copy.sample(t)).toEqual(track.sample(t))
    expect(copy.piece(id, t)).toEqual(track.sample(t).pieces.find((p) => p.id === id)!)
  }
  expect(copy.piece(cone, 0.2)).toBeDefined()
  expect(copy.piece(cone, 0.9)).toBeUndefined()
  // Both can carry on recording.
  world.step()
  track.record(world)
  copy.record(world)
  expect(copy.sample(world.time)).toEqual(track.sample(world.time))
  world.free()
})

test('a robot put somewhere else does not sweep the pieces in between', () => {
  const run = (place: boolean) => {
    const world = field()
    const id = world.add('cone', { position: [open[0], 0, open[2]] })
    const robot = world.addRobot(carbon, { x: open[0] - 2, z: open[2], yaw: 0 }, 'stow')
    play(world, 0.5)
    const there = { x: open[0] + 2, z: open[2], yaw: 1 }
    if (place) world.swapRobot(robot.id, carbon, 'stow', there)
    else
      for (let i = 1; i <= 60; i++)
        (robot.drive({ ...there, x: open[0] - 2 + i / 15 }), world.step())
    play(world, 0.5)
    const { chassis } = world.robots[0]
    const moved = Math.hypot(
      world.get(id)!.position[0] - open[0],
      world.get(id)!.position[2] - open[2],
    )
    world.free()
    return { x: chassis.x, moved }
  }
  expect(run(true).x).toBe(open[0] + 2)
  expect(run(true).moved).toBeLessThan(0.001)
  expect(run(false).moved).toBeGreaterThan(0.5)
})

test('a cube that gave way under the hand is solid again once the hand is gone', () => {
  const world = field()
  const [x, , z] = open
  const robot = world.addRobot(carbon, { x, z, yaw: 0 }, 'stow')
  // Half under the side of the hand, where the wheels cannot take it.
  const id = world.add('cube', { position: [x + 0.85, 0.121, z + 0.3] })
  play(world, 0.5)
  const down = [...carbon.poses['floor cube']]
  down[0] -= 0.08
  robot.aim(down)
  for (let i = 0; i < 240; i++) world.step()
  robot.aim('stow')
  for (let i = 0; i < 240; i++) world.step()
  // It dozed off while the hand was still inside it.
  const before = world.get(id)!.position
  expect(world.get(id)!.asleep).toBe(true)
  for (let i = 1; i <= 120; i++) {
    robot.drive({ x: x + i / 60, z, yaw: 0 })
    world.step()
  }
  expect(world.get(id)!.position[0]).toBeGreaterThan(before[0] + 0.8)
  world.free()
})

test('the load on each wheel tells a bite from a piece that only rests against them', () => {
  // Seconds that three wheels or more were pressed at once on the way in.
  const lower = (running: boolean) => {
    const world = field()
    const [x, , z] = open
    const down = carbon.poses['floor cube']
    const robot = world.addRobot(carbon, { x, z, yaw: 0 }, [down[0] + 0.25, down[1], down[2]])
    const id = world.add('cube', { position: [x + 0.85, 0.121, z] })
    if (running) robot.intake(strokeFor(robot.spec, 'cube'))
    play(world, 0.5)
    expect(robot.gripping).toEqual([])
    robot.aim(down)
    let bite = 0,
      touch = 0
    while (!robot.held.length && world.time < 3) {
      world.step()
      const [grip] = robot.gripping
      if (!grip) continue
      expect(grip.piece).toBe(id)
      expect(grip.rollers).toHaveLength(4)
      // The lower front pair meets the vinyl first either way.
      if (!touch) expect(grip.rollers.indexOf(Math.max(...grip.rollers))).toBe(1)
      touch += world.dt
      if (grip.rollers.filter((load) => load > 4).length > 2) bite += world.dt
    }
    world.free()
    return { touch, bite }
  }
  const idle = lower(false)
  expect(idle.touch).toBeGreaterThan(0.05)
  expect(idle.bite).toBeLessThan(0.02)
  expect(lower(true).bite).toBeGreaterThan(0.05)
})
