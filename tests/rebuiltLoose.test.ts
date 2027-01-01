import { expect, test } from 'bun:test'
import { makeSimulation, type Alliance } from '../shared/game'
import { surfaces } from '../shared/materials'
import { stop } from '../shared/physics'
import {
  emptyField,
  loadPhysics,
  Simulation,
  type PieceState,
  type RigidWorld,
} from '../shared/physics/rigid'
import { add, relative } from '../shared/physics/rigid/math'
import type { RobotSpec } from '../shared/robot'
import { field } from '../src/2026/field'
import { pieces, radius } from '../src/2026/fuel'
import { Counters } from '../src/2026/hub'
import { Indexer } from '../src/2026/indexer'
import {
  across,
  along,
  center,
  ends,
  homeYaw,
  hub,
  line,
  other,
  rim,
  sign,
} from '../src/2026/measurements'
import { Pilot } from '../src/2026/pilot'
import { half, hopper, pivot, poses, robot, shotYaw } from '../src/2026/robot'

await loadPhysics()

const carpet = {
  ...emptyField,
  pieces: { fuel: pieces.fuel.spec },
  surfaces,
  walls: { bounds: [-30, 30, -30, 30] as const },
  rate: 60,
}

function sense(world: RigidWorld, indexer: Indexer, balls: readonly Readonly<PieceState>[]) {
  for (const b of balls) {
    if (b.holder !== undefined || b.gate !== undefined || world.get(b.id) !== b)
      throw Error('Lost loose Fuel ' + b.id + ' at ' + world.time)
  }
  const before = indexer.inside
  const fired = indexer.fired
  indexer.sample(balls)
  if (
    indexer.fired - fired !== indexer.exits.length ||
    indexer.exits.some((id) => !before.includes(id) || indexer.inside.includes(id))
  )
    throw Error('A launch did not cross the exit at ' + world.time)
  if (new Set(indexer.inside).size !== indexer.count) throw Error('Duplicate Fuel at ' + world.time)
}

test('seeded drops fill the hopper without initial overlaps, tight rows or a setup step', () => {
  const stock = { fuel: { ...pieces.fuel, tolerance: pieces.fuel.limits } }
  function drop(n: number, seed: number) {
    const sim = makeSimulation(field, stock, seed)
    try {
      const { world } = sim
      const bot = sim.addRobot(robot, { x: 2, z: 2, yaw: 0.675 })
      world.remove(world.add('fuel')) // The next specimen need not follow the last live ID.
      const mag = new Indexer('blue', bot, world)
      const incoming = Array.from({ length: n }, (_, i) => world.upcomingPieceSpec('fuel', i))
      expect(() => world.upcomingPieceSpec('fuel', -1)).toThrow()
      expect(() => world.upcomingPieceSpec('fuel', 1.5)).toThrow()
      mag.preload(n, seed)
      expect(world.pieces.map(({ id }) => world.pieceSpec(id))).toEqual(incoming)
      expect(world.time).toBe(0)
      expect(mag.inside).toEqual(Array.from({ length: n }, (_, i) => i + 2))
      const balls = world.pieces.map((ball) => {
        const { shape } = world.pieceSpec(ball.id).body[0]
        if (shape.type !== 'ball') throw Error('Expected spherical Fuel')
        expect(Math.hypot(...ball.velocity, ...ball.spin)).toBe(0)
        const p = relative(bot.link('base'), ball).position
        return { p, r: shape.radius }
      })
      for (const [i, { p, r }] of balls.entries()) {
        expect(Math.abs(p[2]) + r).toBeLessThan(hopper.halfWidth)
        for (const q of balls.slice(0, i))
          expect(Math.hypot(...add(p, q.p, -1))).toBeGreaterThan(r + q.r)
      }
      return balls.map(({ p }) => p)
    } finally {
      sim.free()
    }
  }
  for (let n = 1; n <= 16; n++) expect(drop(n, 37)).toEqual(drop(n, 37))
  const loads = [0, 1, 2, 3].map((seed) => drop(8, seed))
  let aligned = 0
  for (const load of loads) {
    const heights = load.map((p) => p[1])
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.02)
    for (const [i, p] of load.entries())
      for (const q of load.slice(0, i))
        if (Math.abs(p[0] - q[0]) < 0.01 || Math.abs(p[2] - q[2]) < 0.01) aligned++
  }
  // Two rows of four would align at least 12 of 28 pairs by depth alone.
  expect(aligned).toBeLessThan((loads.length * 28) / 4)
})

