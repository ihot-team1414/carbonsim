import { expect, test } from 'bun:test'
import { makeSimulation, neutral } from '../shared/game'
import { stop } from '../shared/physics'
import { checkField, loadPhysics, type Simulation, type Vec3 } from '../shared/physics/rigid'
import { add, relative } from '../shared/physics/rigid/math'
import { checkRobot } from '../shared/robot'
import { aim, Driver, roles, start } from '../src/2018/driver'
import { Scorekeeper } from '../src/2018/scoring'
import { Balance } from '../src/2018/balance'
import { bonus, dock, Platform } from '../src/2018/climb'
import { loadRobot, pieces, stageCubes } from '../src/2018/cubes'
import {
  assignments,
  bricks,
  center,
  cubeHeight,
  cubeWidth,
  endgame,
  exchangeZ,
  fenceHalfX,
  inch,
  mid,
  platformHeight,
  scaleEdge,
  scaleHeight,
  switchEdge,
  switchHeight,
  switchX,
  trayHalfZ,
  width,
} from '../src/2018/dimensions'
import { field } from '../src/2018/field'
import { along } from '../src/2018/navigation'
import {
  halfLength,
  hookTravel,
  jawTravel,
  pocket,
  preload,
  reach,
  robot,
  slide,
} from '../src/2018/robot'
import { portal } from '../src/2018/stations'
import { Vault } from '../src/2018/vault'
import { Vision } from '../src/2018/vision'
import { expectPose } from './posed'

await loadPhysics()

function setup(run: (simulation: Simulation, platform: Platform) => void, seed?: number) {
  const platform = new Platform()
  const sim = makeSimulation({ ...field }, pieces, seed)
  try {
    run(sim, platform)
  } finally {
    sim.free()
  }
}

test('Relay has named contact stock on every solid and steel on both hook faces', () => {
  const stock = (link: string) =>
    robot.colliders.filter((part) => part.link === link).map((part) => part.surface)
  expect(robot.colliders.every((part) => part.surface !== undefined)).toBeTrue()
  expect(stock('base')).toContain('bumper')
  expect(stock('fork')).toEqual(['aluminum'])
  expect(stock('hook')).toEqual(['steel', 'steel'])
})

test('a Power Cube rebounds faster from the aluminum backplate than from the padded bumper', () => {
  setup((sim) => {
    const { world } = sim
    const x = 1.7
    const lift = robot.poses.switch[0]
    // Open the jaws so the upper cube clears the treads. Both faces are
    // within 2 mm of the same plane with the fork fully extended.
    sim.addRobot(robot, { x, z: center, yaw: 0 }, [lift, slide, 1.15, 0, jawTravel])
    const strike = (y: number) =>
      world.add('powerCube', {
        position: [x + halfLength + cubeWidth / 2 + 0.05, y, center],
        velocity: [-3, 0, 0],
      })
    const low = strike(cubeHeight / 2 + 0.025)
    const high = strike(lift)
    // Sample both rebounds before the bottom crate hits the carpet.
    for (let tick = 0; tick < 5; tick++) sim.step([stop])
    const bumper = world.get(low)!.velocity[0]
    const plate = world.get(high)!.velocity[0]
    expect(bumper).toBeGreaterThan(0)
    expect(plate).toBeGreaterThan(1.5 * bumper)
  })
})

test('2018 stages two stable pyramids, twelve fence cubes, six preloads and finite portal stock', () => {
  expect(checkRobot(robot)).toEqual([])
  setup(({ world, spec }) => {
    expect(checkField(spec)).toEqual([])
    stageCubes(world)
    world.advance(2)
    const cubes = world.pieces
    expect(cubes).toHaveLength(32)
    expect(cubes.filter((c) => c.position[1] > cubeHeight)).toHaveLength(8)
    expect(cubes.filter((c) => c.position[1] > 2 * cubeHeight)).toHaveLength(2)
    const stock = spec.feeders!.reduce((n, f) => n + (f.supply ?? 0), 0)
    expect(cubes.length + 6 + stock).toBe(60)
    for (const cube of cubes) expect(Math.abs(cube.velocity[1])).toBeLessThan(0.03)
  })
})

