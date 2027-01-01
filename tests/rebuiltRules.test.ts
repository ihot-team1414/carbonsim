import { expect, test } from 'bun:test'
import { makeSimulation, type Alliance, type GameField } from '../shared/game'
import { distribution, landing } from '../shared/trial/trajectories'
import { checkField, checkPiece, type PieceState, type RigidWorld } from '../shared/physics/rigid'
import { rotate, turnBetween } from '../shared/physics/rigid/math'
import { checkRobot } from '../shared/robot'
import { radius } from '../src/2026/fuel'
import { season } from '../src/2026/game'
import { Counters } from '../src/2026/hub'
import { Indexer } from '../src/2026/indexer'
import {
  across,
  along,
  carpetAt,
  center,
  ends,
  halfHub,
  hub,
  inch,
  line,
  opening,
  peak,
  rim,
  run,
  sign,
  throat,
} from '../src/2026/measurements'
import { Camera, lane } from '../src/2026/pilot'
import { lip, inCounter, outletCrossing } from '../src/2026/returns'
import { beamS } from '../src/2026/counter'
import {
  active,
  countsAt,
  enabled,
  firstInactive,
  hubUntil,
  lights,
  period,
} from '../src/2026/rules'
import { stageOutpost } from '../src/2026/supply'

const { field, pieces, robot } = season

test('REBUILT uses a welded perimeter, actual hex mouth, obstacles and physical game stock', () => {
  expect(checkField({ ...field, pieces: { fuel: pieces.fuel.spec } })).toEqual([])
  expect(checkPiece(pieces.fuel.spec)).toEqual([])
  expect(checkRobot(robot)).toEqual([])
  expect(field.walls.bounds).toEqual([0, 651.22 * inch, 0, 317.688 * inch])
  expect(line).toBeCloseTo(158.61 * inch)
  expect(rim).toBeCloseTo(72 * inch)
  expect(2 * opening).toBeCloseTo(41.73 * inch)
  expect(2 * halfHub).toBeCloseTo(47 * inch)
  expect(pieces.fuel.spec.mass).toBeGreaterThanOrEqual(0.20321)
  expect(pieces.fuel.spec.mass).toBeLessThanOrEqual(0.2268)
  expect(pieces.fuel.spec.body[0].shape).toEqual({ type: 'ball', radius: 0.075 })
  expect(pieces.fuel.spec.drag).toBeCloseTo(0.5 * 1.2 * 0.63 * Math.PI * 0.075 ** 2, 5)
  const fixtures = new Set(field.fixtures.map((f) => f.id))
  for (const part of field.details ?? [])
    if (part.fixture && !fixtures.has(part.fixture)) throw Error(part.fixture)
  const lamps = new Set(field.details?.map((p) => p.light))
  for (const id in lights(0, 'blue')) expect(lamps.has(id)).toBe(true)
  for (const side of ends) {
    const z = across(side, lane(0))
    expect(carpetAt(along(side, hub), z)).toBeCloseTo(peak, 5)
    expect(carpetAt(along(side, hub), across(side, 0.7))).toBe(0)
    for (const end of [-1, 1]) {
      const top = (d: number) => carpetAt(along(side, hub + (end * d * run) / 2), z)
      expect((top(0.9) - top(1.1)) / (run / 10)).toBeCloseTo(Math.tan(Math.PI / 12), 4)
    }
  }
})

