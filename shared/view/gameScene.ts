import * as T from 'three'
import type { Alliance, GameFrame, GameMatch, Season } from '../game'
import { matchRobot } from './gameRobot'
import { createFrcMaterials } from './frcMaterials'
import { gameBatches } from './gameBatches'
import { gameFieldModel } from './gameField'
import { fieldCarpet, gamePhotos } from './gameHall'
import { ground } from './ground'
import { photosReady } from './photo'
import { createStage } from './renderer'
import { staticShadows } from './shadows'

export type GameCamera = 'Field' | 'Follow' | 'Overhead' | 'Close'
type View = GameCamera | 'Menu'

function guides() {
  const ringMaterial = new T.MeshBasicMaterial({
    color: 0x86eaff,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    toneMapped: false,
  })
  const player = new T.Group()
  const ring = new T.Mesh(new T.RingGeometry(0.69, 0.719, 96).rotateX(-Math.PI / 2), ringMaterial)
  const arrow = new T.Mesh(new T.CircleGeometry(0.115, 3).rotateX(-Math.PI / 2), ringMaterial)
  arrow.position.x = 0.845
  player.add(ring, arrow)
  const marker = new T.Mesh(
    new T.RingGeometry(0.17, 0.197, 48),
    new T.MeshBasicMaterial({
      color: 0xffed84,
      transparent: true,
      opacity: 0.89,
      depthWrite: false,
      depthTest: false,
      side: T.DoubleSide,
      toneMapped: false,
    }),
  )
  marker.renderOrder = 8
  return { player, marker }
}

/** A single camera, arena and set of GPU resources for the lifetime of this
 * season page. Replay and new matches only change the poses on that stage. */
