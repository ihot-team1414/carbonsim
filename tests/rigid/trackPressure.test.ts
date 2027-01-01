import { afterEach, expect, test } from 'bun:test'
import * as T from 'three'
import {
  makeSimulation,
  MatchSession,
  neutral,
  type GamePiece,
  type Season,
} from '../../shared/game'
import {
  reach,
  RigidWorld,
  support,
  Track,
  turn,
  type TrackedPiece,
  type Vec3,
  type WorldSpec,
} from '../../shared/physics/rigid'
import { add, rotate } from '../../shared/physics/rigid/math'
import type { RobotSpec } from '../../shared/robot'
import { createFrcMaterials } from '../../shared/view/frcMaterials'
import { gameBatches } from '../../shared/view/gameBatches'
import { pieces as powerUp } from '../../src/2018/cubes'
import { bore } from '../../src/2019/layout'
import { pieces as deepSpace } from '../../src/2019/pieces'
import { pieces as rapidReact } from '../../src/2022/cargo'
import { pieces as rebuilt } from '../../src/2026/fuel'
import { spool } from './otherGames'

const worlds: RigidWorld[] = []
afterEach(() => worlds.splice(0).forEach((w) => w.free()))
function open(spec: WorldSpec) {
  const world = new RigidWorld(spec)
  worlds.push(world)
  return world
}
const plate: RobotSpec = {
  id: 'plate',
  team: 0,
  name: 'Plate',
  credit: { url: '', terms: '' },
  half: 0.14,
  mass: 55,
  joints: [],
  rollers: [],
  pockets: [],
  handles: {},
  poses: { down: [] },
  colliders: [{ link: 'base', at: [0, 0.22, 0], shape: { type: 'box', half: [0.05, 0.21, 0.28] } }],
}
const size = 1.08
const variation = { seed: 7, profiles: { item: { size: [size, size] } } } as const
const ball = rebuilt.fuel
const stock = { item: ball.spec }
const x: Vec3 = [1, 0, 0]
const sides = [-1, 1]
function jig(world: RigidWorld, item: GamePiece) {
  const shape = item.spec.body[0].shape
  const id = world.add('item', {
    position: [0, 0.26, 0],
    rotation: turn([0, 1, 0], shape.type === 'ball' ? 0.7 : 0),
  })
  const radius = support(world.pieceSpec(id).body[0].shape, x)
  const at = (side: number, gap: number) => ({ x: side * (radius + 0.05 + gap), z: 0, yaw: 0 })
  const robots = sides.map((side) => world.addRobot(plate, at(side, 0.01), 'down'))
  function step(gap: number) {
    robots.forEach((robot, i) => robot.drive(at(sides[i], gap)))
    world.step()
  }
  return { id, step, span: 2 * radius, gap: () => robots[1].chassis.x - robots[0].chassis.x - 0.1 }
}

function instance(mesh: T.InstancedMesh, slot = 0) {
  const matrix = new T.Matrix4()
  mesh.getMatrixAt(slot, matrix)
  return matrix
}
function sameStrain(actual: TrackedPiece, expected: TrackedPiece) {
  expect(actual.strain!.compression).toBeCloseTo(expected.strain!.compression, 6)
  expect(actual.strain!.shift).toBeCloseTo(expected.strain!.shift, 6)
  actual.strain!.axis.forEach((v, i) => expect(v).toBeCloseTo(expected.strain!.axis[i], 6))
}

