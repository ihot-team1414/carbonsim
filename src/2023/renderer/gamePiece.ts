import * as T from 'three'
import { group, physical, mesh, box, texture, type Parent } from './model'
import {
  CONE_HEIGHT,
  CONE_REACH,
  CUBE_FEED,
  CUBE_GAP,
  CUBE_OFFSET,
  HAND,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
  REAR_RADIUS,
  type Piece,
  type PrintFrame,
} from '../kinematics'
import { REAR_HALF_SPACING, squeeze } from '../intake'

const TAU = Math.PI * 2
const sides = 48
const bell = (u: number) => Math.exp(-u * u)

function cone(g: T.Group) {
  // Trace both sides of the same wall, including the rolled open tip. The
  // outer radius drives both rings so that the inside stays hollow in the nip.
  const rings: { y: number; radius: number; outer: number; light: number }[] = []
  function ring(y: number, radius: number, outer = radius, light = 1) {
    rings.push({ y, radius, outer, light })
  }
  ring(0.02, 0.088)
  ring(0.024, 0.086)
  ring(0.027, 0.083)
  ring(0.031, 0.08)
  for (let j = 0; j <= 90; j++) ring(0.036 + j * 0.003, 0.078 - (0.058 * j) / 90)
  ring(0.309, 0.0196)
  ring(0.312, 0.0193)
  ring(0.315, 0.0191)
  ring(0.318, 0.019)
  ring(0.321, 0.019)
  const wall = rings.slice(3).reverse()
  ring(0.324, 0.0188, 0.019)
  ring(0.3255, 0.018, 0.019)
  ring(CONE_HEIGHT, 0.0168, 0.019)
  ring(CONE_HEIGHT, 0.0142, 0.019)
  ring(0.3255, 0.013, 0.019, 0.94)
  ring(0.324, 0.0122, 0.019, 0.8)
  for (const { y, radius } of wall) {
    const light = 0.48 + 0.28 * (Math.exp((y - CONE_HEIGHT) / 0.02) + Math.exp(-y / 0.08))
    ring(y, radius - 0.007, radius, light)
  }
  ring(0.026, 0.074, 0.083, 0.72)
  ring(0.016, 0.075, 0.088, 0.8)

  // Wrap indices instead of duplicating a meridian with different normals.
  const shell = new T.BufferGeometry()
  const pos = new T.BufferAttribute(new Float32Array(sides * rings.length * 3), 3)
  const color = new T.BufferAttribute(new Float32Array(pos.array.length), 3)
  const indices: number[] = []
  rings.forEach(({ y, light }, j) => {
    // The rubber is dullest around the molded foot. Bake the slight
    // variations into the ring samples so they follow the squeeze.
    const foot = bell((y - 0.028) / 0.012)
    for (let i = 0; i < sides; i++) {
      const a = j * sides + i,
        b = j * sides + ((i + 1) % sides)
      const angle = (TAU * i) / sides
      const rub = bell((y - (CONE_REACH - HAND) - 0.012 * Math.sin(3 * angle)) / 0.026)
      const wear = 0.5 + 0.26 * Math.sin(5 * angle + 53 * y) + 0.24 * Math.sin(13 * angle - 123 * y)
      const shade = light * (1 - 0.19 * foot - 0.12 * rub * wear)
      color.setXYZ(a, shade, shade * (1 - 0.06 * foot), shade)
      if (j) indices.push(a - sides, a, b - sides, b - sides, a, b)
    }
  })
  shell.setIndex(indices)
  shell.setAttribute('position', pos)
  shell.setAttribute('color', color)
  mesh(
    g,
    shell,
    physical(0xffc509, 0, 0.54, {
      vertexColors: true,
      emissive: 0xffa800,
      emissiveIntensity: 0.12,
    }),
  )

  let previous = -1
  g.userData.compress = (insertion: number) => {
    if (previous === insertion) return
    previous = insertion
    rings.forEach(({ y, radius, outer }, j) => {
      const [across, along] = squeeze(y, outer, insertion)
      // Leave room for the raised tread and the chords between axial samples.
      const guard = 0.00082 * Math.min(1, (1 - across) * 6)
      const arc = radius - outer * (1 - across) - guard
      const flat = outer * (along - across) + (guard * Math.PI) / 2
      // Reserve enough samples around the ends even on the tighter inner bend.
      const join = Math.min(0.65, flat / (flat + (arc * Math.PI) / 2))
      for (let i = 0; i < sides; i++) {
        const quadrant = (4 * i) / sides
        const t = Math.abs(((quadrant + 1) % 2) - 1)
        const angle = ((Math.max(0, t - join) / (1 - join)) * Math.PI) / 2
        const x = arc * Math.cos(angle)
        const z = t < join ? (flat * t) / join : flat + arc * Math.sin(angle)
        pos.setXYZ(j * sides + i, quadrant > 1 && quadrant < 3 ? -x : x, y, quadrant >= 2 ? -z : z)
      }
    })
    pos.needsUpdate = true
    shell.computeVertexNormals()
    shell.computeBoundingSphere()
  }
  g.userData.compress(0)

  const yellow = physical(0xffc20b, 0, 0.57, { emissive: 0xffa800, emissiveIntensity: 0.12 }),
    rim = physical(0xe89b09, 0, 0.54)
  const shape = new T.Shape()
  shape.moveTo(-0.099, -0.104)
  shape.lineTo(0.099, -0.104)
  shape.quadraticCurveTo(0.104, -0.104, 0.104, -0.099)
  shape.lineTo(0.104, 0.099)
  shape.quadraticCurveTo(0.104, 0.104, 0.099, 0.104)
  shape.lineTo(-0.099, 0.104)
  shape.quadraticCurveTo(-0.104, 0.104, -0.104, 0.099)
  shape.lineTo(-0.104, -0.099)
  shape.quadraticCurveTo(-0.104, -0.104, -0.099, -0.104)
  const hole = new T.Path()
  hole.absarc(0, 0, 0.073, 0, TAU, true)
  shape.holes.push(hole)
  mesh(
    g,
    new T.ExtrudeGeometry(shape, {
      depth: 0.012,
      bevelSize: 0.0024,
      bevelThickness: 0.0024,
      bevelSegments: 3,
    }),
    yellow,
    0,
    0.009,
  ).rotation.x = -Math.PI / 2
  mesh(g, new T.TorusGeometry(0.084, 0.0025, 8, 64), rim, 0, 0.025).rotation.x = Math.PI / 2
  for (const x of [-0.087, 0.087])
    for (const z of [-0.087, 0.087]) box(g, rim, x, 0.004, z, 0.03, 0.008, 0.03, 0.004)
}

