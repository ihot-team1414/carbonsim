import { expect, test } from 'bun:test'
import * as T from 'three'
import { stations } from '../src/2023/terrain'
import { trafficModel } from '../src/2023/renderer/trafficModel'
import { BUMPER, folded, grip, ik, RAD } from '../src/2023/kinematics'
import { practiceModels } from '../src/2023/renderer/team/fleet'
import { zebraMatches } from '../src/2023/zebra'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { decodeAssembly } from '../shared/view/assembly'
import { buildRobot, robotModel } from '../shared/view/robot'
import { clothPrint } from '../shared/view/traffic'
import { lerp, type Pose } from '../src/2023/kinematics'
import { ArmPose } from '../src/2023/renderer/team/armPose'
import { Handoff } from '../src/2023/renderer/team/handoff'
import { robots } from '../src/2023/robots'
import type { Task } from '../src/2023/team/alignment'

const teams = [123, 456, 789, 2345, 6789].map((team, i) => ({
  team,
  alliance: i < 2 ? ('blue' as const) : ('red' as const),
}))

test('five folded machines fit their bumpers and batch opaque shadow casters', () => {
  const scene = new T.Scene()
  const { group } = trafficModel(scene, teams)
  expect(group.parent).toBe(scene)
  expect(group.visible).toBe(false)
  expect(group.children).toHaveLength(5)
  const heights = new Set<number>()
  for (const robot of group.children) {
    const { min, max } = new T.Box3().setFromObject(robot)
    heights.add(max.y)
    expect(min.y).toBeCloseTo(0, 6)
    for (const axis of ['x', 'z'] as const) {
      expect(min[axis]).toBeCloseTo(-0.41, 6)
      expect(max[axis]).toBeCloseTo(0.41, 6)
    }
    let triangles = 0
    let calls = 0
    robot.traverse((part) => {
      if (!(part instanceof T.Mesh)) return
      expect(part.castShadow && part.receiveShadow).toBe(true)
      expect(part.layers.isEnabled(1)).toBe(true)
      expect(part.material).toBeInstanceOf(T.MeshStandardMaterial)
      expect(part.material.transparent).toBe(false)
      triangles += (part.geometry.index?.count ?? part.geometry.attributes.position.count) / 3
      calls++
    })
    expect(calls).toBeLessThanOrEqual(6)
    expect(triangles).toBeLessThan(3500)
  }
  expect(heights.size).toBe(5)
})

test('multiplayer NPCs match the default replay, collision footprint and pickup and release poses', () => {
  const fleet = practiceModels(new T.Scene())
  expect(fleet).toHaveLength(6)
  const original = fleet.map(({ standIn }) => standIn.children.length)
  for (const [i, { base, standIn, reach }] of fleet.entries()) {
    const { team, alliance } = zebraMatches[0].teams[i]
    expect(base.name).toBe(`Team ${team} · ${alliance}`)
    const cloth = (standIn.children.at(-1) as T.Mesh).material as T.Material
    expect(cloth.name).toBe(`${alliance} bumper · ${team}`)
    const home = reach(folded(), 'cone')
    expect(home.y).toBeCloseTo(0.306)
    expect(home.roll).toBe(0)
    const box = new T.Box3().setFromObject(base)
    for (const k of ['x', 'z'] as const) {
      expect(box.min[k]).toBeCloseTo(-BUMPER, 6)
      expect(box.max[k]).toBeCloseTo(BUMPER, 6)
    }
    for (const p of ['cone', 'cube'] as const) {
      for (const [x, y, pitch] of [
        [0.85, p === 'cone' ? 0.096 : 0.15, p === 'cone' ? -90 : 0],
        [1.3, 1.2, p === 'cone' ? -28 : 26],
      ]) {
        const pose = reach(ik(x, y, pitch, -1, p)!, p)
        expect(pose.x).toBeCloseTo(x, 6)
        expect(pose.y).toBeCloseTo(y, 6)
        expect(pose.roll).toBeCloseTo((pitch + (p === 'cone' ? 90 : 0)) * RAD, 6)
        expect(new T.Box3().setFromObject(base).max.x).toBeGreaterThan(x - 0.12)
      }
      expect(reach(folded(), p).y - grip(p)).toBeCloseTo(0.306)
      expect(new T.Box3().setFromObject(base).max.x).toBeCloseTo(BUMPER, 6)
    }
    expect(standIn.children.length).toBe(original[i])
  }
})

