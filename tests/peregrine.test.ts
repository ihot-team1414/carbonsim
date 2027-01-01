import { expect, test } from 'bun:test'
import { makeSimulation } from '../shared/game'
import { stop } from '../shared/physics'
import { loadPhysics } from '../shared/physics/rigid'
import { checkRobot, readRobotSpec } from '../shared/robot'
import { sweepClearance } from '../shared/robot/clearance'
import { season } from '../src/2026/game'
import { Indexer } from '../src/2026/indexer'
import { tower } from '../src/2026/measurements'
import { folded, robot as original } from '../src/2026/robot'
import { Climber, dockingX } from '../src/2026/tower'
import { robots } from '../src/bench/robots'

const { robot, field, pieces } = season
await loadPhysics()

test('Peregrine R uses four driven hood shafts and preserves the recorded two-shaft rig', () => {
  expect(robot.id).toBe('peregrine-r')
  expect(robots.get(robot.id)?.spec).toBe(robot)
  expect(robots.get('peregrine')?.spec).toBe(original)
  expect(checkRobot(robot)).toEqual([])
  expect(readRobotSpec(JSON.parse(JSON.stringify(robot))).problems).toEqual([])
  expect(robot.transport).toBe('free')
  expect(robot.rollerDrives).toHaveLength(9)
  const shafts = robot.rollers.filter((r) => r.link === 'hood')
  expect(shafts).toHaveLength(4)
  expect(robot.rollers.filter((r) => r.swept)).toEqual(shafts)
  for (const shaft of shafts) {
    const trains = robot.rollerDrives!.filter((t) => t.shafts.some((s) => s.roller === shaft.id))
    expect(trains).toHaveLength(1)
    expect(trains[0].shafts).toHaveLength(1)
  }
})

test('the four-shaft bank clears a level 22.25 inch trench gauge through the firing arc', async () => {
  const bottom = 22.25 * 0.0254
  const sweep = await sweepClearance(
    robot,
    [robot.poses.flat, robot.poses.lob].map((joints, seconds) => ({ seconds, joints })),
    {
      fixtures: [
        {
          id: 'trench',
          parts: [{ at: [0, bottom + 0.04, 0], shape: { type: 'box', half: [1, 0.04, 1] } }],
        },
      ],
      spacing: 0.001,
      margin: 0.002,
    },
  )
  expect(sweep.samples).toBeGreaterThan(20)
  expect(sweep.status).toBe('clear')
  expect(sweep.closest.distance).toBeGreaterThan(0.002)
})

test('the hook waits for the upright bank and the hood waits for both hooks to retract', async () => {
  const seed = 384210
  const climb = new Climber('blue')
  const sim = makeSimulation(field, pieces, seed)
  try {
    const bot = sim.addRobot(robot, { x: dockingX, z: tower, yaw: 0 })
    const w = sim.world
    const mag = new Indexer('blue', bot, w)
    mag.preload(8, seed)
    const balls = w.pieces
    const path = [{ seconds: 0, joints: bot.joints }]
    let engaged = false,
      climbed = false,
      returned = false,
      spun = false
    for (let i = 0; i < 8 * w.rate; i++) {
      const grab = i < 4 * w.rate
      const disabled = grab && i >= 3 * w.rate
      const before = bot.joints
      const command = climb.step(bot, sim.bodies[0], w.dt, grab, grab, disabled)
      // Hold the trigger through descent. Neither encoder can be skipped.
      mag.step(sim.bodies[0], false, !grab, 'flat', command, disabled)
      if (mag.drivingHood) {
        expect(returned).toBeTrue()
        spun = true
      }
      sim.step([stop])
      mag.sample(balls)
      const q = bot.joints
      if (disabled) {
        // The motors brake, and then nothing moves.
        if (i >= 3.3 * w.rate)
          q.forEach((x, j) => expect(Math.abs(x - before[j])).toBeLessThan(0.0005))
        expect(bot.requestedTreads.every((v) => v === 0)).toBeTrue()
      }
      const extended = folded.some((home, j) => Math.abs(q[j + 2] - home) > 0.003)
      if (extended) {
        engaged = true
        expect(Math.abs(q[1] - Math.PI / 2)).toBeLessThan(0.02)
        expect(mag.drivingHood).toBeFalse()
      }
      if (climb.level(bot) === 1 && bot.chassis.y! > 0.155) climbed = true
      if (!grab && !extended && climbed) returned = true
      if (q.some((x, j) => x !== path.at(-1)!.joints[j])) path.push({ seconds: w.time, joints: q })
      if (mag.exits.length) break
    }
    expect([engaged, climbed, returned, spun]).toEqual([true, true, true, true])
    expect(bot.hanging).toBeUndefined()
    expect(bot.chassis.y).toBeCloseTo(0, 2)
    expect(mag.exits.length).toBeGreaterThan(0)
    expect(
      balls.every((b) => b.holder === undefined && b.gate === undefined && w.get(b.id) === b),
    ).toBeTrue()
    const links = new Set(
      [...robot.rollers, ...robot.colliders, ...(robot.shell ?? [])].map((c) => c.link),
    )
    links.delete('hood')
    const result = await sweepClearance(bot.spec, path, {
      pairs: [...links].map((link) => ['hood', link] as const),
      margin: 0.002,
      spacing: 0.002,
    })
    expect(result.status).toBe('clear')
  } finally {
    sim.free()
  }
}, 100_000)