test('FMS assessment, Active Hub order, 3 s grace and the four shift boundaries', () => {
  expect([season.autoSeconds, season.duration, season.assessmentSeconds]).toEqual([23, 166, 3])
  expect([0, 20, 23, 33, 58, 83, 108, 133, 163, 166].map((t) => period(t, 'red').phase)).toEqual([
    'Auto',
    'Auto assessment',
    'Transition',
    'Shift 1',
    'Shift 2',
    'Shift 3',
    'Shift 4',
    'End game',
    'Final assessment',
    'Final',
  ])
  expect([19.99, 20, 22.99, 23, 162.99, 163].map(enabled)).toEqual([
    true,
    false,
    false,
    true,
    true,
    false,
  ])
  expect(firstInactive({ blue: 6, red: 5 }, 43)).toBe('blue')
  expect(firstInactive({ blue: 0, red: 2 }, 43)).toBe('red')
  const ties = Array.from({ length: 32 }, (_, seed) => firstInactive({ blue: 7, red: 7 }, seed))
  expect(new Set(ties).size).toBe(2)
  expect(firstInactive({ blue: 0, red: 0 }, 5)).toBe(ties[5])
  for (const off of ends) {
    const other = off === 'blue' ? 'red' : 'blue'
    expect(hubUntil(off, 23, off)).toBe(33)
    expect(hubUntil(other, 23, off)).toBe(58)
    expect(hubUntil(off, 108, off)).toBe(163)
    expect([0, 23, 32.99, 33, 58, 83, 108, 133, 163].map((t) => active(off, t, off))).toEqual([
      true,
      true,
      true,
      false,
      true,
      false,
      true,
      true,
      false,
    ])
    expect(
      [35.99, 36, 57.99, 58, 85.99, 86, 163, 166, 166.01].map((t) => countsAt(off, t, off)),
    ).toEqual([true, false, false, true, true, false, true, true, false])
    expect(countsAt(other, 60.99, off)).toBe(true)
    expect(countsAt(other, 61, off)).toBe(false)
    expect(
      Object.entries(lights(25, off)).some(
        ([id, v]) => id.startsWith(off + '-hub-') && v === 0xffffff,
      ),
    ).toBe(true)
    expect(lights(34, off)[off + '-hub-0']).toBeUndefined()
    expect(lights(34, off)[other + '-hub-0']).toBeDefined()
    expect(lights(164, off)[off + '-hub-0']).toBe(0xffffff)
    expect(lights(166, off)).toEqual({})
  }
})

test('the camera delivers delayed loose-ball measurements with bumper and field occlusion', () => {
  const s = makeSimulation(field, pieces)
  try {
    const w = s.world
    s.addRobot(robot, { x: 2.3, z: center, yaw: 0 })
    const teammate = s.addRobot(robot, { x: 2.3, z: center - 1.1, yaw: 0 })
    const camera = new Camera(81)
    w.add('fuel', { position: [hub + 1, 0.075, center] }) // behind the Hub
    w.add('fuel', { position: [2.3, 0.075, center - 2.3] }) // behind a teammate
    w.add('fuel', { position: [2.3, 1.1, center + 1] }) // still flying
    new Indexer('blue', teammate, w).preload() // loose Fuel inside the hopper
    const id = w.add('fuel', { position: [3, 0.075, center + 1] })
    camera.record(0, s.bodies[0], s.bodies, w.pieces)
    w.remove(id)
    expect(camera.read(0.079)).toHaveLength(0)
    const frame = camera.read(0.081)
    expect(frame).toHaveLength(1)
    expect(frame[0]?.x).toBeCloseTo(3, 1)
    expect(frame[0]?.z).toBeCloseTo(center + 1, 1)
    camera.record(0.1, s.bodies[0], s.bodies, w.pieces)
    expect(camera.read(0.181)).toHaveLength(0)
  } finally {
    s.free()
  }
})

function trial(
  run: (w: RigidWorld, c: Counters, step: () => void) => void,
  place: GameField = field,
) {
  const s = makeSimulation(place, pieces)
  const w = s.world,
    c = new Counters(9)
  try {
    run(w, c, () => {
      const stock = w.pieces
      c.move(w, stock)
      w.step()
      c.observe(w, stock)
      for (const ball of stock)
        if (ball.gate !== undefined || ball.holder !== undefined || w.get(ball.id) !== ball)
          throw Error('Lost loose Fuel ' + ball.id + ' at ' + w.time)
    })
  } finally {
    s.free()
  }
}

