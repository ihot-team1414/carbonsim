import * as T from 'three'
import { gunzipSync } from 'three/addons/libs/fflate.module.js'
import { fixtures, geometry } from './fieldCad'
import { addDetail } from '../../../shared/view/detail'
import { fieldMaterial } from './fieldMaterials'
import { vinylColor } from './gamePiece'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz } from '../fieldLayout'

const blue = 0x0f62c8,
  red = 0xc31c2c
const white = 0xe1e2de,
  black = 0x151820

function standard(color: number, metalness = 0, roughness = 0.65) {
  return new T.MeshStandardMaterial({ color, metalness, roughness })
}

// Coordinates here and on the drawings are relative to the centerline.
// Preserve the split CAD normals and per-vertex ambient occlusion. Only one
// long rail and one end wall are stored, including gate and shelf hardware.
function readFixtures() {
  const materials: Record<string, T.MeshStandardMaterial> = {
    alloy: fieldMaterial('rail', 0xb2bbc4),
    plate: fieldMaterial('plate'),
    trim: fieldMaterial('plate', 0x525a65),
    latch: fieldMaterial('pole', 0x363d44),
    clear: fieldMaterial('glass'),
    yellow: fieldMaterial('plastic', 0xf4c643),
    white: fieldMaterial('plastic', white),
    ramp: fieldMaterial('ramp', blue),
    tray: fieldMaterial('plastic', 0x26282e),
    cube: standard(vinylColor, 0, 0.36),
    cone: standard(0xffc219, 0.02, 0.48),
  }
  const bytes = gunzipSync(Uint8Array.from(atob(geometry), (c) => c.charCodeAt(0)))
  const parts: Record<string, T.Group> = {}
  let offset = bytes.byteOffset
  for (const [name, surface, count, length, center, scale] of fixtures) {
    const raw = new Int16Array(bytes.buffer, offset, count * 3)
    offset += count * 6
    const shading = new Int8Array(bytes.buffer, offset, count * 4)
    offset += count * 4
    const position = new Float32Array(count * 3)
    const normal = new Int8Array(count * 3)
    const color = new Uint8Array(count * 3)
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < 3; j++) {
        const a = i * 3 + j
        position[a] = (center[j] + raw[a] / scale) / 1000
        normal[a] = shading[4 * i + j]
        color[a] = shading[4 * i + 3]
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(position, 3))
    g.setAttribute('normal', new T.BufferAttribute(normal, 3, true))
    g.setAttribute('color', new T.BufferAttribute(color, 3, true))
    g.setIndex(new T.BufferAttribute(new Uint16Array(bytes.buffer, offset, length), 1))
    offset += length * 2
    if (surface !== 'clear') addDetail(g)
    const mat = materials[surface]
    mat.vertexColors = true
    const mesh = new T.Mesh(g, mat)
    mesh.name = name + ' · ' + surface
    mesh.castShadow = surface !== 'clear' && name !== 'supply'
    mesh.receiveShadow = true
    const part = (parts[name] ??= new T.Group())
    part.name = name
    part.add(mesh)
  }
  return parts
}

// One draw per finish for small repeated details. Dimensions in mm, matching
// field.txt. The transform is applied once to the whole batch.
function batch(parent: T.Group, name: string, material: T.Material, round = false) {
  const transforms: T.Matrix4[] = []
  const colors: T.Color[] = []
  function add(
    color: number,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
  ) {
    transforms.push(new T.Matrix4().makeScale(width, height, depth).setPosition(x, y, z))
    colors.push(new T.Color(color))
  }
  function finish(shadows = true) {
    const shape = round ? new T.CylinderGeometry(0.5, 0.5, 1, 16) : new T.BoxGeometry()
    const mesh = new T.InstancedMesh(shape, material, transforms.length)
    mesh.name = name
    mesh.scale.setScalar(0.001)
    mesh.castShadow = shadows
    mesh.receiveShadow = true
    transforms.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, colors[i])
    })
    parent.add(mesh)
  }
  return { add, finish }
}