const half = 0.121
export const vinylColor = 0x5f2cc4

// Across a weld the two panels turn down into a narrow trough. The vinyl
// puckers where the long edge is drawn tight toward the corners.
function weld(distance: number, along: number) {
  const wave = along * (1 - 0.38 * distance) + 0.025 * Math.sin(17 * along + 3 * distance)
  const folds = Math.sin(41 * wave) + 0.58 * Math.sin(99 * wave + 1.8)
  const tension = 0.14 + 0.76 * along * along + 0.4 * bell((along - 0.16) / 0.13)
  return (
    -0.005 * bell(distance / 0.031) +
    0.0013 * bell((distance - 0.054) / 0.022) +
    0.0022 * folds * bell((distance - 0.135) / 0.145) * tension
  )
}

function vinylMaps() {
  const size = 256
  const height = new Float32Array(size * size)
  const normals = new Uint8ClampedArray(size * size * 2)
  const finish = new Uint8Array(size * size * 2)
  let seed = 2023
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const u = (2 * x + 1) / size - 1
      const v = (2 * y + 1) / size - 1
      const edge = 1 - Math.max(Math.abs(u), Math.abs(v))
      const ripple = Math.sin(9 * u + 4 * v) * Math.cos(7 * v - 2 * u)
      const crease = bell((u + 0.67 * v - 0.98) / 0.045) * bell((v - 0.68) / 0.31)
      seed = (seed * 16807) % 2147483647
      const grain = seed / 2147483647 - 0.5
      // A broad, slightly lopsided crown breaks up the reflection of the
      // light banks even when a whole panel is only a few dozen pixels wide.
      height[i] =
        (0.169 + 0.017 * u - 0.022 * v) * (1 - u * u) * (1 - v * v) +
        0.0049 * ripple -
        0.0038 * crease +
        0.00023 * grain +
        weld(1 - Math.abs(u), v) +
        weld(1 - Math.abs(v), -u)
      const rub = bell((u - 0.56) / 0.24) * bell((v + 0.41 + u * 0.4) / 0.21)
      finish[2 * i + 1] = 147 + 12 * ripple + 34 * grain + 51 * rub + 23 * bell(edge / 0.15)
    }
  }
  // Differentiate in panel space once. Mipmaps average the fine creases
  // away in wide shots, without screen-space bump shimmer during a roll.
  for (let i = 0; i < height.length; i++) {
    const x = i % size
    const dx = height[x ? i - 1 : i] - height[x < size - 1 ? i + 1 : i]
    const dy = height[i < size ? i : i - size] - height[i + size < height.length ? i + size : i]
    normals[2 * i] = 128 + 127 * dx * (size / 4)
    normals[2 * i + 1] = 128 + 127 * dy * (size / 4)
  }
  const normalMap = new T.DataTexture(new Uint8Array(normals.buffer), size, size, T.RGFormat)
  const roughnessMap = new T.DataTexture(finish, size, size, T.RGFormat)
  for (const data of [normalMap, roughnessMap]) {
    data.wrapS = T.RepeatWrapping
    data.repeat.x = 2
    data.magFilter = T.LinearFilter
    data.minFilter = T.LinearMipmapLinearFilter
    data.generateMipmaps = true
    data.anisotropy = 4
    data.needsUpdate = true
  }
  // A single atlas keeps the printed and plain panels in one draw.
  const map = texture(1024, 512, (ctx) => {
    ctx.fillStyle = '#' + vinylColor.toString(16)
    ctx.fillRect(0, 0, 1024, 512)
    for (const x of [0, 512]) {
      ctx.strokeStyle = 'rgba(24, 8, 72, .22)'
      ctx.lineWidth = 6
      ctx.strokeRect(x, 0, 512, 512)
      ctx.strokeStyle = 'rgba(203, 182, 255, .11)'
      ctx.lineWidth = 2
      ctx.strokeRect(x + 7, 7, 498, 498)
    }
    ctx.translate(146, 146)
    ctx.scale(0.86, 0.86)
    ctx.strokeStyle = '#f7f7ff'
    ctx.lineWidth = 13
    ctx.beginPath()
    ctx.moveTo(36, 138)
    ctx.lineTo(101, 33)
    ctx.lineTo(165, 138)
    ctx.closePath()
    ctx.stroke()
    ctx.strokeRect(112, 90, 93, 93)
    ctx.beginPath()
    ctx.arc(102, 145, 47, 0, TAU)
    ctx.stroke()
    ctx.fillStyle = 'white'
    ctx.textAlign = 'center'
    ctx.font = 'italic 900 40px Arial'
    ctx.fillText('FIRST', 128, 235)
  })

  return { map, normalMap, roughnessMap }
}

