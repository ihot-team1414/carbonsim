import { defaultLimits } from '../../shared/physics'
import { bindLocalLighting } from '../../shared/view/rayLighting'
import { stageLighting } from '../../shared/view/stage'
import { createReflections, arenaProbe } from '../../shared/view/reflections'
import { FieldTour, fitViewport, orientAxes } from '../../shared/view/camera'
import { bumperCloth, bumperWeave } from '../../shared/view/cloth'
import { Predictions } from '../../shared/view/predictions'
import { DriveRibbon, Trail, lifetime, maxRings, type Knot } from '../../shared/view/trails'
import { electronics, finishes } from './trim'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  createRenderer,
  group,
  physical,
  mesh,
  box,
  shadow,
  texture,
  robotMaterials,
  loadAssembly,
} from '../../shared/view'
import { createArena, createNote, createTraffic, floorIrradiance } from './arena'
import { robot2024 as cad } from './calibration'
import type { Aim } from './game'
import { lift, type Frame } from './replay'
import { LENGTH, WIDTH, SPEAKERS, sign } from './field'
import { release, SHOOTER } from './notes'

const { sin, cos, PI, max, min } = Math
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
async function createRobot(scene: T.Scene, renderer: T.WebGLRenderer) {
  const root = group(scene),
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
  const meshURL = location.pathname.endsWith('/2024') ? './2024/robot.bin' : './robot.bin'
  const [parts, panel] = await Promise.all([loadAssembly(meshURL, data), finishes()])
  let deck: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial> | undefined
  for (const { body, surface, geometry } of parts) {
    const print = surface === 'deck' || surface === 'rear'
    const material = print ? panel(geometry, surface === 'deck') : mats[surface].clone()
    material.vertexColors = !print
    const part = mesh(bodies[body], geometry, material)
    part.name = body + ' · ' + surface
    if (surface === 'deck') deck = part as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
  }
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
  const shade = shadow(scene, 1.6, 1.6, 0.42)
  const reflect = deck
    ? createReflections(LENGTH / 2, WIDTH / 2, renderer, scene, root, deck, [shade], 0.38)
    : undefined
  if (!reflect) arenaProbe(LENGTH / 2, WIDTH / 2, renderer, scene, root, [shade])
  let last = 0
  return {
    root,
    reflect,
    bumpers,
    shooter,
    cloth,
    update(g: Frame) {
      const b = g.robot
      root.position.set(b.x, g.climb * 0.26, b.z)
      root.rotation.y = -b.yaw
      cloth.color.set(g.side === 'blue' ? 0x1542b0 : 0xc3172a)
      cloth.sheenColor.set(g.side === 'blue' ? 0x708ddd : 0xff7892)
      shade.position.set(b.x, 0.005, b.z)
      carriage.rotation.z = cad.pitch - g.pitch
      pinion.rotation.z = 8 * carriage.rotation.z
      hooks.rotation.z = -1.3 * g.climb
      if (g.time < last) rollers.forEach((r) => (r.rotation.z = 0))
      const dt = max(0, g.time - last)
      rollers.forEach(
        (o, i) =>
          (o.rotation.z += dt * (i ? ((i < 3 ? 1 : -1) * g.speed) / 0.0254 : -g.intake * 41)),
      )
      last = g.time
    },
  }
}

