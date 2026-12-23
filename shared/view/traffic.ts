import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { fieldSurfaces } from './fieldMaterials'
import { drape } from './cloth'
type Finish = ReturnType<typeof fieldSurfaces>['fieldMaterial']

export type Team = { team: number | string; alliance: 'red' | 'blue'; design?: number }
type Pose = { x: number; z: number; yaw: number; vx: number; vz: number }
export type Point = [x: number, y: number]
export type XYZ = [x: number, y: number, z: number]
export const sides = [-1, 1]
const padFace = 160
const clothHeight = padFace + 32
/** Where the number and the stitching sit on a printed cloth, for `loadRobot`. */
export const clothPrint = {
  width: 0.82,
  height: 0.127,
  depth: 0.084,
  band: 1 - padFace / clothHeight,
}

export function along(a: Point, b: Point, t: number): Point {
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
}

// Four individually wrapped, five-inch pads. Shorten the two end pads
// between the long ones while keeping the scale of the ink identical.
function bumperGeometry() {
  const pads = []
  for (let i = 0; i < 4; i++) {
    const pad = new RoundedBoxGeometry(i % 2 ? 0.652 : 0.82, 0.127, 0.084, 1, 0.015)
    const { position, uv } = pad.attributes
    // Keep the number on +Z. The last strip of the same texture wraps over
    // +Y so the binding and stitching read from the overhead match camera.
    const topBand = 1 - padFace / clothHeight
    for (const { start, count, materialIndex } of pad.groups) {
      for (let j = start; j < start + count; j++) {
        const u = 0.5 + position.getX(j) / 0.82
        if (materialIndex === 4) {
          uv.setXY(j, u, 1 - (0.5 - position.getY(j) / 0.127) * (1 - topBand))
        } else if (materialIndex === 2) {
          uv.setXY(j, u, (0.5 + position.getZ(j) / 0.084) * topBand)
        } else uv.setXY(j, 0.5, topBand / 2)
      }
    }
    pads.push(pad.translate(0, 0.1265, 0.368).rotateY((i * Math.PI) / 2))
  }
  return mergeGeometries(pads)
}