let maps: ReturnType<typeof vinylMaps> | undefined
function vinyl() {
  if (typeof document === 'undefined') return physical(vinylColor, 0, 0.52)
  // Light passes through thin vinyl and comes back out coloured.
  const skin = (maps ??= vinylMaps())
  return physical(0xffffff, 0, 0.52, {
    ...skin,
    emissive: 0xffffff,
    emissiveMap: skin.map,
    emissiveIntensity: 0.16,
  })
}

// Project the original flat panels into the print frame before any rounding
// or roller dents. The two marks face ±Z, both with their tops toward +Y.
const flat = new T.BoxGeometry(0.242, 0.242, 0.242, 32, 48, 32)
const layouts = new Map<number, T.BufferAttribute>()
const identity: PrintFrame = [0, 0, 0, 1]
const rotation = new T.Quaternion()
const inverse = new T.Matrix4()
function panelUV(frame: PrintFrame = identity) {
  inverse.makeRotationFromQuaternion(rotation.fromArray(frame)).transpose()
  // Each cube symmetry is a signed permutation. Rounding removes residual
  // floating point error and gives q and -q the same cache entry.
  let key = 0
  for (let i = 0; i < 16; i++) {
    const axis = Math.round(inverse.elements[i])
    inverse.elements[i] = axis
    key = key * 3 + axis + 1
  }
  const cached = layouts.get(key)
  if (cached) return cached
  const { position, normal } = flat.attributes
  const uv = new T.BufferAttribute(new Float32Array(2 * position.count), 2)
  const p = new T.Vector3(),
    n = new T.Vector3()
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).applyMatrix4(inverse).divideScalar(half)
    n.fromBufferAttribute(normal, i).applyMatrix4(inverse)
    const u = n.z ? n.z * p.x : n.x ? -p.z : p.z
    const v = n.z ? p.y : n.x ? n.x * p.y : n.y * p.x
    uv.setXY(i, (n.z ? 0.25 : 0.75) + 0.25 * u, 0.5 + 0.5 * v)
  }
  layouts.set(key, uv)
  return uv
}

