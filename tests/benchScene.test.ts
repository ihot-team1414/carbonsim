import { afterEach, expect, spyOn, test } from 'bun:test'
import * as T from 'three'
import {
  dents,
  loadPhysics,
  mechanismOf,
  turn,
  type Pose,
  type TrackedRobot,
} from '../shared/physics/rigid'
import { compose, identity } from '../shared/physics/rigid/math'
import { varyRobot } from '../shared/physics/rigid/tolerances'
import { samplePiece } from '../shared/physics/rigid/variation'
import { rate, sequence, Trial } from '../shared/trial'
import { ground } from '../shared/view/ground'
import * as stages from '../shared/view/renderer'
import { localField } from '../src/bench/fields'
import { seasonPieces } from '../src/bench/pieces'
import * as charged from '../src/bench/renderer/charged'
import * as crescendo from '../src/bench/renderer/crescendo'
import * as imported from '../src/bench/renderer/imported'
import { PieceView } from '../src/bench/renderer/pieceView'
import * as models from '../src/bench/renderer/robotView'
import { createScene, type Frame } from '../src/bench/renderer/scene'
import { robots, type Robot } from '../src/bench/robots'

const before = [ground.groundLight.value, ground.groundWear.value]
afterEach(() => {
  ;[ground.groundLight.value, ground.groundWear.value] = before
})

// Leave just the browser and its WebGL context out of the scene.
async function stage() {
  const scene = new T.Scene()
  const create = spyOn(stages, 'createStage').mockReturnValue({
    scene,
    renderer: {},
    camera: new T.PerspectiveCamera(),
    controls: Object.assign(new T.EventDispatcher(), { target: new T.Vector3(), update() {} }),
    ready: Promise.resolve(),
  } as unknown as ReturnType<typeof stages.createStage>)
  const observer = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe() {}
    },
  })
  try {
    const bench = await createScene({} as HTMLElement)
    return { bench, world: scene.children[0] }
  } finally {
    create.mockRestore()
    if (observer) Object.defineProperty(globalThis, 'ResizeObserver', observer)
    else Reflect.deleteProperty(globalThis, 'ResizeObserver')
  }
}

function arena(name: string) {
  return localField({
    version: 1,
    name,
    bounds: [9, 17, -10, -4],
    fixtures: [
      {
        id: 'gate',
        moving: true,
        at: [12, 1, -7],
        parts: [{ shape: { type: 'box', half: [0.5, 0.05, 0.05] } }],
      },
    ],
    joints: [
      {
        id: 'gate',
        type: 'hinge',
        axis: [0, 0, 1],
        pivot: [11.5, 1, -7],
        mass: 1,
        inertia: 0.5,
        min: -1,
        max: 0,
      },
    ],
    mesh: {
      positions: [12, 1, -7, 12.5, 1, -7, 12, 1.05, -7],
      indices: [0, 1, 2],
      groups: [{ start: 0, count: 3, surface: 'steel', fixture: 'gate' }],
    },
  })
}

function frame({ spec }: Robot, joints = Object.values(spec.poses)[0]): Frame {
  const mechanism = mechanismOf(spec)
  const chassis = { x: 0.27, z: -0.4, yaw: 0.75, pitch: 0.14, roll: -0.058 }
  const solved = mechanism.solve(chassis, joints)
  const robot: TrackedRobot = {
    id: 0,
    chassis,
    joints: [...joints],
    treads: spec.rollers.map(() => 0),
    links: Object.fromEntries(mechanism.links.map((id, i) => [id, solved[i]])),
  }
  return { robot, time: 0, seconds: 0, pieces: [] }
}

function at(node: T.Object3D, pose: Pose) {
  const p = node.getWorldPosition(new T.Vector3())
  const q = node.getWorldQuaternion(new T.Quaternion())
  expect(p.distanceTo(new T.Vector3(...pose.position))).toBeLessThan(1e-7)
  expect(q.angleTo(new T.Quaternion(...pose.rotation))).toBeLessThan(1e-7)
}

