import { expect, test } from 'bun:test'
import { inverseYawInertia, stop } from '../../shared/physics'
import { deformPoint } from '../../shared/physics/rigid/compression'
import { add, conjugate, dot, rotate, type Vec3 } from '../../shared/physics/rigid/math'
import { Covers } from '../../shared/trial/deformation'
import { Trial, sequence } from '../../shared/trial'
import { emptyField, loadPhysics, Simulation, type PieceSpec } from '../../shared/physics/rigid'
import type { RobotSpec } from '../../shared/robot'
import { pieces as power } from '../../src/2018/cubes'
import { pieces as reef } from '../../src/2025/pieces'
import { pieces as rebuilt } from '../../src/2026/fuel'

await loadPhysics()

const bumper: RobotSpec = {
  id: 'cart',
  name: 'Cart',
  team: 0,
  credit: { url: '', terms: '' },
  mass: 50,
  half: 0.3,
  balance: { base: [0, 0.23, 0], height: 0.76 },
  joints: [],
  colliders: [],
  rollers: [],
  pockets: [],
  handles: {},
  poses: { stow: [] },
}
const wall = {
  id: 'wall',
  parts: [{ shape: { type: 'box', half: [0.05, 0.9, 1] }, at: [1.05, 0.9, 0] }],
} as const
const stock = [rebuilt.fuel.spec, reef.algae.spec, power.powerCube.spec]
function trap(spec: PieceSpec, rate: number, speed: number, opposed = false) {
  const { shape } = spec.body[0]
  if (shape.type !== 'ball' && shape.type !== 'box') throw Error('Expected a ball or crate')
  const half = shape.type === 'ball' ? [shape.radius, shape.radius, shape.radius] : shape.half
  const s = new Simulation({
    fixtures: [...emptyField.fixtures!, ...(opposed ? [] : [wall])],
    pieces: { p: spec },
    walls: { bounds: [-4, opposed ? 4 : 1, -4, 4] },
    rate,
    reactions: true,
  })
  const x = opposed ? 0 : 1 - half[0] - 0.001
  const id = s.world.add('p', { position: [x, half[1], 0] })
  const at = x - half[0] - bumper.half - 0.012 - speed * speed * 0.1
  s.addRobot(bumper, { x: at, z: 0, yaw: 0 })
  if (opposed) s.addRobot(bumper, { x: -at, z: 0, yaw: Math.PI })
  return { s, id, span: half[0] * 2 }
}

for (const opposed of [false, true])
  test(
    opposed
      ? 'two approaching bumpers load the same piece, then release'
      : 'pinning a piece loads the chassis and the wall without swallowing it',
    () => {
      for (const spec of stock)
        for (const rate of [60, 120, 240])
          for (const speed of [0.3, 1.5, 4.2]) {
            const { s, id, span } = trap(spec, rate, speed, opposed)
            const w = s.world,
              body = w.get(id)!
            let peak = 0,
              force = 0,
              minGap = Infinity,
              v = 0,
              carried = false,
              passed = false
            try {
              for (let n = 0; n < 3.2 * rate; n++) {
                const vx = n < 1.5 * rate ? speed : -0.6
                s.step(
                  opposed
                    ? [
                        { ...stop, vx },
                        { ...stop, vx: -vx },
                      ]
                    : [{ ...stop, vx }],
                )
                const [a, b] = s.bodies
                const left = a.x + bumper.half,
                  right = b ? b.x - bumper.half : 1
                const x = body.position[0]
                minGap = Math.min(minGap, right - left)
                passed ||= x <= left || x >= right
                carried ||= body.holder !== undefined || body.gate !== undefined
                v = Math.max(v, Math.hypot(...body.velocity))
                let compression = 0
                for (const c of w.contacts(id))
                  if (Math.abs(c.normal[0]) > 0.85) {
                    compression += c.depth
                    force = Math.max(force, c.force)
                  }
                peak = Math.max(peak, compression)
              }
              expect(carried || passed).toBeFalse()
              expect(minGap).toBeGreaterThan(0.4 * span)
              expect(force).toBeGreaterThan(150)
              expect(peak).toBeGreaterThan(0.01)
              expect(v).toBeLessThan(speed * 1.6 + 0.15)
              expect(w.get(id)).toBe(body)
              expect(s.bodies[0].x + bumper.half).toBeLessThan(body.position[0] - span * 0.5)
              expect(w.robots.every((r) => !r.pieceLoads.some((p) => p.resolved))).toBeTrue()
            } finally {
              s.free()
            }
          }
    },
    30000,
  )