// A caught cube can exchange local axes as it enters the rollers. Change
// just its UVs. Resting clones share vertex buffers but can face independently.
const printViews = new WeakMap<object, Map<T.BufferAttribute, T.BufferGeometry>>()
export function setCubePrintFrame(cube: T.Group, frame?: PrintFrame) {
  const skin = cube.children[0].children[0] as T.Mesh
  const source = skin.geometry
  const uv = panelUV(frame)
  if (source.attributes.uv === uv) return
  const { position, normal } = source.attributes
  let views = printViews.get(position)
  if (!views) printViews.set(position, (views = new Map()))
  let view = views.get(uv)
  if (!view) {
    view = new T.BufferGeometry()
    view.setIndex(source.index)
    view.setAttribute('position', position)
    view.setAttribute('normal', normal)
    view.setAttribute('uv', uv)
    view.boundingSphere = source.boundingSphere
    view.groups = source.groups
    views.set(uv, view)
  }
  skin.geometry = view
}

// Keep separate UVs for the printed panels but share shading across the
// rounded edges, including the three-way junctions at the corners.
function panelNormals(geometry: T.BoxGeometry) {
  const { position, normal, uv } = geometry.attributes
  const buckets = new Map<string, number[]>()
  const point = new T.Vector3()
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i),
      v = uv.getY(i)
    if (u > 0 && u < 1 && v > 0 && v < 1) continue
    point.fromBufferAttribute(position, i)
    const key = point.toArray().join(',')
    const bucket = buckets.get(key)
    if (bucket) bucket.push(i)
    else buckets.set(key, [i])
  }
  const seams = [...buckets.values()].filter((ids) => ids.length > 1)
  const sum = new T.Vector3()
  return () => {
    geometry.computeVertexNormals()
    for (const ids of seams) {
      sum.set(0, 0, 0)
      for (const i of ids) sum.add(point.fromBufferAttribute(normal, i))
      sum.normalize()
      for (const i of ids) normal.setXYZ(i, sum.x, sum.y, sum.z)
    }
  }
}

