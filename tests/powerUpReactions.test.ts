import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { gravity, loadPhysics, turn, type PieceState } from '../shared/physics/rigid'
import { compose, conjugate, multiply, rotate } from '../shared/physics/rigid/math'
import { Balance } from '../src/2018/balance'
import { pieces } from '../src/2018/cubes'
import { center, cubeHeight as h, inch, trayHalfZ } from '../src/2018/dimensions'
import { field } from '../src/2018/field'
import { Scorekeeper } from '../src/2018/scoring'

await loadPhysics()

const rates = [60, 120, 240]

test('a tumbling crate and a fast slide retain the loaded contacts on the scale', () => {
  for (const rate of rates)
    for (const tumble of [true, false]) {
      const sim = makeSimulation({ ...field, rate }, pieces)
      try {
        const { world } = sim
        const b = new Balance('scale', 1)
        const { x, y, radius } = b.beam
        const r = radius - trayHalfZ
        const id = world.add(
          'powerCube',
          tumble
            ? {
                position: [x, y + h / 2 + 0.33, center + r + 0.18],
                velocity: [0, 0, -1.8],
                spin: [2.3, -1.9, 3.7],
                rotation: multiply(
                  turn([1, 0, 0], 0.35),
                  multiply(turn([0, 1, 0], 0.22), turn([0, 0, 1], -0.38)),
                ),
              }
            : {
                position: [x, y + h / 2 + 0.025, center + r - 0.22],
                velocity: [0, -0.3, 3.2],
                rotation: turn([1, 0, 0], 0.08),
              },
        )
        let loaded = 0
        // No outside support in this window. An upward impulse of this
        // size cannot come from drag, even as the crate passes a corner.
        for (let i = 0; i < rate * 0.3; i++) {
          const before = world.get(id)!.velocity[1]
          sim.step([])
          b.read(world)
          if (world.get(id)!.velocity[1] - before + gravity / rate < 0.06) continue
          expect(
            world
              .contacts(id)
              .some(
                ({ other, force }) => other.type === 'fixture' && other.id === b.id && force > 0,
              ),
          ).toBeTrue()
          loaded++
        }
        expect(loaded).toBeGreaterThan(0)
      } finally {
        sim.free()
      }
    }
})

test('a glancing collision transfers angular momentum without granting support to the flying crate', () => {
  for (const rate of rates) {
    const sim = makeSimulation({ ...field, rate }, pieces)
    try {
      const { world } = sim
      const b = new Balance('scale', 1)
      const { x, y, radius } = b.beam
      const z = center + radius - trayHalfZ
      const base = world.add('powerCube', { position: [x, y + h / 2 + 0.001, z] })
      const other = world.add('powerCube', {
        position: [x, y + h / 2 + 0.14, z + 0.34],
        velocity: [0, -0.1, -2.4],
        spin: [1.3, 0, 0],
      })
      const aboutShaft = (p: Readonly<PieceState>) => {
        const { mass, inertia, drag = 0 } = world.pieceSpec(p.id)
        const [, vy, vz] = p.velocity
        const [a, d, c] = rotate(conjugate(p.rotation), p.spin)
        const spin = rotate(p.rotation, [a * inertia[0], d * inertia[1], c * inertia[2]])[0]
        const dy = p.position[1] - y - 7.5 * inch,
          dz = p.position[2] - center
        const orbital = mass * (dy * vz - dz * vy)
        const speed = Math.hypot(...p.velocity)
        const loss = speed < 0.05 ? 0 : 1 - 1 / (1 + (drag * speed) / (mass * rate))
        return { L: orbital + spin, weight: mass * gravity * dz, drag: -loss * orbital }
      }
      const angle = () => 2 * Math.atan2(b.pose.rotation[0], b.pose.rotation[3])
      let omega = 0,
        sideHit = false,
        pending = 0,
        drift = 0,
        traded = 0,
        worst = 0
      // All bodies are clear of the stops, fence, floor and robot.
      for (let i = 0; i < rate * 0.28; i++) {
        const before = world.pieces.map(aboutShaft)
        const theta = angle()
        sim.step([])
        const after = world.pieces.map(aboutShaft)
        b.read(world)
        const next = world.joints.get('scale')!.state.velocity
        const beam = 170 * (next - omega) + (90 * Math.sin(theta) + 30 * omega) / rate
        const crates = after.reduce(
          (j, p, k) =>
            j + p.L - before[k].L - (p.weight + before[k].weight) / (2 * rate) - before[k].drag,
          0,
        )
        // The arm feels what the crates did in the tick before.
        drift += beam + pending
        worst = Math.max(worst, Math.abs(drift))
        traded += Math.abs(beam)
        pending = crates
        omega = next
        if (
          world
            .contacts(other)
            .some(
              ({ other: p, normal, force }) =>
                p.type === 'piece' && p.id === base && Math.abs(normal[1]) < 0.1 && force > 1,
            )
        ) {
          sideHit = true
          expect(b.supported.has(other)).toBeFalse()
        }
      }
      expect(sideHit).toBeTrue()
      // Contact points shift within a tick, so an impact loses a few percent.
      expect(worst).toBeLessThan(0.04 * traded)
    } finally {
      sim.free()
    }
  }
})

