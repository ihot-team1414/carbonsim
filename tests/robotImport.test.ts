import { expect, test } from 'bun:test'
import { loadPhysics, RigidWorld } from '../shared/physics/rigid'
import {
  checkRobot,
  checkRobotLayout,
  checkShape,
  readRobotSpec,
  solveLinks,
  type RobotSpec,
  type ShapeSpec,
} from '../shared/robot'
import { carbon } from '../src/2023/pieces'
import { rigged } from '../src/2023/pieces/technique'
import { robots } from '../src/2023/robots'
import { encore } from '../src/2024/robots/encore'
import { checkLayout, readSpec } from '../src/bench/spec'
import { forklift, underBumper, yard } from './rigid/otherGames'

const json = (value: unknown) => JSON.parse(JSON.stringify(value))

test('the bench and a new season can read the same descriptions and packer output', () => {
  expect(readSpec).toBe(readRobotSpec)
  expect(checkLayout).toBe(checkRobotLayout)
  const charged = [carbon, ...Object.values(robots)]
  for (const spec of [...charged, ...charged.map(rigged), encore, underBumper]) {
    expect(checkRobot(spec), spec.id).toEqual([])
    const packed = json({ spec, zero: {}, mesh: spec.mesh })
    const read = readRobotSpec(packed)
    expect(read.problems, spec.id).toEqual([])
    expect(json(read.spec)).toEqual(json({ ...spec, mesh: undefined }))
    expect(readRobotSpec(packed.spec)).toEqual(read)
    expect(checkRobot(read.spec!)).toEqual([])
  }
})

test('mesh URLs and unrecognised data stay out of the robot, including nested data', () => {
  const input = json({
    ...robots[2910],
    mesh: 'https://invalid.example/robot.bin',
    extra: 'metadata',
    halfLength: 0.48,
    drivetrain: { hardware: { wheelbase: 0.3, trackwidth: 0.25 }, limits: { maxSpeed: 3 } },
  })
  input.colliders[0].pin = true
  const { spec, problems } = readRobotSpec(input)
  expect(problems).toEqual([])
  expect(spec!.mesh).toBeUndefined()
  expect(spec).not.toHaveProperty('extra')
  expect(spec!.colliders[0]).not.toHaveProperty('pin')
  expect(spec!.halfLength).toBe(0.48)
  expect(spec!.drivetrain).toEqual(input.drivetrain)
  input.drivetrain.limits.maxSpeed = 0
  input.colliders[0].shape.half[0] = -1
  input.rollers[0].strokes.cone = Infinity
  expect(spec!.drivetrain!.limits!.maxSpeed).toBe(3)
  expect(spec!.colliders[0]).toEqual(robots[2910].colliders[0])
  expect(spec!.rollers[0]).toEqual(robots[2910].rollers[0])
})

const [lift] = forklift.joints
const [shaft] = forklift.rollers
const [plate] = forklift.colliders
const [seat] = underBumper.pockets

// Only the middle part of the counterweight's travel is reachable. A second
// follower fits its stops precisely when driven from that smaller interval.
const cascade: RobotSpec = {
  ...forklift,
  joints: [
    lift,
    {
      ...lift,
      id: 'counterweight',
      parent: 'lift',
      origin: [0, 0, 0],
      min: -1,
      max: 1,
      follows: { joint: 'lift', ratio: -0.5, offset: 0.45 },
    },
    {
      ...lift,
      id: 'end',
      parent: 'counterweight',
      origin: [0, 0, 0],
      min: -0.2,
      max: 0.7,
      follows: { joint: 'counterweight', ratio: 2, offset: -0.2 },
    },
  ],
  shell: [{ ...plate, link: 'end' }],
  selfCollisions: [
    ['base', 'end'],
    ['lift', 'counterweight'],
  ],
}

