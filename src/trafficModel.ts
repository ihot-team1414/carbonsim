import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { fieldMaterial } from './fieldMaterials'
import { terrainPose } from './terrain'

type Team = { team: number; alliance: 'red' | 'blue' }
type Pose = { x: number; z: number; yaw: number; vx: number; vz: number }
type Point = [x: number, y: number]
type XYZ = [x: number, y: number, z: number]
const sides = [-1, 1]
const padFace = 160
const clothHeight = padFace + 32

function along(a: Point, b: Point, t: number): Point {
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

function bumperCloth({ team, alliance }: Team) {
  const dye = alliance === 'blue' ? '#1542b0' : '#c8172b'
  const cloth = fieldMaterial('tape')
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

// Zebra provides positions only. Assign representative 2023 mechanisms
// by roster slot, with all joints in their transport configuration.
function machine(
  slot: number,
  steel: T.Material,
  graphite: T.Material,
  rubber: T.Material,
  amber: T.Material,
) {
  const trim = fieldMaterial('plate', [0xc68b35, 0x228c82, 0x925581, 0x4676ac, 0xd0642e][slot])
  const batches = new Map<T.Material, T.BufferGeometry[]>()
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

  // A pair of cheek plates carries two roller axles and compliant wheels.
  function intake(wrist: Point, span: number, lower: Point, upper: Point) {
    // A belt from the live wrist shaft drives the bottom roller. The top
    // roller idles. Vary the contact patch with split and full-width tread.
    belt(wrist, lower, span + 0.025, 0.036)
    axle(trim, lower, span + 0.025, 0.036, 0.014)
    axle(trim, upper, span + 0.011, 0.021, 0.01)
    const urethane = [0x589f5a, 0x36ada6, 0xc78330, 0x60ad66, 0xd67833][slot]
    for (const p of [lower, upper]) {
      const wide = p === upper ? slot === 0 || slot === 4 : slot === 1 || slot === 3
      const reach = p === lower ? 0.037 : 0.02
      axle(steel, p, (reach - 0.017) / 2, 0.01, 2 * span + reach + 0.017)
      for (const s of sides) {
        link(graphite, wrist, p, s * span, 0.042, 0.012)
        if (wide) {
          axle(rubber, p, s * span * 0.46, 0.04, span * 0.83)
          axle(trim, p, s * (span - 0.013), 0.028, 0.012)
        } else {
          axle(rubber, p, s * span * 0.69, 0.047, 0.048, urethane)
          axle(rubber, p, s * span * 0.26, 0.045, 0.036)
        }
      }
    }
    pivot(wrist, span)
  }

  if (slot === 0 || slot === 3) {
    // Twin-stage elevator. The second layout rakes the tracks over the nose.
    const raked = slot === 3
    const top: Point = raked ? [0.11, 0.94] : [-0.22, 1.055]
    const foot: Point = [-0.22, 0.17]
    const wrist: Point = raked ? [0.086, 0.5] : [0.04, 0.39]
    const span = raked ? 0.18 : 0.145
    const carriage = along(foot, top, (wrist[1] - foot[1]) / (top[1] - foot[1]))
    const winch = along(foot, top, 0.1)
    const brace: Point = [0.116, 0.17]
    const tie = along(foot, top, 0.32)
    for (const p of [top, winch]) axle(steel, p, 0, 0.011, 0.548)
    axle(graphite, winch, 0.096, 0.037, 0.132)
    cable(
      [0.04, 0.18, -0.074],
      [-0.04, 0.23, -0.17],
      [-0.32, 0.18, -0.19],
      [carriage[0], carriage[1], -0.169],
    )
    for (const s of sides) {
      link(steel, foot, top, s * 0.216, 0.052, 0.026)
      link(graphite, foot, top, s * 0.198, 0.028, 0.011)
      link(steel, [foot[0], 0.216], [top[0], top[1] + 0.046], s * 0.18, 0.04)
      box(trim, 0.116, 0.144, s * 0.263, 0.056, 0.06, 0.074)
      link(graphite, brace, top, s * 0.263, 0.026, 0.018)
      box(trim, ...tie, s * 0.246, 0.036, 0.044, 0.048)
      link(trim, tie, along(brace, top, 0.56), s * 0.263, 0.019, 0.015)
      for (const p of [top, winch]) axle(trim, p, s * 0.24, 0.036, 0.032)
      belt(winch, top, s * 0.245, 0.036)
      box(trim, ...carriage, s * 0.19, 0.082, 0.138, 0.039)
      axle(steel, carriage, s * 0.214, 0.017, 0.045)
      link(steel, carriage, wrist, s * span, 0.049)
    }
    box(steel, top[0], top[1] + 0.046, 0, 0.034, 0.029, 0.42)
    signal(top[0], top[1] + 0.06, -0.126)
    camera(top[0], top[1] + 0.081, 0.092)
    box(graphite, ...carriage, 0, 0.04, 0.068, 0.39)
    intake(wrist, span, [0.292, 0.279], raked ? [0.31, 0.497] : [0.238, 0.463])
  } else {
    // Braced shoulder towers carry a folded elbow, four-bar or sliding boom.
    const shoulder: Point =
      slot === 1 ? [-0.175, 0.51] : slot === 2 ? [-0.205, 0.775] : [-0.207, 0.905]
    const wrist: Point = slot === 1 ? [0.136, 0.443] : slot === 2 ? [0.131, 0.51] : [0.105, 0.415]
    const elbow: Point = [-0.014, 0.972]
    const span = slot === 2 ? 0.185 : 0.133
    const rear: Point = [-0.264, 0.17]
    const front: Point = [0.128, 0.17]
    for (const s of sides) {
      link(steel, rear, shoulder, s * 0.218, 0.05)
      link(steel, front, shoulder, s * 0.218, 0.032)
      link(trim, along(rear, shoulder, 0.24), along(front, shoulder, 0.54), s * 0.218, 0.022, 0.017)
      if (slot === 1) {
        link(graphite, shoulder, elbow, s * 0.178, 0.073)
        link(trim, shoulder, elbow, s * 0.193, 0.015, 0.006)
        link(steel, elbow, wrist, s * span, 0.051)
      } else if (slot === 2) {
        const a: Point = [shoulder[0], shoulder[1] - 0.185]
        const b: Point = [wrist[0], wrist[1] - 0.185]
        link(graphite, a, shoulder, s * 0.204, 0.044)
        link(steel, a, b, s * span, 0.032)
        link(graphite, shoulder, wrist, s * span, 0.053)
        link(trim, b, wrist, s * 0.164, 0.045)
        axle(trim, a, s * 0.197, 0.034, 0.05)
        axle(steel, b, s * 0.177, 0.026, 0.055)
      } else {
        const collar: Point = [0.006, 0.57]
        link(graphite, shoulder, collar, s * span, 0.089, 0.054)
        link(trim, [-0.017, 0.607], collar, s * span, 0.098, 0.063)
        link(steel, collar, wrist, s * span, 0.056, 0.035)
        // Nested actuator and rod parallel to the sliding boom.
        const offset = ([x, y]: Point): Point => [x + 0.05, y + 0.032]
        link(steel, offset(shoulder), offset(collar), s * span, 0.024, 0.021)
        link(graphite, offset(collar), offset(wrist), s * span, 0.013, 0.013)
        for (const p of [shoulder, wrist]) axle(trim, offset(p), s * span, 0.016, 0.036)
      }
    }
    // Geared shoulder, live shaft and a service loop for the moving joint.
    axle(graphite, shoulder, 0.076, 0.037, 0.118)
    const clip: XYZ = [...along(front, shoulder, 0.15), 0.201]
    cable([0.04, 0.18, 0.074], [0.083, 0.228, 0.107], [0.134, 0.207, 0.198], clip, red)
    cable(
      clip,
      [...along(front, shoulder, 0.46), 0.201],
      [...along(front, shoulder, 0.92), 0.21],
      [...shoulder, 0.09],
      red,
    )
    box(graphite, ...clip, 0.032, 0.018, 0.025)
    box(graphite, shoulder[0] - 0.023, shoulder[1] - 0.068, 0, 0.05, 0.029, 0.457)
    signal(shoulder[0] - 0.036, shoulder[1] - 0.054, -0.085)
    camera(shoulder[0] + 0.029, shoulder[1] - 0.07, -0.021)
    pivot(shoulder, 0.225)
    if (slot === 1) {
      pivot(elbow, 0.178)
      for (const p of [shoulder, elbow]) axle(trim, p, 0.146, 0.034, 0.02)
      belt(shoulder, elbow, 0.146, 0.034)
    }
    intake(wrist, span, [0.311, 0.275], [0.298, slot === 2 ? 0.536 : 0.466])
  }
  const robot = new T.Group()
  for (const [material, parts] of batches) {
    robot.add(new T.Mesh(mergeGeometries(parts), material))
  }
  return robot
}

export function trafficModel(scene: T.Scene, teams: Team[]) {
  const group = new T.Group()
  group.name = 'Zebra match traffic'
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
  const robots = teams.map((team, i) => {
    const robot = machine(i % 5, steel, graphite, rubber, amber)
    robot.name = `Team ${team.team} · ${team.alliance}`
    robot.add(new T.Mesh(pads, bumperCloth(team)))
    for (const part of robot.children) {
      part.castShadow = part.receiveShadow = true
      part.layers.enable(1) // Main robot's deck reflection camera.
    }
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
      const pad = robot.children.at(-1)! as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
      pad.material.map?.dispose()
      pad.material.dispose()
      pad.material = bumperCloth(team)
      robot.name = name
    })
  }
  return { group, update, roster }
}
