import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { fieldMaterial } from './fieldMaterials'
import { terrainPose } from './terrain'

type Team = { team: number; alliance: 'red' | 'blue' }
type Pose = { x: number; z: number; yaw: number; vx: number; vz: number }
type Point = [x: number, y: number]
const sides = [-1, 1]

// Four individually wrapped, five-inch pads. Shorten the two end pads
// between the long ones while keeping the scale of the ink identical.
function bumperGeometry() {
  const pads = []
  for (let i = 0; i < 4; i++) {
    const pad = new RoundedBoxGeometry(i % 2 ? 0.652 : 0.82, 0.127, 0.084, 1, 0.015)
    const { position, uv } = pad.attributes
    // BoxGeometry's +Z face points out. Sample plain fabric on the returns.
    for (const { start, count, materialIndex } of pad.groups) {
      for (let j = start; j < start + count; j++) {
        if (materialIndex === 4)
          uv.setXY(j, 0.5 + position.getX(j) / 0.82, 0.5 + position.getY(j) / 0.127)
        else uv.setXY(j, 0.2, 0.5)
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
  canvas.height = 160
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = dye
  ctx.fillRect(0, 0, 1024, 160)
  for (const y of [12, 146]) {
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
  ctx.translate(512, 80)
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
  const trim = fieldMaterial('plate', [0xb18239, 0x357d78, 0x865079, 0x526c95, 0xbc6734][slot])
  const batches = new Map<T.Material, T.BufferGeometry[]>()
  function add(m: T.Material, g: T.BufferGeometry) {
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
  function axle(m: T.Material, [x, y]: Point, z: number, r: number, length: number) {
    add(m, new T.CylinderGeometry(r, r, length, 12).rotateX(Math.PI / 2).translate(x, y, z))
  }
  function pivot(p: Point, span: number) {
    axle(steel, p, 0, 0.012, span * 2 + 0.064)
    for (const s of sides) {
      axle(graphite, p, s * span, 0.054, 0.043)
      axle(trim, p, s * (span + 0.024), 0.036, 0.009)
    }
  }

  // Perimeter rails, inset drive pods, belly pan and strapped battery.
  box(graphite, 0, 0.107, 0, 0.62, 0.014, 0.62)
  for (const s of sides) {
    box(steel, 0, 0.143, s * 0.311, 0.65, 0.051, 0.026)
    box(steel, s * 0.311, 0.143, 0, 0.026, 0.051, 0.596)
    for (const x of [-0.268, 0.268]) {
      box(graphite, x, 0.078, s * 0.243, 0.042, 0.075, 0.011)
      axle(rubber, [x, 0.05], s * 0.271, 0.05, 0.042)
      axle(steel, [x, 0.05], s * 0.271, 0.033, 0.048)
      axle(graphite, [x, 0.05], s * 0.271, 0.017, 0.055)
      add(graphite, new T.CylinderGeometry(0.033, 0.033, 0.086, 10).translate(x, 0.157, s * 0.27))
    }
    box(graphite, 0, 0.159, s * 0.233, 0.45, 0.088, 0.047)
    box(steel, -0.182, 0.212, s * 0.064, 0.142, 0.008, 0.018)
    const loom = new T.CubicBezierCurve3(
      new T.Vector3(0.022, 0.15, s * 0.078),
      new T.Vector3(-0.04, 0.235, s * 0.134),
      new T.Vector3(0.136, 0.133, s * 0.155),
      new T.Vector3(0.164, 0.171, s * 0.223),
    )
    add(rubber, new T.TubeGeometry(loom, 8, 0.008, 5))
  }
  box(rubber, -0.182, 0.161, 0, 0.138, 0.094, 0.185)
  box(steel, 0.022, 0.135, 0, 0.13, 0.04, 0.186)
  box(graphite, 0.022, 0.159, 0, 0.11, 0.012, 0.134)

  // The amber robot signal light sits on a crossmember above the wiring.
  function signal(x: number, y: number, z: number) {
    box(graphite, x, y + 0.007, z, 0.048, 0.014, 0.047)
    add(amber, new T.CylinderGeometry(0.014, 0.019, 0.03, 10).translate(x, y + 0.029, z))
  }

  // A pair of cheek plates carries two roller axles and compliant wheels.
  function intake(wrist: Point, span: number, lower: Point, upper: Point) {
    for (const p of [lower, upper]) {
      axle(steel, p, 0, 0.01, 2 * span + 0.035)
      for (const s of sides) {
        link(graphite, wrist, p, s * span, 0.042, 0.012)
        axle(rubber, p, s * span * 0.69, 0.045, 0.05)
        axle(trim, p, s * span * 0.26, 0.041, 0.036)
      }
    }
    pivot(wrist, span)
  }

  if (slot === 0 || slot === 3) {
    // Twin-stage elevator. The second layout rakes the tracks over the nose.
    const raked = slot === 3
    const top: Point = raked ? [0.11, 0.94] : [-0.22, 1.055]
    const foot: Point = [-0.22, 0.19]
    const wrist: Point = raked ? [0.086, 0.5] : [0.04, 0.39]
    const span = raked ? 0.18 : 0.145
    const carriage: Point = [
      foot[0] + (top[0] - foot[0]) * ((wrist[1] - foot[1]) / (top[1] - foot[1])),
      wrist[1],
    ]
    for (const s of sides) {
      link(steel, foot, top, s * 0.235, 0.052, 0.026)
      link(graphite, foot, top, s * 0.217, 0.028, 0.011)
      link(steel, [foot[0], 0.236], [top[0], top[1] + 0.046], s * 0.196, 0.04)
      link(graphite, [0.2, 0.196], top, s * 0.258, 0.026, 0.018)
      axle(trim, top, s * 0.236, 0.038, 0.056)
      box(trim, ...carriage, s * 0.192, 0.082, 0.138, 0.039)
      link(steel, carriage, wrist, s * span, 0.049)
    }
    box(steel, top[0], top[1] + 0.046, 0, 0.034, 0.029, 0.42)
    signal(top[0], top[1] + 0.06, -0.126)
    box(graphite, ...carriage, 0, 0.04, 0.068, 0.39)
    intake(wrist, span, [0.292, 0.279], raked ? [0.31, 0.497] : [0.238, 0.463])
  } else {
    // Braced shoulder towers carry a folded elbow, four-bar or sliding boom.
    const shoulder: Point =
      slot === 1 ? [-0.175, 0.51] : slot === 2 ? [-0.205, 0.775] : [-0.207, 0.905]
    const wrist: Point = slot === 1 ? [0.136, 0.443] : slot === 2 ? [0.131, 0.51] : [0.105, 0.415]
    const elbow: Point = [-0.014, 0.972]
    const span = slot === 2 ? 0.185 : 0.133
    for (const s of sides) {
      link(steel, [-0.264, 0.172], shoulder, s * 0.225, 0.05)
      link(steel, [0.128, 0.186], shoulder, s * 0.225, 0.032)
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
      }
    }
    box(graphite, shoulder[0], shoulder[1] - 0.068, 0, 0.04, 0.029, 0.457)
    signal(shoulder[0], shoulder[1] - 0.054, -0.085)
    pivot(shoulder, 0.225)
    if (slot === 1) pivot(elbow, 0.178)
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
  const rubber = fieldMaterial('tread', 0x191a1d)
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
    const tilts:number[]=[]
    robots.forEach((robot, i) => {
      const pose = poses[i]
      robot.visible = !!pose
      if (!pose) return
      const { x, z, yaw } = pose
      const ground = terrainPose(x, z, yaw)
      ground.tilts.forEach((a,j)=>{if(a)tilts[j]=a})
      robot.position.set(x, ground.height, z)
      robot.rotation.set(ground.roll, -yaw, ground.pitch, 'YZX')
    })
    return tilts
  }
  function roster(next:Team[]){
    robots.forEach((robot,i)=>{
      const team=next[i]
      const name=`Team ${team.team} · ${team.alliance}`
      if(robot.name===name)return
      const pad=robot.children.at(-1)! as T.Mesh<T.BufferGeometry,T.MeshStandardMaterial>
      pad.material.map?.dispose()
      pad.material.dispose()
      pad.material=bumperCloth(team)
      robot.name=name
    })
  }
  return { group, update, roster }
}