test('a parked hopper settles under gravity and spills when tipped with the motors disabled', () => {
  let roll = 0
  const sim = new Simulation(carpet)
  try {
    const { world } = sim
    // Tilt it by hand, high enough to keep the robot itself above the carpet.
    const place = { x: 2, z: 2, yaw: 0.675, y: 1, pitch: 0 }
    const bot = world.addRobot(robot, place, 'stow')
    const turn = () => {
      bot.drive({ ...place, roll })
      world.step()
    }
    const mag = new Indexer('blue', bot, world)
    mag.preload(16, 13)
    const balls = world.pieces
    const body = { ...stop, ...place, mass: robot.mass, half }
    const local = () => balls.map((b) => relative(bot.link('base'), b).position)
    const initial = local()
    expect(mag.inside).toEqual(balls.map((b) => b.id))
    expect(balls).toHaveLength(16)
    expect(new Set(initial.map((p) => p[1])).size).toBeGreaterThan(8)
    for (const [i, p] of initial.entries()) {
      expect(Math.max(Math.abs(p[0]), Math.abs(p[2])) + radius).toBeLessThan(half)
      for (const q of initial.slice(0, i))
        expect(Math.hypot(...add(p, q, -1))).toBeGreaterThan(2 * radius)
    }
    // No commands at all after construction. A default grip would have
    // time to engage even if it waited for the top of the pile to settle.
    for (let tick = 0; tick <= 120; tick++) {
      turn()
      sense(world, mag, balls)
    }
    expect(mag.count).toBe(16)
    expect(mag.collected).toBe(0)
    const settled = local()
    expect(Math.max(...settled.map((p, i) => initial[i][1] - p[1]))).toBeGreaterThan(0.02)
    expect(mag.fired).toBe(0)
    const spills: number[] = []
    const out = () => {
      const angle = bot.joints[1]
      return local().map(
        ([x, y]) => (y - pivot[1]) * Math.sin(angle) - (x - pivot[0]) * Math.cos(angle),
      )
    }
    let last = out()
    let shift = 0
    for (let tick = 1; tick <= 250; tick++) {
      roll = Math.min(2.21, tick / 70)
      mag.step(body, true, true, undefined, undefined, true)
      turn()
      sense(world, mag, balls)
      expect(mag.drivingHood).toBe(false)
      expect(bot.requestedTreads.every((v) => v === 0)).toBe(true)
      const now = out()
      for (const id of mag.exits) {
        const i = balls.findIndex((b) => b.id === id)
        // At full tip gravity can carry a ball past the stopped wheels.
        // Independently bracket the measured beam in the rolling frame.
        expect(roll).toBeGreaterThan(Math.PI / 2)
        expect(last[i]).toBeLessThan(0.05)
        expect(now[i]).toBeGreaterThanOrEqual(0.05)
        expect(Math.hypot(...balls[i].velocity)).toBeLessThan(1)
        spills.push(id)
      }
      last = now
      if (roll < 1.3)
        shift = Math.max(shift, ...local().map((p, i) => Math.abs(p[2] - settled[i][2])))
    }
    expect(shift).toBeGreaterThan(0.045)
    expect(mag.count).toBeLessThan(8)
    expect(balls.filter((b) => b.position[1] < radius + 0.02).length).toBeGreaterThan(8)
    expect(spills).toEqual([4])
    expect(mag.fired).toBe(spills.length)
    expect(bot.held).toHaveLength(0)
  } finally {
    sim.free()
  }
})

test('a loose ball dropped through the open top can raise the count above sixteen', () => {
  const sim = new Simulation(carpet)
  try {
    const { world } = sim
    const bot = sim.addRobot(robot, { x: 2, z: 2, yaw: 0 })
    const mag = new Indexer('blue', bot, world)
    mag.preload(16, 0)
    const extra = world.add('fuel', { position: [2.16, 0.74, 1.78] })
    const balls = world.pieces
    sense(world, mag, balls)
    expect(mag.inside).not.toContain(extra)
    for (let tick = 0; tick < 180; tick++) {
      sim.step([stop])
      sense(world, mag, balls)
    }
    expect(mag.inside).toContain(extra)
    expect(mag.count).toBe(17)
    expect(mag.collected).toBe(1)
    expect(mag.fired).toBe(0)
  } finally {
    sim.free()
  }
})

