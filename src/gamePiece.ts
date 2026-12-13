import * as T from 'three'
import { group, physical, mesh, box, noise, texture, type Parent } from './model'
import {
  CONE_HEIGHT,
  CUBE_FEED,
  CUBE_GAP,
  CUBE_OFFSET,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
  REAR_RADIUS,
  type Piece,
} from './kinematics'
import { REAR_HALF_SPACING, squeeze } from './intake'

const TAU = Math.PI * 2
const sides = 48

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
  rings.forEach(({ light }, j) => {
    for (let i = 0; i < sides; i++) {
      const a = j * sides + i,
        b = j * sides + ((i + 1) % sides)
      color.setXYZ(a, light, light, light)
      if (j) indices.push(a - sides, a, b - sides, b - sides, a, b)
    }
  })
  shell.setIndex(indices)
  shell.setAttribute('position', pos)
  shell.setAttribute('color', color)
  mesh(g, shell, physical(0xffbf08, 0, 0.39, { vertexColors: true }))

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

  const yellow = physical(0xffbb08, 0, 0.44),
    rim = physical(0xe89b09, 0, 0.49)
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

function vinyl() {
  const grain = noise(256)
  grain.repeat.set(3, 3)
  const logo = texture(512, 512, (ctx) => {
    ctx.fillStyle = '#773bc3'
    ctx.fillRect(0, 0, 512, 512)
    // Shallow heat welds set in from the rounded shoulders of each panel.
    for (const [inset, color] of [
      [55, '#8347cd'],
      [57, '#6330ae'],
      [61, '#6936b5'],
      [63, '#854acd'],
    ] as const) {
      ctx.strokeStyle = color
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.roundRect(inset, inset, 512 - 2 * inset, 512 - 2 * inset, 44)
      ctx.stroke()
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

  return physical(0xffffff, 0, 0.38, { map: logo, bumpMap: grain, bumpScale: 0.00009 })
}

const half = 0.121
const bell = (u: number) => Math.exp(-u * u)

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
  const geometry = new T.BoxGeometry(0.242, 0.242, 0.242, 32, 48, 32)
  const pos = geometry.attributes.position
  const updateNormals = panelNormals(geometry)
  const point = new T.Vector3(),
    core = new T.Vector3()
  for (let i = 0; i < pos.count; i++) {
    point.fromBufferAttribute(pos, i)
    core.copy(point).clampScalar(-0.082, 0.082)
    // The centers crown slightly above the welded edges. Use object space
    // for the wrinkles so adjacent UV islands meet at identical positions.
    const [a, b] = [Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)].sort((u, v) => u - v)
    const crown = (0.004 * (a * a + b * b)) / (2 * half * half)
    const fold = bell((b - 0.092) / 0.009) * (0.0009 + 0.0006 * Math.sin(135 * a))
    point
      .sub(core)
      .normalize()
      .multiplyScalar(0.039 - crown - fold)
      .add(core)
    pos.setXYZ(i, point.x, point.y, point.z)
  }
  const rest = pos.array.slice()
  // Find the smallest indentation that clears the actual rounded shoulder.
  // At z = 0 the panel is widest. Both sides share this rest silhouette.
  const shoulder: T.Vector2[] = []
  for (let i = 0; i < pos.count; i++) {
    if (pos.getZ(i) === 0 && pos.getX(i) > 0.08 && pos.getY(i) > 0.04)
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
    g.userData.grip = (insertion: number, roll: number, bank = 0, face = 0) => {
      pivot.rotation.set(bank, -face, roll, 'ZXY')
      deform(insertion)
    }
  }
  return g
}
