import { Compliance } from './compliance'
import { roadInput } from './roadInput'
import { FieldTour } from './camera'
import { cameraSpeed, droppedFeed, ThrowCamera } from './replayView'
import { trafficModel } from './trafficModel'
import { zebraTeams } from './zebra'
import type { Robot } from './avoidance'
import type { AllyState } from './alliance'
import { createReflections } from './reflections'
import type { Placement } from './match'
import { Trails } from './trails'
import { Predictions } from './predictions'
import type { Estimate } from './perception'
import type { RollingPlan } from './rolling'
import type { Driver } from './drive'
import { gamePiece, setCubePrintFrame } from './gamePiece'
import {
  folded,
  grip,
  tool,
  HAND,
  type Config,
  thrown,
  HIGH_X,
  LOW_X,
  LOW_Z,
  STATION_X,
  CUBE_Z,
  HIGH_Z,
  CONE_Z,
  target,
  BUMPER,
  STEP,
  matches,
} from './motion'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createLighting } from './lighting'
import { createTerrain } from './terrainModel'
import { terrainPose } from './terrain'
import { FIELD_CENTER_X, FIELD_CENTER_Z, FIELD_MIN_Z } from './fieldLayout'
import { createField } from './field'

import { H, L1, L2, GRID, RAD, fk, clamp, type Pose, type Plan } from './motion'
const V = T.Vector3
import {
  group,
  physical,
  mesh,
  box,
  cylinder,
  shadow,
  steel,
  black,
  blue,
  assembly,
  robotDetails,
} from './model'
function gridDetails(g: T.Group) {
  const tape = physical(0x1d4489, 0, 0.68)
  box(g, tape, -0.024, 0.002, 0, 0.051, 0.003, 3 * STEP)
  const s = shadow(g, 2.34, 2.65, 0.36, 0.003)
  s.position.x = 0.728
  for (let i = -1; i < 2; i++) {
    const z = STEP * i
    box(g, physical(0x5a6470, 0.11, 0.96), 0.18, 0.004, z, 0.35, 0.007, 0.463)
    if (i === 0) continue
    for (const [u, h] of [
      [0.577, 0.861],
      [1.009, 1.166],
    ]) {
      cylinder(g, black, u, h, z, 0.022, 0.007, 'y')
      for (let j = 0; j < 2; j++) cylinder(g, steel, u, 0.135 + j * 0.042, z, 0.025, 0.015, 'y')
    }
  }
}
export const colors = ['#59afff', '#ffa464', '#37d5b5']
export type View = 'Perspective' | 'Side' | 'Top' | 'Front' | 'Intake' | 'Grid'
export async function createScene(host: HTMLElement, runSeed = 0) {
  const flex = new Compliance(runSeed)
  let roadGain = 0
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(32, 1, 0.03, 150)
  const renderer = new T.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  host.prepend(renderer.domElement)
  renderer.domElement.className = 'world'
  renderer.setPixelRatio(
    Math.min(
      window.devicePixelRatio,
      2,
      Math.sqrt(2850000 / (window.innerWidth * window.innerHeight)),
    ),
  )
  const lights = createLighting(scene, renderer)
  const terrain = createTerrain(scene)
  const traffic = trafficModel(scene, zebraTeams)
  const predictions = new Predictions(scene, zebraTeams)
  let deckTilts: number[] = []
  let otherTilts: number[] = []
  const base = group(scene),
    mount = group(base, 0, H),
    upper = group(mount),
    lower = group(upper, L1),
    hand = group(lower, L2),
    field = group(scene, GRID)
  const high = group(scene, HIGH_X, 0, HIGH_Z),
    low = group(scene, LOW_X, 0, LOW_Z)
  low.rotation.y = Math.PI / 2
  const robot = assembly({ base, upper, lower, hand, field, high, low })
  const fence = physical(0x374352, 0.5, 0.5)
  for (let j = 0; j < 25; j++) box(low, fence, 0.006, 1.302, -0.35 - j * 0.078, 0.008, 1.45, 0.005)
  for (let j = 0; j < 16; j++) box(low, fence, 0.005, 0.58 + j * 0.092, -1.3, 0.009, 0.005, 1.94)
  for (let j = 0; j < 11; j++) box(low, fence, 0.006, 1.174 + j * 0.081, 0.01, 0.008, 0.004, 0.61)
  for (let j = 0; j < 7; j++) box(low, fence, 0.007, 1.59, -0.25 + j * 0.085, 0.008, 0.85, 0.005)
  for (const z of [0.284, -0.284]) box(low, blue, 0.02, 0.922, z, 0.035, 0.456, 0.018, 0.006)
  box(low, blue, 0.02, 0.683, 0, 0.035, 0.024, 0.585, 0.006)
  for (const z of [0, 1.654]) box(high, blue, -0.013, 0.928, z, 0.026, 0.027, 0.353, 0.004)
  shadow(high, 1.46, 3.34, 0.3).position.set(-0.242, 0.005, 0.794)
  shadow(low, 1.46, 3.19, 0.3).position.set(-0.25, 0.005, -0.92)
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
  renderer.domElement.addEventListener('pointerdown', (e) => {
    downX = e.clientX
    downY = e.clientY
    dragged = !e.isPrimary || e.button !== 0
    wasManual = manual
  })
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
  const settled = group(scene)
  const onGrid = new Map<Placement, T.Group>()
  const loosePieces = group(scene)
  const looseModels = new Map<NonNullable<Config['loose']>, T.Group>()
  const cargo = { cone: gamePiece(scene, 'cone'), cube: gamePiece(scene, 'cube') }
  let cargoPrint: Plan['printFrame'], fallingPrint: Plan['printFrame']
  // Separate meshes keep the next piece on its shelf while the active
  // game piece deforms in the rollers or comes to rest on the grid.
  const waiting = { cone: gamePiece(scene, 'cone'), cube: gamePiece(scene, 'cube') }
  waiting.cone.userData.compress(0)
  waiting.cube.userData.grip(0, 0)
  // The replay does not show which piece came from a double shelf.
  // Carry a model only when the pickup itself identified the piece.
  let roster = zebraTeams
  const carried = Array.from({ length: 2 }, () => {
    const pieces = { cone: waiting.cone.clone(), cube: waiting.cube.clone() }
    for (const model of Object.values(pieces)) {
      model.visible = false
      traffic.group.add(model)
    }
    return pieces
  })
  // The previous score still moves after the next pickup leg has begun.
  // Share the resting meshes, never the live intake's deformable geometry.
  const falling = { cone: waiting.cone.clone(), cube: waiting.cube.clone() }
  for (const piece of Object.values(falling)) {
    scene.add(piece)
    piece.visible = false
  }
  const stock = { cone: gamePiece(high, 'cone'), cube: gamePiece(high, 'cube') }
  stock.cone.position.set(-0.133, 0.948, CONE_Z - HIGH_Z)
  stock.cube.position.set(-0.133, 0.948, CUBE_Z - HIGH_Z)
  stock.cone.userData.compress(0)
  stock.cube.userData.grip(0, 0)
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
  const control = new OrbitControls(camera, renderer.domElement)
  control.enableDamping = true
  control.dampingFactor = 0.13
  control.minDistance = 0.63
  control.maxDistance = 106
  control.maxPolarAngle = Math.PI * 0.495
  control.screenSpacePanning = true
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
  let recentRoute: RollingPlan | undefined
  let recentTime = 0
  const labels = Array.from(host.querySelectorAll<HTMLElement>('.joint'))
  const gridOwners = host.querySelector<HTMLElement>('#gridOwners')!
  const gizmo = host.querySelector<SVGSVGElement>('#xyz')!
  let showLabels = false
  let availableAspect = 1
  function setView(v: View = 'Perspective') {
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
  const aside = document.querySelector('aside')!
  const toolbar = document.querySelector('header')!
  let reveal = 0,
    shiftFrame = 0
  // Keep the focus on the robot as the inspector slides in. Moving the
  // projection window leaves the field coordinates and user orbit intact.
  function frameView() {
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    const phone = w <= 800
    const right = phone ? 0 : (aside.offsetWidth + 22) * reveal
    const top = toolbar.offsetTop + toolbar.offsetHeight + 5
    const sheet = phone && h >= 640
    const bottom = 30 + (sheet ? aside.offsetHeight * reveal : 0)
    const visibleWidth = w - right,
      visibleHeight = Math.max(230, h - top - bottom)
    availableAspect = visibleWidth / visibleHeight
    camera.setViewOffset(visibleWidth, visibleHeight, 0, -top, w, h)
    if (!manual && !fieldTour) {
      setView(view)
      if (recent) joints(pose, -base.rotation.y)
    }
    changed = true
  }
  function panel(open: boolean, immediate: boolean) {
    cancelAnimationFrame(shiftFrame)
    const from = reveal,
      to = Number(open)
    if (immediate || from === to) {
      reveal = to
      frameView()
      return
    }
    let start: number | undefined
    function ease(now: number) {
      start ??= now
      const u = Math.min(1, (now - start) / 340)
      reveal = from + (to - from) * (1 - (1 - u) ** 3)
      frameView()
      if (u < 1) shiftFrame = requestAnimationFrame(ease)
    }
    shiftFrame = requestAnimationFrame(ease)
  }
  const resize = () => {
    if (!host.clientWidth || !host.clientHeight) return
    renderer.setSize(host.clientWidth, host.clientHeight)
    panel(!document.body.classList.contains('quiet'), true)
  }
  new ResizeObserver(resize).observe(host)
  let toolbarHeight = 0
  new ResizeObserver(() => {
    if (toolbarHeight === toolbar.offsetHeight) return
    toolbarHeight = toolbar.offsetHeight
    frameView()
  }).observe(toolbar)
  resize()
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
      (1.025 - 0.144 * speed) /
      (1 + span / (radius * Math.max(0.58, availableAspect * 0.65)))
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
      `<path d="M${project(p.wx, p.wy)} L${end}" stroke="#00a184" stroke-width="1.8" stroke-dasharray="4 3"/><circle cx="${end[0]}" cy="${end[1]}" r="5" fill="#00957c" stroke="white" stroke-width="2"/>`
  }
  const pnt = new V(),
    axis = new V()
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
        const left = (pnt.x + 1) * host.clientWidth / 2
        const top = (1 - pnt.y) * host.clientHeight / 2
        pnt.set(GRID + 1.009, 1.495, edge + Number(label.dataset.span) * STEP).project(camera)
        const width = (pnt.x + 1) * host.clientWidth / 2 - left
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
    for (let i = 0; i < 3; i++) {
      axis
        .set(i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0)
        .transformDirection(camera.matrixWorldInverse)
      const g = gizmo.children[i],
        line = g.children[0]
      line.setAttribute('x2', String(axis.x * 21))
      line.setAttribute('y2', String(-axis.y * 21))
      g.children[1].setAttribute('transform', 'translate(' + axis.x * 26 + ',' + -axis.y * 26 + ')')
    }
  }
  function update(
    plan: Plan,
    t: number,
    q?: Pose,
    live?: ReturnType<Driver['sample']>,
    physics = false,
    active = -1,
    animate = false,
    others?: Robot[],
    route?: RollingPlan,
    estimate?: Estimate,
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
    settled.visible = !focus && !compare && !physics
    loosePieces.visible = settled.visible
    const preview =
      live &&
      !live.held &&
      !live.placed &&
      !live.moved &&
      plan.req.mode === 'cycle' &&
      active === plan.c.row * 9 + plan.c.section * 3 + 3 + plan.c.col
    const visible = !focus && !track
    if (live) trails.record(live, plan.c.piece, performance.now() / 1000)
    const forces = live ? undefined : plan.forces(t)
    const data = live ?? plan.sample(t)
    const age = t - plan.feedStart
    if (live) tossOffset.set(0, 0, 0)
    else {
      const offset = throwCamera.at(plan, t, route?.base)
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
    const restock =
      !focus &&
      !plan.incoming &&
      plan.c.source !== 'high' &&
      !live &&
      !!plan.req.roundTrip &&
      t >= plan.stowed
    waiting.cone.visible = restock && p === 'cone'
    waiting.cube.visible = restock && p === 'cube'
    if (restock) {
      const { cargo: [x, y, z], cargoYaw, roll } = plan.sample(0)
      waiting[p].position.set(x, y, z)
      waiting[p].rotation.set(0, -cargoYaw, roll, 'YXZ')
    }
    const refill =
      aim.c.source !== 'high' ||
      (live
        ? live.placed || (live.held && data.q[3] > STATION_X + 2)
        : (t >= plan.driveStart && data.q[3] > STATION_X + 2) || t >= plan.stowed)
    const swap = aim.c.source === 'high' && aim.c.pickupVariant === 'otherShelf'
    stock.cone.position.z = (swap ? CUBE_Z : CONE_Z) - HIGH_Z
    stock.cube.position.z = (swap ? CONE_Z : CUBE_Z) - HIGH_Z
    stock.cone.visible = p !== 'cone' || refill
    stock.cube.visible = p !== 'cube' || refill
    if (plan !== recent && recent && route && recentRoute === route && !compare) {
      const adjustment = route.current.change
      if (adjustment && adjustment.from >= recentTime) trails.revise(plan, adjustment.from)
      else trails.plan(plan, false)
      recent = plan
    }
    recentRoute = route
    recentTime = t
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
    pose =
      q ??
      (live
        ? flex.step(data.q, data.yaw, data.held, plan.c, 0)
        : flex.at(plan, t, data, route?.base))
    roadGain = q ? 0 : flex.gain
    const miss = droppedFeed(plan, t)
    const releaseTime = miss?.drop ?? plan.drop
    const released = track && !q && !live && t >= releaseTime
    const center = released
      ? new V(
          data.cargo[0] - (p === 'cone' ? 0.152 * Math.sin(data.roll) : 0),
          data.cargo[1] + (p === 'cone' ? 0.152 * Math.cos(data.roll) : 0.121),
          data.cargo[2],
        )
      : undefined
    joints(
      pose,
      q ? 0 : data.yaw,
      center,
      released
        ? T.MathUtils.smoothstep(
            t,
            releaseTime,
            miss ? releaseTime + 0.15 : plan.free + 0.08,
          )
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
    cargo.cone.visible = !focus && !live?.placed && p === 'cone'
    const awaitingThrow = live ? live.awaitingThrow : thrown(aim.c) && !!aim.incoming && age < 0
    const lost = live ? live.lost : plan.req.deflection?.lost && age >= plan.req.deflection.duration
    cargo.cube.visible = !focus && !live?.placed && p === 'cube' && !awaitingThrow && !lost
    cargo[p].position.set(data.cargo[0], data.cargo[1], data.cargo[2])
    const cone = cargo.cone
    cone.rotation.set(0, -data.cargoYaw, data.roll, 'YXZ')
    if (p === 'cone') cone.userData.compress(data.insertion)
    else {
      const frame = live ? live.printFrame : viewPlan ? viewPlan.printed : plan.printFrame
      if (frame !== cargoPrint) setCubePrintFrame(cargo.cube, (cargoPrint = frame))
      const face = 'face' in data ? data.face : 0
      cargo.cube.rotation.set(0, face - data.cargoYaw, 0)
      const roll = data.held && !q ? fk(pose, p).pitch * RAD : data.roll
      cargo.cube.userData.grip(data.insertion, roll, 'bank' in data ? data.bank : 0, face)
    }
    if (data.held && !q) {
      // Use the actual hand frame so the pocket, cargo, printed panels and
      // intake view stay together through side bending, lift and braking.
      const [reach, normal] = tool(p)
      const piece = cargo[p]
      hand.localToWorld(piece.position.set(reach, normal, 0))
      if (p === 'cube') {
        piece.quaternion.copy(base.quaternion).multiply(mount.quaternion)
        piece.translateY(-grip(p))
      } else {
        hand.getWorldQuaternion(piece.quaternion)
        piece.rotateZ(Math.PI / 2)
      }
    }
    shade.visible = !focus && !live?.placed && !awaitingThrow && !lost
    shade.position.x = cargo[p].position.x
    shade.position.z = cargo[p].position.z
    shade.material.opacity = 0.3 * clamp(1 - cargo[p].position.y * 2, 0, 1)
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
    // Cone enters between the front pair. A cube enters below them,
    // on the rearward side of the lower front roller. Reverse the pair
    // for that pocket, including its opposite travel during release.
    const rollerAngle = p === 'cube' ? -data.rollerAngle : data.rollerAngle
    rollers.forEach((roller, i) => (roller.rotation.z = (i ? -1 : 1) * rollerAngle))
    return pose
  }
  function draw() {
    control.update()
    if (trails.tickLive(performance.now() / 1000)) changed = true
    if (!changed) return false
    for (const m of targets) m.quaternion.copy(camera.quaternion)
    lights.update(camera, control.target, base.position)
    reflected(camera, () => lights.render(scene, camera))
    annotate()
    changed = false
    return true
  }
  const [, deck] = await Promise.all([robot, deckReady])
  // Reuse the official center bay meshes, following the 22 inch node spacing.
  const sections = [field.clone(), field, field.clone()]
  const grid = group(scene)
  sections.forEach((bay, i) => {
    bay.position.z = (i - 1) * 3 * STEP
    grid.add(bay)
  })
  const perimeter = await createField(scene, grid, high, low)
  const reflected = createReflections(renderer, scene, base, deck, [
    ...Object.values(cargo),
    ...Object.values(waiting),
    cg,
    loadPoint,
    trail,
    dot,
    ...targets,
    shade,
  ])
  lights.bindRobot({ base, upper, lower, hand, cargo })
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
    handoff: (previous: Plan, t: number, next: Plan, base: Plan) => {
      flex.handoff(previous, t, next, base)
      throwCamera.handoff(previous, t, next, base)
    },
    get settling() {
      return flex.settling
    },
    driveArm({ pose, held }: Driver, c: Config, dt: number) {
      flex.step(folded(pose.x, pose.z), pose.yaw, held, c, dt, 0)
    },
    onFree(fn: () => void) {
      onFree = fn
    },
    watch(target: number | 'free' | 'roam') {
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
    teammates(states: AllyState[] | undefined, now: number, times: WeakMap<Placement, number>) {
      carried.forEach((pieces, i) => {
        pieces.cone.visible = pieces.cube.visible = false
        const pickup = states?.[i]?.pickup
        if (!pickup?.piece) return
        const slot = roster.findIndex(robot => robot.team === pickup.team)
        const robot = traffic.group.children[slot]
        if (!robot?.visible) return
        const model = pieces[pickup.piece]
        model.visible = true
        model.quaternion.copy(robot.quaternion)
        // Use the same terrain roll and deck pitch as the folded intake.
        model.position.set(pickup.piece === 'cone' ? 0.213 : 0.248, 0.306, 0)
          .applyQuaternion(robot.quaternion).add(robot.position)
      })
      // A stop identifies a delivery, not an arm trajectory. Show only
      // the final drop over the open post or shelf. The short rebound is
      // a function of simulation time, so pause and rewind are exact.
      for (const [c, model] of onGrid) {
        if (!c.teammate || !c.landing) continue
        const age = Math.max(0, now - (times.get(c) ?? -Infinity))
        const post = c.piece === 'cone' && c.row !== 2
        const height = post ? 0.255 : 0.115
        const fall = Math.sqrt(2 * height / 9.81)
        const rebound = (post ? 0.13 : 0.24) * fall
        const after = age - fall
        const lift = after < 0 ? height - 4.905 * age * age
          : Math.max(0, 4.905 * after * (2 * rebound - after))
        model.position.y = c.landing.cargo[1] + lift
      }
    },
    landing: (plan?: Plan, t = 0) => {
      falling.cone.visible = falling.cube.visible = false
      if (!plan || t >= plan.settled || focus || compare || dynamicsOn) return
      const s = plan.sample(t)
      const piece = falling[plan.c.piece]
      if (plan.c.piece === 'cube' && plan.printFrame !== fallingPrint)
        setCubePrintFrame(piece, (fallingPrint = plan.printFrame))
      piece.visible = true
      piece.position.fromArray(s.cargo)
      const pivot = plan.c.piece === 'cube' ? piece.children[0] : piece
      pivot.rotation.z = s.roll
    },
    dropped: (list: Placement[]) => {
      for (const [pose, model] of looseModels) {
        if (list.some((c) => c.loose === pose)) continue
        looseModels.delete(pose)
        loosePieces.remove(model)
      }
      for (const { piece, loose } of list) {
        if (!loose) continue
        let copy = looseModels.get(loose)
        if (!copy) {
          copy = waiting[piece].clone()
          copy.visible = true
          looseModels.set(loose, copy)
          loosePieces.add(copy)
        }
        copy.position.set(loose.x, loose.y, loose.z)
        copy.rotation.set(0, -loose.yaw, piece === 'cone' ? loose.roll : 0, 'YXZ')
        if (piece === 'cube') {
          setCubePrintFrame(copy, loose.printFrame)
          copy.children[0].rotation.set(loose.bank ?? 0, 0, loose.roll, 'ZXY')
        }
      }
    },
    scores: (list: Placement[], agreement?: readonly number[]) => {
      columns = agreement
      for (const [placement, model] of onGrid) {
        if (list.includes(placement)) continue
        settled.remove(model)
        onGrid.delete(placement)
      }
      occupied.clear()
      for (const c of list) {
        occupied.add(c.row * 9 + (c.section + 1) * 3 + c.col)
        if (onGrid.has(c)) continue
        const v = target(c)
        const copy = waiting[c.piece].clone()
        copy.visible = true
        copy.position.fromArray(c.landing?.cargo ?? [v.x, v.rest, v.z])
        copy.rotation.set(0, 0, 0)
        if (c.piece === 'cube') setCubePrintFrame(copy, c.landing?.printFrame)
        const pivot = c.piece === 'cube' ? copy.children[0] : copy
        pivot.rotation.z = c.landing?.roll ?? 0
        settled.add(copy)
        onGrid.set(c, copy)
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
