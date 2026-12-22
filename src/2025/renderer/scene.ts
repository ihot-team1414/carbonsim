import * as T from 'three'
import { createStage, mesh, physical } from '../../../shared/view'
import { FieldTour, fitViewport, orientAxes } from '../../../shared/view/camera'
import { FieldInk } from '../../../shared/view/predictions'
import { staticShadows } from '../../../shared/view/shadows'
import type { Station } from '../../../shared/view/stations'
import { DriveRibbon } from '../../../shared/view/trails'
import { design } from '../design'
import { atollLimits } from '../drivetrain'
import { BOUNDS, LENGTH, REEFS, STATIONS, WIDTH, sides, sign } from '../field'
import type { Frame } from '../replay'
import { createArena, createPieces, createTraffic, floorIrradiance } from './arena'
import { createRobot } from './robot'
import { CoralTrail } from './trail'

const { PI, abs, cos, hypot, max, min, sin } = Math
const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z)
export const views = [
  'Follow',
  'Field',
  'Overhead',
  'Chase',
  'Orbit',
  'Tool',
  'Intake',
  'Reef',
  'Barge',
] as const
export type View = (typeof views)[number]
/** Views close enough to show a Coral moving through the robot. */
export const robotViews: readonly View[] = ['Follow', 'Chase', 'Orbit', 'Tool', 'Intake', 'Reef']

// Distance inside the walls and the station panels.
function roomAt(p: { x: number; z: number }) {
  return min(
    p.x,
    LENGTH - p.x,
    p.z,
    WIDTH - p.z,
    ...sides.flatMap((side) =>
      STATIONS[side].map(({ center: c, inward: n }) => (p.x - c.x) * n.x + (p.z - c.z) * n.z),
    ),
  )
}

