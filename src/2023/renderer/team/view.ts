import * as T from 'three'
import { createStage } from '../../../../shared/view/renderer'
import { swerve } from '../../../../shared/physics'
import { ChassisSway } from '../../../../shared/view/sway'
import { carbonRig, finishField, gridDetails, shelfStock } from '../carbon'
import { carbonCloth, robotDetails } from '../model'
import { floorIrradiance } from '../fieldMaterials'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz, FIELD_MAX_X } from '../../fieldLayout'
import { stations } from '../stations'
import { terrainPose } from '../../terrain'
import { createTerrain } from '../terrainModel'
import { gamePiece } from '../gamePiece'
import { grip, RAD, tool } from '../../kinematics'
import { names, reflect, side, type Frame } from '../../team/game'
import { column, type Call } from '../../team/coach'
import { nodeInfo } from '../../match'
import { defaults, target as nodeTarget } from '../../motion'
import { npcTeams } from '../../team/session'
import { ArmFlex } from './armFlex'
import { practiceModels } from './fleet'

export async function teamView(host: HTMLElement) {
  const { scene, controls, camera, renderer, station, render } = createStage(
    host,
    cx,
    cz,
    floorIrradiance,
    {
      near: 0.035,
      far: 160,
      minDistance: 1.5,
      maxDistance: 68,
      maxPolarAngle: Math.PI * 0.49,
      enablePan: true,
      hall: { desk: true },
    },
  )
  // OrbitControls applies drag input synchronously. Damping otherwise
  // advances a leftover turn or pan on every idle network heartbeat.
  controls.enableDamping = false
  // Both loading bays sit in the darker edge of the arena lighting rig.
  // Keep fill local to the shelves, human player chute and approach carpet.
  for (const end of [-1, 1]) {
    const fill = new T.PointLight(0xfff4de, 32, 5.8, 2)
    fill.position.set(cx + end * 6.65, 2.95, cz + 2.65)
    scene.add(fill)
  }
  const terrain = createTerrain(scene)
  const rig = carbonRig(scene)
  const details = robotDetails(rig.base, rig.upper, rig.lower, rig.hand)
  gridDetails(rig.field)
  shelfStock(rig.high)
  await Promise.all([rig.robot, details.deckReady])
  finishField(scene, rig.field, rig.high, rig.low)
  const npcs = practiceModels(scene)
  const original = (
    rig.base.getObjectByName('Carbon bumper') as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>
  ).material
  const joints = [rig.upper, rig.lower, rig.hand, ...details.wheels, ...details.rollers]
  joints.forEach((root, i) => (root.name = 'joint-' + i))
  const bots = names.map((name, i) => {
    const carbon = i ? rig.base.clone() : rig.base
    if (i) scene.add(carbon)
    const bumper = carbon.getObjectByName('Carbon bumper') as T.Mesh<
      T.BufferGeometry,
      T.MeshPhysicalMaterial
    >
    const parts = joints.map((_, j) => carbon.getObjectByName('joint-' + j)!)
    const badge = document.createElement('span')
    badge.className = 'crewTag ' + (i < 3 ? 'blue' : 'red')
    badge.title = name
    host.append(badge)
    const cargo = { cone: gamePiece(scene, 'cone'), cube: gamePiece(scene, 'cube') }
    cargo.cone.userData.compress(1)
    const npc = npcs[i]
    let number = 0
    function identify(team: number) {
      if (team === number) return
      number = team
      badge.textContent = String(team)
      npc.base.visible = team === npcTeams[i].team
      carbon.visible = !npc.base.visible
      if (bumper.material !== original) {
        bumper.material.map?.dispose()
        bumper.material.dispose()
      }
      bumper.material =
        carbon.visible && (team !== 1414 || i >= 3)
          ? carbonCloth(team, i >= 3, original.bumpMap!)
          : original
    }
    return {
      carbon,
      npc,
      parts,
      badge,
      cargo,
      identify,
      sway: new ChassisSway(),
      arm: new ArmFlex(),
    }
  })
  const stock = { cone: gamePiece(scene, 'cone'), cube: gamePiece(scene, 'cube') }
  stock.cube.userData.grip(0, 0)
  stock.cube.visible = stock.cone.visible = false
  const pool: { cone: T.Group[]; cube: T.Group[] } = { cone: [], cube: [] }
  let mode = '',
    index = -1
  let reset = true
  let moved = true
  let lastTime = -1
  let lastPin: string
  const prev = new T.Vector3()
  const tag = new T.Vector3()
  const pickupPin = host.querySelector<HTMLElement>('#pickupPin')
  const pin = host.querySelector<HTMLElement>('#coachPin')
  const resize = () => {
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    reset = true
  }
  new ResizeObserver(resize).observe(host)
  resize()
  controls.addEventListener('change', () => (moved = true))
  return (
    frame: Frame,
    teams: number[],
    view: string,
    follow: number,
    running: boolean,
    call?: Call | null,
    measured = frame,
  ) => {
    const marker = JSON.stringify([teams, call?.id, call?.pending, call?.pickup])
    if (
      !running &&
      lastTime === frame.time &&
      lastPin === marker &&
      !reset &&
      !moved &&
      mode === view &&
      follow === index
    )
      return
    lastTime = running ? -1 : frame.time
    lastPin = marker
    const robot = frame.robots[follow]
    const target = new T.Vector3(robot.x, 0.62, robot.z)
    if (reset || mode !== view || index !== follow) {
      reset = false
      index = follow
      mode = view
      station.pin()
      renderer.clippingPlanes = []
      camera.zoom = 1
      const pinned = view === 'station' || view === 'fixed'
      host.classList.toggle('pinned', pinned)
      if (pinned) {
        const bay = stations.find((s) => s.id === names[index].toLowerCase().replace(' ', '-'))!
        // Keep the surveyed eye position. Look across the home grid toward
        // midfield, with a downward gaze that includes the nearest posts.
        // In portrait, look straight down the lane so the outside bay's
        // starting target stays in the narrow horizontal field of view.
        const z = bay.eye.z * (1 - T.MathUtils.smoothstep(camera.aspect, 0.55, 1.1))
        station.pin({ ...bay, near: 0.15, target: { x: cx, y: -1.1, z } })
        // Cut the driver wall at its physical plane. A tilted near plane
        // slices through both the desk and the nearest cone posts.
        const wall = reflect(FIELD_MAX_X - 0.12, index)
        renderer.clippingPlanes = [
          new T.Plane(new T.Vector3(-side(index), 0, 0), side(index) * wall),
        ]
        // Approximately 108° horizontal, with room for the grid on wide
        // screens and a cap on perspective distortion on narrow screens.
        camera.fov = T.MathUtils.clamp(
          (2 * Math.atan(Math.tan(54 * RAD) / camera.aspect)) / RAD,
          72,
          104,
        )
      } else if (view === 'demo') {
        controls.target.set(cx, 0, cz)
        camera.position.set(cx + 4.2, 7.7, cz + 10.1)
      } else if (view === 'follow') {
        controls.target.copy(target)
        camera.position.copy(target).add(new T.Vector3(5.4 * side(index), 3.9, 0.35))
      } else {
        controls.target.set(cx, 0, cz)
        const d = Math.max(18, 35 / camera.aspect)
        camera.position.set(
          cx,
          view === 'top' ? d : d * 0.7,
          cz + (view === 'top' ? 0.01 : d * 0.75),
        )
      }
      camera.updateProjectionMatrix()
      if (!station.locked) controls.update()
    } else if (view === 'follow') {
      const move = target.clone().sub(prev)
      camera.position.add(move)
      controls.target.add(move)
    }
    if (view === 'station') {
      // Only the sightline moves. Keep the same eye behind the glass
      // even when crossing the charging station or switching direction.
      controls.target.copy(target)
      controls.target.y += terrainPose(robot.x, robot.z, robot.yaw, frame.tilts).height
      camera.lookAt(controls.target)
    }
    prev.copy(target)
    const tilts = frame.tilts ?? [0, 0]
    frame.robots.forEach((b, i) => {
      const { carbon, npc, parts, cargo, identify, sway, arm } = bots[i]
      identify(teams[i])
      const base = carbon.visible ? carbon : npc.base
      const ground = terrainPose(b.x, b.z, b.yaw, frame.tilts)
      if (!frame.tilts) ground.tilts.forEach((angle, j) => (tilts[j] += angle))
      base.position.set(b.x, ground.height, b.z)
      const { pitch, roll } = sway.update(frame.time, b)
      base.rotation.set(ground.roll + roll, -b.yaw, ground.pitch + pitch, 'YZX')
      cargo.cube.visible = b.held === 'cube'
      cargo.cone.visible = b.held === 'cone'
      if (npc.base.visible) {
        const { x, y, roll } = npc.reach(b.q, b.held ?? b.mode)
        if (b.held) {
          const piece = cargo[b.held]
          piece.position
            .set(x, y - grip(b.held), 0)
            .applyQuaternion(base.quaternion)
            .add(base.position)
          piece.quaternion.copy(base.quaternion)
          if (b.held === 'cube') piece.userData.grip(1, roll)
          else piece.rotateZ(roll)
        }
        return
      }
      const flex = arm.update(measured.time, measured.robots[i])
      parts[0].parent!.rotation.set(flex.sway, -flex.twist, 0, 'YXZ')
      for (let j = 0; j < 3; j++) parts[j].rotation.z = flex.q[j] * RAD
      swerve(b, b.yaw).forEach((wheel, j) => {
        if (wheel.speed > 0.01) parts[j + 3].rotation.y = -wheel.angle
      })
      if (b.rollerAngle !== undefined || b.task === 'ground' || b.task === 'shelf')
        for (let j = 7; j < parts.length; j++)
          parts[j].rotation.z =
            (b.rollerAngle === undefined ? frame.time * 20 : -b.rollerAngle) * (j % 2 ? 1 : -1)
      if (b.held) {
        const piece = cargo[b.held]
        const [reach, normal] = tool(b.held)
        parts[2].localToWorld(piece.position.set(reach, normal, 0))
        if (b.held === 'cube') {
          parts[0].parent!.getWorldQuaternion(piece.quaternion)
          piece.translateY(-grip('cube'))
          piece.userData.grip(1, (flex.q[0] + flex.q[1] + flex.q[2]) * RAD)
        } else {
          parts[2].getWorldQuaternion(piece.quaternion)
          piece.rotateZ(Math.PI / 2)
        }
      }
    })
    terrain.update(tilts)
    const count = { cube: 0, cone: 0 }
    for (const p of frame.pieces) {
      const list = pool[p.piece],
        slot = count[p.piece]++
      if (!list[slot]) {
        const obj = stock[p.piece].clone()
        scene.add(obj)
        list.push(obj)
      }
      const obj = list[slot]
      obj.visible = true
      obj.position.set(p.x, p.y, p.z)
      obj.rotation.set(0, -(p.yaw ?? 0), p.piece === 'cone' ? p.roll : 0, 'YXZ')
      if (p.piece === 'cube') {
        if (p.orientation) obj.children[0].quaternion.fromArray(p.orientation)
        else obj.children[0].rotation.set(0, 0, p.roll)
      }
    }
    for (const p of ['cone', 'cube'] as const)
      for (let i = count[p]; i < pool[p].length; i++) pool[p][i].visible = false
    render()
    if (!pin || !pickupPin) return
    const w = host.clientWidth,
      h = host.clientHeight
    let pinX = Infinity,
      pinY = Infinity
    pin.hidden = true
    if (call && !call.pending) {
      const node = nodeTarget({ ...defaults, ...nodeInfo(call.id), piece: call.piece })
      tag.set(reflect(node.x, index), node.y, node.z).project(camera)
      const x = ((1 + tag.x) * w) / 2,
        y = ((1 - tag.y) * h) / 2
      if (Math.abs(tag.z) < 1 && x >= 16 && x <= w - 16 && y >= 44 && y <= h - 4) {
        pinX = x
        pinY = y
        pin.hidden = false
        pin.dataset.piece = call.piece
        pin.textContent = String(column(index, call.id))
        pin.style.left = x + 'px'
        pin.style.top = y + 'px'
      }
    }
    pickupPin.hidden = true
    const pickup = call?.pickup
    if (pickup) {
      const height = pickup.source === 'floor' ? 0.36 : pickup.source === 'single' ? 1.35 : 1.18
      tag.set(pickup.x, height, pickup.z).project(camera)
      const x = ((1 + tag.x) * w) / 2,
        y = ((1 - tag.y) * h) / 2
      const overlap = Math.abs(x - pinX) < 45 && Math.abs(y - pinY) < 40
      if (!overlap && Math.abs(tag.z) < 1 && x > 29 && x < w - 29 && y > 64 && y < h - 5) {
        pickupPin.hidden = false
        pickupPin.dataset.piece = pickup.piece
        pickupPin.textContent = pickup.piece === 'cone' ? 'Cone' : 'Cube'
        pickupPin.style.left = x + 'px'
        pickupPin.style.top = y + 'px'
      }
    }
    bots.forEach(({ badge, carbon, npc }, i) => {
      const base = carbon.visible ? carbon : npc.base
      tag.copy(base.position)
      tag.y += carbon.visible ? 1.52 : 1.08
      tag.project(camera)
      badge.hidden = tag.z > 1 || tag.z < -1 || Math.abs(tag.x) > 1 || Math.abs(tag.y) > 1
      badge.style.left = ((1 + tag.x) * w) / 2 + 'px'
      badge.style.top = ((1 - tag.y) * h) / 2 + 'px'
      badge.classList.toggle('watch', i === index)
    })
    moved = false
  }
}
