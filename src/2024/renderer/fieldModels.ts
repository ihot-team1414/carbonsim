import * as T from 'three'
import { box, group, mesh } from '../../../shared/view'
import type { fieldSurfaces } from '../../../shared/view/fieldMaterials'
import { photo } from '../../../shared/view/photo'
import diamondPhoto from '../../../shared/view/photo/diamond.webp'
import { AMPS, SOURCES, SUBWOOFER, SPEAKERS, STAGES, X, sign, type Alliance } from '../field'
import { fieldGraphics, treadRelief } from './fieldGraphics'
import type { Frame } from '../replay'
type Match2024 = Frame['match']

const inch = 0.0254,
  both = [-1, 1]
type XYZ = [number, number, number]
function bar(g: T.Group, m: T.Material, a: XYZ, b: XYZ, r: number) {
  const v = new T.Vector3(...b).sub(new T.Vector3(...a))
  const o = mesh(
    g,
    new T.CylinderGeometry(r, r, v.length(), 8),
    m,
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
    (a[2] + b[2]) / 2,
  )
  o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize())
}
function panel(g: T.Group, m: T.Material, a: XYZ, b: XYZ, c: XYZ, d?: XYZ) {
  const geom = new T.PlaneGeometry()
  if (!d) geom.setIndex([0, 2, 1])
  geom.setAttribute('position', new T.Float32BufferAttribute([...a, ...b, ...(d ?? c), ...c], 3))
  geom.computeVertexNormals()
  mesh(g, geom, m)
}
function facing(g: T.Group, x: number, z: number, angle: number) {
  const frame = group(g, x, 0, z)
  frame.rotation.y = angle
  return frame
}

