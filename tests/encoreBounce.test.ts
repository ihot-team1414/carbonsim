import { expect, test } from 'bun:test'
import { drawnPose, extent, floorNote, loose } from '../src/2024/notes'
import { NOTE_HEIGHT, NOTE_RADIUS, WIDTH } from '../src/2024/field'
import { STEP_SECONDS } from '../shared/sim'

test('a missed Note is drawn against the guardrail and settles without a jump', () => {
  let jump = 0
  for (const [vx, vz, start] of [
    [0, 5, 1.3],
    [2.5, 5, 1.3],
    [0.6, 1.2, 0.3],
  ]) {
    const n = floorNote(1, { x: 8.3, z: WIDTH - start })
    Object.assign(n, { state: 'flight', y: 0.65, vx, vz, vy: 0, yaw: Math.PI / 2, pitch: 0.3 })
    let z = drawnPose(n).z,
      solver = n.z
    for (let i = 0; i < 360; i++) {
      loose(n, 'blue', [], STEP_SECONDS)
      const drawn = drawnPose(n)
      expect(Math.abs(drawn.z - z)).toBeLessThan(0.045)
      z = drawn.z
      jump = Math.max(jump, Math.abs(n.z - solver))
      solver = n.z
      if (n.y < 0.45)
        expect(drawn.z + extent({ ...n, pitch: drawn.pitch }, 0, 0, 1)).toBeLessThan(WIDTH + 1e-9)
    }
    expect(n.state).toBe('floor')
    expect(drawnPose(n)).toEqual({ x: n.x, y: n.y, z: n.z, pitch: 0 })
  }
  // The solver itself still moves the last ring clear in a single step.
  expect(jump).toBeGreaterThan(0.1)
})

test('a tilted ring falls flat smoothly with its lower edge on the carpet', () => {
  const n = floorNote(1, { x: 8.3, z: 4 })
  Object.assign(n, { state: 'flight', y: 0.4, vx: 2, pitch: 0.7 })
  let pitch = n.pitch
  for (let i = 0; i < 300; i++) {
    loose(n, 'blue', [], STEP_SECONDS)
    const drawn = drawnPose(n)
    expect(Math.abs(drawn.pitch - pitch)).toBeLessThan(0.08)
    pitch = drawn.pitch
    const drop = (NOTE_RADIUS - NOTE_HEIGHT / 2) * Math.sin(Math.abs(pitch))
    expect(drawn.y - drop).toBeGreaterThanOrEqual(NOTE_HEIGHT / 2 - 1e-9)
  }
  expect(n.tilt).toBeUndefined()
  expect(drawnPose(n).y).toBe(NOTE_HEIGHT / 2)
})
