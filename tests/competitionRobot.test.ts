import { afterAll, expect, test } from 'bun:test'
import * as T from 'three'
import { driveProfile } from '../shared/physics/drive'
import { turn, type Chassis, type TrackedRobot } from '../shared/physics/rigid'
import { Mechanism } from '../shared/physics/rigid/mechanism'
import type { LinkCollider, RobotSpec, Roller, Vec3 } from '../shared/robot'
import { competitionRobot } from '../shared/view/competitionRobot'
import { createFrcMaterials } from '../shared/view/frcMaterials'
import { clothPrint } from '../shared/view/traffic'

const box = (link: string, at: Vec3, half: Vec3): LinkCollider => ({
  link,
  at,
  shape: { type: 'box', half },
})
const rail = {
  type: 'prismatic',
  origin: [0, 0, 0],
  axis: [0, 1, 0],
  rate: 1.5,
  acceleration: 3,
  min: 0,
  max: 1.9,
} as const
const shaft: Roller = {
  id: 'left drive',
  link: 'head',
  at: [0.11, 0, -0.16],
  axis: [0, 1, 0],
  wheels: [-0.047, 0.047],
  radius: 0.048,
  width: 0.041,
  inward: 1,
  speed: 10,
  friction: 1,
  stiffness: 2100,
}
const spec: RobotSpec = {
  id: 'fabricated',
  name: 'Test machine',
  team: 17,
  half: 0.407,
  halfLength: 0.469,
  mass: 54,
  credit: { url: '', terms: '' },
  drivetrain: { hardware: { wheelbase: 0.282, trackwidth: 0.235, wheelRadius: 0.044 } },
  joints: [
    { ...rail, id: 'lift' },
    { ...rail, id: 'stage', max: 0.95, follows: { joint: 'lift', ratio: 0.5 } },
    { ...rail, id: 'slide', parent: 'lift', axis: [1, 0, 0], max: 0.45 },
    {
      ...rail,
      id: 'head',
      type: 'revolute',
      parent: 'slide',
      axis: [0, 0, 1],
      origin: [0.26, 0, 0],
    },
  ],
  colliders: [
    box('base', [0, 0.127, 0], [0.469, 0.0635, 0.407]),
    ...[-1, 1].flatMap((s) => [
      box('base', [-0.12, 0.61, 0.25 * s], [0.022, 0.42, 0.022]),
      box('stage', [-0.063, 0.525, 0.24 * s], [0.018, 0.48, 0.019]),
      box('lift', [0.13, 0.05, 0.23 * s], [0.17, 0.018, 0.013]),
      box('slide', [0.085, 0.05, 0.2 * s], [0.17, 0.018, 0.013]),
      box('head', [0.06, 0, s * 0.218], [0.131, 0.018, 0.012]),
    ]),
    box('head', [-0.085, 0, 0], [0.012, 0.08, 0.19]),
    { link: 'slide', at: [0, 0.07, 0], shape: { type: 'ball', radius: 0.019 } },
    {
      link: 'head',
      at: [0.15, 0, 0],
      rotation: turn([1, 0, 0], 0.7),
      shape: { type: 'cylinder', radius: 0.038, halfHeight: 0.016 },
    },
    {
      link: 'stage',
      at: [0, 0.22, 0],
      shape: {
        type: 'hull',
        points: [
          [0, 0, 0],
          [0.1, 0, 0],
          [0, 0.1, 0],
          [0, 0, 0.1],
        ],
      },
    },
  ],
  shell: [
    { ...box('lift', [0.13, 0, 0.25], [0.138, 0.092, 0.003]), rotation: turn([1, 0, 0], 0.17) },
  ],
  rollers: [
    shaft,
    { ...shaft, id: 'right drive', at: [0.11, 0, 0.16], inward: -1 },
    {
      ...shaft,
      id: 'skew',
      link: 'slide',
      axis: [0, 0.6, 0.8],
      rotation: turn([0, 0, 1], -0.59),
      at: [0.21, 0.17, 0],
      width: undefined,
      wheels: [-0.09, 0, 0.09],
    },
  ],
  poses: { home: [0.43, 0.05, 0.22], high: [1.86, 0.39, 1.12] },
  handles: {},
  pockets: [],
}
const mechanism = new Mechanism(spec)
const upright = { x: 0, z: 0, yaw: 0 }
const tilt = { x: 3.14, y: 0.18, z: 5.61, yaw: -1.22, pitch: 0.35, roll: 0.14 }
function sample(chassis: Chassis, pose = 'home'): TrackedRobot {
  const joints = spec.poses[pose]
  const solved = mechanism.solve(chassis, joints)
  return {
    id: 1,
    chassis,
    joints: [...joints],
    treads: [2.51, 1.78, -1.32],
    links: Object.fromEntries(mechanism.links.map((k, i) => [k, solved[i]])),
  }
}
type View = ReturnType<typeof competitionRobot>
const metal = (view: View) =>
  view.root.getObjectByName('Frame and mechanisms') as T.SkinnedMesh<
    T.BufferGeometry,
    T.MeshStandardMaterial
  >
