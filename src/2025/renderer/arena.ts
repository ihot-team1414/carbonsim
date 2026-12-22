import * as T from 'three'
import {
  batch,
  box,
  group,
  loadAssembly,
  mesh,
  physical,
  shadow,
  texture,
} from '../../../shared/view'
import { layerShader } from '../../../shared/view/cloth'
import { fieldSurfaces } from '../../../shared/view/fieldMaterials'
import { practiceTraffic } from '../../../shared/view/traffic'
import { ChassisSway } from '../../../shared/view/sway'
import {
  ALGAE_RADIUS,
  BARGE_ZONES,
  CORAL_BORE,
  CORAL_LENGTH,
  CORAL_RADIUS,
  LENGTH,
  MARKS,
  REEFS,
  WIDTH,
  ZONE_OUTLINES,
  sides,
  sign,
  tape,
  type Alliance,
  type XZ,
} from '../field'
import { design, inch } from '../design'
import { ALGAE_STRIDE, algaeStates, CORAL_STRIDE, type Frame } from '../replay'
import { EYE, hang } from '../climb'

const { PI, atan2, hypot, max, min } = Math
export const { fieldMaterial, floorIrradiance } = fieldSurfaces(
  LENGTH / 2,
  WIDTH / 2,
  LENGTH / 2,
  WIDTH / 2,
  true,
)
export const team = { blue: 0x1c5fe0, red: 0xd92231 }
const deep = { blue: 0x0c3f9e, red: 0xa31420 }

export const assetURL = (name: string) =>
  (location.pathname.endsWith('/2025') ? './2025/' : './') + name
const inline = (key: 'fieldAssembly') => (window as Window & { fieldAssembly?: string })[key]

type Part = { surface: string; geometry: T.BufferGeometry; at: T.Vector3 }
// Body names may carry the tile origin that the packer subtracted.
async function fieldParts() {
  const groups = new Map<string, Part[]>()
  for (const { body, surface, geometry } of await loadAssembly(
    assetURL('field.bin'),
    inline('fieldAssembly'),
  )) {
    const [name, origin] = body.split('|')
    const [x, y, z] = origin ? origin.split(',').map(Number) : [0, 0, 0]
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name)!.push({ surface, geometry, at: new T.Vector3(x, y, z) })
  }
  return groups
}

function tag(id: number) {
  // Black border with a coarse code. The packed plates carry no artwork.
  return texture(80, 80, (c) => {
    c.fillStyle = '#fff'
    c.fillRect(0, 0, 80, 80)
    c.fillStyle = '#0b0b0c'
    c.fillRect(8, 8, 64, 64)
    c.fillStyle = '#fff'
    let bits = (id * 2654435761) >>> 0
    for (let i = 0; i < 36; i++) {
      if (bits & 1) c.fillRect(16 + (i % 6) * 8, 16 + Math.floor(i / 6) * 8, 8, 8)
      bits = ((bits >>> 1) | ((bits & 1) << 31)) >>> 0
    }
  })
}

const weave = () => {
  const map = texture(64, 64, (c) => {
    c.clearRect(0, 0, 64, 64)
    c.strokeStyle = '#fff'
    c.lineWidth = 7
    c.strokeRect(0, 0, 64, 64)
  })
  map.wrapS = map.wrapT = T.RepeatWrapping
  return map
}

