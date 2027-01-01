import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { gravity, loadPhysics, type Launch, type Vec3 } from '../shared/physics/rigid'
import { cargo, pieces, radius } from '../src/2022/cargo'
import { field } from '../src/2022/field'
import { HubDrive } from '../src/2022/hub'
import { exits, hub, inch, mouths, radial, wingRadius, type Goal } from '../src/2022/layout'
import { at, box, heading } from '../src/2022/parts'
import { Referee } from '../src/2022/referee'

await loadPhysics()

const benchmark = process.env.RAPID_REACT_CHUTE_BENCHMARK
const grade = ((73 - 66.18) * inch) / (wingRadius - 8.19 * inch)
const height = (r: number) =>
  66.18 * inch + grade * (wingRadius - r) + radius * Math.hypot(1, grade)
const along = ([x, , z]: Vec3, a: number) => (x - hub.x) * Math.cos(a) + (z - hub.z) * Math.sin(a)
const across = ([x, , z]: Vec3, a: number) => (z - hub.z) * Math.cos(a) - (x - hub.x) * Math.sin(a)

// Roll without slip or axial twist.
function rolling(speed: number, yaw: number, offset: number, r = 1.3) {
  const rate = (speed * Math.hypot(1, grade)) / radius
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  return {
    position: at(radial(yaw, r, offset), height(r)),
    velocity: [speed * c, -speed * grade, speed * s],
    spin: [rate * s, 0, -rate * c],
  } satisfies Launch
}

// Start just past the guides with the rotor off. Every contact in this
// test is against a static fixture.
function roll(speed: number, yaw: number, offset = 0) {
  const c = Math.cos(yaw),
    s = Math.sin(yaw)
  const sim = makeSimulation(field, pieces)
  const { world } = sim
  try {
    const ball = world.get(world.add('blueCargo', rolling(speed, yaw, offset)))!
    const initial = world.energy()
    let gain = 0
    let afterPlate: number | undefined
    for (let i = 0; i < 12 * field.rate; i++) {
      sim.step([])
      const change = world.energy() - initial
      gain = Math.max(gain, change)
      const contacts = world.contacts(ball.id).filter((hit) => hit.force > 0)
      if (
        afterPlate !== undefined ||
        (along(ball.position, yaw) > 1.54 &&
          ball.velocity[0] * c + ball.velocity[2] * s < 0 &&
          contacts.some((hit) => hit.other.id === 'upperHub'))
      )
        afterPlate = Math.max(afterPlate ?? change, change)
      if (contacts.some((hit) => hit.other.id === 'carpet' || hit.other.id === 'cableCover')) {
        if (afterPlate === undefined)
          throw Error(`No plate reversal on ramp ${yaw} from ${speed} m/s, offset ${offset} m`)
        return { gain, afterPlate }
      }
    }
    throw Error(
      `Stranded at ${along(ball.position, yaw)} m on ramp ${yaw} from ${speed} m/s, offset ${offset} m`,
    )
  } finally {
    sim.free()
  }
}

test('centred rolls leave the horn and lose energy against the bounce plate', () => {
  const speeds =
    benchmark === '1'
      ? Array.from({ length: 81 }, (_, i) => 0.6 + i * 0.01)
      : [0.82, 0.85, 0.9, 1.07]
  for (const v of speeds)
    for (const yaw of exits) {
      const { gain, afterPlate } = roll(v, yaw)
      // Budget 1 mm of potential energy for the solver's contact tolerance
      // at the foot of the fold. No excess may persist past the plate.
      expect(gain).toBeLessThan(cargo.mass * gravity * 0.001)
      expect(afterPlate).toBeLessThan(0)
    }
}, 120000)

test('returns at the sampled offsets clear the ridge without gaining energy', () => {
  // Include the stalls seen with a translated horn and a continuous
  // running surface. The dense sweep uses 0.05 mm increments.
  const dense = benchmark === 'stress'
  const offsets = dense
    ? Array.from({ length: 81 }, (_, i) => (i - 40) * 0.00005)
    : [-0.0006, -0.0005, -0.01 * inch, 0.01 * inch, 0.0005, 0.0006]
  const speeds = dense ? Array.from({ length: 15 }, (_, i) => 0.72 + 0.02 * i) : [0.8, 0.86, 0.9]
  for (const v of speeds)
    for (const offset of offsets)
      for (const yaw of exits) expect(roll(v, yaw, offset).afterPlate).toBeLessThan(0)
}, 300000)

