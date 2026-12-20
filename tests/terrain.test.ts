import { test, expect } from 'bun:test'
import * as T from 'three'
import { wheelbase } from '../src/2023/physics'
import {
  cable,
  deckHeight,
  levelLimit,
  maxTilt,
  stationProfile,
  stations,
  terrainHeight,
  terrainPose,
} from '../src/2023/terrain'
import { createTerrain } from '../src/2023/renderer/terrainModel'

const { x, z } = stations[0]

test('both CAD placements, independent loading, symmetric stops and level return', () => {
  expect(x).toBeCloseTo(-0.93827, 4)
  expect(stations[1].x).toBeCloseTo(-9.70693, 4)
  expect(z).toBeCloseTo(-0.00431, 4)
  stations.forEach((station, i) => {
    const at = (offset: number) => terrainPose(station.x + offset, station.z, 0)
    const left = at(-0.21),
      right = at(0.21),
      center = at(0)
    expect(left.tilts[i]).toBeCloseTo(Math.PI / 12, 6)
    expect(left.tilts[1 - i]).toBe(0)
    expect(left.pitch).toBeCloseTo(maxTilt, 3)
    expect(right.pitch).toBeCloseTo(-left.pitch, 8)
    expect(left.height).toBeCloseTo(right.height, 8)
    expect(at(-0.06).tilts[i]).toBeLessThan(maxTilt)
    expect(at(-0.06).tilts[i]).toBeGreaterThan(levelLimit)
    expect(center.height).toBeCloseTo(0.23335, 6)
    expect(center.tilts[i]).toBeCloseTo(0, 9)
    expect(center.pitch).toBeCloseTo(0, 9)
    expect(at(1.5).height).toBe(0)
    expect(at(-0.21)).toEqual(left)
  })
})

test('hinge lift and ramp slide match the manual at both stops', () => {
  const level = stationProfile(0)
  expect(level.right.toeX).toBeCloseTo(0.9425, 3)
  for (const tilt of [maxTilt, -maxTilt]) {
    const p = stationProfile(tilt)
    const high = tilt > 0 ? p.right : p.left,
      low = tilt > 0 ? p.left : p.right
    expect(high.edgeY).toBeCloseTo(0.4064, 3)
    expect(Math.abs(high.toeX)).toBeLessThan(level.right.toeX)
    expect(Math.abs(low.toeX)).toBeGreaterThan(level.right.toeX)
    for (const r of [high, low]) {
      expect(terrainHeight(x + r.edgeX, z, [tilt])).toBeCloseTo(r.edgeY, 7)
      expect(terrainHeight(x + r.toeX, z, [tilt])).toBeCloseTo(0, 7)
    }
  }
})

test('contact plane follows yaw and stays continuous over the whole crossing', () => {
  const side = terrainPose(x - 0.2, z, Math.PI / 2)
  expect(side.pitch).toBeCloseTo(0, 8)
  expect(side.roll).toBeCloseTo(maxTilt, 3)
  expect(terrainPose(x - 0.2, z, Math.PI).pitch).toBeCloseTo(-maxTilt, 3)
  for (const yaw of [0, Math.PI / 8, Math.PI / 4, Math.PI / 2]) {
    let prior = terrainPose(x - 1.6, z, yaw),
      step = 0,
      rotation = 0
    for (let i = -1599; i <= 1600; i++) {
      const p = terrainPose(x + i / 1000, z, yaw)
      step = Math.max(step, Math.abs(p.height - prior.height))
      rotation = Math.max(rotation, Math.abs(p.pitch - prior.pitch), Math.abs(p.roll - prior.roll))
      prior = p
    }
    expect(step).toBeLessThan(0.001)
    expect(rotation).toBeLessThan(0.004)
  }
})

test('cable cover lifts each axle separately and rolls the chassis on a diagonal', () => {
  for (const s of stations) {
    const lane = -2
    const at = (offset: number, yaw = 0) => terrainPose(s.x + offset, lane, yaw)
    const front = at(-wheelbase),
      rear = at(wheelbase)
    expect(front.height).toBeCloseTo(cable.height / 2, 4)
    expect(front.pitch).toBeGreaterThan(0)
    expect(rear.pitch).toBeCloseTo(-front.pitch, 6)
    expect(at(0).height).toBe(0)
    expect(front.tilts.every((a) => a === 0)).toBe(true)
    expect(terrainHeight(s.x, lane)).toBeCloseTo(0.021831, 6)
    expect(terrainHeight(s.x + 0.09, lane)).toBe(0)
    expect(terrainHeight(s.x, 2)).toBe(0)
    const yaw = Math.PI / 8
    for (const a of [-wheelbase, wheelbase])
      for (const b of [-wheelbase, wheelbase]) {
        const p = at(-a * Math.cos(yaw) + b * Math.sin(yaw), yaw)
        expect(p.pitch * a).toBeGreaterThan(0)
        expect(p.roll * b).toBeLessThan(0)
        expect(p.surface).toBe('cable bump')
      }
  }
})

test('raycast deck, sliding ramps and bump agree with the trail surface, and lamps indicate level', () => {
  const scene = new T.Scene()
  const { group, update } = createTerrain(scene)
  const ray = new T.Raycaster()
  for (const angle of [0, maxTilt, -maxTilt, levelLimit, levelLimit + 0.001]) {
    const tilts = [angle, -angle]
    update(tilts)
    scene.updateMatrixWorld()
    stations.forEach((s, i) => {
      const p = stationProfile(tilts[i])
      for (const [u, v] of [
        [p.x + 0.12, s.z + 0.18],
        [p.left.edgeX - p.left.run / 2, s.z + 0.18],
        [p.right.edgeX + p.right.run / 2, s.z + 0.18],
        [0, -2],
      ]) {
        ray.set(new T.Vector3(s.x + u, 1, v), new T.Vector3(0, -1, 0))
        const hit = ray.intersectObject(group)[0]
        expect(hit.point.y).toBeCloseTo(terrainHeight(s.x + u, v, tilts), 5)
      }
      const light = group.children[i].getObjectByName('Level indicators')!.children[0] as T.Mesh<
        T.BufferGeometry,
        T.MeshStandardMaterial
      >
      expect(light.material.emissiveIntensity > 0).toBe(Math.abs(angle) <= levelLimit)
    })
  }
})
