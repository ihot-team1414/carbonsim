import { expect, test } from 'bun:test'
import { makeSimulation, neutral } from '../shared/game'
import { stop, type Base } from '../shared/physics'
import { loadPhysics, type Simulation } from '../shared/physics/rigid'
import { rotate } from '../shared/physics/rigid/math'
import { dock, Platform } from '../src/2018/climb'
import { pieces } from '../src/2018/cubes'
import {
  assignments,
  bricks,
  center,
  cubeHeight,
  forward,
  mid,
  platformHeight,
  sides,
  signs,
} from '../src/2018/dimensions'
import { Driver, roles } from '../src/2018/driver'
import { field } from '../src/2018/field'
import { along } from '../src/2018/navigation'
import { half, halfLength, hookTravel, preload, robot } from '../src/2018/robot'
import { Vision } from '../src/2018/vision'

await loadPhysics()

function trial(seed: number, run: (sim: Simulation, platform: Platform) => void) {
  const sim = makeSimulation(field, pieces, seed)
  try {
    run(sim, new Platform())
  } finally {
    sim.free()
  }
}

for (const side of sides) {
  test('a pitched hook stays on the ' + side + ' rung until every bumper corner clears', () => {
    trial(3, (sim, platform) => {
      const at = dock(side)
      // The tall mast leans back about 8 cm. Put the throat over the
      // bar, with a little yaw so the low corner is off the centreline.
      const r = sim.addRobot(
        robot,
        { x: at.x + forward(side) * 0.08, z: at.z + 0.03, yaw: at.yaw + 0.05 },
        'climb',
      )
      r.aim([preload, 0, 1.38, hookTravel, 0])
      let contact = false
      let straddled = false
      for (let tick = 0; tick < 4 * 120; tick++) {
        sim.step([stop])
        platform.afterStep(r, side)
        contact ||= r.clashes.some(
          (c) => c.link === 'hook' && c.other.id === side + 'Rung' && c.normal[1] > 0.9,
        )
        expect(platform.latched(r, side)).toBe(contact)
        const { position, rotation } = r.link('base')
        const corners = signs.flatMap((x) =>
          signs.map((z) => position[1] + rotate(rotation, [x * halfLength, 0.0635, z * half])[1]),
        )
        if (position[1] + 0.0635 > bricks && Math.min(...corners) <= bricks) {
          straddled = true
          expect(platform.result(r, side)).toBe('parked')
        }
      }
      expect(contact && straddled).toBeTrue()
      expect(platform.result(r, side)).toBe('climbed')
    })
  })
}

test('a hook tip that lands past the rung slides off and earns nothing', () => {
  trial(3, (sim, platform) => {
    const at = dock('blue')
    const r = sim.addRobot(robot, { ...at, x: at.x - 0.08 }, 'climb')
    r.aim([preload, 0, 1.38, hookTravel, 0])
    let struck = false
    for (let tick = 0; tick < 4 * 120; tick++) {
      sim.step([stop])
      platform.afterStep(r, 'blue')
      struck ||= platform.latched(r, 'blue')
      expect(platform.result(r, 'blue')).not.toBe('climbed')
    }
    expect(struck).toBeTrue()
    expect(r.hanging).toBeUndefined()
    expect(platform.result(r, 'blue')).toBe('parked')
  })
})

test('paying out the winch lets the robot down on its hook before it lifts again', () => {
  trial(3, (sim, platform) => {
    const r = sim.addRobot(robot, dock('blue'), 'climb')
    const wind = [preload, 0, 1.38, hookTravel, 0]
    const run = (seconds: number, each?: () => void) => {
      for (let i = 0; i < seconds * 120; i++) {
        sim.step([stop])
        platform.afterStep(r, 'blue')
        each?.()
      }
    }
    r.aim(wind)
    run(4.5)
    expect(platform.result(r, 'blue')).toBe('climbed')
    // The rope only holds against gravity, so the robot follows the hook down.
    const high = r.chassis.y!
    r.aim('climb')
    let lowest = Infinity
    run(0.5, () => {
      expect(platform.latched(r, 'blue')).toBeTrue()
      lowest = Math.min(lowest, r.chassis.y!)
    })
    expect(lowest).toBeLessThan(high - 0.05)
    expect(lowest).toBeGreaterThan(platformHeight)
    r.aim(wind)
    run(4)
    expect(r.chassis.y!).toBeCloseTo(high, 1)
    expect(platform.result(r, 'blue')).toBe('climbed')
    // Fully paid out, it stands on its wheels again and the drive takes over.
    r.aim('climb')
    run(4.5)
    expect(r.hanging).toBeUndefined()
    expect(platform.result(r, 'blue')).toBe('parked')
  })
})

