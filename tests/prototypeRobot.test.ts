import { beforeAll, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Vector3 } from 'three'
import { wheelMaterial } from '../shared/materials'
import { driveProfile } from '../shared/physics/drive'
import { emptyField, loadPhysics, RigidWorld, type PieceSpec } from '../shared/physics/rigid'
import { checkRobot, mounted, readRobotSpec, solveLinks, type RobotSpec } from '../shared/robot'
import {
  makePrototype,
  prototypeDefaults,
  prototypeRanges,
  type PrototypeOptions,
} from '../shared/robot/prototype'
import { Trial } from '../shared/trial'
import { prototypeTrial } from '../shared/trial/prototype'
import { competitionRobot } from '../shared/view/competitionRobot'
import { createFrcMaterials } from '../shared/view/frcMaterials'
import { clothPrint } from '../shared/view/traffic'
import { pieces } from '../src/2026/fuel'
import { places } from '../src/bench/fields'
import { buildPiece, startingDraft } from '../src/bench/pieces'
import { loadFiles } from '../src/bench/renderer/loadRobot'
import { programs } from '../src/bench/robots'
import { checkRobotFile } from '../tools/robots/check'
import { expectPose } from './posed'

beforeAll(loadPhysics)

const design = {
  id: 'jade',
  team: 1414,
  name: 'Jade',
  frameWidth: 0.6,
  frameLength: 0.8,
  mass: 54,
  driveRatio: 6.75,
  piece: 'mine-7',
  diameter: 0.18,
  thickness: 0.05,
  gap: 0.16,
  rollerMaterial: 'hardWheel',
  rollerDiameter: 0.09,
  intakeSpeed: 1.5,
  ejectSpeed: 7.5,
  pull: 70,
  lift: 0.85,
  reach: 0.52,
  angle: 45,
} satisfies PrototypeOptions

test('one design sets the frame, module centres, floor opening, pitch and roller programs', () => {
  const robot = makePrototype(design)
  expect(checkRobot(robot)).toEqual([])
  expect(readRobotSpec(JSON.parse(JSON.stringify(robot)))).toEqual({ spec: robot, problems: [] })
  expect(robot.half).toBeCloseTo(design.frameWidth / 2 + clothPrint.depth, 9)
  expect(robot.halfLength).toBeCloseTo(design.frameLength / 2 + clothPrint.depth, 9)
  expect(robot.mass).toBe(54)
  const bumper = robot.colliders.find((part) => part.surface === 'bumper')!
  expect(bumper.shape).toEqual({
    type: 'box',
    half: [design.frameLength / 2 + clothPrint.depth, 0.0635, robot.half],
  })
  const { drive } = driveProfile(robot.drivetrain)
  expect(drive.driveRatio).toBe(6.75)
  expect(drive.modules).toHaveLength(4)
  for (const [x, z] of drive.modules) {
    expect(Math.abs(x)).toBeCloseTo(0.33, 9)
    expect(Math.abs(z)).toBeCloseTo(0.23, 9)
  }
  const floor = solveLinks(robot, robot.poses.floor)
  const [left, right] = robot.rollers
  const centres = mounted(floor, right).position.z - mounted(floor, left).position.z
  expect(centres - left.radius - right.radius).toBeCloseTo(0.16, 9)
  expect(left.inward + right.inward).toBe(0)
  expect(left).toMatchObject({
    ...wheelMaterial('hardWheel'),
    radius: 0.045,
    speed: 7.5,
    pull: 70,
    strokes: { 'mine-7': 0.2, 'mine-7 out': 1, shoot: 1 },
  })
  const seat = robot.pockets[0]
  expect(seat.piece).toBe('mine-7')
  expect(seat.hold).toBeUndefined()
  expect(mounted(floor, seat).position.y).toBeCloseTo(0.025, 9)
  expect(mounted(floor, seat).position.x).toBeCloseTo(0.81, 9)
  expect(mounted(solveLinks(robot, robot.poses.high), seat).position.y).toBeCloseTo(0.875, 9)
  expect(robot.poses.shoot).toEqual([0.85, Math.PI / 4])
  expect(robot.handles[seat.piece]).toEqual(['floor', 'carry', 'high', 'shoot'])
})

test('reject typos, impossible travel and invalid values before generating a file', () => {
  for (const [key, [low, high]] of Object.entries(prototypeRanges)) {
    for (const value of [NaN, Infinity, low - 0.001, high + 0.001, String(low)]) {
      expect(() => makePrototype({ [key]: value })).toThrow(key)
    }
  }
  for (const invalid of [
    { id: 'prototype' },
    { piece: 'constructor' },
    { piece: '' },
    { piece: 'test out' },
    { piece: 'a'.repeat(41) },
    { team: 1.2 },
    { rollerMaterial: 'steel' },
    { rollerMaterial: ['tread'] },
    { rollerWidth: 0.04 },
  ])
    expect(() => makePrototype(invalid as Partial<PrototypeOptions>)).toThrow()
  expect(() => makePrototype({ diameter: 0.4, reach: 0.32 })).toThrow('bumper')
  expect(makePrototype()).toEqual(makePrototype(prototypeDefaults))
})

