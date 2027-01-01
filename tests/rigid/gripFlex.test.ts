import { expect, test } from 'bun:test'
import { emptyField, gravity, loadPhysics, RigidWorld } from '../../shared/physics/rigid'
import { flexGrips, type GripDemand } from '../../shared/physics/rigid/gripFlex'
import { add, identity, length, rotate, turn, type Vec3 } from '../../shared/physics/rigid/math'
import { forklift, spool } from './otherGames'

await loadPhysics()

// The spool hangs off-centre. Its weight must reach the lift, including
// when the moving plate alone is much lighter than the payload.
for (const rate of [60, 120, 240]) {
  test(`a held spool bends the lift until release and restores under load at ${rate} Hz`, () => {
    for (const [mass, inertia] of [
      [2, 0.42],
      [0.12, 0.015],
    ]) {
      const world = new RigidWorld({ ...emptyField, reactions: true, pieces: { spool }, rate })
      const spring = {
        link: 'lift',
        mass,
        inertia,
        center: [0.1, 0, 0] as const,
        stiffness: 18000,
        angularStiffness: 1100,
        damping: 170,
        angularDamping: 11,
        travel: 0.03,
        angularTravel: 0.08,
      }
      let saved: RigidWorld | undefined
      try {
        const r = world.addRobot({ ...forklift, flex: [spring] }, { x: 0, z: 0, yaw: 0 }, 'low')
        world.add('spool', { position: [0.62, 0, 0] })
        r.intake()
        for (let i = 0; i < rate; i++) world.step()
        expect(r.held).toHaveLength(1)
        r.aim('high')
        let peak = 0
        for (let i = 0; i < rate * 2; i++) {
          world.step()
          if (i === rate / 4) saved = world.fork()
          else saved?.step()
          peak = Math.max(peak, Math.abs(r.held[0].velocity[1]))
        }
        expect(saved!.hash()).toBe(world.hash())
        expect(saved!.robots[0].deflections).toEqual(r.deflections)
        expect(peak).toBeLessThan(1.4)
        const [load] = r.gripLoads
        const [mount] = r.deflections
        const weight = spool.mass * gravity
        const arm = load.at[0] - r.link('lift').position[0]
        expect(load.impulse[1] * rate).toBeCloseTo(-weight, 3)
        expect(mount.force[1]).toBeCloseTo(-weight, 3)
        expect(mount.displacement[1]).toBeCloseTo(-weight / spring.stiffness, 7)
        expect(mount.moment[2]).toBeCloseTo(-weight * arm, 3)
        expect(mount.rotation[2]).toBeCloseTo((-weight * arm) / spring.angularStiffness, 6)
        // A constant chassis velocity changes neither the weight nor
        // its lever. Cruise diagonally once the acceleration has died out.
        const moving = saved!.robots[0]
        for (let i = 1; i <= rate; i++) {
          const step = Math.min(2, (5 * i) / rate) / rate
          const { x, z } = moving.chassis
          moving.drive({ x: x + step, z: z - step, yaw: 0 })
          saved!.step()
        }
        expect(moving.held).toHaveLength(1)
        const [cruising] = moving.deflections
        expect(cruising.force[1]).toBeCloseTo(-weight, 2)
        expect(cruising.moment[0]).toBeCloseTo(mount.moment[0], 2)
        expect(cruising.moment[2]).toBeCloseTo(mount.moment[2], 2)
        r.eject()
        for (let i = 0; i < 2 * rate; i++) world.step()
        expect(r.held).toHaveLength(0)
        expect(r.gripLoads).toHaveLength(0)
        expect(length(...r.deflections[0].force)).toBeLessThan(1e-5)
        expect(length(...r.deflections[0].moment)).toBeLessThan(1e-5)
      } finally {
        saved?.free()
        world.free()
      }
    }
  })
}

const zero: Vec3 = [0, 0, 0]
const demand: GripDemand = {
  link: 1,
  at: zero,
  push: [0, 1, 0],
  twist: zero,
  mass: 0.5,
  inertia: [0.3, 0.4, 0.6],
  rotation: identity,
  limit: 2,
  torsion: 2,
}

// One kg of effective translational mass and 1 kg m² on each angular axis.
function summed(grips: GripDemand[]) {
  let force = zero,
    moment = zero
  flexGrips(
    grips,
    (_, f, m) => [{ mount: 0, force: f, moment: m, velocity: f, spin: m }],
    (row, j) => {
      force = add(force, row.force, j)
      moment = add(moment, row.moment, j)
    },
  )
  return { force, moment }
}