export async function createArena(scene: T.Scene) {
  const parts = await fieldParts()
  const root = group(scene)
  root.name = 'Field'
  const surfaces = new Map<string, T.Material>()
  const net = new T.MeshStandardMaterial({
    color: 0x2a2d31,
    alphaMap: weave(),
    alphaTest: 0.35,
    side: T.DoubleSide,
    roughness: 0.9,
  })
  net.alphaMap!.repeat.set(26, 26)
  const pipe = physical(0x8d2ba6, 0.02, 0.34)
  const light = (side: Alliance) =>
    new T.MeshStandardMaterial({
      color: 0x20242a,
      emissive: side === 'red' ? 0xff4a26 : 0x1f63ff,
      emissiveIntensity: 1.05,
      roughness: 0.5,
    })
  function material(surface: string, side?: Alliance) {
    const key = surface + (surface === 'alliance' ? side : '')
    const known = surfaces.get(key)
    if (known) return known
    const make = (): T.Material => {
      switch (surface) {
        case 'glass':
          return fieldMaterial('glass')
        case 'pipe':
          return pipe
        case 'net':
          return net
        case 'mesh':
          return fieldMaterial('plastic', 0x1b1d20)
        case 'panel':
          return fieldMaterial('plate', 0xb9bdc2)
        case 'pole':
          return fieldMaterial('pole')
        case 'steel':
          return fieldMaterial('steel', 0xa9adb3)
        case 'black':
          return fieldMaterial('plastic', 0x15171a)
        case 'tag':
          return physical(0xf2f3f4, 0, 0.6)
        case 'sign':
          return physical(0x0d4d72, 0, 0.6)
        case 'red':
        case 'blue':
          return physical(deep[surface], 0.05, 0.42)
        case 'light-red':
          return light('red')
        case 'light-blue':
          return light('blue')
        case 'alliance':
          return physical(deep[side!], 0.05, 0.42)
        default:
          return fieldMaterial('rail')
      }
    }
    const m = make()
    surfaces.set(key, m)
    return m
  }
  function add(name: string, parent: T.Object3D, side?: Alliance) {
    for (const { surface, geometry, at } of parts.get(name) ?? []) {
      const m = mesh(parent, geometry, material(surface, side), at.x, at.y, at.z)
      const clear = surface === 'glass'
      m.castShadow = !clear && surface !== 'net'
      if (clear) m.renderOrder = 2
      m.name = name + ' · ' + surface
    }
  }

  // Fixtures. The source is centred on the field, the packed copies on their
  // own origins. The red half is the blue half turned by 180 degrees.
  const structures = group(root)
  const centred = (parent: T.Object3D) => group(parent, LENGTH / 2, 0, WIDTH / 2)
  add('barge', centred(structures))
  const tagPlate = new T.PlaneGeometry(0.206, 0.206)
  for (const side of sides) {
    const half = group(structures, side === 'blue' ? 0 : LENGTH, 0, side === 'blue' ? 0 : WIDTH)
    half.rotation.y = side === 'blue' ? 0 : PI
    const reef = group(half, LENGTH / 2 - 168.69 * inch, 0, WIDTH / 2)
    add('reef', reef, side)
    const ids = side === 'blue' ? [21, 22, 17, 18, 19, 20] : [10, 9, 8, 7, 6, 11]
    ids.forEach((id, i) => {
      const a = (i * PI) / 3
      const plate = mesh(
        reef,
        tagPlate,
        new T.MeshStandardMaterial({ map: tag(id), roughness: 0.6 }),
        Math.cos(a) * 0.8345,
        12.13 * inch,
        Math.sin(a) * 0.8345,
      )
      plate.rotation.y = PI / 2 - a
      plate.castShadow = false
    })
    add('wall', group(half, 0, 0, WIDTH / 2), side)
    for (const hand of [-1, 1]) {
      const at = group(half, LENGTH / 2 - 312.15 * inch, 0, WIDTH / 2 + hand * 133.05 * inch)
      const turned = group(at)
      // The packed corner is at -z. Mirror the frame for the other corner.
      turned.rotation.y = hand < 0 ? -(PI / 2 - 36.05 * (PI / 180)) : PI / 2 - 36.05 * (PI / 180)
      add('station', turned, side)
    }
    // The packed guardrail is the one at -z with the red Processor in it.
    const rail = group(structures, LENGTH / 2, 0, WIDTH / 2)
    rail.rotation.y = side === 'red' ? 0 : PI
    add('rail', rail, side)
  }

  // Tape
  const lines = group(root)
  const ink = { blue: fieldMaterial('tape', 0x2f7fd0), red: fieldMaterial('tape', 0xd6392f) }
  const black = fieldMaterial('tape', 0x141517)
  batch(lines, (g) => {
    const line = (a: XZ, b: XZ, m: T.Material, w = tape, y = 0.0025) => {
      const o = box(
        g,
        m,
        (a.x + b.x) / 2,
        y,
        (a.z + b.z) / 2,
        hypot(b.x - a.x, b.z - a.z),
        0.0015,
        w,
      )
      o.rotation.y = -atan2(b.z - a.z, b.x - a.x)
    }
    for (const side of sides) {
      const [x0, x1, z0, z1] = BARGE_ZONES[side]
      const t = tape / 2
      line({ x: x0 + t, z: z0 }, { x: x0 + t, z: z1 }, ink[side])
      line({ x: x1 - t, z: z0 }, { x: x1 - t, z: z1 }, ink[side])
      const inner = side === 'blue' ? z1 - t : z0 + t
      line({ x: x0, z: inner }, { x: x1, z: inner }, ink[side], tape, 0.0035)
      const start = LENGTH / 2 - sign(side) * 46.9 * inch
      line({ x: start, z: 0 }, { x: start, z: WIDTH }, black)
      const zone = ZONE_OUTLINES[side]
      zone.forEach((a, i) => {
        const b = zone[(i + 1) % 6]
        const c = REEFS[side]
        const shrink = (p: XZ) => {
          const r = hypot(p.x - c.x, p.z - c.z)
          const k = (r - tape / 2 / Math.cos(PI / 6)) / r
          return { x: c.x + (p.x - c.x) * k, z: c.z + (p.z - c.z) * k }
        }
        line(shrink(a), shrink(b), ink[side])
      })
      for (const p of MARKS[side]) {
        line({ x: p.x - 0.05, z: p.z }, { x: p.x + 0.05, z: p.z }, black, 0.02)
        line({ x: p.x, z: p.z - 0.05 }, { x: p.x, z: p.z + 0.05 }, black, 0.02, 0.003)
      }
    }
  })
  lines.children.forEach((o) => (o.castShadow = false))

  // Rule overlays
  const zones = group(root)
  zones.name = 'Rule zones'
  const tint = (points: readonly XZ[], color: number, opacity: number) => {
    const shape = new T.Shape(points.map((p) => new T.Vector2(p.x, -p.z)))
    const m = new T.Mesh(
      new T.ShapeGeometry(shape).rotateX(-PI / 2),
      new T.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
    )
    m.position.y = 0.0012
    zones.add(m)
  }
  for (const side of sides) {
    tint(ZONE_OUTLINES[side], team[side], 0.16)
    const [x0, x1, z0, z1] = BARGE_ZONES[side]
    tint(
      [
        { x: x0, z: z0 },
        { x: x1, z: z0 },
        { x: x1, z: z1 },
        { x: x0, z: z1 },
      ],
      team[side],
      0.14,
    )
  }

  // Cages hang from the truss and follow the simulated swing.
  const pivotHeight = 61.6 * inch
  const cages = sides.flatMap((side) =>
    [0, 1, 2].map(() => {
      const top = group(scene, 0, pivotHeight, 0)
      const chain = group(top)
      const cage = group(top)
      add('chain', group(chain, 0, -pivotHeight, 0), side)
      add('cage', group(cage, 0, -pivotHeight, 0), side)
      return { top, chain, cage, side }
    }),
  )
  const axis = new T.Vector3(),
    up = new T.Vector3(0, 1, 0),
    corner = new T.Vector3()
  const lateral = new T.Vector3(),
    normal = new T.Vector3()
  const basis = new T.Matrix4()
  function hangCage(i: number, g: Frame, anchor: XZ, x: number, z: number) {
    const { top, chain, cage } = cages[i]
    top.position.set(anchor.x, pivotHeight, anchor.z)
    const own = g.side === (i < 3 ? 'blue' : 'red') && g.atoll.cage === i % 3
    if (!own) {
      // One rigid pendulum about the shackle.
      axis
        .set(x - anchor.x, -(pivotHeight - 15 * inch), z - anchor.z)
        .normalize()
        .negate()
      chain.quaternion.setFromUnitVectors(up, axis)
      cage.position.set(0, 0, 0)
      cage.quaternion.copy(chain.quaternion)
      return
    }
    // Held by the hooks: the chain stays plumb and the Cage leans over the
    // saddle with the robot.
    const r = g.robots[0]
    const h = hang(g.atoll.climb)
    const tilt = design.cageLean * g.atoll.climb + h.pitch
    chain.quaternion.identity()
    chain.scale.y = 1
    const c = Math.cos(r.yaw),
      s = Math.sin(r.yaw)
    axis.set(Math.sin(tilt) * c, Math.cos(tilt), Math.sin(tilt) * s)
    lateral.set(-s, 0, c)
    normal.crossVectors(axis, lateral)
    basis.makeBasis(normal, axis, lateral)
    cage.quaternion.setFromRotationMatrix(basis)
    const co = Math.cos(h.pitch),
      si = Math.sin(h.pitch)
    const ex = h.eye[0] * co + h.eye[1] * si,
      ey = h.eye[1] * co - h.eye[0] * si + h.lift
    corner.set(r.x + ex * c, ey, r.z + ex * s)
    // Put the eye of the Cage on the eye that the statics solved.
    const local = new T.Vector3(0, EYE - pivotHeight, 0).applyQuaternion(cage.quaternion)
    cage.position.copy(corner).sub(top.position).sub(local)
  }

  return {
    structures,
    update(g: Frame, showZones: boolean) {
      zones.visible = showZones
      const rest = sides.flatMap((side) =>
        [41.44, 84.37, 127.31].map((d) => ({
          x: LENGTH / 2,
          z: WIDTH / 2 - sign(side) * d * inch,
        })),
      )
      g.cages.forEach(([x, z], i) => hangCage(i, g, rest[i], x, z))
    },
  }
}