test('a local field and its outline seek together, including toggles and replacement by another local field', async () => {
  await loadPhysics()
  const { bench, world } = await stage()
  const first = arena('First')
  const robot = { ...robots.get('carbon')!, look: 'shapes' as const }
  const { run, hold } = sequence(robot.spec)
  hold(24, 'stow')
  const trial = new Trial(
    { place: first, robot: robot.spec, pieces: {} },
    { robot: { x: 15, z: -7, yaw: 0 }, joints: robot.spec.poses.stow, pieces: [] },
    run,
  )
  const time = 16.5 / rate
  let replay: Frame
  const home = { ...trial.sample(0), time: 0, seconds: 0 }
  try {
    while (trial.repeat()) {}
    replay = { ...trial.sample(time), time, seconds: 0 }
  } finally {
    trial.free()
  }
  const {
    position: [x, y, z],
    rotation,
  } = replay.fixtures!.gate
  expect(y).toBeLessThan(0.99)
  const moved: Pose = { position: [x - first.center.x, y, z - first.center.z], rotation }
  expect(await bench.setSetup(first, robot)).toBeTrue()
  const active = world.getObjectByName('First')!
  const mesh = active.getObjectByName('gate')!
  const carpet = ground.groundLight.value!
  const released: string[] = []
  carpet.addEventListener('dispose', () => released.push('carpet'))
  ;(mesh.children[0] as T.Mesh).geometry.addEventListener('dispose', () => released.push('mesh'))
  bench.show(replay)
  bench.showShapes(true)
  const outline = () => world.getObjectsByProperty('name', 'gate').find((o) => o !== mesh)!
  at(mesh, moved)
  at(outline(), moved)
  bench.show({ ...home, fixtures: undefined })
  for (const node of [mesh, outline()]) at(node, { position: [-1, 1, 0], rotation: identity })
  bench.show(replay)
  at(outline(), moved)
  const wire = outline().children[0] as T.LineSegments
  wire.geometry.addEventListener('dispose', () => released.push('outline'))
  expect(await bench.setPlace(first)).toBeTrue()
  expect(ground.groundLight.value).toBe(carpet)
  expect(released).toEqual([])
  expect(await bench.setPlace(arena('Second'))).toBeTrue()
  expect(released.sort()).toEqual(['carpet', 'mesh', 'outline'])
  expect(active.parent).toBeNull()
  expect(ground.groundLight.value).not.toBe(carpet)
  expect(world.getObjectsByProperty('name', 'gate')).toHaveLength(2)
  for (const node of world.getObjectsByProperty('name', 'gate'))
    at(node, { position: [-1, 1, 0], rotation: identity })
  await bench.setPlace('empty')
  expect(world.getObjectByName('gate')).toBeUndefined()
  expect(ground.groundLight.value).not.toBeNull()
})

test('a late or failed setup releases only the uncommitted resources and keeps the carpet', async () => {
  const { bench, world } = await stage()
  const current = arena('Current')
  await bench.setPlace(current)
  const root = world.getObjectByName('Current')!
  const carpet = ground.groundLight.value
  const robot = robots.get('carbon')!
  const released: string[] = []
  const build = imported.importedField
  const load = spyOn(imported, 'importedField').mockImplementation((field, paint) => {
    const view = build(field, paint)
    const mesh = view.root.getObjectByProperty('isMesh', true) as T.Mesh
    mesh.geometry.addEventListener('dispose', () => released.push(field.name))
    return view
  })
  const pending = Promise.withResolvers<models.RobotView>()
  const model = spyOn(models, 'loadRobotView').mockReturnValueOnce(pending.promise)
  const candidate = {
    root: new T.Group(),
    pose() {},
    dispose() {
      released.push('robot')
    },
  }
  try {
    const late = bench.setSetup(arena('Late'), robot)
    await bench.setPlace(current)
    pending.resolve(candidate)
    expect(await late).toBeFalse()
    expect(released.sort()).toEqual(['Late', 'robot'])
    model.mockRejectedValueOnce(new Error('unavailable'))
    await expect(bench.setSetup(arena('Failed'), robot)).rejects.toThrow('unavailable')
    expect(released.at(-1)).toBe('Failed')
    model.mockResolvedValueOnce(candidate)
    load.mockImplementationOnce((field, paint) =>
      build(field, {
        ...paint,
        get() {
          throw new Error('bad finish')
        },
      }),
    )
    const cleanup = spyOn(T.BufferGeometry.prototype, 'dispose')
    try {
      await expect(bench.setSetup(arena('Broken'), robot)).rejects.toThrow('bad finish')
      expect(cleanup).toHaveBeenCalledTimes(1)
    } finally {
      cleanup.mockRestore()
    }
    expect(released).toEqual(['Late', 'robot', 'Failed', 'robot'])
    expect(ground.groundLight.value).toBe(carpet)
    expect(root.parent).toBe(world)
    expect(candidate.root.parent).toBeNull()
  } finally {
    load.mockRestore()
    model.mockRestore()
    await bench.setPlace('empty')
  }
})