test('four corner treads meet the carpet and share a batch with the insulated leads and rollers', () => {
  const { group } = trafficModel(new T.Scene(), teams)
  for (const robot of group.children) {
    const parts = robot.children as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>[]
    const tinted = parts.filter((part) => part.material.vertexColors)
    expect(tinted).toHaveLength(1)
    const { position, color } = tinted[0].geometry.attributes
    expect(color.count).toBe(position.count)
    const corners = new Set<string>()
    const pigments = new Set<number>()
    const tint = new T.Color()
    for (let i = 0; i < position.count; i++) {
      pigments.add(tint.fromBufferAttribute(color, i).getHex())
      if (Math.abs(position.getY(i)) > 1e-6) continue
      const x = position.getX(i)
      const z = position.getZ(i)
      expect(Math.abs(x)).toBeGreaterThan(0.2)
      expect(Math.abs(z)).toBeGreaterThan(0.2)
      corners.add(`${Math.sign(x)},${Math.sign(z)}`)
    }
    expect(corners.size).toBe(4)
    expect(pigments.size).toBeGreaterThanOrEqual(3)
  }
})

test('roster changes rewrap only the affected bumpers and retain the mechanical batches', () => {
  const { group, roster } = trafficModel(new T.Scene(), teams.slice(0, 2))
  const [first, second] = group.children
  const meshes = first.children as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>[]
  const pad = meshes.at(-1)!
  const otherPad = second.children.at(-1) as T.Mesh
  const original = pad.material
  const unchanged = otherPad.material
  const parts = meshes.slice(0, -1).map(({ geometry, material }) => ({ geometry, material }))
  let disposals = 0
  original.addEventListener('dispose', () => disposals++)
  roster([teams[3], teams[1]])
  expect(first.name).toBe('Team 2345 · red')
  expect(pad.material.name).toBe('red bumper · 2345')
  expect(pad.geometry).toBe(otherPad.geometry)
  expect(disposals).toBe(1)
  expect(otherPad.material).toBe(unchanged)
  parts.forEach(({ geometry, material }, i) => {
    expect(meshes[i].geometry).toBe(geometry)
    expect(meshes[i].material).toBe(material)
  })
})

test('roster order, positive yaw toward +Z and how a robot stands survive scrubbing', () => {
  const { group, update } = trafficModel(new T.Scene(), teams.slice(0, 2))
  const [first, second] = group.children
  const at = (x: number, z: number, yaw: number, y = 0, pitch = 0, roll = 0) => ({
    chassis: { x, z, yaw, y, pitch, roll },
    joints: [],
  })
  const flat = at(-5, 1, Math.PI / 2)
  // Up on two wheels, as only the engine can have it.
  const slope = at(stations[0].x + 0.25, stations[0].z, 0.6, 0.21, 0.3, -0.12)
  update!([flat, slope])
  expect(group.visible).toBe(false)
  expect(first.position.toArray()).toEqual([-5, 0, 1])
  expect(new T.Vector3(1, 0, 0).applyQuaternion(first.quaternion).z).toBeCloseTo(1)
  const { x, z, yaw, y, pitch, roll } = slope.chassis
  expect(second.position.toArray()).toEqual([x, y, z])
  const orientation = new T.Euler(roll, -yaw, pitch, 'YZX')
  expect(second.quaternion.angleTo(new T.Quaternion().setFromEuler(orientation))).toBeCloseTo(0, 6)
  group.visible = true
  update!([slope])
  expect(group.visible).toBe(true)
  expect(second.visible).toBe(false)
  update!([slope, flat])
  expect(second.visible).toBe(true)
  expect(second.position.y).toBe(0)
})