test('separate grips share a common spring and obey force and torsion limits', () => {
  // Two half-kilogram loads see the same support. Together the masses
  // split the requested 2 N s equally with the 1 kg support.
  const turned = { ...demand, rotation: turn([1, 0, 0], 0.78) }
  expect(summed([demand, turned]).force[1]).toBeCloseTo(-1, 10)
  expect(summed([turned, demand]).force[1]).toBeCloseTo(-1, 10)
  const limited = summed([
    { ...turned, push: [6, 8, 0], limit: 0.5, twist: [0, 0, 4], torsion: 0.2 },
  ])
  expect(limited.force[0]).toBeCloseTo(-0.3, 8)
  expect(limited.force[1]).toBeCloseTo(-0.4, 8)
  expect(length(...limited.moment)).toBeCloseTo(0.2, 7)
  expect(summed([{ ...demand, limit: 0, torsion: 0 }])).toEqual({ force: zero, moment: zero })
})

test('a slipping grip shares momentum with a second grip on a light support', () => {
  // Two 1 kg loads approach a stationary 1/30 kg effective mass.
  // Only the slower load slips, so its impulse is -0.05 N s.
  const first: GripDemand = { ...demand, mass: 1, push: [1.2, 0, 0], limit: 0.1, torsion: 0 }
  const second: GripDemand = { ...first, push: [0.85, 0, 0], limit: 0.05 }
  for (const grips of [
    [first, second],
    [second, first],
  ]) {
    let speed = 0
    flexGrips(
      grips,
      (_, force, moment) => [
        { mount: 0, force, moment, velocity: add(zero, force, 30), spin: zero },
      ],
      (row, j) => (speed += row.velocity[0] * j),
    )
    // Each piece sees the final support speed when the world applies
    // the capped requests. The support must have felt their opposite.
    const sent = (g: GripDemand) => Math.max(-g.limit, Math.min(g.limit, g.push[0] + speed))
    const a = sent(first)
    const b = sent(second)
    expect(speed / 30 + a + b).toBeCloseTo(0, 6)
    expect(speed).toBeCloseTo((-1.2 + 0.05) / (1 + 1 / 30), 6)
    expect((1.2 - a) ** 2 + (0.85 - b) ** 2 + speed ** 2 / 30).toBeLessThan(1.2 ** 2 + 0.85 ** 2)
  }
})

test('a withdrawing fixture cannot launch a braked spool with the previous pressure', () => {
  const rate = 60
  const wall = {
    id: 'ram',
    moving: true,
    at: [0.8, 0, 0],
    parts: [{ at: [0.05, 0.844, 0], shape: { type: 'box', half: [0.05, 0.25, 0.5] } }],
  } as const
  const spring = {
    link: 'lift',
    mass: 0.12,
    center: [0.1, 0, 0] as const,
    inertia: 0.015,
    stiffness: 18000,
    angularStiffness: 1100,
    damping: 170,
    angularDamping: 11,
    travel: 0.03,
    angularTravel: 0.08,
  }
  for (const flex of [[spring], []]) {
    const world = new RigidWorld({
      rate,
      pieces: { spool },
      fixtures: [...emptyField.fixtures!, wall],
      reactions: true,
    })
    let saved: RigidWorld | undefined
    try {
      const r = world.addRobot({ ...forklift, flex }, { x: 0, z: 0, yaw: 0 }, 'low')
      world.add('spool', { position: [0.62, 0, 0] })
      r.intake()
      world.advance(0.5)
      r.aim('high')
      world.advance(2)
      r.runRollers({})
      const center = () => {
        const [s] = r.held
        return add(s.position, rotate(s.rotation, spool.center!))
      }
      const height = center()[1]
      const target = center()[0] + 0.11 - 0.006
      let available = r.deflections.reduce((sum, d) => sum + d.kinetic + d.elastic, 0)
      let x = 0.8
      // Only the ram moves. Its impulse is the change of horizontal
      // momentum less the force the gripper applied to the spool.
      const step = (next: number) => {
        const before = r.held[0].velocity[0]
        const pose = { position: [next, 0, 0] as const, rotation: identity }
        world.move('ram', pose)
        world.step()
        saved?.move('ram', pose)
        saved?.step()
        const after = r.held[0].velocity[0]
        const j = spool.mass * (after - before) + r.gripLoads[0].impulse[0]
        available += Math.max(0, j * (next - x) * rate)
        x = next
        return spool.mass * (0.5 * after ** 2 + gravity * (center()[1] - height))
      }
      for (let i = 1; i <= rate / 2; i++) step(0.8 + ((target - 0.8) * i * 2) / rate)
      world.advance(0.5)
      expect(-r.gripLoads[0].impulse[0] * rate).toBeGreaterThan(20)
      saved = world.fork()
      for (let i = 1; i <= rate / 4; i++) {
        const energy = step(Math.min(0.8, target + (1.5 * i) / rate))
        expect(energy).toBeLessThan(available + 1e-4)
      }
      expect(saved.hash()).toBe(world.hash())
    } finally {
      saved?.free()
      world.free()
    }
  }
})
