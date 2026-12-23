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
import * as carbon from '../src/2023/physics'

// Check TS and TSX edges, including dynamic imports and inlined workers.
// The bench mixes both seasons, so nothing else may lean on it.
test('core, season logic, renderers and React surfaces stay independent', () => {
  const scan = new Bun.Transpiler({ loader: 'ts' })
  const jsx = new Bun.Transpiler({ loader: 'tsx' })
  const shared = resolve(import.meta.dir, '../shared') + sep
  const seasons = ['2023', '2024'].map((year) => resolve(import.meta.dir, '../src', year) + sep)
  const bench = resolve(import.meta.dir, '../src/bench') + sep
  function layer(file: string, root: string) {
    const part = file.slice(root.length).split(sep)[0]
    return part === 'ui' ? 2 : part === 'view' || part === 'renderer' ? 1 : 0
  }
  for (const root of [shared, ...seasons, bench]) {
    const allowed = root === bench ? [shared, ...seasons, bench] : [shared, root]
    let checked = 0
    for (const name of readdirSync(root, { recursive: true })
      .map(String)
      .filter((f) => /\.tsx?$/.test(f))) {
      const file = resolve(root, name)
      const scanner = name.endsWith('tsx') ? jsx : scan
      for (const { path } of scanner.scanImports(readFileSync(file, 'utf8'))) {
        if (!path.startsWith('.')) {
          if (path === 'react' || path === 'react-dom' || path.startsWith('react-dom/'))
            expect(layer(file, root), file).toBe(2)
          continue
        }
        const target = resolve(dirname(file), path.split('?')[0])
        const destination = allowed.find((folder) => target.startsWith(folder))!
        expect(destination, root + name + ' imports ' + path).toBeDefined()
        checked++
        expect(layer(target, destination), name + ' imports ' + path).toBeLessThanOrEqual(
          layer(file, root),
        )
      }
    }
    expect(checked, root).toBeGreaterThan(5)
  }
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

test('a path slows down where its place asks for it, and nowhere else', () => {
  const line = [
    [0, 0],
    [9, 0],
  ] as [number, number][]
  const options = { maxSpeed: 4, acceleration: 5 }
  const free = timedPath(line, [], options)
  // A rough patch across the middle of the line.
  const rough = (x: number) => x > 4 && x < 5.5
  const slow = timedPath(line, [], { ...options, speedLimit: (x) => (rough(x) ? 1.5 : Infinity) })
  const fastest = (path: typeof free, where: (x: number) => boolean) => {
    let top = 0
    for (let u = 0; u <= 1; u += 0.001)
      if (where(path.at(u)[0])) top = Math.max(top, path.speed(u) / path.minTime)
    return top
  }
  expect(fastest(free, rough)).toBeGreaterThan(3)
  expect(fastest(slow, rough)).toBeLessThan(1.65)
  expect(fastest(slow, (x) => x < 3)).toBeGreaterThan(2.8)
  expect(slow.minTime).toBeGreaterThan(free.minTime)
  expect(slow.at(1)[0]).toBeCloseTo(9, 5)
})
