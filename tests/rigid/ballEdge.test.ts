import { expect, test } from 'bun:test'
import {
  gravity,
  loadPhysics,
  RigidWorld,
  turn,
  type PieceSpec,
  type Fixture,
  type Vec3,
} from '../../shared/physics/rigid'
import { add, cross, dot, length } from '../../shared/physics/rigid/math'

await loadPhysics()

const radius = 0.1
const mass = 0.2
const moment = 0.4 * mass * radius ** 2
const ball: PieceSpec = {
  body: [{ shape: { type: 'ball', radius } }],
  mass,
  inertia: [moment, moment, moment],
  material: { friction: 0, restitution: 0.9 },
  skin: { stiffness: 4500, firm: 0.025, relaxation: 0.006 },
}
const plate = (id: string, angle = 0): Fixture => ({
  id,
  rotation: turn([0, 0, 1], angle),
  parts: [{ shape: { type: 'box', half: [1, 0.05, 1] }, at: [0, -0.05, 0] }],
})
const floor = plate('floor')
const step: Fixture = {
  id: 'step',
  parts: [{ shape: { type: 'box', half: [0.1, 0.01, 1] }, at: [-0.1, 0.01, 0] }],
}
const rates = [60, 120, 240, 480]
const flight = (speed: number, gap: number) =>
  (2 * gap) / (speed + Math.sqrt(speed ** 2 + 2 * gravity * gap))

test('a floor rebound clears the nearby edge in either fixture order', () => {
  // At floor contact a 100 mm radius ball clears a 20 mm lip if X exceeds 60 mm.
  // Both colliders start inside the ordinary 20 mm prediction range.
  const t = flight(5, 0.01)
  for (const rate of rates)
    for (const sweptBalls of [false, true]) {
      const results = []
      for (const fixtures of [
        [floor, step],
        [step, floor],
      ]) {
        const w = new RigidWorld({ pieces: { ball }, fixtures, rate, sweptBalls })
        try {
          const b = w.get(w.add('ball', { position: [0.061, 0.11, 0], velocity: [0, -5, 0] }))!
          const initial = w.energy()
          w.step()
          expect(w.energy()).toBeLessThan(initial)
          expect(
            w
              .contacts(b.id)
              .filter((c) => c.force > 0)
              .map((c) => c.other.id),
          ).toEqual(['floor'])
          expect(b.velocity[0]).toBeCloseTo(0, 4)
          expect(b.velocity[1]).toBeCloseTo(0.9 * (5 + gravity * t) - gravity * (w.dt - t), 4)
          expect(length(...b.spin)).toBeLessThan(1e-4)
          results.push(b.velocity)
        } finally {
          w.free()
        }
      }
      expect(results[0]).toEqual(results[1])
    }
})

test('a step hit uses the lip normal at impact and applies shear once', () => {
  // X is 55 mm outside the lip. The edge reverses the fall before the floor is reached.
  const spin: Vec3 = [3, 4, -8],
    velocity: Vec3 = [0, -5, 0.45]
  const n: Vec3 = [-0.55, -Math.sqrt(1 - 0.55 ** 2), 0]
  const t = flight(5, 0.11 - (0.02 - radius * n[1]))
  for (const rate of rates)
    for (const fixtures of [
      [floor, step],
      [step, floor],
    ]) {
      const w = new RigidWorld({
        pieces: { ball: { ...ball, material: { friction: 0.35, restitution: 0.9 } } },
        fixtures,
        rate,
      })
      try {
        const b = w.get(w.add('ball', { position: [0.055, 0.11, 0], velocity, spin }))!
        const initial = w.energy()
        w.step()
        expect(w.energy()).toBeLessThan(initial)
        const contacts = w.contacts(b.id).filter((c) => c.force > 0)
        expect(contacts.map((c) => c.other.id)).toEqual(['step'])
        expect(length(...add(contacts[0].normal, n, -1))).toBeLessThan(2e-5)
        expect(contacts[0].at[0]).toBeCloseTo(0, 5)
        expect(contacts[0].at[1]).toBeCloseTo(0.02, 5)
        const delta = add(add(b.velocity, velocity, -1), [0, gravity, 0], w.dt)
        const load = contacts[0].force * w.dt
        expect(load).toBeCloseTo(1.9 * mass * dot(add(velocity, [0, -gravity, 0], t), n), 4)
        expect(-mass * dot(delta, n)).toBeCloseTo(load, 4)
        const angular = add(spin, cross(n, delta), (mass * radius) / moment)
        expect(length(...add(b.spin, angular, -1))).toBeLessThan(0.002)
        const slip = add(add(b.velocity, [0, gravity, 0], w.dt - t), cross(b.spin, n), radius)
        expect(length(...cross(slip, n))).toBeLessThan(0.001)
      } finally {
        w.free()
      }
    }
})

