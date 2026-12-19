import { expect, test } from 'bun:test'
import * as T from 'three'
import { DriveRibbon, speedColor } from '../shared/view/trails'
import { robot2024 as cad } from '../src/2024/calibration'
import { Game2024 } from '../src/2024/game'
import { capture, Recording } from '../src/2024/replay'
import { FieldInk, sweep, thoughts } from '../src/2024/renderer/thoughts'

const track = { x: 4, z: 4, vx: 2, vz: 0, yaw: 0, omega: 0, index: 0, seen: 1, uncertainty: 0 }

test('forecast keeps bumper width, separates steering from spin and fades along the path', () => {
  const straight = sweep(track, 1)
  for (const [i, p] of straight.entries()) {
    expect(p.width).toBeCloseTo(cad.halfWidth)
    expect(p.z).toBe(4)
    if (i) expect(p.alpha).toBeLessThan(straight[i - 1].alpha)
  }
  expect(straight.at(-1)?.alpha).toBe(0)
  const curved = sweep({ ...track, az: 3 }, 1)
  expect(curved.at(-1)!.z).toBeGreaterThan(4.5)
  expect(curved.at(-1)!.yaw).toBe(0)
  const spin = sweep({ ...track, omega: 2 }, 1)
  expect(spin[6].width).toBeGreaterThan(cad.halfWidth)
  expect(spin.at(-1)!.z).toBe(4)
  const pivot = sweep({ ...track, vx: 0, omega: -2 }, 1)
  expect(pivot.at(-1)!.x).toBe(4)
  expect(pivot.at(-1)!.yaw).toBeLessThan(0)
  expect(sweep(track, 1.4)).toEqual([])
})

test('thoughts use delayed floor sightings and stay fixed when the recording advances', () => {
  const game = new Game2024({ traffic: false })
  const read = () => capture(game, 'speaker', 1, '')
  const tape = new Recording(read())
  expect(tape.head.sightings).toEqual([])
  expect(tape.head.notes.length).toBeGreaterThan(0)
  game.step(0.2)
  tape.record(read())
  const frame = tape.head
  expect(frame.sightings.length).toBeGreaterThan(0)
  const marks = thoughts(frame)
  expect(marks.some((m) => m.kind === 'action')).toBe(true)
  expect(marks.some((m) => m.chosen)).toBe(true)
  const scene = new T.Scene()
  const ink = new FieldInk(scene)
  const layers = { drive: false, predictions: false, decisions: true }
  ink.show(frame, layers, [], marks)
  const glow = scene.getObjectByName('Camera Note glow') as T.InstancedMesh
  expect(glow.count).toBe(frame.sightings.length)
  const matrix = new T.Matrix4()
  for (const [i, p] of frame.sightings.entries()) {
    glow.getMatrixAt(i, matrix)
    expect(matrix.elements[12]).toBeCloseTo(p.x)
    expect(matrix.elements[14]).toBeCloseTo(p.z)
  }
  ink.show(tape.at(0), layers, [], [])
  expect(glow.count).toBe(0)
  ink.show(frame, { ...layers, decisions: false }, [], [])
  expect(glow.count).toBe(0)
  game.step(0.3)
  tape.record(read())
  expect(thoughts(tape.at(frame.time))).toEqual(marks)
  expect(thoughts({ ...frame, liveDrive: true })).toEqual([])
})

