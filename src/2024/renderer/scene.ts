import { bindLocalLighting } from '../../../shared/view/rayLighting'
import type { Station } from '../../../shared/view/stations'
import { createReflections, arenaProbe } from '../../../shared/view/reflections'
import { FieldTour, fitViewport, orientAxes } from '../../../shared/view/camera'
import { bumperCloth, bumperWeave } from '../../../shared/view/cloth'
import { FieldInk, thoughts } from './thoughts'
import { Trail, lifetime, maxRings, type Knot } from '../../../shared/view/trails'
import { addMotors, withoutMotors } from './motors'
import { electronics, finishes } from './trim'
import * as T from 'three'
import {
  createStage,
  group,
  physical,
  mesh,
  box,
  texture,
  robotMaterials,
  loadAssembly,
} from '../../../shared/view'
import { createArena, createNote, createTraffic, hookParts } from './arena'
import { photos } from './photos'
import { robot2024 as cad } from '../calibration'
import type { Aim } from '../game'
import type { Frame } from '../replay'
import { LENGTH, WIDTH, SPEAKERS, sign } from '../field'
import { fly, leaving, SHOOTER } from '../notes'
import { encore } from '../robots/encore'

const { sin, cos, PI, max, min, abs, hypot } = Math
const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z)
export const views = [
  'Follow',
  'Field',
  'Overhead',
  'Chase',
  'Orbit',
  'Intake',
  'Shooter',
  'Speaker',
] as const
export type View = (typeof views)[number]
/** Encore's own model in its CAD pose. The test bench draws it too. */
export async function assembleRobot(parent: T.Object3D, meshURL: string) {
  const root = group(parent),
    carriage = group(root, ...cad.shooterPivot)
  const shooter = group(carriage, ...(cad.shooterPivot.map((x) => -x) as [number, number, number]))
  const bodies: Record<string, T.Group> = { base: root, shooter }
  const hooks = group(shooter, ...cad.hookPivot)
  bodies.hook = group(hooks, ...(cad.hookPivot.map((x) => -x) as [number, number, number]))
  const pinion = group(shooter, 0.26124673, 0.30416843)
  bodies.pinions = group(pinion, -0.26124673, -0.30416843)
  const rollers: T.Group[] = []
  function wheel(name: string, parent: T.Group, x: number, y: number) {
    const axle = group(parent, x, y)
    bodies[name] = group(axle, -x, -y)
    rollers.push(axle)
  }
  wheel('roller', root, 0.327, 0.0254)
  for (const [i, [x, y]] of [
    [-0.120358, 0.308666],
    [-0.04953, 0.280562],
    [-0.087542, 0.391369],
    [-0.016714, 0.363265],
  ].entries())
    wheel('fly' + i, shooter, x, y)
  const mats = robotMaterials()
  const data = (window as Window & { assembly?: string }).assembly
  const [parts, panel] = await Promise.all([loadAssembly(meshURL, data), finishes()])
  let deck: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial> | undefined
  for (const { body, surface, geometry } of parts) {
    const print = surface === 'deck' || surface === 'rear'
    const material = print ? panel(geometry, surface === 'deck') : mats[surface].clone()
    material.vertexColors = !print
    const part = mesh(
      bodies[body],
      surface === 'dark' ? withoutMotors(geometry, body) : geometry,
      material,
    )
    part.name = body + ' · ' + surface
    if (surface === 'deck') deck = part as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
  }
  hookParts(hooks, mats.steel, true)
  addMotors(root, 'base')
  addMotors(shooter, 'shooter')
  electronics(root)
  const bumpers = group(root)
  const cloth = bumperCloth(bumperWeave())
  const number = texture(512, 144, (c) => {
    c.fillStyle = '#fff'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.font = '900 148px Arial'
    c.fillText('1414', 256, 80)
  })
  const ink = physical(0xffffff, 0, 0.7, { map: number, alphaTest: 0.4 })
  for (const z of [-1, 1]) {
    box(bumpers, cloth, 0.012, 0.131, z * 0.419, 0.819, 0.133, 0.089, 0.015)
    mesh(bumpers, new T.PlaneGeometry(0.377, 0.114), ink, 0.005, 0.131, z * 0.464).rotation.y =
      z > 0 ? 0 : PI
  }
  box(bumpers, cloth, -0.355, 0.131, 0, 0.089, 0.133, 0.8, 0.015)
  mesh(bumpers, new T.PlaneGeometry(0.377, 0.114), ink, -0.4, 0.131, 0).rotation.y = -PI / 2
  return { root, carriage, shooter, pinion, hooks, rollers, deck, bumpers, cloth }
}
async function createRobot(
  scene: T.Scene,
  renderer: T.WebGLRenderer,
  ready: Promise<unknown>,
  prepare: () => Promise<void>,
) {
  const meshURL = location.pathname.endsWith('/2024') ? './2024/robot.bin' : './robot.bin'
  const [model] = await Promise.all([assembleRobot(scene, meshURL), ready])
  const { root, carriage, shooter, pinion, hooks, rollers, deck, bumpers, cloth } = model
  // The probe draws the whole field. Have its shaders ready first.
  await prepare()
  const reflect = deck
    ? createReflections(LENGTH / 2, WIDTH / 2, renderer, scene, root, deck, [], 0.38)
    : undefined
  if (!reflect) arenaProbe(LENGTH / 2, WIDTH / 2, renderer, scene, root, [])
  // The model's rollers, by the shafts that turn them.
  const shafts = [
    'front lower',
    'flywheel rear lower',
    'flywheel front lower',
    'flywheel rear upper',
    'flywheel front upper',
  ].map((id) => encore.rollers.findIndex((r) => r.id === id))
  let last = 0
  return {
    root,
    reflect,
    bumpers,
    shooter,
    cloth,
    update(g: Frame) {
      const { pose, pitch, hook, treads } = g.home.lead
      root.position.set(...pose.position)
      root.quaternion.set(...pose.rotation)
      cloth.color.set(g.side === 'blue' ? 0x10379a : 0xb01424)
      cloth.sheenColor.set(g.side === 'blue' ? 0x708ddd : 0xff7892)
      carriage.rotation.z = cad.pitch - pitch
      pinion.rotation.z = 8 * carriage.rotation.z
      hooks.rotation.z = -hook
      if (g.time < last) rollers.forEach((r) => (r.rotation.z = 0))
      const dt = max(0, g.time - last)
      rollers.forEach((o, i) => {
        const { inward, radius } = encore.rollers[shafts[i]]
        o.rotation.z += (inward * treads[shafts[i]] * dt) / radius
      })
      last = g.time
    },
  }
}

