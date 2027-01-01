import { afterEach, expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { gravity, loadPhysics, type RigidWorld, type Vec3 } from '../shared/physics/rigid'
import { add, dot } from '../shared/physics/rigid/math'
import { beamS, deckIn, deckPoint, lanes } from '../src/2026/counter'
import { arena, field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { HubPassages } from '../src/2026/hub'
import {
  across,
  along,
  center,
  ends,
  hub,
  inch,
  opening,
  rim,
  throat,
} from '../src/2026/measurements'
import { counterLane } from '../src/2026/returns'

await loadPhysics()

const worlds: RigidWorld[] = []
afterEach(() => {
  for (const w of worlds.splice(0)) w.free()
})

test('both Hubs use the powered 21 degree return with two independent CIMs', () => {
  for (const side of ends) {
    const f = field.fixtures.find((f) => f.id === side + '-hub')!
    expect(f.rollerDrives?.map((m) => m.shafts.length)).toEqual([1, 8])
    const shafts = f.rollers!.filter((r) => r.id !== 'drum')
    const bands = shafts.flatMap((r) => r.wheels.map((_, i) => r.treads?.[i]?.surface ?? r.surface))
    expect(bands.filter((s) => s === 'hardWheel')).toHaveLength(16)
    expect(bands.filter((s) => s === 'acetal')).toHaveLength(4)
  }
  const shelf = deckPoint(11.875, 0, 0)
  expect((shelf[0] - hub) / inch).toBeCloseTo(23.20957, 4)
  expect(shelf[1] / inch).toBeCloseTo(30.25125, 4)
  const p = deckIn(deckPoint(beamS, 5.17, 12.7))
  expect(p[0]).toBeCloseTo(4.125, 8)
  expect(p[1]).toBeCloseTo(5.17, 8)
  expect(p[2]).toBeCloseTo(12.7, 8)
})

test('Fuel rising near either Hub wall clips the side rail before reaching the roof', () => {
  // GE-26317-04 has a lower inside edge at y = 48, |z| = 21.51378 inches.
  // At 1/30 s the free sphere overlaps the rail by 10 mm and still clears the roof.
  for (const rate of [60, 120, 240]) {
    const w = makeSimulation({ ...field, rate }, pieces).world
    worlds.push(w)
    for (const side of ends) {
      for (const sign of [-1, 1]) {
        const z = across(side, center + sign * 19.5 * inch)
        const id = w.add('fuel', {
          position: [along(side, hub), 44 * inch, z],
          velocity: [0, 2, 0],
        })
        w.advance(1 / 30)
        const ball = w.get(id)!
        const dy = 48 * inch - ball.position[1]
        const dz = 21.51378 * inch - Math.abs(ball.position[2] - center)
        expect(Math.hypot(dy, dz)).toBeGreaterThan(radius - 0.002)
        expect(ball.velocity[2] * (z - center)).toBeLessThan(0)
        w.remove(id)
      }
    }
  }
})

test('the moving spacer between the fast wheels presses Fuel before either tire reaches it', () => {
  for (const rate of [240, 480]) {
    const w = makeSimulation({ ...field, rate }, pieces).world
    worlds.push(w)
    w.advance(0.3)
    for (const side of ends) {
      for (const [i, lane] of lanes.entries()) {
        // Along the fast shaft the nearest tread edge is 1.75 inches
        // above or below the centre. Compress just the stack by 0.25 mm.
        const gap = radius - 0.00025
        expect(Math.hypot(gap + (0.4375 - 0.98254) * inch, 1.75 * inch)).toBeGreaterThan(radius)
        const z = lane.z[1] - 0.4375 - gap / inch
        const [x, y, d] = deckPoint(0, 3.13, z)
        const id = w.add('fuel', { position: [along(side, x), y, across(side, d)] })
        const read = (speed: string) =>
          w.fieldRoller(side + '-hub', 'lane-' + (i + 1) + '-' + speed)
        const before = read('fast').speed
        w.step()
        expect(read('fast').load).toBeGreaterThan(0)
        expect(read('slow').load).toBe(0)
        expect(read('fast').speed).toBeLessThan(before)
        expect(w.get(id)!.velocity[0] * (side === 'blue' ? 1 : -1)).toBeGreaterThan(0)
        w.remove(id)
      }
    }
  }
})

test('a ball on one counter wheel slows all eight shafts, leaving the inlet and opposite Hub alone', () => {
  const place = arena({})
  const w = makeSimulation({ ...place, rate: 240 }, pieces).world
  worlds.push(w)
  w.advance(0.25)
  const control = w.fork()
  worlds.push(control)
  const id = w.add('fuel', { position: deckPoint(0, 3, 4.9) })
  w.step()
  control.step()
  const reading = (shaft: string) => w.fieldRoller('blue-hub', shaft)
  const shafts = place.fixtures.find((f) => f.id === 'blue-hub')!.rollers!.slice(1)
  const ratio = shafts.map((r) => reading(r.id).speed / r.speed)
  expect(Math.max(...ratio) - Math.min(...ratio)).toBeLessThan(1e-10)
  expect(reading('lane-2-slow').load).toBeGreaterThan(1)
  expect(reading('lane-4-fast').load).toBe(0)
  expect(reading('lane-4-fast').speed).toBeLessThan(
    control.fieldRoller('blue-hub', 'lane-4-fast').speed,
  )
  expect(reading('drum')).toEqual(control.fieldRoller('blue-hub', 'drum'))
  expect(w.fieldRoller('red-hub', 'lane-2-slow')).toEqual(
    control.fieldRoller('red-hub', 'lane-2-slow'),
  )
  expect(w.get(id)?.holder).toBeUndefined()
  const child = w.fork()
  worlds.push(child)
  for (let i = 0; i < 36; i++) {
    child.step()
    w.step()
    expect(child.hash()).toBe(w.hash())
  }
  w.driveFieldRoller('blue-hub', 'lane-3-fast', -0.25)
  expect(shafts.every((r) => reading(r.id).duty === -0.25)).toBe(true)
  expect(reading('drum').duty).toBe(1)
  expect(child.fieldRoller('blue-hub', 'lane-1-slow').duty).toBe(1)
})

test('the joint between the entry plate and counter deck cannot launch or reverse rolling Fuel', () => {
  for (const rate of [60, 120, 240]) {
    const w = makeSimulation({ ...arena({}), rate }, pieces).world
    worlds.push(w)
    w.advance(0.15)
    const id = w.add('fuel', { position: deckPoint(-12, 3, 5.2), velocity: [1.5, -0.55, 0] })
    const ball = w.get(id)!
    for (let i = 0; i < rate * 0.15; i++) {
      w.step()
      const [s, h] = deckIn(ball.position)
      if (s > -6.4) break
      expect(h * inch).toBeLessThan(radius + 0.003)
      expect(ball.velocity[0]).toBeGreaterThan(1.45)
      expect(ball.velocity[1]).toBeLessThan(0)
    }
    expect(deckIn(ball.position)[0]).toBeGreaterThan(-6.4)
  }
})

test('finite beams see the swept sphere at the crossing, with the last sensor inverted', () => {
  for (const [
    i,
    {
      h,
      beam: [lo, hi],
    },
  ] of lanes.entries()) {
    const mid = (lo + hi) / 2
    const cross = (height: number, z: number, r = radius) =>
      counterLane([beamS - 1, height - 1, z], [beamS + 1, height + 1, z], r)
    expect(cross(h, mid)).toBe(i)
    expect(cross(i === 3 ? 1.33 : 5.17, mid)).toBe(-1)
    expect(cross(h, i === 3 ? lo - 3 : hi + 3)).not.toBe(i)
    expect(cross(h, i === 3 ? lo - 0.5 : hi + 0.5)).toBe(i)
    expect(counterLane([beamS + 1, h, mid], [beamS - 1, h, mid], radius)).toBe(-1)
    expect(counterLane([beamS, h, mid], [beamS, h, mid], radius)).toBe(-1)
  }
  const seen = (r: number) =>
    counterLane([4, 1.33 + radius / inch, 5], [4.25, 1.33 + radius / inch, 5], r)
  expect(seen(0.0725)).toBe(-1)
  expect(seen(0.0775)).toBe(1)
})

test('both directions of play count each lane once through waits, removal and independent forks', () => {
  for (const side of ends)
    for (const [i, lane] of lanes.entries()) {
      const original = new HubPassages((s) => s)
      const z = (lane.beam[0] + lane.beam[1]) / 2
      const beyond = deckPoint(beamS + 0.5, 3.25, z)
      const near = deckPoint(beamS - 0.5, 3.25, z)
      const sample = ([x, y, b]: Vec3) => [
        { id: 123, kind: 'fuel', position: [along(side, x), y, across(side, b)] as Vec3 },
      ]
      const scores: string[] = []
      const move = (path: typeof original, a: Vec3, b: Vec3) => {
        path.begin(sample(a))
        path.finish(
          sample(b),
          (id, s) => scores.push(id + '/' + s),
          () => pieces.fuel.spec,
        )
      }
      const start: Vec3 = [hub, rim + 0.1, center]
      const drop: Vec3 = [hub, throat + 0.01, center]
      const inside: Vec3 = [hub, throat - 0.01, center]
      move(original, start, drop)
      move(original, drop, inside)
      move(original, inside, near)
      for (let j = 0; j < 500; j++) move(original, near, near)
      const fork = original.copy()
      const lost = original.copy()
      lost.begin([])
      move(lost, near, beyond)
      expect(scores).toEqual([])
      move(original, near, beyond)
      move(original, beyond, near)
      move(original, near, beyond)
      expect(scores).toEqual(['123/' + side])
      move(fork, near, beyond)
      expect(scores).toEqual(['123/' + side, '123/' + side])
      expect(counterLane(deckIn(near), deckIn(beyond), radius)).toBe(i)
    }
})

test('Fuel can cross beneath the aluminium throat without clipping the roof', () => {
  // GE-26315 ends at y = 56.316 in. After 50 ms the centre is near
  // |z| = 10.07, y = 53.52. The lip, riser and roof all clear the sphere.
  for (const rate of [60, 120, 240]) {
    const w = makeSimulation({ ...field, rate }, pieces).world
    worlds.push(w)
    for (const side of ends)
      for (const direction of [-1, 1]) {
        const z = across(side, center + direction * 8.2 * inch)
        const id = w.add('fuel', {
          position: [along(side, hub), 54 * inch, z],
          velocity: [0, 0, Math.sign(z - center) * 0.95],
        })
        w.advance(1 / 20)
        const ball = w.get(id)!
        expect(Math.abs(ball.position[2] - center)).toBeGreaterThan(10 * inch)
        expect(Math.abs(ball.velocity[2])).toBeGreaterThan(0.94)
        w.remove(id)
      }
  }
})

test('misses rebound downhill on the roof and rising Fuel stays below the light bars', () => {
  for (const rate of [60, 120, 240]) {
    const w = makeSimulation({ ...field, rate }, pieces).world
    worlds.push(w)
    for (const side of ends)
      for (const direction of [-1, 1]) {
        // Clear the funnel, then hit the 5° GE-26304 roof near its outer edge.
        const id = w.add('fuel', {
          position: [
            along(side, hub + 7 * inch),
            62 * inch,
            across(side, center + direction * 19.05 * inch),
          ],
          velocity: [0, -1.1, 0],
        })
        w.advance(1 / 15)
        const ball = w.get(id)!
        expect(ball.velocity[1]).toBeGreaterThan(0)
        expect(along(side, ball.position[0])).toBeGreaterThan(hub + 7 * inch)
        w.remove(id)

        // At this offset both the foot of the riser and the side rail clear
        // the sphere. The tilted light housing sends it toward the side rail.
        const up = w.add('fuel', {
          position: [
            along(side, hub - 5 * inch),
            46 * inch,
            across(side, center + direction * 17.95 * inch),
          ],
          velocity: [0, 2.65, 0],
        })
        w.advance(1 / 20)
        const rising = w.get(up)!
        expect(rising.velocity[1]).toBeLessThan(0)
        expect(Math.abs(rising.position[2] - center)).toBeGreaterThan(17.95 * inch)
        w.remove(up)
      }
  }
})

test('the six clear sheets end above the separate aluminium lip and leave the measured rim clear', () => {
  const f = field.fixtures.find((f) => f.id === 'blue-hub')!
  const sheets = f.parts.filter((p) => p.surface === 'thinPolycarbonate' && p.shape.type === 'hull')
  const plates = f.parts.filter(
    (p) =>
      p.surface === 'aluminum' &&
      p.shape.type === 'hull' &&
      p.shape.points.some((q) => Math.abs(q[1] - throat) < 1e-6),
  )
  expect(sheets).toHaveLength(6)
  expect(plates).toHaveLength(6)
  const inner = (parts: typeof sheets, y: number) => {
    // The two faces running parallel to X share the same apothem.
    const z = parts
      .flatMap((p) => (p.shape.type === 'hull' ? p.shape.points : []))
      .filter((q) => Math.abs(q[1] - y) < 1e-6 && Math.abs(q[0] - hub) < Math.abs(q[2] - center))
      .map((q) => Math.abs(q[2] - center) / inch)
    return Math.min(...z)
  }
  expect(inner(sheets, rim)).toBeCloseTo(20.863618, 5)
  expect(inner(sheets, 56.5 * inch)).toBeCloseTo(11.914689, 5)
  expect(inner(plates, throat)).toBeCloseTo(11.664689, 5)
  expect(inner(plates, throat - 0.125 * inch)).toBeCloseTo(11.664689, 5)
  const w = makeSimulation({ ...field, rate: 240 }, pieces).world
  worlds.push(w)
  const id = w.add('fuel', { position: [hub, rim + radius + 0.004, center + 20.863618 * inch] })
  w.step()
  expect(w.contacts(id).filter((c) => c.force > 0)).toHaveLength(0)
  w.advance(0.06)
  expect(w.get(id)!.position[1]).toBeGreaterThan(rim + radius - 0.005)
})

// A free ball approaches the face along its normal. Account for gravity
// before and after the estimated contact within the sampled tick.
function normalRebound(w: RigidWorld, at: Vec3, normal: Vec3, speed: number, phase: number) {
  const dt = (1 + phase) * w.dt
  const id = w.add('fuel', {
    position: add(add(at, normal, radius + speed * dt), [0, -gravity, 0], (dt * dt) / 2),
    velocity: add([0, gravity * dt, 0], normal, -speed),
  })
  const ball = w.get(id)!
  let elapsed = 0
  while (elapsed < 4 * w.dt && dot(ball.velocity, normal) < 0) {
    w.step()
    elapsed += w.dt
  }
  expect(w.contacts(id).some((k) => k.other.id === 'blue-hub' && k.force > 0)).toBe(true)
  const outbound = dot(ball.velocity, normal) + normal[1] * gravity * (elapsed - dt)
  w.remove(id)
  return outbound / speed
}

test('thin Hub faces absorb more normal speed than rigid polycarbonate stock', () => {
  // FIRST Field Tour, frames 616, 3269, 3291. The three fitted normal
  // rebound ratios span 0.24–0.34. Test the actual sloped sheets, including
  // late-in-tick impacts, with a margin for gravity and frame uncertainty.
  for (const rate of [60, 120, 240]) {
    const w = makeSimulation({ ...field, rate }, pieces).world
    worlds.push(w)
    for (const face of [-1, 1]) {
      const normal: Vec3 = [0, 0.5, (-face * Math.sqrt(3)) / 2]
      const at: Vec3 = [
        hub,
        (rim + 56.5 * inch) / 2,
        center + (face * (opening + 11.914689 * inch)) / 2,
      ]
      for (const speed of [2, 4, 6])
        for (const phase of [0.125, 0.375, 0.625, 0.875]) {
          expect(normalRebound(w, at, normal, speed, phase)).toBeWithin(0.23, 0.4)
        }
    }
  }
})

test('the thin 21° counter plate yields a weaker rebound than the textured Bump', () => {
  // The Field Tour view loses the departing ball behind the throat.
  // These are conditional bounds, not precisely measured spring rates.
  const normal: Vec3 = [Math.sin((21 * Math.PI) / 180), Math.cos((21 * Math.PI) / 180), 0]
  const at = deckPoint(-19, 0, 0)
  for (const rate of [60, 120, 240]) {
    const w = makeSimulation({ ...field, rate }, pieces).world
    worlds.push(w)
    for (const speed of [4.26, 4.7])
      for (const phase of [0.125, 0.375, 0.625, 0.875]) {
        expect(normalRebound(w, at, normal, speed, phase)).toBeWithin(0.28, 0.46)
      }
  }
})
