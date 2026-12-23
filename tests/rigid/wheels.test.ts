import { expect, test } from 'bun:test'
import { Group, Vector3, type BufferGeometry, type Mesh } from 'three'
import { dents, RigidWorld, type Dent, type PieceSpec, type Vec3 } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { squeeze as drawnSqueeze } from '../../src/2023/intake'
import { CONE_REACH, FEED, HAND } from '../../src/2023/kinematics'
import { carbon, chargedUp, cone, pieces } from '../../src/2023/pieces'
import { cubeSkin, gamePiece } from '../../src/2023/renderer/gamePiece'
import { speed, play } from './setup'
import { bare, hit, loaded, rate, reach, routine, type Piece } from './trials'

const kinds: Piece[] = ['cone', 'cube']
const weight = (piece: Piece) => pieces[piece].mass * 9.80665

// The real robot did these all season. Nothing here has a pocket to lean on.
test('Carbon without pockets does its routine work at least 95 times in 100', () => {
  expect(bare.pockets).toEqual([])
  for (const [name, trial] of Object.entries(routine)) {
    const { rate: good, grips, missed } = rate(trial, 40)
    expect(good, `${name}, missed ${missed}`).toBeGreaterThanOrEqual(0.95)
    // Held with margin, by no more than small brushless motors and rubber give.
    const heaviest = weight(name.includes('cone') ? 'cone' : 'cube')
    for (const { limit } of grips) {
      expect(limit).toBeGreaterThan(4 * heaviest)
      expect(limit).toBeLessThan(200)
    }
  }
}, 120_000)

test('a severe hit can tear out a cone but not a light cube', () => {
  const cone = rate((seed) => hit('cone', seed, 5), 30)
  const cube = rate((seed) => hit('cube', seed, 5), 30)
  expect(cone.rate).toBeGreaterThan(0.1)
  expect(cone.rate).toBeLessThan(0.9)
  expect(cube.rate).toBeGreaterThan(0.9)
}, 60_000)

test('wheels move a piece at a finite speed all the way into the hand', () => {
  for (const piece of kinds) {
    const world = new RigidWorld(chargedUp)
    const cube = piece === 'cube'
    const height = cube ? 0.121 : 0
    const id = world.add(piece, { position: [-2.4, height, 2.2] })
    const at = (y: number) => reach(piece, 1, y, cube ? 3 : -90)
    const top = cube ? 0.24 : 0.38,
      low = cube ? 0.112 : 0.02
    const robot = world.addRobot(bare, { x: -3.4, z: 2.2, yaw: 0 }, at(top))
    robot.intake()
    // `play` checks every step for a jump.
    play(world, 1.2, (i) => robot.follow(at(top + (low - top) * Math.min(1, i / 60))))
    expect(robot.held.map((p) => p.id)).toEqual([id])
    play(world, 0.9, (i) => robot.follow(at(low + 0.6 * Math.min(1, i / 90))))
    expect(world.get(id)!.position[1]).toBeGreaterThan(0.45)
    world.free()
  }
})

test('wheels turning the other way refuse the same piece', () => {
  for (const piece of kinds) {
    const again = new RigidWorld(chargedUp)
    const cube = piece === 'cube'
    const loose = again.add(piece, { position: [-2.4, cube ? 0.121 : 0, 2.2] })
    const at = (y: number) => reach(piece, 1, y, cube ? 3 : -90)
    const backwards = again.addRobot(bare, { x: -3.4, z: 2.2, yaw: 0 }, at(0.38))
    backwards.eject(1, piece)
    play(again, 1.2, (i) => backwards.follow(at(0.38 - 0.3 * Math.min(1, i / 60))))
    play(again, 0.8, (i) => backwards.follow(at(0.08 + 0.5 * Math.min(1, i / 90))))
    expect(backwards.held).toEqual([])
    expect(again.get(loose)!.position[1]).toBeLessThan(0.2)
    again.free()
  }
})

test('reversing the wheels throws the piece out at about tread speed', () => {
  for (const piece of kinds) {
    const { world, robot, id } = loaded(piece, 7, `mid ${piece}`)
    expect(robot.held.length).toBe(1)
    robot.eject()
    let free = 0
    play(world, 0.6, () => {
      if (!free && !robot.gripping.length && world.time > 0.55)
        free = speed(world.get(id)!.velocity)
    })
    const share = Math.abs(carbon.rollers[0].strokes![piece])
    const tread = carbon.rollers[0].speed * share
    expect(world.get(id)!.holder).toBeUndefined()
    expect(free).toBeGreaterThan(0.4 * tread)
    expect(free).toBeLessThan(1.5 * tread + 1)
    world.free()
  }
})

