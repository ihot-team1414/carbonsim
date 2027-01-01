import { expect, test } from 'bun:test'
import * as T from 'three'
import { mirrorProjection } from '../src/2023/renderer/reflections'

test('a deck reflection stays registered as the chassis pitches, rolls and yaws', () => {
  const half = 0.368,
    top = 0.001
  const mirror = new T.PerspectiveCamera()
  const world = new T.Matrix4()
  for (const yaw of [0, 1.2, Math.PI])
    for (const pitch of [-0.26, 0, 0.26]) {
      world
        .makeRotationFromEuler(new T.Euler(pitch / 3, -yaw, pitch, 'YZX'))
        .setPosition(1, 0.19, 2)
      const global = (x: number, y: number, z: number) => new T.Vector3(x, y, z).applyMatrix4(world)
      expect(mirrorProjection(mirror, world, global(2.5, 2, -1), half, top)).toBeTrue()
      expect(mirror.position.distanceTo(global(2.5, 2 * top - 2, -1))).toBeLessThan(1e-7)
      for (const x of [-half, 0, half])
        for (const z of [-half, 0.173, half]) {
          const projected = global(x, top, z).project(mirror)
          expect(projected.x).toBeCloseTo(x / half, 7)
          expect(projected.y).toBeCloseTo(z / half, 7)
          expect(projected.z).toBeCloseTo(-1, 7)
          expect(global(x, top - 0.001, z).project(mirror).z).toBeLessThan(-1)
          expect(global(x, top + 0.001, z).project(mirror).z).toBeGreaterThan(-1)
        }
      expect(mirrorProjection(mirror, world, global(1, -0.1, -1), half, top)).toBeFalse()
    }
})