test('real plates shorten varied stock by the solved travel, across every finish and rewind', () => {
  const paint = createFrcMaterials()
  try {
    for (const item of [powerUp.powerCube, deepSpace.cargo2019, rapidReact.blueCargo, ball]) {
      const world = open({ pieces: { item: item.spec }, reactions: true, variation })
      const press = jig(world, item)
      const track = new Track()
      track.record(world)
      for (let tick = 1; tick <= 10; tick++) {
        press.step(0.01 - 0.003 * tick)
        track.record(world)
      }
      const time = world.time
      const before = world.hash()
      const live = track.live(world).pieces[0]
      const patches = world.pressurePatches().get(press.id)!
      expect(patches).toHaveLength(2)
      const closure = patches[0].depth + patches[1].depth
      expect(closure).toBeGreaterThan(0.035)
      expect(live.strain!.compression * press.span).toBeCloseTo(closure, 6)
      expect(world.hash()).toBe(before)
      const gap = press.gap()
      for (let tick = 9; tick >= 0; tick--) {
        press.step(0.01 - 0.003 * tick)
        track.record(world)
      }
      const replay = Track.from(structuredClone(track.pack()))
      const sample = replay.piece(press.id, time)!
      sameStrain(sample, live)
      const loose = replay.piece(press.id, world.time)!
      expect(loose).not.toHaveProperty('strain')
      const batches = gameBatches({ item }, paint)
      try {
        for (const state of [live, sample, loose, sample]) {
          batches.show([state])
          const meshes = batches.root.children as T.InstancedMesh[]
          expect(meshes).toHaveLength(item.style === 'powerCube' ? 4 : 1)
          const matrix = instance(meshes[0])
          for (const mesh of meshes) {
            expect(mesh.layers.mask).toBe(3)
            expect(instance(mesh).elements).toEqual(matrix.elements)
          }
          // Project the actual instance on the plate normal, independent of
          // ball rotation. Only the compressed axis should become shorter.
          const e = matrix.elements
          const width = (press.span / size) * Math.hypot(e[0], e[4], e[8])
          expect(width).toBeCloseTo(state.strain ? gap : press.span, 5)
          const across = Math.hypot(e[1], e[5], e[9])
          if (state.strain) expect(across).toBeGreaterThan(size)
          else expect(across).toBeCloseTo(size, 6)
        }
      } finally {
        batches.dispose()
      }
    }
  } finally {
    paint.dispose()
  }
})

test('a brief squeeze between pose ticks replays once without re-querying or mutating physics', () => {
  let queries = 0
  const season: Season = {
    year: 2030,
    name: 'Press',
    objective: 'Squeeze',
    duration: 1,
    field: { walls: { bounds: [-5, 5, -5, 5] }, fixtures: [], reactions: true, variation },
    pieces: { item: ball },
    robot: plate,
    poses: ['down'],
    controls: { intake: '', eject: '', assist: '' },
    create() {
      const simulation = makeSimulation(this.field, this.pieces)
      const world = simulation.world
      const press = jig(world, ball)
      const measure = world.pressurePatches.bind(world)
      world.pressurePatches = () => {
        queries++
        return measure()
      }
      world.contacts = () => {
        throw new Error('Unexpected full contact query')
      }
      let tick = 0
      return {
        simulation,
        sides: ['blue', 'red'],
        step() {
          press.step(++tick === 2 ? -0.015 : 0.01)
        },
        score: () => ({ blue: 0, red: 0, phase: '', status: '' }),
        dispose: () => simulation.free(),
      }
    },
  }
  const session = new MatchSession(season, { auto: false, seed: 2 })
  try {
    expect(session.recordEvery).toBe(4)
    session.advance(2, neutral)
    const live = session.frame()
    expect(live.pieces[0].strain!.compression).toBeGreaterThan(0.1)
    const actual = structuredClone(live)
    Object.assign(live.pieces[0].strain!.axis, { 0: 23 })
    expect(session.frame()).toEqual(actual)
    session.advance(2, neutral)
    const world = session.match.simulation.world
    const before = world.hash()
    expect(session.frame().pieces[0]).not.toHaveProperty('strain')
    expect(session.frame(session.dt).pieces[0]).not.toHaveProperty('strain')
    sameStrain(session.frame(actual.time).pieces[0], actual.pieces[0])
    expect(world.hash()).toBe(before)
    expect(queries).toBe(5) // initial state plus one per tick, including the live tick
  } finally {
    session.dispose()
  }
})