test('a bouncing ball counts again only after the entire ball clears the open rim', () => {
  for (const clears of [false, true]) {
    const sim = new Simulation(carpet)
    try {
      const { world } = sim
      const bot = sim.addRobot(robot, { x: 2, z: 2, yaw: 0 })
      const mag = new Indexer('blue', bot, world)
      const id = world.add('fuel', {
        position: [2.16, 0.5, 2],
        velocity: [0, clears ? 2 : 1.25, 0],
      })
      const balls = world.pieces
      sense(world, mag, balls)
      expect(mag.collected).toBe(1)
      let peak = 0
      for (let tick = 0; tick < 30; tick++) {
        sim.step([stop])
        sense(world, mag, balls)
        const y = relative(bot.link('base'), balls[0]).position[1]
        peak = Math.max(peak, y)
        expect(mag.count).toBe(y < hopper.rim ? 1 : 0)
      }
      expect(peak).toBeGreaterThan(hopper.rim)
      expect(peak > hopper.rim + radius).toBe(clears)
      expect(mag.inside).toEqual([id])
      expect(mag.collected).toBe(clears ? 2 : 1)
      expect(mag.fired).toBe(0)
    } finally {
      sim.free()
    }
  }
})

test('a stowed load shifts across a bump and remains loose with the rollers off', () => {
  const sim = makeSimulation(field, pieces, 12)
  try {
    const { world } = sim
    const bot = sim.addRobot(robot, { x: 6.38, z: center + 1.552, yaw: 0 })
    const mag = new Indexer('blue', bot, world)
    mag.preload(16, 12)
    const balls = world.pieces
    let pitch = 0
    let shift = 0
    let peak = 0
    let settled: number[] = []
    for (let tick = 0; tick < 160; tick++) {
      mag.step(sim.bodies[0], false, false)
      const grade = Math.abs(bot.chassis.pitch ?? 0)
      pitch = Math.max(pitch, grade)
      const speed = 2.2 * Math.max(0.52, 1 - 1.6 * grade)
      sim.step([{ ...stop, vx: tick >= 25 ? -speed : 0 }])
      sense(world, mag, balls)
      const base = bot.link('base')
      if (tick === 24) settled = balls.map((b) => relative(base, b).position[0])
      if (tick >= 25) {
        for (const [i, ball] of balls.entries()) {
          shift = Math.max(shift, Math.abs(relative(base, ball).position[0] - settled[i]))
          peak = Math.max(peak, Math.hypot(...ball.velocity))
        }
      }
    }
    expect(bot.chassis.x).toBeLessThan(hub - 1)
    expect(pitch).toBeGreaterThan(0.15)
    expect(shift).toBeGreaterThan(0.04)
    expect(peak).toBeLessThan(8)
    expect(mag.count).toBeGreaterThanOrEqual(14)
    expect(mag.fired).toBe(0)
  } finally {
    sim.free()
  }
})

test('loaded opponents clear an offset pin alongside the trench post using their own odometry', () => {
  // Mirror the ridge contact from a seed 12 match. One driver has no
  // lateral clearance and the other has less than a metre to the bump.
  for (const end of ends) {
    const sim = makeSimulation(field, pieces, 12)
    try {
      const { world } = sim
      const pair = [end, other(end)].map((side, i) => {
        const bot = sim.addRobot(robot, {
          x: along(end, 11.152 - i * 0.85),
          z: across(end, 6.063 - i * 0.588),
          yaw: homeYaw(side) + i * 0.035,
        })
        const pilot = new Pilot(side, i ? 0 : 2, 12 + i * 73, false)
        const mag = new Indexer(side, bot, world)
        // Start the sweep empty, then stage the load for the return leg.
        pilot.command(40 - world.dt, sim.bodies[i], 0, 'blue')
        mag.preload(16, 12 + i * 101)
        return { pilot, mag, bot, side }
      })
      const balls = world.pieces
      let contact = false
      for (let tick = 0; tick < 8 * world.rate; tick++) {
        const commands = pair.map(({ pilot, mag, bot }, i) => {
          const b = sim.bodies[i]
          const cmd = pilot.command(40 + world.time, b, mag.count, 'blue')
          mag.step(b, cmd.intake, cmd.eject, cmd.pose)
          const { pitch = 0, roll = 0 } = bot.chassis
          const grade = Math.hypot(pitch, roll)
          const scale = grade < 0.025 ? 1 : Math.max(0.52, 1 - 1.6 * grade)
          return { ...cmd, vx: cmd.vx * scale, vz: cmd.vz * scale }
        })
        sim.step(commands)
        for (const { bot, mag } of pair) {
          sense(world, mag, balls)
          contact ||= bot.clashes.some((c) => c.other.type === 'robot')
        }
        if (pair.every(({ pilot }) => pilot.action === 'shoot')) break
      }
      expect(contact).toBe(true)
      for (const [i, { side, pilot, mag }] of pair.entries()) {
        expect(pilot.action).toBe('shoot')
        expect(along(side, sim.bodies[i].x)).toBeLessThan(line)
        expect(mag.count).toBeGreaterThanOrEqual(12)
      }
    } finally {
      sim.free()
    }
  }
}, 120000)