export function bumperCloth({ team, alliance }: Team, fieldMaterial: Finish) {
  const dye = alliance === 'blue' ? '#10379a' : '#b51526'
  const cloth = drape(fieldMaterial('tape'))
  cloth.name = `${alliance} bumper · ${team}`
  cloth.roughness = 0.92
  if (typeof document === 'undefined') {
    cloth.color.set(dye)
    return cloth
  }
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = clothHeight
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = dye
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = 'rgba(0,0,0,.14)'
  ctx.fillRect(0, clothHeight - 6, canvas.width, 6)
  for (const y of [12, 146, padFace + 6, clothHeight - 8]) {
    ctx.fillStyle = 'rgba(0,0,0,.22)'
    ctx.fillRect(0, y, 1024, 2)
    ctx.fillStyle = 'rgba(255,255,255,.25)'
    for (let x = 0; x < 1024; x += 8) ctx.fillRect(x, y + 2, 5, 1)
  }
  // Fit the actual glyph bounds to a four-inch print across font fallbacks.
  const number = String(team)
  ctx.font = '900 168px "Arial Black", Arial, sans-serif'
  const m = ctx.measureText(number)
  const scale = 128 / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent)
  ctx.translate(canvas.width / 2, padFace / 2)
  ctx.scale(scale, scale)
  ctx.fillStyle = '#fcfcfa'
  ctx.fillText(
    number,
    (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2,
    (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2,
  )
  cloth.map = new T.CanvasTexture(canvas)
  cloth.map.colorSpace = T.SRGBColorSpace
  cloth.map.anisotropy = 4
  return cloth
}

// Common representative chassis, wiring and fittings for practice traffic.
function machine(
  slot: number,
  steel: T.Material,
  graphite: T.Material,
  rubber: T.Material,
  amber: T.Material,
  fieldMaterial: Finish,
) {
  const trim = fieldMaterial('plate', [0xc68b35, 0x228c82, 0x925581, 0x4676ac, 0xd0642e][slot])
  let batches = new Map<T.Material, T.BufferGeometry[]>()
  const mechanisms: T.Group[] = []
  // The tread, cable jackets and compliant rollers share one matte material.
  // Tint the parts before merging to keep the entire assembly in one draw.
  function add(m: T.Material, g: T.BufferGeometry, dye = 0x1b1c20) {
    if (m === rubber) {
      const color = new T.Color(dye)
      const count = g.attributes.position.count
      const colors = new T.BufferAttribute(new Float32Array(count * 3), 3)
      for (let i = 0; i < count; i++) colors.setXYZ(i, color.r, color.g, color.b)
      g.setAttribute('color', colors)
    }
    if (!batches.has(m)) batches.set(m, [])
    batches.get(m)!.push(g)
  }
  function box(
    m: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    angle = 0,
  ) {
    add(m, new T.BoxGeometry(w, h, d).rotateZ(angle).translate(x, y, z))
  }
  function link(m: T.Material, [x, y]: Point, [u, v]: Point, z: number, h: number, d = 0.025) {
    box(m, (x + u) / 2, (y + v) / 2, z, Math.hypot(u - x, v - y), h, d, Math.atan2(v - y, u - x))
  }
  function axle(m: T.Material, [x, y]: Point, z: number, r: number, length: number, dye?: number) {
    const facets = r <= 0.012 ? 6 : r < 0.04 ? 8 : 12
    add(
      m,
      new T.CylinderGeometry(r, r, length, facets).rotateX(Math.PI / 2).translate(x, y, z),
      dye,
    )
  }
  function cable(from: XYZ, a: XYZ, b: XYZ, to: XYZ, dye?: number) {
    const path = new T.CubicBezierCurve3(
      new T.Vector3(...from),
      new T.Vector3(...a),
      new T.Vector3(...b),
      new T.Vector3(...to),
    )
    add(rubber, new T.TubeGeometry(path, 6, 0.006, 4), dye)
  }
  // Straight runs tangent to a pair of equal timing pulleys.
  function belt(a: Point, b: Point, z: number, radius: number) {
    const direction = Math.atan2(b[1] - a[1], b[0] - a[0])
    for (const s of sides) {
      const dx = -Math.sin(direction) * radius * s
      const dy = Math.cos(direction) * radius * s
      link(rubber, [a[0] + dx, a[1] + dy], [b[0] + dx, b[1] + dy], z, 0.006, 0.012)
    }
  }
  function pivot(p: Point, span: number) {
    axle(steel, p, 0, 0.012, span * 2 + 0.064)
    for (const s of sides) {
      axle(graphite, p, s * span, 0.054, 0.043)
      axle(trim, p, s * (span + 0.024), 0.036, 0.009)
    }
  }

  // Inset swerve modules. Each fork straddles a four-inch tread, with the
  // drive and steering cans side by side above the module plate.
  box(graphite, 0, 0.1085, 0, 0.62, 0.011, 0.62)
  for (const s of sides) {
    box(steel, 0, 0.143, s * 0.311, 0.65, 0.051, 0.026)
    box(steel, s * 0.311, 0.143, 0, 0.026, 0.051, 0.596)
    box(graphite, 0, 0.144, s * 0.213, 0.57, 0.06, 0.041)
    for (const end of sides) {
      const x = end * 0.258
      const z = s * 0.264
      for (const side of sides) box(graphite, x, 0.073, z + side * 0.025, 0.045, 0.08, 0.008)
      axle(rubber, [x, 0.0508], z, 0.0508, 0.041)
      axle(steel, [x, 0.0508], z, 0.015, 0.065)
      box(trim, end * 0.222, 0.127, z, 0.148, 0.026, 0.067)
      for (const center of [x, end * 0.186]) {
        add(graphite, new T.CylinderGeometry(0.029, 0.029, 0.081, 8).translate(center, 0.18, z))
        // Open collars around the cans need no hidden end faces.
        add(steel, new T.CylinderGeometry(0.03, 0.03, 0.009, 8, 1, true).translate(center, 0.21, z))
        box(rubber, center, 0.224, z, 0.024, 0.009, 0.017)
      }
    }
  }

  // Battery hold-downs, main breaker and distribution block. Keep the
  // positive lead separate from the black return on the exposed deck.
  box(rubber, -0.18, 0.161, 0, 0.164, 0.094, 0.18)
  for (const s of sides) {
    box(steel, -0.18, 0.211, s * 0.04, 0.176, 0.006, 0.017)
    for (const end of sides) box(steel, -0.18 + end * 0.085, 0.161, s * 0.04, 0.006, 0.094, 0.017)
    box(steel, -0.117, 0.216, s * 0.068, 0.022, 0.016, 0.022)
  }
  box(graphite, -0.032, 0.144, -0.111, 0.068, 0.06, 0.103)
  add(rubber, new T.BoxGeometry(0.03, 0.015, 0.045).translate(-0.032, 0.181, -0.111), 0xe5422f)
  box(steel, 0.076, 0.141, 0, 0.116, 0.054, 0.238)
  box(rubber, 0.076, 0.175, 0, 0.099, 0.014, 0.217)
  for (const s of sides) {
    box(trim, 0.076 + s * 0.037, 0.185, 0, 0.017, 0.008, 0.175)
    cable(
      [0.106, 0.181, s * 0.084],
      [0.202, 0.196, s * 0.112],
      [0.063, 0.206, s * 0.245],
      [0.186, 0.224, s * 0.264],
    )
  }
  const red = 0xd43728
  cable(
    [-0.117, 0.22, -0.068],
    [-0.116, 0.27, -0.114],
    [-0.029, 0.26, -0.172],
    [-0.032, 0.17, -0.15],
    red,
  )
  cable(
    [-0.032, 0.17, -0.07],
    [-0.032, 0.226, -0.03],
    [0.024, 0.2, -0.079],
    [0.038, 0.18, -0.082],
    red,
  )
  cable([-0.117, 0.22, 0.068], [-0.091, 0.28, 0.134], [0.017, 0.229, 0.152], [0.038, 0.18, 0.082])

  // The amber robot signal light sits on a crossmember above the wiring.
  function signal(x: number, y: number, z: number) {
    box(graphite, x, y + 0.007, z, 0.048, 0.014, 0.047)
    add(amber, new T.CylinderGeometry(0.014, 0.019, 0.03, 10).translate(x, y + 0.029, z))
  }

  // Forward-facing tracking camera mounted to a fixed rail.
  function camera(x: number, y: number, z: number) {
    box(rubber, x, y, z, 0.055, 0.042, 0.062)
    add(
      steel,
      new T.CylinderGeometry(0.017, 0.017, 0.011, 8)
        .rotateZ(Math.PI / 2)
        .translate(x + 0.032, y, z),
    )
    add(
      rubber,
      new T.CircleGeometry(0.013, 8).rotateY(Math.PI / 2).translate(x + 0.038, y, z),
      0x122236,
    )
  }

  function mergeParts() {
    const robot = new T.Group()
    for (const [material, parts] of batches) {
      robot.add(new T.Mesh(mergeGeometries(parts), material))
    }
    return robot
  }

  // Draw the mechanism in the chassis frame. Its merged parts then move
  // together about a local pivot, with one draw call per material.
  function joint([x, y]: Point, build: () => void) {
    const chassis = batches
    batches = new Map()
    build()
    const moving = mergeParts()
    batches = chassis
    moving.position.set(x, y, 0)
    moving.children.forEach((part) => part.position.set(-x, -y, 0))
    mechanisms.push(moving)
    return moving
  }
  function finish() {
    const robot = mergeParts()
    for (const joint of mechanisms) robot.add(joint)
    return robot
  }
  return {
    joint,
    slot,
    steel,
    graphite,
    rubber,
    trim,
    red,
    axle,
    box,
    link,
    signal,
    camera,
    cable,
    belt,
    pivot,
    finish,
  }
}
export type TrafficKit = ReturnType<typeof machine>
export function practiceTraffic(
  scene: T.Scene,
  teams: Team[],
  fieldMaterial: Finish,
  build: (kit: TrafficKit) => void,
  terrainPose: (
    x: number,
    z: number,
    yaw: number,
  ) => { height: number; pitch: number; roll: number; tilts: readonly number[] } = () => ({
    height: 0,
    pitch: 0,
    roll: 0,
    tilts: [],
  }),
) {
  const group = new T.Group()
  group.name = 'Match traffic'
  group.visible = false
  const steel = fieldMaterial('steel')
  const graphite = fieldMaterial('plate', 0x393f47)
  const rubber = fieldMaterial('tread', 0xffffff)
  rubber.vertexColors = true
  const amber = new T.MeshStandardMaterial({
    color: 0xe38319,
    emissive: 0xff7000,
    emissiveIntensity: 0.9,
  })
  const pads = bumperGeometry()
  const cloths: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>[] = []
  const robots = teams.map((team, i) => {
    const kit = machine((team.design ?? i) % 5, steel, graphite, rubber, amber, fieldMaterial)
    build(kit)
    const robot = kit.finish()
    robot.name = `Team ${team.team} · ${team.alliance}`
    const cloth = new T.Mesh(pads, bumperCloth(team, fieldMaterial))
    cloths.push(cloth)
    robot.add(cloth)
    robot.traverse((part) => {
      if (!(part instanceof T.Mesh)) return
      part.castShadow = part.receiveShadow = true
      part.layers.enable(1) // Main robot's deck reflection camera.
    })
    group.add(robot)
    return robot
  })
  scene.add(group)

  function update(poses: Pose[]) {
    const tilts: number[] = []
    robots.forEach((robot, i) => {
      const pose = poses[i]
      robot.visible = !!pose
      if (!pose) return
      const { x, z, yaw } = pose
      const ground = terrainPose(x, z, yaw)
      ground.tilts.forEach((a, j) => {
        if (a) tilts[j] = a
      })
      robot.position.set(x, ground.height, z)
      robot.rotation.set(ground.roll, -yaw, ground.pitch, 'YZX')
    })
    return tilts
  }
  function roster(next: Team[]) {
    robots.forEach((robot, i) => {
      const team = next[i]
      const name = `Team ${team.team} · ${team.alliance}`
      if (robot.name === name) return
      const pad = cloths[i]
      pad.material.map?.dispose()
      pad.material.dispose()
      pad.material = bumperCloth(team, fieldMaterial)
      robot.name = name
    })
  }
  return { group, update, roster }
}