test('cascades propagate signed gearing and offsets through the reachable range', () => {
  const { spec, problems } = readRobotSpec(cascade)
  expect(problems).toEqual([])
  expect(spec!.selfCollisions).toEqual(cascade.selfCollisions)
  expect(spec!.poses.stow).toEqual([0])
  expect(solveLinks(spec!, spec!.poses.high).get('end')!.position.y).toBeCloseTo(0.869, 10)
  const [first, second, last] = cascade.joints
  const bad = { ...cascade, joints: [first, second, { ...last, min: -0.19 }] }
  // The high pose is within bounds but the full travel would break this link.
  expect(checkRobot(bad).join()).toContain('end outside its travel')
  expect(readRobotSpec(bad).spec).toBeUndefined()
  // A rounding error tolerated at the driver can be too big at its follower.
  reject(
    {
      joints: [
        { ...lift, max: 0.001 },
        { ...lift, id: 'slide', max: 1, follows: { joint: 'lift', ratio: 1000 } },
      ],
      poses: { low: [0], high: [0.0010001] },
    },
    'slide outside its travel',
  )
})

test('missing credit and stow use safe defaults without modifying the input', () => {
  const input = {
    ...forklift,
    poses: {},
    handles: {},
    joints: [{ ...lift, min: 0.2 }],
    credit: undefined,
  }
  const { spec, problems } = readRobotSpec(input)
  expect(problems).toEqual([])
  expect(spec!.credit).toEqual({ url: '', terms: '' })
  expect(spec!.poses.stow).toEqual([0.2])
  expect(input.poses).toEqual({})
  expect(readRobotSpec({ ...input, poses: { start: [0.3] } }).spec!.poses.stow).toEqual([0.3])
  expect(readRobotSpec({ ...underBumper, poses: {}, handles: {} }).spec!.poses.stow).toEqual([])
  const poses = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`step ${i}`, [0.3]]))
  const full = readRobotSpec({ ...input, poses })
  expect(full.problems).toEqual([])
  expect(readRobotSpec(json(full.spec))).toEqual(full)
})

test('size limits on shared files leave small typed physics rigs usable', () => {
  const press = { ...underBumper, mass: 1, half: 0.1 }
  expect(checkRobot(press)).toEqual([])
  expect(readRobotSpec(press).problems.join()).toContain('mass')
})

test('the imported forklift lifts a spool exactly as the typed design does', async () => {
  await loadPhysics()
  const run = (spec: RobotSpec) => {
    const world = new RigidWorld(yard)
    try {
      const id = world.add('spool', { position: [1, 0, 0.02] })
      const robot = world.addRobot(spec, { x: 0, z: 0, yaw: 0 }, 'low')
      robot.intake('spool')
      for (let i = 0; i < 288; i++) {
        if (i === 144) robot.aim('high')
        robot.drive({ x: Math.min(0.4, ((i + 1) * 0.8) / 120), z: 0, yaw: 0 })
        world.step()
      }
      expect(robot.held[0]?.id).toBe(id)
      return world.get(id)!.position
    } finally {
      world.free()
    }
  }
  const result = run(readRobotSpec(json(forklift)).spec!)
  expect(result[1]).toBeGreaterThan(0.7)
  expect(result).toEqual(run(forklift))
})

// A physically invalid value can be perfectly legal TypeScript.
function reject(change: Partial<RobotSpec>, reason: string) {
  const robot = { ...forklift, ...change }
  expect(checkRobot(robot).join('\n'), reason).toContain(reason)
  const { spec, problems } = readRobotSpec(robot)
  expect(spec, reason).toBeUndefined()
  expect(problems.join('\n'), reason).toContain(reason)
}