function markings(parent: T.Group) {
  const tape = batch(parent, 'Gaffer tape · 50.8 mm', fieldMaterial('tape', 0xffffff))
  function stripe(color: number, x1: number, z1: number, x2: number, z2: number, height = 2) {
    tape.add(
      color,
      (x1 + x2) / 2,
      height / 2,
      (z1 + z2) / 2,
      Math.abs(x2 - x1),
      height,
      Math.abs(z2 - z1),
    )
  }
  stripe(white, -25.4, -4008.1, 25.4, 4008.1)
  for (const s of [-1, 1]) {
    const home = s > 0 ? blue : red
    const away = s > 0 ? red : blue
    // NAUO11–14. Butt the strips at the corners and at the barrier bases.
    stripe(home, s * 3365.2, -4008.1, s * 3416, 14.6)
    stripe(home, s * 3416, -36.2, s * 4911.4, 14.6)
    stripe(home, s * 4911.4, -36.2, s * 4962.2, 1472)
    stripe(away, s * 4911.4, 1493.5, s * 4962.2, 2776.2)
    stripe(away, s * 1609.4, 2725.4, s * 4911.4, 2776.2)
    stripe(away, s * 1558.6, 2725.4, s * 1609.4, 4008.1)
    // The three existing 66-inch sections already carry their front tape.
    stripe(home, s * 6841.8, -4008.1, s * 6892.6, -3774.8, 3.5)
    stripe(home, s * 6841.8, 1254.4, s * 6892.6, 1472, 3.5)
    stripe(home, s * 8274.1, -4572, s * 8324.9, -4025.8)
    stripe(home, s * 8751.6, 1471.6, s * 11277.6, 1522.4)
    stripe(away, s * 8751.6, 1522.4, s * 11277.6, 1573.2)
    stripe(away, s * 11226.8, 4572, s * 11277.6, 5181.6)
    stripe(away, s * 5664.2, 5130.8, s * 11226.8, 5181.6)
    stripe(away, s * 5613.4, 4770.4, s * 5664.2, 5181.6)
    stripe(white, s * 8986.5, -4572, s * 9037.3, 5130.8, 3)
    for (const z of [-3089, -1869.8, -650.6, 568.6]) {
      const x = s * 1203
      stripe(black, x - 50.8, z - 25.4, x + 50.8, z + 25.4)
      stripe(black, x - 25.4, z - 50.8, x + 25.4, z + 50.8, 3)
    }
  }
  tape.finish(false)
}

// FIRST manual 5.9.2. 16h5 data bits in the AprilTag family's spiral order,
// surrounded by a one-cell black border and a one-cell white quiet zone.
function visionTargets(parent: T.Group) {
  const ink = batch(parent, 'AprilTags 1–8', standard(0xffffff, 0, 0.79))
  const words = [0x31b6, 0x3859, 0x569c, 0x6c76, 0x7ddb, 0xaf09, 0xf5a1, 0xfb8b]
  const cols = [1, 2, 3, 2, 4, 4, 4, 3, 4, 3, 2, 3, 1, 1, 1, 2]
  const rows = [1, 1, 1, 2, 1, 2, 3, 2, 4, 4, 4, 3, 4, 3, 2, 3]
  function tag(s: number, id: number, x: number, y: number, z: number) {
    ink.add(0x535961, s * x, y, z, 1.2, 266.7, 266.7)
    ink.add(0xecece6, s * (x - 0.7), y, z, 0.4, 203.2, 203.2)
    ink.add(0x080909, s * (x - 1.6), y, z, 1, 152.4, 152.4)
    for (let i = 0; i < 16; i++) {
      if (words[id - 1] & (0x8000 >> i)) {
        ink.add(
          0xf5f5ef,
          s * (x - 2.7),
          y + (2.5 - rows[i]) * 25.4,
          z + s * (cols[i] - 2.5) * 25.4,
          1,
          25.4,
          25.4,
        )
      }
    }
  }
  for (const s of [-1, 1]) {
    tag(s, s < 0 ? 4 : 5, 7907.4, 695.3, 2741.6)
    for (let i = 0; i < 3; i++) tag(s, s < 0 ? i + 1 : 8 - i, 7243.3, 462.7, -2936.6 + 1676.4 * i)
  }
  ink.finish(false)
}