export async function createScene(host: HTMLElement) {
  const renderer = createRenderer(host)
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(32, 1, 0.025, 350)
  const lights = stageLighting(scene, renderer, LENGTH / 2, WIDTH / 2, floorIrradiance)
  const arena = createArena(scene)
  const robot = await createRobot(scene, renderer)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.maxPolarAngle = PI * 0.49
  controls.minDistance = 0.65
  controls.maxDistance = 250
  controls.enablePan = false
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
        lights.carpet,
        lights.carpetShadows,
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
  const route = new Trail(scene, defaultLimits.maxSpeed),
    arc = new Trail(scene, SHOOTER.maxSpeed)
  const trails: { id: number; history: Knot[]; tube: Trail }[] = []
  const drive = new DriveRibbon(scene, defaultLimits.maxSpeed)
  const cones = new Predictions(scene, traffic.roster)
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
  const decisions = host.querySelector<HTMLElement>('#decisions')!
  const pins: HTMLDivElement[] = []
  const projection = vec()
  function showDecisions(g: Frame) {
    const options = layers.decisions && !g.liveDrive ? g.insight.options : []
    const w = host.clientWidth,
      h = host.clientHeight
    const occupied: { x: number; z: number }[] = []
    // Keep the selected label legible when several pickups are close together.
    for (const [i, option] of [...options]
      .sort((a, b) => Number(b.chosen) - Number(a.chosen))
      .entries()) {
      let pin = pins[i]
      if (!pin) {
        pin = document.createElement('div')
        pin.append(document.createElement('span'))
        decisions.append(pin)
        pins.push(pin)
      }
      const p = projection.set(option.x, 0.07, option.z).project(camera)
      pin.hidden = Math.abs(p.z) > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1
      if (pin.hidden) continue
      const x = (w * (1 + p.x)) / 2,
        z = (h * (1 - p.y)) / 2
      pin.style.transform = 'translate(' + x + 'px,' + z + 'px)'
      pin.classList.toggle('chosen', option.chosen)
      const label = pin.firstElementChild as HTMLElement
      label.hidden = occupied.some((q) => Math.abs(q.x - x) < 100 && Math.abs(q.z - z) < 34)
      if (!label.hidden) occupied.push({ x, z })
      if (label.textContent !== option.label) label.textContent = option.label
    }
    for (let i = options.length; i < pins.length; i++) pins[i].hidden = true
  }
  function overlays(g: Frame) {
    const b = g.robot
    drive.point(b.x, b.z, Math.hypot(b.vx, b.vz))
    drive.show(layers.drive, undefined, Infinity, 0.49)
    route.show(
      layers.drive
        ? g.path.map((p, i) => ({ point: vec(p.x, 0.028, p.z), cargo: false, t: i }))
        : [],
      0,
      true,
    )
    traffic.update(g)
    cones.show(layers.predictions && g.traffic ? g.estimate : undefined, [], true)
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
      const point = vec(note.x, note.y + note.lift * 0.26, note.z)
      if (entry.history.at(-1)?.t !== g.time) entry.history.push({ t: g.time, point, cargo: true })
    }
    for (const { tube, history } of trails) tube.show(layers.trace ? history : [], g.time, false)
    const points: Knot[] = []
    if (layers.trace && g.held && g.speed > 2) {
      const shot = { ...g.held }
      release(shot, b, g.pitch, g.speed)
      for (let i = 0; i <= 36; i++) {
        const t = (g.solution.time * i) / 36
        points.push({
          point: vec(
            shot.x + t * shot.vx,
            shot.y + t * shot.vy - 4.903325 * t * t,
            shot.z + t * shot.vz,
          ),
          t,
          cargo: true,
        })
      }
    }
    arc.show(points, 0, true)
  }
  const draw = (g: Frame, seconds: number, goal: Aim) => {
    const b = g.peers[Number(watching)] ?? g.robot,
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
      notes.forEach(({ g: obj, shade }, i) => {
        const n = visible[i]
        shade.visible = obj.visible = !!n
        if (!n) return
        if (n === g.held) emitter = obj
        obj.position.set(n.x, n.y + n.lift * 0.26, n.z)
        obj.rotation.set(0, -n.yaw, n.pitch, 'YZX')
        obj.rotateY(n.spin)
        shade.position.set(n.x, 0.007, n.z)
        shade.scale.setScalar(1 / (1 + n.y * 2))
      })
    }
    if (view !== 'Orbit' || camera.position.lengthSq() < 0.001) {
      const portrait = max(1, 1.24 / aspect)
      const moving = g.time > 0.02 || b !== g.robot
      target.set(b.x, 0.32 + lift(g, b) * 0.26, b.z)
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
    controls.update()
    if (!dirty) return false
    dirty = false
    camera.updateMatrixWorld()
    arena(g.match, camera, b, g.away?.match, layers.zones)
    lights.update(camera, controls.target)
    updateRays?.()
    const beauty = () => lights.render(scene, camera)
    if (robot.reflect) robot.reflect(camera, beauty)
    else beauty()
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
    setView(v: View, subject: string) {
      watching = subject
      view = v
      snap = true
      zoom = 1
    },
    zoom(factor: number) {
      if (view === 'Orbit')
        camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target)
      else zoom = T.MathUtils.clamp(zoom * factor, 0.5, 2)
      snap = true
    },
    reset() {
      snap = true
      previousTime = -1
      drive.reset()
      trails.forEach((t) => (t.history.length = 0))
      cones.show(undefined, [])
    },
    forward() {
      const p = controls.target.clone().sub(camera.position)
      p.y = 0
      return p.normalize()
    },
  }
}