test('a climber held up in traffic returns through the other side of the scale', () => {
  trial(0, (sim, platform) => {
    const z = center + 3.16
    const r = sim.addRobot(robot, { x: mid + 1.9, z, yaw: Math.PI }, 'stow')
    const driver = new Driver('blue', 'scale', assignments(0), 0)
    const camera = new Vision(0)
    // Two defenders actively hold their marks in the nearer passage.
    const marks = [mid + 0.16, mid - 0.77]
    for (const x of marks) sim.addRobot(robot, { x, z, yaw: 0 }, 'stow')
    let crossed = false
    for (let tick = 0; tick < 16 * 120; tick++) {
      const time = 131 + sim.world.time
      const bodies = sim.bodies
      const drive = driver.driveRobot(r, {
        body: bodies[0],
        frame: camera.read(time, 0, bodies, sim.world.pieces),
        time,
        owners: {},
        vault: 0,
        latched: platform.latched(r, 'blue'),
      })
      const defend = bodies.slice(1).map((b, i) => ({
        vx: 5 * (marks[i] - b.x),
        vz: 5 * (z - b.z),
        omega: -5 * b.yaw,
      }))
      sim.step([drive, ...defend])
      platform.afterStep(r, 'blue')
      crossed ||= Math.abs(r.chassis.x - mid) < 0.5 && r.chassis.z < center - 2
    }
    expect(crossed).toBeTrue()
    expect(platform.result(r, 'blue')).toBe('climbed')
  })
})

function endgame(
  sim: Simulation,
  platform: Platform,
  seed: number,
  starts: Base[],
  seconds: number,
) {
  const layout = assignments(seed)
  const team = roles.map((job, i) => ({
    r: sim.addRobot(robot, starts[i], 'stow'),
    driver: new Driver('blue', job, layout, seed + 23 * i),
    camera: new Vision(seed + 521 * i),
  }))
  for (let tick = 0; tick < seconds * 120; tick++) {
    const time = 131 + sim.world.time
    const bodies = sim.bodies
    const requests = team.map(({ r, driver, camera }, i) =>
      driver.driveRobot(
        r,
        {
          time,
          body: bodies[i],
          frame: camera.read(time, i, bodies, sim.world.pieces),
          latched: platform.latched(r, 'blue'),
          owners: {},
          vault: 0,
        },
        i === 0 ? { ...neutral, special: true } : undefined,
      ),
    )
    sim.step(requests)
    for (const { r } of team) platform.afterStep(r, 'blue')
  }
  expect(team.map(({ r }) => platform.result(r, 'blue'))).toEqual(['climbed', 'parked', 'parked'])
}

test('Special can climb between two parkers arriving on the same side of the ramp', () => {
  const seed = 2
  trial(seed, (sim, platform) => {
    const lane = assignments(seed).scale
    const occupied = dock('blue', lane)
    endgame(
      sim,
      platform,
      seed,
      [
        along(dock('blue'), 0.946),
        along(occupied, 0.946),
        { ...occupied, z: occupied.z + lane * 0.12 },
      ],
      10,
    )
    expect((sim.bodies[1].z - center) * lane).toBeLessThan(0)
    expect((sim.bodies[2].z - center) * lane).toBeGreaterThan(0)
  })
})

test('a stalled climber turns around, collects an off-center pinned cube and wins the rung', () => {
  const seed = 5
  trial(seed, (sim, platform) => {
    const lane = assignments(seed).scale
    const at = dock('blue')
    const id = sim.world.add('powerCube', {
      position: [at.x + 0.037, platformHeight + cubeHeight / 2 + 0.001, center - 0.24],
    })
    endgame(sim, platform, seed, [along(at, 1.14), dock('blue', lane), dock('blue', -lane)], 22)
    expect(sim.world.robots[0].held.map((p) => p.id)).toEqual([id])
  })
})
