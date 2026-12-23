// Pieces that bend, as a primitive: a ring, a bar and a strap of hinged slabs.
// None of them is a season's piece.
import { expect, test } from 'bun:test'
import {
  bindMesh,
  dents,
  emptyField,
  gravity,
  packBend,
  RigidWorld,
  softRing,
  softRod,
  solidPoses,
  Track,
  unpackBend,
  type BentPose,
  type Fixture,
  type PieceSpec,
  type Quat,
  type Vec3,
} from '../../shared/physics/rigid'
import { compile, pressedBody } from '../../shared/physics/rigid/dents'
import type { RobotSpec, Roller } from '../../shared/robot'
import { play, speed } from './setup'

const [radius, tube, young] = [0.15, 0.025, 0.4e6]
const stiff = (young * Math.PI * tube ** 4) / 4 // EI, N m²
const foam = {
  material: { friction: 0.6, restitution: 0.2 },
  skin: { stiffness: 15000, firm: 0.018, relaxation: 0.012 },
}
const ring: PieceSpec = {
  ...foam,
  ...softRing(radius, tube, { young }),
  mass: 0.2,
  inertia: [0.0023, 0.0045, 0.0023],
}
const long = 0.9
const noodle: PieceSpec = {
  ...foam,
  ...softRod(long, tube, { young }, 10),
  mass: 0.15,
  inertia: [0.0101, 0.00005, 0.0101],
}
// Three slabs on two hinges that bend one way far more easily than they twist.
const strap: PieceSpec = {
  ...foam,
  body: [-0.1, 0, 0.1].map((x) => ({
    shape: { type: 'box', half: [0.05, 0.008, 0.06], round: 0.003 },
    at: [x, 0, 0],
  })),
  bends: [0, 1].map((i) => ({
    between: [i, i + 1],
    at: [i * 0.1 - 0.05, 0, 0],
    along: [1, 0, 0],
    bend: 0.4,
    twist: 6,
  })),
  mass: 0.3,
  inertia: [0.0004, 0.0024, 0.0021],
}
const pieces = { ring, noodle, strap }
const floor = () => new RigidWorld({ ...emptyField, pieces })
const nowhere = () => new RigidWorld({ pieces })
const apart = (a: Vec3, b: Vec3) => speed([a[0] - b[0], a[1] - b[1], a[2] - b[2]])
const bent = (at: BentPose) => Math.max(...at.bend!.map(Math.abs))
/** Upright plate, or a floor in the air. */
const slab = (id: string, at: Vec3, half: Vec3, moving = false): Fixture => ({
  id,
  moving,
  at,
  parts: [{ shape: { type: 'box', half } }],
})

test('a bar across two posts sags as beam theory says', () => {
  const span = 0.8
  const posts = [-1, 1].map((s) => slab(`post ${s}`, [(s * span) / 2, 0.4, 0], [0.004, 0.4, 0.2]))
  const world = new RigidWorld({ fixtures: posts, pieces })
  const id = world.add('noodle', {
    position: [0, 0.8 + tube, 0],
    rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
  })
  play(world, 4)
  const height = solidPoses(noodle, world.get(id)!).map((s) => s.position[1])
  // Middle against the solids over the posts, at its two ends.
  const sag = (height[0] + height[9]) / 2 - (height[4] + height[5]) / 2
  const load = (noodle.mass * gravity) / long
  const expected = (5 * load * span ** 4) / (384 * stiff)
  expect(sag / expected).toBeGreaterThan(0.75)
  expect(sag / expected).toBeLessThan(1.25)
  world.free()
})

