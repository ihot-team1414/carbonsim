import { expect, test } from 'bun:test'
import {
  loadPhysics,
  RigidWorld,
  turn,
  type Fixture,
  type PieceSpec,
  type Vec3,
} from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { pieces } from '../../src/2025/pieces'
import { pieceMaterial } from '../../shared/materials'

await loadPhysics()

const ram: RobotSpec = {
  id: 'ram',
  name: 'Guided ram',
  team: 0,
  credit: { url: '', terms: '' },
  mass: 50,
  half: 0.3,
  joints: [],
  rollers: [],
  pockets: [],
  handles: {},
  poses: { stow: [] },
  colliders: [],
}
type Side = [degrees: number, kind: 'wall' | 'slide' | 'robot', travelMM: number]

// Each face initially touches the ball or starts 4 mm clear. The
// 1.5-second squeeze uses independent fixtures and guided 50 kg rams.
function cycle(
  sides: Side[],
  rate: number,
  reverse = false,
  spec: PieceSpec = pieces.algae.spec,
  friction = 0,
) {
  const shape = spec.body[0].shape
  if (shape.type !== 'ball') throw Error()
  const r = shape.radius
  const ball = {
    ...spec,
    material: { ...spec.material, friction },
    drag: 0,
    magnus: 0,
    rollingResistance: 0,
    spinDecay: 0,
  }
  const indices = sides.map((_, i) => i)
  if (reverse) indices.reverse()
  const mobile = indices.filter((i) => sides[i][1] === 'robot')
  const fixed = indices.filter((i) => sides[i][1] !== 'robot')
  function pose(i: number, t: number) {
    const [deg, kind, mm] = sides[i]
    const yaw = (deg * Math.PI) / 180
    const dent = kind === 'wall' ? 0 : (mm * 0.001 + 0.004) * Math.min(1, 2 * t, 3 - 2 * t) - 0.004
    const d = r + (kind === 'robot' ? 0.61 : 0.012) - dent
    return { x: d * Math.cos(yaw), z: d * Math.sin(yaw), yaw }
  }
  function fixture(i: number, t: number) {
    const { x, z, yaw } = pose(i, t)
    return { position: [x, 0, z] as Vec3, rotation: turn([0, 1, 0], -yaw) }
  }
  const fixtures: Fixture[] = [
    { id: 'floor', parts: [{ shape: { type: 'box', half: [2, 0.03, 2] }, at: [0, -0.03, 0] }] },
  ]
  for (const i of fixed) {
    const { position, rotation } = fixture(i, 0)
    fixtures.push({
      id: String(i),
      moving: sides[i][1] === 'slide',
      at: position,
      rotation,
      parts: [{ at: [0, r, 0], shape: { type: 'box', half: [0.012, 0.5 * r, 0.6 * r] } }],
    })
  }
  const w = new RigidWorld({ fixtures, pieces: { ball }, rate, reactions: true })
  try {
    const id = w.add('ball', { position: [0, r, 0] })
    const bots = mobile.map((i) =>
      w.addRobot(
        {
          ...ram,
          colliders: [
            {
              link: 'base',
              at: [-0.598, r, 0],
              shape: { type: 'box', half: [0.012, 0.5 * r, 0.39 * r] },
            },
          ],
        },
        pose(i, 0),
        'stow',
      ),
    )
    const sums = sides.map(() => 0)
    let count = 0
    for (let n = 1; n <= 1.5 * rate; n++) {
      const t = n / rate
      const before = w.get(id)!.velocity
      bots.forEach((bot, k) => bot.drive(pose(mobile[k], t)))
      for (const i of fixed) if (sides[i][1] === 'slide') w.move(String(i), fixture(i, t))
      w.step()
      // A ram that touches first must not replay its last hard
      // impulse when the soft solve takes over the other faces.
      if (!fixed.length && !friction && w.contacts(id).some((c) => c.plate)) {
        for (const axis of [0, 2]) {
          let balance = spec.mass * (w.get(id)!.velocity[axis] - before[axis])
          for (const bot of bots) for (const p of bot.pieceLoads) balance += p.impulse[axis]
          expect(Math.abs(balance)).toBeLessThan(1e-5)
        }
      }
      if (t < 0.8 || t > 1) continue
      count++
      const loads = sides.map(() => 0)
      for (const c of w.contacts(id))
        if (c.plate && c.force > 0) {
          const i = c.other.type === 'robot' ? mobile[c.other.id] : Number(c.other.id)
          loads[i] += c.force
          sums[i] += c.force
        }
      if (!friction) {
        // Recover the static centre from force balance alone. All
        // these contacts lie inside the linear half of the stroke.
        let xx = 0,
          xz = 0,
          zz = 0,
          bx = 0,
          bz = 0
        const faces = sides.map(([, kind], i) => {
          const robot = kind === 'robot'
          const { x, z, yaw } = robot ? bots[mobile.indexOf(i)].chassis : pose(i, t)
          const u = Math.cos(yaw),
            v = Math.sin(yaw)
          const depth = r + (robot ? 0.61 : 0.012) - x * u - z * v
          xx += u * u
          xz += u * v
          zz += v * v
          bx -= depth * u
          bz -= depth * v
          return { u, v, depth }
        })
        const det = xx * zz - xz * xz
        const x = (zz * bx - xz * bz) / det,
          z = (xx * bz - xz * bx) / det
        const k = 2 * (spec.plateStiffness ?? spec.skin.stiffness / 2)
        faces.forEach(({ u, v, depth }, i) => {
          const expected = k * (depth + x * u + z * v)
          expect(expected).toBeGreaterThan(0)
          expect(Math.abs(loads[i] - expected)).toBeLessThan(0.2)
        })
      }
      expect(Math.hypot(...w.get(id)!.velocity)).toBeLessThan(0.01)
    }
    expect(w.contacts(id).some((c) => c.plate && c.force > 0.5)).toBeFalse()
    return sums.map((f) => f / count)
  } finally {
    w.free()
  }
}

