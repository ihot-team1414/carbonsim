import { practiceTraffic, type Point } from '../../shared/view/traffic'
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { box, mesh, group, physical, shadow } from '../../shared/view'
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
  START_X,
  X,
  sides,
  sign,
  type Alliance,
  type XZ,
} from './field'
import type { Game2024 } from './game'
import { robot2024 as cad } from './calibration'
import type { Match2024 } from './rules'

import { fieldSurfaces } from '../../shared/view/fieldMaterials'
export const { fieldMaterial, floorIrradiance } = fieldSurfaces(
  LENGTH / 2,
  WIDTH / 2,
  LENGTH / 2,
  WIDTH / 2,
  true,
)
const steel = fieldMaterial('steel'),
  black = fieldMaterial('plastic', 0x141619)
export const team = { blue: 0x175fe5, red: 0xe41e37 }
const orange = physical(0xff5700, 0.01, 0.83, { emissive: 0x4b0a00 })
const ring = new T.TorusGeometry(NOTE_RADIUS - NOTE_HEIGHT / 2, NOTE_HEIGHT / 2, 16, 80).rotateX(
  -Math.PI / 2,
)
export function createNote(parent: T.Scene) {
  const g = group(parent)
  mesh(g, ring, orange).layers.enable(1)
  const shade = shadow(parent, 0.44, 0.44, 0.7, 0.006)
  return { g, shade }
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
  const white = fieldMaterial('tape'),
    carbon = fieldMaterial('plastic')
  const glass = fieldMaterial('glass')
  const structures: { root: T.Group; bounds: T.Box3[] }[] = []
  const volume = (x: number, y: number, z: number, w: number, h: number, d: number) =>
    new T.Box3().setFromCenterAndSize(new T.Vector3(x, y, z), new T.Vector3(w, h, d))
  let parent = g
  function line(a: XZ, b: XZ, m: T.Material, y = 0.002, w = 0.05, h = 0.002) {
    const dx = b.x - a.x,
      dz = b.z - a.z
    const o = box(parent, m, (a.x + b.x) / 2, y, (a.z + b.z) / 2, Math.hypot(dx, dz), h, w)
    o.rotation.y = -Math.atan2(dz, dx)
    return o
  }
  function beam(a: T.Vector3, b: T.Vector3, r: number, m: T.Material = steel) {
    const v = b.clone().sub(a),
      mid = a.clone().lerp(b, 0.5)
    const o = mesh(parent, new T.CylinderGeometry(r, r, v.length(), 8), m, mid.x, mid.y, mid.z)
    o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize())
  }
  line({ x: LENGTH / 2, z: 0 }, { x: LENGTH / 2, z: WIDTH }, white)
  for (const { x, z } of START_NOTES) box(parent, black, x, 0.004, z, 0.33, 0.002, 0.05)
  for (const z of [0, WIDTH]) {
    const start = z === 0 ? 0 : 1.785
    const span = LENGTH - 2 * start
    box(parent, glass, LENGTH / 2, 0.25, z, span, 0.5, 0.014)
    for (const y of [0.028, 0.493]) box(parent, steel, LENGTH / 2, y, z, span, 0.04, 0.055)
    for (let i = 0; i <= 12; i++)
      box(parent, steel, start + (span * i) / 12, 0.26, z, 0.038, 0.5, 0.036)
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
    const accent = new T.MeshBasicMaterial({ color: team[side] })
    const led = new T.MeshBasicMaterial({ color: team[side] })
    const indicate = (update: (m?: Match2024) => void) =>
      indicators.push((home, away) => update(home.side === side ? home : away))
    indicate((m) => {
      led.color.set(m?.amplified ? 0xffb120 : team[side])
    })
    box(parent, mat, x(WING_X), 0.002, WIDTH / 2, 0.05, 0.002, WIDTH)
    box(parent, black, x(START_X), 0.002, 3.8, 0.05, 0.002, 6.68)
    box(parent, mat, x(1.65), 0.003, 0.45, 3.3, 0.002, 0.05)
    for (const [i, a] of stage.zone.entries()) line(a, stage.zone[(i + 1) % 6], mat, 0.004)
    parent = group(scene)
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
      box(parent, black, a.x, 0.05, a.z, 0.37, 0.1, 0.37)
      for (const u of [-1, 1])
        for (const v of [-1, 1])
          beam(
            new T.Vector3(a.x + 0.12 * u, 0, a.z + 0.12 * v),
            new T.Vector3(a.x + 0.12 * u, 1.92, a.z + 0.12 * v),
            0.024,
          )
      for (let j = 0; j < 8; j++)
        for (const axis of [-1, 1]) {
          const y = j * 0.225
          beam(
            new T.Vector3(a.x - 0.12, y, a.z + axis * 0.12),
            new T.Vector3(a.x + 0.12, y + 0.225, a.z + axis * 0.12),
            0.012,
          )
          beam(
            new T.Vector3(a.x + axis * 0.12, y, a.z + 0.12),
            new T.Vector3(a.x + axis * 0.12, y + 0.225, a.z - 0.12),
            0.012,
          )
        }
      for (const y of [1.74, 1.96]) beam(point(0, y), point(1, y), 0.033)
      for (let j = 0; j < 12; j++)
        beam(point(j / 12, j % 2 ? 1.96 : 1.74), point((j + 1) / 12, j % 2 ? 1.74 : 1.96), 0.017)
      line(point(0.37, 0), point(0.63, 0), carbon, 1.56, 0.16, 0.65)
      line(point(0.38, 0), point(0.62, 0), mat, 1.25, 0.19, 0.08)
      // Sagging chain with alternating link planes.
      for (let j = 0; j < 37; j++) {
        const t = (j + 0.5) / 37
        const p = point(t, 0.72 + 1.04 * (t - 0.5) ** 2)
        const o = mesh(parent, new T.TorusGeometry(0.022, 0.0055, 5, 10), steel, p.x, p.y, p.z)
        o.scale.x = 1.94
        o.rotation.order = 'YXZ'
        o.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x)
        if (j % 2) o.rotation.x = Math.PI / 2
      }
    }
    batch(parent)
    parent = group(scene)
    structures.push({
      root: parent,
      bounds: [
        volume(x(-0.08), 1, WIDTH / 2, 0.42, 2.25, WIDTH),
        volume(x(0.34), 1.52, sp.z, 1.03, 3.04, 1.79),
        volume(amp.x, 0.71, 0, 1.48, 1.52, 0.3),
        volume((src.a.x + src.b.x) / 2, 0.59, (src.a.z + src.b.z) / 2, 1.82, 1.29, 1.05),
      ],
    })
    // Driver station kick plate, sight glass and work shelf.
    const end = WIDTH - 1.03
    box(parent, carbon, x(-0.055), 0.5, end / 2, 0.105, 1, end)
    box(parent, glass, x(-0.025), 1.49, end / 2, 0.025, 0.98, end)
    box(parent, steel, x(-0.19), 1, end / 2, 0.38, 0.039, end)
    box(parent, steel, x(-0.03), 1.98, end / 2, 0.07, 0.044, end)
    for (let j = 0; j <= 6; j++) box(parent, steel, x(-0.028), 1, (j * end) / 6, 0.07, 2, 0.06)
    for (let j = 0; j < 3; j++) {
      const z = (end * (j + 0.5)) / 3
      box(parent, mat, x(0.006), 0.67, z, 0.025, 0.45, 2.26)
      box(parent, carbon, x(-0.12), 1.15, z, 0.05, 0.28, 0.48)
      box(parent, accent, x(0.02), 0.9, z, 0.012, 0.025, 2.26)
    }
    line(src.a, src.b, carbon, 0.59, 0.085, 1.18)
    line(src.a, src.b, physical(0xfdb224), 1.2, 0.09, 0.07)
    line(src.a, src.b, mat, 0.82, 0.104, 0.2)
    // The low front base and overhanging, sloped speaker opening.
    box(parent, carbon, x(0.45), 0.275, sp.z, 0.9, 0.55, 1.9)
    box(parent, led, x(0.905), 0.31, sp.z, 0.015, 0.16, 1.84)
    box(parent, steel, x(0.46), 0.56, sp.z, 0.93, 0.05, 1.92)
    box(parent, carbon, x(-0.05), 1.75, sp.z, 0.17, 2.46, 1.28)
    box(parent, black, x(0.29), 2.51, sp.z, 0.76, 0.8, 1.24)
    for (const k of [-1, 1]) {
      box(parent, mat, x(0.31), 2.51, sp.z + k * 0.643, 0.77, 0.83, 0.07)
      box(parent, steel, x(0.19), 1.54, sp.z + k * 0.56, 0.38, 1.97, 0.052)
      box(parent, led, x(0.4), 1.37, sp.z + k * 0.56, 0.042, 1.55, 0.044)
    }
    box(parent, mat, x(0.675), 2.53, sp.z, 0.042, 0.74, 1.26)
    for (let j = 0; j < 6; j++)
      box(parent, carbon, x(0.701), 2.32 + j * 0.09, sp.z, 0.018, 0.021, 1.14)
    box(parent, black, x(0.235), 2.05, sp.z, 0.46, 0.04, 1.05).rotation.z = s * 0.264
    box(parent, white, x(0.48), 2.115, sp.z, 0.058, 0.048, 1.14)
    box(parent, accent, x(0.62), 2.946, sp.z, 0.16, 0.054, 1.32)
    box(parent, carbon, amp.x, 0.69, -0.06, 1.17, 1.38, 0.12)
    box(parent, mat, amp.x, amp.y, 0.012, amp.width + 0.22, amp.height + 0.22, 0.055)
    box(parent, black, amp.x, amp.y, 0.04, amp.width, amp.height, 0.04)
    box(parent, white, amp.x, amp.y - amp.height / 2, 0.046, amp.width, 0.026, 0.084)
    for (let j = 0; j < 2; j++) {
      const lamp = new T.MeshBasicMaterial()
      box(parent, lamp, amp.x + (j - 0.5) * 0.18, 1.4, 0, 0.14, 0.076, 0.08)
      indicate((m) => lamp.color.set(m && m.charge > j ? 0xffc329 : 0x444958))
    }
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
  const occluders = structures.map(({ root, bounds }) => {
    const pieces = root.children.map((child) => {
      const o = child as T.Mesh<T.BufferGeometry, T.Material>
      const solid = o.material,
        ghost = new T.MeshBasicMaterial({
          color: (solid as T.MeshStandardMaterial).color,
          transparent: true,
          opacity: 0.09,
          depthWrite: false,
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
  return (m: Match2024, camera: T.Camera, b: XZ, away?: Match2024) => {
    indicators.forEach((fn) => fn(m, away))
    focus.set(b.x, 0.28, b.z)
    ray.origin.copy(camera.position)
    ray.direction.subVectors(focus, camera.position).normalize()
    occluders.forEach((test) => test(camera.position))
  }
}

export function createTraffic(scene: T.Scene) {
  const roster = ['P1', 'P2', 'R1', 'R2', 'R3'].map((team) => ({
    team,
    alliance: 'blue' as Alliance,
  }))
  const arms: T.Group[] = []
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
  let side: Alliance | undefined
  return {
    roster,
    update(g: Game2024) {
      if (side !== g.side) {
        side = g.side
        roster.forEach((r, i) => (r.alliance = i < 2 ? g.side : g.side === 'blue' ? 'red' : 'blue'))
        models.roster(roster)
      }
      models.group.visible = g.traffic
      if (g.traffic) {
        models.update(g.peers)
        models.group.children.forEach((robot, i) => {
          robot.position.y = g.lift(g.peers[i]) * 0.26
          arms[i].rotation.z = cad.pitch - g.peerPlayers[i].pitch
        })
      }
    },
  }
}
