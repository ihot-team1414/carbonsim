import * as T from 'three'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz } from './fieldLayout'

// House lighting is static. Bake it into the folds and the faces of the
// furniture so the rig needs neither extra lights nor shadow-map draws.
export const floorY = -0.035
export const frontRow = 6.85
const halfWidth = 15
const halfDepth = 11

function curtain(span: number, bays: number) {
  const fabric = new T.PlaneGeometry(span, 6, span * 20, 10)
  const p = fabric.attributes.position
  const colors = new Float32Array(p.count * 3)
  const velvet = new T.Color(0x2b303c)
  const wash = new T.Color(0x465873)
  const color = new T.Color()
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i) + 3
    const u = (x / span + 0.5) * bays
    const phase = 18 * x + 0.55 * Math.sin(3 * x + y * 0.6) + 0.4 * Math.sin(7 * x)
    p.setZ(i, 0.054 * Math.sin(phase) + 0.014 * Math.sin(2 * phase))
    // A narrow floor uplight midway between each pair of truss legs.
    const offset = ((u - Math.floor(u) - 0.5) * span) / bays
    const beam = Math.exp(-((offset / (0.35 + y * 0.37)) ** 2) - y * 0.75)
    const fold = 0.64 + 0.26 * Math.cos(phase) + 0.1 * Math.cos(2 * phase)
    color
      .copy(wash)
      .multiplyScalar(beam)
      .add(velvet)
      .multiplyScalar(fold * (1 - 0.12 * y))
    color.toArray(colors, i * 3)
  }
  fabric.setAttribute('color', new T.BufferAttribute(colors, 3))
  return fabric
}

function furniture(shape: T.BufferGeometry, material: T.Material) {
  const transforms: T.Matrix4[] = []
  const colors: T.Color[] = []
  function box(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tilt = 0,
    roll = 0,
    light = 1,
  ) {
    const matrix = new T.Matrix4().makeRotationFromEuler(new T.Euler(tilt, 0, roll))
    matrix.scale(new T.Vector3(w, h, d)).setPosition(x, y, z)
    transforms.push(matrix)
    colors.push(new T.Color(color).multiplyScalar(light))
  }
  function finish() {
    const mesh = new T.InstancedMesh(shape, material, transforms.length)
    transforms.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, colors[i])
    })
    return mesh
  }
  return { box, finish }
}

type Box = ReturnType<typeof furniture>['box']

// Local +Z points away from the carpet on each side of the hall.
function rig(box: Box, span: number, depth: number, bays: number) {
  const z = depth - 0.42
  const alloy = 0x667081
  const pitch = span / bays
  for (let bay = 0; bay < bays; bay++) {
    const x = (bay + 0.5) * pitch - span / 2
    box(0x252831, x, 0.09, z, 0.44, 0.18, 0.27)
    box(0x8296ae, x, 0.184, z, 0.32, 0.012, 0.16)
    // Suspended twin battens with a recessed diffuser.
    box(0x333944, x, 4.12, z - 0.12, 1.69, 0.19, 0.32)
    for (const dir of [-1, 1]) {
      box(0xbec5ca, x + dir * 0.39, 4.09, z - 0.287, 0.74, 0.065, 0.018)
      box(0x525963, x + dir * 0.61, 4.33, z - 0.15, 0.034, 0.25, 0.034)
    }
    if (bay === 0) continue
    const leg = x - pitch / 2
    box(0x3e434a, leg, 0.04, z, 0.56, 0.08, 0.56)
    for (const dx of [-0.15, 0.15])
      for (const dz of [-0.15, 0.15]) box(alloy, leg + dx, 2.25, z + dz, 0.046, 4.5, 0.046)
    for (let i = 0; i < 14; i++) {
      const angle = ((i % 2 ? 1 : -1) * Math.PI) / 4
      box(alloy, leg, 0.22 + 0.3 * i, z - 0.15, 0.024, 0.42, 0.024, 0, angle)
      box(alloy, leg + 0.15, 0.22 + 0.3 * i, z, 0.024, 0.42, 0.024, angle)
    }
  }
  for (const y of [4.44, 4.75]) box(alloy, 0, y, z - 0.15, span, 0.05, 0.05)
  for (let i = 0; i < 3 * span; i++)
    box(
      0x4f5863,
      (i + 0.5) / 3 - span / 2,
      4.595,
      z - 0.15,
      0.023,
      0.45,
      0.023,
      0,
      i % 2 ? 0.82 : -0.82,
    )
}

