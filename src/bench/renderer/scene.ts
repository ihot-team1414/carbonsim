// The stage of the bench. It draws a sample of the simulation and answers where
// a pointer lands. It holds no state of the experiment.
import * as T from 'three'
import {
  dents,
  solidPoses,
  type PieceSpec,
  type Pose,
  type TrackedPiece,
  type TrackedRobot,
  type Vec3,
} from '../../../shared/physics/rigid'
import type { CompressionShape } from '../../../shared/physics/rigid/compression'
import { conjugate, dot, rotate } from '../../../shared/physics/rigid/math'
import { support } from '../../../shared/physics/rigid/support'
import { treadShape } from '../../../shared/robot/treadGeometry'
import { createFrcMaterials } from '../../../shared/view/frcMaterials'
import { photosReady } from '../../../shared/view/photo'
import { createStage } from '../../../shared/view/renderer'
import { staticShadows } from '../../../shared/view/shadows'
import { onPiece, type Facts } from '../explain'
import type { FlightInspection } from '../flight'
import { fieldOf, type FieldChoice, type Place } from '../fields'
import type { Piece } from '../pieces'
import type { Robot } from '../robots'
import { importedField } from './imported'
import { layCarpet, loadField, photos } from './kits'
import { PieceKit, type PieceView } from './pieceView'
import { loadRobotView, type RobotView } from './robotView'
import type { FieldView } from './view'
import {
  disposeOutlines,
  fixtureOutlines,
  robotOutline,
  solidsOutline,
  type LinkedView,
} from './shapes'

const V = T.Vector3
export const views = ['Robot', 'Intake', 'Side', 'Top'] as const
export type View = (typeof views)[number]
/** Offsets from what the camera watches, for a robot facing +X. From beside it,
 *  the piece is on the right and driving at it is a push to the right. */
const eyes: Record<View, readonly [number, number, number]> = {
  Robot: [0.8, 1.35, 3.45],
  Intake: [0.42, 0.3, 1.35],
  Side: [0, 0.18, 3.6],
  Top: [0, 4.6, 0.01],
}
export type Frame = {
  time: number
  pieces: readonly TrackedPiece[]
  robot: TrackedRobot
  fixtures?: Record<string, Pose>
  /** The assembled robot can have different rails and treads from its CAD. */
  robotSpec?: Robot['spec']
  /** Per-specimen contact geometry and compression, in actual metres. */
  specs?: ReadonlyMap<number, PieceSpec>
  compression?: ReadonlyMap<number, CompressionShape>
  /** The piece in question, with what is known about it. */
  focus?: { id: number; facts: Facts }
  flight?: FlightInspection
  seconds: number
}
/** A force as an arrow on the page, from its tail to its tip, in CSS pixels. */
export type Label = { index: number; text: string; tail: [number, number]; tip: [number, number] }
type Pixel = [number, number]
export type FlightPath = {
  id: number
  index: number
  center: Pixel
  radius: number
  past: Pixel[]
  future: Pixel[]
}

const white = new T.MeshBasicMaterial({ color: 0xf2f2f2, depthTest: false, transparent: true })

