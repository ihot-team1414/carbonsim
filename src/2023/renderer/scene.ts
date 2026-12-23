import { colors } from './colors'
export { colors } from './colors'
import { fitViewport, orientAxes } from '../../../shared/view/camera'
import { createStage } from '../../../shared/view/renderer'
import { Compliance } from '../compliance'
import { roadInput } from '../roadInput'
import { FieldTour } from './camera'
import { cameraSpeed, ThrowCamera } from './replayView'
import { trafficModel } from './trafficModel'
import { zebraTeams } from '../zebra'
import type { Robot } from '../avoidance'
import type { AllyState } from '../alliance'
import { createReflections } from './reflections'
import type { Placement } from '../match'
import { Trails } from './trails'
import { Predictions } from './predictions'
import type { Estimate } from '../perception'
import type { Driver } from '../drive'
import { missedFeed } from './replayView'
import { carried as movedWith, MatchPieces } from './team/pieces'
import type { FieldView } from '../pieceView'
import { carbon } from '../pieceField'
import { gamePiece } from './gamePiece'
import { grip, HAND, type Config, LOW_X, target, BUMPER, STEP, matches } from '../motion'
import * as T from 'three'
import type { Station } from '../../../shared/view/stations'
import { photos } from './photos'
import { bindRayLighting } from './rayLighting'
import { createTerrain } from './terrainModel'
import { terrainPose } from '../terrain'
import { FIELD_CENTER_X, FIELD_CENTER_Z, FIELD_MIN_Z } from '../fieldLayout'

import { H, GRID, RAD, fk, clamp, type Pose, type Plan } from '../motion'
const V = T.Vector3
import { group, mesh, box, shadow, robotDetails } from './model'
import { carbonRig, gridDetails, finishField } from './carbon'
/** The robot while somebody drives it, with whatever its hand holds. */
export type LiveSample = ReturnType<Driver['sample']> &
  Pick<ReturnType<Plan['sample']>, 'cargo' | 'roll' | 'cargoYaw' | 'rollerAngle' | 'insertion'>