test('a cube must land, tilt the arm below threshold and dwell for a second', () => {
  setup((sim) => {
    const b = new Balance('scale', 1)
    const { world } = sim
    const id = world.add('powerCube', {
      position: [mid, scaleHeight + 0.97, center + scaleEdge - trayHalfZ],
    })
    let contact = false,
      since = 0
    for (let i = 0; i < 480; i++) {
      sim.step([])
      b.read(world)
      b.judge(world.time)
      contact ||= world
        .contacts(id)
        .some((c) => c.other.type === 'fixture' && c.other.id === 'scale' && c.force > 0)
      if (!contact) {
        expect(b.supported.size).toBe(0)
        expect(b.height('blue')).toBe(scaleHeight)
      }
      if (!since && b.height('blue') <= 56 * inch) since = world.time
      if (!since || world.time - since < 0.999) expect(b.owner).toBeUndefined()
    }
    expect(contact).toBeTrue()
    expect(b.owner).toBe('blue')
    // The plate still owns the scale while rebounding from the stop.
    expect(b.height('blue')).toBeGreaterThan(48 * inch)
    expect(b.height('blue')).toBeLessThan(56 * inch)
    expect(world.get(id)!.position[1]).toBeLessThan(scaleHeight)
    expect(b.pose.rotation[0]).toBeGreaterThan(0)
    while (world.time < 12) {
      sim.step([])
      b.read(world)
      b.judge(world.time)
    }
    expect(b.height('blue')).toBeCloseTo(48 * inch, 4)
    // Both deck edges rise by the same small amount about the raised shaft.
    expect(b.height('red')).toBeCloseTo(72 * inch + 2 * (b.pose.position[1] - scaleHeight), 4)
    expect(b.owner).toBe('blue')
  })
})

test('stack load follows supports, equal counts can favor the longer lever, removal reverses ownership', () => {
  setup((sim) => {
    const { world } = sim
    const b = new Balance('scale', 1)
    const z = scaleEdge - trayHalfZ
    const advance = (time: number) => {
      for (let i = 0; i < Math.round(time / world.dt); i++) {
        sim.step([])
        b.read(world)
        b.judge(world.time)
      }
    }
    const base = world.add('powerCube', { position: [mid, scaleHeight + 0.21, center + z + 0.25] })
    const top = world.add('powerCube', {
      position: [mid, scaleHeight + 0.21 + cubeHeight, center + z + 0.25],
    })
    advance(3)
    expect(b.supported).toEqual(new Set([base, top]))
    expect(
      world.contacts(top).some((c) => c.other.type === 'piece' && c.other.id === base),
    ).toBeTrue()
    const other = world.add('powerCube', {
      position: [mid, b.height('red', z - 0.26) + 0.22, center - z + 0.26],
    })
    advance(1)
    world.remove(top)
    advance(7)
    expect(b.supported).toEqual(new Set([base, other]))
    expect(b.owner).toBe('blue')
    world.remove(base)
    advance(6)
    expect(b.owner).toBe('red')
    expect(b.supported).toEqual(new Set([other]))
  })
})

test('the near switch alone earns its owner points, the opposite color can only deny', () => {
  setup((sim) => {
    const b = new Balance('blue', -1)
    const { world } = sim
    world.add('powerCube', {
      position: [switchX, switchHeight + cubeHeight, center + switchEdge - trayHalfZ],
    })
    for (let i = 0; i < 400; i++) {
      sim.step([])
      b.read(world)
      b.judge(world.time)
    }
    expect(b.height('red')).toBeCloseTo(3 * inch, 4)
    expect(b.owner).toBeUndefined()
  })
})