test('a brief outside collision releases the Hub advisory in either order of the solved pair', () => {
  trial((w, c, step) => {
    const ids = ends.map((side) =>
      w.add('fuel', {
        position: [along(side, hub), rim + 0.001, center],
        velocity: [0, -1.6, 0],
      }),
    )
    while (
      w.time < 5 &&
      ids.some((id, i) => along(ends[i], w.get(id)!.position[0]) < hub + halfHub + 2 * radius)
    )
      step()
    expect(c.processed).toEqual({ blue: 1, red: 1 })
    for (const [i, id] of ids.entries()) {
      const at = w.get(id)!.position
      expect(along(ends[i], at[0])).toBeGreaterThanOrEqual(hub + halfHub + 2 * radius)
      expect(w.contacts(id)).toHaveLength(0)
      expect(c.canCollect(id)).toBe(false)
      // Supply the force event that survived a substep, without a remaining manifold.
      const other = w.add('fuel', { position: [at[0], at[1] + 0.2, at[2]] })
      const pair = {
        piece: i ? other : id,
        other: { type: 'piece' as const, id: i ? id : other },
        at,
        fresh: true,
      }
      w.knocks = [
        { ...pair, impulse: 0 },
        { ...pair, piece: id, other: { type: 'robot', id: 0, link: 'intake' }, impulse: 0.2 },
        { ...pair, piece: id, other: { type: 'fixture', id: ends[i] + '-hub' }, impulse: 0.2 },
      ]
      c.observe(w, w.pieces)
      expect(c.canCollect(id)).toBe(false)
      w.knocks = [{ ...pair, impulse: 0.2 }]
      c.observe(w, w.pieces)
      expect(c.canCollect(id)).toBe(true)
      expect(c.outlet(id)).toBeUndefined()
    }
    expect(c.processed).toEqual({ blue: 1, red: 1 })
  })
})

test('both outpost banks roll down the 15° decks and the closing arms stop a later delivery', () => {
  trial((w, c, step) => {
    const banks = ends.map((side) => {
      const stock = stageOutpost(w, side).map((id) => w.get(id)!)
      const rear = stock.at(-1)!
      return { side, stock, rear, start: rear.position }
    })
    const crossed = new Set<number>()
    while (w.time < 12) {
      step()
      for (const { side, stock, rear, start } of banks) {
        for (const ball of stock) if (along(side, ball.position[0]) > 0.1) crossed.add(ball.id)

        // The arm turns about its local X axis. Check the actual moving
        // fixture halfway through each stroke, including the mirrored end.
        if (w.time === 3.25 || w.time === 11.75) {
          const axis = rotate(w.fixturePose(side + '-door').rotation, [0, 0, 1])
          expect(axis[1]).toBeCloseTo(Math.SQRT1_2, 4)
          expect(axis[2] * sign(side)).toBeCloseTo(Math.SQRT1_2, 4)
        }
        if (w.time === 4) {
          const dx = sign(side) * (rear.position[0] - start[0])
          expect(dx).toBeGreaterThan(0.2)
          expect((start[1] - rear.position[1]) / dx).toBeCloseTo(Math.tan(Math.PI / 12), 2)
          const speed = Math.hypot(rear.velocity[0], rear.velocity[1])
          expect(-sign(side) * rear.spin[2] * radius).toBeCloseTo(speed, 1)
        }
      }
    }
    expect(crossed.size).toBe(48)
    expect(w.pieces).toHaveLength(48)

    // Start a fresh loose ball at the back of each now-empty chute.
    const late = banks.map(({ side, start }) => ({
      side,
      ball: w.get(w.add('fuel', { position: start }))!,
    }))
    while (w.time < 14) step()
    for (const { side, ball } of late) {
      expect(along(side, ball.position[0])).toBeWithin(-2 * radius, 0)
      expect(
        w
          .contacts(ball.id)
          .some(({ other }) => other.type === 'fixture' && other.id === side + '-door'),
      ).toBe(true)
    }
    expect(c.processed).toEqual({ blue: 0, red: 0 })
  })
}, 120000)