test('a ball can reach two different faces in the same tick and retain both impulses across a save', () => {
  const wall = plate('wall', -Math.PI / 2)
  for (const rate of [60, 120, 240])
    for (const fixtures of [
      [wall, floor],
      [floor, wall],
    ]) {
      const w = new RigidWorld({ pieces: { ball }, fixtures, rate, sweptBalls: true })
      try {
        const b = w.get(w.add('ball', { position: [0.11, 0.115, 0], velocity: [-5, -4, 1] }))!
        w.step()
        expect(b.velocity[0]).toBeCloseTo(4.5, 4)
        const t = flight(4, 0.015)
        expect(b.velocity[1]).toBeCloseTo(0.9 * (4 + gravity * t) - gravity * (w.dt - t), 4)
        expect(b.velocity[2]).toBeCloseTo(1, 4)
        expect(w.knocks.map((k) => k.other.id)).toEqual(['wall', 'floor'])
        expect(w.contacts(b.id).map((k) => k.other.id)).toEqual(['wall', 'floor'])
        expect(w.touching(b.id).map((k) => k.id)).toEqual(['wall', 'floor'])
        const copy = w.fork()
        try {
          expect(copy.contacts(b.id)).toEqual(w.contacts(b.id))
          w.step()
          copy.step()
          expect(copy.hash()).toBe(w.hash())
          expect(w.knocks).toHaveLength(0)
          expect(w.contacts(b.id).some((c) => c.force > 0)).toBe(false)
        } finally {
          copy.free()
        }
      } finally {
        w.free()
      }
    }
})

test('a symmetric landing loads both slopes without lateral deflection', () => {
  for (const [angle, speed] of [
    [0.49, 5],
    [0.05, 5],
    [0.49, 0.4],
  ]) {
    const a = plate('left', -angle),
      b = plate('right', angle)
    for (const fixtures of [
      [a, b],
      [b, a],
    ])
      for (const rate of rates) {
        const w = new RigidWorld({ pieces: { ball }, fixtures, rate })
        try {
          const t = w.dt / 2
          const p = w.get(
            w.add('ball', {
              position: [0, radius / Math.cos(angle) + speed * t + (gravity * t * t) / 2, 0],
              velocity: [0, -speed, 0],
            }),
          )!
          w.step()
          expect(p.velocity[0]).toBeCloseTo(0, 4)
          expect(p.velocity[1]).toBeCloseTo(0.9 * (speed + gravity * t) - gravity * (w.dt - t), 4)
          const hits = w.contacts(p.id)
          expect(hits).toHaveLength(2)
          for (const hit of hits)
            expect(2 * Math.cos(angle) * hit.force * w.dt).toBeCloseTo(
              1.9 * mass * (speed + gravity * t),
              4,
            )
        } finally {
          w.free()
        }
      }
  }
})

test('a perfectly elastic rebound reverses drag for the remaining flight', () => {
  const drag = 0.015
  const piece = { ...ball, drag, material: { friction: 0, restitution: 1 } }
  const speed = 8
  for (const rate of rates)
    for (const fixtures of [
      [floor, step],
      [step, floor],
    ]) {
      const w = new RigidWorld({ pieces: { ball: piece }, fixtures, rate })
      try {
        const b = w.get(w.add('ball', { position: [0.061, 0.102, 0], velocity: [0, -speed, 0] }))!
        const initial = w.energy()
        w.step()
        const slow = (v: number, duration: number) => v / (1 + (drag * v * duration) / mass)
        const acceleration = gravity + (slow(speed, w.dt) - speed) / w.dt
        const impact = Math.sqrt(speed ** 2 + 2 * acceleration * 0.002)
        const left = w.dt - 0.004 / (impact + speed)
        expect(w.energy()).toBeLessThan(initial)
        expect(b.velocity[1]).toBeCloseTo(slow(impact, left) - gravity * left, 4)
        expect(
          w
            .contacts(b.id)
            .filter((c) => c.force > 0)
            .map((c) => c.other.id),
        ).toEqual(['floor'])
      } finally {
        w.free()
      }
    }
})