test('sparse intervals, unequal sides, duplicate contacts, cuts and legacy continuations', () => {
  const world = open({ pieces: stock, reactions: true })
  const id = world.add('item', { position: [4, 2, 3] })
  const track = new Track()
  const normal: Vec3 = [0.6, 0, 0.8]
  const patch = (side: number, depth: number) => ({
    at: add(world.get(id)!.position, normal, side * 0.075),
    normal: add([0, 0, 0], normal, side),
    depth,
  })
  let patches: ReturnType<typeof patch>[] = []
  world.pressurePatches = () => new Map([[id, patches]])
  track.record(world)
  world.advance(0.5)
  track.record(world)
  const legacy = track.pack()
  expect(legacy.pieces[0]).not.toHaveProperty('strain')
  const resumed = Track.from(legacy)
  world.step()
  patches = [patch(1, 0.012), patch(1, 0.011), patch(-1, 0.003)]
  track.record(world)
  track.record(world)
  resumed.record(world)
  const start = world.time
  const first = track.piece(id, start)!
  expect(first.strain!.compression).toBeCloseTo(0.1, 6)
  expect(first.strain!.shift).toBeCloseTo(-0.0045, 6)
  expect(track.piece(id, 0.4)).not.toHaveProperty('strain')
  expect(resumed.piece(id, 0.5)).not.toHaveProperty('strain')
  resumed.cut(legacy.end)
  expect(resumed.pack()).toEqual(legacy)
  world.step()
  patches = [patch(-1, 0.012), patch(1, 0.003)]
  track.record(world)
  const packed = track.pack()
  expect(packed.pieces[0].strain!.times).toHaveLength(3)
  const replay = Track.from(packed)
  const mid = (start + world.time) / 2
  const half = replay.piece(id, mid)!
  expect(half.strain!.compression).toBeCloseTo(0.1, 6)
  expect(half.strain!.shift).toBeCloseTo(0, 6)
  const branch = Track.from(packed)
  branch.cut(mid)
  patches = []
  branch.record(world)
  sameStrain(branch.piece(id, mid)!, half)
  expect(branch.piece(id, world.time)).not.toHaveProperty('strain')
  expect(replay.piece(id, world.time)!.strain!.shift).toBeCloseTo(0.0045, 6)
  expect(Track.from(packed).sample(world.time)).toEqual(track.sample(world.time))
  world.step()
  track.record(world)
  const released = world.time
  world.advance(0.25)
  track.record(world)
  world.step()
  patches = [patch(1, 1)]
  track.record(world)
  expect(track.piece(id, released + 0.2)).not.toHaveProperty('strain')
  const single = track.piece(id, world.time)!.strain!
  expect(single.compression).toBeCloseTo(0.55, 6)
  expect(single.shift).toBeCloseTo(-0.075 * single.compression, 6)
  world.remove(id)
  patches = []
  track.record(world)
  expect(track.piece(id, world.time)).toBeUndefined()
})

test('a hatch ignores expanding fingers and limits rim compression to its skin travel', () => {
  const stock = deepSpace.hatch.spec
  const skin = { ...stock.skin, firm: 0.002 }
  const spec = { ...stock, body: stock.body.map((part) => ({ ...part, skin })) }
  const world = open({ pieces: { hatch: spec }, reactions: true })
  const position: Vec3 = [2, 1, -5]
  const id = world.add('hatch', { position })
  const radius = reach(spec, world.get(id)!, x)
  const patches = sides.map((side) => ({
    normal: add([0, 0, 0], x, -side),
    at: add(position, x, side * bore),
    depth: 0.006,
  }))
  world.pressurePatches = () => new Map([[id, patches]])
  const track = new Track()
  track.record(world)
  expect(track.live(world).pieces[0]).not.toHaveProperty('strain')
  world.step()
  patches.push({ normal: x, at: add(position, x, radius), depth: 0.004 })
  track.record(world)
  const replay = Track.from(track.pack())
  const rim = replay.piece(id, world.time)!.strain!
  expect(rim.compression * 2 * radius).toBeCloseTo(0.004, 6)
  expect(rim.shift).toBeCloseTo(-0.002, 6)
  patches[2].depth = 0.03
  const limit = track.live(world).pieces[0].strain!
  expect(limit.compression * 2 * radius).toBeCloseTo(3.75 * skin.firm, 6)
  // Replacing this same tick can undo the only external load.
  patches.pop()
  track.record(world)
  expect(track.pack().pieces[0]).not.toHaveProperty('strain')
  expect(replay.piece(id, world.time)!.strain).toEqual(rim)
})