test.each([1.35, 1])(
  'swerve and roller commands alone collect a floor crate and put that very body over the fence at %f m/s',
  (speed) => {
    setup((sim) => {
      const b = new Balance('blue', 1)
      const z = center + switchEdge - trayHalfZ
      const { world } = sim
      const r = sim.addRobot(robot, { x: 1.5, z, yaw: 0 }, 'floor')
      const id = world.add('powerCube', { position: [2.85, cubeHeight / 2, z] })
      let pressure = 0
      r.intake()
      const drive = (x: number, seconds: number) => {
        for (let i = 0; i < Math.round(seconds / world.dt); i++) {
          const vx = Math.min(speed, 5 * (x - r.chassis.x))
          sim.step([{ ...stop, vx }])
          b.read(world)
          b.judge(world.time)
          pressure = Math.max(pressure, r.gripping[0]?.force ?? 0)
        }
      }
      drive(2.85 - reach + 0.04, 1.45)
      expect(pressure).toBeGreaterThan(15)
      expect(r.grips[0]?.piece).toBe(id)
      expect(r.grips[0]?.limit).toBeGreaterThan(15)
      expect(Math.abs(world.get(id)!.velocity[1])).toBeLessThan(0.02)
      expect(world.get(id)!.position[0] - cubeWidth / 2).toBeGreaterThan(r.chassis.x + halfLength)
      r.stop()
      r.aim('switch')
      drive(switchX - 1.374, 1.7)
      expect(world.get(id)!.position[1]).toBeGreaterThan(0.63)
      expect(b.supported.size).toBe(0)
      r.eject(0.44)
      drive(switchX - 1.374, 3.5)
      expect(b.owner).toBe('blue')
      expect(b.supported.has(id)).toBeTrue()
      expect(world.get(id)!.holder).toBeUndefined()
    })
  },
)

test('the preload seats between both jaws, rides the flexing fork and rolls out from that seat', () => {
  const seed = 17
  setup((sim) => {
    const { world } = sim
    const r = sim.addRobot(robot, start('blue', 'scale', assignments(seed)), 'stow')
    loadRobot(world, 'blue', r.id)
    const id = world.pieces[0].id
    const at = () => relative(r.link('fork'), world.get(id)!).position
    expect(at()[0]).toBeCloseTo(pocket, 5)
    expect(r.grips).toHaveLength(0)
    sim.step([stop])
    expect(r.gripping[0].rollers.filter((load) => load > 0)).toHaveLength(4)
    // The drive program waits 165 ms for the preload before driving away.
    while (world.time < 0.165) sim.step([stop])
    expect(r.grips[0]?.piece).toBe(id)
    const seat = at()
    expect(Math.hypot(...add(seat, [pocket, 0, 0], -1))).toBeLessThan(0.01)
    r.stop()
    r.aim('switch')
    let bend = 0
    let drift = 0
    for (let i = 0; i < 140; i++) {
      sim.step([stop])
      const fork = r.deflections[0]
      bend = Math.max(bend, Math.hypot(...fork.displacement))
      drift = Math.max(drift, Math.hypot(...add(at(), seat, -1)))
      for (const jaw of ['leftJaw', 'rightJaw']) {
        const offset = relative(r.link('lift'), r.link(jaw)).position
        expect(offset[0] - r.joints[1]).toBeCloseTo(fork.displacement[0], 6)
        expect(offset[1]).toBeCloseTo(fork.displacement[1], 6)
      }
    }
    expect(bend).toBeGreaterThan(0.001)
    expect(drift).toBeLessThan(0.003)
    expect(r.grips[0]?.piece).toBe(id)
    const before: Vec3 = [...world.get(id)!.position]
    r.eject(0.44)
    expect(world.get(id)!.holder).toBeUndefined()
    expect(world.get(id)!.position).toEqual(before)
    for (let i = 0; i < 24; i++) sim.step([stop])
    expect(at()[0] - seat[0]).toBeGreaterThan(0.25)
    expect(world.get(id)!.velocity[0]).toBeGreaterThan(1)
    expect(r.gripping).toHaveLength(0)
  }, seed)
})

test('portal cubes travel from the far chute into a rotating intake', () => {
  setup((sim) => {
    const { world } = sim
    const p = portal('red', 1)
    const at = along(p, 0.874)
    const r = sim.addRobot(robot, { ...at, yaw: p.yaw + Math.PI }, [0.643, slide, 1.15, 0, 0])
    r.intake()
    const id = world.feed(p.id)!
    const initial = world.get(id)!.position
    expect(r.grips).toHaveLength(0)
    for (let i = 0; i < 120; i++) sim.step([stop])
    const final = world.get(id)!.position
    expect(r.grips[0]?.piece).toBe(id)
    expect(Math.hypot(final[0] - initial[0], final[2] - initial[2])).toBeGreaterThan(0.35)
  })
})