const cloth = (view: View) =>
  view.root.getObjectByName('Bumper') as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
const position = (part: T.Object3D) => part.getWorldPosition(new T.Vector3())
const orientation = (part: T.Object3D) => part.getWorldQuaternion(new T.Quaternion())
const paint = createFrcMaterials()
afterAll(() => paint.dispose())
function draw(view: View, state: TrackedRobot, dt = 0) {
  view.pose(state, dt)
  view.root.updateMatrixWorld(true)
  metal(view).skeleton.update()
}

test('a tilted tracked pose places every guide, gear and tread in its actual link frame', () => {
  const view = competitionRobot(spec, paint, 'blue', 212)
  const state = sample(tilt, 'high')
  const shafts = mechanism.shafts(mechanism.links.map((name) => state.links[name]))
  // Only the world frames can represent resolved contact and articulation.
  draw(view, { ...state, joints: [0, 0, 0], chassis: upright })
  for (const [id, link] of Object.entries(state.links)) {
    const part = view.root.getObjectByName(id)!
    expect(position(part).distanceTo(new T.Vector3(...link.position))).toBeLessThan(1e-8)
    expect(orientation(part).angleTo(new T.Quaternion(...link.rotation))).toBeLessThan(1e-7)
  }
  const gear = view.root.getObjectByName('head pinion')!
  const input = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), -2 * state.joints[2])
  expect(gear.quaternion.angleTo(input)).toBeLessThan(1e-7)
  const body = metal(view)
  const { skinIndex, position: vertices } = body.geometry.attributes
  const world = new T.Vector3()
  const dt = 0.043
  const spins = spec.rollers.map((r) => view.root.getObjectByName(r.id) as T.Bone)
  const before = spins.map(orientation)
  draw(view, state, dt)
  for (const [i, shaft] of shafts.entries()) {
    const axis = new T.Vector3(...shaft.axis)
    const center = new T.Vector3(...shaft.center)
    const part = spins[i]
    const angle = (spec.rollers[i].inward * state.treads[i] * dt) / shaft.radius
    expect(position(part).distanceTo(center)).toBeLessThan(1e-7)
    const q = new T.Quaternion().setFromAxisAngle(axis, angle).multiply(before[i])
    expect(orientation(part).angleTo(q)).toBeLessThan(1e-7)
    // Check the skinned working surfaces, not only the bone pivots.
    const bone = body.skeleton.bones.indexOf(part)
    const radii = shaft.wheels.map(() => 0)
    for (let j = 0; j < vertices.count; j++) {
      if (skinIndex.getX(j) !== bone) continue
      body.getVertexPosition(j, world).applyMatrix4(body.matrixWorld).sub(center)
      const distance = world.dot(axis)
      const radius = world.addScaledVector(axis, -distance).length()
      for (let k = 0; k < shaft.wheels.length; k++)
        if (Math.abs(distance - shaft.wheels[k]) <= shaft.width / 2 + 1e-6)
          radii[k] = Math.max(radii[k], radius)
    }
    for (const radius of radii) expect(radius).toBeCloseTo(shaft.radius, 6)
  }
  draw(view, state, -dt)
  for (const [i, shaft] of spins.entries())
    expect(orientation(shaft).angleTo(before[i])).toBeLessThan(1e-7)
  const panel = view.root.getObjectByName('Polycarbonate shield') as T.Mesh
  const shell = spec.shell![0]
  panel.geometry.computeBoundingBox()
  const displayed = panel.geometry
    .boundingBox!.getCenter(new T.Vector3())
    .applyMatrix4(panel.matrixWorld)
  const expected = new T.Vector3(...shell.at)
    .applyQuaternion(new T.Quaternion(...state.links.lift.rotation))
    .add(new T.Vector3(...state.links.lift.position))
  expect(displayed.distanceTo(expected)).toBeLessThan(1e-6)
  for (const pose of ['home', 'high']) {
    draw(view, sample(tilt, pose))
    let far = 0
    for (let j = 0; j < vertices.count; j++)
      far = Math.max(far, body.getVertexPosition(j, world).distanceTo(body.boundingSphere!.center))
    expect(far).toBeLessThanOrEqual(body.boundingSphere!.radius + 1e-6)
  }
  view.dispose()
})