export function fieldModels(material: ReturnType<typeof fieldSurfaces>['fieldMaterial']) {
  const graphics = fieldGraphics()
  const steel = material('steel'),
    plate = material('plate'),
    black = material('plastic', 0x17191e),
    glass = material('glass'),
    clear = material('deck'),
    vinyl = material('plastic', 0xbfc5cb)
  for (const m of [plate, black, clear, vinyl]) m.side = T.DoubleSide
  clear.forceSinglePass = true
  const tread = material('plate', 0xd6d8d9)
  tread.metalness = 0.62
  if (typeof document === 'undefined') tread.normalMap = treadRelief()
  else {
    // Rolled aluminium tread plate, photographed.
    tread.normalMap = photo(diamondPhoto, { repeat: true, anisotropy: 8 })
    tread.normalMap.name = 'Photo · diamond'
    tread.normalMap.repeat.setScalar(1 / 0.3)
  }
  tread.normalScale.setScalar(0.8)
  const stop = material('plastic', 0xbc1f23),
    auto = material('plastic', 0xe4b729)
  const foam = material('plastic', 0xf45713)

  // FE-01002/3. Build along local Y and rotate the horizontal sections onto
  // each spoke. Corner tubes are continuous through the upper junction.
  function truss(g: T.Group, length: number, bays: number) {
    const r = 0.127
    for (const i of both)
      for (const j of both) bar(g, steel, [i * r, 0, j * r], [i * r, length, j * r], 0.0254)
    for (let i = 0; i < 4; i++) {
      const face = facing(g, 0, 0, (i * Math.PI) / 2)
      for (let j = 0; j < bays; j++) {
        const y = (j * length) / bays,
          h = length / bays,
          s = j % 2 ? 1 : -1
        bar(face, steel, [-s * r, y, r], [s * r, y + h, r], 0.0127)
        if (j % 2 === 0) bar(face, steel, [-r, y, r], [r, y, r], 0.013)
      }
      bar(face, steel, [-r, length, r], [r, length, r], 0.017)
    }
  }
  function stage(root: T.Group, side: Alliance) {
    const { center, posts } = STAGES[side]
    const low = 28.25 * inch,
      top = 76.25 * inch,
      lip = 56.5 * inch
    const roof: T.Vector2[] = []
    const hub = group(root, center.x, 1.772, center.z)
    for (const y of [-0.135, 0.135]) {
      mesh(hub, new T.CylinderGeometry(0.183, 0.183, 0.022, 3), plate, 0, y, 0).rotation.y =
        (-sign(side) * Math.PI) / 2
    }
    posts.forEach((p, i) => {
      const dx = p.x - center.x,
        dz = p.z - center.z,
        radius = Math.hypot(dx, dz)
      const angle = Math.atan2(dx, dz)
      bar(
        hub,
        steel,
        [0.147 * Math.sin(angle), -0.135, 0.147 * Math.cos(angle)],
        [0.147 * Math.sin(angle), 0.135, 0.147 * Math.cos(angle)],
        0.02,
      )
      const leg = facing(root, p.x, p.z, angle)
      box(leg, black, 0, 0.005, 0, 0.61, 0.008, 0.61)
      box(leg, plate, 0, 0.053, 0, 0.32, 0.086, 0.306)
      truss(group(leg, 0, 0.096, 0), 72 * inch, 6)
      const spoke = group(leg, 0, 1.772, -0.1524)
      spoke.rotation.x = -Math.PI / 2
      truss(spoke, 48 * inch, 4)
      for (const k of both) {
        box(leg, plate, 0, 1.772, k * 0.151, 0.305, 0.021, 0.018)
        box(leg, steel, k * 0.13, 1.772, 0, 0.025, 0.024, 0.304)
      }
      // Four printed 36 x 18 inch boards, two on the podium spoke.
      for (const k of both) {
        if (i !== 0 && k !== -sign(side) * (i === 1 ? 1 : -1)) continue
        const board = facing(leg, k * 0.165, -0.305, (k * Math.PI) / 2)
        box(board, black, 0, 1.807, 0, 0.9144, 0.4572, 0.006)
        graphics.banner(board, 0, 1.807, 0.004)
      }
      box(leg, steel, 0, low + 0.022, -(radius + 0.54) / 2, 0.045, 0.044, radius - 0.54)
      box(leg, clear, 0, 1.167, -0.731, 0.1905, 0.793, 0.008)

      // The wide face opposite this post has its own gate, tag and microphone.
      const face = facing(root, center.x, center.z, angle + Math.PI)
      const z = 0.454,
        half = 23.5 * inch,
        outer = 12 * inch
      for (const k of both) {
        const x = k * (half - 0.022)
        box(face, steel, x, (low + top) / 2, z - 0.026, 0.044, top - low, 0.044)
        box(
          face,
          clear,
          (k * (outer + half)) / 2,
          (top + lip) / 2,
          z,
          half - outer,
          top - lip,
          0.006,
        )
        box(face, plate, k * (outer + 0.011), lip + 0.227, z - 0.028, 0.022, 0.454, 0.05)
      }
      for (const y of [low + 0.022, lip - 0.022, top - 0.022])
        box(face, steel, 0, y, z - 0.026, half * 2, 0.044, 0.044)
      box(face, clear, 0, (lip + low) / 2, z, 2 * half, lip - low, 0.006)
      box(face, plate, 0, 1.321, z - 0.017, 2 * half, 0.216, 0.012)
      graphics.tag(face, side === 'blue' ? [14, 16, 15][i] : [13, 11, 12][i], 0, 1.321, z - 0.009)
      box(face, clear, 0, lip + 0.226, z - 0.008, 0.605, 0.451, 0.005)
      bar(face, steel, [-outer, lip + 0.45, z], [outer, lip + 0.45, z], 0.008)
      bar(face, steel, [0, top, z - 0.042], [0, top + 12 * inch, z - 0.042], 0.0211)
      bar(
        face,
        black,
        [0, top + 12 * inch, z - 0.042],
        [0, top + 12 * inch + 0.001, z - 0.042],
        0.016,
      )
      for (const k of both)
        roof.push(new T.Vector2(k * 0.408, 0.397).rotateAround(new T.Vector2(), -face.rotation.y))

      // Parabolic droop with links equally spaced along arc length. Alternate
      // the plane of each link about its own tangent, including near the clips.
      const a = posts[(i + 1) % 3],
        b = posts[(i + 2) % 3]
      const halfSpan = Math.hypot(a.x - b.x, a.z - b.z) / 2 - 0.184
      const chain = group(face, 0, 0, z + 16.625 * inch)
      const rise = 48 * inch - low - 0.014
      const slope = (2 * rise) / halfSpan
      const arc = (u: number) => (u * Math.hypot(1, u) + Math.asinh(u)) / 2
      const n = Math.round((2 * halfSpan * arc(slope)) / slope / (1.24 * inch))
      for (let j = 0; j < n; j++) {
        const target = arc(slope) * ((2 * (j + 0.5)) / n - 1)
        let u = target
        for (let t = 0; t < 3; t++) u -= (arc(u) - target) / Math.hypot(1, u)
        const f = u / slope
        const link = mesh(
          chain,
          new T.TorusGeometry(0.0103, 0.00355, 4, 8),
          steel,
          f * halfSpan,
          low + 0.014 + rise * f * f,
          0,
        )
        link.scale.x = 1.92
        link.rotation.order = 'ZXY'
        link.rotation.z = Math.atan(u)
        if (j % 2) link.rotation.x = Math.PI / 2
      }
      for (const k of both) {
        const clip = mesh(
          chain,
          new T.TorusGeometry(0.027, 0.005, 5, 12),
          steel,
          k * (halfSpan + 0.036),
          48 * inch,
          0,
        )
        clip.scale.x = 1.8
        box(chain, plate, k * (halfSpan + 0.097), 48 * inch, -0.018, 0.098, 0.14, 0.03)
      }
    })
    roof.sort((a, b) => a.angle() - b.angle())
    mesh(
      root,
      new T.ShapeGeometry(new T.Shape(roof)).rotateX(Math.PI / 2),
      clear,
      center.x,
      81.46 * inch,
      center.z,
    )
  }
  function wall(root: T.Group, side: Alliance, paint: T.MeshStandardMaterial) {
    const s = sign(side),
      sp = SPEAKERS[side]
    const g = facing(root, X(side, 0), sp.z, (s * Math.PI) / 2)
    paint.side = T.DoubleSide
    const lamp = new T.MeshBasicMaterial({ color: paint.color })
    // Three 72-inch bays. The missing fourth bay is the speaker.
    for (const offset of [-67, 67, 139]) {
      const bay = group(g, -s * offset * inch, 0, 0)
      box(bay, tread, 0, 0.461, -0.01, 1.8288, 0.922, 0.02)
      box(bay, glass, 0, 1.45, -0.02, 1.823, 1.06, 0.012)
      box(bay, steel, 0, 0.873, -0.181, 1.753, 0.014, 0.311)
      box(bay, black, 0, 0.883, -0.225, 1.372, 0.009, 0.051)
      for (const y of [0.024, 0.923, 1.972]) box(bay, steel, 0, y, -0.023, 1.8288, 0.044, 0.045)
      box(bay, black, 0, 1.86, -0.067, 0.425, 0.174, 0.055)
      graphics.display(bay, 0, s < 0)
      for (const k of both) {
        bar(bay, black, [k * 0.796, 0.88, -0.173], [k * 0.796, 0.916, -0.173], 0.044)
        bar(bay, k > 0 ? stop : auto, [k * 0.796, 0.916, -0.173], [k * 0.796, 0.94, -0.173], 0.039)
        box(bay, steel, k * 0.896, 1, -0.028, 0.034, 2, 0.046)
        box(bay, plate, k * 0.62, 0.783, -0.149, 0.028, 0.028, 0.337).rotation.x = -0.53
      }
      for (let j = 0; j < 3; j++)
        bar(
          bay,
          lamp,
          [-s * 0.36, 1.765 + j * 0.064, -0.066],
          [-s * 0.36, 1.817 + j * 0.064, -0.066],
          0.044,
        )
    }
    box(g, black, 0, 0.99, -0.059, 62 * inch, 1.98, 0.042)
    graphics.tag(g, s > 0 ? 7 : 4, 0, 1.451, -0.036)
    graphics.tag(g, s > 0 ? 8 : 3, -s * 0.565, 1.451, -0.036)
    const bottom = sp.y - sp.height / 2,
      front = sp.y + sp.height / 2
    // GE-24300, sheet 2. The slanted lower edges of the cheeks span an
    // empty scoring plane. The return roof wraps over behind the wall.
    const profile: [number, number][] = [
      [-1.04, bottom],
      [-0.532, 2.492],
      [0, 2.492],
      [sp.depth, 2.329],
      [sp.depth, front],
      [0, bottom],
    ]
    for (const k of both) {
      const cheek = new T.Shape(profile.map(([z, y]) => new T.Vector2(-z, y)))
      mesh(
        g,
        new T.ShapeGeometry(cheek).rotateY(Math.PI / 2),
        plate,
        k * (sp.width / 2 + 0.02),
        0,
        0,
      )
      box(g, steel, k * 0.565, 0.99, -1.025, 0.044, 1.98, 0.044)
      for (const y of [0.025, 1.23, 1.957]) box(g, steel, k * 0.565, y, -0.547, 0.044, 0.044, 0.998)
      panel(
        g,
        paint,
        [k * 0.584, 1.945, 0.014],
        [k * 1.607, 1.945, 0.014],
        [k * 1.607, 1.989, 0.014],
        [k * 0.584, 2.49, 0.014],
      )
      graphics.wing(g, k)
      bar(g, steel, [k * 0.584, 2.49, 0.014], [k * 1.607, 1.989, 0.014], 0.011)
      bar(
        g,
        steel,
        [k * (sp.width / 2 + 0.012), bottom, 0],
        [k * (sp.width / 2 + 0.012), front, sp.depth],
        0.012,
      )
    }
    for (let j = 0; j < 4; j++) {
      const [z, y] = profile[j],
        [z2, y2] = profile[j + 1]
      panel(
        g,
        j === 3 ? clear : plate,
        [-0.547, y, z],
        [0.547, y, z],
        [0.547, y2, z2],
        [-0.547, y2, z2],
      )
      box(g, steel, 0, y, z, 1.185, 0.034, 0.031)
    }
    box(g, steel, 0, front + 0.023, sp.depth + 0.023, 1.18, 0.045, 0.046)
    box(g, steel, 0, bottom - 0.021, -0.019, 1.16, 0.042, 0.04)
    box(g, clear, 0, 1.57, -1.02, 1.13, 0.78, 0.01)
    box(g, black, 0, 1.227, -0.55, 1.085, 0.038, 0.93)
    const light = new T.MeshBasicMaterial()
    box(g, light, 0, 2.272, sp.depth - 0.012, 1.064, 0.031, 0.018)

    // Three vertical kick plates and three pitched faces around a vinyl dial.
    const { depth: d, lip: h, top: H, front: w, back } = SUBWOOFER
    box(g, black, 0, h / 2, d - 0.005, w * 2, h, 0.01)
    panel(g, vinyl, [-w, h, d], [w, h, d], [0.118, H, 0], [-0.118, H, 0])
    for (const k of both) {
      panel(g, black, [k * back, 0, 0], [k * w, 0, d], [k * w, h, d], [k * back, h, 0])
      panel(g, paint, [k * back, h, 0], [k * w, h, d], [k * 0.118, H, 0])
      panel(g, black, [k * back, 0, 0], [k * back, h, 0], [k * 0.118, H, 0], [k * 0.118, 0, 0])
      bar(g, black, [k * w, h, d], [k * 0.118, H, 0], 0.004)
      for (const f of [0.05, 0.29, 0.56, 0.8, 0.96]) {
        const x = k * (w * (1 - f) + 0.118 * f)
        box(g, black, x, h + f * (H - h) + 0.003, d * (1 - f), 0.024, 0.009, 0.019)
      }
    }
    const dial = group(g, 0, (h + H) / 2, d / 2)
    dial.rotation.x = -Math.atan2(d, H - h)
    graphics.volume(dial)
    for (const [r, z, m] of [
      [0.177, 0.004, plate],
      [0.157, 0.008, black],
      [0.128, 0.012, steel],
      [0.102, 0.016, plate],
      [0.056, 0.02, steel],
    ] as const)
      mesh(dial, new T.CircleGeometry(r, 40), m, 0, -0.236, z)
    const data = new Uint8Array(40)
    const strip = new T.DataTexture(data, 10, 1)
    const pixels = new T.MeshBasicMaterial({ map: strip })
    mesh(
      dial,
      new T.TorusGeometry(0.282, 0.017, 6, 60, Math.PI * 1.58),
      pixels,
      0,
      -0.236,
      0.012,
    ).rotation.z = -0.29 * Math.PI
    const lamps = amplifier(root, side, paint)
    let seconds = -1
    return (m?: Match2024) => {
      light.color.copy(m?.amplified ? paint.color : plate.color)
      const n = Math.ceil(m?.ampRemaining ?? 0)
      lamps(m)
      if (n === seconds) return
      seconds = n
      for (let j = 0; j < 10; j++) {
        const c = j < n ? paint.color : plate.color
        data.set([255 * c.r, 255 * c.g, 255 * c.b, 255], 4 * j)
      }
      strip.needsUpdate = true
    }
  }
  function amplifier(root: T.Group, side: Alliance, paint: T.MeshStandardMaterial) {
    const amp = AMPS[side],
      g = group(root, amp.x, 0, 0)
    const w = amp.width / 2,
      h = amp.height / 2,
      r = 0.102,
      d = amp.depth
    const outer = new T.Shape(
      [
        [-0.584, 0],
        [0.584, 0],
        [0.584, 1.222],
        [-0.584, 1.222],
      ].map(([x, y]) => new T.Vector2(x, y - amp.y)),
    )
    const opening = new T.Path()
    opening.moveTo(-w + r, -h)
    opening.lineTo(w - r, -h)
    opening.absarc(w - r, -h + r, r, -Math.PI / 2, 0, false)
    opening.lineTo(w, h - r)
    opening.absarc(w - r, h - r, r, 0, Math.PI / 2, false)
    opening.lineTo(-w + r, h)
    opening.absarc(-w + r, h - r, r, Math.PI / 2, Math.PI, false)
    opening.lineTo(-w, -h + r)
    opening.absarc(-w + r, -h + r, r, Math.PI, 1.5 * Math.PI, false)
    outer.holes.push(opening)
    mesh(g, new T.ShapeGeometry(outer, 6), paint, 0, amp.y, 0)
    box(g, black, 0, amp.y, -d - 0.013, 1.13, 0.57, 0.026)
    for (const k of both) {
      box(g, plate, 0, amp.y + k * (h + 0.01), -d / 2, 0.68, 0.02, d)
      box(g, plate, k * (w + 0.01), amp.y, -d / 2, 0.02, 0.51, d)
      box(g, steel, k * 0.558, 0.605, -0.03, 0.041, 1.21, 0.042)
      bar(g, steel, [k * 0.55, 0.04, -0.54], [k * 0.55, 0.71, -0.034], 0.018)
      for (const y of [0.07, 0.602, 0.85, 1.157])
        for (const x of [0.36, 0.532]) box(g, steel, k * x, y, 0.002, 0.012, 0.012, 0.005)
    }
    box(g, plate, 0, 1.208, -0.21, 1.163, 0.022, 0.41)
    box(g, black, 0, 1.159, -0.238, 1.155, 0.083, 0.358)
    box(g, plate, 0, 1.356, -0.019, 0.268, 0.267, 0.044)
    graphics.tag(g, side === 'red' ? 5 : 6, 0, 1.356, 0.006)
    const bulbs = [new T.MeshBasicMaterial(), new T.MeshBasicMaterial(), new T.MeshBasicMaterial()]
    for (const k of both) {
      const x = sign(side) * k * 0.477
      bar(g, black, [x, 1.221, -0.321], [x, 1.24, -0.321], 0.051)
      bar(g, k > 0 ? auto : paint, [x, 1.24, -0.321], [x, 1.255, -0.321], 0.047)
      bar(g, black, [x, 1.22, -0.12], [x, k > 0 ? 1.402 : 1.48, -0.12], 0.022)
      for (const j of k > 0 ? [2] : [0, 1]) {
        const y = j === 1 ? 1.405 : 1.33
        bar(g, black, [x, y - 0.009, -0.12], [x, y + 0.075, -0.12], 0.038)
        bar(g, bulbs[j], [x, y, -0.12], [x, y + 0.061, -0.12], 0.04)
      }
    }
    // Wire grid above the guardrail between the wall and the AMP.
    const end = amp.x - X(side, 0),
      span = Math.abs(end) - 0.584
    for (let i = 0; i <= 16; i++)
      box(g, black, -end + (sign(side) * span * i) / 16, 0.894, -0.032, 0.005, 0.765, 0.005)
    for (let i = 0; i <= 10; i++)
      box(g, black, -end + (sign(side) * span) / 2, 0.513 + i * 0.076, -0.032, span, 0.005, 0.005)
    return (m?: Match2024) => {
      const t = m?.elapsed ?? 0
      for (let j = 0; j < 2; j++) {
        const lit = (m?.charge ?? 0) > j || (j === 1 && m?.amplified && t % 0.5 < 0.25)
        bulbs[j].color.copy(lit ? paint.color : black.color)
      }
      bulbs[2].color.set(t < 60 && t % 1 < 0.5 ? 0xffbc20 : 0x69501e)
    }
  }

  function source(root: T.Group, side: Alliance) {
    const { a, b, width: w } = SOURCES[side]
    const g = facing(
      root,
      (a.x + b.x) / 2,
      (a.z + b.z) / 2,
      Math.atan2(-sign(side) * (b.z - a.z), -Math.abs(b.x - a.x)),
    )
    const span = Math.hypot(b.x - a.x, b.z - a.z)
    const lip = 36.75 * inch,
      h = 6 * inch,
      run = (16 * inch) / Math.tan((50 * Math.PI) / 180)
    box(g, glass, 0, lip / 2, -0.01, span, lip, 0.01)
    box(g, clear, 0, 1.397, -0.014, span, 0.606, 0.008)
    for (const y of [0.025, lip - 0.023, lip + h + 0.023, 1.648])
      box(g, steel, 0, y, -0.032, span, 0.045, 0.054)
    for (const k of both) {
      box(g, steel, k * (w / 2 + 0.022), 0.828, -0.032, 0.044, 1.656, 0.047)
      bar(g, steel, [k * 0.973, 0.02, -0.542], [k * 0.973, 0.619, -0.037], 0.019)
      box(g, plate, k * 0.639, 1.356, -0.025, 0.267, 0.267, 0.018)
      graphics.tag(g, side === 'blue' ? (k > 0 ? 1 : 2) : k > 0 ? 9 : 10, k * 0.639, 1.356, 0.003)
      box(g, steel, (k * w) / 6, lip / 2, -0.06, 0.039, lip, 0.04)
    }
    for (const y of [lip, lip + h]) {
      const ramp = box(
        g,
        y === lip ? black : clear,
        0,
        y + 8 * inch,
        -run / 2,
        w,
        0.012,
        Math.hypot(run, 16 * inch),
      )
      ramp.rotation.x = (50 * Math.PI) / 180
    }
    for (const i of [-3, -1, 1, 3]) {
      const x = (i * w) / 6
      panel(
        g,
        Math.abs(i) === 3 ? black : plate,
        [x, lip, 0],
        [x, lip + h, 0],
        [x, lip + h + 16 * inch, -run],
        [x, lip + 16 * inch, -run],
      )
    }
    // Two racks of edge-on foam notes visible through the lower shield.
    for (const y of [0.294, 0.683]) {
      for (const z of [-0.135, -0.345]) box(g, steel, 0, y - 0.15, z, 1.31, 0.023, 0.025)
      for (let i = -11; i <= 11; i++) {
        mesh(g, new T.TorusGeometry(0.1524, 0.0254, 6, 20), foam, i * 0.052, y, -0.241).rotation.y =
          Math.PI / 2
      }
    }
  }
  return { stage, wall, source }
}
