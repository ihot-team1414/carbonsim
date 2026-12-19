import { test, expect } from 'bun:test'
import { PerspectiveCamera, Vector3 } from 'three'
import { stationCamera } from '../shared/view/stations'
import { stations as charged } from '../src/2023/renderer/stations'
import { stations as crescendo } from '../src/2024/renderer/stations'
import { FIELD_MAX_X, FIELD_MIN_X, FIELD_MIN_Z, FIELD_MAX_Z } from '../src/2023/fieldLayout'
import { LENGTH, WIDTH, SOURCES, sign } from '../src/2024/field'
import { cycleTimes, clockText } from '../shared/ui'
for (const { name, stations, count, bounds } of [
  {
    name: 'Charged Up',
    stations: charged,
    count: 12,
    bounds: [FIELD_MIN_X, FIELD_MAX_X, FIELD_MIN_Z, FIELD_MAX_Z],
  },
  { name: 'Crescendo', stations: crescendo, count: 10, bounds: [0, LENGTH, 0, WIDTH] },
]) {
  test(name + ' station cameras point into play and release their projection', () => {
    const camera = new PerspectiveCamera(32, 1.5, 0.03, 150)
    const controls = { enabled: true, target: new Vector3() }
    const rig = stationCamera(camera, controls)
    expect(new Set(stations.map((s) => s.id)).size).toBe(count)
    expect(stations.filter((s) => /-[123]$/.test(s.id))).toHaveLength(6)
    const [minX, maxX, minZ, maxZ] = bounds
    for (const s of stations) {
      rig.pin(s)
      expect(controls.enabled).toBeFalse()
      expect(camera.position.y).toBeGreaterThan(1.5)
      expect(camera.position.y).toBeLessThan(1.8)
      if (s.id.endsWith('-source')) {
        const side = s.id.startsWith('blue') ? 'blue' : 'red'
        const { a, b } = SOURCES[side]
        // The Source cuts diagonally across the nominal rectangular corner.
        const outward =
          sign(side) * (s.eye.x - a.x) * (b.z - a.z) + Math.abs(b.x - a.x) * (s.eye.z - a.z)
        expect(outward / Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(0.55)
      } else
        expect(
          camera.position.x < minX ||
            camera.position.x > maxX ||
            camera.position.z < minZ ||
            camera.position.z > maxZ,
        ).toBeTrue()
      expect(controls.target.x).toBeGreaterThan(minX)
      expect(controls.target.x).toBeLessThan(maxX)
      expect(controls.target.z).toBeGreaterThan(minZ)
      expect(controls.target.z).toBeLessThan(maxZ)
      camera.updateMatrixWorld()
      const p = controls.target.clone().project(camera)
      expect(Math.abs(p.z)).toBeLessThan(1)
      expect(Math.hypot(p.x, p.y)).toBeCloseTo(0)
      rig.zoom(0.8)
      expect(camera.position.equals(new Vector3().copy(s.eye))).toBeTrue()
    }
    rig.pin()
    expect(camera.fov).toBe(32)
    expect(camera.near).toBe(0.03)
    expect(camera.zoom).toBe(1)
    expect(controls.enabled).toBeTrue()
  })
}
test('scoreboard times exclude partial first cycles', () => {
  expect(cycleTimes([3]).average).toBeUndefined()
  expect(cycleTimes([3, 9, 17])).toEqual({ average: 7, last: 8 })
  expect(clockText(60.01)).toBe('1:01')
  expect(clockText(-1)).toBe('0:00')
})