test('a following ball can dislodge Cargo balanced on the Blue horn', () => {
  // Starts from a separate 2,048-point sweep. A roll may clear the horn
  // by itself at a finer cadence. If it rests, both faces must carry it
  // and it must regain motion through a real collision.
  const yaw = exits[0]
  for (const i of [1564, 1611, 1679]) {
    const speed = 0.72 + (0.2 * (i + 0.5)) / 2048
    const offset = 0.004 * ((((i * 1265 + 229) % 2048) + 0.5) / 2048 - 0.5)
    const sim = makeSimulation(field, pieces)
    const { world } = sim
    try {
      const first = world.add('blueCargo', rolling(speed, yaw, offset))
      const landed = new Set<number>()
      const ids = [first]
      let resting: Vec3 | undefined
      let struck = false
      for (let n = 0; n < 16 * field.rate && landed.size < 2; n++) {
        if (n === 4 * field.rate) {
          const ball = world.get(first)!
          if (!landed.has(first) && ball.asleep) {
            resting = [...ball.position]
            const supports = world
              .contacts(first)
              .filter((h) => h.force > 0 && h.other.id === 'upperHub')
            expect(supports.some((h) => along(h.at, yaw) < along(ball.position, yaw))).toBeTrue()
            expect(supports.some((h) => along(h.at, yaw) > along(ball.position, yaw))).toBeTrue()
          }
          const next = rolling(0.82, yaw, 0, 1.1)
          expect(Math.hypot(...ball.position.map((v, j) => v - next.position[j]))).toBeGreaterThan(
            2 * radius,
          )
          ids.push(world.add('redCargo', next))
        }
        sim.step([])
        for (const id of ids) {
          for (const { other, force } of world.contacts(id)) {
            if (force <= 0) continue
            if (other.type === 'piece' && other.id === ids[1]) struck = true
            if (other.id === 'carpet' || other.id === 'cableCover') landed.add(id)
          }
        }
        // Proximity can wake the island a tick before impact. The ball
        // must stay on its supports within the 1 mm contact tolerance.
        if (resting && !struck) {
          const current = world.get(first)!.position
          expect(Math.hypot(...resting.map((v, j) => v - current[j]))).toBeLessThan(0.001)
        }
      }
      if (resting) expect(struck).toBeTrue()
      expect(landed).toEqual(new Set(ids))
    } finally {
      sim.free()
    }
  }
}, 120000)

test('a blocked upper chute holds a real queue until the obstruction lifts', () => {
  const yaw = exits[0]
  const onRamp = (r: number, lift = 0) => at(radial(yaw, r), height(r) + lift)
  const obstruction = {
    id: 'obstruction',
    moving: true,
    at: onRamp(1.16),
    parts: [box([0, 0, 0], [0.012, 0.3, 0.28], 'steel', 0x888888, heading(yaw))],
  }
  const sim = makeSimulation({ ...field, fixtures: [...field.fixtures, obstruction] }, pieces)
  const { world } = sim
  try {
    const first = world.add('blueCargo', { position: onRamp(0.95) })
    const second = world.add('redCargo', { position: onRamp(0.65) })
    for (let n = 0; n < 22 * field.rate; n++) sim.step([])
    expect(
      world.contacts(first).some((c) => c.other.id === obstruction.id && c.force > 0),
    ).toBeTrue()
    expect(world.contacts(second).some((c) => c.other.id === first && c.force > 0)).toBeTrue()
    const landed = new Set<number>()
    for (let n = 1; n <= 12 * field.rate && landed.size < 2; n++) {
      if (n <= field.rate)
        world.move(obstruction.id, {
          position: onRamp(1.16, (0.45 * n) / field.rate),
          rotation: [0, 0, 0, 1],
        })
      sim.step([])
      for (const id of [first, second])
        if (world.contacts(id).some((c) => c.other.id === 'carpet' && c.force > 0)) landed.add(id)
    }
    expect(landed).toEqual(new Set([first, second]))
  } finally {
    sim.free()
  }
})