test('bad frames, drive settings and dangling mechanism references are explained', () => {
  reject({ mass: Infinity }, 'mass')
  reject({ half: 0 }, 'half')
  reject({ halfLength: -0.2 }, 'halfLength')
  reject({ team: 12.5 }, 'team')
  reject({ drivetrain: { hardware: { wheelRadius: 0 } } }, 'drivetrain.hardware.wheelRadius')
  reject({ joints: [{ ...lift, origin: [1e300, 0, 0] }] }, 'joints[0].origin')
  reject({ joints: [{ ...lift, acceleration: NaN }] }, 'acceleration')
  reject({ joints: [{ ...lift, rate: 0 }] }, 'rate')
  reject({ joints: [{ ...lift, axis: [0, 2, 0] }] }, 'unit axis')
  reject({ joints: [lift, lift] }, 'Duplicate link')
  reject({ joints: [{ ...lift, parent: 'missing' }] }, 'before its parent')
  for (const joint of ['base', 'lift', 'missing'])
    reject({ joints: [{ ...lift, follows: { joint, ratio: 1 } }] }, 'joint it follows')
  reject({ joints: [{ ...lift, follows: { joint: 'lift', ratio: 0 } }] }, 'follows.ratio')
  reject(
    { joints: [{ ...lift, follows: { joint: 'lift', ratio: 2, offset: NaN } }] },
    'follows.offset',
  )
  reject({ selfCollisions: [['lift', 'lift']] }, 'distinct links')
  reject({ selfCollisions: [['base', 'unknown']] }, 'Unknown link')
  reject(
    {
      selfCollisions: [
        ['base', 'lift'],
        ['lift', 'base'],
      ],
    },
    'repeats',
  )
  reject({ shell: [{ ...plate, link: 'loose' }] }, 'Unknown link loose')
  reject({ shell: [{ ...plate, rotation: [0, 0, 0, 0] }] }, 'shell[0].rotation')
  reject({ colliders: [{ ...plate, at: [NaN, 0, 0] }] }, 'colliders[0].at')
  reject({ rollers: [{ ...shaft, rotation: [0, 1, 0, 1] }] }, 'rollers[0].rotation')
  reject({ pockets: [{ ...seat, rotation: [0, 0, 0, 3] }] }, 'pockets[0].rotation')
})