test('isolated returns roll off each Hub, then bounce on carpet at the measured intervals', () => {
  trial((w, c, step) => {
    const counts: number[] = [],
      shelves: number[] = [],
      distances: number[] = [],
      flights: number[] = [],
      speeds: number[] = [],
      slips: number[] = []
    function shot(side: Alliance, vx: number, vy: number, dz: number) {
      const id = w.add('fuel', {
        position: [along(side, hub), rim + 0.001, across(side, center + dz)],
        velocity: [sign(side) * vx, vy, 0],
      })
      const ball = w.get(id)!
      const start = w.time,
        before = c.processed[side]
      const bounces: number[] = []
      let countedAt: number | undefined
      let exitedAt: number | undefined
      let measuredSpin = false
      while (w.time < start + 5 && bounces.length < 4) {
        const { rotation, velocity, position } = ball
        step()
        if (countedAt === undefined && c.processed[side] > before) {
          expect(c.canCollect(id)).toBe(false)
          countedAt = w.time
          counts.push(countedAt - start)
        }
        if (exitedAt === undefined) {
          const cross = outletCrossing(side, position, ball.position)
          if (!cross) continue
          expect(countedAt).toBeLessThan(w.time)
          expect(c.canCollect(id)).toBe(false)
          exitedAt = w.time - (1 - cross.t) * w.dt
          shelves.push(exitedAt - start)
        }
        // Use a whole tick clear of the lip. On a powered return, the
        // upstream tread and the stationary deck can impart different spin.
        if (!measuredSpin && along(side, position[0]) > hub + halfHub + radius) {
          const omega = turnBetween(rotation, ball.rotation)[2] / w.dt
          expect(sign(side) * omega).toBeLessThan(0)
          expect(Math.abs(omega - ball.spin[2])).toBeLessThan(1)
          const slope = (21 * Math.PI) / 180
          const downhill =
            sign(side) * velocity[0] * Math.cos(slope) - velocity[1] * Math.sin(slope)
          slips.push(Math.abs(sign(side) * omega * radius + downhill))
          measuredSpin = true
        }
        if (velocity[1] < 0 && ball.velocity[1] > 0 && ball.position[1] < 2 * radius) {
          if (!bounces.length) {
            // Stop the flight at first contact, not the end of the rebound tick.
            const contact = landing(position, velocity, radius, w.time, w.dt)
            const time = contact.timeS - exitedAt
            const distance = along(side, contact.position[0]) - hub - halfHub
            flights.push(time)
            distances.push(distance)
            speeds.push(distance / time)
          }
          bounces.push(w.time)
        }
      }
      expect(bounces).toHaveLength(4)
      expect(c.canCollect(id)).toBe(true)
      expect(c.processed[side]).toBe(before + 1)
      // FIRST side view, 30 fps. Allow two frames on each flight.
      for (const [i, duration] of [0.56, 0.4, 0.29].entries())
        expect(Math.abs(bounces[i + 1] - bounces[i] - duration)).toBeLessThan(2 / 30)
      w.remove(id)
    }

    // Approximate 64°, 53° and 74° descents from the 2026-flight observations.
    // The first downward rim crossing is less than 1 ms after insertion.
    for (const [vx, vy] of [
      [1.3, -2.7],
      [2.3, -3],
      [1.6, -5.7],
    ])
      for (const dz of [-0.22, -0.1, 0, 0.1, 0.22]) for (const side of ends) shot(side, vx, vy, dz)

    // The 32 clear outlet paths in observations/2026-outlets use these
    // same endpoints. Compare the population, including skidding exits.
    expect(slips).toHaveLength(30)
    expect(distribution(slips).median!).toBeLessThan(0.8)
    expect(Math.abs(distribution(distances).median! - 0.719)).toBeLessThan(0.1)
    expect(Math.abs(distribution(flights).median! - 0.339)).toBeLessThan(0.03)
    expect(Math.abs(distribution(speeds).median! - 2.159)).toBeLessThan(0.3)
    // Week 0 used varied incoming shots (tested in rebuiltFreeField).
    // These centred descents isolate the outlet and typically clear sooner.
    expect(Math.max(...counts)).toBeLessThan(3)
    expect(distribution(shelves).median!).toBeWithin(0.87, 2.3)
    expect(Math.max(...shelves) - Math.min(...shelves)).toBeGreaterThan(0.8)
    expect(c.processed).toEqual({ blue: 15, red: 15 })
    expect(c.fuel[c.firstOff]).toBeLessThan(c.processed[c.firstOff])
    expect(c.fuel.blue + c.fuel.red).toBeGreaterThan(10)
  })
}, 120000)