// Sweep a single moulded shell through the seat pan, lumbar curve and
// rolled lip. Reuse the same small mesh for all 160 seats.
function seatShell() {
  const profile = [
    // height, depth, half-width, baked light
    [0.335, 0.31, 0.18, 0.33],
    [0.386, 0.275, 0.2, 0.55],
    [0.425, 0.31, 0.222, 1.05],
    [0.4, 0.56, 0.222, 0.65],
    [0.435, 0.64, 0.216, 0.4],
    [0.53, 0.68, 0.212, 0.54],
    [0.77, 0.747, 0.216, 0.72],
    [0.836, 0.76, 0.207, 0.8],
    [0.856, 0.776, 0.174, 1.3],
    [0.837, 0.8, 0.174, 0.63],
    [0.41, 0.703, 0.216, 0.32],
    [0.335, 0.62, 0.21, 0.29],
  ]
  const shell = new T.PlaneGeometry(1, 1, 6, profile.length - 1)
  const p = shell.attributes.position
  const colors = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) {
    const row = Math.floor(i / 7)
    const [y, z, w, light] = profile[row]
    const t = ((i % 7) - 3) / 3
    const edge = t * t
    p.setXYZ(i, t * w, y + (row < 5 ? 0.025 : -0.019) * edge, z - 0.045 * edge)
    // Light catches the rolled edge and falls away where the back cups
    // the seat pan. The recessed sides get less of the overhead wash.
    const rim = row === 8 || row === 2 ? 0.3 * (1 - edge) : 0
    const shade = light * (0.94 + 0.09 * t - 0.26 * edge + rim)
    colors.fill(shade, i * 3, i * 3 + 3)
  }
  shell.setAttribute('color', new T.BufferAttribute(colors, 3))
  return shell
}

// One shared, prelit riser for each bank of eight seats. Resolve the soft
// shadows of the pans and the narrower contact at each pedestal just once.
function riser() {
  const geometry = new T.BoxGeometry(1, 1, 1, 48, 1, 10)
  const { position, normal } = geometry.attributes
  const colors = new Float32Array(position.count * 3)
  for (let i = 0; i < position.count; i++) {
    const x = 4.06 * position.getX(i)
    const z = 0.83 * (position.getZ(i) + 0.5)
    const dx = x - (Math.floor(x * 2) + 0.5) * 0.5
    let shade = 0.54 + 0.24 * position.getY(i)
    if (normal.getY(i) > 0) {
      const leg = Math.exp(-((dx / 0.095) ** 2 + ((z - 0.54) / 0.14) ** 2))
      const pan = Math.exp(-((dx / 0.32) ** 2 + ((z - 0.54) / 0.29) ** 2))
      shade =
        (1 - 0.68 * leg) * (1 - 0.58 * pan) * (1 - 0.45 * T.MathUtils.smoothstep(z, 0.68, 0.83))
    }
    colors.fill(shade, i * 3, i * 3 + 3)
  }
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  return geometry
}