// Use the same gates for nominal drops and the reconstructed incoming shots.
// Keep the lane fixed once Cargo enters it. Its first landing can be well to
// the side of that lane, or inboard of the end of the sheet.
function trace(goal: Goal, launch: Launch, direction: number, phase: number, seed?: number) {
  const sim = makeSimulation(field, pieces, seed)
  const { world } = sim
  const rotors = new HubDrive(direction)
  const ref = new Referee()
  const { rim } = mouths[goal]
  const period = goal === 'upper' ? (2 * Math.PI) / 36 : Math.PI / 0.65
  try {
    for (let n = Math.floor((period / world.dt) * phase); n > 0; n--) rotors.step(world, [])
    sim.step([])
    const ball = world.get(world.add('blueCargo', launch))!
    ref.observe(ball, world.time)
    let entered = 0,
      gate = 0,
      tail = 0,
      gateVelocity = 0,
      tailVelocity = 0,
      reversal = 0,
      outbound = 0,
      supported = 0
    let lane: number | undefined
    for (let n = 0; n < 22 * field.rate; n++) {
      const previous = ball.position
      rotors.step(world)
      sim.step([])
      ref.observe(ball, world.time)
      const p = ball.position
      const crossing = (a: number, b: number, mark: number) =>
        world.time - world.dt + (world.dt * (mark - a)) / (b - a)
      if (!entered && previous[1] >= rim && p[1] < rim) entered = crossing(previous[1], p[1], rim)
      if (!ref.events.length) continue
      if (lane === undefined) lane = exits.find((a) => along(p, a) >= 0.55)
      if (lane === undefined) continue
      const x = along(p, lane),
        before = along(previous, lane)
      if (!gate && before < 0.8 && x >= 0.8) {
        gate = crossing(before, x, 0.8)
        gateVelocity = (x - before) / world.dt
      }
      if (!tail && before < 1.3 && x >= 1.3) {
        tail = crossing(before, x, 1.3)
        tailVelocity = (x - before) / world.dt
      }
      // First axial reversal near the upright, then the next outward pass
      // near the lip. Some side exits never cross this station.
      if (goal === 'upper' && tail) {
        if (!reversal && before > 1.5 && x < before - 0.035 * world.dt)
          reversal = world.time - world.dt
        if (reversal && !outbound && before < 1.68 && x >= 1.68)
          outbound = crossing(before, x, 1.68)
      }
      let floor = false
      for (const { other, force } of world.contacts(ball.id)) {
        if (force <= 0 || other.type !== 'fixture') continue
        if (other.id === goal + 'Hub') supported = world.time
        if (other.id === 'carpet' || other.id === 'cableCover') floor = true
      }
      if (!floor) continue
      expect(ref.events).toHaveLength(1)
      expect(ref.events[0]).toMatchObject({ id: ball.id, goal })
      expect(world.get(ball.id)).toBe(ball)
      expect(entered).toBeGreaterThan(0)
      expect(gate).toBeGreaterThan(ref.events[0].time)
      expect(tail).toBeGreaterThan(gate)
      expect(supported).toBeGreaterThan(gate)
      return {
        lane,
        speed: 0.5 / (tail - gate),
        acceleration: (tailVelocity - gateVelocity) / (tail - gate),
        departure: supported - entered,
        floor: world.time - entered,
        fromGate: world.time - gate,
        fromReversal: reversal ? world.time - reversal : undefined,
        toOutbound: outbound ? outbound - reversal : undefined,
        fromOutbound: outbound ? world.time - outbound : undefined,
        side: across(p, lane),
        short: Math.hypot(p[0] - hub.x, p[2] - hub.z) < 1.85,
      }
    }
    if (ref.events.length) throw Error('Scored Cargo still in the Hub at ' + ball.position)
  } finally {
    sim.free()
  }
}

// Reproduce the six original rings, then sample radius and area separately
// with independent azimuths and rotor phases. Distances are in metres.
type Series = 'rings' | 'radius' | 'area'
function start(i: number, series: Series) {
  if (series === 'area')
    return {
      r: 0.475 * Math.sqrt((i + 0.5) / 293),
      a: (2 * Math.PI * (((113 * i + 47) % 293) + 0.5)) / 293,
      phase: ((Math.SQRT2 - 1) * i + 0.29) % 1,
    }
  if (series === 'radius')
    return {
      r: 0.03 + ((((i * 89 + 17) % 257) + 0.5) * 0.395) / 257,
      a: 2.399963229728653 * i + 0.0789,
      phase: (((121 * i + 31) % 257) + 0.5) / 257,
    }
  return {
    r: 0.075 + (i % 6) * 0.064,
    a: i * 0.59,
    phase: (((73 * i + 37) % 192) + 0.5) / 192,
  }
}

function drop(i: number, goal: Goal, series: Series = 'rings', seed?: number) {
  const { r, a, phase } = start(i, series)
  const direction = i % 2 ? 1 : -1
  const result = trace(
    goal,
    { position: at(radial(a, r), mouths[goal].rim + 0.22) },
    series === 'area' ? -direction : direction,
    phase,
    seed,
  )
  if (!result) throw Error(`Missing ${goal} delivery for ${series} drop ${i}`)
  return result
}

type Landing = ReturnType<typeof drop>
function median(rows: Landing[], get: (r: Landing) => number) {
  const sorted = rows.map(get).sort((a, b) => a - b)
  return (sorted[Math.floor((rows.length - 1) / 2)] + sorted[Math.floor(rows.length / 2)]) / 2
}