test('sustained volleys queue on both decks and drain side by side without losing a ball', () => {
  trial((w, c, step) => {
    // Replay the gaps from 1701's second hopper clip (2026-feed.md) twice,
    // staggering three streams by half a video frame at each Hub.
    const frames = [5, 7, 8, 10, 13, 14, 17, 22, 27, 29, 30]
    const feed = [...frames, ...frames.map((f) => f + 28)].map((f) =>
      Math.round(((f - frames[0]) * w.rate) / 15),
    )
    const hubs = ends.map((side) => ({
      side,
      stock: [] as Readonly<PieceState>[],
      counted: new Map<number, number>(),
      exits: new Map<number, { time: number; lane: number }>(),
      loaded: 0,
      longest: 0,
      outletGap: Infinity,
      speed: 0,
    }))
    // Use the 12.7 mm plate test in observations/pieces.md as a reference
    // for deep compression. The time limit here guards against persistent overlap.
    const compressed = 2 * radius - 0.0127
    let squeeze = new Map<string, number>()
    let longestSqueeze = 0
    for (let i = 0; i < 8 * w.rate; i++) {
      for (const h of hubs) {
        for (const k of [-1, 0, 1]) {
          const n = feed.indexOf(i - Math.round(((k + 1) * w.rate) / 30))
          if (n < 0) continue
          const id = w.add('fuel', {
            position: [
              along(h.side, hub + k * 0.19),
              rim + 0.04,
              across(h.side, center + (n % 2 ? 0.055 : -0.055)),
            ],
            velocity: [sign(h.side) * 0.5, -3.3, 0],
          })
          h.stock.push(w.get(id)!)
        }
      }
      const previous = new Map(w.pieces.map((ball) => [ball.id, ball.position]))
      step()
      const current = new Map<string, number>()
      for (const h of hubs) {
        const queue: Readonly<PieceState>[] = []
        for (const ball of h.stock) {
          const {
            id,
            position: [x, y, z],
          } = ball
          const lane = c.outlet(id)
          if (lane !== undefined) h.counted.set(id, lane)
          const depth = hub + halfHub - along(h.side, x)
          if (depth <= 0 && !h.exits.has(id)) {
            expect(h.counted.has(id)).toBe(true)
            const cross = outletCrossing(h.side, previous.get(id)!, ball.position)!
            h.exits.set(id, { time: w.time - (1 - cross.t) * w.dt, lane: h.counted.get(id)! })
          }
          if (depth < 0 || y < lip || y >= throat) continue
          if (depth < 0.184) h.speed = Math.max(h.speed, Math.hypot(...ball.velocity))
          for (const other of queue) {
            const [a, b, d] = other.position
            const gap = Math.hypot(x - a, y - b, z - d)
            if (depth < 0.184 && hub + halfHub - along(h.side, a) < 0.184)
              h.outletGap = Math.min(h.outletGap, gap)
            // A hard landing can briefly compress a pair much more than a
            // rolling contact. Check that the same pair doesn't stay buried.
            if (gap < compressed) {
              const pair = id + '/' + other.id
              const since = squeeze.get(pair) ?? w.time
              current.set(pair, since)
              longestSqueeze = Math.max(longestSqueeze, w.time - since)
            }
          }
          queue.push(ball)
        }
        h.loaded = queue.length >= 8 ? h.loaded + w.dt : 0
        h.longest = Math.max(h.longest, h.loaded)
      }
      squeeze = current
    }
    expect(longestSqueeze).toBeLessThan(0.2)
    expect(w.pieces).toHaveLength(132)
    for (const h of hubs) {
      expect(h.longest).toBeGreaterThan(1)
      expect(h.outletGap).toBeGreaterThanOrEqual(compressed)
      // Even the fastest driven band runs below 4.71 m/s unloaded.
      expect(h.speed).toBeLessThan(4.71)
      expect(h.counted.size).toBe(66)
      expect(h.exits.size).toBe(66)
      const exits = [...h.exits.values()].sort((a, b) => a.time - b.time)
      expect(new Set(exits.map((e) => e.lane)).size).toBe(4)
      // Newton Q19 showed 22 returns in 1.67 s. İstanbul showed adjacent
      // outlets clearing within 0.10 s. Track exit order independently of arrival.
      expect(exits.some((e, i) => i >= 21 && e.time - exits[i - 21].time <= 1.67)).toBe(true)
      expect(
        exits.some(
          (e, i) =>
            i > 0 &&
            e.time - exits[i - 1].time <= 0.1 &&
            Math.abs(e.lane - exits[i - 1].lane) === 1,
        ),
      ).toBe(true)
      // Sacramento, Haliç and Oregon. These are witnessed bursts, not
      // a speed limit, a target headway or prescribed per-ball delays.
      expect(exits.some((e, i) => i >= 17 && e.time - exits[i - 17].time <= 1.34)).toBe(true)
      expect(
        exits.some((e, i) =>
          exits.slice(0, i).some((p) => e.lane === p.lane && e.time - p.time <= 0.134),
        ),
      ).toBe(true)
      expect(
        exits.some(
          (e, i) =>
            i >= 2 &&
            e.time - exits[i - 2].time <= 0.1 &&
            new Set(exits.slice(i - 2, i + 1).map((x) => x.lane)).size === 3,
        ),
      ).toBe(true)
      const lastFeed = feed.at(-1)! / w.rate + 2 / 30
      expect(exits.at(-1)!.time - lastFeed).toBeWithin(0.5, 4)
    }
    expect(c.processed).toEqual({ blue: 66, red: 66 })
    expect(c.autoFuel).toEqual(c.processed)
    expect(c.fuel).toEqual(c.processed)
  })
}, 120000)