test('rectangular swerve wheels steer about their own centers and roll from measured travel', () => {
  const view = competitionRobot(spec, paint, 'red', 304)
  const { modules, wheelRadius: r } = driveProfile(spec.drivetrain).drive
  const wheels = modules.map((_, i) => view.root.getObjectByName('Drive wheel ' + (i + 1))!)
  const base = sample(upright)
  draw(view, base)
  for (const [i, [x, z]] of modules.entries())
    expect(position(wheels[i]).distanceTo(new T.Vector3(x, r, z))).toBeLessThan(1e-8)
  draw(view, sample({ ...upright, x: 0.1 }), 0.02)
  for (const wheel of wheels) expect(wheel.rotation.z).toBeCloseTo(-0.1 / r, 8)
  draw(view, base, -0.02)
  for (const wheel of wheels) expect(wheel.rotation.z).toBeCloseTo(0, 8)
  draw(view, sample({ ...upright, z: 2 }), 0)
  for (const wheel of wheels) expect(wheel.rotation.z).toBeCloseTo(0, 8)
  draw(view, base)
  const yaw = 0.08
  draw(view, sample({ ...upright, yaw }), 0.02)
  for (const [i, [x, z]] of modules.entries()) {
    const fork = wheels[i].parent!
    const forward = new T.Vector3(1, 0, 0).applyQuaternion(fork.quaternion)
    expect(forward.dot(new T.Vector3(x, 0, z))).toBeCloseTo(0, 8)
    expect(Math.abs(wheels[i].rotation.z)).toBeCloseTo(
      (2 * Math.hypot(x, z) * Math.sin(yaw / 2)) / r,
      7,
    )
  }
  view.dispose()
})

for (const stock of [false, true])
  test(`a climbing jack with ${stock ? 'declared' : 'default'} stock carries its wheel down the slide and rolls along the step`, () => {
    const jack: RobotSpec = {
      ...spec,
      joints: [{ ...rail, id: 'leg', axis: [0, -1, 0], max: 0.5 }],
      colliders: [
        spec.colliders[0],
        {
          ...box('leg', [0.14, 0.29, 0.27], [0.018, 0.25, 0.019]),
          surface: stock ? 'steel' : undefined,
        },
        {
          link: 'leg',
          at: [0.14, 0.04, 0.27],
          rotation: turn([1, 0, 0], Math.PI / 2),
          shape: { type: 'cylinder', radius: 0.04, halfHeight: 0.022 },
          surface: stock ? 'rubber' : undefined,
        },
      ],
      shell: [],
      rollers: [],
      poses: { retracted: [0] },
    }
    const view = competitionRobot(jack, paint, 'red', 713)
    const solver = new Mechanism(jack)
    const wheel = view.root.getObjectByName('Jack wheel 1')!
    expect(wheel).toBeDefined()
    expect(wheel.parent!.children.filter((child) => child instanceof T.Mesh)).toHaveLength(0)
    function roll(x: number, height: number) {
      const chassis = { ...upright, x, y: height }
      const [base, leg] = solver.solve(chassis, [height])
      draw(view, { id: 1, chassis, joints: [height], treads: [], links: { base, leg } }, 0.02)
      expect(position(wheel).distanceTo(new T.Vector3(x + 0.14, 0.04, 0.27))).toBeLessThan(1e-7)
    }
    roll(0, 0)
    roll(0, 0.4)
    expect(wheel.rotation.z).toBeCloseTo(0, 8)
    roll(0.08, 0.4)
    expect(wheel.rotation.z).toBeCloseTo(-2, 8)
    view.dispose()
  })

