import { expect, test } from 'bun:test'
import { makeSimulation, type Alliance, type GameField } from '../shared/game'
import type { PieceState, RigidWorld, Vec3 } from '../shared/physics/rigid'
import { draw } from '../shared/sim'
import { field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { Counters } from '../src/2026/hub'
import {
  across,
  along,
  center,
  ends,
  halfHub,
  hub,
  inch,
  length,
  outpost,
  rim,
  sign,
  throat,
} from '../src/2026/measurements'
import { counterLane, inCounter, lip } from '../src/2026/returns'
import { beamS, deckPoint, lanes } from '../src/2026/counter'
import { capacity, chuteDoors, stage, stageOutpost } from '../src/2026/supply'

function practice<T>(
  exercise: (world: RigidWorld, counters: Counters) => T,
  place: GameField = field,
) {
  const sim = makeSimulation(place, pieces)
  try {
    return exercise(sim.world, new Counters(37))
  } finally {
    sim.free()
  }
}

function tick(world: RigidWorld, counters: Counters) {
  const balls = world.pieces
  counters.move(world, balls)
  world.step()
  counters.observe(world, balls)
  for (const p of balls) {
    if (p.gate !== undefined || p.holder !== undefined || world.get(p.id) !== p)
      throw Error('Fuel ' + p.id + ' is no longer the same loose body at ' + world.time)
  }
  return balls
}

function drop(world: RigidWorld, side: Alliance, z = center) {
  return world.add('fuel', {
    position: [along(side, hub), rim + 0.001, across(side, z)],
    velocity: [0, -1.6, 0],
  })
}

test('both ends and the neutral zone start with 456 loose Fuel before the six robot preloads', () => {
  const setup = (seed: number) =>
    practice((world) => {
      stage(world, seed)
      const stock = world.pieces
      expect(stock).toHaveLength(504 - 6 * 8)
      expect(stock.every((b) => b.gate === undefined && b.holder === undefined)).toBe(true)
      for (const side of ends) {
        const home = (p: Readonly<PieceState>) => along(side, p.position[0])
        expect(stock.filter((b) => home(b) < 0)).toHaveLength(24)
        expect(stock.filter((b) => home(b) > 0 && home(b) < 0.7)).toHaveLength(24)
      }
      expect(stock.filter((b) => Math.abs(b.position[0] - length / 2) < 1)).toHaveLength(360)
      return world.hash()
    })
  expect(capacity).toBe(16)
  const initial = setup(51)
  expect(setup(51)).toBe(initial)
  expect(setup(19)).not.toBe(initial)
  // The bench still needs a pickup location for either alliance.
  expect(field.feeders).toHaveLength(2)
  for (const f of field.feeders!) {
    expect(f.gate).toBeUndefined()
    expect(f.at[1]).toBe(radius)
    expect(f.velocity).toBeUndefined()
  }
})

test('the closed arms carry the load, then gravity empties the outposts through real openings', () => {
  practice((w, c) => {
    const stock = ends.flatMap((side) =>
      stageOutpost(w, side).map((id) => ({ side, ball: w.get(id)! })),
    )
    const start = w.energy()
    const released = new Set<number>()
    const contacts = new Set<number>()
    let loaded = 0
    while (w.time < 12) {
      tick(w, c)
      for (const { side, ball } of stock) {
        if (w.time === 2) {
          for (const { other } of w.contacts(ball.id)) {
            if (other.type === 'piece') contacts.add(ball.id)
            if (other.type === 'fixture' && other.id === side + '-door') loaded++
          }
        }
        if (along(side, ball.position[0]) > 0.1) released.add(ball.id)
      }
      if (w.time === 3) {
        expect(released.size).toBe(0)
        expect(contacts.size).toBe(48)
        expect(loaded).toBeGreaterThanOrEqual(10)
        expect(w.energy()).toBeLessThanOrEqual(start + 0.001)
      }
      if (w.time === 4) {
        expect(released.size).toBeGreaterThan(0)
        expect(released.size).toBeLessThan(48)
      }
      if (w.time === 3 || w.time === 4 || w.time === 12)
        for (const side of ends) {
          const id = side + '-door'
          expect(w.fixturePose(id).rotation).toEqual(chuteDoors(w.time)[id].rotation)
        }
    }
    expect(released.size).toBe(48)
    expect(w.pieces).toHaveLength(48)
    expect(w.energy()).toBeLessThan(start / 4)
    expect(c.processed).toEqual({ blue: 0, red: 0 })
  })
  // Remove one arm. Gravity alone now empties its chute before opening time.
  practice(
    (w) => {
      const ids = stageOutpost(w, 'blue')
      w.advance(2.5)
      expect(ids.filter((id) => w.get(id)!.position[0] > 0.1).length).toBeGreaterThan(10)
    },
    { ...field, fixtures: field.fixtures.filter((f) => f.id !== 'blue-door') },
  )
}, 120000)

test('a low pass can enter the opposite side of the wall and stay in the outpost corral', () => {
  practice((w, c) => {
    const stock = ends.map((side) => {
      const id = w.add('fuel', {
        position: [along(side, 0.118), 0.12, across(side, outpost + 0.2)],
        velocity: [-2 * sign(side), 0.69, 0],
      })
      return { side, ball: w.get(id)! }
    })
    while (w.time < 8) tick(w, c)
    for (const { side, ball } of stock) {
      const x = along(side, ball.position[0])
      expect(x).toBeGreaterThan(-0.96)
      expect(x).toBeLessThan(-0.1)
      expect(ball.position[1]).toBeCloseTo(radius, 2)
      expect(
        w
          .contacts(ball.id)
          .some(({ other }) => other.type === 'fixture' && other.id === side + '-wall'),
      ).toBe(true)
    }
    expect(c.processed).toEqual({ blue: 0, red: 0 })
  })
})

test('the referee leaves exactly the same motion as a free run, from rim to carpet', () => {
  function trace(observed: boolean) {
    return practice((w, c) => {
      const pairs = ends.map((side) => ({ side, ball: w.get(drop(w, side))! }))
      const hashes: string[] = []
      const contact = new Set<number>(),
        counted = new Set<number>(),
        returned = new Set<number>()
      while (w.time < 2.75) {
        if (observed) tick(w, c)
        else w.step()
        hashes.push(w.hash())
        if (!observed) continue
        for (const { side, ball } of pairs) {
          const [x, y, z] = ball.position
          const u = along(side, x) - hub
          if (
            y < throat &&
            w
              .contacts(ball.id)
              .some(
                ({ other, normal }) =>
                  other.type === 'fixture' && other.id === side + '-hub' && normal[1] < -0.7,
              )
          )
            contact.add(ball.id)
          if (!c.processed[side]) {
            if (y < throat) expect(inCounter(side, ball.position)[0]).toBeLessThan(beamS)
            continue
          }
          if (!counted.has(ball.id)) {
            expect(contact.has(ball.id)).toBe(true)
            const [s, h, b] = inCounter(side, ball.position)
            expect(s).toBeGreaterThanOrEqual(beamS)
            expect(u).toBeLessThan(halfHub)
            expect(
              lanes.some((l) => Math.abs(h - l.h) * 0.0254 < radius && b > l.z[0] && b < l.z[1]),
            ).toBe(true)
            expect(ball.velocity[0] * sign(side)).toBeGreaterThan(0)
            expect(c.canCollect(ball.id)).toBe(false)
            counted.add(ball.id)
          }
          if (u > halfHub + radius && y < radius + 0.005 && c.canCollect(ball.id))
            returned.add(ball.id)
        }
      }
      if (observed) {
        expect(counted.size).toBe(2)
        expect(returned.size).toBe(2)
        expect(c.processed).toEqual({ blue: 1, red: 1 })
        expect(c.fuel).toEqual(c.processed)
        expect(c.autoFuel).toEqual(c.processed)
      }
      return hashes
    })
  }
  expect(trace(true)).toEqual(trace(false))
})

test('a rim-out, an entry below the rim and a backwards trip through the exit earn nothing', () => {
  function attempt(position: Vec3, velocity: Vec3) {
    return practice((w, c) => {
      const ball = w.get(w.add('fuel', { position, velocity }))!
      let below = false,
        rose = false,
        entered = false,
        left = false,
        backwards = -1,
        forwards = -1
      while (w.time < 4) {
        const a = inCounter('blue', ball.position)
        tick(w, c)
        const b = inCounter('blue', ball.position)
        if (a[0] >= beamS && b[0] < beamS) backwards = counterLane(b, a, radius)
        if (backwards >= 0 && a[0] < beamS && b[0] >= beamS) forwards = counterLane(a, b, radius)
        const [x, y] = ball.position
        if (y < rim) below = true
        else if (below) rose = true
        if (y < throat && inCounter('blue', ball.position)[0] < beamS) entered = true
        if (entered && x > hub + halfHub && y > lip) left = true
      }
      expect(c.processed).toEqual({ blue: 0, red: 0 })
      expect(c.fuel).toEqual(c.processed)
      return { rose, left, backwards, forwards }
    })
  }
  // Clear the far edge again after touching a sloping sheet. A slower
  // 7 m/s shot from the centre stays in the calibrated thin funnel.
  expect(attempt([hub + 0.2, rim + 0.01, center], [9, -0.2, 0]).rose).toBe(true)
  expect(attempt([hub, 1.57, center], [0, 0, 0]).left).toBe(true)
  // Shoot up the slope fast enough to pass the eye and load the powered
  // wheels. The same loose ball must cross the same eye again on its way out.
  const rebound = attempt([hub + halfHub + 0.1, 0.845, center + 5.26 * inch], [-5.5, 1.4, 0])
  expect(rebound.backwards).toBe(1)
  expect(rebound.forwards).toBe(1)
  expect(rebound.left).toBe(true)
})

function obstructed(x: number): GameField {
  return {
    ...field,
    fixtures: [
      ...field.fixtures,
      {
        id: 'test-obstruction',
        moving: true,
        at: [x, 1, center],
        parts: [
          {
            shape: { type: 'box', half: [0.01, 0.23, 0.56] },
            surface: 'hdpe',
          },
        ],
      },
    ],
  }
}

test('a blocked queue stays put until there is physical clearance, even after six seconds', () => {
  const x = deckPoint(beamS, 3, 0)[0] - 0.045
  practice((w, c) => {
    const stock = [-0.17, 0, 0.17].map((z) => w.get(drop(w, 'blue', center + z))!)
    while (w.time < 6) tick(w, c)
    expect(c.processed.blue).toBe(0)
    expect(c.fuel.blue).toBe(0)
    expect(stock.every((p) => p.position[1] < throat && p.position[1] > lip)).toBe(true)
    expect(
      stock.some((p) =>
        w
          .contacts(p.id)
          .some(({ other }) => other.type === 'fixture' && other.id === 'test-obstruction'),
      ),
    ).toBe(true)
    // Lift the obstruction. No contact or pose command targets Fuel.
    while (w.time < 10) {
      if (w.time < 7)
        w.move('test-obstruction', {
          position: [x, 1 + 0.55 * (w.time + w.dt - 6), center],
          rotation: [0, 0, 0, 1],
        })
      tick(w, c)
    }
    expect(c.processed.blue).toBe(3)
    expect(stock.every((p) => p.position[0] > hub + halfHub)).toBe(true)
  }, obstructed(x))
})

test('a post-counter impact can rebound through the beam without scoring twice', () => {
  const beam = beamS
  practice(
    (w, c) => {
      const ball = w.get(drop(w, 'blue'))!
      let forward = 0,
        backward = 0
      while (w.time < 2) {
        const before = inCounter('blue', ball.position)[0]
        tick(w, c)
        const after = inCounter('blue', ball.position)[0]
        if (before < beam && after >= beam) forward++
        if (before >= beam && after < beam) backward++
      }
      expect(forward).toBeGreaterThanOrEqual(2)
      expect(backward).toBeGreaterThanOrEqual(1)
      expect(c.processed.blue).toBe(1)
      expect(c.fuel.blue).toBe(1)
      expect(c.canCollect(ball.id)).toBe(false)
    },
    obstructed(deckPoint(beamS, 3, 0)[0] + 0.09),
  )
})

test('activation and both assessment windows are sampled at the counter, including a relit Hub', () => {
  practice((w, c) => {
    function attempt(time: number, side: Alliance) {
      w.advance(time - w.time)
      const before = c.processed[side]
      drop(w, side)
      while (w.time < time + 1.8 && c.processed[side] === before) tick(w, c)
      expect(c.processed[side]).toBe(before + 1)
      return w.time
    }
    expect(attempt(20.1, 'blue')).toBeLessThan(23)
    expect(c.firstOff).toBe('blue')
    expect(attempt(22.8, 'blue')).toBeGreaterThan(23)
    expect(c.autoFuel.blue).toBe(1)
    expect(attempt(33.1, 'blue')).toBeLessThan(36)
    expect(c.fuel.blue).toBe(3)
    attempt(36.1, 'blue')
    expect(c.fuel.blue).toBe(3)
    attempt(38, 'red')
    expect(c.fuel.red).toBe(1)
    expect(attempt(57.8, 'blue')).toBeGreaterThan(58)
    expect(c.fuel.blue).toBe(4)
    expect(attempt(162.8, 'red')).toBeGreaterThan(163)
    expect(c.fuel.red).toBe(2)
    expect(attempt(165.8, 'red')).toBeGreaterThan(166)
    expect(c.fuel.red).toBe(2)
    expect(c.processed).toEqual({ blue: 5, red: 3 })
  })
}, 120000)

test('overlapping volleys share the deck, contact each other and return through all four lanes', () => {
  practice((w, c) => {
    const stock = new Map<number, Alliance>()
    const passed = new Map<number, number>(),
      returned = new Set<number>(),
      channels = { blue: new Set<number>(), red: new Set<number>() }
    let collisions = 0,
      peak = 0
    const spacing = w.rate / 20
    for (let i = 0; i < w.rate * 7; i++) {
      const number = stock.size / 2
      if (number < 48 && i === Math.round(number * spacing))
        for (const side of ends) {
          const id = w.add('fuel', {
            position: [
              along(side, hub + ((number % 3) - 1) * 0.19),
              rim + 0.04,
              across(side, center + (number % 2 ? 0.055 : -0.055)),
            ],
            velocity: [sign(side) * 0.5, -3.3, 0],
          })
          stock.set(id, side)
        }
      const balls = tick(w, c)
      let queued = 0
      for (const {
        id,
        position: [x, y],
      } of balls) {
        const side = stock.get(id)!
        if (y < throat && y > lip && Math.abs(along(side, x) - hub) < halfHub) queued++
        const channel = c.outlet(id)
        if (channel !== undefined) passed.set(id, channel)
        if (!returned.has(id) && along(side, x) > hub + halfHub) {
          expect(passed.has(id)).toBe(true)
          returned.add(id)
          channels[side].add(passed.get(id)!)
        }
      }
      peak = Math.max(peak, queued)
      for (const { at, other } of w.knocks)
        if (other.type === 'piece' && at[1] > lip && at[1] < throat) collisions++
    }
    expect(peak).toBeGreaterThan(12)
    expect(collisions).toBeGreaterThan(20)
    expect(w.pieces).toHaveLength(96)
    expect(passed.size).toBe(c.processed.blue + c.processed.red)
    expect(returned.size).toBe(96)
    for (const side of ends) expect(channels[side]).toEqual(new Set([0, 1, 2, 3]))
    expect(c.fuel).toEqual({ blue: 48, red: 48 })
  })
}, 120000)

test('varied shots take different times to count and some roll beyond midfield', () => {
  practice((w, c) => {
    // Reproducible timing trial in docs/2026/returns.md. The seed varies
    // only the incoming shot. Contacts determine exit time, speed and lane.
    const entered = new Map<number, number>()
    const counted = new Map<number, number>()
    const exited = new Set<number>()
    const acrossMidfield = new Set<number>()
    const delays: number[] = []
    let n = 0
    for (let i = 0; i < 12 * w.rate; i++) {
      if (n < 48 && i === Math.round(n * 0.115 * w.rate)) {
        const sample = (j: number) => draw(83, 12 * n + j)
        w.add('fuel', {
          position: [
            hub + (sample(1) - 0.5) * 0.58,
            rim + 0.035,
            center + (sample(2) - 0.5) * 0.58,
          ],
          velocity: [1 + 2.7 * sample(3), -1.3 - 3.3 * sample(4), 3.6 * (sample(5) - 0.5)],
        })
        n++
      }
      const heights = w.pieces.map((p) => p.position[1])
      for (const [j, ball] of tick(w, c).entries()) {
        const {
          id,
          position: [x, y],
        } = ball
        if (heights[j] >= rim && y < rim)
          entered.set(id, w.time - (w.dt * (rim - y)) / (heights[j] - y))
        if (!counted.has(id) && !c.canCollect(id)) {
          counted.set(id, w.time)
          delays.push(w.time - entered.get(id)!)
        }
        if (!exited.has(id) && x > hub + halfHub) {
          expect(counted.get(id)).toBeLessThan(w.time)
          exited.add(id)
        }
        if (x >= length / 2) acrossMidfield.add(id)
      }
    }
    expect(c.processed).toEqual({ blue: 48, red: 0 })
    expect(exited.size).toBe(48)
    expect(acrossMidfield.size).toBeGreaterThan(0)
    expect(acrossMidfield.size).toBeLessThan(exited.size)
    // Compare the sample mean with the Week 0 timing study.
    const mean = delays.reduce((a, b) => a + b, 0) / delays.length
    expect(Math.abs(mean - 1.32)).toBeLessThan(0.3)
    expect(Math.max(...delays) - Math.min(...delays)).toBeGreaterThan(1)
  })
}, 120000)

test('a tray rolls low misses back over either rail and higher misses stay on the venue floor', () => {
  practice((w, c) => {
    const stock = ends.map((side) => {
      const toss = (x: number, y: number, speed: number) =>
        w.get(
          w.add('fuel', {
            position: [x, y, across(side, 0.09)],
            velocity: [0, 0, -sign(side) * speed],
          }),
        )!
      return { side, low: toss(8, 1, 2), high: toss(1.9, 3.35, 3), outside: false, contact: false }
    })
    while (w.time < 5) {
      tick(w, c)
      for (const p of stock) {
        if (across(p.side, p.low.position[2]) < 0) p.outside = true
        if (
          w
            .contacts(p.low.id)
            .some(({ other }) => other.type === 'fixture' && other.id === 'catch-trays')
        )
          p.contact = true
      }
    }
    for (const { side, low, high, outside, contact } of stock) {
      expect(outside && contact).toBe(true)
      expect(across(side, low.position[2])).toBeGreaterThan(0)
      expect(low.position[1]).toBeCloseTo(radius, 2)
      expect(across(side, high.position[2])).toBeLessThan(0)
      expect(high.position[1]).toBeCloseTo(radius - 0.035, 2)
    }
    expect(w.pieces).toHaveLength(4)
    expect(c.processed).toEqual({ blue: 0, red: 0 })
  })
})