test('carpet mesh starts at the current pose and drops every prior segment on seek', () => {
  const scene = new T.Scene()
  const ink = new FieldInk(scene)
  const frame = capture(new Game2024({ traffic: false }), 'speaker', 1, '')
  const { x, z } = frame.robot
  const layers = { drive: true, predictions: false, decisions: false }
  frame.requestedSpeed = 4
  frame.path = [
    { x: x - 1, z },
    { x: x + 4, z },
  ]
  ink.show(frame, layers, [], [])
  const strip = scene.getObjectByName('Planned drive') as T.Mesh
  const geometry = strip.geometry
  const { position, color } = geometry.attributes
  const count = geometry.drawRange.count
  expect(count).toBeGreaterThan(0)
  const vertices = new Set(geometry.index!.array.slice(0, count))
  const xs = Array.from(vertices, (i) => position.getX(i))
  // The original 32 cm ribbon extends one semicircular cap past each endpoint.
  expect(Math.min(...xs)).toBeCloseTo(x - 0.16)
  expect(Math.max(...xs)).toBeCloseTo(x + 4.16)
  expect(position.getY(0)).toBeCloseTo(0.013)
  const red = Array.from(vertices, (i) => color.getX(i))
  expect(Math.max(...red)).toBeGreaterThan(red[0] + 0.5)
  expect(red.at(-1)).toBeCloseTo(red[0])
  ink.show(frame, { ...layers, drive: false }, [], [])
  expect(strip.visible).toBeFalse()
  ink.show(frame, layers, [], [])
  expect(strip.visible).toBeTrue()
  ink.show({ ...frame, path: [] }, layers, [], [])
  expect(geometry.drawRange.count).toBe(0)
  expect(strip.visible).toBeFalse()
})

test('a timed plan preserves planner colors even when the next drive request is slow', () => {
  const ribbon = new DriveRibbon(new T.Scene(), 5)
  const start = { x: 2, z: 4, speed: 1 }
  ribbon.plan(start, [{ ...start }, { x: 4, z: 4, plannedSpeed: 5 }], 6, 0.5)
  const geometry = ribbon.mesh.geometry
  const colors = geometry.attributes.color
  const tip = geometry.index!.getX(geometry.drawRange.count - 1)
  expect(colors.getX(0)).toBeCloseTo(speedColor(1, undefined, 5).r)
  expect(colors.getX(tip)).toBeCloseTo(speedColor(5, undefined, 5).r)
  expect(colors.getY(tip)).toBeCloseTo(speedColor(5, undefined, 5).g)
  ribbon.plan(start, [start], 6)
  expect(ribbon.mesh.visible).toBeFalse()
})

test('a saved plan keeps its speed samples and drive request when the pilot moves on', () => {
  const g = new Game2024({ traffic: false })
  const waypoint = { x: 4, z: 3, plannedSpeed: 2.5 }
  g.path.push(waypoint)
  g.home.lead.command = { vx: 3, vz: -4 }
  const frame = capture(g, 'speaker', 1, '')
  waypoint.plannedSpeed = 0
  g.home.lead.command = {}
  expect(frame.path.at(-1)?.plannedSpeed).toBe(2.5)
  expect(frame.requestedSpeed).toBe(5)
})

test('action and selected label share a tone and a predicted drop has one countdown', () => {
  const frame = capture(new Game2024({ traffic: false }), 'speaker', 1, '')
  const drop = { x: 2.2, z: 1.44, id: 16, at: frame.time + 0.74 }
  frame.landings = [drop]
  frame.insight.options = [
    { ...drop, label: 'Landing', chosen: true },
    { x: 5, z: 3, label: 'Note 7', chosen: false },
  ]
  for (const [action, tone] of [
    ['Meet incoming pass', 'collect'],
    ['Line up · speaker', 'score'],
    ['Cut off pass', 'defend'],
    ['Release pin', 'recover'],
    ['Return by rail', 'drive'],
  ]) {
    frame.insight.action = action
    const marks = thoughts(frame)
    expect(marks.filter((m) => m.label.startsWith('Landing')).map((m) => m.label)).toEqual([
      'Landing · 0.7 s',
    ])
    expect(marks.find((m) => m.chosen)?.tone).toBe(tone)
    expect(marks.find((m) => m.kind === 'action')?.tone).toBe(tone)
    expect(marks.find((m) => m.kind === 'option')?.tone).toBe('alternative')
  }
  frame.insight.options = []
  frame.landings = []
  expect(thoughts(frame).some((m) => m.label.startsWith('Landing'))).toBeFalse()
})