// Coral is a white PVC tube. Algae is a teal playground ball.
function tube() {
  const h = CORAL_LENGTH / 2,
    c = 0.0025
  const profile = [
    [CORAL_BORE, -h + c],
    [CORAL_BORE + c, -h],
    [CORAL_RADIUS - c, -h],
    [CORAL_RADIUS, -h + c],
    [CORAL_RADIUS, h - c],
    [CORAL_RADIUS - c, h],
    [CORAL_BORE + c, h],
    [CORAL_BORE, h - c],
    [CORAL_BORE, -h + c],
  ].map(([x, y]) => new T.Vector2(x, y))
  // Hard corners need their own normals.
  const parts = new T.LatheGeometry(profile, 40).toNonIndexed()
  parts.computeVertexNormals()
  const pos = parts.attributes.position,
    nor = parts.attributes.normal
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = pos.getZ(i),
      ny = nor.getY(i)
    if (Math.abs(ny) > 0.4) continue
    const r = hypot(x, z)
    const s = r > (CORAL_BORE + CORAL_RADIUS) / 2 ? 1 : -1
    nor.setXYZ(i, (s * x) / r, 0, (s * z) / r)
  }
  return parts
}
export function createPieces(scene: T.Scene) {
  const white = physical(0xf1efe6, 0, 0.42)
  const teal = layerShader(physical(0x1fae98, 0, 0.62), 'algae', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 ballPosition;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nballPosition=position;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 ballPosition;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
          vec3 q=normalize(ballPosition);
          vec2 uvb=vec2(atan(q.z,q.x)*22.,asin(q.y)*26.);
          vec2 cell=abs(fract(uvb)-.5);
          float groove=smoothstep(.36,.48,max(cell.x,cell.y));
          float near=1.-smoothstep(2.,7.,vViewPosition.z);
          diffuseColor.rgb*=1.-.16*groove*near;
          float seam=smoothstep(.012,.004,abs(q.y));
          diffuseColor.rgb*=1.-.35*seam*near;`,
      )
  })
  const coral = new T.InstancedMesh(tube(), white, 160)
  const algae = new T.InstancedMesh(new T.SphereGeometry(ALGAE_RADIUS, 36, 24), teal, 24)
  for (const m of [coral, algae]) {
    m.castShadow = m.receiveShadow = true
    m.frustumCulled = false
    m.instanceMatrix.setUsage(T.DynamicDrawUsage)
    m.layers.enable(1)
    scene.add(m)
  }
  coral.name = 'Coral'
  algae.name = 'Algae'
  const blobs = Array.from({ length: 24 }, () => shadow(scene, 0.42, 0.42, 0.55, 0.004))
  const matrix = new T.Matrix4(),
    q = new T.Quaternion(),
    up = new T.Vector3(0, 1, 0),
    d = new T.Vector3(),
    p = new T.Vector3(),
    one = new T.Vector3(1, 1, 1)
  const spin = new Map<number, { x: number; z: number; q: T.Quaternion }>()
  const roll = new T.Quaternion()
  return {
    coral,
    algae,
    update(g: Frame) {
      const n = g.coral.length / CORAL_STRIDE
      coral.count = n
      for (let i = 0; i < n; i++) {
        const k = i * CORAL_STRIDE
        d.set(g.coral[k + 4], g.coral[k + 5], g.coral[k + 6]).normalize()
        q.setFromUnitVectors(up, d)
        p.set(g.coral[k + 1], g.coral[k + 2], g.coral[k + 3])
        coral.setMatrixAt(i, matrix.compose(p, q, one))
      }
      coral.instanceMatrix.needsUpdate = true
      const m = g.algae.length / ALGAE_STRIDE
      algae.count = m
      for (let i = 0; i < m; i++) {
        const k = i * ALGAE_STRIDE
        p.set(g.algae[k + 1], g.algae[k + 2], g.algae[k + 3])
        // Presentation only: roll the seam with the measured travel.
        let s = spin.get(i)
        if (!s) spin.set(i, (s = { x: p.x, z: p.z, q: new T.Quaternion() }))
        const dx = p.x - s.x,
          dz = p.z - s.z,
          moved = hypot(dx, dz)
        if (moved > 1e-5 && moved < 0.4 && algaeStates[g.algae[k]] === 'floor')
          s.q.premultiply(
            roll.setFromAxisAngle(d.set(dz / moved, 0, -dx / moved), moved / ALGAE_RADIUS),
          )
        s.x = p.x
        s.z = p.z
        algae.setMatrixAt(i, matrix.compose(p, s.q, one))
        const blob = blobs[i]
        blob.visible = p.y < 0.6
        blob.position.set(p.x, 0.0045, p.z)
      }
      for (let i = m; i < blobs.length; i++) blobs[i].visible = false
      algae.instanceMatrix.needsUpdate = true
    },
  }
}

// Partners and rivals share the practice chassis with a simple mast and tray.
export function createTraffic(scene: T.Scene) {
  const roster = ['P1', 'P2', 'R1', 'R2', 'R3'].map((name) => ({
    team: name,
    alliance: 'blue' as Alliance,
  }))
  const trays: T.Group[] = []
  const stages: T.Group[] = []
  const models = practiceTraffic(scene, roster, fieldMaterial, (kit) => {
    const { steel, graphite, trim, rubber, box, link, axle, signal, camera, joint } = kit
    for (const s of [-1, 1]) {
      link(steel, [-0.03, 0.16], [-0.03, 0.98], s * 0.17, 0.046, 0.026)
      link(graphite, [-0.26, 0.17], [-0.03, 0.62], s * 0.17, 0.03, 0.02)
    }
    box(steel, -0.03, 0.965, 0, 0.046, 0.026, 0.34)
    box(steel, -0.03, 0.19, 0, 0.046, 0.026, 0.34)
    camera(-0.24, 0.29, -0.13)
    signal(-0.24, 0.27, 0.14)
    stages.push(
      joint([0, 0], () => {
        for (const s of [-1, 1]) link(steel, [0.01, 0.2], [0.01, 0.93], s * 0.135, 0.036, 0.022)
        box(steel, 0.01, 0.915, 0, 0.036, 0.022, 0.27)
      }),
    )
    trays.push(
      joint([0, 0], () => {
        for (const s of [-1, 1]) {
          link(trim, [0.0, 0.5], [0.0, 0.66], s * 0.1, 0.05, 0.02)
          link(trim, [0.0, 0.52], [0.24, 0.66], s * 0.074, 0.05, 0.012)
          axle(rubber, [0.05, 0.655], s * 0.074, 0.026, 0.03, 0x23bca9)
          axle(rubber, [0.17, 0.735], s * 0.074, 0.026, 0.03, 0x23bca9)
        }
        box(graphite, 0.11, 0.548, 0, 0.27, 0.008, 0.15, 0.6)
      }),
    )
  })
  // The shared chassis is a little narrower than these collision bumpers.
  const scale = (17.3 * inch) / 0.41
  let side: Alliance | undefined
  const sway = roster.map(() => new ChassisSway())
  return {
    roster,
    group: models.group,
    update(g: Frame) {
      if (side !== g.side) {
        side = g.side
        roster.forEach((r, i) => (r.alliance = i < 2 ? g.side : g.side === 'blue' ? 'red' : 'blue'))
        models.roster(roster)
      }
      models.group.visible = g.traffic
      if (!g.traffic) return
      const peers = g.robots.slice(1)
      models.update(peers)
      models.group.children.forEach((robot, i) => {
        const p = peers[i]
        const { pitch, roll } = sway[i].update(g.time, p)
        const grounded = 1 - min(1, p.rise * 8)
        robot.scale.set(scale, 1, scale)
        robot.position.y = p.rise
        robot.rotation.x += roll * grounded
        robot.rotation.z += pitch * grounded
        trays[i].position.y = p.mast
        stages[i].position.y = max(0, p.mast * 0.5)
      })
    },
  }
}