test('CAD robots skin every link to the described joints in two draws and a shadow', () => {
  const spec = robots[2910]
  const raw = gunzipSync(readFileSync('public/' + spec.mesh))
  const batches = [...decodeAssembly(new Uint8Array(raw).buffer)]
  const mesh = buildRobot(spec, batches, clothPrint)
  const paint = new T.MeshStandardMaterial()
  const model = robotModel(spec, mesh, { solid: paint, clear: paint, cloth: paint })
  const drawn: T.Mesh[] = []
  model.group.traverse((o) => void (o instanceof T.Mesh && drawn.push(o)))
  const camera = new T.Layers()
  expect(drawn.filter((o) => o.layers.test(camera)).length).toBeLessThanOrEqual(3)
  expect(drawn.filter((o) => o.castShadow)).toHaveLength(2)

  // Put the arm over the back and follow a vertex of every link through.
  const q = spec.poses['high:cone']
  const links = model.pose(q)
  model.group.position.set(1, 0, 2)
  model.group.updateMatrixWorld(true)
  const body = drawn.find((o) => o instanceof T.SkinnedMesh) as T.SkinnedMesh
  body.skeleton.update()
  let at = 0
  for (const { body: link, surface, geometry } of batches) {
    if (surface.startsWith('bumper') || surface.startsWith('clear')) continue
    const { position, rotation } = links.get(link)!
    const { position: source } = geometry.attributes
    const expected = new T.Vector3()
      .fromBufferAttribute(source, 0)
      .applyQuaternion(rotation)
      .add(position)
    const shown = body.getVertexPosition(at, new T.Vector3())
    expect(shown.distanceTo(expected)).toBeLessThan(2e-4)
    at += source.count
  }
  // The number reads on the closed sides and never crosses the intake opening.
  const { uv, position } = mesh.bumper!.attributes
  let printed = 0
  for (let i = 0; i < uv.count; i++) {
    const inside = Math.abs(uv.getX(i) - 0.5) < 0.2 && uv.getY(i) > clothPrint.band + 0.1
    if (!inside) continue
    printed++
    expect(position.getX(i)).toBeLessThan(0.43)
  }
  expect(printed).toBeGreaterThan(0)
})

test('an arm follows the match from stowed to its own pose, and a seek lands in the same place', () => {
  const spec = robots[2614]
  const bot = { q: folded(), task: 'stow' as Task, mode: 'cone' as const, held: 'cone' as const }
  const arm = new ArmPose()
  expect(arm.update(spec, bot, 1).q).toEqual(spec.poses['stow:cone'])
  // Where matches of version 1 drove Carbon's arm for a high cone.
  const end: Pose = [82.656, -54.215, -56.441, 0, 0]
  const path = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    ...bot,
    task: 'high' as Task,
    q: lerp(folded(), end, t),
  }))
  let last = -1
  for (const [i, b] of path.entries()) {
    arm.update(spec, b, 1.1 + i * 0.1)
    expect(arm.progress).toBeGreaterThanOrEqual(last)
    last = arm.progress
  }
  expect(arm.progress).toBeCloseTo(1, 5)
  arm.shown.forEach((v, i) => expect(v).toBeCloseTo(spec.poses['high:cone'][i], 5))
  const seek = new ArmPose().update(spec, path[4], 60).q
  seek.forEach((v, i) => expect(v).toBeCloseTo(spec.poses['high:cone'][i], 5))
})

test('a collected or released piece glides between the hand and the match', () => {
  const handoff = new Handoff()
  const seat = new T.Vector3(0.6, 0.5, 0)
  const floor = [{ piece: 'cone' as const, x: 0.9, y: 0, z: 0.1 }]
  handoff.update(null, undefined, floor, floor, 1)
  const first = handoff.update('cone', seat, [], floor, 1.016)!
  expect(first.offset.add(seat).x).toBeCloseTo(0.9, 2)
  expect(handoff.update('cone', seat, [], [], 1.3)).toBeUndefined()
  const flight = [{ piece: 'cone' as const, x: 0.8, y: 0.6, z: 0 }]
  const release = handoff.update(null, undefined, flight, [], 1.316)!
  expect(release.index).toBe(0)
  expect(release.offset.x).toBeCloseTo(-0.2, 2)
  // Seeking never carries an offset across.
  expect(handoff.update(null, undefined, flight, [], 9)).toBeUndefined()
})