test('the vault scores nine settled bodies and sends the tenth back through the upper chute', () => {
  setup((sim) => {
    const { world } = sim
    const vault = new Vault('blue')
    const z = exchangeZ('blue')
    world.advance(15)
    const r = sim.addRobot(robot, { x: 0.904, z, yaw: Math.PI }, 'exchange')
    for (let k = 0; k < 10; k++) {
      const id = world.add('powerCube', { position: [0.904 - reach, 0.209, z] })
      let prior = world.get(id)!.position
      let maxTravel = 0,
        furthestX = -Infinity,
        creditInHand = -1
      r.intake()
      for (let i = 0; i < 465; i++) {
        if (i === 48) r.eject(0.66)
        if (i === 115) r.stop()
        sim.step([stop])
        vault.step(world)
        const c = world.get(id)!
        if (c.gate === 'blueHand') {
          creditInHand = Math.max(creditInHand, vault.cubes)
          furthestX = Math.max(furthestX, c.position[0])
          maxTravel = Math.max(maxTravel, Math.hypot(...c.position.map((v, j) => v - prior[j])))
        }
        prior = c.position
      }
      expect(creditInHand).toBe(k)
      expect(furthestX).toBeLessThan(-0.14)
      expect(maxTravel).toBeLessThan(0.03)
      if (k < 9) {
        const column = k < 3 ? 'levitate' : k < 6 ? 'boost' : 'force'
        expect(vault.credited.has(id)).toBeTrue()
        expect(world.settled('blue' + column)).toContain(id)
        expect(vault.cubes).toBe(k + 1)
      } else {
        expect(vault.credited.has(id)).toBeFalse()
        expect(world.get(id)!.position[0]).toBeGreaterThan(0.05)
        expect(world.get(id)!.gate).toBeUndefined()
      }
    }
    expect(vault.cubes).toBe(9)
    expect(vault.count).toEqual({ force: 3, levitate: 3, boost: 3 })
  })
})

test('the winch needs an upward rung contact and the entire bumper above the bricks', () => {
  setup((sim, platform) => {
    const target = dock('blue')
    const r = sim.addRobot(robot, { ...target, x: target.x - 1.45 }, 'stow')
    const missed = sim.addRobot(robot, dock('blue', 1), 'stow')
    r.aim('climb')
    missed.aim('climb')
    let hook = false,
      park = false,
      hanging = false,
      slope = false
    for (let i = 0; i < 840; i++) {
      if (i === 440) {
        r.aim([preload, 0, 1.38, hookTravel, 0])
        missed.aim([preload, 0, 1.38, hookTravel, 0])
      }
      const vx = i < 166 ? 0 : Math.min((target.x - r.chassis.x) * 5, 1)
      sim.step([{ ...stop, vx }, stop])
      for (const bot of [r, missed]) platform.afterStep(bot, 'blue')
      slope ||= Math.abs(r.chassis.pitch ?? 0) > 0.035
      park ||= platform.result(r, 'blue') === 'parked'
      const y = r.chassis.y!
      if (platform.latched(r, 'blue') && y > platformHeight + 0.01 && y + 0.0635 <= bricks) {
        hanging = true
        expect(platform.result(r, 'blue')).toBe('parked')
      }
      hook ||= r.clashes.some(
        (c) => c.link === 'hook' && c.other.id === 'blueRung' && c.normal[1] > 0.9,
      )
      if (!hook) expect(r.chassis.y!).toBeLessThanOrEqual(platformHeight + 0.006)
    }
    expect(slope && park && hook && hanging).toBeTrue()
    expect(r.chassis.y! + 0.0635).toBeGreaterThan(bricks)
    expect(platform.result(r, 'blue')).toBe('climbed')
    expect(platform.result(missed, 'blue')).toBe('parked')
    expect(bonus(1, 2, true)).toBe(65)
    expect(bonus(2, 0, true)).toBe(90)
    expect(bonus(3, 0, true)).toBe(90)
  })
})