test('the sweep can pick up isolated balls across its width without another ball to push against', () => {
  for (const speed of [0.9, 1.6, 2.4]) {
    let retained = 0
    for (const offset of [-0.25, -0.17, -0.06, 0, 0.07, 0.15, 0.25]) {
      const sim = new Simulation(carpet)
      try {
        const { world } = sim
        const z = center - 1.55
        const bot = sim.addRobot(robot, { x: 1.7, z, yaw: 0 })
        const mag = new Indexer('blue', bot, world)
        const id = world.add('fuel', { position: [1.7 + 1.02, radius, z + offset] })
        const balls = world.pieces
        for (let tick = 0; tick < 170; tick++) {
          mag.step(sim.bodies[0], true, false)
          sim.step([{ ...stop, vx: tick >= 25 && tick < 82 ? speed : 0 }])
          sense(world, mag, balls)
        }
        if (mag.inside.includes(id)) retained++
        expect(mag.fired).toBe(0)
      } finally {
        sim.free()
      }
    }
    expect(retained).toBeGreaterThanOrEqual(6)
  }
}, 120000)

function collectAndShoot(side: Alliance, power: boolean) {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const x = along(side, hub - 1.46)
    const d = -sign(side)
    const bot = sim.addRobot(robot, { x, z: center, yaw: homeYaw(side) + shotYaw })
    const mag = new Indexer(side, bot, world)
    const counters = new Counters(13)
    // Stationary, touching the floor. No approach speed or spin on the balls.
    for (let i = 0; i < 12; i++)
      world.add('fuel', {
        position: [
          x + d * (1.02 + 0.161 * Math.floor(i / 4)),
          radius,
          center + ((i % 4) - 1.5) * 0.158,
        ],
      })
    const balls = world.pieces
    const air = new Set<number>()
    const contact = new Set<string>()
    let aboard: readonly number[] = []
    for (let i = 0; i < (power ? 410 : 110); i++) {
      const intake = i < 110
      mag.step(sim.bodies[0], intake, i >= 150)
      // Identical drive and slide stroke in the control, with idle shafts.
      if (!power) bot.spin({})
      counters.move(world, balls)
      sim.step([{ ...stop, vx: i >= 25 && i < 82 ? d * 1.6 : 0 }])
      counters.observe(world, balls)
      sense(world, mag, balls)
      for (const { rollers } of bot.gripping)
        rollers.forEach((force, k) => {
          if (force > 0.5) contact.add(robot.rollers[k].id)
        })
      if (i === 109) aboard = mag.inside
      for (const b of balls) if (b.position[1] > rim && aboard.includes(b.id)) air.add(b.id)
    }
    expect(world.pieces).toHaveLength(12)
    expect(contact.has('sweep')).toBe(true)
    if (power) {
      for (const name of ['lift', 'crest', 'lip', 'kicker', 'upper', 'lower'])
        expect(contact.has(name)).toBe(true)
      expect(mag.collected).toBeGreaterThanOrEqual(aboard.length)
      expect(mag.fired).toBeGreaterThanOrEqual(aboard.length - 2)
      expect(air.size).toBeGreaterThanOrEqual(4)
      expect(counters.fuel[side]).toBeGreaterThanOrEqual(2)
    }
    return aboard.length
  } finally {
    sim.free()
  }
}

test('driven rollers lift Fuel over the bumper and feed those same floor balls to both Hubs', () => {
  for (const side of ends) {
    expect(collectAndShoot(side, false)).toBe(0)
    expect(collectAndShoot(side, true)).toBeGreaterThanOrEqual(7)
  }
}, 120000)

