import { expect, test } from 'bun:test'
import { BoxGeometry, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { identity, turn } from '../shared/physics/rigid/math'
import { dents, loadPhysics, RigidWorld, type PieceSpec } from '../shared/physics/rigid'
import { readRobotSpec, type RobotSpec, type Roller, type Vec3 } from '../shared/robot'
import { sweepClearance } from '../shared/robot/clearance'
import { nearestWheel } from '../shared/trial/nearest'
import { Fabrication } from '../shared/view/competition/fabrication'
import { finishes } from '../shared/view/competition/hardware'
import { roller } from '../shared/view/competition/rollers'
import { robotOutline, robotShapes } from '../shared/view/shapes'
import { openingNear } from '../src/bench/explain'
import { PieceView } from '../src/bench/renderer/pieceView'
import { cadPlan } from '../tools/kickoff/export-cad'
import { outside } from '../tools/robots/mesh'

// Deliberately unsorted. The reference diameter and width exceed both wheels.
const feed: Roller = {
  id: 'feed',
  link: 'base',
  at: [0.7, 0.58, 0.12],
  axis: [0, 1, 0],
  rotation: turn([1, 0, 0], Math.PI / 2),
  inward: -1,
  speed: 2,
  stiffness: 1200,
  friction: 1,
  radius: 0.055,
  width: 0.05,
  wheels: [0.12, -0.08],
  treads: [
    { radius: 0.022, width: 0.016, tractionAngle: 0.7 },
    { radius: 0.05, width: 0.046 },
  ],
}
const robot: RobotSpec = {
  id: 'mixed',
  name: 'Mixed',
  team: 0,
  credit: { url: '', terms: '' },
  half: 0.35,
  mass: 42,
  joints: [],
  colliders: [],
  rollers: [feed],
  pockets: [],
  poses: { stow: [] },
  handles: {},
}
const links = { base: { position: [0, 0, 0] as const, rotation: identity } }

test('an imported shaft turns both wheels together while preserving their individual solids and outlines', () => {
  const { spec, problems } = readRobotSpec(JSON.parse(JSON.stringify({ spec: robot })))
  expect(problems).toEqual([])
  for (const view of [robotShapes(spec!), robotOutline(spec!)]) {
    const shaft = view.root.getObjectByName('feed')!.children[0]
    view.pose(links, [1.1], 0.015)
    expect(shaft.rotation.y).toBeCloseTo(-0.3, 8)
    expect(shaft.children).toHaveLength(2)
    for (const [i, wheel] of shaft.children.entries()) {
      const p = wheel.getWorldPosition(new Vector3())
      expect(p.z).toBeCloseTo(i ? 0.04 : 0.24, 8)
      const { geometry } = wheel as Mesh
      geometry.computeBoundingBox()
      const size = geometry.boundingBox!.getSize(new Vector3())
      expect(size.x).toBeCloseTo(i ? 0.1 : 0.044, 6)
      expect(size.y).toBeCloseTo(i ? 0.046 : 0.016, 6)
    }
    view.dispose()
  }
})

test('competition tires and CAD cylinders keep the same radii, widths and order', () => {
  const model = new Fabrication()
  roller(model.frame(), finishes(robot), feed)
  const { geometry } = model.bake()
  const vertices = geometry.attributes.position
  for (const [i, y] of feed.wheels.entries()) {
    let radius = 0,
      width = 0
    for (let k = 0; k < vertices.count; k++) {
      const offset = Math.abs(vertices.getY(k) - y)
      if (offset > 0.03) continue
      radius = Math.max(radius, Math.hypot(vertices.getX(k), vertices.getZ(k)))
      // Sample the sidewall clear of the hub and the white index mark.
      if (Math.abs(vertices.getX(k)) > 0.8 * feed.treads![i].radius)
        width = Math.max(width, 2 * offset)
    }
    expect(radius).toBeCloseTo(i ? 0.05 : 0.022, 6)
    expect(width).toBeCloseTo(i ? 0.046 : 0.016, 6)
  }
  geometry.dispose()
  const { shape } = cadPlan(robot).links[0].parts.find((p) => p.role === 'roller')!
  if (shape.type !== 'assembly') throw new Error('Missing feed shaft')
  expect(shape.parts.slice(1)).toMatchObject([
    { at: [0, 0, 120], shape: { diameter: 44, length: 16 } },
    { at: [0, 0, -80], shape: { diameter: 100, length: 46 } },
  ])
})

test('clearance, the CAD checker and the nearest wheel agree at both rims and in the gap', async () => {
  const ball: PieceSpec = {
    body: [{ shape: { type: 'ball', radius: 0.01 } }],
    mass: 0.1,
    inertia: [1e-5, 1e-5, 1e-5],
    material: { friction: 0.5, restitution: 0 },
    skin: { stiffness: 1200 },
  }
  const away = outside(robot, 'base')
  const check = async (position: Vec3, index: number, distance: number) => {
    const { closest } = await sweepClearance(robot, [{ joints: [], seconds: 0 }], {
      fixtures: [{ id: 'peg', at: position, parts: ball.body }],
    })
    expect(closest.part).toBe(`roller feed[${index}]`)
    expect(closest.distance).toBeCloseTo(distance, 4)
    expect(away(new Vector3(...position))).toBeCloseTo(distance + 0.01, 8)
    const near = nearestWheel(ball, { position, rotation: identity }, robot, links)!
    expect(near.distance).toBeCloseTo(Math.max(0, distance), 8)
  }
  await check([0.75, 0.58, 0.24], 0, 0.018)
  await check([0.755, 0.58, 0.04], 1, -0.005)
  await check([0.7, 0.58, 0.21], 0, 0.012)
  await check([0.78, 0.58, 0.103], 1, 0.04)
  const box: PieceSpec = { ...ball, body: [{ shape: { type: 'box', half: [0.01, 0.01, 0.01] } }] }
  const corner = nearestWheel(
    box,
    { position: [0.75, 0.58, 0.26], rotation: identity },
    robot,
    links,
  )!
  expect(corner.distance).toBeCloseTo(Math.hypot(0.018, 0.002), 6)
  expect(corner.direction).toBe('short of it')
  const legacy = { ...robot, rollers: [{ ...feed, treads: undefined }] }
  expect(
    nearestWheel(ball, { position: [0.79, 0.58, 0.24], rotation: identity }, legacy, links)!
      .distance,
  ).toBeCloseTo(0.025, 8)
})

test('opposed shafts report the opening at the overlapping pair, including reversed offsets', () => {
  const other: Roller = {
    ...feed,
    id: 'other',
    at: [0.9, 0.58, 0.12],
    axis: [0, -1, 0],
    wheels: [0.08, -0.12],
    radius: 0.04,
    width: 0.02,
    treads: undefined,
  }
  const pair = { ...robot, rollers: [feed, other] }
  const small = openingNear(pair, links, [0.8, 0.58, 0.24])!
  expect(small.gap).toBeCloseTo(0.138, 8)
  expect(small.middle[0]).toBeCloseTo(0.791, 8)
  expect(small.middle[2]).toBeCloseTo(0.24, 8)
  expect(openingNear(pair, links, [0.8, 0.58, 0.04])!.gap).toBeCloseTo(0.11, 8)
})

test('mixed bands leave separate grooves on a piece, even when both contacts belong to the same shaft', () => {
  const mesh = new Mesh(new BoxGeometry(0.2, 0.2, 0.4, 1, 2, 40), new MeshBasicMaterial())
  const rest = mesh.geometry
  const body: PieceSpec = {
    body: [{ shape: { type: 'box', half: [0.1, 0.1, 0.2] } }],
    mass: 0.5,
    inertia: [0.01, 0.01, 0.01],
    material: { friction: 0.5, restitution: 0 },
    skin: { stiffness: 1200 },
  }
  const view = new PieceView(mesh, body)
  view.root.position.set(0.59, 0.58, 0.12)
  const contact = dents(body, { position: [0.59, 0.58, 0.12], rotation: identity }, robot, links)
  expect(contact).toHaveLength(2)
  for (const [i, mark] of contact.entries()) {
    expect(mark.band?.index).toBe(i)
    expect(mark.band?.width).toBe(feed.treads![i].width)
    expect(mark.band?.center).toBeCloseTo(feed.wheels[i], 10)
    expect(mark.radius).toBe(feed.treads![i].radius)
  }
  const marks = feed.wheels.map((z, i) => ({
    band: contact[i].band,
    roller: 0,
    axis: [0, 0, 1] as const,
    normal: [1, 0, 0] as const,
    radius: contact[i].radius,
    depth: i ? 0.03 : 0.01,
    at: [i ? 0.07 : 0.09, 0, z] as const,
  }))
  view.shape(marks, robot)
  const { position } = mesh.geometry.attributes
  const x = (z: number) => {
    for (let i = 0; i < position.count; i++)
      if (position.getX(i) > 0 && !position.getY(i) && Math.abs(position.getZ(i) - z) < 1e-7)
        return position.getX(i)
    throw new Error('Missing face vertex')
  }
  expect(x(0.12)).toBeCloseTo(0.09, 6)
  expect(x(-0.08)).toBeCloseTo(0.07, 6)
  expect(x(0.1)).toBeCloseTo(0.1, 6)
  expect(x(0)).toBeCloseTo(0.1, 6)
  view.dispose()
  rest.dispose()
  mesh.material.dispose()
})

test('a solid stop sees the smaller wheel, the larger wheel and the real ends of the shaft', async () => {
  await loadPhysics()
  const gantry: RobotSpec = {
    ...robot,
    joints: [
      {
        id: 'lift',
        type: 'prismatic',
        origin: [0.4, 0.6, 0],
        axis: [1, 0, 0],
        min: 0,
        max: 0.32,
        rate: 1,
        acceleration: 5,
      },
    ],
    rollers: [{ ...feed, at: [0, 0, 0], link: 'lift' }],
    poses: { stow: [0], reach: [0.32] },
  }
  for (const [z, radius] of [
    [0.12, 0.018],
    [-0.08, 0.046],
    [0.134, 0],
    [-0.11, 0],
  ]) {
    const w = new RigidWorld({
      pieces: {},
      fixtures: [
        {
          id: 'gate',
          at: [0.69, 0.6, z],
          parts: [{ shape: { type: 'box', half: [0.004, 0.05, 0.002] } }],
        },
      ],
    })
    try {
      const bot = w.addRobot(gantry, { x: 0, z: 0, yaw: 0 }, 'stow')
      bot.aim('reach')
      w.advance(1)
      const x = bot.link('lift').position[0]
      expect(x).toBeCloseTo(radius ? 0.69 - 0.004 - radius : 0.72, 3)
    } finally {
      w.free()
    }
  }
})
