import { expect, test } from 'bun:test'
import { stop } from '../shared/physics'
import { emptyField, loadPhysics, Simulation } from '../shared/physics/rigid'
import { robotStability } from '../shared/physics/stability'
import { readRobotSpec, type Vec3 } from '../shared/robot'
import { balanceFromAssembly, massAtMount, type AssemblyBalance } from '../shared/robot/balance'
import { makePrototype } from '../shared/robot/prototype'
import { atoll } from '../src/2025/robots/atoll'
import design from '../src/2025/design.json'

const robot = makePrototype()
const [x, y] = robot.joints[1].origin
const known: AssemblyBalance = {
  height: 1.1,
  clearance: 0.09,
  center: [0.02, 0.32, -0.03],
  moving: [
    { link: 'arm', mass: 5, center: [x - 0.07, y + 0.2 + 0.16, 0.12] },
    { link: 'arm', mass: 2, center: [x, y + 0.2 + 0.23, -0.08] },
    { link: 'lift', mass: 3, center: [0.03, 0.46, 0] },
  ],
}

function near(a: readonly number[], b: readonly number[], digits = 10) {
  expect(a.length).toBe(b.length)
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits))
}

test('mount mass includes descendants once and uses moments about local axes', () => {
  const q = [0.2, Math.PI / 2]
  const spec = { ...robot, balance: balanceFromAssembly(robot, q, known) }
  const arm = massAtMount(spec, q, 'arm')
  expect(arm.mass).toBe(7)
  near(arm.center, [(5 * 0.16 + 2 * 0.23) / 7, 0.05, (5 * 0.12 - 2 * 0.08) / 7])
  near(arm.pointInertia, [
    5 * (0.07 ** 2 + 0.12 ** 2) + 2 * 0.08 ** 2,
    5 * (0.16 ** 2 + 0.12 ** 2) + 2 * (0.23 ** 2 + 0.08 ** 2),
    5 * (0.16 ** 2 + 0.07 ** 2) + 2 * 0.23 ** 2,
  ])
  const lift = massAtMount(spec, q, 'lift')
  expect(lift.mass).toBe(10)
  near(massAtMount(spec, 'high', 'arm').center, arm.center)
  expect(() => massAtMount(spec, q, 'foreign')).toThrow(/mount/i)
  expect(() => massAtMount({ ...spec, balance: undefined }, q, 'lift')).toThrow(/mass/i)
})

test('assembly centroids convert back through an elevated and rotated parent chain', () => {
  const q = [0.2, Math.PI / 2]
  const input = structuredClone(known)
  const model = balanceFromAssembly(robot, q, input)
  expect(input).toEqual(known)
  expect(model.clearance).toBe(0.09)
  near(model.moving![0].at, [0.16, 0.07, 0.12])
  near(model.moving![1].at, [0.23, 0, -0.08])
  near(model.moving![2].at, [0.03, 0.26, 0])
  const home = robotStability(robot, q, model)
  expect(home.mass).toBeCloseTo(robot.mass, 10)
  near(home.center, known.center)
  const high = robotStability(robot, 'high', model)
  const lift = robot.poses.high[0] - 0.2
  near(high.center, [
    0.02 + (5 * (0.16 + 0.07) + 2 * 0.23) / robot.mass,
    0.32 + (10 * lift + 5 * (0.07 - 0.16) - 2 * 0.23) / robot.mass,
    -0.03,
  ])
  const copy = readRobotSpec(JSON.parse(JSON.stringify({ ...robot, balance: model })))
  expect(copy.problems).toEqual([])
  expect(copy.spec?.balance).toEqual(model)
})

test('impossible mass properties and poses fail before a robot can be exported', () => {
  for (const q of ['missing', 'toString', [-1, 0], [0, NaN], [0], []]) {
    expect(() => balanceFromAssembly(robot, q, known)).toThrow(/pose/)
  }
  for (const change of [
    { height: 0 },
    { clearance: 2 },
    { clearance: -0.01 },
    { center: [0, -1, 0] as Vec3 },
  ]) {
    expect(() => balanceFromAssembly(robot, 'floor', { ...known, ...change })).toThrow()
  }
  for (const part of [
    { link: 'base' },
    { link: 'bogus' },
    { mass: robot.mass },
    { mass: NaN },
    { mass: -1 },
    { center: [NaN, 0, 0] as Vec3 },
  ]) {
    expect(() =>
      balanceFromAssembly(robot, 'floor', { ...known, moving: [{ ...known.moving[0], ...part }] }),
    ).toThrow()
  }
})

test('Atoll reconstructs its drawing COM and loses lateral reserve with the carriage high', () => {
  const [front, left, up] = design.cg
  const model = atoll.balance!
  const motion = { acceleration: [0, 0, -6] as Vec3 }
  const load = robotStability(atoll, 'load', model, motion)
  near(load.center, [front * 0.0254, up * 0.0254, -left * 0.0254])
  expect(load.mass).toBeCloseTo(design.mass_lb * 0.45359237, 9)
  expect(load.margin).toBeGreaterThan(0.1)
  const high = robotStability(atoll, 'L4', model, motion)
  expect(high.center[1]).toBeCloseTo(0.494, 3)
  expect(high.margin).toBeGreaterThan(0)
  expect(high.margin).toBeLessThan(0.006)
  const net = robotStability(atoll, 'net', model, motion)
  expect(net.tipping).toBeTrue()
  expect(net.edge).toBe('right')
  const run = Bun.spawnSync([
    process.execPath,
    'tools/kickoff/stability.ts',
    'src/2025/robots/atoll.ts',
    '--pose',
    'load',
    '--pose',
    'net',
    '--az=-6',
    '--json',
  ])
  expect(run.exitCode, run.stderr.toString()).toBe(0)
  const { poses } = JSON.parse(run.stdout.toString())
  near(poses[0].center, load.center)
  if (net.margin === null) throw Error('Missing stability margin for the net pose')
  expect(poses[1].margin).toBeCloseTo(net.margin, 9)
})

test('on the bench Atoll follows the actual lift, including its passive first stage', async () => {
  await loadPhysics()
  const sim = new Simulation({
    ...emptyField,
    walls: { bounds: [-8, 8, -8, 8] },
    pieces: {},
  })
  try {
    const arm = sim.addRobot(atoll, { x: 0, z: 0, yaw: 1.28 }, 'load')
    sim.step([stop])
    const predicted = (pose: string) => robotStability(atoll, pose, atoll.balance!).center[1]
    expect(sim.rig(0).loaded.center[1]).toBeCloseTo(predicted('load'), 3)
    arm.aim('L4')
    sim.step([stop])
    expect(sim.rig(0).loaded.center[1]).toBeCloseTo(predicted('load'), 3)
    for (let i = 0; i < 450; i++) sim.step([stop])
    expect(sim.rig(0).loaded.center[1]).toBeCloseTo(predicted('L4'), 2)
  } finally {
    sim.free()
  }
})