test('a unilateral dent leaves the opposite end of a turned offset compound fixed', () => {
  const world = open({ pieces: { item: spool }, reactions: true, variation })
  const rotation = turn([0, 0, 1], 0.71)
  const position: Vec3 = [2, 1, -5]
  const id = world.add('item', { position, rotation })
  const normal = rotate(rotation, [0, 1, 0])
  const depth = 0.014
  const span = 0.188 * size
  world.pressurePatches = () =>
    new Map([[id, [{ normal, at: add(position, normal, span), depth }]]])
  const track = new Track()
  track.record(world)
  const live = track.live(world).pieces[0]
  expect(live.strain!.compression).toBeCloseTo(depth / span, 6)
  const paint = createFrcMaterials()
  const batches = gameBatches({ item: { name: 'Spool', spec: spool, material: 'foam' } }, paint)
  try {
    batches.show([Track.from(track.pack()).piece(id, 0)!])
    function end(i: number, local: number) {
      const m = instance(batches.root.children[i] as T.InstancedMesh)
      return new T.Vector3(0, local, 0)
        .applyMatrix4(m)
        .sub(new T.Vector3(...position))
        .dot(new T.Vector3(...normal))
    }
    expect(end(0, -0.012)).toBeCloseTo(0, 6)
    expect(end(2, 0.012)).toBeCloseTo(span - depth, 6)
  } finally {
    batches.dispose()
    paint.dispose()
  }
})

test('a real tread shares travel with the cover and lets go on the next tick', () => {
  const world = open({ pieces: stock, reactions: true })
  const id = world.add('item', { position: [0, 0.2, 0] })
  world.addRobot(
    {
      ...plate,
      colliders: [{ link: 'base', at: [0, 2, 0], shape: { type: 'ball', radius: 0.01 } }],
      rollers: [
        {
          id: 'wheel',
          link: 'base',
          at: [0, 0.3, 0],
          axis: [0, 0, 1],
          radius: 0.04,
          wheels: [0],
          width: 0.02,
          stiffness: ball.spec.skin.stiffness,
          friction: 1,
          inward: 1,
          speed: 1,
        },
      ],
    },
    { x: 0, z: 0, yaw: 0 },
    'down',
  )
  const track = new Track()
  world.step()
  const at = world.time
  const before = world.hash()
  track.record(world)
  const live = track.live(world).pieces[0]
  expect(world.hash()).toBe(before)
  // The 15 mm overlap is shared by two equally stiff springs. The face
  // average across the finite tread is slightly shallower than its centre.
  const dent = live.strain!.compression * 0.15
  expect(dent).toBeGreaterThan(0.007)
  expect(dent).toBeLessThanOrEqual(0.0075)
  expect(live.strain!.shift).toBeCloseTo(-dent / 2, 7)
  world.step()
  track.record(world)
  const replay = Track.from(track.pack())
  sameStrain(replay.piece(id, at)!, live)
  expect(replay.piece(id, world.time)).not.toHaveProperty('strain')
})

test('a steady grip stays constant through a packed continuation until the release tick', () => {
  const world = open({ pieces: stock, reactions: true })
  const id = world.add('item')
  const track = new Track()
  let depth = 0.015
  world.pressurePatches = () => new Map([[id, [{ at: [0.075, 0, 0], normal: x, depth }]]])
  for (let i = 0; i < 50; i++) {
    world.step()
    track.record(world)
  }
  const packed = track.pack()
  expect(packed.pieces[0].strain!.times).toHaveLength(1)
  const branch = Track.from(packed)
  world.step()
  branch.record(world)
  const last = world.time
  depth = 0.00001
  world.step()
  branch.record(world)
  expect(branch.pack().pieces[0].strain!.times).toHaveLength(3)
  expect(branch.piece(id, last)!.strain!.compression).toBeCloseTo(0.1, 7)
  expect(branch.piece(id, last + world.dt / 2)!.strain!.compression).toBeCloseTo(0.05, 7)
  expect(branch.piece(id, world.time)).not.toHaveProperty('strain')
  expect(Track.from(packed).piece(id, last)!.strain!.compression).toBeCloseTo(0.1, 7)
})

test('turning a fixed load through a right angle keeps its magnitude, including at a cut', () => {
  const world = open({ pieces: stock, reactions: true })
  const id = world.add('item')
  let normal: Vec3 = x
  world.pressurePatches = () => new Map([[id, [{ normal, at: normal, depth: 0.015 }]]])
  const track = new Track()
  track.record(world)
  normal = [0, 0, 1]
  world.step()
  track.record(world)
  const time = world.time / 2
  const half = track.piece(id, time)!
  expect(half.strain!.axis[0]).toBeCloseTo(Math.SQRT1_2, 6)
  expect(half.strain!.axis[2]).toBeCloseTo(Math.SQRT1_2, 6)
  expect(half.strain!.compression).toBeCloseTo(0.1, 6)
  expect(half.strain!.shift).toBeCloseTo(-0.0075, 6)
  track.cut(time)
  sameStrain(Track.from(track.pack()).piece(id, time)!, half)
})

