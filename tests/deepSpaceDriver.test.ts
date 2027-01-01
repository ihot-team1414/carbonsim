import { expect, test } from 'bun:test'
import { makeSimulation, neutral, type Input } from '../shared/game'
import type { Base } from '../shared/physics/drive'
import { loadPhysics, type RigidRobot } from '../shared/physics/rigid'
import { sweepClearance, type JointSample } from '../shared/robot/clearance'
import { DepotView } from '../src/2019/depot'
import { approach } from '../src/2019/drive'
import type { Report } from '../src/2019/feedback'
import { field, verticalPanel } from '../src/2019/field'
import { habLevel } from '../src/2019/hab'
import {
  bays,
  fromRail,
  hab,
  local,
  middle,
  offset,
  stations,
  type Station,
} from '../src/2019/layout'
import { Pilot } from '../src/2019/pilot'
import { pieces } from '../src/2019/pieces'
import { Loaders, Referee } from '../src/2019/referee'
import { cargoReach, deployed, open, poses, robot } from '../src/2019/robot'
import { expectPose } from './posed'

await loadPhysics()

// An isolated driver who has already crossed the line. Use the same chassis,
// controls, terrain and physical station feeds as a match.
function driver(start: Base, seed?: number) {
  const sim = makeSimulation(field, pieces, seed)
  const { world } = sim
  const bot = sim.addRobot(robot, start, 'Hatch 1')
  const depot = new DepotView()
  const pilot = new Pilot(bot, 'blue', seed ?? 17, new Map(), depot)
  const loaders = new Loaders(world)
  const referee = new Referee(world, ['blue'])
  const board: Report = { panels: new Set(), cargo: new Set(), left: new Set([bot.id]) }
  function step(input: Partial<Input> = {}) {
    depot.record(world)
    loaders.stock()
    sim.step([pilot.step(world.time, board, loaders, { ...neutral, ...input })])
    referee.update()
  }
  return { sim, world, bot, referee, step }
}

test('selecting Chute during a hatch release finishes the release and applies the preset once', () => {
  const { sim, world, bot, step } = driver({ x: 3.2, z: 1.5, yaw: 0 })
  try {
    const id = world.add('hatch', {
      position: bot.link('plunger').position,
      rotation: verticalPanel(0),
    })
    for (let i = 0; i < 40; i++) step()
    expect(bot.held[0]?.id).toBe(id)
    step({ eject: true })
    for (let i = 1; i < 5; i++) step()
    step({ pose: 'Chute' })
    for (let i = 0; i < 2 * world.rate; i++) step()
    expect(bot.held).toHaveLength(0)
    expect(world.get(id)!.position[1]).toBeLessThan(0.05)
    expectPose(bot, robot.poses.Chute)
  } finally {
    sim.free()
  }
})

for (const level of [0, 2]) {
  test(
    poses[level] + ' clears the panel and guides if the driver takes over and stops',
    async () => {
      const bay = bays.find((b) => b.id === 'blue-rocket-north-home-' + level)!
      const yaw = bay.yaw + Math.PI
      const { sim, world, bot, referee, step } = driver({ ...offset(bay, 0.99), yaw })
      try {
        const id = world.add('hatch', {
          position: bot.link('plunger').position,
          rotation: verticalPanel(yaw),
        })
        const panel = world.get(id)!
        step({ assist: true, pose: poses[level] })
        let struckSill = false
        while (world.time < 3 && !panel.gate) {
          step({ assist: true })
          struckSill ||= bot.clashes.some((c) => c.other.id === bay.id + '-sill')
        }
        expect(struckSill).toBeFalse()
        expect(panel.gate).toBeDefined()
        // Take over during the opening stroke. Record the actual joint path
        // against the panel at its measured attachment transform.
        const chassis = bot.chassis
        const path: JointSample[] = []
        let caught = false
        for (let i = 0; i < 1.5 * world.rate; i++) {
          step()
          if (Math.abs(bot.joints[2] - open) > 0.003) continue
          path.push({ seconds: world.time, joints: bot.joints })
          caught ||= bot.clashes.some(
            // The plunger can tap the scoop as it slides home.
            ({ other, impulse = 0 }) =>
              (other.type === 'piece' && other.id === id) ||
              (other.type === 'robot' && other.id === bot.id && impulse * world.rate > 40),
          )
          caught ||= world.contacts(id).some((c) => c.other.type === 'robot' && c.force > 0)
        }
        expect(caught).toBeFalse()
        for (const key of ['x', 'z', 'yaw'] as const)
          expect(Math.abs(bot.chassis[key]! - chassis[key]!)).toBeLessThan(0.01)
        expect(path[0].joints[1]).toBeCloseTo(deployed, 1)
        expectPose(bot, robot.poses.stow)
        expect(referee.panels.get(bay)).toBe(id)
        const sweep = await sweepClearance(robot, path, {
          chassis,
          spacing: 0.001,
          margin: 0,
          pairs: [
            ...robot.selfCollisions!,
            ['sleeve', 'lift'],
            ['sleeve', 'scoop'],
            ['sleeve', 'base'],
            ['sleeve', 'stage'],
            ['plunger', 'lift'],
            ['plunger', 'base'],
            ['plunger', 'stage'],
          ],
          fixtures: [
            {
              id: 'hatch',
              at: panel.position,
              rotation: panel.rotation,
              parts: pieces.hatch.spec.body,
            },
          ],
        })
        expect(sweep.status).toBe('clear')
        // A repeated eject command must leave the stowed slide behind the bumper.
        step({ eject: true })
        for (let i = 0; i < world.rate / 4; i++) step()
        expect(bot.joints[1]).toBeCloseTo(0, 2)
      } finally {
        sim.free()
      }
    },
  )
}