function bleachers(box: Box, seat: Box, platform: Box) {
  // Four rows on portable risers, with two half steps per aisle landing.
  for (let row = 0; row < 4; row++) {
    const h = 0.34 * (row + 1)
    const z = frontRow + row * 0.83
    for (let bank = -2; bank <= 2; bank++) {
      const x = bank * 5
      platform(0x444a52, x, h / 2, z + 0.415, 4.06, h, 0.83)
      box(0x686f79, x, h - 0.025, z, 4.06, 0.05, 0.03)
      box(0x444c55, x, h + 0.29, z + 0.54, 3.86, 0.062, 0.076)
      for (let col = 0; col < 8; col++) {
        const center = x + (col - 3.5) * 0.5
        const light = 1 - 0.09 * row + 0.075 * Math.sin(17 * center + row)
        box(0x41474e, center, h + 0.009, z + 0.54, 0.16, 0.018, 0.22)
        box(0x424951, center, h + 0.18, z + 0.54, 0.07, 0.36, 0.15)
        seat(0x526686, center, h, z, 1, 1, 1, 0, 0, light)
      }
      if (bank === 2) continue
      const aisle = x + 2.5
      for (let step = 0; step < 2; step++) {
        const top = h - step * 0.17
        const edge = z + (1 - step) * 0.415
        box(0x565964, aisle, top / 2, edge + 0.2075, 0.94, top, 0.415)
        box(0x898377, aisle, top - 0.016, edge, 0.94, 0.032, 0.026)
        box(0x303238, aisle, top + 0.001, edge + 0.049, 0.92, 0.002, 0.062)
        box(0xd7af71, aisle, top - 0.09, edge - 0.006, 0.16, 0.033, 0.018)
      }
    }
  }
  for (const x of [-12, -7.5, -2.5, 2.5, 7.5, 12]) {
    for (let i = 0; i < 4; i++)
      box(0x727b85, x, 0.34 * (i + 1) + 0.44, frontRow + i * 0.83 + 0.52, 0.043, 0.88, 0.043)
    box(0x838c96, x, 1.73, frontRow + 1.765, 0.048, 0.048, 3.12, -Math.atan(0.34 / 0.83))
  }
}

export function createVenue(scene: T.Scene) {
  const material = new T.MeshBasicMaterial({ vertexColors: true })
  const shape = new T.BoxGeometry()
  const { normal, position } = shape.attributes
  const colors = new Float32Array(normal.count * 3)
  for (let i = 0; i < normal.count; i++) {
    const facing = normal.getY(i) > 0 ? 1 : normal.getZ(i) < 0 ? 0.72 : 0.39
    const shade = facing * (0.85 + 0.3 * position.getY(i))
    colors.fill(shade, 3 * i, 3 * i + 3)
  }
  shape.setAttribute('color', new T.BufferAttribute(colors, 3))
  const walls: { wall: T.Group; normal: T.Vector3; nearest: number }[] = []
  const fabrics = [curtain(2 * halfWidth, 6), curtain(2 * halfDepth, 4)]
  for (let side = 0; side < 4; side++) {
    const end = side % 2 === 1
    const span = 2 * (end ? halfDepth : halfWidth)
    const depth = end ? halfWidth : halfDepth
    const bays = end ? 4 : 6
    const wall = new T.Group()
    wall.name = 'Venue · drape and truss'
    wall.position.set(cx, floorY, cz)
    wall.rotation.y = (side * Math.PI) / 2
    const cloth = new T.Mesh(fabrics[side % 2], material)
    cloth.rotation.y = Math.PI
    cloth.position.set(0, 3, depth)
    const batch = furniture(shape, material)
    rig(batch.box, span, depth, bays)
    if (side === 0) {
      const seats = furniture(
        seatShell(),
        new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }),
      )
      const platforms = furniture(riser(), material)
      bleachers(batch.box, seats.box, platforms.box)
      const risers = platforms.finish()
      risers.name = 'Venue · seating platforms'
      wall.add(seats.finish(), risers)
    }
    wall.add(cloth, batch.finish())
    scene.add(wall)
    walls.push({
      wall,
      normal: new T.Vector3(0, 0, 1).applyQuaternion(wall.quaternion),
      nearest: side === 0 ? frontRow : depth - 0.75,
    })
  }
  const eye = new T.Vector3()
  return (camera: T.Camera) => {
    // Orbit and portrait presets can place the eye outside the building.
    // Cut away only the sides between the eye and the playing surface.
    eye.set(camera.position.x - cx, 0, camera.position.z - cz)
    for (const { wall, normal, nearest } of walls) wall.visible = eye.dot(normal) < nearest - 0.12
  }
}