export async function createScene(host: HTMLElement) {
  const { renderer, scene, camera, lights, controls, station, render, refine, ready, prepare } =
    createStage(host, LENGTH / 2, WIDTH / 2, {
      near: 0.025,
      far: 350,
      minDistance: 0.65,
      maxDistance: 250,
      maxPolarAngle: PI * 0.49,
      enablePan: false,
      hall: { blueAtLeft: true, photos },
    })
  const arena = createArena(scene)
  const robot = await createRobot(scene, renderer, ready, prepare)
  const notes = [createNote(scene)]
  let emitter: T.Group | undefined
  const parts = [
    { body: robot.root, x: 0.327, y: 0.0254, z: 0, radius: 0.0254, half: 0.34, axis: 2 },
    {
      body: robot.shooter,
      x: cad.exit[0],
      y: cad.exit[1],
      z: 0,
      radius: 0.057,
      half: 0.18,
      axis: 2,
    },
    ...[-1, 1].map((side) => ({
      body: robot.shooter,
      x: 0.085,
      y: 0.302,
      z: side * 0.17,
      radius: 0.025,
      half: 0.212,
      axis: 0,
    })),
  ]
  const updateRays = lights.rays
    ? bindLocalLighting(
        robot.root,
        [notes[0].g],
        parts,
        cad.halfWidth,
        () => (emitter ? { kind: 3, object: emitter } : undefined),
        robot.cloth.color,
      )
    : undefined
  const traffic = createTraffic(scene)
  const marker = mesh(
    scene,
    new T.RingGeometry(0.22, 0.25, 48),
    new T.MeshBasicMaterial({ color: 0xffbd69, side: T.DoubleSide }),
  )
  marker.rotation.x = -PI / 2
  marker.castShadow = false
  const arc = new Trail(scene, SHOOTER.maxSpeed)
  const trails: { id: number; history: Knot[]; tube: Trail }[] = []
  const ink = new FieldInk(scene)
  let marks: ReturnType<typeof thoughts> = []
  const layers = {
    labels: false,
    drive: true,
    trace: true,
    predictions: true,
    bumpers: true,
    zones: true,
    decisions: true,
  }
  const labels = host.querySelectorAll<HTMLElement>('.joint')
  const gizmo = host.querySelector<SVGSVGElement>('#xyz')!
  let view: View = 'Follow',
    snap = true,
    previousTime = -1,
    aspect = 1,
    dirty = true,
    zoom = 1
  let watching = '1414'
  const tour = new FieldTour(LENGTH / 2, WIDTH / 2)
  const target = vec(),
    position = vec(),
    aim = vec()
  const { panel } = fitViewport(
    host,
    renderer,
    camera,
    (a) => {
      aspect = a
      dirty = snap = true
    },
    127,
  )
  controls.addEventListener('change', () => (dirty = true))
  const decisions = host.querySelector<HTMLElement>('#decisions')
  const pins: HTMLDivElement[] = []
  const projection = vec()
  function showDecisions(g: Frame) {
    if (!decisions) return
    const w = host.clientWidth,
      h = host.clientHeight
    const occupied: { x: number; y: number; half: number }[] = []
    // Reserve the projected chassis before placing the labels. A close
    // pickup can otherwise put its name directly across the intake.
    const robot = projection.set(g.robot.x, 0.3, g.robot.z).project(camera)
    const rx = (w * (1 + robot.x)) / 2,
      ry = (h * (1 - robot.y)) / 2
    const depth = camera.position.distanceTo(projection.set(g.robot.x, 0.3, g.robot.z))
    const radius = min(86, (0.32 * h * camera.projectionMatrix.elements[5]) / max(0.1, depth))
    const targets = marks
      .filter((m) => m.kind !== 'action')
      .map((m) => {
        const p = projection.set(m.x, 0.04, m.z).project(camera)
        return { x: (w * (1 + p.x)) / 2, y: (h * (1 - p.y)) / 2 }
      })
    for (const [i, option] of marks.entries()) {
      let pin = pins[i]
      if (!pin) {
        pin = document.createElement('div')
        pin.append(document.createElement('span'))
        decisions.append(pin)
        pins.push(pin)
      }
      const action = option.kind === 'action'
      projection.set(option.x, action ? 0.66 : 0.04, option.z)
      const distance = camera.position.distanceTo(projection)
      const p = projection.project(camera)
      pin.hidden = Math.abs(p.z) > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1
      if (pin.hidden) continue
      const x = (w * (1 + p.x)) / 2,
        y = (h * (1 - p.y)) / 2
      pin.className = option.kind
      pin.dataset.tone = option.tone
      const label = pin.firstElementChild as HTMLElement
      if (label.textContent !== option.label) label.textContent = option.label
      const half = min(w / 2, 15 + option.label.length * 3.45)
      // Leave room for the projected bumper below the action label in
      // high views. At driver height the anchor is already above the roof.
      const scale = (0.5 * h * camera.projectionMatrix.elements[5]) / max(0.1, distance)
      const roof = 0.64 * scale * abs(camera.matrixWorld.elements[9])
      const gap = action ? 16 + min(76, roof) : option.chosen ? 34 : 23
      // In a cluster, try beside the ring before moving a label
      // farther away. Keep each target and the robot itself visible.
      const fits = (u: number, v: number) =>
        v >= 14 &&
        v <= h - 14 &&
        (abs(rx - u) > half + radius || abs(ry - v) > radius + 12) &&
        !targets.some((t) => abs(t.x - u) < half + 10 && abs(t.y - v) < 21) &&
        !occupied.some((q) => abs(q.x - u) < half + q.half + 3 && abs(q.y - v) < 27)
      const center = max(half, min(w - half, x))
      const candidates = [
        [center, y - gap],
        [center, y + gap],
        [x + half + gap, y],
        [x - half - gap, y],
      ]
      for (const extra of [28, 56])
        candidates.push([center, y - gap - extra], [center, y + gap + extra])
      const position = candidates.find(([u, v]) => u >= half && u <= w - half && fits(u, v))
      pin.hidden = !position
      if (!position) continue
      const [cx, cy] = position
      occupied.push({ x: cx, y: cy, half })
      pin.style.transform = 'translate(' + x + 'px,' + y + 'px)'
      label.style.transform =
        'translate(' + (cx - x) + 'px,' + (cy - y) + 'px) translate(-50%,-50%)'
      pin.style.height = max(0, hypot(cx - x, cy - y) - 10) + 'px'
      pin.style.setProperty('--bearing', Math.atan2(x - cx, cy - y) + 'rad')
    }
    for (let i = marks.length; i < pins.length; i++) pins[i].hidden = true
  }
  function overlays(g: Frame) {
    const b = g.robot
    traffic.update(g)
    marks = layers.decisions ? thoughts(g) : []
    ink.show(g, layers, traffic.roster, marks)
    // All six robots can release at once. Retain a short
    // independent history for each Note and recycle the tubes after fadeout.
    for (const entry of trails) {
      const h = entry.history
      while (h.length && (h.length >= maxRings || h[0].t < g.time - lifetime)) h.shift()
    }
    for (const note of g.notes) {
      if (note.state === 'floor' || note.state === 'scored') continue
      let entry = trails.find((t) => t.id === note.id) ?? trails.find((t) => !t.history.length)
      if (!entry) {
        entry = { id: note.id, history: [], tube: new Trail(scene, SHOOTER.maxSpeed) }
        trails.push(entry)
      }
      entry.id = note.id
      const point = vec(note.x, note.y, note.z)
      if (entry.history.at(-1)?.t !== g.time) entry.history.push({ t: g.time, point, cargo: true })
    }
    for (const { tube, history } of trails) tube.show(layers.trace ? history : [], g.time, false)
    const points: Knot[] = []
    if (layers.trace && g.held && g.speed > 2) {
      // Where the robot expects its Note to go, not where it will.
      const shot = leaving(b, g.pitch, g.speed)
      const dt = g.solution.time / 36
      for (let i = 0; i <= 36; i++) {
        points.push({ point: vec(shot.x, shot.y, shot.z), t: i * dt, cargo: true })
        fly(shot, dt)
      }
    }
    arc.show(points, 0, true)
  }
  await prepare()
  const draw = (g: Frame, seconds: number, goal: Aim) => {
    const watched = g.peerPlayers[Number(watching)] ?? g.home.lead
    const b = watched.body,
      s = sign(g.side)
    const elapsed = previousTime < 0 ? 0 : max(0, g.time - previousTime)
    if (g.time !== previousTime || snap) {
      dirty = true
      previousTime = g.time
      robot.update(g)
      robot.bumpers.visible = layers.bumpers
      marker.visible = layers.trace && (g.liveDrive ? goal : g.target) === 'pass'
      marker.position.set(g.passTarget.x, 0.023, g.passTarget.z)
      overlays(g)
      const visible = g.notes
      while (notes.length < visible.length) notes.push(createNote(scene))
      emitter = undefined
      notes.forEach(({ g: obj, shade, bend }, i) => {
        const n = visible[i]
        shade.visible = obj.visible = !!n
        if (!n) return
        if (n === g.held) emitter = obj
        obj.position.set(n.x, n.y, n.z)
        obj.quaternion.set(...n.rotation)
        bend(n.bend)
        shade.position.set(n.x, 0.007, n.z)
        shade.scale.setScalar(1 / (1 + n.y * 2))
      })
    }
    if (!station.locked && (view !== 'Orbit' || camera.position.lengthSq() < 0.001)) {
      const portrait = max(1, 1.24 / aspect)
      const moving = g.time > 0.02 || b !== g.robot
      target.set(b.x, 0.32 + watched.pose.position[1], b.z)
      if (watching === 'roam') {
        const shot = tour.sample(elapsed, aspect)
        target.set(shot.x, 0.46, shot.z)
        position.set(shot.dx, shot.dy, shot.dz).add(target)
      } else if (view === 'Field' || view === 'Overhead') {
        const flat = view === 'Overhead'
        const dist = max(5.05, 9.2 / aspect) / Math.tan((camera.fov * PI) / 360) + (flat ? 0 : 3.5)
        target.set(LENGTH / 2, 0, WIDTH / 2)
        position.set(target.x, dist * (flat ? 1 : 0.79), target.z + (flat ? 0.001 : dist * 0.61))
      } else if (view === 'Speaker') {
        const sp = SPEAKERS[g.side]
        target.set(sp.x, 1.22, sp.z)
        position
          .set(4 * s, 1.8, 2.1)
          .multiplyScalar(portrait)
          .add(target)
      } else if (view === 'Chase' || view === 'Intake' || view === 'Shooter') {
        const k = view === 'Chase' ? -3 : view === 'Intake' ? 1.42 : -1.56
        position
          .set(k * cos(b.yaw), view === 'Chase' ? 1.9 : 0.59, k * sin(b.yaw))
          .multiplyScalar(portrait)
          .add(target)
      } else {
        position
          .set((moving ? 1.65 : 1.52) * s, moving ? 3.8 : 1.04, moving ? 3.35 : 1.51)
          .multiplyScalar(min(2.5, portrait))
          .add(target)
      }
      const delta = position
        .sub(target)
        .multiplyScalar(zoom)
        .clampLength(controls.minDistance, controls.maxDistance)
      aim.copy(camera.position).sub(controls.target)
      if (snap || aim.distanceToSquared(delta) > 0.000001 || !controls.target.equals(target)) {
        aim.lerp(delta, snap ? 1 : 1 - Math.exp(-seconds * 6))
        controls.target.copy(target)
        camera.position.copy(aim.add(target))
        dirty = true
      }
    }
    snap = false
    if (!station.locked) controls.update()
    if (!dirty) {
      refine()
      return false
    }
    dirty = false
    camera.updateMatrixWorld()
    arena(g.match, camera, b, g.away?.match, layers.zones)
    render(robot.reflect, updateRays)
    showDecisions(g)
    if (layers.labels) {
      orientAxes(gizmo, camera)
      const points = [vec(cad.intakeX, cad.intakeY), vec(...cad.shooterPivot), vec(-0.2, 0.2, 0.14)]
      labels.forEach((el, i) => {
        const p = points[i].applyMatrix4(robot.root.matrixWorld).project(camera)
        el.hidden = Math.abs(p.z) > 1
        el.classList.toggle('left', p.x > 0)
        el.style.transform =
          'translate(' +
          (host.clientWidth * (1 + p.x)) / 2 +
          'px,' +
          (host.clientHeight * (1 - p.y)) / 2 +
          'px)'
      })
    }
    return true
  }
  return {
    draw,
    controls,
    panel,
    layers,
    subjects: traffic.roster.map((r) => r.team),
    refresh() {
      snap = true
    },
    pin(where: Station) {
      watching = 'free'
      station.pin(where)
      snap = dirty = true
    },
    setView(v: View, subject: string) {
      station.pin()
      watching = subject
      view = v
      snap = true
      zoom = 1
    },
    zoom(factor: number) {
      if (station.locked) {
        station.zoom(factor)
        dirty = true
        return
      }
      if (view === 'Orbit')
        camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target)
      else zoom = T.MathUtils.clamp(zoom * factor, 0.5, 2)
      snap = true
    },
    reset() {
      snap = true
      previousTime = -1
      trails.forEach((t) => (t.history.length = 0))
    },
    forward() {
      const p = controls.target.clone().sub(camera.position)
      p.y = 0
      return p.normalize()
    },
  }
}