test('a ring pulled apart gives as much as Roark’s formula says', () => {
  // Hang it on a peg and hang a weight from it, by its own weight alone.
  const world = new RigidWorld({
    fixtures: [
      {
        id: 'peg',
        parts: [
          {
            shape: { type: 'capsule', halfHeight: 0.2, radius: 0.01 },
            at: [0, 1, 0],
            rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
          },
        ],
      },
    ],
    pieces,
  })
  const id = world.add('ring', {
    position: [0, 1 + 0.01 + tube - radius - 0.01, 0],
    rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
  })
  play(world, 5)
  const at = solidPoses(ring, world.get(id)!).map((s) => s.position)
  const y = at.map((p) => p[1]),
    x = at.map((p) => p[0])
  const tall = Math.max(...y) - Math.min(...y),
    wide = Math.max(...x) - Math.min(...x)
  // A ring that hangs by its top grows by 0.467 wR⁴/EI and narrows by 0.429.
  const load = (ring.mass * gravity) / (2 * Math.PI * radius)
  const grown = (tall - wide) / ((0.896 * load * radius ** 4) / stiff)
  expect(grown).toBeGreaterThan(0.6)
  expect(grown).toBeLessThan(1.4)
  world.free()
})

test('a kicked piece only loses energy, and springs back into shape', () => {
  for (const kind of ['ring', 'noodle', 'strap'] as const)
    for (let seed = 1; seed <= 6; seed++) {
      let s = seed * 7919
      const next = () => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1
      // Start folded, and let go in the air over nothing.
      const world = nowhere()
      const bend = pieces[kind].body.flatMap(() => [0.5 * next(), 0.5 * next(), 0.5 * next()])
      const id = world.add(kind, { position: [0, 500, 0], bend, spin: [3, 0, 0] })
      expect(bent(world.get(id)!)).toBeGreaterThan(0.2)
      // What is wound up in its joints, less what it weighs up there.
      const start = world.energy()
      const wound = start - pieces[kind].mass * gravity * 500
      let least = start
      // A long bar sways at 4 Hz and takes a while to calm down.
      for (let i = 0; i < 900; i++) {
        world.step()
        // By then it falls as fast as the solver lets anything go.
        if (i > 420) continue
        const now = world.energy()
        expect(now, `${kind} ${seed}`).toBeLessThan(least + 0.01 * wound)
        least = Math.min(least, now)
      }
      expect(bent(world.get(id)!), `${kind} ${seed}`).toBeLessThan(0.1)
      world.free()
    }
})

test('a piece crushed against a wall folds, holds together and opens again', () => {
  const upright: Quat = [Math.SQRT1_2, 0, 0, Math.SQRT1_2]
  for (const [kind, rotation, gap] of [
    ['ring', upright, 0.08],
    ['ring', [0, 0, Math.SQRT1_2, Math.SQRT1_2], 0.02],
    ['noodle', [0, 0, Math.SQRT1_2, Math.SQRT1_2], 0.25],
  ] as const) {
    const label = `${kind} to ${gap}`
    const reach = kind === 'noodle' ? long / 2 + tube : radius + tube
    const world = new RigidWorld({
      fixtures: [
        ...emptyField.fixtures!,
        slab('wall', [0.1, 1, 0], [0.1, 1, 2]),
        slab('press', [-2, 1, 0], [0.1, 1, 2], true),
      ],
      pieces,
    })
    const id = world.add(kind, { position: [-reach - 0.01, reach + 0.01, 0], rotation })
    const press = (gap: number) =>
      world.move('press', { position: [-gap - 0.1, 1, 0], rotation: [0, 0, 0, 1] })
    let nearest = Infinity
    const steps = 120
    for (let i = 0; i <= steps + 30; i++) {
      press(2 * reach + 0.05 + (gap - 2 * reach - 0.05) * Math.min(1, i / steps))
      world.step()
      const at = solidPoses(pieces[kind], world.get(id)!).map((s) => s.position)
      for (const [x, y] of at) {
        // Never through the wall or the floor.
        expect(x, label).toBeLessThan(0)
        expect(y, label).toBeGreaterThan(0)
      }
      at.forEach((p, a) =>
        at.slice(a + 2).forEach((q, b) => {
          const wraps = kind === 'ring' && a === 0 && b === at.length - 3
          if (!wraps) nearest = Math.min(nearest, apart(p, q))
        }),
      )
    }
    // Strands press together without changing places.
    expect(nearest, label).toBeGreaterThan(0.3 * tube)
    let fastest = 0
    for (let i = 0; i < 600; i++) {
      press(3)
      world.step()
      fastest = Math.max(fastest, speed(world.get(id)!.velocity))
    }
    expect(fastest, label).toBeLessThan(9)
    expect(bent(world.get(id)!), label).toBeLessThan(0.05)
    // A round bar goes on rolling.
    if (kind === 'ring') expect(world.get(id)!.asleep, label).toBeTrue()
    world.free()
  }
})

