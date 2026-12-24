// The 2023 field with one packed robot on it. Driven by preview.mjs.
import * as T from 'three'
import { createStage } from '../../shared/view/renderer'
import { robots } from '../../src/2023/robots'
import { FIELD_CENTER_X, FIELD_CENTER_Z } from '../../src/2023/fieldLayout'
import { carbonRig, finishField, gridDetails, shelfStock } from '../../src/2023/renderer/carbon'
import { photos } from '../../src/2023/renderer/photos'
import { gamePiece } from '../../src/2023/renderer/gamePiece'
import { robotDetails } from '../../src/2023/renderer/model'
import { CadRobot, seat } from '../../src/2023/renderer/team/cad'
import { CONE_Z, CUBE_Z, HIGH_X, STEP } from '../../src/2023/motion'
import { groundReach, stops } from '../../src/2023/robots/reach'
import { shelfReach } from '../../src/2023/team/alignment'

export type Shot = {
  robot: string
  pose: string | number[]
  piece?: 'cone' | 'cube'
  /** Chassis in world metres. */
  x: number
  z: number
  yaw?: number
  /** Camera and target relative to the chassis, in its own frame. */
  eye: [number, number, number]
  look: [number, number, number]
  fov?: number
  team?: number
  alliance?: 'red' | 'blue'
  /** Draw a loose piece at this world pose. */
  loose?: { piece: 'cone' | 'cube'; at: [number, number, number]; roll?: number }
}
declare global {
  interface Window {
    ready: Promise<void>
    shoot: (shot: Shot) => Promise<{ triangles: number; calls: number }>
    teams: string[]
    poses: (id: string) => string[]
    /** Put a robot where a named pose belongs and photograph it from the side. */
    stage: (id: string, pose: string) => Promise<{ triangles: number; calls: number }>
  }
}

const host = document.getElementById('host')!
const { scene, camera, controls, renderer, render, ready } = createStage(
  host,
  FIELD_CENTER_X,
  FIELD_CENTER_Z,
  {
    near: 0.03,
    far: 160,
    minDistance: 0.1,
    maxDistance: 100,
    maxPolarAngle: Math.PI,
    enablePan: true,
    hall: { photos },
  },
)
const rig = carbonRig(scene)
robotDetails(rig.base, rig.upper, rig.lower, rig.hand)
gridDetails(rig.field)
shelfStock(rig.high)
const pieces = { cone: gamePiece(scene, 'cone'), cube: gamePiece(scene, 'cube') }
const loose = { cone: gamePiece(scene, 'cone'), cube: gamePiece(scene, 'cube') }
const shown = new Map<string, CadRobot>()
renderer.setPixelRatio(1)
renderer.setSize(innerWidth, innerHeight)
camera.aspect = innerWidth / innerHeight

window.ready = Promise.all([rig.robot, ready]).then(() => {
  rig.base.visible = false
  finishField(scene, rig.field, rig.high, rig.low)
})
window.shoot = async (shot) => {
  await window.ready
  const spec = robots[shot.robot]
  let robot = shown.get(shot.robot)
  if (!robot) {
    const base = new T.Group()
    scene.add(base)
    shown.set(shot.robot, (robot = new CadRobot(base, [])))
  }
  robot.show(spec, { team: shot.team ?? spec.team, alliance: shot.alliance ?? 'blue' })
  for (let wait = 0; !robot.model; wait++) {
    if (wait > 600) throw new Error(`${shot.robot} did not load`)
    await new Promise((done) => setTimeout(done, 30))
  }
  for (const other of shown.values()) other.base.visible = other === robot
  const { base, model } = robot
  base.position.set(shot.x, 0, shot.z)
  base.rotation.y = -(shot.yaw ?? 0)
  base.updateMatrixWorld()
  const q = typeof shot.pose === 'string' ? spec.poses[shot.pose] : shot.pose
  if (!q) throw new Error(`${shot.robot} has no pose ${shot.pose}`)
  const links = model.pose(q)
  // Drawn as it would stand for this pose, around the spot the season uses.
  const name = typeof shot.pose === 'string' ? shot.pose : ''
  model.group.rotation.y = spec.rear?.includes(name) ? Math.PI : 0
  model.group.position.x = -(spec.standoff?.[name] ?? 0)
  for (const kind of ['cone', 'cube'] as const) {
    const at = shot.piece === kind ? seat(spec, links, kind) : undefined
    const piece = pieces[kind]
    piece.visible = !!at
    if (at) {
      at.position.applyQuaternion(model.group.quaternion).add(model.group.position)
      at.rotation.premultiply(model.group.quaternion)
      piece.quaternion.copy(base.quaternion).multiply(at.rotation)
      piece.position.copy(at.position)
      if (kind === 'cube')
        piece.position.sub(new T.Vector3(0, 0.121, 0).applyQuaternion(at.rotation))
      piece.position.applyQuaternion(base.quaternion).add(base.position)
    }
    const other = loose[kind]
    other.visible = shot.loose?.piece === kind
    if (shot.loose) {
      other.position.set(...shot.loose.at)
      other.rotation.set(0, 0, shot.loose.roll ?? 0)
    }
  }
  const world = (v: readonly number[]) =>
    new T.Vector3(...(v as [number, number, number])).applyMatrix4(base.matrixWorld)
  camera.fov = shot.fov ?? 34
  camera.position.copy(world(shot.eye))
  controls.target.copy(world(shot.look))
  camera.lookAt(controls.target)
  camera.updateProjectionMatrix()
  renderer.info.autoReset = false
  // The second frame has compiled programs and settled detail levels.
  for (let i = 0; i < 2; i++) {
    renderer.info.reset()
    render()
    await new Promise((done) => requestAnimationFrame(done))
  }
  render()
  return { triangles: renderer.info.render.triangles, calls: renderer.info.render.calls }
}

window.teams = Object.keys(robots)
window.poses = (id) => Object.keys(robots[id].poses)
window.stage = (id, pose) => {
  const [task, piece] = pose.split(':') as [string, 'cone' | 'cube' | undefined]
  const alliance = Object.keys(robots).indexOf(id) % 2 ? 'red' : 'blue'
  const common = { robot: id, pose, piece, alliance } as const
  const open = { ...common, x: -3, z: 1.2 }
  if (task === 'stow') return window.shoot({ ...open, eye: [1.9, 1.1, 2.1], look: [0, 0.5, 0] })
  if (task === 'ground') {
    return window.shoot({
      ...open,
      eye: [1.3, 1.0, 2.5],
      look: [0.35, 0.35, 0],
      // Its twin stands beside it on the carpet, for scale.
      loose: { piece: piece!, at: [open.x + groundReach, 0, open.z - 0.8] },
    })
  }
  if (task === 'shelf')
    return window.shoot({
      ...common,
      x: HIGH_X - 0.133 + shelfReach,
      z: piece === 'cone' ? CONE_Z : CUBE_Z,
      yaw: Math.PI,
      eye: [-0.7, 1.5, 2.9],
      look: [0.35, 0.75, 0],
    })
  if (task === 'single')
    return window.shoot({
      ...common,
      x: stops.chute.x,
      z: stops.chute.z,
      yaw: Math.PI / 2,
      eye: [-0.6, 1.4, -2.9],
      look: [0.35, 0.65, 0],
    })
  return window.shoot({
    ...common,
    x: stops.grid,
    z: piece === 'cube' ? 0 : STEP,
    eye: [-0.5, 1.7, -3.1],
    look: [0.55, 0.75, 0],
  })
}
