import * as T from 'three'

// House lighting is static. Bake it into the folds and the faces of the
// trusses so the rig needs neither extra lights nor shadow-map draws.
export const floorY = -0.035
const halfWidth = 15
const halfDepth = 11

function curtain(span: number, bays: number, uplight = 0x54667f) {
  const fabric = new T.PlaneGeometry(span, 6, span * 20, 10)
  const p = fabric.attributes.position
  const colors = new Float32Array(p.count * 3)
  const velvet = new T.Color(0x25272d)
  const wash = new T.Color(uplight)
  const color = new T.Color()
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i) + 3
    const u = (x / span + 0.5) * bays
    const phase = 18 * x + 0.55 * Math.sin(3 * x + y * 0.6) + 0.4 * Math.sin(7 * x)
    p.setZ(i, 0.054 * Math.sin(phase) + 0.014 * Math.sin(2 * phase))
    // A narrow floor uplight midway between each pair of truss legs.
    const offset = ((u - Math.floor(u) - 0.5) * span) / bays
    const beam = 1.7 * Math.exp(-((offset / (0.35 + y * 0.37)) ** 2) - y * 0.62)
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

function trussBatch(shape: T.BufferGeometry, material: T.Material) {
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

type Box = ReturnType<typeof trussBatch>['box']

// Local +Z points away from the carpet on each side of the hall.
function rig(box: Box, span: number, depth: number, bays: number) {
  const z = depth - 0.42
  const alloy = 0x667081
  const pitch = span / bays
  for (let bay = 0; bay < bays; bay++) {
    const x = (bay + 0.5) * pitch - span / 2
    box(0x252831, x, 0.09, z, 0.44, 0.18, 0.27)
    box(0xc2d2e6, x, 0.184, z, 0.32, 0.012, 0.16, 0, 0, 3)
    // Suspended twin battens with a recessed diffuser.
    box(0x333944, x, 4.12, z - 0.12, 1.69, 0.19, 0.32)
    for (const dir of [-1, 1]) {
      box(0xfff3e2, x + dir * 0.39, 4.09, z - 0.287, 0.74, 0.085, 0.018, 0, 0, 7)
      box(0xfff3e2, x + dir * 0.39, 4.02, z - 0.13, 0.74, 0.012, 0.22, 0, 0, 11)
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

// Haze in the hall picks out each batten. A fan of two crossed quads fades
// toward its edges, with no depth writes or extra lights.
function beams(span: number, depth: number, bays: number) {
  const position: number[] = [],
    color: number[] = [],
    index: number[] = []
  const pitch = span / bays
  const rows = 6,
    cols = 8
  for (let bay = 0; bay < bays; bay++)
    for (let row = 0; row <= rows; row++)
      for (let col = 0; col <= cols; col++) {
        const t = row / rows,
          u = (2 * col) / cols - 1
        const i = position.length / 3
        position.push(
          (bay + 0.5) * pitch - span / 2 + u * (0.78 + 1.05 * t),
          4 - 3.3 * t,
          depth - 0.62 - 2.1 * t,
        )
        const light = 0.1 * (1 - t) ** 1.6 * (1 - u * u) ** 2
        color.push(light, 0.96 * light, 0.88 * light)
        if (row && col) index.push(i - cols - 2, i - cols - 1, i, i - cols - 2, i, i - 1)
      }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(color, 3))
  geometry.setIndex(index)
  const haze = new T.Mesh(
    geometry,
    new T.MeshBasicMaterial({
      vertexColors: true,
      blending: T.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      fog: false,
    }),
  )
  haze.name = 'Venue · haze'
  return haze
}

export function createVenue(scene: T.Scene, cx: number, cz: number, blueAtLeft = false) {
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
  const [blue, red] = [0x1c55c4, 0xb3242f]
  const long = curtain(2 * halfWidth, 6)
  const fabrics = [
    long,
    curtain(2 * halfDepth, 4, blueAtLeft ? red : blue),
    long,
    curtain(2 * halfDepth, 4, blueAtLeft ? blue : red),
  ]
  for (let side = 0; side < 4; side++) {
    const end = side % 2 === 1
    const span = 2 * (end ? halfDepth : halfWidth)
    const depth = end ? halfWidth : halfDepth
    const bays = end ? 4 : 6
    const wall = new T.Group()
    wall.name = 'Venue · drape and truss'
    wall.position.set(cx, floorY, cz)
    wall.rotation.y = (side * Math.PI) / 2
    const cloth = new T.Mesh(fabrics[side], material)
    cloth.rotation.y = Math.PI
    cloth.position.set(0, 3, depth)
    const batch = trussBatch(shape, material)
    rig(batch.box, span, depth, bays)
    wall.add(cloth, batch.finish(), beams(span, depth, bays))
    scene.add(wall)
    walls.push({
      wall,
      normal: new T.Vector3(0, 0, 1).applyQuaternion(wall.quaternion),
      nearest: depth - 0.75,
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
