import { test, expect } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve, dirname, sep } from 'node:path'
import {
  defaultLimits,
  defaultDrive,
  DriveWorld,
  stop,
  swerve,
  chassis,
  type Body,
} from '../shared/physics'
import { STEP_SECONDS, DelayedCenters, fixedSteps } from '../shared/sim'
import { rankByRate, firstFeasible, shortestPath, expandBox, timedPath } from '../shared/planning'
import * as carbon from '../src/physics'

// Scan all static and literal dynamic imports, reported by Bun.
test('library modules never import a game and Encore never imports Carbon', () => {
  const scan = new Bun.Transpiler({ loader: 'ts' })
  const shared = resolve(import.meta.dir, '../shared') + sep
  const encore = resolve(import.meta.dir, '../src/2024') + sep
  const users = new Set<string>()
  for (const root of [shared, encore]) {
    for (const f of readdirSync(root, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.ts'))) {
      const file = resolve(root, f)
      for (const { path } of scan.scanImports(readFileSync(file, 'utf8'))) {
        if (!path.startsWith('.')) continue
        const target = resolve(dirname(file), path)
        expect(target.startsWith(shared) || (root === encore && target.startsWith(encore))).toBe(
          true,
        )
        if (root === encore && target.startsWith(shared))
          users.add(target.slice(shared.length).split('/')[0])
      }
    }
  }
  expect([...users].sort()).toEqual(['physics', 'planning', 'sim', 'ui', 'view'])
})

test('shared drive uses identical hardware for Carbon and a bare field', () => {
  expect(carbon.swerve).toBe(swerve)
  const wanted = { vx: 1.1, vz: -1.8, omega: 1.5 }
  const actual = chassis(swerve(wanted, 0.41), 0.41, defaultDrive)
  for (const k of ['vx', 'vz', 'omega'] as const) expect(actual[k]).toBeCloseTo(wanted[k], 12)
  const b = { ...stop, x: 1, z: 1, yaw: 0, half: 0.45, mass: 52 }
  const sim = new DriveWorld({ bounds: [0, 20, 0, 4] })
  sim.step([b], [{ ...stop, vx: 20 }], STEP_SECONDS)
  expect(b.vx).toBeCloseTo(defaultLimits.acceleration * STEP_SECONDS, 10)
  sim.step([b], [{ ...stop, vx: 20 }], 1.5)
  expect(b.vx).toBeGreaterThan(4.6)
  expect(b.vx).toBeLessThanOrEqual(defaultLimits.maxSpeed)
})

test('the same solver resolves matched bumpers and angled perimeter segments', () => {
  const body = (x: number, z: number): Body => ({ ...stop, x, z, yaw: 0, half: 0.45, mass: 52 })
  const a = body(2, 2),
    b = body(4, 2)
  const sim = new DriveWorld({ bounds: [0, 8, 0, 8], segments: [[5, 8, 8, 5]] })
  let normal = 0
  sim.step(
    [a, b],
    [
      { ...stop, vx: 4 },
      { ...stop, vx: -4 },
    ],
    0.6,
    (_i, _j, h) => (normal += h.impulse),
  )
  expect(normal).toBeGreaterThan(0)
  expect(b.x - a.x).toBeGreaterThan(0.88)
  const c = body(5, 5)
  sim.step([c], [{ vx: 4, vz: 4, omega: 0 }], 2)
  expect(c.x + c.z).toBeLessThanOrEqual(12.101)
})

test('a short step lands exactly on the event and the camera returns only delivered poses', () => {
  let t = 0
  fixedSteps(0.136, (dt, start) => {
    expect(dt).toBeLessThanOrEqual(STEP_SECONDS)
    t = start + dt
  })
  expect(t).toBe(0.136)
  const c = new DelayedCenters()
  const first = { x: 1, z: 2 }
  c.record(0, [first, undefined])
  first.x = 5
  c.record(0.05, [first])
  expect(c.snapshot(0.079)).toBeUndefined()
  expect(c.snapshot(0.08)?.centers).toEqual([{ x: 1, z: 2 }, undefined])
  expect(c.snapshot(0.13)?.centers[0]?.x).toBe(5)
})

test('rate choice rejects an infeasible goal and routes a timed alternative around a post', () => {
  const candidates = rankByRate(
    [
      { points: 2, time: 1 },
      { points: 5, time: 2 },
    ],
    (x) => x.points,
    (x) => x.time,
  )
  expect(firstFeasible(candidates, (x) => (x.points === 5 ? undefined : x.points))).toBe(2)
  const blocks = [expandBox([2, 3, -0.3, 0.3], 0.5)]
  const points = shortestPath([0, 0], [5, 0], blocks)!
  expect(points.length).toBeGreaterThan(2)
  const s = timedPath(points, blocks, { maxSpeed: 4, acceleration: 5 })
  expect(Number.isFinite(s.minTime)).toBeTrue()
  expect(s.at(1)[0]).toBeCloseTo(5, 5)
})