function parkingDriver(sim: Simulation, platform: Platform, id: number, job: Driver['job']) {
  const driver = new Driver('blue', job, { scale: 1, switch: 1 }, id)
  const camera = new Vision(id)
  return () => {
    const time = 131 + sim.world.time
    return driver.driveRobot(sim.world.robots[id], {
      body: sim.bodies[id],
      time,
      frame: camera.read(time, id, sim.bodies, []),
      owners: {},
      vault: 0,
      latched: platform.latched(sim.world.robots[id], 'blue'),
    })
  }
}

test('three robots can turn side by side before closing into their final parking lanes', () => {
  setup((sim, platform) => {
    const { world } = sim
    const entry = along(dock('blue'), 1)
    const pilots = roles.map((job, i) => {
      const lane = job === 'scale' ? 0 : job === 'switch' ? 1 : -1
      // Parallel at the foot of the ramp, with less than a diagonal between centers.
      const at = { x: entry.x, z: center + lane * 1.1, yaw: Math.PI / 2 }
      sim.addRobot(robot, at, 'stow')
      return parkingDriver(sim, platform, i, job)
    })
    for (let tick = 0; tick < 9 * 120; tick++) {
      sim.step(pilots.map((drive) => drive()))
      for (const r of world.robots) platform.afterStep(r, 'blue')
    }
    expect(world.robots.map((r) => platform.result(r, 'blue'))).toEqual([
      'climbed',
      'parked',
      'parked',
    ])
  })
})

test('a hard side impact swings a hanging robot, which settles back on the rung', () => {
  setup((sim, platform) => {
    const { world } = sim
    const target = dock('blue')
    const climber = sim.addRobot(robot, along(target, 1), 'stow')
    sim.addRobot(robot, { ...target, z: center + 2.4 }, 'stow')
    const drive = parkingDriver(sim, platform, climber.id, 'scale')
    let caught: number | undefined
    let swing = 0
    for (let tick = 0; tick < 12 * 120; tick++) {
      if (platform.latched(climber, 'blue')) caught ??= world.time
      const elapsed = world.time - (caught ?? Infinity)
      const vz = elapsed < 0 ? 0 : elapsed < 1.5 ? -4.35 : elapsed < 3.7 ? 2 : 0
      sim.step([drive(), { ...stop, vz }])
      platform.afterStep(climber, 'blue')
      swing = Math.max(swing, Math.abs(climber.chassis.roll!))
    }
    expect(swing).toBeGreaterThan(0.3)
    expect(Math.abs(climber.chassis.roll!)).toBeLessThan(0.1)
    expect(platform.result(climber, 'blue')).toBe('climbed')
  })
})

test('Relay lifts a hook that came off clear of the rung before retrying', () => {
  setup((sim, platform) => {
    const { world } = sim
    let climber = sim.addRobot(robot, along(dock('blue'), 1), 'stow')
    const drive = parkingDriver(sim, platform, climber.id, 'scale')
    const step = () => {
      sim.step([drive()])
      platform.afterStep(climber, 'blue')
    }
    while (!platform.latched(climber, 'blue') && world.time < 8) step()
    expect(platform.latched(climber, 'blue')).toBeTrue()
    for (let tick = 0; tick < 30; tick++) step()
    // Set it down off the rung, as if it had been knocked loose.
    climber = sim.replaceRobot(climber.id, robot, along(dock('blue'), 0.5), climber.joints)
    let raised = false
    for (let tick = 0; tick < 10 * 120; tick++) {
      step()
      raised ||= climber.joints[2] > 2.18 && climber.joints[3] > hookTravel - 0.01
    }
    expect(raised).toBeTrue()
    expect(platform.result(climber, 'blue')).toBe('climbed')
  })
})