test('two simultaneous frictional impulses preserve both rebounds and momentum about the contact line', () => {
  const angle = 0.49,
    t = flight(5, 0.01)
  const material = { friction: 0.65, restitution: 0.9 }
  const surfaces = {
    left: { friction: 0.1, restitution: 0.85 },
    right: { friction: 0.8, restitution: 0.98 },
  }
  const walls = (['left', 'right'] as const).map((id, i) => {
    const wall = plate(id, i ? angle : -angle)
    return { ...wall, parts: wall.parts.map((p) => ({ ...p, surface: id })) }
  })
  const spin: Vec3 = [15, -20, -37]
  const incoming: Vec3 = [0, -5 - gravity * t, 0.65]
  for (const rate of rates) {
    const results = []
    for (const fixtures of [walls, [...walls].reverse()]) {
      const w = new RigidWorld({
        rate,
        fixtures,
        surfaces,
        pieces: { ball: { ...ball, material } },
      })
      try {
        const b = w.get(
          w.add('ball', {
            position: [0, radius / Math.cos(angle) + 0.01, 0],
            velocity: [0, -5, 0.65],
            spin,
          }),
        )!
        const initial = w.energy()
        w.step()
        expect(w.energy()).toBeLessThan(initial)
        const hits = w.contacts(b.id).filter((q) => q.force > 0)
        expect(hits).toHaveLength(2)
        const outgoing = add(b.velocity, [0, gravity, 0], w.dt - t)
        for (const hit of hits) {
          const surface = surfaces[hit.other.id as keyof typeof surfaces]
          expect(dot(outgoing, hit.normal)).toBeCloseTo(
            -dot(incoming, hit.normal) * material.restitution * surface.restitution,
            4,
          )
        }
        const axis = add(hits[1].normal, hits[0].normal, -1)
        const change = add(b.spin, spin, -1)
        expect(length(...change)).toBeGreaterThan(0.01)
        const turn = add(
          add([0, 0, 0], change, moment),
          cross(hits[0].normal, add(outgoing, incoming, -1)),
          -mass * radius,
        )
        expect(Math.abs(dot(turn, axis))).toBeLessThan(1e-6)
        results.push([b.velocity, b.spin])
      } finally {
        w.free()
      }
    }
    expect(results[0]).toEqual(results[1])
  }
})

test('a second ball stock selects its calibrated floor without a duplicate surface', () => {
  const carpet = { ...floor, parts: floor.parts.map((p) => ({ ...p, surface: 'carpet' })) }
  const surfaces = { carpet: { friction: 1, restitution: 1 } }
  const soft = { ...ball, surfaceRestitution: { carpet: 0.55 } }
  for (const warm of [false, true])
    for (const fixtures of [
      [carpet, step],
      [step, carpet],
    ]) {
      const w = new RigidWorld({ rate: 120, pieces: { ball, soft }, fixtures, surfaces })
      try {
        w.add('ball', { position: [0, 1, 0] })
        if (warm) w.step()
        const b = w.get(w.add('soft', { position: [0.061, 0.11, 0], velocity: [0, -5, 0] }))!
        w.step()
        const t = flight(5, 0.01)
        expect(
          w
            .contacts(b.id)
            .filter((q) => q.force > 0)
            .map((q) => q.other.id),
        ).toEqual(['floor'])
        expect(b.velocity[0]).toBeCloseTo(0, 4)
        expect(b.velocity[1]).toBeCloseTo(0.55 * (5 + gravity * t) - gravity * (w.dt - t), 4)
      } finally {
        w.free()
      }
    }
})