test('legacy worlds never inspect pressure and keep their original pose payload', () => {
  const world = open({ pieces: stock })
  world.pressurePatches = () => {
    throw new Error('Unexpected pressure query')
  }
  world.add('item')
  const track = new Track()
  track.record(world)
  const packed = track.pack()
  expect(packed.pieces[0].lane.width).toBe(8)
  expect(packed.pieces[0]).not.toHaveProperty('strain')
  expect(Track.from(packed).sample(0)).toEqual(track.live(world))
})

function shaderFor(material: T.Material, shader = T.ShaderLib.physical) {
  const program = {
    ...shader,
    uniforms: { ...shader.uniforms },
  } as T.WebGLProgramParametersWithUniforms
  material.onBeforeCompile(program, {} as T.WebGLRenderer)
  return program
}

test('504 balls share one draw and only the squeezed ball gains a strain lane and cap', () => {
  const world = open({ pieces: stock, reactions: true, variation })
  const press = jig(world, ball)
  for (let i = 1; i < 504; i++) {
    world.add('item', { position: [1 + (i % 36) * 0.25, 1, Math.floor(i / 36) * 0.25] })
  }
  const track = new Track()
  track.record(world)
  for (let tick = 1; tick <= 10; tick++) {
    press.step(0.01 - 0.003 * tick)
    track.record(world)
  }
  const packed = track.pack()
  const extra = packed.pieces.filter((p) => p.strain)
  expect(extra.map((p) => p.id)).toEqual([press.id])
  expect(extra[0].strain!.width).toBe(5)
  expect(extra[0].strain!.times).toHaveLength(8) // one unloaded row and seven loaded
  expect(packed.pieces.every((p) => p.lane.width === 8)).toBeTrue()
  const replay = Track.from(packed)
  const pieces = replay.sample(world.time).pieces
  const paint = createFrcMaterials()
  const batches = gameBatches({ item: ball }, paint)
  try {
    batches.show([pieces[0]])
    batches.show(pieces)
    expect(batches.root.children).toHaveLength(1)
    const mesh = batches.root.children[0] as T.InstancedMesh
    expect(mesh.count).toBe(504)
    const attr = mesh.geometry.getAttribute('pieceCap') as T.InstancedBufferAttribute
    expect(attr).toBeInstanceOf(T.InstancedBufferAttribute)
    expect(attr.count).toBe(512)
    const cap = new T.Vector3().fromBufferAttribute(attr, 0)
    const state = pieces[0]
    cap.applyQuaternion(new T.Quaternion(...state.rotation))
    expect(cap.x).toBeCloseTo(state.strain!.compression, 6)
    expect(cap.y).toBeCloseTo(0, 6)
    expect(cap.z).toBeCloseTo(0, 6)
    expect(attr.getW(0) * size).toBeCloseTo(state.strain!.shift, 6)
    expect(attr.array.slice(4).every((x) => !x)).toBeTrue()
    const color = shaderFor(mesh.material as T.Material)
    const depth = shaderFor(mesh.customDepthMaterial!, T.ShaderLib.depth)
    expect(color.vertexShader).toContain('flattenBall(pressed, objectNormal)')
    expect(color.vertexShader).toContain('basis *= unloadedBall(mat3(instanceMatrix))')
    expect(depth.vertexShader).toContain('flattenBall(transformed, unusedNormal)')
    expect(color.uniforms.frcRepeat).toBeDefined()
    expect(color.uniforms.lampVolume).toBeDefined()
    expect(shaderFor(paint.get(ball.material)).vertexShader).not.toContain('pieceCap')
    const deformed = instance(mesh)
    const untouched = instance(mesh, 503)
    batches.show([...pieces].reverse())
    expect(instance(mesh).elements).toEqual(untouched.elements)
    expect(instance(mesh, 503).elements).toEqual(deformed.elements)
    expect(attr.array.slice(0, 503 * 4).every((x) => !x)).toBeTrue()
    batches.show(replay.sample(0).pieces)
    expect(attr.array.every((x) => !x)).toBeTrue()
    const version = attr.version
    batches.show([])
    batches.show(replay.sample(0).pieces)
    expect(attr.version).toBe(version)
    batches.show(pieces)
    expect(instance(mesh).elements).toEqual(deformed.elements)
  } finally {
    batches.dispose()
    paint.dispose()
  }
})