export async function createScene(host: HTMLElement) {
  const stage = createStage(host, 0, 0, {
    near: 0.02,
    far: 150,
    minDistance: 0.25,
    maxDistance: 26,
    maxPolarAngle: Math.PI * 0.497,
    enablePan: true,
    dampingFactor: 0.13,
    hall: { photos },
  })
  const { scene, camera, controls, renderer } = stage
  // Fields keep their own coordinates. Slide the whole world under the lamps.
  const world = new T.Group()
  scene.add(world)
  let changed = true
  let place = fieldOf('empty')
  let field: FieldView | undefined
  let robotView: RobotView | undefined
  let robot: Robot | undefined
  let assembly: Robot['spec'] | undefined
  let outlineView: LinkedView | undefined
  let shapes = false
  let fixtures: ReturnType<typeof fixtureOutlines> | undefined
  let fixturePoses: Frame['fixtures']

  const paint = createFrcMaterials()
  const kit = new PieceKit(paint)
  const pieces = new Map<number, { view: PieceView; kind: string; outline: T.Group }>()
  let catalog: ReadonlyMap<string, Piece> = new Map()

  let forces = true

  const marker = new T.Mesh(
    new T.RingGeometry(0.055, 0.062, 48).rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    }),
  )
  marker.position.y = 0.004
  marker.visible = false
  world.add(marker)

  let ghost: PieceView | undefined
  const stem = new T.Mesh(new T.CylinderGeometry(0.0015, 0.0015, 1, 6), white)
  stem.visible = false
  world.add(stem)

  // Camera -----------------------------------------------------------------
  let view: View = 'Robot'
  const watched = new V()
  let locked = false
  const wanted = new V()
  let framing = 1
  function observerAt(state: TrackedRobot) {
    if (view !== 'Robot') return
    const observer = place.observer
    if (observer?.station) {
      const { target, station } = observer
      const [x, , z] = state.links.base.position
      if (
        assembly?.id !== station.robot ||
        Math.hypot(x - target[0], z - target[2]) > station.radius
      )
        return
    }
    return observer
  }
  // Allow the operator to orbit and zoom while tracking a tall elevator.
  // Scale the current distance by the change in span, preserving their zoom.
  function span(state: TrackedRobot, focus?: Vec3) {
    if (view !== 'Robot' && view !== 'Side') return 0
    const floor = state.links.base.position[1]
    let ceiling = Math.max(floor + 1.25, focus?.[1] ?? floor)
    for (const link of Object.values(state.links)) ceiling = Math.max(ceiling, link.position[1])
    // A lift's frame can start at the floor and the arm's at its pivot.
    // Frame the actual rails and treads, including tilted or flexed links.
    if (assembly) {
      const up: Vec3 = [0, 1, 0]
      for (const part of assembly.colliders) {
        const link = state.links[part.link]
        const axis = rotate(conjugate(link.rotation), up)
        const top = support(
          part.shape,
          part.rotation ? rotate(conjugate(part.rotation), axis) : axis,
        )
        ceiling = Math.max(ceiling, link.position[1] + dot(part.at, axis) + top)
      }
      for (const shaft of assembly.rollers) {
        const link = state.links[shaft.link]
        const axis = rotate(conjugate(link.rotation), up)
        const y = link.position[1] + dot(shaft.at, axis)
        const direction =
          shaft.treads && shaft.rotation ? rotate(shaft.rotation, shaft.axis) : shaft.axis
        const slope = dot(direction, axis)
        const radial = Math.sqrt(Math.max(0, 1 - slope * slope))
        for (const [i, offset] of shaft.wheels.entries()) {
          const { radius, halfHeight } = treadShape(shaft, i)
          const edge = radius * radial + Math.abs(slope) * halfHeight
          ceiling = Math.max(ceiling, y + slope * offset + edge)
        }
      }
    }
    const observer = observerAt(state)
    if (observer) ceiling = Math.max(ceiling, observer.target[1] * 2)
    return Math.min(4, ceiling - floor)
  }
  function scaleFor(height: number, state: TrackedRobot) {
    const observer = observerAt(state)
    const width = observer?.station ? 1.86 : observer ? 1.18 : 0.98
    return Math.max(1, width / camera.aspect, (height + 0.56) / 2.12)
  }
  function subject(state: TrackedRobot, height: number, focus?: Vec3) {
    const { position, rotation } = state.links.base
    const at = new V(...position)
    if (view === 'Top') return at.setY(0)
    const turn = new T.Quaternion(...rotation)
    if (view !== 'Intake' || !assembly?.rollers.length) {
      at.add(new V(0.3, 0.42, 0).applyQuaternion(turn))
      // Frame the base and raised tool together, even after release.
      const observer = observerAt(state)
      if (observer?.station) return new V(...observer.target)
      at.y = Math.max(at.y, position[1] + Math.min(0.5 * height, 0.42 + 1.1 * (height - 1.25)))
      if (observer) {
        const target = new V(...observer.target)
        const near = Math.max(0, 1 - Math.max(0, target.distanceTo(at) - 1.5))
        at.lerp(target, 0.44 * near)
        at.y = Math.max(at.y, target.y * near, position[1] + height * 0.5)
      }
      if (!focus) return at
      // Make room for a piece it has yet to reach.
      const far = new V(focus[0] - at.x, 0, focus[2] - at.z)
      return at.addScaledVector(far, 0.34 * Math.max(0, 1 - Math.max(0, far.length() - 1.6)))
    }
    // Between the wheels, leaning toward the piece once it is near.
    const hub = new V()
    for (const roller of assembly.rollers) {
      const link = state.links[roller.link]
      hub.add(
        new V(...roller.at)
          .applyQuaternion(new T.Quaternion(...link.rotation))
          .add(new V(...link.position)),
      )
    }
    hub.divideScalar(assembly.rollers.length)
    if (focus) {
      const piece = new V(...focus)
      const near = Math.max(0, 1 - hub.distanceTo(piece) / 0.7)
      hub.lerp(piece, 0.35 * near)
    }
    return hub
  }
  function aim(state: TrackedRobot, focus?: Vec3) {
    const height = span(state, focus)
    const target = subject(state, height, focus).add(world.position)
    framing = scaleFor(height, state)
    const turn = new T.Quaternion(...state.links.base.rotation)
    // Look from whichever side of the robot is nearer the middle of the field.
    const from = ([1, -1] as const).map((side) => {
      const [x, y, z] = eyes[view]
      return new V(x, y, side * z).multiplyScalar(framing).applyQuaternion(turn)
    })
    const out = (v: T.Vector3) => Math.hypot(target.x + v.x, target.z + v.z)
    wanted.copy(out(from[1]) < out(from[0]) - 1.5 ? from[1] : from[0])
    const observer = observerAt(state)
    if (observer) wanted.set(...observer.eye).multiplyScalar(framing)
    controls.target.copy(target)
    camera.position.copy(target).add(wanted)
    watched.copy(target)
    controls.update()
    changed = true
  }
  function follow(state: TrackedRobot, seconds: number, focus?: Vec3) {
    const height = span(state, focus)
    const target = subject(state, height, focus).add(world.position)
    const move = target.sub(watched)
    const scale = scaleFor(height, state)
    if (move.lengthSq() < 1e-10 && Math.abs(scale - framing) < 1e-6) return
    // Widen the view quickly as the tool rises. Settle more slowly on return.
    const mix = seconds > 0 ? 1 - Math.exp(-seconds * (scale > framing ? 16 : 8)) : 1
    const next = framing + (scale - framing) * mix
    camera.position
      .sub(controls.target)
      .multiplyScalar(next / framing)
      .add(controls.target)
    framing = next
    move.multiplyScalar(mix)
    watched.add(move)
    controls.target.add(move)
    camera.position.add(move)
    changed = true
  }
  controls.addEventListener('change', () => (changed = true))
  let inset = { left: 0, right: 0, top: 0, bottom: 0 }
  function resize() {
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h)
    const innerWidth = Math.max(200, w - inset.left - inset.right),
      innerHeight = Math.max(200, h - inset.top - inset.bottom)
    camera.aspect = innerWidth / innerHeight
    // Centre the robot in the part of the page that no panel covers.
    camera.setViewOffset(innerWidth, innerHeight, -inset.left, -inset.top, w, h)
    camera.updateProjectionMatrix()
    changed = true
  }
  new ResizeObserver(resize).observe(host)
  resize()

  // Pointer ----------------------------------------------------------------
  const ray = new T.Raycaster()
  function cast(x: number, y: number) {
    const box = renderer.domElement.getBoundingClientRect()
    camera.updateMatrixWorld()
    ray.setFromCamera(
      new T.Vector2(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2),
      camera,
    )
    return ray
  }
  /** Where a point of the page lands at a height above the carpet. */
  function floorAt(x: number, y: number, height = 0): Vec3 | undefined {
    const plane = new T.Plane(new V(0, 1, 0), -height)
    const hit = cast(x, y).ray.intersectPlane(plane, new V())
    if (!hit || hit.distanceTo(camera.position) > 40) return
    hit.sub(world.position)
    return [hit.x, height, hit.z]
  }
  function pieceAt(x: number, y: number) {
    const roots = [...pieces].map(([id, { view }]) => ({ id, root: view.root }))
    const hit = cast(x, y).intersectObjects(
      roots.map((r) => r.root),
      true,
    )[0]
    if (!hit) return
    return roots.find(({ root }) => {
      for (let o: T.Object3D | null = hit.object; o; o = o.parent) if (o === root) return true
      return false
    })?.id
  }

  // Contents ---------------------------------------------------------------
  async function buildField(next: Place): Promise<FieldView> {
    return next.id === 'local' ? importedField(next, paint) : loadField(next.id, paint)
  }
  function replaceFixtures(next: typeof fixtures) {
    fixtures?.dispose()
    fixtures = next
    if (fixtures) {
      fixtures.pose(fixturePoses)
      world.add(fixtures.root)
    }
  }
  function installPlace(location: Place, next: FieldView, lines: typeof fixtures) {
    if (next.layCarpet) next.layCarpet()
    else if (location.id !== 'local') layCarpet(location.id)
    field?.root.removeFromParent()
    field?.dispose?.()
    field = next
    place = location
    const { x, z } = place.center
    world.position.set(-x, 0, -z)
    world.add(next.root)
    if (next.fixed) staticShadows(scene, next.fixed)
    else staticShadows(scene)
    // A photo-backed carpet may finish decoding after a paused bench stops drawing.
    void photosReady().then(() => {
      if (field === next) changed = true
    })
    fixturePoses = undefined
    replaceFixtures(lines)
    changed = true
  }
  function installOutline(spec: Robot['spec'], lines: LinkedView) {
    outlineView?.dispose()
    assembly = spec
    outlineView = lines
    outlineView.root.visible = shapes
    world.add(outlineView.root)
  }
  function installRobot(next: Robot, view: RobotView, lines: LinkedView) {
    if (robotView !== view) robotView?.dispose()
    robotView = view
    robot = next
    world.add(view.root)
    installOutline(next.spec, lines)
    changed = true
  }

  // Individual selections are independent. A saved setup replaces both at once
  // and is superseded by a newer selection of either, even of the current model.
  let requestedPlace = 0
  let requestedRobot = 0
  async function setContents(choice?: FieldChoice, next?: Robot) {
    const location = choice === undefined ? undefined : fieldOf(choice)
    const placeTicket = location === undefined ? undefined : ++requestedPlace
    const robotTicket = next === undefined ? undefined : ++requestedRobot
    const [arena, model] = await Promise.allSettled([
      location && (!field || place !== location) ? buildField(location) : undefined,
      next && robot !== next ? loadRobotView(next, paint) : undefined,
    ])
    const superseded =
      (placeTicket !== undefined && placeTicket !== requestedPlace) ||
      (robotTicket !== undefined && robotTicket !== requestedRobot)
    const loaded = arena.status === 'fulfilled' ? arena.value : undefined
    const view = model.status === 'fulfilled' ? model.value : undefined
    let robotLines: LinkedView | undefined
    let fieldLines: typeof fixtures
    try {
      if (superseded) return false
      if (arena.status === 'rejected') throw arena.reason
      if (model.status === 'rejected') throw model.reason
      // Finish building both views before disturbing the installed pair.
      if (next && view) robotLines = robotOutline(next.spec)
      if (location && loaded) {
        if (shapes) fieldLines = fixtureOutlines(location.physics.fixtures)
        installPlace(location, loaded, fieldLines)
      }
      if (next && view && robotLines) installRobot(next, view, robotLines)
      return true
    } finally {
      // Only local arenas own buffers. The season rigs can share a root
      // across requests, including a newer one that has already committed.
      if (loaded !== field) loaded?.dispose?.()
      if (view && view.root !== robotView?.root) view.dispose()
      if (robotLines !== outlineView) robotLines?.dispose()
      if (fieldLines !== fixtures) fieldLines?.dispose()
    }
  }
  function setCatalog(next: ReadonlyMap<string, Piece>) {
    for (const [id, piece] of catalog) {
      if (next.get(id) === piece) continue
      kit.drop(id)
      for (const [key, entry] of pieces)
        if (entry.kind === id) {
          drop(entry)
          pieces.delete(key)
        }
    }
    catalog = next
    changed = true
  }
  function drop({ view, outline }: { view: PieceView; outline: T.Group }) {
    view.dispose()
    disposeOutlines(outline)
    outline.removeFromParent()
  }
  function poseOutline(outline: T.Group, { kind, bend, scale = 1 }: TrackedPiece) {
    outline.visible = shapes
    outline.scale.setScalar(scale)
    if (!shapes) return
    const piece = catalog.get(kind)
    if (!piece?.spec.bends) return
    const solids = solidPoses(piece.spec, { position: [0, 0, 0], rotation: [0, 0, 0, 1], bend })
    outline.children.forEach((solid, i) => {
      solid.position.set(...solids[i].position)
      solid.quaternion.set(...solids[i].rotation)
    })
  }

  // Drawn over the picture, not in it, so the lens never blurs them.
  let labels: Label[] = []
  let paths: FlightPath[] = []
  function drawLabels({ focus, pieces: now, flight, specs }: Frame) {
    labels = []
    if (paths.length) paths = []
    if (flight) {
      camera.updateMatrixWorld()
      const pixel = (p: Vec3) => {
        const v = new V(...p).add(world.position).applyMatrix4(camera.matrixWorldInverse)
        if (v.z >= -camera.near || v.z < -camera.far) return
        v.applyMatrix4(camera.projectionMatrix)
        return [((v.x + 1) / 2) * host.clientWidth, ((1 - v.y) / 2) * host.clientHeight] as Pixel
      }
      for (const [index, { id, position, past, future }] of flight.pieces.entries()) {
        const center = pixel(position)
        if (!center) continue
        const shape = specs?.get(id)?.body[0].shape
        const edge =
          shape?.type === 'ball'
            ? pixel(
                new V(shape.radius, 0, 0)
                  .applyQuaternion(camera.quaternion)
                  .add(new V(...position))
                  .toArray(),
              )
            : undefined
        const radius = edge ? Math.abs(edge[0] - center[0]) : 6
        const points = (path: Vec3[]) => path.map(pixel).filter((p) => p !== undefined)
        paths.push({
          id,
          index,
          center,
          radius: Math.max(6, radius) + 2,
          past: points(past),
          future: points(future),
        })
      }
      return
    }
    const at = focus && now.find((p) => p.id === focus.id)
    if (!focus || !at || !forces) return
    camera.updateMatrixWorld()
    const { wheels, dents } = focus.facts
    for (const load of wheels.slice(0, 5)) {
      if (load.force < 0.5) continue
      // One arrow for a shaft, at its deepest wheel.
      const patches = dents.filter((d) => d.roller === load.index)
      // The solver can report the last impulse just as the surfaces part.
      if (!patches.length) continue
      const dent = patches.reduce((a, b) => (b.depth > a.depth ? b : a))
      const tip = new V(...onPiece(at, dent.at)).add(world.position)
      const out = new V(...dent.normal).applyQuaternion(new T.Quaternion(...at.rotation))
      const tail = tip.clone().addScaledVector(out, Math.min(0.34, 0.05 + 0.0032 * load.force))
      labels.push({
        index: load.index,
        text:
          (focus.facts.estimated ? '≈' : '') +
          (load.force < 9.95 ? load.force.toFixed(1) : Math.round(load.force)) +
          ' N',
        tail: project(tail),
        tip: project(tip),
      })
    }
  }
  function project(point: T.Vector3): [number, number] {
    const p = point.project(camera)
    return [((p.x + 1) / 2) * host.clientWidth, ((1 - p.y) / 2) * host.clientHeight]
  }

  let last: Frame | undefined
  function show(frame: Frame) {
    last = frame
    changed = true
    fixturePoses = frame.fixtures
    field?.setFixtures?.(fixturePoses ?? {})
    fixtures?.pose(fixturePoses)
    const spec = frame.robotSpec ?? robot?.spec
    if (spec && spec !== assembly) installOutline(spec, robotOutline(spec))
    // CAD wheels keep their original radii. Match the sampled angular speed
    // without changing the measured tread speeds used by the outline.
    let model = frame.robot
    const rollers = robot?.spec.rollers
    if (rollers && spec && rollers !== spec.rollers) {
      const treads = model.treads.map((v, i) => (v * rollers[i].radius) / spec.rollers[i].radius)
      model = { ...model, treads }
    }
    robotView?.pose(model, frame.seconds)
    // Keep the wheel phase in step with the model even while the overlay is off.
    outlineView?.pose(frame.robot.links, frame.robot.treads, frame.seconds)
    const present = new Set<number>()
    for (const piece of frame.pieces) {
      const { id, kind, position, rotation, bend, scale = 1 } = piece
      present.add(id)
      let entry = pieces.get(id)
      if (entry && entry.kind !== kind) {
        drop(entry)
        pieces.delete(id)
        entry = undefined
      }
      const nominal = catalog.get(kind)
      if (!nominal) continue
      if (!entry) {
        entry = {
          view: kit.create(nominal),
          kind,
          outline: solidsOutline(nominal.spec.body, 'piece'),
        }
        pieces.set(id, entry)
        world.add(entry.view.root, entry.outline)
      }
      for (const root of [entry.view.root, entry.outline]) {
        root.position.set(...position)
        root.quaternion.set(...rotation)
      }
      poseOutline(entry.outline, piece)
      if (spec) {
        // The focused piece already has measured contacts. Other pieces may
        // touch the same intake, each with its own size and stiffness.
        const contacts =
          frame.focus?.id === id
            ? frame.focus.facts.dents
            : dents(frame.specs?.get(id) ?? nominal.spec, piece, spec, frame.robot.links)
        entry.view.shape(contacts, spec, bend, frame.compression?.get(id), scale)
      } else entry.view.root.scale.setScalar(scale)
    }
    for (const [id, entry] of pieces) {
      if (present.has(id)) continue
      drop(entry)
      pieces.delete(id)
    }
    const focus = frame.focus && frame.pieces.find((p) => p.id === frame.focus!.id)
    if (locked) follow(frame.robot, frame.seconds, focus?.position)
    else {
      aim(frame.robot, focus?.position)
      locked = true
    }
  }

  const eye = new V()
  function draw() {
    controls.update()
    if (!changed || !last) {
      stage.refine()
      return false
    }
    changed = false
    drawLabels(last)
    const { chassis } = last.robot
    eye.copy(camera.position).sub(world.position)
    field?.update?.(eye, { ...chassis, mass: assembly?.mass ?? 52 })
    stage.render()
    return true
  }

  await stage.ready
  return {
    setPlace: (choice: FieldChoice) => setContents(choice),
    setRobot: (next: Robot) => setContents(undefined, next),
    setSetup: (choice: FieldChoice, next: Robot) => setContents(choice, next),
    setCatalog,
    show,
    draw,
    floorAt,
    pieceAt,
    prepare: stage.prepare,
    controls,
    canvas: renderer.domElement,
    get labels() {
      return labels
    },
    get paths() {
      return paths
    },
    /** Takes effect with the next frame shown. */
    setView(next: View) {
      view = next
      locked = false
    },
    /** Keep the picture clear of panels, in CSS pixels. */
    setInset(next: typeof inset) {
      if (Object.keys(next).every((k) => next[k as 'left'] === inset[k as 'left'])) return
      inset = next
      resize()
    },
    zoom(factor: number) {
      camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target)
      changed = true
    },
    /** Level direction the camera faces, for a stick. */
    forward() {
      const p = controls.target.clone().sub(camera.position)
      p.y = 0
      // Straight down has no forward of its own. Use the top of the screen.
      if (p.lengthSq() < 0.01) p.set(0, 1, 0).applyQuaternion(camera.quaternion).setY(0)
      return p.normalize()
    },
    showShapes(on: boolean) {
      if (shapes === on) return
      shapes = on
      if (outlineView) outlineView.root.visible = on
      replaceFixtures(on ? fixtureOutlines(place.physics.fixtures) : undefined)
      for (const piece of last?.pieces ?? []) {
        const entry = pieces.get(piece.id)
        if (entry) poseOutline(entry.outline, piece)
      }
      changed = true
    },
    showForces(on: boolean) {
      forces = on
      changed = true
    },
    /** Where the hand would land on the carpet, in field axes. */
    mark(at?: readonly [number, number]) {
      marker.visible = !!at
      if (at) marker.position.set(at[0], 0.004, at[1])
      changed = true
    },
    /** Preview a piece before it is put down. */
    preview(kind?: string, pose?: Pose) {
      const spec = kind === undefined ? undefined : catalog.get(kind)
      if (!spec || !pose) {
        ghost?.dispose()
        ghost = undefined
        stem.visible = false
        changed = true
        return
      }
      if (ghost && ghost.root.name !== kind) {
        ghost.dispose()
        ghost = undefined
      }
      if (!ghost) {
        ghost = kit.create(spec)
        ghost.root.name = spec.id
        ghost.root.traverse((o) => {
          if (!(o instanceof T.Mesh)) return
          o.material = (o.material as T.Material).clone()
          o.material.transparent = true
          o.material.opacity = 0.55
          o.castShadow = false
        })
        world.add(ghost.root)
      }
      ghost.root.position.set(...pose.position)
      ghost.root.quaternion.set(...pose.rotation)
      stem.visible = pose.position[1] > spec.stand + 0.05
      stem.scale.y = pose.position[1]
      stem.position.set(pose.position[0], pose.position[1] / 2, pose.position[2])
      changed = true
    },
    touch() {
      changed = true
    },
  }
}
export type BenchScene = Awaited<ReturnType<typeof createScene>>