test('isolated upper returns clear previous ridge stalls and reach both groups of landings', () => {
  drop(63, 'upper')
  drop(26, 'upper', 'radius')
  drop(33, 'upper', 'area')
  drop(241, 'upper', 'area')
  const sample = Array.from({ length: 32 }, (_, i) => drop(i * 7, 'upper', 'radius'))
  // Gate medians at the installed grade, Blue and Far, with ±0.10 m/s fit uncertainty.
  expect(median(sample, (r) => r.speed)).toBeWithin(0.81, 1.11)
  expect(sample.some((r) => r.short)).toBeTrue()
  const outbound = sample.filter((r) => !r.short && r.toOutbound !== undefined)
  expect(outbound.length).toBeGreaterThan(0)
  for (const r of outbound) {
    expect(r.toOutbound!).toBeGreaterThan(0)
    expect(r.fromOutbound!).toBeGreaterThan(0)
    expect(r.fromReversal!).toBeLessThan(r.fromGate)
    expect(r.toOutbound! + r.fromOutbound!).toBeCloseTo(r.fromReversal!, 8)
  }
  expect(sample.some((r) => !r.short)).toBeTrue()
  expect(median(sample, (r) => Math.abs(r.side))).toBeWithin(0.35, 0.77)
}, 120000)

// Full report for docs/kickoff/observations/2022-chute.md. Positions are
// relative to the Hub at rim + 0.22 m. Preserve the fitted solver inputs
// (x, z, vx, vy, vz), including the two trajectories that bounce away.
if (benchmark === '1')
  test('measure three drop sequences, six incoming paths and the lower control', () => {
    const shots = [
      [0.014435, -0.0886744, 1.6014956, -2.9801311, -1.753218],
      [-0.32561, -0.5012399, 1.9630476, -3.7081607, 0.5521332],
      [0.2060973, -0.278001, 2.5047912, -3.6694216, 0.76133175],
      [-0.212631, 0.0261086, 2.4756254, -3.1257405, -1.8900034],
      [0.621499, 0.150795, -2.8054407, -2.5992355, -2.4047025],
      [0.1086286, -0.1106861, -3.0561357, -3.443352, -2.5602389],
    ]
    function report(name: string, rows: Landing[], attempts = rows.length) {
      expect(rows.length).toBeGreaterThan(0)
      const offset = (r: Landing) => Math.abs(r.side)
      const short = rows.filter((r) => r.short)
      const long = rows.filter((r) => !r.short)
      const reversed = long.filter((r) => r.fromReversal !== undefined)
      const outbound = long.filter((r) => r.toOutbound !== undefined)
      console.log(name, {
        attempts,
        landed: rows.length,
        exits: exits.map((a) => rows.filter((r) => r.lane === a).length),
        gateSpeed: median(rows, (r) => r.speed),
        acceleration: median(rows, (r) => r.acceleration),
        side: median(rows, offset),
        departure: median(rows, (r) => r.departure),
        floor: median(rows, (r) => r.floor),
        ...(reversed.length
          ? {
              longReversals: reversed.length,
              longAfterReversal: median(reversed, (r) => r.fromReversal!),
            }
          : {}),
        ...(outbound.length
          ? {
              longOutbound: outbound.length,
              reversalToOutbound: median(outbound, (r) => r.toOutbound!),
              outboundToFloor: median(outbound, (r) => r.fromOutbound!),
            }
          : {}),
        ...(long.length && short.length
          ? {
              short: short.length,
              shortSide: median(short, offset),
              longSide: median(long, offset),
              shortTime: median(short, (r) => r.fromGate),
              longTime: median(long, (r) => r.fromGate),
            }
          : {}),
      })
    }
    report(
      'six rings',
      Array.from({ length: 192 }, (_, i) => drop(i, 'upper')),
    )
    report(
      'uniform radius',
      Array.from({ length: 257 }, (_, i) => drop(i, 'upper', 'radius')),
    )
    report(
      'uniform radius with match tolerances',
      Array.from({ length: 257 }, (_, i) => drop(i, 'upper', 'radius', 2022000 + i)),
    )
    report(
      'uniform area',
      Array.from({ length: 293 }, (_, i) => drop(i, 'upper', 'area')),
    )
    const incoming: Landing[] = []
    for (let i = 0; i < 16; i++)
      for (const [j, [x, z, vx, vy, vz]] of shots.entries()) {
        const shot = trace(
          'upper',
          {
            position: [hub.x + x, mouths.upper.rim + 0.22, hub.z + z],
            velocity: [vx, vy, vz],
          },
          (i + j) % 2 ? 1 : -1,
          (((i * 7 + 3) % 16) + 0.5) / 16,
        )
        if (shot) incoming.push(shot)
      }
    report('incoming', incoming, shots.length * 16)
    report(
      'lower',
      Array.from({ length: 192 }, (_, i) => drop(i, 'lower')),
    )
  }, 300000)