test('only the ball starting above the rim scores when both cross the throat and the beam', () => {
  trial((w, c, step) => {
    const shots = ends.map((side) => {
      const valid = side === 'blue'
      const id = w.add('fuel', {
        position: [along(side, hub), rim + (valid ? 0.001 : -0.001), center],
        velocity: [0, -1.6, 0],
      })
      return { side, valid, ball: w.get(id)!, entered: false, crossed: false }
    })
    // Just outside a slanted hex edge, but inside the bounding box.
    const miss = w.add('fuel', { position: [hub - 0.48, rim + 0.35, center + 0.33] })
    let struck = false
    while (w.time < 3) {
      step()
      for (const shot of shots) {
        const { side, ball } = shot
        const [x, y, z] = ball.position
        const u = along(side, x) - hub
        if (y < throat && Math.hypot(u, z - center) < 0.1) shot.entered = true
        if (shot.entered && !shot.crossed && inCounter(side, ball.position)[0] >= beamS) {
          expect(shot.entered).toBe(true)
          expect(y).toBeWithin(lip, throat)
          expect(c.canCollect(ball.id)).toBe(!shot.valid)
          shot.crossed = true
        }
      }
      if (
        w.knocks.some(
          (k) => k.piece === miss && k.other.type === 'fixture' && k.other.id === 'blue-hub',
        )
      )
        struck = true
    }
    expect(shots.every((shot) => shot.crossed)).toBe(true)
    expect(struck).toBe(true)
    expect(w.get(miss)!.position[0]).toBeLessThan(line)
    expect(c.processed).toEqual({ blue: 1, red: 0 })
    expect(c.fuel).toEqual(c.processed)
  })
})

test('the same escaped Fuel returns only when the catch screen intercepts it', () => {
  for (const screen of [true, false]) {
    // Keep the sloped trays and the venue floor in both trials.
    const fixtures = field.fixtures.map((f) =>
      screen || f.id !== 'catch-trays'
        ? f
        : {
            ...f,
            parts: f.parts.filter((part) => part.surface !== 'acrylic'),
          },
    )
    trial(
      (w, c, step) => {
        const id = w.add('fuel', { position: [8, 1.45, 0.09], velocity: [0, 0, -3] })
        const ball = w.get(id)!
        let minZ = 0,
          jump = 0
        while (w.time < 4) {
          const [x, y, z] = ball.position
          step()
          const [a, b, d] = ball.position
          minZ = Math.min(minZ, d)
          jump = Math.max(jump, Math.hypot(x - a, y - b, z - d))
        }
        expect(minZ).toBeLessThan(-0.3)
        expect(jump).toBeLessThan(2 * radius)
        expect(w.get(id)).toBe(ball)
        expect(w.pieces).toHaveLength(1)
        if (screen) expect(ball.position[2]).toBeGreaterThan(0)
        else expect(ball.position[2]).toBeLessThan(-0.48)
        expect(c.processed).toEqual({ blue: 0, red: 0 })
      },
      { ...field, fixtures },
    )
  }
})
