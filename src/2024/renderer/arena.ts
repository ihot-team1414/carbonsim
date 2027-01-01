import { practiceTraffic, type Point } from '../../../shared/view/traffic'
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { box, mesh, group, physical, shadow } from '../../../shared/view'
import { foam } from '../../../shared/view/cloth'
import { bindMesh } from '../../../shared/physics/rigid'
import { placeSolid } from '../../../shared/view/shapes'
import { note } from '../pieces'
import { encore } from '../robots/encore'
import {
  AMPS,
  LENGTH,
  NOTE_RADIUS,
  NOTE_HEIGHT,
  SOURCES,
  SPEAKERS,
  STAGES,
  START_NOTES,
  WIDTH,
  WING_X,
  tape,
  START_X,
  X,
  sides,
  sign,
  type Alliance,
  type XZ,
} from '../field'
import type { Frame } from '../replay'
import { robot2024 as cad } from '../calibration'
import { markingsFor, ampDepth, ampLength, podiumWidth } from '../zones'
type Match2024 = Frame['match']

import { fieldModels } from './fieldModels'
import { fieldSurfaces } from '../../../shared/view/fieldMaterials'
export const { fieldMaterial, floorIrradiance } = fieldSurfaces()
const steel = fieldMaterial('steel'),
  black = fieldMaterial('plastic', 0x141619)
export const team = { blue: 0x175fe5, red: 0xe41e37 }
const orange = foam(physical(0xf54e02, 0, 0.88, { emissive: 0x1d0400 }))
const ring = new T.TorusGeometry(NOTE_RADIUS - NOTE_HEIGHT / 2, NOTE_HEIGHT / 2, 16, 80).rotateX(
  -Math.PI / 2,
)
const rest = {
  points: ring.attributes.position.array as Float32Array,
  normals: ring.attributes.normal.array as Float32Array,
}
let follow: ReturnType<typeof bindMesh> | undefined
export function createNote(parent: T.Scene) {
  const g = group(parent)
  const foam = mesh(g, ring, orange)
  foam.layers.enable(1)
  const shade = shadow(parent, 0.44, 0.44, 0.7, 0.006)
  let own: T.BufferGeometry | undefined, drawn: readonly number[] | undefined
  return {
    g,
    shade,
    /** Fold the foam as the engine has it. */
    bend(shape: readonly number[] | undefined) {
      if (shape === drawn) return
      drawn = shape
      if (!shape || shape.every((v) => Math.abs(v) < 0.002)) {
        foam.geometry = ring
        return
      }
      own ??= ring.clone()
      follow ??= bindMesh(note, rest.points, rest.normals)
      const { position, normal } = own.attributes
      follow(shape, position.array as Float32Array, normal.array as Float32Array)
      position.needsUpdate = normal.needsUpdate = true
      own.computeBoundingSphere()
      foam.geometry = own
    },
  }
}
/** Parts of the hook as the engine has them, in the frame of its link. */
export function hookParts(parent: T.Group, material: T.Material, claws = false) {
  for (const part of encore.colliders) {
    if (part.link !== 'hook' || part.shape.type !== 'box') continue
    const { half } = part.shape
    // Encore's mesh has the plates and the bar, but not the claws.
    if (claws && half[2] !== 0.01) continue
    const geometry = new T.BoxGeometry(2 * half[0], 2 * half[1], 2 * half[2])
    placeSolid(mesh(parent, geometry, material), part)
  }
}

function batch(g: T.Group) {
  const groups = new Map<T.Material, T.BufferGeometry[]>()
  g.updateMatrixWorld()
  g.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    if (!groups.has(o.material)) groups.set(o.material, [])
    groups.get(o.material)!.push(o.geometry.applyMatrix4(o.matrixWorld))
  })
  g.clear()
  for (const [mat, geometries] of groups) {
    const merged = mesh(g, mergeGeometries(geometries), mat)
    merged.castShadow = !mat.transparent
    geometries.forEach((geom) => geom.dispose())
  }
}