// In the packed practice bay the two outer dividers are NAUO1255 and
// NAUO1282. At a join one copy belongs to the center bay. At the ends the
// field model supplies the wider dividers. Share all other vertex buffers.
function outerRails(source: T.BufferGeometry) {
  const index = source.index
  if (!index || index.count !== 192592 * 3) return source
  const g = new T.BufferGeometry()
  for (const [name, attribute] of Object.entries(source.attributes)) g.setAttribute(name, attribute)
  // Triangle intervals from the two subassemblies after pack.py drops
  // degenerate faces. Keep NAUO1263–70 and NAUO1307.
  const triangles = new Uint32Array((192592 - 2 * 27526) * 3)
  triangles.set(index.array.subarray(27526 * 3, 119530 * 3))
  triangles.set(index.array.subarray(147056 * 3), (119530 - 27526) * 3)
  g.setIndex(new T.BufferAttribute(triangles, 1))
  addDetail(g)
  return g
}

// Fit the wider, handed end panels in place of the two repeated center
// ramps. Keep them in their respective bays for the section-isolation view.
function fitRamps(grid: T.Group, parts: Record<string, T.Group>) {
  let rails: T.BufferGeometry | undefined
  for (const bay of grid.children) {
    if (Math.abs(bay.position.z) < 1) continue
    const rail = bay.getObjectByName('field · rail')
    if (rail instanceof T.Mesh) {
      rails ??= outerRails(rail.geometry)
      rail.geometry = rails
    }
    const ramp = bay.getObjectByName('field · ramp')
    const source = (bay.position.z < 0 ? parts.leftRamp : parts.rightRamp).children[0] as T.Mesh
    const panel = source.geometry.translate(cx - bay.position.x, 0, cz - bay.position.z)
    if (ramp instanceof T.Mesh) {
      ramp.geometry = panel
      ramp.material = source.material
    } else {
      bay.add(source)
    }
  }
}

function opposite(parent: T.Group, source: T.Group) {
  const other = source.clone()
  other.traverse((node) => {
    if (!(node instanceof T.Mesh) || !(node.material instanceof T.MeshStandardMaterial)) return
    const color = node.material.color.getHex()
    if (color === blue || color === 0x204b88 || color === 0x1d4489) {
      node.material = node.material.clone()
      node.material.color.setHex(red)
    }
  })
  parent.add(other)
}

export function createField(scene: T.Scene, grid: T.Group, high: T.Group, low: T.Group): T.Group {
  const environment = new T.Group()
  environment.name = 'CHARGED UP · field'
  const cad = new T.Group()
  cad.position.set(cx, 0, cz)
  environment.add(cad)

  const parts = readFixtures()
  fitRamps(grid, parts)
  const farRail = parts.rail.clone()
  farRail.rotation.y = Math.PI
  cad.add(parts.rail, farRail, parts.wall, parts.wings, parts.supply)
  for (const part of [parts.wall, parts.wings, parts.supply]) {
    const copy = part.clone()
    copy.scale.x = -1
    cad.add(copy)
  }
  // Both substations occupy the same long side. Reflect across the
  // centerline, including the single substation's asymmetric wire guard.
  const reflection = new T.Group()
  reflection.name = 'Opposite grid and substations'
  reflection.position.x = 2 * cx
  reflection.scale.x = -1
  environment.add(reflection)
  for (const source of [grid, high, low]) opposite(reflection, source)
  markings(cad)
  visionTargets(cad)
  equipment(cad)
  scene.add(environment)
  return environment
}