// An impact at this speed sinks about 15 mm into the solver's soft contact, so a
// wall or a piece of less than that has to be given a back.
test('a robot that crushes a ring against a wall neither knots it nor fires it', () => {
  // A hand of two rollers reaches past the bumpers, so it ends up inside the wall.
  const wall = slab('wall', [3.1, 1, 0], [0.1, 1, 2])
  for (const pace of [1, 3, 5])
    for (const rotation of [
      [0, 0, 0, 1],
      [0, 0, Math.SQRT1_2, Math.SQRT1_2],
      [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
    ] as const)
      for (const spinning of [false, true]) {
        const label = `${pace} m/s, turned ${rotation}, ${spinning ? 'pulling in' : 'wheels off'}`
        const world = new RigidWorld({ fixtures: [...emptyField.fixtures!, wall], pieces })
        const id = world.add('ring', { position: [2.75, 0.18, 0.05], rotation })
        const robot = world.addRobot(claw, { x: 0.8, z: 0, yaw: 0 }, 'low')
        if (spinning) robot.intake()
        let fastest = 0
        for (let i = 0; i < 700; i++) {
          // In as far as the bumpers go, a moment there, and away.
          const steps = (1.8 / pace) * 120
          const x = i < steps + 60 ? Math.min(1.8, (i / 120) * pace) : 1.8 - (i - steps - 60) / 60
          robot.drive({ x: 0.8 + Math.max(-2, x), z: 0, yaw: 0 })
          if (i > steps + 60) robot.eject()
          world.step()
          const at = world.get(id)!
          fastest = Math.max(fastest, speed(at.velocity))
          for (const { position } of solidPoses(ring, at)) {
            expect(position[0], label).toBeLessThan(3.02)
            expect(position[1], label).toBeGreaterThan(-0.01)
          }
        }
        expect(fastest, label).toBeLessThan(14)
        // A joint past half a turn would leave a figure of eight, bent by 0.9 for
        // good. This one may still lean on the robot.
        expect(bent(world.get(id)!), label).toBeLessThan(0.4)
        world.free()
      }
})

test('a ring so thick that its links overlap rests as quietly as any', () => {
  for (const thick of [0.045, 0.1, 0.15]) {
    const wide = { ...ring, ...softRing(0.2, thick, { young }) }
    const world = new RigidWorld({ ...emptyField, pieces: { wide } })
    const id = world.add('wide', { position: [0, thick + 0.2, 0] })
    let fastest = 0
    for (let i = 0; i < 480; i++) {
      world.step()
      fastest = Math.max(fastest, speed(world.get(id)!.velocity))
    }
    expect(fastest, `${thick}`).toBeLessThan(2.1)
    expect(world.get(id)!.asleep, `${thick}`).toBeTrue()
    expect(bent(world.get(id)!), `${thick}`).toBeLessThan(0.02)
    world.free()
  }
})

test('nothing that bends gets through a wall at match speeds', () => {
  for (const kind of ['ring', 'noodle', 'strap'] as const)
    for (let seed = 1; seed <= 12; seed++) {
      let s = seed * 104729
      const next = () => ((s = (s * 48271) % 2147483647) / 2147483647) * 2 - 1
      const world = new RigidWorld({
        fixtures: [...emptyField.fixtures!, slab('wall', [2, 1.5, 0], [0.02, 1.5, 3])],
        pieces,
      })
      const q = [next(), next(), next(), next()]
      const size = Math.hypot(...q)
      const id = world.add(kind, {
        position: [0.8, 0.8, 0],
        rotation: q.map((v) => v / size) as unknown as Quat,
        velocity: [14, 2 * next(), 2 * next()],
        spin: [8 * next(), 8 * next(), 8 * next()],
      })
      let beyond = 0
      for (let i = 0; i < 240; i++) {
        world.step()
        const solids = solidPoses(pieces[kind], world.get(id)!)
        const out = solids.some(({ position: [x, y] }) => x > 1.99 || y < -0.01)
        // Its shape can lag by a few centimetres in the step of an impact.
        beyond = out ? beyond + 1 : 0
        expect(beyond, `${kind} ${seed}`).toBeLessThan(4)
      }
      world.free()
    }
})

// Two pairs of upright shafts on a lift. Each has a wheel above and below.
const shaft = (id: string, side: 1 | -1, x = 0.6): Roller => ({
  id,
  link: 'lift',
  at: [x, 0.04, side * 0.037],
  axis: [0, 1, 0],
  inward: side,
  radius: 0.02,
  wheels: [-0.025, 0.025],
  width: 0.03,
  stiffness: 30000,
  friction: 1.2,
  speed: 1,
  pull: 60,
})
const claw: RobotSpec = {
  id: 'claw',
  team: 0,
  name: 'Claw',
  credit: { url: '', terms: '' },
  half: 0.4,
  mass: 50,
  joints: [
    {
      id: 'lift',
      type: 'prismatic',
      origin: [0, 0, 0],
      axis: [0, 1, 0],
      min: 0,
      max: 1.5,
      rate: 1.5,
      acceleration: 5,
    },
  ],
  colliders: [{ link: 'base', at: [0, 0.127, 0], shape: { type: 'box', half: [0.4, 0.06, 0.4] } }],
  rollers: [
    shaft('front left', -1),
    shaft('front right', 1),
    shaft('rear left', -1, 0.5),
    shaft('rear right', 1, 0.5),
  ],
  pockets: [],
  poses: { low: [0], high: [1.2] },
  handles: {},
}

test('wheels hold a bar by its end, and the rest of it hangs down', () => {
  const world = floor()
  // Pointing at the robot, end first.
  const id = world.add('noodle', {
    position: [0.68 + long / 2, tube, 0],
    rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2],
  })
  const robot = world.addRobot(claw, { x: 0, z: 0, yaw: 0 }, 'low')
  robot.intake()
  let x = 0
  for (let i = 0; i < 200 && !robot.held.length; i++) {
    robot.drive({ x: (x += 0.3 / 120), z: 0, yaw: 0 })
    // Stop once the end is past the rear pair, as a sensor would.
    const end = Math.min(
      ...solidPoses(noodle, world.get(id)!).map((s) => s.position[0] - long / 20),
    )
    if (end < x + 0.46) robot.stop()
    world.step()
  }
  play(world, 0.5)
  expect(robot.held.map((p) => p.id)).toEqual([id])
  robot.aim('high')
  play(world, 2.5)
  expect(robot.held.map((p) => p.id)).toEqual([id])
  const heights = solidPoses(noodle, world.get(id)!).map((s) => s.position[1])
  // The held end is up with the claw. The free end droops well below it.
  expect(Math.max(...heights)).toBeGreaterThan(1.1)
  expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.15)
  // Letting go drops all of it.
  robot.eject()
  play(world, 2)
  expect(robot.held).toEqual([])
  // It may come to lean on the robot.
  expect(world.get(id)!.position[1]).toBeLessThan(0.3)
  world.free()
})