export function cubeSkin() {
  const geometry = flat.clone()
  const pos = geometry.attributes.position
  const updateNormals = panelNormals(geometry)
  const point = new T.Vector3()
  for (let i = 0; i < pos.count; i++) {
    point.fromBufferAttribute(pos, i)
    // Six flat sheets welded together and pumped up. The faces belly out, the
    // welds pull in along their middles and the corners stay sharp. Work in
    // object space so adjacent UV islands meet at identical positions.
    const [a, b] = [Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)]
      .map((v) => v / half)
      .sort((u, v) => u - v)
    const edge = Math.max(0, (b - 0.52) / 0.48) ** 2.6
    const draw = edge * (0.098 - 0.01 * a * a)
    const pucker = edge * (1 - a * a) * 0.004 * Math.sin(46 * a)
    const belly = 1 - 0.03 * b * b * (1 - edge)
    point.set(
      point.x * (Math.abs(point.x) === half ? belly : 1),
      point.y * (Math.abs(point.y) === half ? belly : 1),
      point.z * (Math.abs(point.z) === half ? belly : 1),
    )
    // Adding zero turns -0 into 0, so both copies of a weld compare equal.
    point.multiplyScalar(1 - draw + pucker).addScalar(0)
    pos.setXYZ(i, point.x, point.y, point.z)
  }
  const rest = pos.array.slice()
  // Find the smallest indentation that clears the actual rounded shoulder.
  // The corners stand proud of the welds between them, so test every row.
  const shoulder: T.Vector2[] = []
  for (let i = 0; i < pos.count; i++) {
    if (pos.getX(i) > 0.07 && pos.getY(i) > 0.04)
      shoulder.push(new T.Vector2(pos.getX(i), pos.getY(i)))
  }
  function load(height: number, r: number, width: number) {
    let depth = 0
    for (const { x, y } of shoulder) {
      const d = y - height
      if (Math.abs(d) >= r) continue
      // The small allowance covers raised tread and linear interpolation.
      const limit = CUBE_GAP / 2 + r - Math.sqrt(r * r - d * d) - 0.001
      depth = Math.max(depth, ((x - limit) * half) / (x * bell(d / width)))
    }
    return depth
  }

  let previous = -1
  function deform(insertion: number) {
    if (insertion === previous) return
    previous = insertion
    const offset = CUBE_OFFSET + CUBE_FEED * (1 - insertion)
    // Both wheels are on the near face. The larger front roller meets
    // the shoulder first, then the smaller rear roller seats higher up.
    const front = offset - ROLLER_HALF_SPACING,
      rear = offset - REAR_HALF_SPACING
    const frontWidth = 0.039,
      rearWidth = 0.034
    const frontDent = load(front, ROLLER_RADIUS, frontWidth),
      rearDent = load(rear, REAR_RADIUS, rearWidth)
    for (let i = 0; i < pos.count; i++) {
      const x = rest[3 * i],
        y = rest[3 * i + 1],
        z = rest[3 * i + 2]
      const d = y - (x > 0 ? front : rear)
      const depth = x > 0 ? frontDent : rearDent
      if (!depth || d < -0.115) {
        pos.setXYZ(i, x, y, z)
        continue
      }
      const width = x > 0 ? frontWidth : rearWidth
      const contact = bell(d / width)
      const bulge = bell((d + 0.059) / 0.026)
      const edge = Math.abs(x) / half
      const pressure = depth / (half - CUBE_GAP / 2)
      // Displaced air rounds out the free panel below the grip. Tension
      // folds run diagonally away from the ends of each contact patch.
      const fold = bell((d + 0.042 + (0.1 - Math.abs(z)) * 0.46) / 0.008)
      const crease = fold * bell((Math.abs(z) - 0.082) / 0.038)
      const dx = edge * (pressure * (0.004 * bulge - 0.003 * crease) - depth * contact)
      const dz = pressure * edge * edge * (0.082 * contact + 0.036 * bulge - 0.032 * crease)
      pos.setXYZ(i, x + Math.sign(x) * dx, y, z * (1 + dz))
    }
    pos.needsUpdate = true
    updateNormals()
    geometry.computeBoundingSphere()
  }
  deform(0)
  return { geometry, deform }
}

export function gamePiece(parent: Parent, p: Piece) {
  const g = group(parent)
  if (p === 'cone') cone(g)
  else {
    const pivot = group(g, 0, half)
    const { geometry, deform } = cubeSkin()
    mesh(pivot, geometry, vinyl())
    setCubePrintFrame(g)
    g.userData.grip = (insertion: number, roll: number, bank = 0, face = 0) => {
      pivot.rotation.set(bank, -face, roll, 'ZXY')
      deform(insertion)
    }
  }
  return g
}