test('a pressure load and release restore with the exact contact filters and chassis pose', () => {
  const { s, id } = trap(reef.algae.spec, 120, 0.3)
  try {
    for (let i = 0; i < 48; i++) s.step([{ ...stop, vx: 0.3 }])
    const patches = s.world.pressurePatches().get(id)!
    expect(patches.length).toBeGreaterThanOrEqual(2)
    const total = patches
      .filter((p) => Math.abs(p.normal[0]) > 0.9)
      .reduce((sum, p) => sum + p.depth, 0)
    expect(total).toBeWithin(0.05, 0.16)
    const copy = new Simulation(s.spec, s.save())
    try {
      expect(copy.world.pressurePatches()).toEqual(s.world.pressurePatches())
      for (let i = 0; i < 160; i++) {
        const input = [{ ...stop, vx: i < 30 ? 0.3 : -0.6 }]
        s.step(input)
        copy.step(input)
        expect(copy.world.hash()).toBe(s.world.hash())
        expect(copy.bodies).toEqual(s.bodies)
      }
    } finally {
      copy.free()
    }
  } finally {
    s.free()
  }
})

test('a hard impact shortens each cover by the measured stroke without collapsing it', () => {
  for (const spec of stock)
    for (const rate of [60, 120, 240]) {
      const { s, id, span } = trap(spec, rate, 4.2)
      const covers = new Covers()
      let minimum = 1,
        peak = 0,
        error = 0
      try {
        for (let n = 0; n < rate * 1.25; n++) {
          s.step([{ ...stop, vx: 4.2 }])
          const w = s.world
          const shape = covers.observe(w)?.get(id)
          const plates = w.contacts(id).filter((c) => c.plate)
          if (!shape || plates.length !== 2) continue
          const axis = rotate(conjugate(w.get(id)!.rotation), plates[0].normal)
          const point = (sign: number): Vec3 => add([0, 0, 0], axis, (sign * span) / 2)
          const width = dot(
            axis,
            add(deformPoint(shape, point(1)), deformPoint(shape, point(-1)), -1),
          )
          const depth = plates[0].depth + plates[1].depth
          if (depth > peak) {
            peak = depth
            error = Math.abs(span - depth - width)
          }
          minimum = Math.min(minimum, width / span, shape.bulkVolumeRatio)
        }
        expect(peak).toBeGreaterThan(0.04)
        expect(minimum).toBeGreaterThan(0.4)
        expect(error).toBeLessThan(0.005)
        s.world.remove(id)
        expect(covers.observe(s.world)).toBeUndefined()
        expect(covers.save()).toHaveLength(0)
      } finally {
        s.free()
      }
    }
}, 20000)

test('a checkpoint during an Algae squeeze preserves the piece, its recovery and the recording', () => {
  const { run, hold } = sequence(bumper)
  hold(380, 'stow', { vx: 0.3 })
  hold(160, 'stow', { vx: -1 })
  const spec = reef.algae.spec,
    shape = spec.body[0].shape
  if (shape.type !== 'ball') throw Error('Expected Algae')
  const r = shape.radius
  const trial = new Trial(
    {
      place: {
        physics: { fixtures: [...emptyField.fixtures!, wall] },
        walls: { bounds: [-4, 1, -4, 4] },
      },
      robot: bumper,
      pieces: { algae: spec },
      reactions: true,
      sweptBalls: true,
    },
    {
      robot: { x: 1 - 2 * r - 0.322, z: 0, yaw: 0 },
      joints: [],
      pieces: [{ kind: 'algae', position: [1 - r - 0.001, r, 0], rotation: [0, 0, 0, 1] }],
    },
    run,
  )
  try {
    const { id } = trial.pieces[0]
    const read = () =>
      [360, 368, 380, 388, 400, 420, 505].map((t) => trial.sample(t / 120).compression?.get(id))
    while (trial.repeat()) {}
    const before = read()
    expect(before[0]!.faces.length).toBeGreaterThanOrEqual(2)
    expect(before[0]!.strain[0]).toBeGreaterThan(0.03)
    expect(Math.abs(before.at(-1)?.strain[0] ?? 0)).toBeLessThan(0.005)
    const hash = trial.hash()
    for (const step of [371, 360, 0]) {
      trial.rewind(step / 120)
      while (trial.repeat()) {}
      expect(trial.hash()).toBe(hash)
      expect(read()).toEqual(before)
    }
  } finally {
    trial.free()
  }
})

test('a squeeze above the floor needs tangential grip to counter gravity', () => {
  for (const friction of [0, 0.7]) {
    const fuel = rebuilt.fuel.spec
    const s = new Simulation({
      pieces: { fuel: { ...fuel, material: { ...fuel.material, friction } } },
      rate: 120,
      reactions: true,
      walls: { bounds: [-4, 4, -4, 4] },
      robot: { friction: 1, restitution: 0 },
    })
    try {
      const id = s.world.add('fuel', { position: [0, 0.127, 0] })
      for (const side of [-1, 1])
        s.addRobot(bumper, { x: side * 0.375, z: 0, yaw: side === 1 ? Math.PI : 0 })
      for (let i = 0; i < 20; i++)
        s.step([
          { ...stop, vx: 0.2 },
          { ...stop, vx: -0.2 },
        ])
      // Without grip it drops to the carpet, where its middle is 75 mm up.
      if (friction) expect(s.world.get(id)!.position[1]).toBeGreaterThan(0.115)
      else expect(s.world.get(id)!.position[1]).toBeLessThan(0.09)
    } finally {
      s.free()
    }
  }
})