test('box rounding, radii and hulls are safe for both shell and piece contact', () => {
  const bad: ShapeSpec[] = [
    { type: 'ball', radius: 0 },
    { type: 'cylinder', radius: 0.1, halfHeight: -1 },
    { type: 'box', half: [1, 0, 1] },
    { type: 'box', half: [1, 0.1, 1], round: 0.11 },
    { type: 'box', half: [1, 1, 1], round: -0.1 },
    { type: 'hull', points: [] },
    {
      type: 'hull',
      points: [
        [0, 0, 0],
        [1, 3, 5],
        [1, 3, 5],
        [1, 3, 5],
      ],
    },
    {
      type: 'hull',
      points: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
    },
    {
      type: 'hull',
      points: [
        [0, 0, 0],
        [1, 1, 1],
        [1, 0, 0],
        [0, 1, 1],
      ],
    },
  ]
  for (const shape of bad) {
    reject({ shell: [{ ...plate, shape }] }, 'shell[0].shape')
    reject({ colliders: [{ ...plate, shape }] }, 'colliders[0].shape')
  }
  expect(
    checkShape({
      type: 'hull',
      points: [
        [0, 0, 0],
        [0, 0, 0],
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
    }),
  ).toEqual([])
})

test('roller and pocket tuning must be usable and a named pose must exist', () => {
  reject({ rollers: [shaft, shaft] }, 'Duplicate roller')
  reject({ rollers: [{ ...shaft, wheels: [0, 0] }] }, 'rollers[0].wheels')
  for (const [key, value] of Object.entries({
    radius: 0,
    speed: 0,
    wheels: [],
    stiffness: 0,
    friction: -0.1,
    width: -1,
    pull: 0,
    strokes: { feed: 1.01 },
  }))
    reject({ rollers: [{ ...shaft, [key]: value }] }, 'rollers[0].' + key)
  reject({ pockets: [{ ...seat, hold: -5 }] }, 'pockets[0].hold')
  reject({ pockets: [{ ...seat, within: 0 }] }, 'pockets[0].within')
  reject({ rear: ['missing'] }, 'Missing pose missing')
  reject({ shots: { missing: { speed: 2, direction: [1, 0, 0] } } }, 'Missing pose missing')
  reject({ shots: { low: { speed: 2, direction: [0, 0, 0] } } }, 'shots.low.direction')
  reject({ shots: { low: { speed: 0, direction: [0, 1, 0] } } }, 'shots.low.speed')
  reject({ standoff: { missing: 0 } }, 'Missing pose missing')
  reject({ standoff: { high: Infinity } }, 'standoff.high')
})

test('reserved keys cannot resolve to inherited poses, programs, links or pieces', () => {
  for (const name of ['__proto__', 'constructor', 'toString', 'prototype', 'valueOf']) {
    reject({ id: name }, 'reserved name')
    reject({ poses: { [name]: [0] } }, 'reserved name')
    reject({ handles: { spool: [name] } }, 'reserved name')
    reject({ handles: { [name]: ['low'] } }, 'reserved name')
    reject({ joints: [{ ...lift, id: name }] }, 'reserved name')
    reject({ rollers: [{ ...shaft, strokes: { [name]: 1 } }] }, 'reserved name')
    reject({ pockets: [{ ...seat, piece: name }] }, 'reserved name')
  }
  const { spec } = readRobotSpec(carbon)
  for (const record of [spec!.poses, spec!.handles, spec!.rollers[0].strokes!])
    expect(record['constructor']).toBeUndefined()
})

test('untyped optional data and oversized inputs report paths without throwing', () => {
  const bad = [
    { credit: { url: 5 } },
    { mesh: {} },
    { shell: [null] },
    { shell: {} },
    { rollers: [{ ...shaft, strokes: [] }] },
    { pockets: [{ ...seat, within: 'close' }] },
    { joints: [{ ...lift, parent: 1 }] },
    { joints: [{ ...lift, follows: null }] },
    { joints: Array(25).fill(lift) },
    { poses: { low: Array(1) } },
    { colliders: [{ ...plate, shape: { type: 'hull', points: Array(65).fill([0, 0, 0]) } }] },
    { selfCollisions: [['lift']] },
    { drivetrain: { hardware: { modules: [] } } },
    { shots: { high: null } },
    { rear: 'low' },
    { standoff: [] },
    { handles: [] },
  ]
  for (const change of bad) {
    const value = { ...forklift, ...change }
    const problems = checkRobotLayout(value)
    expect(problems.join('\n')).toContain(Object.keys(change)[0])
    expect(readRobotSpec({ spec: value })).toEqual({ problems })
  }
  for (const raw of [null, 4, [], {}, { spec: null }, Object.create(forklift)]) {
    const { spec, problems } = readRobotSpec(raw)
    expect(spec).toBeUndefined()
    expect(problems.length).toBeGreaterThan(0)
    expect(problems.length).toBeLessThanOrEqual(12)
  }
})

test('hooks and motors must name moving links of the robot', () => {
  const joint = {
    type: 'prismatic',
    origin: [0, 0, 0],
    axis: [0, 1, 0],
    min: 0,
    max: 1,
    rate: 1,
    acceleration: 4,
  }
  const climber = json({
    ...robots[2910],
    joints: [...robots[2910].joints, { ...joint, id: 'climbHook' }],
    poses: Object.fromEntries(
      Object.entries(robots[2910].poses).map(([name, q]) => [name, [...q, 0]]),
    ),
    hooks: ['climbHook'],
    motors: { climbHook: { motor: 'neo', ratio: 20, efficiency: 0.85, drumRadius: 0.02 } },
  })
  const { spec, problems } = readRobotSpec(climber)
  expect(problems).toEqual([])
  expect(spec!.hooks).toEqual(['climbHook'])
  expect(spec!.motors!.climbHook).toEqual({
    motor: 'neo',
    ratio: 20,
    efficiency: 0.85,
    drumRadius: 0.02,
  })
  expect(checkRobot(spec!)).toEqual([])
  for (const link of ['base', 'missing']) {
    expect(readRobotSpec({ ...climber, hooks: [link] }).problems.join()).toContain('hook ' + link)
    const motors = { [link]: climber.motors.climbHook }
    expect(readRobotSpec({ ...climber, motors }).problems.join()).toContain('motor ' + link)
  }
  // A slide cannot turn a torque into a force without a drum.
  const { drumRadius: _, ...bare } = climber.motors.climbHook
  expect(readRobotSpec({ ...climber, motors: { climbHook: bare } }).problems.join()).toContain(
    'motors.climbHook needs a drumRadius',
  )
  for (const wrong of [
    { ...bare, motor: 'cim' },
    { ...bare, ratio: 0 },
    { ...bare, watts: 3 },
  ])
    expect(
      readRobotSpec({ ...climber, motors: { climbHook: wrong } }).problems.length,
    ).toBeGreaterThan(0)
})