/** The claw with the near side of an upright ring in its front pair. */
function holding(world: RigidWorld) {
  const robot = world.addRobot(claw, { x: 0, z: 0, yaw: 0 }, 'high')
  const id = world.add('ring', {
    position: [0.6 + radius, 1.24, 0],
    rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2],
  })
  // Its wheels stand still, on their brakes.
  play(world, 1)
  expect(robot.held.map((p) => p.id)).toEqual([id])
  return { robot, id }
}
test('a held piece that keeps its shape is carried, and gives again when hit', () => {
  const world = new RigidWorld({
    fixtures: [...emptyField.fixtures!, slab('post', [0.9, 1.2, 1.5], [0.05, 0.6, 0.05])],
    pieces,
  })
  const { robot, id } = holding(world)
  const before = world.get(id)!.bend!
  let z = 0
  const go = (pace: number, seconds: number, each = () => {}) => {
    for (let i = 0; i < seconds * 120; i++) {
      robot.drive({ x: 0, z: (z += pace / 120), yaw: 0 })
      world.step()
      each()
    }
  }
  go(0.5, 1)
  // Level drive, so nothing about it has changed but the place.
  world.get(id)!.bend!.forEach((v, i) => expect(Math.abs(v - before[i])).toBeLessThan(0.06))
  // Then the post takes hold of its far side.
  let most = 0
  go(1, 1.2, () => (most = Math.max(most, bent(world.get(id)!))))
  expect(most).toBeGreaterThan(bent({ ...world.get(id)!, bend: before }) + 0.1)
  world.free()
})