export async function gameScene(
  host: HTMLElement,
  season: Season,
  initial: GameMatch,
  first: GameFrame,
  view: View,
  manual: boolean,
) {
  const [left, right, top, bottom] = season.field.walls.bounds
  const cx = (left + right) / 2,
    cz = (top + bottom) / 2
  const stage = createStage(host, cx, cz, {
    near: 0.025,
    far: 160,
    minDistance: 0.6,
    maxDistance: 70,
    maxPolarAngle: Math.PI * 0.492,
    enablePan: true,
    dampingFactor: 0.14,
    hall: { photos: gamePhotos, blueAtLeft: season.blueAtLeft ?? true },
  })
  const { camera, controls, scene, renderer } = stage
  const carpet = fieldCarpet(season.field)
  ground.groundLight.value = carpet.light
  ground.groundWear.value = carpet.wear
  const paint = createFrcMaterials()
  const windowAt = new T.Vector4(0, 0, 0, 0)
  const field = gameFieldModel(season.field, paint, windowAt)
  const pieces = gameBatches(season.pieces, paint)
  const { player, marker } = guides()
  scene.add(field.root, pieces.root, player, marker)
  staticShadows(scene, field.fixed)
  let previous = 0,
    changed = true,
    frame = first
  const redraw = () => {
    changed = true
  }
  const models: { spec: Season['robot']; side: Alliance; model: ReturnType<typeof matchRobot> }[] =
    []
  function roster(match: GameMatch) {
    // Rematches normally change only poses and seed. Retain the shared
    // geometry, bumper textures and skinned meshes for unchanged seats.
    const { robots } = match.simulation.world
    for (const { spec, id } of robots) {
      const side = match.sides[id]
      const old = models[id]
      if (old?.spec === spec && old.side === side) continue
      const model = matchRobot(spec, paint, side, (spec.team || season.year) + id, redraw)
      old?.model.dispose()
      models[id] = { spec, side, model }
      scene.add(model.root)
    }
    while (models.length > robots.length) models.pop()!.model.dispose()
  }
  roster(initial)
  const focus = new T.Vector3(),
    delta = new T.Vector3()
  controls.addEventListener('change', redraw)
  function follow() {
    const { x, z, y = 0 } = frame.robots[0].chassis
    return focus.set(x, y + (view === 'Close' ? 0.57 : 0.35), z)
  }
  function aim() {
    camera.clearViewOffset()
    camera.fov = 38
    const ratio = camera.aspect
    const portrait = ratio < 0.88
    controls.enablePan = view === 'Field' || view === 'Overhead'
    controls.enabled = view !== 'Menu'
    controls.target.set(cx, 0.32, cz)
    if (view === 'Field' || view === 'Overhead') {
      const depth = portrait ? right - left : bottom - top,
        width = portrait ? bottom - top : right - left
      const distance =
        Math.max(depth * (portrait ? 0.82 : 0.83), (width * 0.6) / ratio) /
        Math.tan((camera.fov * Math.PI) / 360)
      const back = view === 'Overhead' ? 0.001 : 0.63
      camera.position
        .set(portrait ? -back : 0, view === 'Overhead' ? 1 : 0.78, portrait ? 0 : back)
        .normalize()
        .multiplyScalar(distance)
        .add(controls.target)
    } else {
      controls.target.copy(follow())
      if (view === 'Menu') {
        camera.fov = 33
        const { x, z, y = 0 } = frame.robots[0].chassis
        const nearWall = x - left < 2
        // A real starting robot with its preload, lit by the same lamps as
        // gameplay. Keep room for the title without rotating the robot.
        controls.target.set(x, y + 0.54, z)
        const offset = nearWall ? new T.Vector3(2.3, 1, -2.15) : new T.Vector3(-1.9, 1.2, 2.35)
        camera.position
          .copy(controls.target)
          .addScaledVector(offset, portrait ? Math.max(1, 0.83 / ratio) : 1)
        const w = host.clientWidth,
          h = host.clientHeight
        camera.setViewOffset(w, h, portrait ? 0 : -0.194 * w, portrait ? 0.175 * h : 0, w, h)
      } else {
        const zoom = portrait ? Math.min(1.65, 0.92 / ratio) : 1
        const offset =
          view === 'Follow' ? new T.Vector3(-1.1, 5.75, 3.9) : new T.Vector3(1.7, 1.15, 2.3)
        camera.position.copy(controls.target).addScaledVector(offset, zoom)
      }
    }
    camera.updateProjectionMatrix()
    controls.update()
    changed = true
  }
  function resize() {
    const w = Math.max(1, host.clientWidth),
      h = Math.max(1, host.clientHeight)
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    aim()
  }
  function show(next: GameFrame, nextView: View, driving: boolean, seek = false) {
    frame = next
    field.update(frame.score)
    pieces.show(frame.pieces)
    for (const state of frame.robots)
      models[state.id].model.pose(state, seek ? 0 : frame.time - previous)
    previous = frame.time
    const { x, z, y = 0, yaw } = frame.robots[0].chassis
    windowAt.set(x, y + 0.42, z, nextView === 'Close' ? 1.22 : nextView === 'Follow' ? 1.02 : 0)
    player.visible = driving && nextView !== 'Menu'
    player.position.set(x, y + 0.024, z)
    player.rotation.y = -yaw
    const target = frame.score.target
    marker.visible = player.visible && !!target
    if (target) marker.position.set(...target)
    if (nextView !== view) {
      view = nextView
      aim()
    } else if (view === 'Follow' || view === 'Close') {
      delta.subVectors(follow(), controls.target)
      camera.position.add(delta)
      controls.target.add(delta)
    }
    changed = true
  }
  function draw() {
    controls.update()
    if (!changed) {
      stage.refine()
      return
    }
    changed = false
    marker.quaternion.copy(camera.quaternion)
    stage.render()
  }
  /** The projected forward direction is computed from the actual orbit.
   * A fixed top-down view still has a defined azimuth. */
  function heading() {
    return Math.atan2(controls.target.z - camera.position.z, controls.target.x - camera.position.x)
  }
  resize()
  new ResizeObserver(resize).observe(host)
  show(first, view, manual, true)
  await Promise.all([stage.ready, photosReady(), ...models.map((seat) => seat.model.ready)])
  await stage.prepare()
  draw()
  return { draw, show, heading, aim, roster }
}