function volley(design: RobotSpec, preset: string, seed: number, error = 0, varied = false) {
  const sim = makeSimulation(field, pieces, varied ? seed : undefined)
  try {
    const { world } = sim
    const angle = 0.36
    const range = 3.2
    const bot = sim.addRobot(design, {
      x: hub - range * Math.cos(angle),
      z: center - range * Math.sin(angle),
      yaw: angle + shotYaw + error,
    })
    const mag = new Indexer('blue', bot, world)
    const counters = new Counters(13)
    const count = varied ? 16 : 8
    mag.preload(count, seed)
    const balls = world.pieces
    const upper = robot.rollers.findIndex((r) => r.id === 'upper')
    let pressure = 0
    const times: number[] = []
    const launched = new Set<number>()
    const away = new Map<number, { y: number; hoodX: number }>()
    const beamX = -0.05 // 50 mm past the flywheel axes, along the hood's negative X
    let returns = 0
    for (let tick = 0; tick < (varied ? 7 : 5) * world.rate; tick++) {
      mag.step(sim.bodies[0], false, tick >= 30, preset)
      counters.move(world, balls)
      sim.step([stop])
      counters.observe(world, balls)
      sense(world, mag, balls)
      for (const id of mag.exits) {
        expect(away.has(id)).toBe(false)
        launched.add(id)
        times.push(world.time)
      }
      // A miss can bounce back through the open top or the hood. Witness
      // the return in the moving frames independently of the entry counter.
      const base = bot.link('base')
      const hood = bot.link('hood')
      for (const ball of balls) {
        const { id } = ball
        const [x, y, z] = relative(base, ball).position
        const before = away.get(id)
        if (!before && y <= hopper.rim + radius && x >= hopper.rear - radius) continue
        const [hoodX, gap] = relative(hood, ball).position
        away.set(id, { y, hoodX })
        if (!before || Math.abs(z) >= hopper.halfWidth) continue
        const top =
          before.y >= hopper.rim && y < hopper.rim && x > hopper.baffle && x < hopper.front
        const beam = before.hoodX <= beamX && hoodX > beamX && Math.abs(gap) < radius
        if (!top && !beam) continue
        expect(launched.has(id)).toBe(true)
        expect(mag.inside).toContain(id)
        away.delete(id)
        returns++
      }
      expect(mag.collected).toBe(returns)
      for (const hit of bot.gripping) pressure = Math.max(pressure, hit.rollers[upper])
      if (tick === 29) expect(mag.count).toBe(count)
    }
    expect(mag.fired).toBe(times.length)
    expect(pressure).toBeGreaterThan(1)
    return { distinct: launched.size, left: mag.count, goals: counters.fuel.blue, times }
  } finally {
    sim.free()
  }
}

test('each hood angle clears most preloads and scores through the live Hub. Yaw error still misses', () => {
  for (const preset of poses) {
    const runs = [0, 1, 2].map((seed) => volley(robot, preset, seed))
    const distinct = runs.reduce((n, r) => n + r.distinct, 0)
    const goals = runs.reduce((n, r) => n + r.goals, 0)
    expect(distinct).toBeGreaterThanOrEqual(20)
    expect(goals).toBeGreaterThanOrEqual(7)
    expect(goals).toBeLessThanOrEqual(runs.reduce((n, r) => n + r.times.length, 0))
  }
  const off = volley(robot, 'range', 0, -0.73)
  expect(off.distinct).toBeGreaterThanOrEqual(6)
  expect(off.goals).toBe(0)
}, 120000)

test('a full loose pile meters through the hood under specimen and robot variation', () => {
  const runs = [0, 4, 7, 12, 37].map((seed) => volley(robot, 'range', seed, 0, true))
  const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  const gaps: number[] = []
  const rates: number[] = []
  for (const { times, distinct, left } of runs) {
    expect(distinct).toBeGreaterThanOrEqual(12)
    expect(left).toBeLessThanOrEqual(3)
    rates.push((times.length - 1) / (times[times.length - 1] - times[0]))
    for (let i = 1; i < times.length; i++) gaps.push(times[i] - times[i - 1])
  }
  // Motor strokes overlap. Check the distribution without imposing a
  // minimum separation on simultaneous contacts across the wide hood.
  expect(median(rates)).toBeGreaterThan(2)
  expect(median(rates)).toBeLessThan(7.5)
  expect(median(gaps)).toBeGreaterThan(0.11)
  expect(median(gaps)).toBeLessThan(0.4)
  expect(gaps.filter((t) => t === 0).length).toBeLessThan(gaps.length / 6)
  expect(runs.reduce((sum, r) => sum + r.goals, 0)).toBeGreaterThanOrEqual(25)
}, 120000)

test('a physical obstruction takes the wheel load without awarding a shot or a goal', () => {
  const blocked: RobotSpec = {
    ...robot,
    colliders: [
      ...robot.colliders,
      {
        link: 'hood',
        surface: 'steel',
        at: [-0.095, 0, 0],
        shape: { type: 'box', half: [0.008, 0.13, 0.325] },
      },
    ],
  }
  expect(volley(blocked, 'range', 0)).toEqual({ distinct: 0, left: 8, goals: 0, times: [] })
})