test('the protruding rim can brush a guardrail during a station turn that clears the robot', () => {
  const s = stations[0]
  const yaw = s.yaw + Math.PI
  for (const z of [0.761, 0.82]) {
    const { sim, world, bot, step } = driver({ ...offset(s, 1.03), yaw })
    try {
      const id = world.waiting(s.id)!
      const panel = world.get(id)!
      const back = { ...offset(s, 1.8), yaw }
      const turn = { ...back, z, yaw: yaw + Math.PI / 2 }
      let rim = false,
        arm = false
      for (let i = 0; i < 5 * world.rate; i++) {
        const t = world.time
        if (t < 1.2) step({ intake: true })
        else step(approach(bot.chassis, t < 2.1 ? back : t < 3.2 ? { ...back, z } : turn, 1.2))
        if (t < 3.2) continue
        rim ||= world.contacts(id).some((c) => c.other.id === 'guardrail-1' && c.force > 0)
        arm ||= bot.clashes.some((c) => c.other.id === 'guardrail-1')
      }
      expect(panel.holder).toBe(bot.id)
      expect(bot.chassis.yaw).toBeCloseTo(turn.yaw, 1)
      const [x, , pz] = panel.position
      expect(local(bot.chassis, { x, z: pz }).out - robot.half).toBeCloseTo(0.3, 1)
      expect(arm).toBeFalse()
      expect(rim).toBe(z === 0.761)
    } finally {
      sim.free()
    }
  }
})

test('manual chute pickup and ship shot score the same ball while the next pose is queued', () => {
  const station = stations[0]
  const bay = bays.find((b) => b.id === 'blue-north-ship-1')!
  const { sim, world, bot, referee, step } = driver({
    ...offset(station, 1.04, 0.047),
    yaw: Math.PI + 0.08,
  })
  try {
    const aim = (out: number) => ({ ...offset(bay, out), yaw: bay.yaw + Math.PI })
    const fire = Math.round(8.15 * world.rate)
    let carried: number | undefined
    for (let i = 0; i < 11 * world.rate; i++) {
      const t = world.time
      if (t < 1.8) {
        step({ intake: true, pose: i === 0 ? 'Chute' : undefined })
        continue
      }
      if (i === fire) {
        carried = bot.held[0]?.id
        expect(carried).toBeDefined()
        expect(referee.cargo.size).toBe(0)
      }
      const target =
        t < 3.2
          ? { x: 2.95, z: station.z, yaw: Math.PI }
          : t < 4.65
            ? { x: 4.32, z: 1.84, yaw: Math.PI / 2 }
            : t < 6.72
              ? aim(1.13)
              : t < 8.6
                ? aim(cargoReach + 0.123)
                : aim(1.31)
      step({
        ...approach(bot.chassis, target, t > 6.72 ? 0.45 : 2.6),
        pose: i === 2 * world.rate ? 'Cargo ship' : i === fire + 5 ? 'Hatch 1' : undefined,
        eject: i === fire,
      })
    }
    expect(world.pieces.filter((p) => p.kind === 'cargo2019')).toHaveLength(1)
    expect(referee.cargo.get(bay)).toBe(carried)
    expect(referee.scores.blue).toMatchObject({ points: 3, cargo: 1, panels: 0 })
    expectPose(bot, robot.poses['Hatch 1'])
  } finally {
    sim.free()
  }
}, 120000)

