import { expect, test } from 'bun:test'
import * as T from 'three'
import { materials, surfaces, type MaterialId } from '../shared/materials'
import { RigidWorld, type Material } from '../shared/physics/rigid'
import { checkRobot, readRobotSpec, type RobotSpec } from '../shared/robot'
import { competitionRobot } from '../shared/view/competitionRobot'
import { createFrcMaterials } from '../shared/view/frcMaterials'
import { robotShapes } from '../shared/view/shapes'
import { cargo, radius } from '../src/2022/cargo'

const deck = (left?: MaterialId, right?: MaterialId): RobotSpec => ({
  id: 'deck',
  name: 'Two plates',
  team: 0,
  credit: { terms: '', url: '' },
  half: 0.46,
  mass: 50,
  joints: [],
  rollers: [],
  pockets: [],
  handles: {},
  poses: { stow: [] },
  colliders: [left, right].map((surface, i) => ({
    link: 'base',
    at: [i ? 0.24 : -0.24, 0.31, 0],
    shape: { type: 'box', half: [0.21, 0.015, 0.35] },
    ...(surface && { surface }),
  })),
})

test('a file keeps known contact finishes, rejecting a misspelt plate before a robot swap', () => {
  const robot = deck('steel', 'acetal')
  const { spec, problems } = readRobotSpec(JSON.parse(JSON.stringify(robot)))
  expect(problems).toEqual([])
  expect(spec?.colliders).toEqual(robot.colliders)
  const unknown = {
    ...robot,
    colliders: [{ ...robot.colliders[0], surface: 'steeel' }],
  } as unknown as RobotSpec
  expect(readRobotSpec(unknown).spec).toBeUndefined()
  expect(checkRobot(unknown).join(' ')).toContain('colliders[0].surface')
  const sim = new RigidWorld({ pieces: { cargo } })
  try {
    const original = sim.addRobot(robot, { x: 0, z: 0, yaw: 0 }, 'stow')
    expect(() => sim.swapRobot(0, unknown, 'stow')).toThrow(/surface/)
    expect(sim.robots[0]).toBe(original)
  } finally {
    sim.free()
  }
})

function bounce(robot: RobotSpec, override?: Material) {
  const world = new RigidWorld({
    pieces: { cargo },
    rate: 240,
    robot: surfaces.hdpe,
    surfaces: override ? { steel: override } : undefined,
  })
  try {
    world.addRobot(robot, { x: 0, z: 0, yaw: 0 }, 'stow')
    const start = 0.325 + radius
    const ids = [-0.24, 0.24].map((x) => world.add('cargo', { position: [x, start + 0.8, 0] }))
    const peaks = [0, 0]
    for (let tick = 0; tick < 250; tick++) {
      world.step()
      ids.forEach((id, i) => {
        const piece = world.get(id)!
        if (piece.velocity[1] > 0) peaks[i] = Math.max(peaks[i], piece.position[1] - start)
      })
    }
    return peaks
  } finally {
    world.free()
  }
}

test('two equal drops on a single rigid link rebound according to the particular plate hit', () => {
  const [steel, cloth] = bounce(deck('steel', 'bumper'))
  expect(steel).toBeGreaterThan(0.52)
  expect(cloth).toBeGreaterThan(0.05)
  expect(steel).toBeGreaterThan(3 * cloth)
  const [second, first] = bounce(deck('bumper', 'steel'))
  expect(first).toBeCloseTo(steel, 5)
  expect(second).toBeCloseTo(cloth, 5)
  const [site, stock] = bounce(deck('steel'), surfaces.bumper)
  expect(site).toBeCloseTo(cloth, 5)
  expect(stock).toBeCloseTo(bounce(deck('hdpe'))[0], 5)
  expect(stock).toBeGreaterThan(2 * cloth)
})

test('a prototype without CAD draws each plate in its own material', () => {
  const view = robotShapes(deck('steel', 'acetal'))
  try {
    const plates = view.root.getObjectByName('base')!.children as T.Mesh<
      T.BufferGeometry,
      T.MeshStandardMaterial
    >[]
    for (const [i, id] of (['steel', 'acetal'] as const).entries()) {
      expect(plates[i].material.color.getHex()).toBe(materials[id].color)
      expect(plates[i].material.metalness).toBe(materials[id].metalness)
      expect(plates[i].material.roughness).toBe(materials[id].roughness)
    }
  } finally {
    view.dispose()
  }
})

test('the procedural match robot groups declared finishes on the right link, preserving transparency', () => {
  const paint = createFrcMaterials()
  const view = competitionRobot(deck('polycarbonate', 'steel'), paint, 'blue', 1414)
  try {
    const base = view.root.getObjectByName('base')!
    for (const id of ['polycarbonate', 'steel'] as const) {
      const mesh = base.children.find(
        (c) => c instanceof T.Mesh && c.material === paint.get(id),
      ) as T.Mesh
      expect(mesh).toBeDefined()
      expect(mesh.castShadow).toBe(id === 'steel')
      mesh.geometry.computeBoundingBox()
      expect(mesh.geometry.boundingBox!.getCenter(new T.Vector3()).x).toBeCloseTo(
        id === 'steel' ? 0.24 : -0.24,
        6,
      )
    }
  } finally {
    view.dispose()
    paint.dispose()
  }
})