test('a preselected climb waits for endgame, then Assist engages the hook', () => {
  setup((sim, platform) => {
    const { world } = sim
    const r = sim.addRobot(robot, dock('blue'), 'carry')
    const pilot = new Driver('blue', 'scale', assignments(17), 17)
    for (let tick = 0; tick < 8 * 120; tick++) {
      const time = endgame - 1 + world.time
      const request = pilot.driveRobot(
        r,
        {
          time,
          body: sim.bodies[0],
          frame: { time, traffic: [], cubes: [] },
          owners: {},
          vault: 0,
          latched: platform.latched(r, 'blue'),
        },
        { ...neutral, pose: tick === 0 ? 'climb' : undefined, assist: time >= endgame },
      )
      sim.step([request])
      if (time >= endgame) platform.afterStep(r, 'blue')
      else expectPose(r, robot.poses.carry)
    }
    expect(pilot.selected).toBe('climb')
    expect(platform.result(r, 'blue')).toBe('climbed')
  })
})

test('Carry lifts a fork caught across the guardrail before drawing it in', () => {
  setup((sim) => {
    const { world } = sim
    const r = sim.addRobot(robot, { x: 5.9, z: width - 0.64, yaw: Math.PI / 2 }, 'switch')
    const pilot = new Driver('blue', 'scale', assignments(250), 250)
    let hit = false
    for (let tick = 0; tick < 4 * 120; tick++) {
      const time = 70 + world.time
      const request = pilot.driveRobot(
        r,
        {
          time,
          body: sim.bodies[0],
          frame: { time, traffic: [], cubes: [] },
          owners: {},
          vault: 0,
          latched: false,
        },
        { ...neutral, pose: tick === 0 ? 'floor' : tick === 140 ? 'carry' : undefined },
      )
      sim.step([request])
      if (tick < 140) hit ||= r.clashes.some((c) => c.other.id === 'guardrails')
    }
    expect(hit).toBeTrue()
    expectPose(r, robot.poses.carry)
    expect(r.clashes).toHaveLength(0)
  })
})

test('a tipped crate stalls fixed treads, then the real slides unload both sides', () => {
  setup((sim) => {
    const { world } = sim
    const z = exchangeZ('blue')
    const r = sim.addRobot(robot, { x: 0.911, z, yaw: Math.PI }, 'exchange')
    // On its long side, diagonally caught on the front rollers.
    const id = world.add('powerCube', {
      position: [0.251, 0.23, z - 0.01],
      rotation: [0.661, -0.66, 0.253, -0.252],
    })
    const operator = new Driver('blue', 'exchange', assignments(0), 0)
    r.eject(0.66)
    for (let i = 0; i < 54; i++) sim.step([stop])
    expect(r.gripping[0].force).toBeGreaterThan(155)
    expect(world.get(id)!.position[0]).toBeCloseTo(0.25, 1)
    const input = { ...neutral, eject: true, pose: 'exchange' }
    for (let i = 0; i < 70; i++) {
      const time = 19 + world.time
      const request = operator.driveRobot(
        r,
        {
          body: sim.bodies[0],
          time,
          frame: { time, traffic: [], cubes: [] },
          owners: {},
          vault: 0,
          latched: false,
        },
        input,
      )
      sim.step([request])
    }
    expect(r.joints[4]).toBeCloseTo(jawTravel, 2)
    expect(r.gripping).toHaveLength(0)
    expect(r.held).toHaveLength(0)
    expect(world.get(id)!.position[1]).toBeLessThan(0.205)
    expect(world.settled('blueBelt')).not.toContain(id)
  })
})

test('continuous ownership earns on acquisition, then by the second across auto and Boost', () => {
  setup((sim) => {
    const { world } = sim
    const ref = new Scorekeeper({ switch: 1, scale: 1 })
    const goal = ref.beams.blue
    world.add('powerCube', {
      position: [switchX, switchHeight + cubeHeight, center + switchEdge - trayHalfZ],
    })
    let since = 0
    const run = (until: number) => {
      while (world.time < until) {
        sim.step([])
        goal.read(world)
        ref.update(world.time)
        if (!since && goal.owner) since = world.time
      }
    }
    run(15)
    const points = ref.totals.blue
    expect(since).toBeGreaterThan(1)
    expect(points.autoOwnership).toBe((1 + Math.floor(15 - since)) * 2)
    const prior = points.ownership
    ref.power.blue.count.boost = 1
    ref.power.press('blue', 'boost', 15)
    run(25)
    expect(points.ownership - prior).toBe(20)
    expect(points.boost).toBe(10)
    run(30)
    expect(points.ownership - prior).toBe(25)
    expect(ref.totals.red.ownership).toBe(0)
  })
})