export function createArena(scene: T.Scene) {
  const g = group(scene)
  const zones = group(scene)
  zones.name = 'Rule overlays'
  function tint(points: XZ[], color: number, opacity: number) {
    const outline = new T.Shape(points.map((p) => new T.Vector2(p.x, -p.z)))
    const geometry = new T.ShapeGeometry(outline).rotateX(-Math.PI / 2)
    const mat = new T.MeshBasicMaterial({
      color,
      side: T.DoubleSide,
      transparent: true,
      opacity,
      depthWrite: false,
    })
    const overlay = new T.Mesh(geometry, mat)
    overlay.position.y = 0.001
    zones.add(overlay)
    return overlay
  }
  const models = fieldModels(fieldMaterial)
  const white = fieldMaterial('tape')
  const glass = fieldMaterial('glass')
  const structures: { root: T.Group; bounds: T.Box3[] }[] = []
  const volume = (x: number, y: number, z: number, w: number, h: number, d: number) =>
    new T.Box3().setFromCenterAndSize(new T.Vector3(x, y, z), new T.Vector3(w, h, d))
  let parent = g
  function line(a: XZ, b: XZ, m: T.Material, y = 0.002, w = tape, h = 0.002) {
    const dx = b.x - a.x,
      dz = b.z - a.z
    const o = box(parent, m, (a.x + b.x) / 2, y, (a.z + b.z) / 2, Math.hypot(dx, dz), h, w)
    o.rotation.y = -Math.atan2(dz, dx)
    return o
  }
  line({ x: LENGTH / 2, z: 0 }, { x: LENGTH / 2, z: WIDTH }, white)
  for (const { x, z } of START_NOTES)
    box(parent, black, x, 0.004, z, 0.33, 0.002, x === LENGTH / 2 ? 0.009 : tape)
  // Rails stop at each opening rather than passing through the AMP.
  for (const z of [0, WIDTH]) {
    const edge = AMPS.blue.x - 0.584
    for (const [start, end] of z === 0
      ? [
          [0, edge],
          [edge + 1.168, LENGTH - edge - 1.168],
          [LENGTH - edge, LENGTH],
        ]
      : [[SOURCES.red.b.x, SOURCES.blue.b.x]]) {
      const span = end - start,
        count = Math.ceil(span / 1.83)
      box(parent, glass, start + span / 2, 0.252, z, span, 0.504, 0.012)
      // A pipe strapped along the top, an angle along the bottom and a flat
      // upright at each joint, held off the carpet by a folded foot outside.
      const out = z === 0 ? -1 : 1
      const pipe = (x: number, y: number, dz: number, r: number, l: number, m = steel) => {
        const tube = new T.Mesh(new T.CylinderGeometry(r, r, l, 14).rotateZ(Math.PI / 2), m)
        tube.position.set(x, y, z + dz)
        parent.add(tube)
      }
      pipe(start + span / 2, 0.494, 0, 0.0167, span)
      box(parent, steel, start + span / 2, 0.032, z, span, 0.056, 0.006)
      box(parent, steel, start + span / 2, 0.007, z + out * 0.022, span, 0.006, 0.05)
      for (let i = 0; i <= count; i++) {
        const x = start + (span * i) / count
        box(parent, steel, x, 0.25, z + out * 0.014, 0.034, 0.47, 0.014)
        box(parent, steel, x, 0.24, z + out * 0.032, 0.005, 0.4, 0.03)
        box(parent, black, x, 0.008, z + out * 0.09, 0.145, 0.014, 0.2)
        if (i < count) {
          pipe(x + span / count - 0.17, 0.05, out * 0.022, 0.0167, 0.31)
          for (const f of [0, 0.02, 0.5]) {
            const strap = x + (f + 0.01) * (span / count)
            pipe(strap, 0.494, 0, 0.0184, 0.005, black)
            box(parent, black, strap, 0.47, z + out * 0.012, 0.005, 0.018, 0.01)
          }
        }
      }
    }
  }
  const indicators: ((home: Match2024, away?: Match2024) => void)[] = []
  function station(side: Alliance) {
    const x = (u: number) => X(side, u),
      s = sign(side),
      mat = fieldMaterial('plastic', team[side])
    const sp = SPEAKERS[side],
      amp = AMPS[side],
      src = SOURCES[side],
      stage = STAGES[side]
    const indicate = (update: (m?: Match2024) => void) =>
      indicators.push((home, away) => update(home.side === side ? home : away))
    const markings = markingsFor[side]
    const [a, b, c, d] = markings.source
    tint(
      [
        { x: x(0), z: 0 },
        { x: x(WING_X + tape / 2), z: 0 },
        { x: x(WING_X + tape / 2), z: WIDTH },
        { x: x(1.785), z: WIDTH },
        { x: x(0), z: WIDTH - 1.03 },
      ],
      team[side],
      0.026,
    )
    tint(markings.amp, team[side], 0.13)
    tint(markings.source, team[side], 0.13)
    const stageTint = tint(markings.stage, team[side], 0.02)
    // Stage protection expands to grounded robots at the endgame horn.
    indicators.push((home) => (stageTint.material.opacity = home.phase === 'endgame' ? 0.2 : 0.03))
    box(parent, mat, x(WING_X), 0.002, WIDTH / 2, tape, 0.002, WIDTH)
    box(parent, black, x(START_X - tape / 2), 0.002, 3.8, tape, 0.002, 6.68)
    box(parent, mat, x(ampLength / 2), 0.003, ampDepth - tape / 2, ampLength, 0.002, tape)
    box(parent, mat, x(ampLength - tape / 2), 0.003, ampDepth / 2, tape, 0.002, ampDepth)
    const inset = ((tape / 2) * Math.hypot(a.x - b.x, a.z - b.z)) / Math.abs(a.x - b.x)
    line({ x: c.x, z: c.z + inset }, { x: d.x, z: d.z + inset }, mat, 0.004, tape)
    line({ x: b.x + (s * tape) / 2, z: b.z }, { x: c.x + (s * tape) / 2, z: c.z }, mat, 0.004, tape)
    for (const [i, a] of stage.zone.entries()) {
      const b = stage.zone[(i + 1) % stage.zone.length]
      const dx = b.x - a.x,
        dz = b.z - a.z
      const f = (s * tape) / (2 * Math.hypot(dx, dz))
      const insetPoint = (p: XZ) => ({ x: p.x - f * dz, z: p.z + f * dx })
      if (a.x !== b.x || a.x !== x(WING_X + tape / 2))
        line(insetPoint(a), insetPoint(b), mat, 0.004)
    }
    parent = group(scene)
    const pad = markings.podium
    box(
      parent,
      mat,
      pad.x + s * 0.003175,
      8.98 * 0.0254,
      pad.z,
      0.00635,
      17.75 * 0.0254,
      podiumWidth,
    )
    // Test continuous volumes so a moving camera cannot strobe between
    // adjacent lattice bars or individual links of a chain.
    const spans: T.Box3[] = []
    structures.push({ root: parent, bounds: spans })
    for (let i = 0; i < 3; i++) {
      const a = stage.posts[i],
        b = stage.posts[(i + 1) % 3]
      const point = (t: number, y: number) =>
        new T.Vector3(a.x + t * (b.x - a.x), y, a.z + t * (b.z - a.z))
      spans.push(volume(a.x, 1, a.z, 1.04, 2.25, 1.04))
      for (let j = 0; j < 7; j++) {
        const p = point((j + 0.5) / 7, 1.34)
        spans.push(volume(p.x, p.y, p.z, 1.05, 1.61, 1.05))
      }
    }
    spans.push(volume(stage.center.x, 1.38, stage.center.z, 1.42, 1.4, 1.42))
    models.stage(parent, side)
    batch(parent)
    parent = group(scene)
    structures.push({
      root: parent,
      bounds: [
        volume(x(-0.11), 1, WIDTH / 2, 0.48, 2.05, WIDTH - 1.8),
        volume(x(-0.28), 1.56, sp.z, 1.56, 1.92, 1.58),
        volume(x(0.46), 0.38, sp.z, 0.92, 0.76, 1.7),
        volume(amp.x, 0.74, -0.16, 1.21, 1.5, 0.35),
      ],
    })
    indicate(models.wall(parent, side, mat))
    batch(parent)
    parent = group(scene)
    structures.push({
      root: parent,
      bounds: [volume((src.a.x + src.b.x) / 2, 0.84, (src.a.z + src.b.z) / 2, 1.82, 1.7, 1.05)],
    })
    models.source(parent, side)
    batch(parent)
    parent = g
  }
  sides.forEach(station)
  batch(g)
  // A separate batch per truss and driver station keeps the foreground
  // cutaway local. Swap materials only when the line of sight changes.
  const ray = new T.Ray(),
    hit = new T.Vector3()
  const focus = new T.Vector3()
  const occluders = structures.map(({ root, bounds }, i) => {
    const pieces = root.children.map((child) => {
      const o = child as T.Mesh<T.BufferGeometry, T.Material>
      const solid = o.material,
        ghost = new T.MeshBasicMaterial({
          color: 0x3c4148,
          transparent: true,
          // Clear sheets only add fog to a cutaway. Leave just the frame, faintly.
          opacity: solid.transparent ? 0 : 0.1,
          depthWrite: false,
          // Blend each structure once per pixel. Stacked lattice bars would
          // otherwise add up to a fog over the robot behind them.
          stencilWrite: true,
          stencilRef: i + 1,
          stencilFunc: T.NotEqualStencilFunc,
          stencilZPass: T.ReplaceStencilOp,
        })
      return { o, solid, ghost }
    })
    return (eye: T.Vector3) => {
      const distance = eye.distanceToSquared(focus)
      const blocked = bounds.some(
        (box) =>
          box.containsPoint(eye) ||
          (ray.intersectBox(box, hit) && eye.distanceToSquared(hit) < distance),
      )
      for (const { o, solid, ghost } of pieces) o.material = blocked ? ghost : solid
    }
  })
  return (m: Match2024, camera: T.Camera, b: XZ, away?: Match2024, showZones = true) => {
    zones.visible = showZones
    indicators.forEach((fn) => fn(m, away))
    focus.set(b.x, 0.28, b.z)
    ray.origin.copy(camera.position)
    ray.direction.subVectors(focus, camera.position).normalize()
    occluders.forEach((test) => test(camera.position))
  }
}

