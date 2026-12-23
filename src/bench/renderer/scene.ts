// The stage of the bench. It draws a sample of the simulation and answers where
// a pointer lands. It holds no state of the experiment.
import * as T from 'three'
import {
  solidPoses,
  type Pose,
  type TrackedPiece,
  type TrackedRobot,
  type Vec3,
} from '../../../shared/physics/rigid'
import { createStage } from '../../../shared/view/renderer'
import { staticShadows } from '../../../shared/view/shadows'
import { onPiece, type Facts } from '../explain'
import { places, type FieldId } from '../fields'
import type { Piece } from '../pieces'
import type { Robot } from '../robots'
import { centers, layCarpet, loadField, photos } from './kits'
import { PieceKit, type PieceView } from './pieceView'
import { loadRobotView, type RobotView } from './robotView'
import type { FieldView } from './view'
import { robotOutline, solidsOutline, type LinkedView } from './shapes'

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
  /** The piece in question, with what is known about it. */
  focus?: { id: number; facts: Facts }
  seconds: number
}
/** A force as an arrow on the page, from its tail to its tip, in CSS pixels. */
export type Label = { index: number; text: string; tail: [number, number]; tip: [number, number] }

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
  let place: FieldId = 'empty'
  let field: FieldView | undefined
  let robotView: RobotView | undefined
  let robot: Robot | undefined
  let outlineView: LinkedView | undefined
  let shapes = false
  const fixtures = new T.Group()
  world.add(fixtures)

  const kit = new PieceKit()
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
  function subject(state: TrackedRobot, focus?: Vec3) {
    const { position, rotation } = state.links.base
    const at = new V(...position)
    if (view === 'Top') return at.setY(0)
    const turn = new T.Quaternion(...rotation)
    if (view !== 'Intake' || !robot?.spec.rollers.length) {
      at.add(new V(0.3, 0.42, 0).applyQuaternion(turn))
      if (!focus) return at
      // Look up with a piece that is lifted high.
      at.y += 0.45 * Math.max(0, focus[1] - 0.7)
      // Make room for a piece it has yet to reach.
      const far = new V(focus[0] - at.x, 0, focus[2] - at.z)
      return at.addScaledVector(far, 0.34 * Math.max(0, 1 - Math.max(0, far.length() - 1.6)))
    }
    // Between the wheels, leaning toward the piece once it is near.
    const hub = new V()
    for (const roller of robot.spec.rollers) {
      const link = state.links[roller.link]
      hub.add(
        new V(...roller.at)
          .applyQuaternion(new T.Quaternion(...link.rotation))
          .add(new V(...link.position)),
      )
    }
    hub.divideScalar(robot.spec.rollers.length)
    if (focus) {
      const piece = new V(...focus)
      const near = Math.max(0, 1 - hub.distanceTo(piece) / 0.7)
      hub.lerp(piece, 0.35 * near)
    }
    return hub
  }
  function aim(state: TrackedRobot, focus?: Vec3) {
    const target = subject(state, focus).add(world.position)
    const narrow = Math.max(1, 0.98 / camera.aspect)
    const turn = new T.Quaternion(...state.links.base.rotation)
    // Look from whichever side of the robot is nearer the middle of the field.
    const from = ([1, -1] as const).map((side) => {
      const [x, y, z] = eyes[view]
      return new V(x, y, side * z).multiplyScalar(narrow).applyQuaternion(turn)
    })
    const out = (v: T.Vector3) => Math.hypot(target.x + v.x, target.z + v.z)
    wanted.copy(out(from[1]) < out(from[0]) - 1.5 ? from[1] : from[0])
    controls.target.copy(target)
    camera.position.copy(target).add(wanted)
    watched.copy(target)
    controls.update()
    changed = true
  }
  function follow(state: TrackedRobot, seconds: number, focus?: Vec3) {
    const target = subject(state, focus).add(world.position)
    const move = target.sub(watched)
    if (move.lengthSq() < 1e-10) return
    // Smooth over what a hand on a stick does, but never fall far behind.
    if (seconds > 0) move.multiplyScalar(1 - Math.exp(-seconds * 9))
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
  let asked = 0
  async function setPlace(id: FieldId) {
    const next = await loadField(id)
    if (field && field !== next) field.root.removeFromParent()
    field = next
    place = id
    const [x, z] = centers[id]
    world.position.set(-x, 0, -z)
    world.add(next.root)
    if (next.fixed) {
      if (!shadowed) staticShadows(scene, next.fixed)
      shadowed = true
    }
    layCarpet(id)
    drawFixtures()
    changed = true
  }
  let shadowed = false
  async function setRobot(next: Robot) {
    const ticket = ++asked
    const view = await loadRobotView(next)
    if (ticket !== asked) {
      if (view.root !== robotView?.root) view.dispose()
      return false
    }
    if (robotView !== view) robotView?.dispose()
    robotView = view
    robot = next
    world.add(view.root)
    outlineView?.dispose()
    outlineView = robotOutline(next.spec)
    outlineView.root.visible = shapes
    world.add(outlineView.root)
    changed = true
    return true
  }
  function setCatalog(next: ReadonlyMap<string, Piece>) {
    for (const [id, piece] of next) {
      if (catalog.get(id) === piece) continue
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
    outline.removeFromParent()
  }
  function drawFixtures() {
    fixtures.clear()
    if (!shapes) return
    for (const fixture of places[place].physics.fixtures ?? []) {
      if (fixture.id === 'carpet') continue
      const root = solidsOutline(fixture.parts, 'fixture')
      if (fixture.at) root.position.set(...fixture.at)
      if (fixture.rotation) root.quaternion.set(...fixture.rotation)
      fixtures.add(root)
    }
  }

  // Drawn over the picture, not in it, so the lens never blurs them.
  let labels: Label[] = []
  function drawForces({ focus, pieces: now }: Frame) {
    labels = []
    const at = focus && now.find((p) => p.id === focus.id)
    if (!focus || !at || !forces) return
    camera.updateMatrixWorld()
    const { wheels, dents } = focus.facts
    for (const load of wheels.slice(0, 5)) {
      if (load.force < 0.5) continue
      // One arrow for a shaft, at its deepest wheel.
      const dent = dents
        .filter((d) => d.roller === load.index)
        .reduce((a, b) => (b.depth > a.depth ? b : a))
      const tip = new V(...onPiece(at, dent.at)).add(world.position)
      const out = new V(...dent.normal).applyQuaternion(new T.Quaternion(...at.rotation))
      const tail = tip.clone().addScaledVector(out, Math.min(0.34, 0.05 + 0.0032 * load.force))
      labels.push({
        index: load.index,
        text: (load.force < 9.95 ? load.force.toFixed(1) : Math.round(load.force)) + ' N',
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
    robotView?.pose(frame.robot, frame.seconds)
    if (shapes) outlineView?.pose(frame.robot.links, frame.robot.treads, frame.seconds)
    const present = new Set<number>()
    for (const { id, kind, position, rotation, bend } of frame.pieces) {
      present.add(id)
      let entry = pieces.get(id)
      if (entry && entry.kind !== kind) {
        drop(entry)
        pieces.delete(id)
        entry = undefined
      }
      const spec = catalog.get(kind)
      if (!spec) continue
      if (!entry) {
        entry = { view: kit.create(spec), kind, outline: solidsOutline(spec.spec.body, 'piece') }
        pieces.set(id, entry)
        world.add(entry.view.root, entry.outline)
      }
      for (const root of [entry.view.root, entry.outline]) {
        root.position.set(...position)
        root.quaternion.set(...rotation)
      }
      entry.outline.visible = shapes
      if (shapes && bend) {
        const solids = solidPoses(spec.spec, { position: [0, 0, 0], rotation: [0, 0, 0, 1], bend })
        entry.outline.children.forEach((solid, i) => {
          solid.position.set(...solids[i].position)
          solid.quaternion.set(...solids[i].rotation)
        })
      }
      const dents = frame.focus?.id === id ? frame.focus.facts.dents : []
      if (robot) entry.view.shape(dents, robot.spec, bend)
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
    drawForces(last)
    const { chassis } = last.robot
    eye.copy(camera.position).sub(world.position)
    field?.update?.(eye, { ...chassis, mass: robot?.spec.mass ?? 52 })
    stage.render()
    return true
  }

  await stage.ready
  return {
    setPlace,
    setRobot,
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
      shapes = on
      if (outlineView) outlineView.root.visible = on
      drawFixtures()
      if (last) show(last)
    },
    showForces(on: boolean) {
      forces = on
      if (last) show(last)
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