// A block under one shaft, to check forces against a spring worked out by hand.
const bench = (piece: PieceSpec, depth: number, extra: Partial<RobotSpec['rollers'][0]> = {}) => {
  const world = new RigidWorld({
    pieces: { piece },
    fixtures: [
      {
        id: 'bench',
        parts: [{ shape: { type: 'box', half: [2, 0.5, 2] }, at: [0, -0.5, 0] }],
      },
    ],
  })
  world.add('piece', { position: [0, 0.1, 0] })
  const robot = world.addRobot(
    {
      id: 'press',
      team: 0,
      name: 'Press',
      credit: { url: '', terms: '' },
      half: 0.1,
      mass: 1,
      joints: [],
      colliders: [{ link: 'base', at: [0, 2, 0], shape: { type: 'ball', radius: 0.01 } }],
      rollers: [
        {
          id: 'roller',
          link: 'base',
          at: [0, 0.24 - depth, 0],
          axis: [0, 0, 1],
          radius: 0.04,
          wheels: [-0.05, 0, 0.05],
          width: 0.03,
          stiffness: 2000,
          friction: 0.8,
          inward: 1,
          speed: 1,
          ...extra,
        },
      ],
      pockets: [],
      poses: { down: [] },
      handles: {},
    },
    { x: 0, z: 0, yaw: 0 },
    'down',
  )
  return { world, robot }
}
const block = (mass: number, firm: number, friction = 0.6): PieceSpec => ({
  body: [{ shape: { type: 'box', half: [0.1, 0.1, 0.1] } }],
  mass,
  inertia: [mass / 150, mass / 150, mass / 150],
  material: { friction, restitution: 0 },
  skin: { stiffness: 2000, firm },
})
test('a wheel presses like two springs in series that stiffen with depth', () => {
  const firm = 0.02
  const forces = [0.005, 0.01, 0.02, 0.03].map((depth) => {
    const { world, robot } = bench(block(5, firm), depth)
    for (let i = 0; i < 240; i++) world.step()
    const [{ force }] = robot.gripping
    // The block sinks a little into the bench as well.
    const sunk = 0.1 - world.pieces[0].position[1]
    const real = depth - sunk
    world.free()
    const expected = 3 * 1000 * real * (1 + (real / firm) ** 2)
    expect(force / expected).toBeGreaterThan(0.93)
    expect(force / expected).toBeLessThan(1.07)
    return force
  })
  // Twice the depth takes more than twice the force.
  expect(forces[1]).toBeGreaterThan(2 * forces[0])
  expect(forces[2]).toBeGreaterThan(2.3 * forces[1])
})

test('a shaft drags with friction until its motor stalls', () => {
  // About 9 N slides the block, and the tread can grip with about 30 N.
  for (const [pull, stalls] of [
    [5, true],
    [500, false],
  ] as const) {
    const { world, robot } = bench(block(1, 0.02, 0.2), 0.01, { pull })
    robot.spin({ roller: 1 })
    const [start] = world.pieces.map((p) => p.position[0])
    for (let i = 0; i < 90; i++) world.step()
    const moved = Math.abs(world.pieces[0].position[0] - start)
    if (stalls) {
      expect(moved).toBeLessThan(0.002)
      expect(Math.abs(robot.treads[0])).toBeLessThan(0.1)
    } else {
      // The tread flings it out from underneath.
      expect(moved).toBeGreaterThan(0.05)
    }
    world.free()
  }
})

// Two plates closing on a piece, as a hand, a bumper and a wall, or two others.
function squeeze(piece: Piece, turned = false) {
  const half = piece === 'cube' ? 0.121 : 0.0228
  const plate = (id: string, side: number) => ({
    id,
    moving: true,
    at: [side * (half + 0.055), 1, 0] as Vec3,
    parts: [{ shape: { type: 'box', half: [0.05, 0.3, 0.3] } as const }],
  })
  const world = new RigidWorld({
    pieces,
    fixtures: [plate('left', -1), plate('right', 1)],
  })
  const id = world.add(piece, {
    position: [0, piece === 'cube' ? 1 : 0.7, 0],
    rotation: turned ? [0, 0.2, 0, Math.sqrt(0.96)] : [0, 0, 0, 1],
  })
  let gap = half + 0.005
  const close = (to: number, seconds: number) => {
    const from = gap
    const steps = Math.round(seconds * 120)
    for (let i = 1; i <= steps; i++) {
      gap = from + (to - from) * Math.min(1, (2 * i) / steps)
      for (const [name, side] of [
        ['left', -1],
        ['right', 1],
      ] as const)
        world.move(name, { position: [side * (gap + 0.05), 1, 0], rotation: [0, 0, 0, 1] })
      world.step()
    }
  }
  return { world, id, half, close }
}
test('a cube squeezed into a narrower gap pushes back harder and harder', () => {
  const forces = [0.01, 0.02, 0.03, 0.04].map((depth) => {
    const { world, half, close } = squeeze('cube')
    close(half - depth, 1)
    // Both plates report. Skip steps where the contact events are in between.
    let force = 0
    for (let i = 0; i < 20; i++) {
      world.step()
      force = Math.max(force, world.knocks.reduce((s, k) => s + k.impulse, 0) * 60)
    }
    world.free()
    return force
  })
  for (let i = 1; i < forces.length; i++) expect(forces[i]).toBeGreaterThan(forces[i - 1])
  expect(forces[0]).toBeGreaterThan(5)
  expect(forces[3]).toBeLessThan(400)
})
test('nothing squeezed is fired out when the gap opens', () => {
  for (const piece of kinds)
    for (const turned of [false, true]) {
      const { world, id, half, close } = squeeze(piece, turned)
      close(half - (piece === 'cube' ? 0.05 : 0.008), 0.8)
      expect(speed(world.get(id)!.velocity)).toBeLessThan(0.3)
      const across = Math.abs(world.get(id)!.position[0])
      expect(across).toBeLessThan(0.03)
      close(half + 0.2, 0.2)
      const sideways = Math.abs(world.get(id)!.velocity[0])
      expect(sideways).toBeLessThan(1.2)
      world.free()
    }
})

