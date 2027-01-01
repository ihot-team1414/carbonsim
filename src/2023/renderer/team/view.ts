import * as T from 'three'
import { createStage } from '../../../../shared/view/renderer'
import { swerve } from '../../../../shared/physics'
import { ChassisSway } from '../../../../shared/view/sway'
import { carbonRig, finishField, gridDetails, shelfStock } from '../carbon'
import { carbonCloth, robotDetails } from '../model'
import { photos } from '../photos'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz, FIELD_MAX_X, GRID } from '../../fieldLayout'
import { stations } from '../stations'
import { terrainPose } from '../../terrain'
import { createTerrain } from '../terrainModel'
import { gamePiece } from '../gamePiece'
import { grip, RAD, tool } from '../../kinematics'
import { names, reflect, side, type Frame } from '../../team/game'
import { column, type Call } from '../../team/coach'
import { nodeTop } from '../../team/grid'
import { npcTeams } from '../../team/session'
import { ArmFlex } from './armFlex'
import { practiceModels } from './fleet'
import { Handoff, type Spot } from './handoff'
import { carried, leanOf, linksOf, MatchPieces } from './pieces'
import { robots as designs } from '../../robots'

export async function teamView(host: HTMLElement) {
  const { scene, controls, camera, renderer, station, render, refine, ready, prepare } =
    createStage(host, cx, cz, {
      near: 0.035,
      far: 160,
      minDistance: 1.5,
      maxDistance: 68,
      maxPolarAngle: Math.PI * 0.49,
      enablePan: true,
      hall: { photos },
    })
  // OrbitControls applies drag input synchronously. Damping otherwise
  // advances a leftover turn or pan on every idle network heartbeat.
  controls.enableDamping = false
  const terrain = createTerrain(scene)
  const rig = carbonRig(scene)
  const details = robotDetails(rig.base, rig.upper, rig.lower, rig.hand)
  gridDetails(rig.field)
  // Old recordings do not say what lay on the trays. Newer ones do.
  const oldStock = Object.values(shelfStock(rig.high))
  oldStock.forEach((piece) => (piece.visible = false))
  await Promise.all([rig.robot, details.deckReady, ready])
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
    let drawn = ''
    function identify(team: number, design: string) {
      if (team === number && design === drawn) return
      number = team
      drawn = design
      badge.textContent = String(team)
      // The match says which robot plays. Old recordings only have the number.
      npc.base.visible = design ? design !== 'carbon' : !!designs[team] || team === npcTeams[i].team
      carbon.visible = !npc.base.visible
      if (npc.base.visible) npc.name(team)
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
      handoff: new Handoff(),
      /** Fetch the CAD once there is a frame on screen to improve. */
      load() {
        const alliance = i < 3 ? 'blue' : 'red'
        if (npc.base.visible) npc.cad.show(designs[drawn || number], { team: number, alliance })
      },
    }
  })
  const stock = { cone: gamePiece(scene, 'cone'), cube: gamePiece(scene, 'cube') }
  stock.cube.userData.grip(0, 0)
  stock.cube.visible = stock.cone.visible = false
  const pool: { cone: T.Group[]; cube: T.Group[] } = { cone: [], cube: [] }
  const matchPieces = new MatchPieces(scene)
  let mode = '',
    index = -1
  let reset = true
  let moved = true
  let lastTime = -1
  let lastPin: string
  let drawn = false
  let before: Spot[] = []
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
  await prepare()
  const draw = (
    frame: Frame,
    teams: number[],
    view: string,
    follow: number,
    running: boolean,
    call?: Call | null,
    measured = frame,
  ) => {
    const marker = JSON.stringify([teams, call?.id, call?.pending, call?.pickup])
    // Ask here, since a paused lobby never gets past the shortcut below.
    if (drawn) for (const { load } of bots) load()
    const loading = bots.some(({ npc }) => npc.cad.arriving)
    if (
      !running &&
      !loading &&
      lastTime === frame.time &&
      lastPin === marker &&
      !reset &&
      !moved &&
      mode === view &&
      follow === index
    ) {
      refine()
      return
    }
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
      } else if (view !== 'free') {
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
      controls.target.y += leanOf(robot, frame.tilts).height
      camera.lookAt(controls.target)
    }
    prev.copy(target)
    const tilts = frame.tilts ?? [0, 0]
    const shifts = new Map<number, T.Vector3>()
    frame.robots.forEach((b, i) => {
      const { carbon, npc, parts, cargo, identify, sway, arm, handoff } = bots[i]
      identify(teams[i], b.design)
      const base = carbon.visible ? carbon : npc.base
      const ground = leanOf(b, frame.tilts)
      if (!frame.tilts)
        terrainPose(b.x, b.z, b.yaw).tilts.forEach((angle, j) => (tilts[j] += angle))
      base.position.set(b.x, ground.height, b.z)
      // Only an old recording needs a guess at how the chassis leaned.
      const { pitch, roll } = b.y === undefined ? sway.update(frame.time, b) : { pitch: 0, roll: 0 }
      base.rotation.set(ground.roll + roll, -b.yaw, ground.pitch + pitch, 'YZX')
      // Pieces have poses of their own now. Only an old recording puts one in
      // the hand by name.
      cargo.cube.visible = !!frame.old && b.held === 'cube'
      cargo.cone.visible = !!frame.old && b.held === 'cone'
      if (npc.base.visible) {
        const at = npc.show(b, frame.time)
        const piece = frame.old && b.held ? cargo[b.held] : undefined
        if (at && piece) {
          piece.quaternion.copy(base.quaternion).multiply(at.rotation)
          piece.position.copy(at.position)
          // A cube model stands on its base but is held by its middle.
          if (b.held === 'cube') {
            if (at.roll === undefined)
              piece.position.sub(tag.set(0, grip('cube'), 0).applyQuaternion(at.rotation))
            piece.userData.grip(at.roll === undefined ? 0 : 1, at.roll ?? 0)
          }
          piece.position.applyQuaternion(base.quaternion).add(base.position)
        }
        if (npc.cad.model && frame.old) {
          const shift = handoff.update(
            b.held,
            piece ? piece.position : undefined,
            frame.old,
            before,
            frame.time,
          )
          if (shift?.index !== undefined) shifts.set(shift.index, shift.offset)
          else if (shift && piece) piece.position.add(shift.offset)
        }
        return
      }
      const flex = arm.update(measured.time, measured.robots[i])
      parts[0].parent!.rotation.set(flex.sway, -flex.twist, 0, 'YXZ')
      for (let j = 0; j < 3; j++) parts[j].rotation.z = flex.q[j] * RAD
      swerve(b, b.yaw).forEach((wheel, j) => {
        if (wheel.speed > 0.01) parts[j + 3].rotation.y = -wheel.angle
      })
      if (!frame.old) {
        for (let j = 7; j < parts.length; j++)
          parts[j].rotation.z = -(b.rollerAngle ?? 0) * (j % 2 ? 1 : -1)
      } else if (b.rollerAngle !== undefined || b.task === 'ground' || b.task === 'shelf')
        for (let j = 7; j < parts.length; j++)
          parts[j].rotation.z =
            (b.rollerAngle === undefined ? frame.time * 20 : -b.rollerAngle) * (j % 2 ? 1 : -1)
      if (frame.old && b.held) {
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
    for (const piece of oldStock) if (piece.visible !== !!frame.old) piece.visible = !!frame.old
    if (frame.old) matchPieces.hide()
    else {
      const links = measured.robots.map((b) => linksOf(b, measured.tilts))
      matchPieces.show(frame, links, (i) => {
        const { carbon, npc, parts } = bots[i]
        // Follow the hand as drawn, with its lean, flex and prediction.
        const link = carbon.visible ? parts[2] : npc.base
        link.updateWorldMatrix(true, false)
        return carried(links[i].links[carbon.visible ? 'wrist' : 'base'], link.matrixWorld)
      })
    }
    for (const [i, p] of (frame.old ?? []).entries()) {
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
      const shift = shifts.get(i)
      if (shift) obj.position.add(shift)
      obj.rotation.set(0, -(p.yaw ?? 0), p.piece === 'cone' ? p.roll : 0, 'YXZ')
      if (p.piece === 'cube') {
        if (p.orientation) obj.children[0].quaternion.fromArray(p.orientation)
        else obj.children[0].rotation.set(0, 0, p.roll)
      }
    }
    for (const p of ['cone', 'cube'] as const)
      for (let i = count[p]; i < pool[p].length; i++) pool[p][i].visible = false
    before = (frame.old ?? []).map(({ piece, x, y, z }) => ({ piece, x, y, z }))
    render()
    drawn = true
    if (!pin || !pickupPin) return
    const w = host.clientWidth,
      h = host.clientHeight
    let pinX = Infinity,
      pinY = Infinity
    pin.hidden = true
    if (call && !call.pending) {
      const node = nodeTop(call.id)
      tag.set(reflect(GRID + node.depth, index), node.y, node.z).project(camera)
      const x = ((1 + tag.x) * w) / 2,
        y = ((1 - tag.y) * h) / 2
      if (Math.abs(tag.z) < 1 && x >= 16 && x <= w - 16 && y >= 44 && y <= h - 4) {
        pinX = x
        pinY = y
        pin.hidden = false
        pin.dataset.piece = call.piece
        pin.firstElementChild!.textContent = String(column(index, call.id))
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
        pickupPin.style.left = x + 'px'
        pickupPin.style.top = y + 'px'
      }
    }
    bots.forEach(({ badge, carbon, npc }, i) => {
      const base = carbon.visible ? carbon : npc.base
      tag.copy(base.position)
      tag.y += carbon.visible ? 1.52 : npc.cad.model ? npc.cad.height : 1.08
      tag.project(camera)
      badge.hidden = tag.z > 1 || tag.z < -1 || Math.abs(tag.x) > 1 || Math.abs(tag.y) > 1
      badge.style.left = ((1 + tag.x) * w) / 2 + 'px'
      badge.style.top = ((1 - tag.y) * h) / 2 + 'px'
      badge.classList.toggle('watch', i === index)
    })
    moved = false
  }
  /** Put the camera anywhere, with `free` as the view. For close-up captures. */
  draw.look = (from: readonly number[], at: readonly number[], fov = 34) => {
    camera.position.set(from[0], from[1], from[2])
    controls.target.set(at[0], at[1], at[2])
    camera.fov = fov
    camera.updateProjectionMatrix()
    controls.update()
    moved = true
  }
  return draw
}
