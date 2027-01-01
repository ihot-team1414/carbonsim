import { expect, test } from 'bun:test'
import { makeSimulation, type GameField } from '../../shared/game'
import { emptyField, gravity, loadPhysics, RigidWorld, turn } from '../../shared/physics/rigid'
import type { RobotSpec, Vec3 } from '../../shared/robot'
import { pieces as cubes } from '../../src/2018/cubes'
import { robot as relay } from '../../src/2018/robot'
import { pieces } from '../../src/2025/pieces'

await loadPhysics()

test('an angled ram loads both perpendicular walls through a soft ball', () => {
  const algae = pieces.algae.spec
  const shape = algae.body[0].shape
  if (shape.type !== 'ball') throw Error()
  const r = shape.radius
  const ball = { ...algae, material: { ...algae.material, friction: 0 } }
  const tool: RobotSpec = {
    id: 'ram',
    name: 'Guided ram',
    team: 0,
    credit: { url: '', terms: '' },
    mass: 50,
    half: 0.3,
    poses: { stow: [] },
    handles: {},
    rollers: [],
    joints: [],
    pockets: [],
    colliders: [
      { link: 'base', at: [0.598, r, 0], shape: { type: 'box', half: [0.012, 0.12, 0.12] } },
    ],
  }
  for (const rate of [60, 120, 240, 480])
    for (const degrees of [19, 30, 45, 60, 71]) {
      const yaw = (degrees * Math.PI) / 180
      const w = new RigidWorld({
        rate,
        reactions: true,
        pieces: { ball },
        fixtures: [
          ...emptyField.fixtures!,
          {
            id: 'X',
            parts: [{ shape: { type: 'box', half: [0.02, 0.35, 0.7] }, at: [r + 0.02, 0.35, 0] }],
          },
          {
            id: 'Z',
            parts: [{ shape: { type: 'box', half: [0.7, 0.35, 0.02] }, at: [0, 0.35, r + 0.02] }],
          },
        ],
      })
      try {
        const id = w.add('ball', { position: [0, r, 0] })
        const c = Math.cos(yaw),
          s = Math.sin(yaw)
        const start = 0.61 + r
        const pose = (d: number) => ({ x: (d - start) * c, z: (d - start) * s, yaw })
        const ram = w.addRobot(tool, pose(-0.01), 'stow')
        const stroke = () => start + ram.chassis.x * c + ram.chassis.z * s
        let last = 0,
          work = 0
        for (let i = 1; i <= rate * 1.5; i++) {
          const t = i / rate,
            before = stroke()
          ram.drive(pose(-0.01 + 0.075 * Math.min(1, t * 2, 3 - t * 2)))
          w.step()
          const load =
            -rate * ram.pieceLoads.reduce((a, p) => a + c * p.impulse[0] + s * p.impulse[2], 0)
          work += ((load + last) / 2) * (stroke() - before)
          last = load
          if (t < 0.75 || t > 1) continue
          const faces = w.contacts(id).filter((a) => a.plate && a.force > 0)
          expect(faces).toHaveLength(3)
          // Two perpendicular supports project onto the ram with c²+s²=1.
          // For independent, equal skins the effective rate is the plate rate.
          expect(Math.abs(load - algae.plateStiffness * stroke())).toBeLessThan(1)
          for (const [key, factor] of [
            ['X', c],
            ['Z', s],
          ] as const)
            expect(
              Math.abs(faces.find((p) => p.other.id === key)!.force - factor * load),
            ).toBeLessThan(1)
        }
        expect(work).toBeGreaterThan(0)
        expect(work).toBeLessThan(1)
      } finally {
        w.free()
      }
    }
})

// A domed cable cover can stop the leading edge of a crate. In a 2018 match
// that wedge threw a 61 kg robot back at over twice its incoming energy.
test('a crate wedged against a low curb cannot give a robot energy', () => {
  const points: Vec3[] = [-1, 1].flatMap((end) =>
    [-1, 1].flatMap((side) =>
      [
        [1, 0],
        [0.68, 0.7],
        [0.36, 1],
      ].map(([t, h]): Vec3 => [t * side * 0.0381, h * 0.0222, end * 1.5]),
    ),
  )
  let struck = 0
  for (const rate of [60, 120, 240])
    for (const speed of [1.5, 2.3, 3.2, 4.2])
      for (const yaw of [0, 0.3, -0.6])
        for (const [omega, twist] of [
          [-3, 0],
          [-3, 0.25],
          [0, 0.25],
          [3, 0.25],
        ]) {
          const sim = makeSimulation(
            {
              rate,
              walls: { bounds: [-9, 9, -9, 9] },
              fixtures: [
                ...(emptyField.fixtures as GameField['fixtures']),
                { id: 'curb', parts: [{ shape: { type: 'hull', points }, surface: 'steel' }] },
              ],
            },
            cubes,
            1,
          )
          try {
            const { world } = sim
            const bot = sim.addRobot(relay, { x: -1.6, z: 0, yaw })
            const crate = world.get(
              world.add('powerCube', {
                position: [-0.55, 0.1398, 0.1],
                rotation: turn([0, 1, 0], twist),
              }),
            )!
            const stock = world.pieceSpec(crate.id)
            const { machine, state } = sim.rig(0)
            state.velocity = [speed, 0, 0]
            state.spin = [0, -omega, 0]
            const energy = () => machine.measure(sim.rig(0).state, gravity).energy
            sim.step([{ vx: 0, vz: 0, omega: 0 }])
            for (let i = 1; i < rate; i++) {
              const before = energy()
              const own =
                (stock.mass * crate.velocity.reduce((sum, v) => sum + v * v, 0) +
                  Math.max(...stock.inertia) * crate.spin.reduce((sum, w) => sum + w * w, 0)) /
                2
              // The drive only brakes here, so any gain came through the crate.
              sim.step([{ vx: 0, vz: 0, omega: 0 }])
              const load = Math.hypot(
                ...[0, 1, 2].map((k) => bot.pieceLoads.reduce((sum, l) => sum + l.impulse[k], 0)),
              )
              if (load > 20) struck++
              expect(energy() - before).toBeLessThan(own + 4)
            }
          } finally {
            sim.free()
          }
        }
  // Check that the crate really was jammed between them in the sweep.
  expect(struck).toBeGreaterThan(5)
}, 60_000)