export type View = 'Perspective' | 'Side' | 'Top' | 'Front' | 'Intake' | 'Grid'
export async function createScene(host: HTMLElement, runSeed = 0) {
  const flex = new Compliance(runSeed)
  let roadGain = 0
  const {
    scene,
    camera,
    renderer,
    lights,
    controls: control,
    station,
    render,
    refine,
    ready,
    prepare,
  } = createStage(host, FIELD_CENTER_X, FIELD_CENTER_Z, {
    near: 0.03,
    far: 150,
    dampingFactor: 0.13,
    minDistance: 0.63,
    maxDistance: 106,
    maxPolarAngle: Math.PI * 0.495,
    enablePan: true,
    hall: { photos },
  })
  const terrain = createTerrain(scene)
  const traffic = trafficModel(scene, zebraTeams)
  const predictions = new Predictions(scene, zebraTeams)
  let deckTilts: number[] = []
  let otherTilts: number[] = []
  const { base, mount, upper, lower, hand, field, high, low, robot } = carbonRig(scene)
  const cg = group(scene),
    loadPoint = group(scene)
  for (const [g, color] of [
    [cg, 0x0779e1],
    [loadPoint, 0xff7224],
  ] as const) {
    const marker = mesh(
      g,
      new T.SphereGeometry(0.028, 16, 10),
      new T.MeshBasicMaterial({ color, depthTest: false }),
    )
    marker.renderOrder = 8
    marker.castShadow = false
    const halo = mesh(
      g,
      new T.SphereGeometry(0.037, 16, 10),
      new T.MeshBasicMaterial({ color: 0xffffff, depthTest: false }),
    )
    halo.renderOrder = 7
    halo.castShadow = false
  }
  const trail = group(scene)
  for (const x of [-BUMPER, BUMPER])
    box(
      trail,
      new T.MeshBasicMaterial({
        color: 0x0779e1,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      }),
      x,
      0.76,
      0,
      0.003,
      1.52,
      0.9,
    ).castShadow = false
  let dynamicsOn = false,
    paths = true
  const targets = Array.from({ length: 27 }, () => {
    const m = new T.Mesh(
      new T.RingGeometry(0.025, 0.033, 32),
      new T.MeshBasicMaterial({
        color: 0xe3e7e8,
        side: T.DoubleSide,
        transparent: true,
        opacity: 0.72,
        depthTest: false,
      }),
    )
    m.renderOrder = 6
    scene.add(m)
    return m
  })
  let select: (n: number) => void = () => {}
  function hit(e: PointerEvent) {
    const b = renderer.domElement.getBoundingClientRect()
    let best = 17,
      index = -1
    targets.forEach((m, i) => {
      if (!m.visible) return
      const v = m.position.clone().project(camera)
      const d = Math.hypot(
        (v.x + 1) * b.width * 0.5 - e.clientX + b.left,
        (1 - v.y) * b.height * 0.5 - e.clientY + b.top,
      )
      if (d < best) {
        best = d
        index = i
      }
    })
    return index
  }
  let tap = () => {}
  let dragged = false,
    wasManual = false
  let downX = 0,
    downY = 0
  renderer.domElement.addEventListener(
    'pointerdown',
    (e) => {
      downX = e.clientX
      downY = e.clientY
      dragged = !e.isPrimary || e.button !== 0
      wasManual = manual
    },
    { capture: true },
  )
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (!e.buttons) renderer.domElement.style.cursor = hit(e) >= 0 ? 'pointer' : ''
    else if (Math.hypot(downX - e.clientX, downY - e.clientY) > 5) dragged = true
  })
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (dragged || e.button || Math.hypot(downX - e.clientX, downY - e.clientY) > 5) return
    const id = hit(e)
    manual = wasManual
    track = !manual && view === 'Intake'
    if (id >= 0) select(id)
    else tap()
  })

  const { rollers, wheels, deckReady } = robotDetails(base, upper, lower, hand)
  gridDetails(field)
  // Every piece on the field, wherever the engine has it.
  const matchPieces = new MatchPieces(scene)
  // The lamps in the hand only need to know what it holds, and where.
  const cargo = { cone: group(scene), cube: group(scene) }
  group(cargo.cube)
  const model = { cone: gamePiece(scene, 'cone'), cube: gamePiece(scene, 'cube') }
  model.cone.visible = model.cube.visible = false
  // The replay does not show which piece came from a double shelf.
  // Carry a model only when the pickup itself identified the piece.
  let roster = zebraTeams
  const carried = Array.from({ length: 2 }, () => {
    const pieces = { cone: model.cone.clone(), cube: model.cube.clone() }
    traffic.group.add(pieces.cone, pieces.cube)
    return pieces
  })
  const shade = shadow(scene, 0.45, 0.42, 0.28, 0.009)
  const dot = group(scene),
    ringMat = new T.MeshBasicMaterial({
      color: 0x0779e1,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    })
  for (const radius of [0.082, 0.103]) {
    const hoop = mesh(dot, new T.TorusGeometry(radius, 0.004, 8, 56), ringMat)
    hoop.rotation.x = Math.PI / 2
    hoop.castShadow = false
  }
  const occupied = new Set<number>()
  let columns: readonly number[] | undefined
  const trails = new Trails(scene)
  const comparison = group(scene)
  let groundPath = true
  const unsafe = new T.MeshBasicMaterial({
    color: 0xff734e,
    depthWrite: false,
    transparent: true,
    opacity: 0.87,
  })
  const ceilingMat = new T.LineDashedMaterial({
    color: 0xcc4727,
    dashSize: 0.042,
    gapSize: 0.026,
    transparent: true,
    opacity: 0.72,
  })
  let compare = false
  let watching: number | 'free' | 'roam' = -1
  let fieldTour: FieldTour | undefined
  let othersNow: Robot[] | undefined
  let onFree = () => {}
  const subject = new V()
  // Selecting Free holds the exact current pose, including a manual pan.
  // A deliberate camera drag takes control of a moving field tour.
  function detach() {
    if (watching !== 'roam') return
    watching = 'free'
    fieldTour = undefined
    manual = true
    onFree()
  }
  renderer.domElement.addEventListener('wheel', detach, { passive: true })
  renderer.domElement.addEventListener('pointermove', (e) => {
    if (e.buttons && dragged) detach()
  })
  let view: View = 'Perspective',
    orbitTime = 0,
    manual = false,
    changed = true,
    focus = false,
    track = false
  const current = new V(),
    center = new V()
  let recent: Plan | undefined
  let cameraPlan: Plan | undefined
  const labels = Array.from(host.querySelectorAll<HTMLElement>('.joint'))
  const gridOwners = host.querySelector<HTMLElement>('#gridOwners')!
  const gizmo = host.querySelector<SVGSVGElement>('#xyz')!
  let showLabels = false
  let availableAspect = 1
  function setView(v: View = 'Perspective') {
    station.pin()
    // Drain any remaining drag inertia before restoring a preset.
    if (manual) {
      control.enableDamping = false
      control.update()
      control.enableDamping = true
    }
    view = v
    track = v === 'Intake'
    const a = availableAspect
    camera.zoom = 1
    const span = focus
      ? 4.72
      : compare
        ? 5.35
        : v === 'Perspective'
          ? 3.06 + 2.14 * T.MathUtils.smoothstep(a, 0.5, 1.6)
          : 6.15
    const dist = Math.max(
      focus ? 5.48 : compare ? 6.28 : v === 'Perspective' ? 4.95 : 5.95,
      span / Math.max(0.4, a) / 0.565,
    )
    center.set(0, focus ? 0.99 : compare ? 1.09 : 0.77, 0)
    camera.near = v === 'Top' ? 0.28 : 0.03
    camera.updateProjectionMatrix()
    const dir = {
      Perspective: [-0.72, a < 0.85 ? 0.76 : 0.525, 1],
      Side: [0, 0.016, 1],
      Top: [0, 1, 0.001],
      Front: [-1, 0.245, 0.01],
      Intake: [-0.37, 0.26, 1],
      Grid: [-1, 0.58, 0.001],
    }[v]
    if (v === 'Front') center.x = 1.1
    if (v === 'Grid') center.set(1.13, 0.56, 0)
    if (v === 'Top' && !focus) center.set(FIELD_CENTER_X, 0, FIELD_CENTER_Z)
    if (track) center.copy(current)
    camera.position
      .copy(center)
      .addScaledVector(
        new V(...dir).normalize(),
        track
          ? 1.35 * Math.max(1, 1 / a)
          : v === 'Grid'
            ? Math.max(6.55, 6.6 / Math.max(0.45, a) / 0.565)
            : v === 'Top' && !focus
              ? Math.max(9.45, 19.1 / a) / 0.565
              : dist * (v === 'Front' ? 0.89 : 1),
      )
    control.target.copy(center)
    control.update()
    manual = false
    changed = true
  }
  control.addEventListener('start', () => {
    manual = true
    track = false
  })
  control.addEventListener('change', () => {
    changed = true
  })
  const { panel, resize } = fitViewport(host, renderer, camera, (aspect) => {
    availableAspect = aspect
    if (!manual && !fieldTour) {
      setView(view)
      if (recent) joints(pose, -base.rotation.y)
    }
    changed = true
  })
  let shotSpeed = 0
  const throwCamera = new ThrowCamera()
  const tossOffset = new V()
  function followPerspective(x: number, z: number, radius: number) {
    // Stay on the open (-Z) side of both stations. Spread the change of
    // bearing across the whole field, independent of the swerve heading.
    const u = clamp((x - LOW_X) / (GRID - BUMPER - LOW_X), 0, 1)
    const sweep = orbitTime * 0.42 + 0.6
    const angle = 2.44 + 1.12 * u - 0.24 * Math.cos(sweep)
    const rail = 1 - T.MathUtils.smoothstep(z - FIELD_MIN_Z, 0.5, 2.3)
    const speed = T.MathUtils.smoothstep(shotSpeed, 0.04, 4.8)
    const height =
      0.555 +
      0.31 * (1 - T.MathUtils.smoothstep(availableAspect, 0.62, 1.25)) +
      0.46 * rail +
      0.083 * speed
    // Widen to put the throw and the approaching chassis in the same shot.
    // Change lens zoom rather than accumulating distance on each frame.
    const span = watching === -1 ? 2 * Math.hypot(tossOffset.x, tossOffset.z) : 0
    const zoom =
      (1.025 - 0.144 * speed) / (1 + span / (radius * Math.max(0.58, availableAspect * 0.65)))
    if (camera.zoom !== zoom) {
      camera.zoom = zoom
      camera.updateProjectionMatrix()
    }
    const chute = watching === -1 && cameraPlan?.c.source === 'low'
    const h = T.MathUtils.smoothstep(u, 0, 1)
    control.target.set(
      x + (watching === -1 ? T.MathUtils.lerp(chute ? -0.1 : -0.44, 0.56, h) : 0),
      watching !== -1 ? 0.45 : compare ? 1.09 : 0.74,
      z + (chute ? 0.35 : -0.1) * (1 - h),
    )
    if (watching === -1) control.target.add(tossOffset)
    const dir = new V(Math.sin(angle), height, Math.cos(angle))
    camera.position.copy(control.target).addScaledVector(dir.normalize(), radius)
  }
  function joints(q: Pose, yaw = 0, follow?: T.Vector3, progress = 0) {
    const peer = typeof watching === 'number' && watching >= 0 ? othersNow?.[watching] : undefined
    const followX = peer?.x ?? q[3],
      followZ = peer?.z ?? q[4]
    const attached = typeof watching === 'number' && !focus
    if (attached && manual && !track && view !== 'Top' && view !== 'Grid') {
      const move = new V(followX - subject.x, 0, followZ - subject.z)
      camera.position.add(move)
      control.target.add(move)
    }
    subject.set(followX, 0, followZ)
    if (attached && !manual && view === 'Perspective') {
      followPerspective(followX, followZ, camera.position.distanceTo(control.target))
    } else if (attached && !manual && (view === 'Front' || view === 'Side')) {
      const u = clamp((q[3] + 9.1) / 6.9, 0, 1)
      const h = u * u * (3 - 2 * u)
      // The single substation faces across the field. Look along its
      // wall to see the joint plane without looking through the mesh.
      const chute = cameraPlan?.c.source === 'low' && q[3] < -7
      const sideAngle = chute ? (Math.PI / 2) * (1 - clamp((q[3] + 10) / 3, 0, 1)) : 0
      const radius = camera.position.distanceTo(control.target)
      const dir =
        view === 'Front'
          ? new V(Math.cos(Math.PI * h), 0.245, Math.sin(Math.PI * h) + 0.01)
          : new V(Math.sin(sideAngle), 0.016, Math.cos(sideAngle))
      const offset = (chute ? -0.1 : -0.44) * (1 - h) + 0.56 * h
      control.target.set(
        q[3] + offset,
        compare ? 1.09 : 0.74,
        q[4] + (chute ? 0.35 : -0.1) * (1 - h),
      )
      camera.position.copy(control.target).addScaledVector(dir.normalize(), radius)
    }
    const ground = terrainPose(focus ? FIELD_CENTER_X : q[3], q[4], yaw)
    deckTilts = ground.tilts.map((a, i) => a || otherTilts[i] || 0)
    terrain.update(deckTilts)
    const road = roadInput(q[3], q[4], yaw, focus ? 0 : runSeed)
    base.rotation.set(
      ground.roll + roadGain * road.roll,
      -yaw,
      ground.pitch + roadGain * road.pitch,
      'YZX',
    )
    base.position.set(q[3], ground.height + roadGain * road.height, q[4])
    mount.rotation.set(focus ? 0 : flex.sway, focus ? 0 : -flex.twist, 0, 'YXZ')
    upper.rotation.z = q[0] * RAD
    lower.rotation.z = q[1] * RAD
    hand.rotation.z = q[2] * RAD
    hand.localToWorld(current.set(HAND, 0, 0))
    if (track) {
      if (follow) current.lerp(follow, progress)
      // Look in from the field to keep the loading-station frame behind the grip.
      // Blend back toward the side view as the wrist leaves the station.
      const reach = clamp((-6.5 - current.x) / 3.5, 0, 1)
      const blend = reach * reach * (3 - 2 * reach)
      const distance = camera.position.distanceTo(control.target)
      // A downfield pickup faces along the lane. Look across the roller
      // shafts from the field side so the carbon tube cannot hide the cube.
      const angle = cameraPlan?.incoming
        ? -0.36 - 2.42 * T.MathUtils.smoothstep(-current.x, 1.2, 6.5)
        : 2.6 * blend - 0.36
      const dir = new V(Math.sin(angle), 0.26 + 0.12 * blend, Math.cos(angle)).normalize()
      camera.position.copy(current).addScaledVector(dir, distance)
      control.target.copy(current)
    }
    changed = true
  }
  const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  overlay.id = 'diagrams'
  host.appendChild(overlay)
  const pointer = host.querySelector<HTMLButtonElement>('#handle')!
  let pose: Pose = [0, 0, 0, 0, 0],
    targetXY: number[] | null = null,
    move: ((x: number, y: number) => void) | undefined
  const ray = new T.Raycaster(),
    plane = new T.Plane(new V(0, 0, 1), 0)
  pointer.onpointerdown = (e) => {
    pointer.setPointerCapture(e.pointerId)
    e.preventDefault()
  }
  pointer.onpointermove = (e) => {
    if (!pointer.hasPointerCapture(e.pointerId) || !move) return
    const b = host.getBoundingClientRect()
    ray.setFromCamera(
      new T.Vector2(
        ((e.clientX - b.left) / b.width) * 2 - 1,
        1 - ((e.clientY - b.top) / b.height) * 2,
      ),
      camera,
    )
    const w = ray.ray.intersectPlane(plane, new V())
    if (w) move(w.x, w.y)
  }
  function diagrams() {
    overlay.style.display = focus ? 'block' : 'none'
    pointer.hidden = !focus || !targetXY
    if (!focus) return
    const p = fk(pose, recent!.c.piece)
    const project = (x: number, y: number) => {
      const a = new V(x, y, 0).project(camera)
      return [((a.x + 1) * host.clientWidth) / 2, ((1 - a.y) * host.clientHeight) / 2]
    }
    const coords = [
      [0, H],
      [p.ex, p.ey],
      [p.wx, p.wy],
    ]
    const [tx, ty] = project(...((targetXY as [number, number]) ?? [p.x, p.y]))
    pointer.style.left = tx + 'px'
    pointer.style.top = ty + 'px'
    let prior = 0
    const sectors = coords
      .map(([x, y], i) => {
        const origin = project(x, y),
          r = i === 1 ? 0.198 : 0.163
        const arc = (a: number, k = 1) => project(x + r * k * Math.cos(a), y + r * k * Math.sin(a))
        const a = prior,
          theta = pose[i] * RAD
        prior += theta
        const points = Array.from({ length: 41 }, (_, j) => arc(a + (theta * j) / 40)).join(' ')
        return `<g stroke="${colors[i]}" stroke-width="1.6" stroke-linejoin="round"><polygon points="${origin} ${points}" fill="${colors[i]}" opacity=".13"/><polyline points="${origin} ${arc(a, 1.3)}" stroke-dasharray="4 4" fill="none"/><polyline points="${points}" fill="none"/><polyline points="${origin} ${arc(a + theta)}" fill="none"/></g>`
      })
      .join('')
    const end = project(p.x, p.y),
      left = project(0, p.y),
      bottom = project(p.x, H)
    overlay.innerHTML =
      `<path d="M${left}L${end}L${bottom} M${project(0, H)}L${project(p.wx, p.wy)}" stroke="#67787c" stroke-dasharray="5 5" stroke-width="1.3" fill="none"/>` +
      sectors +
      `<path d="M${project(p.wx, p.wy)} L${end}" stroke="#d6428c" stroke-width="1.8" stroke-dasharray="4 3"/><circle cx="${end[0]}" cy="${end[1]}" r="5" fill="#b21c6b" stroke="white" stroke-width="2"/>`
  }
  const pnt = new V()
  function annotate() {
    diagrams()
    gridOwners.hidden = !columns || manual || view !== 'Grid' || focus || compare || dynamicsOn
    if (!gridOwners.hidden) {
      // Grid view looks along +X. Project the edges of every assigned run
      // so the numbers stay over the posts as the panel opens or zooms.
      for (const child of gridOwners.children) {
        const label = child as HTMLElement
        const edge = (Number(label.dataset.start) - 4.5) * STEP
        pnt.set(GRID + 1.009, 1.495, edge).project(camera)
        const left = ((pnt.x + 1) * host.clientWidth) / 2
        const top = ((1 - pnt.y) * host.clientHeight) / 2
        pnt.set(GRID + 1.009, 1.495, edge + Number(label.dataset.span) * STEP).project(camera)
        const width = ((pnt.x + 1) * host.clientWidth) / 2 - left
        label.style.transform = 'translate(' + (left + 2) + 'px,' + (top - 16) + 'px)'
        label.style.width = Math.max(0, width - 4) + 'px'
        label.hidden = width < 22
      }
    }
    ;[upper, lower, hand].forEach((joint, i) => {
      joint.localToWorld(pnt.set(0, 0, [0.19, 0.054, 0.056][i]))
      pnt.project(camera)
      const x = ((pnt.x + 1) * host.clientWidth) / 2,
        y = ((1 - pnt.y) * host.clientHeight) / 2
      const el = labels[i]
      el.hidden =
        track ||
        !showLabels ||
        (view === 'Top' && !focus) ||
        pnt.z > 1 ||
        x < 0 ||
        y < 0 ||
        x > host.clientWidth ||
        y > host.clientHeight
      el.style.transform = 'translate(' + x + 'px,' + y + 'px)'
      const left = i === 2 ? x < host.clientWidth * 0.52 : i === 1 && pose[1] < 0
      el.classList.toggle('left', x > host.clientWidth - 125 || (left && x > 115))
      el.querySelector('span')!.textContent =
        ['Shoulder', 'Elbow', 'Wrist'][i] + (focus ? '  ' + Math.round(pose[i]) + '°' : '')
    })
    orientAxes(gizmo, camera)
  }
  function update(
    plan: Plan,
    t: number,
    q?: Pose,
    live?: LiveSample,
    physics = false,
    active = -1,
    animate = false,
    others?: Robot[],
    estimate?: Estimate,
    view3d?: FieldView,
  ) {
    othersNow = others
    traffic.group.visible = !!others
    otherTilts = others ? traffic.update(others) : []
    dynamicsOn = physics
    const viewPlan = live ? undefined : plan.observedAt?.(t)
    const aim = viewPlan?.plan ?? plan
    // Frame the station the driver is heading for at the scrub cursor.
    cameraPlan = aim
    const atStation = (live ?? plan.sample(t)).q[3] < -8
    high.visible = !focus && (view !== 'Side' || (atStation && aim.c.source === 'high'))
    low.visible = !focus && (view !== 'Side' || (atStation && aim.c.source === 'low'))
    perimeter.visible = !focus && view !== 'Side' && view !== 'Grid'
    terrain.group.visible = !focus
    const preview =
      live &&
      !live.held &&
      !live.moved &&
      plan.req.mode === 'cycle' &&
      active === plan.c.row * 9 + plan.c.section * 3 + 3 + plan.c.col
    const visible = !focus && !track
    if (live) trails.record(live, plan.c.piece, performance.now() / 1000)
    const forces = live ? undefined : plan.forces(t)
    const data = live ?? plan.sample(t)
    if (live) tossOffset.set(0, 0, 0)
    else {
      const offset = throwCamera.at(plan, t)
      tossOffset.set(offset.x, offset.y, offset.z)
    }
    // Widen the shot using only chassis speeds measured through this frame.
    shotSpeed = animate ? cameraSpeed(plan, t, data.speed) : 0
    const moduleStates = live?.wheels ?? forces!.wheels
    wheels.forEach((w, i) => {
      if (moduleStates[i].speed > 0.005) w.rotation.y = -moduleStates[i].angle
    })
    targets.forEach((m, i) => {
      const row = Math.floor(i / 9),
        col = i % 3,
        section = Math.floor((i % 9) / 3) - 1
      const piece = row === 2 ? plan.c.piece : col === 1 ? 'cube' : 'cone'
      const g = target({ ...plan.c, row, col, piece, section })
      m.visible =
        !!live &&
        !occupied.has(i) &&
        (!columns || columns[i % 9] === 1414) &&
        !track &&
        (view === 'Top' || view === 'Grid' || data.q[3] > -4) &&
        (!live.held || matches(plan.c.piece, row, col))
      m.material.color.setHex(
        i === active ? 0x0779e1 : row === 2 ? 0xd0d6d8 : col === 1 ? 0xc197ff : 0xffd477,
      )
      m.material.opacity = i === active ? 1 : 0.78
      m.scale.setScalar(i === active ? 2.3 : 1)
      m.position.set(g.x, g.y + 0.04, g.z)
      m.quaternion.copy(camera.quaternion)
    })
    cg.visible = loadPoint.visible = trail.visible = dynamicsOn
    if (physics && forces) {
      const b = data.q
      const cos = Math.cos(data.yaw),
        sin = Math.sin(data.yaw)
      cg.position.set(b[3] + forces.cx * cos, forces.cy, b[4] + forces.cx * sin)
      loadPoint.position.set(
        b[3] + forces.pressure * cos - forces.roll * sin,
        0.018,
        b[4] + forces.roll * cos + forces.pressure * sin,
      )
      trail.rotation.y = -data.yaw
      trail.position.set(b[3], 0, b[4])
    }
    const p = plan.c.piece
    if (plan !== recent) {
      recent = plan
      trails.plan(plan, compare)
      for (const line of comparison.children) (line as T.Mesh).geometry.dispose()
      comparison.clear()
      if (plan.comparison.some((s) => s.reason)) {
        const alternative = new T.CatmullRomCurve3(
          plan.comparison.map((s) => new V(s.f.mx, s.f.my + 0.067, s.f.z)),
        )
        const red = mesh(comparison, new T.TubeGeometry(alternative, 160, 0.006, 6), unsafe)
        red.castShadow = false
        const limit = plan.c.limit
        const line = new T.Line(
          new T.BufferGeometry().setFromPoints([
            new V(-0.54, limit, plan.goal.z),
            new V(3.12, limit, plan.goal.z),
          ]),
          ceilingMat,
        )
        line.computeLineDistances()
        comparison.add(line)
      }
    }
    dot.position.set(aim.goal.x, aim.goal.y + 0.016, aim.goal.z)
    trails.show(
      groundPath && visible,
      paths && visible,
      !live || !!preview,
      !!live || plan.req.x !== undefined,
      (!!plan.req.roundTrip && t >= plan.stowed) ||
        (plan.req.x !== undefined && plan.req.mode === 'cycle' && t < plan.grab),
      t,
      animate,
    )
    // Fixed-step response follows the corrected path, even when scrubbing.
    pose = q ?? (live ? flex.step(data.q, data.yaw, data.held, plan.c, 0) : flex.at(plan, t, data))
    roadGain = q ? 0 : flex.gain
    const miss = missedFeed(plan, t)
    const releaseTime = miss?.drop ?? plan.drop
    const released = track && !q && t >= releaseTime ? plan.sample(t) : undefined
    const center =
      released && !live
        ? new V(
            released.cargo[0] - (p === 'cone' ? 0.152 * Math.sin(released.roll) : 0),
            released.cargo[1] + (p === 'cone' ? 0.152 * Math.cos(released.roll) : 0.121),
            released.cargo[2],
          )
        : undefined
    joints(
      pose,
      q ? 0 : data.yaw,
      center,
      center
        ? T.MathUtils.smoothstep(t, releaseTime, miss ? releaseTime + 0.15 : plan.free + 0.08)
        : 0,
    )
    predictions.show(visible ? estimate : undefined, deckTilts, !!live)
    const activeSection = live && active >= 0 ? Math.floor((active % 9) / 3) - 1 : aim.c.section
    sections.forEach(
      (bay, i) => (bay.visible = !focus && (view !== 'Side' || i - 1 === activeSection)),
    )
    targets.forEach((m, i) => {
      if (view === 'Side' && Math.floor((i % 9) / 3) - 1 !== activeSection) m.visible = false
    })
    showPieces(focus ? undefined : view3d)
    dot.visible =
      !live &&
      !focus &&
      (view === 'Top' || view === 'Grid' || data.q[3] > -4) &&
      t < plan.drop &&
      !miss &&
      plan.req.mode !== 'pickup'
    // The target ring comes into focus during final approach and closes
    // down as the arm releases. Leave it steady for classroom inspection.
    const armTime = viewPlan?.arm ?? viewPlan?.elapsed ?? t
    const approach = T.MathUtils.smoothstep(aim.drop - armTime, 0, 0.48)
    const acquired = T.MathUtils.smoothstep(armTime - aim.deploy, -0.9, 0.16)
    ringMat.opacity = animate ? approach * (0.45 + 0.46 * acquired) : 0.88
    dot.scale.setScalar(animate ? (0.47 + 0.53 * approach) * (1.55 - 0.55 * acquired) : 1)
    // The front pair turns inward for a cone. A cube comes up from below on the
    // back of the lower one, so the same wheels run the other way.
    const { rollerAngle } = data
    rollers.forEach((roller, i) => (roller.rotation.z = (i ? -1 : 1) * rollerAngle))
    return pose
  }
  const spot = new T.Matrix4(),
    size = new V()
  function showPieces(field?: FieldView) {
    cargo.cone.visible = cargo.cube.visible = shade.visible = false
    if (!field) return matchPieces.hide()
    // A held piece leans, flexes and rides the ramps with the hand as drawn.
    hand.updateWorldMatrix(true, false)
    const carry = movedWith(field.links.wrist, hand.matrixWorld)
    const { pieces, links, joints } = field
    matchPieces.show({ pieces, robots: [{ joints }] }, [{ spec: carbon, links }], () => carry)
    const held = pieces.find((p) => p.by !== undefined)
    if (!held) return
    const proxy = cargo[held.piece]
    proxy.visible = shade.visible = true
    spot.compose(new V(...held.at), new T.Quaternion(...held.turn), size.setScalar(1))
    spot.premultiply(carry).decompose(proxy.position, proxy.quaternion, size)
    shade.position.x = proxy.position.x
    shade.position.z = proxy.position.z
    shade.material.opacity = 0.3 * clamp(1 - proxy.position.y * 2, 0, 1)
  }
  function draw() {
    if (!station.locked) control.update()
    if (trails.tickLive(performance.now() / 1000)) changed = true
    if (!changed) {
      refine()
      return false
    }
    for (const m of targets) m.quaternion.copy(camera.quaternion)
    render(reflected, updateRays)
    annotate()
    changed = false
    return true
  }
  const [, deck] = await Promise.all([robot, deckReady, ready])
  const { sections, perimeter } = finishField(scene, field, high, low)
  await prepare()
  const reflected = createReflections(renderer, scene, base, deck, [
    cg,
    loadPoint,
    trail,
    dot,
    ...targets,
    shade,
  ])
  const updateRays = lights.rays ? bindRayLighting({ base, upper, lower, hand, cargo }) : undefined
  function advanceTour(dt: number) {
    if (!fieldTour) return
    const shot = fieldTour.sample(dt, availableAspect)
    control.target.set(shot.x, 0.46, shot.z)
    camera.position.set(shot.x + shot.dx, 0.46 + shot.dy, shot.z + shot.dz)
    changed = true
  }
  return {
    update,
    advanceTour,
    resetFlex: () => flex.reset(),
    handoff: (previous: Plan, t: number, next: Plan) => {
      flex.handoff(previous, t, next)
      throwCamera.handoff(previous, t, next)
    },
    get settling() {
      return flex.settling
    },
    driveArm(q: Pose, { pose, held }: Driver, c: Config, dt: number) {
      flex.step(q, pose.yaw, held, c, dt, 0)
    },
    onFree(fn: () => void) {
      onFree = fn
    },
    pin(where: Station) {
      watching = 'free'
      fieldTour = undefined
      view = 'Perspective'
      track = false
      manual = changed = true
      station.pin(where)
    },
    watch(target: number | 'free' | 'roam') {
      station.pin()
      watching = target
      fieldTour = undefined
      if (target === 'free') {
        manual = true
        track = false
        changed = true
        return
      }
      setView('Perspective')
      if (target === 'roam') {
        fieldTour = new FieldTour()
        advanceTour(0)
      } else if (recent) joints(pose, -base.rotation.y)
    },
    roster(teams: typeof zebraTeams) {
      roster = teams
      traffic.roster(teams)
      predictions.roster(teams)
    },
    teammates(states?: AllyState[]) {
      carried.forEach((pieces, i) => {
        pieces.cone.visible = pieces.cube.visible = false
        const pickup = states?.[i]?.pickup
        if (!pickup?.piece) return
        const slot = roster.findIndex((robot) => robot.team === pickup.team)
        const robot = traffic.group.children[slot]
        if (!robot?.visible) return
        const model = pieces[pickup.piece]
        model.visible = true
        const held = traffic.carry(slot, pickup.piece)
        if (held) {
          model.quaternion.copy(robot.quaternion).multiply(held.rotation)
          model.position.copy(held.position).applyQuaternion(robot.quaternion).add(robot.position)
          return
        }
        model.quaternion.copy(robot.quaternion)
        // Use the same terrain roll and deck pitch as the folded intake.
        model.position
          .set(pickup.piece === 'cone' ? 0.213 : 0.248, 0.306, 0)
          .applyQuaternion(robot.quaternion)
          .add(robot.position)
      })
    },
    scores: (list: Placement[], agreement?: readonly number[]) => {
      columns = agreement
      occupied.clear()
      for (const c of list) {
        occupied.add(c.row * 9 + (c.section + 1) * 3 + c.col)
      }
    },
    resize,
    panel,
    onTap: (fn: () => void) => {
      tap = fn
    },
    setSelect: (fn: (i: number) => void) => {
      select = fn
    },
    draw,
    setView: (v: View) => {
      fieldTour = undefined
      watching = v === 'Top' || v === 'Grid' ? 'free' : -1
      setView(v)
      if (recent) joints(pose, -base.rotation.y)
    },
    advanceOrbit: (dt: number) => {
      if (!manual && view === 'Perspective') orbitTime += dt
    },
    labTarget: (target: number[] | null, fn?: (x: number, y: number) => void) => {
      targetXY = target
      move = fn
      changed = true
    },
    orbit: (x: number, y: number, pan: boolean) => {
      if (station.locked) {
        station.pin()
        onFree()
      }
      detach()
      const delta = camera.position.clone().sub(control.target)
      if (pan) {
        const v = new V(-x, y, 0)
          .applyQuaternion(camera.quaternion)
          .multiplyScalar(delta.length() * 0.21)
        camera.position.add(v)
        control.target.add(v)
      } else {
        const spherical = new T.Spherical().setFromVector3(delta)
        spherical.theta += x
        spherical.phi = clamp(spherical.phi + y, 0.01, Math.PI * 0.495)
        camera.position.copy(control.target).add(delta.setFromSpherical(spherical))
      }
      manual = true
      track = false
      control.update()
      changed = true
    },
    zoom: (s: number) => {
      if (station.locked) {
        station.zoom(s)
        changed = true
        return
      }
      detach()
      camera.position.sub(control.target).multiplyScalar(s).add(control.target)
      control.update()
      changed = true
      manual = true
    },
    resetTracks: () => trails.reset(),
    resetPiece: () => trails.resetPiece(),
    finishTracks: (plan: Plan) => trails.finish(plan),
    layers: (
      labels: boolean,
      path: boolean,
      solo: boolean,
      showCompare: boolean,
      ground: boolean,
    ) => {
      comparison.visible = showCompare && path
      if (compare !== showCompare) {
        compare = showCompare
        recent = undefined
        setView(showCompare ? 'Side' : 'Perspective')
      }
      showLabels = labels
      paths = path
      groundPath = ground
      changed = true
      if (focus !== solo) {
        focus = solo
        setView(solo || showCompare ? 'Side' : 'Perspective')
      }
    },
  }
}