const fromPivot = ([x, y, z]: readonly number[]): [number, number, number] => [
  x - cad.shooterPivot[0],
  y - cad.shooterPivot[1],
  z,
]
export function createTraffic(scene: T.Scene) {
  const roster = ['P1', 'P2', 'R1', 'R2', 'R3'].map((team) => ({
    team,
    alliance: 'blue' as Alliance,
  }))
  const arms: T.Group[] = [],
    hooks: T.Group[] = []
  const models = practiceTraffic(
    scene,
    roster,
    fieldMaterial,
    ({
      slot,
      steel,
      rubber,
      trim,
      graphite,
      box,
      link,
      axle,
      belt,
      signal,
      camera,
      pivot,
      joint,
    }) => {
      // Lightweight peers use the same pivot, release point and pitch
      // as the detailed assembly, including past-vertical Amp deposits.
      const origin: Point = [cad.shooterPivot[0], cad.shooterPivot[1]]
      pivot(origin, 0.245)
      const intake: Point = [cad.intakeX, cad.intakeY]
      for (const side of [-1, 1]) {
        link(steel, [0.21, 0.14], origin, side * 0.251, 0.052)
        link(trim, intake, origin, side * 0.271, 0.04)
        axle(rubber, intake, side * 0.14, 0.038, 0.246, 0x23bca9)
      }
      box(graphite, -0.25, 0.244, 0, 0.08, 0.045, 0.54)
      camera(-0.25, 0.293, -0.126)
      signal(-0.25, 0.27, 0.142)
      arms.push(
        joint(origin, () => {
          const [x, y] = cad.exit
          const upper: Point = [x + 0.027, y + 0.064],
            lower: Point = [x - 0.027, y - 0.064]
          for (const side of [-1, 1]) {
            link(trim, origin, upper, side * 0.221, 0.053)
            link(graphite, origin, lower, side * 0.221, 0.046)
            link(trim, lower, upper, side * 0.222, 0.066)
            belt(origin, upper, side * 0.24, 0.022)
            for (const p of [upper, lower]) {
              if (side === 1) axle(steel, p, 0, 0.012, 0.48)
              axle(rubber, p, side * 0.125, 0.05, 0.109, slot < 2 ? 0x23bca9 : 0x363c48)
              axle(trim, p, side * 0.241, 0.025, 0.013)
            }
          }
        }),
      )
    },
  )
  for (const arm of arms) {
    const hook = group(arm, ...fromPivot(cad.hookPivot))
    hookParts(hook, steel)
    hooks.push(hook)
  }
  let side: Alliance | undefined
  return {
    roster,
    update(g: Frame) {
      if (side !== g.side) {
        side = g.side
        roster.forEach((r, i) => (r.alliance = i < 2 ? g.side : g.side === 'blue' ? 'red' : 'blue'))
        models.roster(roster)
      }
      models.group.visible = g.traffic
      if (g.traffic) {
        models.update(g.peers)
        models.group.children.forEach((robot, i) => {
          const { pose, pitch, hook } = g.peerPlayers[i]
          robot.position.set(...pose.position)
          robot.quaternion.set(...pose.rotation)
          arms[i].rotation.z = cad.pitch - pitch
          hooks[i].rotation.z = -hook
        })
      }
    },
  }
}