// Two flat bumpers approach symmetrically with their normals 0.4 rad
// short of antiparallel. Their friction must support tan(0.2) to pin
// the crate. With less grip it can slip out through the open end.
test('an angled squeeze loads both chassis without launching either one', () => {
  const cart = {
    ...bumper,
    mass: 61,
    half: 0.418,
    halfLength: 0.458,
    balance: { base: [0, 0.27, 0] as const, height: 1.2 },
  }
  const speed = 2.5
  for (const rate of [60, 120, 240])
    for (const friction of [0.52, 0.1]) {
      const spec = power.powerCube.spec
      const sim = new Simulation({
        ...emptyField,
        rate,
        reactions: true,
        walls: { bounds: [-20, 20, -20, 20] },
        robot: { friction: 0.9, restitution: 0.5 },
        pieces: { cube: { ...spec, material: { ...spec.material, friction } } },
      })
      try {
        const id = sim.world.add('cube', { position: [0, 0.1397, 0] })
        for (const side of [-1, 1]) sim.addRobot(cart, { x: side * 1.45, z: 0, yaw: side * 0.2 })
        let peak = 0,
          loaded = 0,
          tipped = false,
          slip = 0
        for (let tick = 0; tick < rate; tick++) {
          const vx = tick < rate * 0.7 ? speed : 0
          sim.step([
            { ...stop, vx },
            { ...stop, vx: -vx },
          ])
          const energy = sim.bodies.reduce(
            (sum, b) =>
              sum +
              (b.mass * (b.vx ** 2 + b.vz ** 2) + b.omega ** 2 / inverseYawInertia(b, 1 / b.mass)) /
                2,
            0,
          )
          peak = Math.max(peak, energy)
          slip = Math.max(slip, Math.abs(sim.world.get(id)!.position[2]))
          if (sim.world.robots.every((r) => r.pieceLoads.some((p) => p.resolved))) loaded++
          tipped ||= sim.world.robots.some((r) => sim.support(r.id).phase === 'tipped')
        }
        if (friction > 0.5) {
          // Both drives keep pushing into the crate for a few centimetres.
          expect(peak).toBeLessThan(cart.mass * speed ** 2 * 1.2)
          expect(loaded).toBeGreaterThan(1)
          expect(tipped).toBeFalse()
          expect(slip).toBeLessThan(0.1)
        } else {
          expect(loaded).toBe(0)
          expect(slip).toBeGreaterThan(0.4)
        }
      } finally {
        sim.free()
      }
    }
})

test('a crate can roll along a wall without driving its widening corners through the plate stop', () => {
  const crate = power.powerCube.spec
  const { shape } = crate.body[0]
  if (shape.type !== 'box') throw Error('Expected a crate')
  const [x, y] = shape.half
  const cart = {
    ...bumper,
    mass: 61,
    half: 0.418,
    halfLength: 0.458,
    balance: { base: [0, 0.27, 0] as const, height: 1.205 },
  }
  const rail = {
    id: 'rail',
    parts: [{ shape: { type: 'box', half: [0.05, 0.9, 3] }, at: [-0.05, 0.9, 0] }],
  } as const
  for (const rate of [60, 120, 240]) {
    const sim = new Simulation({
      fixtures: [...emptyField.fixtures!, rail],
      pieces: { crate },
      walls: { bounds: [0, 4, -4, 4] },
      rate,
      reactions: true,
    })
    try {
      const id = sim.world.add('crate', { position: [x + 0.0001, y, 0] })
      const approach = 1.25
      const r = sim.addRobot(cart, { x: 2 * x + cart.halfLength + 0.45, z: -0.87, yaw: Math.PI })
      let rebound = 0,
        spin = 0,
        loaded = 0
      for (let tick = 0; tick < 0.85 * rate; tick++) {
        sim.step([{ vx: -approach, vz: 2, omega: 0 }])
        if (r.pieceLoads.some((p) => p.resolved)) loaded++
        spin = Math.max(spin, Math.abs(sim.world.get(id)!.spin[1]))
        rebound = Math.max(rebound, sim.bodies[0].vx)
      }
      expect(loaded).toBeGreaterThan(3)
      expect(spin).toBeGreaterThan(1)
      expect(rebound).toBeLessThan(1.1 * approach)
    } finally {
      sim.free()
    }
  }
})