export async function createScene(host: HTMLElement) {
  const { renderer, scene, camera, controls, station, render } = createStage(
    host,
    LENGTH / 2,
    WIDTH / 2,
    floorIrradiance,
    {
      near: 0.03,
      far: 350,
      minDistance: 0.6,
      maxDistance: 250,
      maxPolarAngle: PI * 0.49,
      enablePan: false,
      hall: { blueAtLeft: true },
    },
  )
  const arena = await createArena(scene)
  const robot = await createRobot(scene, renderer)
  const pieces = createPieces(scene)
  const traffic = createTraffic(scene)
  staticShadows(scene, arena.structures)
  const ink = new FieldInk(scene, {
    halfWidth: design.half,
    halfLength: design.nose,
    bounds: BOUNDS,
  })
  const trail = new CoralTrail(scene)
  const ribbon = new DriveRibbon(scene, atollLimits.maxSpeed)
  ribbon.mesh.name = 'Planned drive'
  // Where the pilot believes the robot is.
  const ghost = mesh(
    scene,
    new T.RingGeometry(0.035, 0.05, 32).rotateX(-PI / 2),
    physical(0x9df0d8, 0, 0.6, { emissive: 0x4fd8b4, emissiveIntensity: 0.8 }),
  )
  ghost.castShadow = false

  const layers = {
    decisions: true,
    drive: true,
    zones: true,
    predictions: true,
    bumpers: true,
    pose: false,
    trail: true,
  }
  const decisions = host.querySelector<HTMLElement>('#decisions')
  const gizmo = host.querySelector<SVGSVGElement>('#xyz')
  const pins: HTMLDivElement[] = []
  let view: View = 'Follow',
    snap = true,
    previous = -1,
    aspect = 1,
    dirty = true,
    zoom = 1,
    watching = '1414',
    bearing = 0,
    flank = 1
  const tour = new FieldTour(LENGTH / 2, WIDTH / 2)
  const target = vec(),
    position = vec(),
    aim = vec(),
    projection = vec()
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

  function marks(g: Frame) {
    if (!layers.decisions || g.liveDrive || g.phase === 'done') return []
    const list = g.options.slice(0, 3).map((o) => ({ ...o, kind: o.chosen ? 'chosen' : 'option' }))
    // The robot's own label says what it is doing now.
    return [
      ...list.filter((o) => o.chosen),
      {
        x: g.robots[0].x,
        z: g.robots[0].z,
        label: g.robots[0].action,
        chosen: false,
        kind: 'action',
      },
      ...list.filter((o) => !o.chosen),
    ]
  }
  function showDecisions(g: Frame, list: ReturnType<typeof marks>) {
    if (!decisions) return
    const w = host.clientWidth,
      h = host.clientHeight
    const taken: { x: number; y: number; half: number }[] = []
    list.forEach((option, i) => {
      let pin = pins[i]
      if (!pin) {
        pin = document.createElement('div')
        pin.append(document.createElement('span'))
        decisions.append(pin)
        pins.push(pin)
      }
      const action = option.kind === 'action'
      const top = action ? max(0.75, g.atoll.elevator + 0.5) : 0.05
      const p = projection.set(option.x, top, option.z).project(camera)
      const x = (w * (1 + p.x)) / 2,
        y = (h * (1 - p.y)) / 2
      const label = pin.firstElementChild as HTMLElement
      if (label.textContent !== option.label) label.textContent = option.label
      const half = 15 + option.label.length * 3.5
      const spots = [y - (action ? 18 : 34), y + 34, y - 62, y + 62]
      const cy = spots.find(
        (v) =>
          v > 74 &&
          v < h - 14 &&
          !taken.some((t) => abs(t.x - x) < t.half + half + 4 && abs(t.y - v) < 27),
      )
      pin.hidden = abs(p.z) > 1 || x < half || x > w - half || y < 0 || y > h || cy === undefined
      if (pin.hidden || cy === undefined) return
      taken.push({ x, y: cy, half })
      pin.className = option.kind
      pin.dataset.tone = option.chosen ? 'score' : action ? 'drive' : 'alternative'
      pin.style.transform = `translate(${x}px,${y}px)`
      label.style.transform = `translate(0,${cy - y}px) translate(-50%,-50%)`
      pin.style.height = max(0, abs(cy - y) - 10) + 'px'
      pin.style.setProperty('--bearing', (cy < y ? PI : 0) + 'rad')
    })
    for (let i = list.length; i < pins.length; i++) pins[i].hidden = true
  }

  function frameCamera(g: Frame, seconds: number, elapsed: number) {
    const index = max(
      0,
      g.robots.findIndex((r) => r.name === watching),
    )
    const b = g.robots[index] ?? g.robots[0]
    const s = sign(g.side)
    const portrait = max(1, 1.24 / aspect)
    const own = index === 0
    const tall = own ? g.atoll.elevator : 0.4 + b.mast
    target.set(b.x, 0.45 + b.rise + 0.35 * max(0, tall - 0.6), b.z)
    const reef = REEFS[g.side]
    if (watching === 'roam') {
      const shot = tour.sample(elapsed, aspect)
      target.set(shot.x, 0.6, shot.z)
      position.set(shot.dx, shot.dy, shot.dz).add(target)
    } else if (view === 'Field' || view === 'Overhead') {
      const flat = view === 'Overhead'
      const dist = max(4.9, 9.4 / aspect) / Math.tan((camera.fov * PI) / 360) + (flat ? 0.6 : 2.6)
      target.set(LENGTH / 2, 0, WIDTH / 2)
      position.set(target.x, dist * (flat ? 1 : 0.74), target.z + (flat ? 0.001 : dist * 0.67))
    } else if (view === 'Reef') {
      target.set(reef.x, 0.95, reef.z)
      position
        .set(3.4 * s, 2.1, 4.1)
        .multiplyScalar(portrait)
        .add(target)
    } else if (view === 'Barge') {
      // Side-on to the Cages. Closes in on a robot that is climbing.
      const near = abs(b.x - LENGTH / 2) < 1.6
      target.set(
        LENGTH / 2 - (near ? 0.35 * s : 0),
        near ? 0.75 : 1,
        near ? b.z : WIDTH / 2 - s * 2.1,
      )
      position
        .set((near ? -1.3 : -5.2) * s, near ? 0.35 : 1.4, (near ? 3.2 : 2.9) * s)
        .multiplyScalar(portrait)
        .add(target)
    } else if (view === 'Chase') {
      position
        .set(-3.3 * cos(b.yaw), 1.9, -3.3 * sin(b.yaw))
        .multiplyScalar(portrait)
        .add(target)
    } else if (view === 'Tool') {
      // Ahead of the robot on its scoring side, at the height of the tool.
      const angle = b.yaw - 0.42
      target.x += 0.25 * sin(b.yaw)
      target.z -= 0.25 * cos(b.yaw)
      target.y = 0.2 + (own ? max(0.35, g.atoll.elevator * 0.92) : 0.5) + b.rise
      position
        .set(2.5 * cos(angle), 0.55, 2.5 * sin(angle))
        .multiplyScalar(portrait)
        .add(target)
    } else if (view === 'Intake') {
      // Beside the front bumper, on whichever side is farther from a wall.
      target.x += 0.35 * cos(b.yaw)
      target.z += 0.35 * sin(b.yaw)
      target.y = 0.28
      const spot = (side: number) => ({
        x: target.x + 1.9 * cos(b.yaw + side * 1.3),
        z: target.z + 1.9 * sin(b.yaw + side * 1.3),
      })
      const room = (side: number) => roomAt(spot(side))
      if (snap || room(-flank) > room(flank) + 0.6) flank = room(1) > room(-1) ? 1 : -1
      const eye = spot(flank)
      position
        .set(eye.x - target.x, 1.2, eye.z - target.z)
        .multiplyScalar(portrait)
        .add(target)
    } else {
      // Look across the robot toward the middle of the field.
      const away = Math.atan2(b.z - WIDTH / 2, b.x - reef.x)
      // Near the Barge, stay on the robot's own side of the truss and the nets.
      const near = 1 - T.MathUtils.smoothstep(abs(b.x - LENGTH / 2), 3, 4.4)
      const open = own ? away * 0.35 + (s > 0 ? 1.05 : 2.1) : 1.2
      const want = open + ((b.x < LENGTH / 2 ? 2.35 : 0.8) - open) * near
      bearing += (want - bearing) * (snap ? 1 : 1 - Math.exp(-seconds * 0.8))
      position
        .set(3.1 * cos(bearing), 2.35, 3.1 * sin(bearing))
        .multiplyScalar(min(2.4, portrait))
        .add(target)
    }
    const delta = position
      .sub(target)
      .multiplyScalar(zoom)
      .clampLength(controls.minDistance, controls.maxDistance)
    aim.copy(camera.position).sub(controls.target)
    if (snap || aim.distanceToSquared(delta) > 1e-6 || !controls.target.equals(target)) {
      const ease = snap ? 1 : 1 - Math.exp(-seconds * 5)
      aim.lerp(delta, ease)
      // Follow height changes gently so a fast lift does not jerk the frame.
      const y = snap ? target.y : controls.target.y + (target.y - controls.target.y) * ease
      controls.target.set(target.x, y, target.z)
      camera.position.copy(aim.add(controls.target))
      // Stay above the carpet and under the lights.
      camera.position.y = max(0.12, camera.position.y)
      dirty = true
    }
  }

  const draw = (g: Frame, seconds: number) => {
    const elapsed = previous < 0 ? 0 : max(0, g.time - previous)
    const list = marks(g)
    if (g.time !== previous || snap) {
      dirty = true
      previous = g.time
      robot.update(g)
      robot.bumpers.visible = layers.bumpers
      pieces.update(g)
      traffic.update(g)
      arena.update(g, layers.zones)
      ghost.visible = layers.pose && !g.liveDrive
      ghost.position.set(g.pose.x, 0.02, g.pose.z)
      ink.show({
        roster: traffic.roster,
        marks: list,
        estimate: layers.predictions ? g.estimate : undefined,
      })
      trail.update(g, layers.trail)
      const r = g.robots[0]
      if (layers.drive && g.path.length > 1 && g.phase !== 'done')
        ribbon.plan(
          { x: r.x, z: r.z, speed: hypot(r.vx, r.vz) },
          g.path.slice(1),
          atollLimits.acceleration,
          4.8,
        )
      else {
        ribbon.reset()
        ribbon.show(false)
      }
    }
    if (!station.locked && (view !== 'Orbit' || camera.position.lengthSq() < 0.001))
      frameCamera(g, seconds, elapsed)
    snap = false
    if (!station.locked) controls.update()
    if (!dirty) return false
    dirty = false
    camera.updateMatrixWorld()
    render()
    showDecisions(g, list)
    if (gizmo) orientAxes(gizmo, camera)
    return true
  }
  return {
    draw,
    scene,
    camera,
    renderer,
    controls,
    panel,
    layers,
    subjects: traffic.roster.map((r) => r.team),
    refresh() {
      snap = true
    },
    /** Feed the trail without drawing, so a seek starts with its history. */
    warm(g: Frame) {
      trail.update(g, false)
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
      else zoom = T.MathUtils.clamp(zoom * factor, 0.4, 2.2)
      snap = true
    },
    reset() {
      snap = true
      previous = -1
      trail.clear()
    },
    forward() {
      const p = controls.target.clone().sub(camera.position)
      p.y = 0
      return p.normalize()
    },
  }
}