test('automatic intake and the Bench throw button leave the actual piece program intact', () => {
  const robot = makePrototype()
  expect(programs(robot, ['fuel'])).toEqual({ feed: ['fuel'], throws: ['shoot'] })
  const named = makePrototype({ piece: 'shoot' })
  expect(programs(named, ['shoot'])).toEqual({ feed: ['shoot'], throws: ['launch'] })
  const { start, run } = prototypeTrial(robot)
  for (const { command } of run.log)
    command.program = command.wheels === 'out' ? 'shoot' : undefined
  const trial = new Trial(
    { place: places.empty, robot, pieces: { fuel: pieces.fuel.spec } },
    start,
    run,
  )
  try {
    while (trial.repeat());
    expect(trial.events.map((e) => e.type)).toEqual(['gripped', 'released'])
    expect(Math.min(...trial.rollerTrace().speeds.map(([left]) => left))).toBe(
      -prototypeDefaults.ejectSpeed,
    )
  } finally {
    trial.free()
  }
})

const cli = (...args: string[]) =>
  Bun.spawnSync([process.execPath, 'tools/kickoff/robot.ts', ...args])
test('the CLI and the Bench file picker round-trip the same designs', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'prototype-'))
  const path = join(folder, 'jade.json')
  try {
    const defaults = cli()
    expect(defaults.exitCode, defaults.stderr.toString()).toBe(0)
    expect(JSON.parse(defaults.stdout.toString())).toEqual(makePrototype())
    const result = cli(
      '-o',
      path,
      '--piece',
      'mine-7',
      '--name',
      'Jade',
      '--diameter',
      '0.18',
      '--roller-material',
      'hardWheel',
      '--frame-width',
      '0.6',
    )
    expect(result.exitCode, result.stderr.toString()).toBe(0)
    const json = await readFile(path, 'utf8')
    const loaded = await loadFiles([new File([json], 'jade.json')])
    expect(loaded.problems).toEqual([])
    expect(loaded.robot?.spec).toEqual(
      makePrototype({
        piece: 'mine-7',
        name: 'Jade',
        diameter: 0.18,
        rollerMaterial: 'hardWheel',
        frameWidth: 0.6,
      }),
    )
    expect(await checkRobotFile(path)).toMatchObject({
      ok: true,
      status: 'pass',
      stops: 0,
      replay: { matched: true },
    })
    for (const args of [
      ['--unknown', 'a'],
      ['--gap', '120mm'],
      ['--lift', '1', '--lift', '0.7'],
      ['--pull', '0'],
      ['-o', path],
    ]) {
      const failed = cli(...args)
      expect(failed.exitCode).not.toBe(0)
      expect(failed.stdout.toString()).toBe('')
    }
    expect(await readFile(path, 'utf8')).toBe(json)
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}, 30_000)

function trialFor(robot: RobotSpec, piece: PieceSpec = pieces.fuel.spec, lateral = 0) {
  const { start, run } = prototypeTrial(robot, lateral)
  return new Trial(
    { place: places.empty, robot, pieces: { [start.pieces[0].kind]: piece } },
    start,
    run,
  )
}

test('an initially free Fuel ball loads both shafts, rides the lift and flies out under reverse power', () => {
  const robot = makePrototype()
  const trial = trialFor(robot)
  try {
    const ball = trial.pieces[0]
    expect(trial.robot.held).toHaveLength(0)
    expect(trial.reading(0).pressed).toBeFalse()
    expect(ball.position[0]).toBeCloseTo(1.2, 6)
    const release = trial.log.find((e) => e.command.wheels === 'out')!.step
    while (trial.step < release) trial.repeat()
    expect(trial.events).toMatchObject([{ type: 'gripped', piece: ball.id }])
    expect(trial.robot.held[0].id).toBe(ball.id)
    expectPose(trial.robot, robot.poses.shoot)
    expect(trial.chassis.x).toBeCloseTo(0.45, 2)
    expect(trial.pieces[0].position[1]).toBeGreaterThan(1.25)
    const trace = trial.rollerTrace()
    expect(trace.loads.some(([a, b]) => a > 10 && b > 10)).toBeTrue()
    const x = trial.pieces[0].position[0]
    while (trial.step < release + 4) trial.repeat()
    expect(trial.robot.held).toHaveLength(0)
    expect(trial.robot.gripping).toHaveLength(0)
    expect(trial.robot.treads.every((t) => t < 0)).toBeTrue()
    const [forward, up] = trial.pieces[0].velocity
    expect(forward).toBeGreaterThan(1)
    expect(up).toBeGreaterThan(0.4)
    while (trial.repeat());
    expect(trial.events).toMatchObject([
      { type: 'gripped', piece: ball.id },
      { type: 'released', piece: ball.id },
    ])
    expect(trial.pieces[0].position[0]).toBeGreaterThan(x + 1)
    const hash = trial.hash()
    trial.rewind(0)
    while (trial.repeat());
    expect(trial.hash()).toBe(hash)
  } finally {
    trial.free()
  }
})