test('its shape is a few small numbers that survive a message and a recording', () => {
  const world = floor()
  const id = world.add('ring', { position: [0, 0.4, 0], rotation: [0.5, 0.5, 0.5, 0.5] })
  const track = new Track()
  const seen: { time: number; at: Vec3[] }[] = []
  for (let i = 0; i < 90; i++) {
    world.step()
    track.record(world)
    seen.push({
      time: world.time,
      at: solidPoses(ring, world.get(id)!).map((s) => s.position),
    })
  }
  const state = world.get(id)!
  expect(bent(state)).toBeGreaterThan(0.001)
  // Two bytes a number, three numbers a solid.
  const packed = packBend(state.bend!)
  expect(packed.byteLength).toBe(6 * ring.body.length)
  const copy = { ...state, bend: unpackBend(packed) }
  solidPoses(ring, copy).forEach((s, i) =>
    expect(apart(s.position, solidPoses(ring, state)[i].position)).toBeLessThan(0.0001),
  )
  // Played back from plain data, at any moment.
  const replay = Track.from(structuredClone(track.pack()))
  for (const { time, at } of seen) {
    const [piece] = replay.sample(time).pieces
    solidPoses(ring, piece).forEach((s, i) => expect(apart(s.position, at[i])).toBeLessThan(0.0005))
  }
  // Asleep, it keeps the same objects, so nobody sends it again.
  play(world, 3)
  expect(world.get(id)!.asleep).toBeTrue()
  const { position, bend } = world.get(id)!
  world.step()
  expect(world.get(id)!.position).toBe(position)
  expect(world.get(id)!.bend).toBe(bend!)
  world.free()
})

test('a drawn surface bends along with the solids', () => {
  // A quarter of the way round each bar, on its skin.
  const skins = {
    ring: Array.from({ length: 480 }, (_, i): Vec3 => {
      const [a, b] = [(2 * Math.PI * i) / 480, 2.4 * i]
      const r = radius + tube * Math.cos(b)
      return [r * Math.cos(a), tube * Math.sin(b), r * Math.sin(a)]
    }),
    noodle: Array.from({ length: 300 }, (_, i): Vec3 => {
      const b = 2.4 * i
      return [tube * Math.cos(b), long * (i / 299 - 0.5), tube * Math.sin(b)]
    }),
  }
  for (const kind of ['ring', 'noodle'] as const) {
    const points = skins[kind].flat()
    const follow = bindMesh(pieces[kind], points)
    const out = new Float32Array(points.length)
    const straight = pieces[kind].body.flatMap(() => [0, 0, 0])
    follow(straight, out)
    points.forEach((v, i) => expect(out[i]).toBeCloseTo(v, 6))
    // Fold it over a post, as heavily as its own weight and a drop will.
    const world = new RigidWorld({
      fixtures: [slab('post', [0, 0.5, 0], [0.02, 0.5, 0.4])],
      pieces,
    })
    const id = world.add(kind, {
      position: [0.02, 1.3, 0],
      rotation: kind === 'ring' ? [0, 0, 0, 1] : [0, 0, Math.SQRT1_2, Math.SQRT1_2],
    })
    let most = 0
    for (let i = 0; i < 90; i++) {
      world.step()
      const { bend } = world.get(id)!
      most = Math.max(most, ...bend!.map(Math.abs))
      follow(bend!, out)
      const at = { position: [0, 0, 0], rotation: [0, 0, 0, 1], bend } as const
      const { parts } = pressedBody(compile(pieces[kind]), at)
      const near = { d: 0, x: 0, y: 0, z: 0, part: 0 }
      for (let k = 0; k < points.length; k += 3) {
        let gap = Infinity
        for (const { surface } of parts) {
          surface(out[k], out[k + 1], out[k + 2], near)
          gap = Math.min(gap, near.d)
        }
        expect(Math.abs(gap), `${kind} at step ${i}`).toBeLessThan(0.2 * tube)
      }
    }
    expect(most, kind).toBeGreaterThan(0.1)
    world.free()
  }
})