function equipment(parent: T.Group) {
  const hardware = batch(
    parent,
    'Station hardware and scoring table',
    fieldMaterial('plastic', 0xffffff),
  )
  const lenses = batch(parent, 'Status lights and stops', standard(0xffffff, 0.18, 0.29), true)
  const lights = batch(
    parent,
    'Driver station LEDs',
    new T.MeshBasicMaterial({ toneMapped: false }),
  )
  const box = hardware.add
  const lamp = lenses.add

  for (const s of [-1, 1]) {
    const color = s > 0 ? blue : red
    for (const z of [-3046.4, -1217.6, 611.2]) {
      // FE-00004 shelf, hook-and-loop strip, driver I/O and emergency stop.
      box(black, s * 8453, 871, z, 80, 2, 1372)
      box(0x343940, s * 8392, 896, z - 732 * s, 125, 52, 150)
      lamp(0xffc226, s * 8392, 927, z - 732 * s, 78, 10, 78)
      lamp(0xc61926, s * 8392, 948, z - 732 * s, 51, 32, 51)
      box(black, s * 8331, 898, z + 726 * s, 85, 54, 182)
      for (const offset of [-42, 42]) box(0x8c9498, s * 8375, 898, z + 726 * s + offset, 4, 34, 31)

      // Top rail number sign, amber fault lens and twin alliance lenses.
      box(black, s * 8275, 2055, z, 86, 178, 540)
      box(0x373d43, s * 8275, 2145, z, 92, 8, 546)
      box(0x373d43, s * 8275, 1965, z, 92, 8, 546)
      box(color, s * 8229, 1980, z, 6, 17, 515)
      for (let i = 0; i < 3; i++) {
        lamp(black, s * 8275, 2157 + 56 * i, z, 82, 14, 82)
        lamp(i === 0 ? 0xb97317 : color, s * 8275, 2185 + 56 * i, z, 77, 42, 77)
      }
      lamp(black, s * 8275, 2324, z, 82, 13, 82)
      for (let i = -17; i <= 17; i++) lights.add(0x829096, s * 8254, 927, z + i * 49, 5, 7, 9)
      if (z === -1217.6) {
        box(0x232830, s * 8354, 541, z, 141, 477, 730)
        box(0x404956, s * 8426, 541, z, 5, 453, 707)
        for (let i = 0; i < 8; i++) box(black, s * 8430, 647 - i * 13, z, 4, 5, 424)
        box(black, s * 8335, 1882, z, 53, 128, 368)
        box(white, s * 8335, 1821, z, 56, 9, 370)
      }
    }
  }
  // The only assigned robot in this lab is team 1414, blue station 2.
  const digits = [
    [2, 6, 2, 2, 2, 2, 7],
    [1, 3, 5, 5, 7, 1, 1],
  ]
  for (let i = 0; i < 4; i++) {
    for (let row = 0; row < 7; row++)
      for (let col = 0; col < 3; col++) {
        if (digits[i % 2][row] & (4 >> col))
          lights.add(
            0xffbe53,
            8230,
            2064 + (3 - row) * 17,
            -1217.6 + (i * 4 + col - 7) * 24,
            5,
            13,
            18,
          )
      }
  }

  // Scoring table on the cable side. The CAD placeholder measures 20 x 2.5 ft.
  // The black skirt and rubber cable ramps have no hard specular lobe.
  const desk = batch(
    parent,
    'Scoring desk · skirt and cable protectors',
    new T.MeshLambertMaterial(),
  )
  desk.add(0x16181d, 0, 423, -5867.4, 6080, 914, 740)
  desk.add(0x22262c, 0, 895, -5867.4, 6096, 29, 762)
  for (let i = -24; i <= 24; i++) desk.add(0x1c2026, i * 123, 429, -5491, 53, 894, 16)
  for (const side of [-1, 1]) {
    desk.add(0x0f1014, side * 1016, 895, -5867, 5, 31, 762)
    const x = side * 2220
    desk.add(0x15161a, x, -12, -5035, 236, 46, 926)
    desk.add(0x34363c, x, 13, -5035, 124, 5, 922)
    for (const z of [-4650, -5420]) desk.add(0x9b7437, x, 17, z, 118, 4, 33)
  }
  desk.finish(false)
  for (let i = -2; i <= 2; i++) {
    const x = 1110 * i
    box(black, x, 922, -5867, 305, 24, 210)
    box(0x383e47, x, 1014, -5867, 51, 192, 44)
    box(black, x, 1190, -5867, 526, 312, 39)
    box(0x303842, x, 1190, -5888, 499, 285, 4)
    box(0x373942, x, 919, -6110, 423, 18, 143)
    box(0x464a52, x, 1190, -5846, 105, 73, 6)
  }
  hardware.finish()
  lenses.finish()
  lights.finish(false)
}