test('identical commands miss at 160 mm and squeeze harder at 120 mm than 130 mm', () => {
  const { start, run } = prototypeTrial()
  function measure(gap: number) {
    const robot = makePrototype({ gap })
    const trial = new Trial(
      { place: places.empty, robot, pieces: { fuel: pieces.fuel.spec } },
      start,
      run,
    )
    try {
      while (trial.repeat());
      const peak = Math.max(...trial.rollerTrace().loads.map(([a, b]) => a + b))
      return { peak, events: trial.events, y: trial.pieces[0].position[1] }
    } finally {
      trial.free()
    }
  }
  const normal = measure(0.13),
    narrow = measure(0.12),
    wide = measure(0.16)
  expect(narrow.events.map((e) => e.type)).toEqual(['gripped', 'released'])
  expect(normal.peak).toBeGreaterThan(20)
  expect(narrow.peak).toBeGreaterThan(1.5 * normal.peak)
  expect(wide.peak).toBe(0)
  expect(wide.events).toHaveLength(0)
  expect(wide.y).toBeCloseTo(0.075, 3)
})

test('a custom, off-centre foam ball follows its own piece ID and dimensions', () => {
  const ball = buildPiece(startingDraft('ball', 'Practice'))
  const trial = trialFor(makePrototype({ piece: 'mine-5', diameter: 0.18 }), ball, 0.02)
  try {
    expect(trial.pieces[0].kind).toBe('mine-5')
    expect(trial.pieces[0].position[1]).toBeCloseTo(0.09, 6)
    while (trial.repeat());
    expect(trial.events.map((e) => e.type)).toEqual(['gripped', 'released'])
  } finally {
    trial.free()
  }
})

test('a long arm can fold past the mast and a field crossbar physically stops the lift', () => {
  const world = new RigidWorld({
    pieces: {},
    fixtures: [
      ...(emptyField.fixtures ?? []),
      {
        id: 'gate',
        parts: [{ at: [0.63, 0.6, 0], shape: { type: 'box', half: [0.05, 0.04, 0.25] } }],
      },
    ],
  })
  try {
    const long = makePrototype({ frameWidth: 0.5, reach: 0.9 })
    const rig = world.addRobot(long, { x: -3, z: 0, yaw: 0 }, 'floor')
    expect(rig.canSwing(long.poses.stow)).toBeTrue()
    const robot = world.addRobot(makePrototype(), { x: 0, z: 0, yaw: 0 }, 'floor')
    expect(robot.canSwing(robot.spec.poses.high)).toBeFalse()
    robot.aim('high')
    world.advance(1.2)
    expect(robot.arrived).toBeFalse()
    // 219 mm unloaded clearance, then 26 mm of compression and a 65 mrad
    // tilt across the 310 mm from the pivot to the near edge of the gate.
    expect(robot.joints[0]).toBeCloseTo(0.219 + 0.026 + 0.31 * Math.tan(0.065), 3)
    expect(robot.clashes[0]).toMatchObject({ link: 'arm', other: { type: 'fixture', id: 'gate' } })
  } finally {
    world.free()
  }
})

test('competition model locates the swerve modules and moving shafts on the physical robot', () => {
  const robot = makePrototype(design)
  const paint = createFrcMaterials()
  const model = competitionRobot(robot, paint, 'blue', robot.team)
  const trial = new Trial(
    { place: places.empty, robot, pieces: {} },
    { robot: { x: 0, z: 0, yaw: 0 }, joints: robot.poses.shoot, pieces: [] },
  )
  try {
    model.pose(trial.sample(0).robot)
    model.root.updateMatrixWorld(true)
    const position = (name: string) =>
      model.root.getObjectByName(name)!.getWorldPosition(new Vector3())
    const { modules, wheelRadius } = driveProfile(robot.drivetrain).drive
    for (const [i, [x, z]] of modules.entries())
      expect(
        position(`Drive wheel ${i + 1}`).distanceTo(new Vector3(x, wheelRadius, z)),
      ).toBeLessThan(1e-6)
    const at = solveLinks(robot, robot.poses.shoot)
    for (const r of robot.rollers)
      expect(position(r.id).distanceTo(mounted(at, r).position)).toBeLessThan(1e-6)
  } finally {
    trial.free()
    model.dispose()
    paint.dispose()
  }
})