test('two pieces of the same kind use individual contacts, compression and scale on one nominal model', async () => {
  const { bench, world } = await stage()
  const robot = { ...robots.get('atoll')!, look: 'shapes' as const }
  const algae = seasonPieces.find((p) => p.id === 'algae')!
  const state = frame(robot, robot.spec.poses.algae_low)
  const assembly = varyRobot(robot.spec, 0, {
    seed: 2,
    rollerRadius: [0.87, 0.87],
    railOffset: [0.003, 0.003],
  })
  const pocket = robot.spec.pockets.find((p) => p.piece === algae.id)!
  const pose = compose(state.robot.links[pocket.link], {
    position: pocket.at,
    rotation: pocket.rotation ?? identity,
  })
  const ball = { id: 7, kind: algae.id, scale: 1.08, ...pose }
  const sample = samplePiece(algae.spec, algae.id, ball.id, {
    seed: 1,
    profiles: { algae: { size: [ball.scale, ball.scale] } },
  })
  const rest = {
    id: 11,
    kind: algae.id,
    scale: 0.9,
    position: [3, 1, 0] as const,
    rotation: identity,
  }
  const spec = samplePiece(algae.spec, algae.id, rest.id, {
    seed: 1,
    profiles: { algae: { size: [rest.scale, rest.scale] } },
  })
  const shape = spec.body[0].shape
  if (shape.type !== 'ball') throw new Error('Expected an algae ball')
  const r = shape.radius
  const actual = dents(sample, ball, assembly, state.robot.links)
  expect(actual).not.toEqual(dents(algae.spec, ball, assembly, state.robot.links))
  expect(actual).not.toEqual(dents(sample, ball, robot.spec, state.robot.links))
  await bench.setSetup('empty', robot)
  bench.setCatalog(new Map([[algae.id, algae]]))
  bench.showShapes(true)
  const shaft = assembly.rollers.findIndex((r, i) => r.at !== robot.spec.rollers[i].at)
  state.robot.treads[shaft] = 0.8
  const draw = spyOn(PieceView.prototype, 'shape')
  try {
    bench.show({
      ...state,
      robotSpec: assembly,
      seconds: 0.02,
      pieces: [ball, rest],
      specs: new Map([
        [ball.id, sample],
        [rest.id, spec],
      ]),
      compression: new Map([
        [
          rest.id,
          {
            strain: [0, 0, 0, 0, 0, 0],
            bulkVolumeRatio: 1,
            faces: [{ normal: [0, -1, 0], offset: r - 0.04 }],
          },
        ],
      ]),
    })
    expect(draw.mock.calls[0][0]).toEqual(actual)
    const { id, at: center } = assembly.rollers[shaft]
    const axles = world.getObjectsByProperty('name', id)
    expect(axles).toHaveLength(2)
    const wireAxle = axles.find((o) => o.children[0].children[0] instanceof T.LineSegments)!
    expect(wireAxle.position.toArray()).toEqual([...center])
    const [a, b] = axles.map((o) => o.children[0].getWorldQuaternion(new T.Quaternion()))
    expect(a.angleTo(b)).toBeLessThan(1e-7)
    expect(state.robot.treads[shaft]).toBe(0.8)
    const pair = world.children.filter((o) => o.position.x === 3)
    expect(pair).toHaveLength(2)
    const wire = pair.find((o) => o.children[0] instanceof T.LineSegments)!
    const skin = pair.find((o) => o !== wire)!
    const bounds = (o: T.Object3D) => new T.Box3().setFromObject(o, true)
    expect(bounds(skin).min.y).toBeCloseTo(1 - r + 0.04, 6)
    expect(bounds(wire).min.y).toBeCloseTo(1 - r, 6)
    bench.show({ ...state, pieces: [{ ...rest, scale: undefined }] })
    expect(world.getObjectsByProperty('name', id)).not.toContain(wireAxle)
    for (const node of pair) expect(bounds(node).min.y).toBeCloseTo(1 - r / rest.scale, 6)
    bench.setCatalog(new Map())
    for (const node of pair) expect(node.parent).toBeNull()
  } finally {
    draw.mockRestore()
  }
})

test('Carbon and Encore CAD follow the solved links through a load and rewind with unchanged encoders', async () => {
  const { bench } = await stage()
  // Retain each rig's pivot hierarchy without loading its browser assets.
  const base = new T.Group(),
    mount = new T.Group(),
    upper = new T.Group()
  const lower = new T.Group(),
    hand = new T.Group()
  base.add(mount.add(upper.add(lower.add(hand))))
  const root = new T.Group(),
    carriage = new T.Group(),
    pinion = new T.Group()
  root.add(carriage.add(pinion))
  const carbon = spyOn(charged, 'loadCarbon').mockResolvedValueOnce({
    base,
    mount,
    upper,
    lower,
    hand,
    rollers: [],
  } as unknown as Awaited<ReturnType<typeof charged.loadCarbon>>)
  const encore = spyOn(crescendo, 'loadEncore').mockResolvedValueOnce({
    root,
    carriage,
    pinion,
    rollers: [],
    cloth: new T.MeshPhysicalMaterial(),
  } as unknown as Awaited<ReturnType<typeof crescendo.loadEncore>>)
  try {
    for (const [id, nodes] of [
      ['carbon', { base, shoulder: upper, elbow: lower, wrist: hand }],
      ['encore', { base: root, shooter: carriage }],
    ] as const) {
      const design = robots.get(id)!
      await bench.setRobot(design)
      const rest = frame(design)
      const loaded = structuredClone(rest)
      for (const [name, pose] of Object.entries(loaded.robot.links)) {
        if (name === 'base') continue
        loaded.robot.links[name] = compose(pose, {
          position: [0.012, -0.017, 0.013],
          rotation: turn([1, 0, 0], 0.08),
        })
      }
      for (const state of [rest, loaded, rest]) {
        bench.show(state)
        for (const [name, node] of Object.entries(nodes)) at(node, state.robot.links[name])
      }
    }
  } finally {
    carbon.mockRestore()
    encore.mockRestore()
  }
})