test('Force can override a physically loaded scale and hand back to a queued Boost', () => {
  setup((sim) => {
    const { world } = sim
    const ref = new Scorekeeper({ switch: 1, scale: 1 })
    const scale = ref.beams.scale
    const cube = world.add('powerCube', {
      position: [mid, scaleHeight + cubeHeight, center + scaleEdge - trayHalfZ],
    })
    const run = (until: number) => {
      while (world.time < until) {
        sim.step([])
        scale.read(world)
        ref.update(world.time)
      }
    }
    run(18)
    const before = ref.totals.blue.ownership
    const height = scale.height('blue')
    expect(ref.owners.scale).toBe('blue')
    ref.power.red.count.force = 2
    ref.power.blue.count.boost = 2
    expect(ref.power.press('red', 'force', 18)).toBeTrue()
    run(20)
    expect(ref.owners.scale).toBe('red')
    expect(ref.owners.red).toBeUndefined()
    expect(scale.owner).toBe('blue')
    expect(ref.power.press('blue', 'boost', 20)).toBeTrue()
    run(27.99)
    expect(ref.totals.red.ownership).toBe(10)
    expect(ref.totals.blue.ownership).toBe(before)
    run(28)
    expect(ref.owners.scale).toBe('blue')
    expect(ref.power.active?.power).toBe('boost')
    run(38)
    expect(ref.totals.blue.boost).toBe(10)
    expect(scale.height('blue')).toBeCloseTo(height, 4)
    expect(scale.supported.has(cube)).toBeTrue()
  })
})

test('a jaw hooked behind the switch cannot repeatedly charge the same contact', () => {
  // No game pieces. Lower the extended fork across the fence, stow, and
  // keep commanding a turn along the wall with a corner of the bumper on it.
  const face = switchX + fenceHalfX
  const radius = (a: number) =>
    halfLength * Math.abs(Math.cos(a)) + robot.half * Math.abs(Math.sin(a))
  for (const { angle, rate, z } of [
    { angle: 0.31, rate: 120, z: 3.055 },
    // Start clear of the plate. One jaw catches while the other presses on it.
    { angle: 0.15, rate: 60, z: 3.025 },
    { angle: 0.16, rate: 120, z: 3.025 },
  ]) {
    const yaw = Math.PI + angle
    const start = { x: face + radius(yaw) + 0.0001, z, yaw }
    const sim = makeSimulation({ ...field, rate }, pieces)
    try {
      const r = sim.addRobot(robot, start, [0.635, slide, 1.15, 0, 0])
      r.aim('stow')
      const touched = new Set<string>()
      let peak = 0,
        loaded = 0
      for (let i = 0; i < 3 * sim.world.rate; i++) {
        const before = sim.bodies[0].x
        sim.step([{ vx: 0.1, vz: 3.19, omega: -3.15 }])
        const { x, yaw } = sim.bodies[0]
        // The foam gives by a few millimetres.
        expect(x - radius(yaw)).toBeGreaterThanOrEqual(face - 0.03)
        expect(Math.abs(x - before)).toBeLessThan(0.02)
        const impulse = r.clashes.reduce((sum, c) => sum + (c.impulse ?? 0), 0)
        for (const c of r.clashes) {
          if (c.link === 'leftJaw' && c.other.type === 'fixture' && c.impulse)
            touched.add(c.other.id)
        }
        if (impulse) loaded++
        peak = Math.max(peak, impulse)
      }
      expect(peak).toBeLessThan(60)
      expect(loaded).toBeGreaterThan(rate)
      expect(r.joints[1]).toBeGreaterThan(0.2)
    } finally {
      sim.free()
    }
  }
})