test('each outer bumper face spans the rectangular footprint and reads upright from outside', () => {
  const view = competitionRobot(spec, paint, 'red', 3141)
  const bumper = cloth(view)
  expect(bumper.material.name).toContain('3141')
  expect(bumper.material.name).toContain('red')
  const { position: p, normal: n, uv } = bumper.geometry.attributes
  for (const [x, z] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    const corners = new Set<string>()
    for (let i = 0; i < p.count; i++) {
      if (n.getX(i) * x + n.getZ(i) * z < 0.9999) continue
      if (p.getX(i) * x + p.getZ(i) * z < (x ? spec.halfLength! : spec.half) - 0.00001) continue
      // The short pads share this plane with the plain ends of the long pads.
      if (uv.getY(i) <= clothPrint.band) continue
      const across = p.getX(i) * z - p.getZ(i) * x
      expect(Math.sign(uv.getX(i) - 0.5)).toBe(Math.sign(across))
      expect(Math.sign(uv.getY(i) - (1 + clothPrint.band) / 2)).toBe(Math.sign(p.getY(i) - 0.127))
      corners.add([Math.sign(across), Math.sign(p.getY(i) - 0.127)].join(','))
    }
    expect(corners.size).toBe(4)
  }
  view.dispose()
})

test('the rear pad protects the jack legs without filling the channels they slide through', () => {
  const rear = spec.halfLength!
  const x = -rear + 0.048
  const jack: RobotSpec = {
    ...spec,
    joints: [{ ...rail, id: 'leg', axis: [0, -1, 0], max: 0.5 }],
    colliders: [
      spec.colliders[0],
      ...[-1, 1].map((s) => box('leg', [x, 0.29, 0.27 * s], [0.018, 0.25, 0.019])),
    ],
    rollers: [],
    shell: [],
    poses: { retracted: [0] },
  }
  const view = competitionRobot(jack, paint, 'blue', 304)
  view.root.updateMatrixWorld(true)
  const bumper = cloth(view)
  for (const z of [-0.27, 0.27]) {
    const outer = new T.Raycaster(new T.Vector3(-1, 0.127, z), new T.Vector3(1, 0, 0))
    expect(outer.intersectObject(bumper)[0].point.x).toBeCloseTo(-rear, 6)
    const inner = new T.Raycaster(new T.Vector3(0, 0.127, z), new T.Vector3(-1, 0, 0))
    expect(inner.intersectObject(bumper)[0].point.x).toBeLessThan(x - 0.018)
    const down = new T.Raycaster(new T.Vector3(x, 0.5, z), new T.Vector3(0, -1, 0))
    expect(down.intersectObject(bumper)).toHaveLength(0)
  }
  view.dispose()
})

test('the front pad leaves passages for a lowered fork while retaining the printed centre', () => {
  const fork: RobotSpec = {
    ...spec,
    joints: [{ ...rail, id: 'fork' }],
    rollers: [],
    shell: [],
    poses: { high: [0.7], floor: [0.119] },
    colliders: [
      spec.colliders[0],
      box('fork', [0.466, 0, 0], [0.012, 0.05, 0.2]),
      ...[-1, 1].map((s) => box('fork', [0.45, 0, s * 0.237], [0.127, 0.022, 0.012])),
    ],
  }
  const view = competitionRobot(fork, paint, 'red', 53)
  view.root.updateMatrixWorld(true)
  const hit = (z: number) =>
    new T.Raycaster(new T.Vector3(1, 0.127, z), new T.Vector3(-1, 0, 0), 0, 0.7).intersectObject(
      cloth(view),
    )[0]
  expect(hit(-0.237)).toBeUndefined()
  expect(hit(0.237)).toBeUndefined()
  expect(hit(-0.29).point.x).toBeCloseTo(spec.halfLength!, 6)
  expect(hit(0.29).point.x).toBeCloseTo(spec.halfLength!, 6)
  expect(hit(0).point.x).toBeLessThan(0.454)
  expect(hit(0).point.x).toBeGreaterThan(0.43)
  view.dispose()
})