const moving: Side[] = [
  [-72, 'slide', 8],
  [72, 'robot', 21],
  [185, 'robot', 47],
]
test('oblique jams transmit measured spring loads through every enclosing face', () => {
  const cases: Side[][] = [
    [
      [-83, 'wall', 0],
      [83, 'wall', 0],
      [180, 'robot', 65],
    ],
    moving,
    [
      [5, 'wall', 0],
      [116, 'slide', 33],
      [237, 'slide', 38],
    ],
    [
      [4, 'robot', 29],
      [100, 'robot', 28],
      [205, 'wall', 0],
      [287, 'slide', 42],
    ],
    [
      [0, 'robot', 30],
      [68, 'wall', 0],
      [147, 'robot', 30],
      [215, 'slide', 31],
      [285, 'wall', 0],
    ],
  ]
  for (const sides of cases)
    for (const rate of [60, 120, 240]) {
      const a = cycle(sides, rate)
      cycle(sides, rate, true).forEach((f, i) => expect(Math.abs(f - a[i])).toBeLessThan(0.01))
    }
})

test('a stiff, light ball retains its calibrated spring rate between three rams', () => {
  const r = 0.0335,
    mass = 0.0577,
    I = (2 / 3) * mass * r * r
  const tennis: PieceSpec = {
    mass,
    inertia: [I, I, I],
    body: [{ shape: { type: 'ball', radius: r } }],
    ...pieceMaterial('tennis'),
  }
  for (const rate of [60, 120])
    cycle(
      [
        [5, 'robot', 3],
        [127, 'robot', 2],
        [245, 'robot', 3],
      ],
      rate,
      false,
      tennis,
    )
})

test('frictional pressure between two robots and a moving wall converges as the step shrinks', () => {
  const slow = cycle(moving, 120, false, pieces.algae.spec, 0.84)
  const fast = cycle(moving, 480, true, pieces.algae.spec, 0.84)
  fast.forEach((f, i) => {
    expect(f).toBeGreaterThan(10)
    expect(Math.abs(f - slow[i])).toBeLessThan(6)
  })
})

test('the first ram of a closing triangle transfers its impulse only once', () => {
  cycle(
    [
      [5, 'robot', 37],
      [127, 'robot', 25],
      [245, 'robot', 40],
    ],
    480,
  )
})