test('a copy of the world bends the same way', () => {
  const world = floor()
  const { id } = holding(world)
  const copy = world.fork()
  for (const w of [world, copy])
    for (let i = 0; i < 90; i++) {
      w.robots[0].drive({ x: i / 400, z: 0, yaw: 0 })
      if (i === 40) w.robots[0].eject()
      w.step()
    }
  expect(copy.hash()).toBe(world.hash())
  expect(copy.get(id)!.bend).toEqual(world.get(id)!.bend!)
  copy.free()
  world.free()
})

test('regions, feeders and dents treat it like any other piece', () => {
  const world = new RigidWorld({
    ...emptyField,
    pieces,
    feeders: [{ id: 'hand', piece: 'ring', at: [0, 0.5, 0], gate: true }],
    regions: [
      { id: 'mat', volume: { shape: { type: 'box', half: [0.5, 0.2, 0.5] } }, accepts: ['ring'] },
    ],
  })
  const id = world.feed('hand')!
  play(world, 0.3)
  expect(world.get(id)!.position).toEqual([0, 0.5, 0])
  world.present('hand', { position: [0.1, 0.6, 0], rotation: [0, 0.6, 0, 0.8] })
  play(world, 0.1)
  world.get(id)!.position.forEach((v, i) => expect(v).toBeCloseTo([0.1, 0.6, 0][i], 5))
  expect(bent(world.get(id)!)).toBeLessThan(1e-3)
  world.open('hand')
  play(world, 2)
  expect(world.settled('mat')).toEqual([id])
  // A wheel resting on it dents the solid it lies over, where that solid is.
  const at = { ...world.get(id)!, bend: undefined, position: [0, 0, 0] as Vec3 }
  const press: RobotSpec = {
    ...claw,
    joints: [],
    colliders: [],
    poses: {},
    rollers: [{ ...shaft('one', 1), link: 'base', at: [radius, tube + 0.015, 0], axis: [0, 0, 1] }],
  }
  const base = { base: { position: [0, 0, 0] as Vec3, rotation: [0, 0, 0, 1] as Quat } }
  const [dent] = dents(ring, { ...at, rotation: [0, 0, 0, 1] }, press, base)
  expect(dent.depth).toBeCloseTo(0.005, 3)
  expect(dent.normal[1]).toBeCloseTo(1, 2)
  expect(Math.abs(dent.at[0] - radius)).toBeLessThan(0.006)
  world.remove(id)
  expect(world.pieces).toEqual([])
  expect(() => world.step()).not.toThrow()
  world.free()
})

test('mistakes in the joints are named', () => {
  const loose = { ...ring, bends: ring.bends!.slice(0, 9) }
  const add = (piece: PieceSpec) => () => {
    const world = new RigidWorld({ pieces: { piece } })
    try {
      world.add('piece')
    } finally {
      world.free()
    }
  }
  expect(add(loose)).toThrow('has to be joined')
  expect(add({ ...ring, bends: [{ ...ring.bends![0], between: [0, 40] }] })).toThrow('0 and 40')
  expect(add({ ...ring, cavity: ring.body })).toThrow('cavity')
})
