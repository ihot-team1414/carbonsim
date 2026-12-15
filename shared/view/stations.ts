import type { PerspectiveCamera, Vector3 } from 'three'
type Point = { x: number; z: number }
export type Station = {
  id: string
  name: string
  eye: Point & { y: number }
  target: Point & { y: number }
  near: number
}
export function driverStations(
  side: 'blue' | 'red',
  wall: number,
  inward: number,
  bays: number[],
  center: Point,
) {
  // Number left to right as seen by the drivers facing the field.
  return [...bays]
    .sort((a, b) => (a - b) * inward)
    .map((z, i) => ({
      id: side + '-' + (i + 1),
      name: 'Driver station ' + (i + 1),
      eye: { x: wall - inward * 0.52, y: 1.65, z },
      target: { ...center, y: 0.45 },
      near: 0.92,
    }))
}
export function stationCamera(
  camera: PerspectiveCamera,
  controls: { enabled: boolean; target: Vector3 },
) {
  const { near, fov } = camera
  let current: Station | undefined
  function pin(station?: Station) {
    if (!station && !current) return
    current = station
    controls.enabled = !station
    camera.near = station?.near ?? near
    camera.fov = station ? 64 : fov
    camera.zoom = 1
    if (station) {
      camera.position.copy(station.eye)
      controls.target.copy(station.target)
      camera.lookAt(controls.target)
    }
    camera.updateProjectionMatrix()
  }
  return {
    pin,
    get locked() {
      return !!current
    },
    zoom(factor: number) {
      camera.zoom = Math.min(2.6, Math.max(0.8, camera.zoom / factor))
      camera.updateProjectionMatrix()
    },
  }
}
