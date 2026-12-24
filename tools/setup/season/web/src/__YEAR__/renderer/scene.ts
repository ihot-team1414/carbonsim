// The stage, the cameras and the planned path. Reads the game and never changes it.
import * as T from 'three'
import { createStage } from '../../../shared/view'
import { fitViewport } from '../../../shared/view/camera'
import { staticShadows } from '../../../shared/view/shadows'
import { driverStations, type Station } from '../../../shared/view/stations'
import { DriveRibbon } from '../../../shared/view/trails'
import { limits } from '../drivetrain'
import { field, sides } from '../field'
import type { Game__YEAR__ } from '../game'
import { createArena, createPieces, createRobots, floorIrradiance } from './arena'

export const views = ['Follow', 'Field', 'Overhead', 'Chase', 'Orbit'] as const
export type View = (typeof views)[number]
const center = { x: field.length / 2, z: field.width / 2 }
export const stations: Station[] = sides.flatMap((side) =>
  driverStations(
    side,
    side === 'blue' ? 0 : field.length,
    side === 'blue' ? 1 : -1,
    [1, 3, 5].map((n) => (n * field.width) / 6),
    center,
  ),
)

export function createScene(host: HTMLElement) {
  const { scene, camera, renderer, controls, station, render } = createStage(
    host,
    center.x,
    center.z,
    floorIrradiance,
    {
      near: 0.03,
      far: 350,
      minDistance: 0.6,
      maxDistance: 60,
      maxPolarAngle: Math.PI * 0.49,
      enablePan: false,
      hall: { blueAtLeft: true },
    },
  )
  staticShadows(scene, createArena(scene))
  const showPieces = createPieces(scene),
    showRobots = createRobots(scene)
  const ribbon = new DriveRibbon(scene, limits.maxSpeed)

  let view: View = 'Follow',
    aspect = 1,
    zoom = 1,
    snap = true,
    dirty = true,
    shown = -1
  const target = new T.Vector3(),
    offset = new T.Vector3(),
    now = new T.Vector3()
  fitViewport(host, renderer, camera, (a) => {
    aspect = a
    dirty = snap = true
  })
  controls.addEventListener('change', () => (dirty = true))

  function frame(game: Game__YEAR__, seconds: number) {
    const { x, z, yaw } = game.robots[0].body
    const portrait = Math.max(1, 1.24 / aspect)
    target.set(x, 0.4, z)
    if (view === 'Field' || view === 'Overhead') {
      // Back off until the whole field fits, in either direction.
      const half = Math.max(0.6 * field.width, (0.53 * field.length) / aspect)
      const far = half / Math.tan((camera.fov * Math.PI) / 360) + 2
      target.set(center.x, 0, center.z)
      if (view === 'Field') offset.set(0, 0.74 * far, 0.67 * far)
      else offset.set(0, far, 0.001)
    } else if (view === 'Chase')
      offset.set(-3.6 * Math.cos(yaw), 2, -3.6 * Math.sin(yaw)).multiplyScalar(portrait)
    // Follow looks down from the side of 1414's drivers, over their wall.
    else offset.set(game.side === 'blue' ? -4 : 4, 6, 1.6).multiplyScalar(portrait)
    offset.multiplyScalar(zoom)
    const ease = snap ? 1 : 1 - Math.exp(-seconds * 5)
    now.copy(camera.position).sub(controls.target)
    if (ease < 1 && now.distanceToSquared(offset) < 1e-6 && controls.target.equals(target)) return
    controls.target.copy(target)
    camera.position.copy(now.lerp(offset, ease).add(target))
    dirty = true
  }

  return {
    controls,
    /** Returns whether anything was drawn. A paused scene costs nothing. */
    draw(game: Game__YEAR__, seconds: number) {
      if (game.time !== shown || snap) {
        shown = game.time
        dirty = true
        showPieces(game)
        showRobots(game)
        const { body } = game.robots[0]
        const { path } = game.pilots[0]
        const plan = game.mode === 'auto' && game.phase !== 'done' && path.length > 0
        ribbon.show(plan)
        if (plan) {
          const speed = Math.hypot(body.vx, body.vz)
          ribbon.plan({ ...body, speed }, path, limits.acceleration, limits.maxSpeed)
        }
      }
      if (!station.locked) {
        if (view !== 'Orbit') frame(game, seconds)
        controls.update()
      }
      snap = false
      if (!dirty) return false
      dirty = false
      camera.updateMatrixWorld()
      render()
      return true
    },
    setView(next: View) {
      station.pin()
      view = next
      zoom = 1
      snap = true
    },
    pin(where: Station) {
      station.pin(where)
      dirty = true
    },
    zoom(factor: number) {
      if (station.locked) station.zoom(factor)
      else if (view === 'Orbit')
        camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target)
      else zoom = T.MathUtils.clamp(zoom * factor, 0.4, 2.2)
      dirty = true
    },
    /** Which way "forward" is for a driver looking at this view. */
    forward() {
      return controls.target.clone().sub(camera.position).setY(0).normalize()
    },
  }
}