test('the loaded mandrel keeps its panel through the ramp and both HAB transfers', () => {
  const yaw = Math.PI
  const { sim, world, bot, step } = driver({ x: 3.53, z: middle, yaw }, 2)
  try {
    const id = world.add('hatch', {
      position: bot.link('plunger').position,
      rotation: verticalPanel(yaw),
    })
    const panel = world.get(id)!
    for (let i = 0; i < world.rate / 2; i++) step()
    expect(panel.holder).toBe(bot.id)
    let lost = false,
      hitDeck = false
    for (let i = 0; i < 10 * world.rate; i++) {
      step({ special: true })
      lost ||= panel.holder !== bot.id
      hitDeck ||= world.contacts(id).some((c) => c.other.id === 'blue-hab' && c.force > 0)
    }
    expect(lost).toBeFalse()
    expect(hitDeck).toBeFalse()
    expect(habLevel('blue', bot)).toBe(3)
  } finally {
    sim.free()
  }
})

test('steering cannot drive the extended HAB jacks up a vertical riser, and X resumes', () => {
  const { sim, world, bot, step } = driver({ x: 3.23, z: middle, yaw: Math.PI })
  try {
    while (world.time < 5 && bot.joints[3] < 0.45) step({ special: true })
    expect(bot.joints[4]).toBeGreaterThanOrEqual(0.45)
    let jump = 0
    for (let i = 0; i < 2 * world.rate; i++) {
      const y = bot.chassis.y!
      step({ vx: -1.6 })
      jump = Math.max(jump, Math.abs(bot.chassis.y! - y))
    }
    expect(jump).toBeLessThan(0.005)
    expect(bot.chassis.x).toBeGreaterThan(hab.step + 0.14)
    expect(habLevel('blue', bot)).toBe(0)
    for (let i = 0; i < 10 * world.rate; i++) step({ special: true })
    expect(habLevel('blue', bot)).toBe(3)
    for (const jack of bot.joints.slice(3, 5)) expect(jack).toBeCloseTo(0, 2)
  } finally {
    sim.free()
  }
})

test('a rocket pilot reaching the shared approach lets a loaded ship pilot leave the depot', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    // Seat 0 stays clear. Seats 1 and 2 approach the same end of the field.
    sim.addRobot(robot, { x: 12.4, z: 1.85, yaw: 0 })
    const rocket = sim.addRobot(robot, { x: 5.775, z: fromRail(1, 1.49), yaw: Math.PI })
    const ship = sim.addRobot(robot, { x: 6.55, z: fromRail(1, 2.68), yaw: Math.PI })
    const ball = world.add('cargo2019', { position: [1.006, 0.166, middle + 2.0835] })
    const depot = new DepotView()
    const queue = new Map<Station, number>()
    const loaders = new Loaders(world)
    const pilots = [rocket, ship].map((r) => new Pilot(r, 'blue', 2, queue, depot))
    const board: Report = {
      panels: new Set(bays),
      cargo: new Set(bays.filter((b) => b.wing === -1 || (b.end === -1 && b.craft === 'ship'))),
      left: new Set([rocket.id, ship.id]),
    }
    let leftDepot = false,
      leftStation = false
    for (let i = 0; i < 14 * world.rate; i++) {
      depot.record(world)
      loaders.stock()
      const commands = pilots.map((p, j) =>
        p.step(world.time, board, loaders, {
          ...neutral,
          assist: world.time >= (j === 0 ? 3.95 : 0.55),
        }),
      )
      sim.step([neutral, ...commands])
      if (ship.held[0]?.id === ball && ship.chassis.x > 4.2) leftDepot = true
      if (rocket.held[0]?.kind === 'cargo2019' && rocket.chassis.x > 4.2) leftStation = true
      if (leftDepot && leftStation) break
    }
    expect(leftDepot).toBeTrue()
    expect(leftStation).toBeTrue()
  } finally {
    sim.free()
  }
}, 120000)

test('simultaneous returns from opposite wings can pass and finish both HAB climbs', () => {
  const sim = makeSimulation(field, pieces)
  try {
    const { world } = sim
    const north = sim.addRobot(robot, { x: 3.23, z: 1.25, yaw: Math.PI })
    sim.addRobot(robot, { x: 12.4, z: 1.85, yaw: 0 })
    const ship = sim.addRobot(robot, { x: 3.23, z: 6.2, yaw: Math.PI })
    const queue = new Map<Station, number>()
    const depot = new DepotView()
    const loaders = new Loaders(world)
    const pilots = [north, ship].map((r) => new Pilot(r, 'blue', 2, queue, depot))
    const board: Report = { panels: new Set(), cargo: new Set(), left: new Set([0, 2]) }
    const climb = { ...neutral, special: true }
    for (let i = 0; i < 16 * world.rate; i++) {
      const [a, b] = pilots.map((p) => p.step(world.time, board, loaders, climb))
      sim.step([a, neutral, b])
    }
    expect(habLevel('blue', north)).toBe(3)
    expect(habLevel('blue', ship)).toBe(2)
  } finally {
    sim.free()
  }
}, 120000)