test('a descending intake clears the top seam between its two end stops', () => {
  const slide = {
    ...rail,
    id: 'scoop',
    axis: [Math.cos(0.24), -Math.sin(0.24), 0],
    origin: [0.32, 0.25, 0],
    max: 0.32,
  } as const
  const intake: RobotSpec = {
    ...spec,
    joints: [slide],
    poses: { in: [0], out: [slide.max] },
    rollers: [{ ...shaft, link: slide.id, at: [0, 0, 0], axis: [0, 0, 1], wheels: [0] }],
    colliders: [spec.colliders[0]],
    shell: [],
  }
  const view = competitionRobot(intake, paint, 'red', 702)
  view.root.updateMatrixWorld(true)
  const bumper = cloth(view)
  const up = new T.Vector3(0, 1, 0)
  const slope = slide.axis[1] / slide.axis[0]
  for (const t of [0.021, 0.04, 0.062]) {
    const x = spec.halfLength! - t
    const hit = new T.Raycaster(new T.Vector3(x, 0.4, 0), up.clone().negate()).intersectObject(
      bumper,
    )[0]
    const gap =
      (slide.origin[1] + slope * (x - slide.origin[0]) - hit.point.y) / Math.hypot(1, slope) -
      shaft.radius
    expect(gap).toBeGreaterThan(0.001)
    expect(gap).toBeLessThan(0.004)
    expect(hit.normal!.dot(new T.Vector3(...slide.axis))).toBeCloseTo(0, 6)
  }
  view.dispose()
})

test('an expanding gripper clears the sliding intake and its bearings fit inside the bore', () => {
  const finger: RobotSpec = {
    ...spec,
    joints: [
      { ...rail, id: 'lift' },
      { ...rail, id: 'pusher', parent: 'lift', axis: [1, 0, 0], origin: [0.31, 0, 0], max: 0.4 },
      { ...rail, id: 'finger', parent: 'pusher', axis: [0, 0, 1], min: 0.032, max: 0.054 },
      { ...rail, id: 'scoop', parent: 'lift', axis: [1, 0, 0], min: -0.35, max: 0 },
    ],
    colliders: [
      spec.colliders[0],
      box('finger', [-0.024, 0, 0], [0.013, 0.009, 0.009]),
      box('pusher', [-0.175, 0, 0], [0.155, 0.023, 0.029]),
      box('pusher', [-0.02, 0, 0], [0.012, 0.036, 0.15]),
      box('scoop', [0.43, 0, 0], [0.015, 0.073, 0.19]),
    ],
    shell: [],
    poses: { closed: [0.56, 0, 0.054, 0] },
    rollers: [
      {
        ...shaft,
        id: 'expander',
        link: 'finger',
        at: [0, 0, 0],
        radius: 0.027,
        width: 0.021,
        wheels: [-0.012, 0.012],
      },
    ],
  }
  const view = competitionRobot(finger, paint, 'blue', 715)
  view.root.updateMatrixWorld(true)
  const body = metal(view)
  const { skinIndex } = body.geometry.attributes
  let extent = 0
  const v = new T.Vector3()
  for (let i = 0; i < skinIndex.count; i++) {
    if (body.skeleton.bones[skinIndex.getX(i)].name !== 'finger') continue
    body.getVertexPosition(i, v)
    extent = Math.max(extent, Math.hypot(v.y - 0.56, v.z))
  }
  expect(extent).toBeGreaterThan(0.054)
  expect(extent).toBeLessThan(0.0762)
  const firstHit = (y: number, z: number) =>
    new T.Raycaster(new T.Vector3(1, 0.56 + y, z), new T.Vector3(-1, 0, 0)).intersectObject(body)[0]
      .point.x
  // Looking straight down the stroke, the two slots let us see both the
  // mandrel and the back of its travel. The surrounding bars remain solid.
  expect(firstHit(0.06, 0.12)).toBeGreaterThan(0.43)
  expect(firstHit(0, 0.12)).toBeCloseTo(0.302, 5)
  expect(firstHit(0.012, 0.054)).toBeCloseTo(0.337, 3)
  expect(firstHit(0.012, 0.084)).toBeLessThan(0.284)
  view.dispose()
})