function drawn(piece: Piece) {
  const { world, robot, id } = loaded(piece, 4)
  const links = Object.fromEntries(
    ['base', 'shoulder', 'elbow', 'wrist'].map((link) => [link, robot.link(link)]),
  )
  const found = dents(pieces[piece], world.get(id)!, bare, links)
  world.free()
  return found
}
test('dents come from poses alone and match the CAD', () => {
  for (const piece of kinds) {
    const found = drawn(piece)
    const wheels = found.filter((d) => d.roller !== undefined)
    expect(new Set(wheels.map((d) => d.roller)).size).toBeGreaterThanOrEqual(2)
    for (const d of found) {
      expect(d.depth).toBeGreaterThan(0)
      expect(d.depth).toBeLessThan(0.08)
      expect(Math.hypot(...d.normal)).toBeCloseTo(1, 6)
    }
  }
  // The gap between the front wheels against the width of the taper there.
  const front = drawn('cone').find((d) => d.roller === 0 && Math.abs(d.at[2]) < 0.03)!
  const width = 0.0803 - (front.at[1] * (0.0803 - 0.0228)) / 0.3255
  expect(front.depth).toBeCloseTo(width - (0.0413 - 0.0227), 2)
  // Clear of the hand there is nothing to draw.
  const far = dents(pieces.cube, { position: [5, 5, 5], rotation: [0, 0, 0, 1] }, bare, {
    base: { position: [0, 0, 0], rotation: [0, 0, 0, 1] },
    shoulder: { position: [0, 0.15, 0], rotation: [0, 0, 0, 1] },
    elbow: { position: [1, 0.15, 0], rotation: [0, 0, 0, 1] },
    wrist: { position: [2, 0.15, 0], rotation: [0, 0, 0, 1] },
  })
  expect(far).toEqual([])
})

/** Farthest any vertex has to move along a dent to clear the wheel that made it. */
function carve(mesh: BufferGeometry, { at, normal, axis, radius }: Dent) {
  const n = new Vector3(...normal),
    along = new Vector3(...axis!)
  // Square to the axle, where the tread presses.
  n.addScaledVector(along, -n.dot(along)).normalize()
  const hub = new Vector3(...at).addScaledVector(n, radius!)
  const { position } = mesh.attributes
  const p = new Vector3()
  let most = 0
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).sub(hub)
    const across = p.dot(along)
    if (Math.abs(across) > 0.029) continue
    const out = p.dot(n)
    const chord = radius! ** 2 - (p.lengthSq() - across ** 2 - out ** 2)
    if (chord > 0) most = Math.max(most, out + Math.sqrt(chord))
  }
  return most
}
test('the meshes the game draws can follow the dents', () => {
  const cone3d = (gamePiece(new Group(), 'cone').children[0] as Mesh).geometry
  for (const [piece, mesh] of [
    ['cone', cone3d],
    ['cube', cubeSkin().geometry],
  ] as const)
    for (const dent of drawn(piece)) {
      // Glancing wheels fall between the vertices.
      if (dent.roller === undefined || dent.depth < 0.02) continue
      expect(Math.abs(carve(mesh, dent) - dent.depth), piece).toBeLessThan(0.012)
    }
  // The cone's own deformer takes a feed distance. The front dent gives it.
  const [front] = drawn('cone')
    .filter((d) => d.roller === 0)
    .sort((a, b) => b.depth - a.depth)
  const insertion = 1 - (front.at[1] + HAND - CONE_REACH) / FEED
  const slope = (cone.foot - cone.tip) / (cone.height - cone.flangeHeight)
  const width = cone.foot + slope * (cone.flangeHeight - front.at[1])
  const [across] = drawnSqueeze(front.at[1], width, insertion)
  expect(Math.abs(width * (1 - across) - front.depth)).toBeLessThan(0.006)
})
