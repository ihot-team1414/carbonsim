import { expect, test } from 'bun:test'
import * as T from 'three'
import { stations, terrainPose } from '../src/terrain'
import { trafficModel } from '../src/trafficModel'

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
      expect(part.material).toBeInstanceOf(T.MeshStandardMaterial)
      expect(part.material.transparent).toBe(false)
      triangles += (part.geometry.index?.count ?? part.geometry.attributes.position.count) / 3
      calls++
    })
    expect(calls).toBeLessThanOrEqual(10)
    expect(triangles).toBeLessThan(3500)
  }
  expect(heights.size).toBe(5)
})

test('roster order, positive yaw toward +Z and terrain orientation survive scrubbing', () => {
  const { group, update } = trafficModel(new T.Scene(), teams.slice(0, 2))
  const [first, second] = group.children
  const flat = { x: -5, z: 1, yaw: Math.PI / 2, vx: -1, vz: 0 }
  const slope = { ...flat, x: stations[0].x + 0.25, z: stations[0].z, yaw: 0.6 }
  update([flat, slope])
  expect(group.visible).toBe(false)
  expect(first.position.toArray()).toEqual([flat.x, 0, flat.z])
  expect(new T.Vector3(1, 0, 0).applyQuaternion(first.quaternion).z).toBeCloseTo(1)
  const ground = terrainPose(slope.x, slope.z, slope.yaw)
  expect(second.position.toArray()).toEqual([slope.x, ground.height, slope.z])
  const orientation = new T.Euler(ground.roll, -slope.yaw, ground.pitch, 'YZX')
  expect(second.quaternion.angleTo(new T.Quaternion().setFromEuler(orientation))).toBeCloseTo(0, 6)
  group.visible = true
  update([slope])
  expect(group.visible).toBe(true)
  expect(second.visible).toBe(false)
  update([slope, flat])
  expect(second.visible).toBe(true)
  expect(second.position.y).toBe(0)
})