test('the skinned material rotates the grain once and keeps distinct stock finishes', () => {
  const view = competitionRobot(spec, paint, 'blue', 486)
  const body = metal(view)
  const shader = {
    ...T.ShaderLib.physical,
    skinning: true,
    uniforms: { ...T.ShaderLib.physical.uniforms },
  } as T.WebGLProgramParametersWithUniforms
  body.material.onBeforeCompile(shader, {} as T.WebGLRenderer)
  const code = shader.vertexShader
  const link = code.indexOf('mat4 link=')
  const projection = code.indexOf('frcAxes = mat3(')
  const rotation = code.indexOf('frcAxes *= mat3(link)')
  expect(link).toBeGreaterThan(-1)
  expect(projection).toBeGreaterThan(link)
  expect(rotation).toBeGreaterThan(projection)
  expect(code.lastIndexOf('frcAxes *= mat3(link)')).toBe(rotation)
  expect(shader.uniforms.frcMolded.value).toBe(paint.get('abs').normalMap)
  const { finish } = body.geometry.attributes
  let hasMetal = false,
    hasRubber = false,
    hasLamp = false
  for (let i = 0; i < finish.count; i++) {
    hasMetal ||= finish.getX(i) > 0.6
    hasRubber ||= finish.getX(i) < 0.05 && finish.getY(i) > 0.7
    hasLamp ||= finish.getZ(i) > 0.8
  }
  expect(hasMetal).toBe(true)
  expect(hasRubber).toBe(true)
  expect(hasLamp).toBe(true)
  view.dispose()
})

test('six independent mechanisms share buffers until the last disposal and borrow the paint library', () => {
  const library = createFrcMaterials()
  const scene = new T.Scene()
  const views = Array.from({ length: 6 }, (_, i) =>
    competitionRobot(spec, library, i < 3 ? 'blue' : 'red', 2000 + i),
  )
  const first = metal(views[0])
  const shield = views[0].root.getObjectByName('Polycarbonate shield') as T.Mesh
  const shared = [first.geometry, first.material, cloth(views[0]).geometry, shield.geometry]
  const owned = library.get('polycarbonate')
  let disposed = 0,
    printed = 0,
    bones = 0,
    borrowed = 0
  for (const resource of shared) resource.addEventListener('dispose', () => disposed++)
  owned.addEventListener('dispose', () => borrowed++)
  for (const [i, view] of views.entries()) {
    scene.add(view.root)
    draw(view, sample(i ? upright : tilt))
    const body = metal(view)
    expect(body.geometry).toBe(first.geometry)
    expect(body.material).toBe(first.material)
    if (i) expect(body.skeleton).not.toBe(first.skeleton)
    body.skeleton.computeBoneTexture()
    body.skeleton.boneTexture!.addEventListener('dispose', () => bones++)
    cloth(view).material.addEventListener('dispose', () => printed++)
    let draws = 0,
      triangles = 0
    view.root.traverse((obj) => {
      if (!(obj instanceof T.Mesh)) return
      expect(obj.receiveShadow).toBe(true)
      expect(obj.castShadow).toBe(!obj.material.transparent)
      draws++
      triangles += (obj.geometry.index?.count ?? obj.geometry.attributes.position.count) / 3
    })
    expect(draws).toBe(3)
    expect(triangles).toBeLessThan(35000)
  }
  for (const view of views.slice(1)) {
    view.dispose()
    view.dispose()
  }
  expect(disposed).toBe(0)
  expect(bones).toBe(5)
  expect(printed).toBe(5)
  expect(scene.children.length).toBe(1)
  views[0].dispose()
  expect(disposed).toBe(shared.length)
  expect(bones).toBe(6)
  expect(printed).toBe(6)
  expect(borrowed).toBe(0)
  const newView = competitionRobot(spec, library, 'red', 2007)
  expect(metal(newView).geometry).not.toBe(first.geometry)
  newView.dispose()
  library.dispose()
  expect(borrowed).toBe(1)
  expect(scene.children.length).toBe(0)
})