test('a second moving stack reverses the scale and a lifted top crate loses support', () => {
  for (const rate of rates) {
    const sim = makeSimulation({ ...field, rate }, pieces)
    try {
      const { world } = sim
      const b = new Balance('scale', 1)
      const { y, radius } = b.beam
      const arm = radius - trayHalfZ
      const add = (s: number, gap: number) =>
        world.add(
          'powerCube',
          compose(b.pose, {
            position: [0, h / 2 + gap, s * (arm + (s > 0 ? 0.14 : 0.17))],
            rotation: [0, 0, 0, 1],
          }),
        )
      const step = () => {
        sim.step([])
        b.read(world)
        b.judge(world.time)
      }
      add(1, 0.01)
      const top = add(1, h + 0.02)
      add(-1, 0.01)
      while (world.time < 4) step()
      expect(b.owner).toBe('blue')
      const far = add(-1, h + 0.1)
      while (world.time < 8) step()
      expect(b.supported.size).toBe(4)
      expect(b.supported.has(far)).toBeTrue()
      expect(b.height('red')).toBeLessThan(y)
      expect(world.take('blueHand', top)).toBeTrue()
      // Lift without twisting its bottom corner into the stack.
      const { position: start, rotation } = world.get(top)!
      for (let i = 1; i <= rate; i++) {
        world.present('blueHand', { position: [start[0], start[1] + i / rate, start[2]], rotation })
        step()
        expect(b.supported.has(top)).toBeFalse()
      }
      expect(b.owner).toBe('red')
      expect(b.supported.size).toBe(3)
      // Release the actual body again. No load is possible in flight.
      world.open('blueHand')
      for (let i = 0; i < rate / 5; i++) {
        step()
        expect(b.supported.has(top)).toBeFalse()
      }
      while (world.time < 11) step()
      expect(b.supported.has(top)).toBeTrue()
      expect(b.owner).toBeUndefined()
    } finally {
      sim.free()
    }
  }
})

test('interrupted switch ownership needs a fresh full second on every crossing', () => {
  for (const rate of rates) {
    const sim = makeSimulation({ ...field, rate }, pieces)
    try {
      const { world } = sim
      const ref = new Scorekeeper({ scale: 1, switch: 1 })
      const b = ref.beams.blue
      const { x, y, radius } = b.beam
      // Equal counts, with the two levers straddling plate centre.
      for (const sign of [-1, 1])
        world.add('powerCube', {
          position: [x, y + h / 2 + 0.01, center + sign * (radius - trayHalfZ) + 0.12],
        })
      let start = -1,
        claims = 0,
        points = 0,
        errors = 0
      for (let i = 0; i < 13 * rate; i++) {
        sim.step([])
        b.read(world)
        ref.update(world.time)
        if (b.height('blue') > 6 * inch) start = -1
        else if (start < 0) start = i
        const age = start < 0 ? 0 : i - start
        if (age === rate) claims++
        if (age >= rate && age % rate === 0) points += 2
        if (
          ref.owners.blue !== (age >= rate ? 'blue' : undefined) ||
          ref.totals.blue.ownership !== points
        )
          errors++
      }
      expect(claims).toBe(2)
      expect(errors).toBe(0)
    } finally {
      sim.free()
    }
  }
})
