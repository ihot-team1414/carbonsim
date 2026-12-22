import { bumperCloth, bumperWeave } from '../../../shared/view/cloth'
import * as T from 'three'
import { fieldMaterial } from './fieldMaterials'
import sponsorDeck from './sponsor-deck.png?inline'
import { loadAssembly } from '../../../shared/view/assembly'
import { addDetail } from '../../../shared/view/detail'
import {
  group,
  physical,
  mesh,
  box,
  cylinder,
  batch,
  texture,
  shadow,
  steel,
  black,
  machined,
  rubber,
  robotMaterials,
} from '../../../shared/view/model'
import { BUMPER, HAND, ROLLER_HALF_SPACING, ROLLER_RADIUS } from '../kinematics'
const TAU = Math.PI * 2
// The tube axes follow local X. Unwrap each triangle across the back seam
// before interpolating so the weave stays continuous.
function carbonTube(geometry: T.BufferGeometry, upper: boolean) {
  const { position, uv } = geometry.attributes
  const axisZ = upper ? 0.09015 : 0.0012
  const length = upper ? 1.1 : 0.82
  for (let i = 0; i < position.count; i += 3) {
    const turn = (j: number) => Math.atan2(position.getY(j), position.getZ(j) - axisZ) / TAU
    const start = turn(i)
    for (let j = i; j < i + 3; j++) {
      const v = turn(j)
      uv.setXY(
        j,
        position.getX(j) / length,
        0.5 + 3 * (v + Math.round(start - v)) + (upper ? -0.1 : 0.1),
      )
    }
  }
  // Two-over, two-under twill. UVs run down the actual CAD tubes.
  const twill = texture(256, 256, (ctx) => {
    for (let i = 0; i < 16; i++)
      for (let j = 0; j < 16; j++) {
        const x = i * 16,
          y = j * 16,
          along = (i + j) % 4 < 2
        const g = along
          ? ctx.createLinearGradient(x, y, x, y + 16)
          : ctx.createLinearGradient(x, y, x + 16, y)
        g.addColorStop(0, '#181819')
        g.addColorStop(0.42, along ? '#505052' : '#343436')
        g.addColorStop(1, '#0c0c0c')
        ctx.fillStyle = g
        ctx.fillRect(x, y, 16, 16)
        ctx.fillStyle = 'rgba(12,12,12,.38)'
        for (let k = 0; k < 16; k += 3)
          if (along) ctx.fillRect(x, y + k, 16, 1)
          else ctx.fillRect(x + k, y, 1, 16)
      }
  })
  twill.wrapS = twill.wrapT = T.RepeatWrapping
  twill.repeat.set(20, 1)
  return new T.MeshPhysicalMaterial({
    map: twill,
    bumpMap: twill,
    bumpScale: 0.00012,
    metalness: 0.12,
    roughness: 0.37,
    clearcoat: 0.62,
    clearcoatRoughness: 0.23,
  })
}

async function assembly(groups: Record<string, T.Group>) {
  const data = (window as Window & { assembly?: string }).assembly
  const parts = await loadAssembly('assembly.bin', data)
  const mats = robotMaterials()
  const fieldMats: Record<string, T.MeshStandardMaterial> = {
    rail: fieldMaterial('rail'),
    pole: fieldMaterial('pole'),
    steel: fieldMaterial('steel'),
    glass: fieldMaterial('glass'),
    ramp: fieldMaterial('ramp'),
    dark: fieldMaterial('plastic'),
    tape: fieldMaterial('tape'),
  }
  fieldMats.glass.side = T.DoubleSide
  for (const { body, surface, geometry: geom } of parts) {
    // The complete cloth shell replaces the STEP bumper, including its cutouts.
    if (body === 'base' && surface === 'bumper') continue
    const carbon = surface === 'carbon'
    const geometry = carbon ? geom.toNonIndexed() : geom
    const finishes = ['high', 'low', 'field'].includes(body) ? fieldMats : mats
    const mat = carbon ? carbonTube(geometry, body === 'upper') : finishes[surface].clone()
    mat.vertexColors = true
    const part = mesh(groups[body], geometry, mat)
    part.name = body + ' · ' + surface
    if (surface === 'glass') part.castShadow = false
    // Thin tape and clear sheets have little to gain. Leave them as drawn.
    else if (!carbon && surface !== 'tape')
      addDetail(geometry, body === 'high' || body === 'low' ? 0.0003 : undefined)
  }
}
// Rounded tool paths in the horizontal X/Z plane, with dimensions in mm.
function outline(points: [number, number][], radius: number) {
  const path = new T.Shape()
  const corners = points.map(([x, z]) => new T.Vector2(x, z).multiplyScalar(0.001))
  const start = corners[0].clone().lerp(corners.at(-1)!, 0.5)
  path.moveTo(start.x, start.y)
  for (const [i, corner] of corners.entries()) {
    const tangent = (offset: number) =>
      corners[(i + offset + corners.length) % corners.length]
        .clone()
        .sub(corner)
        .setLength(radius * 0.001)
        .add(corner)
    const a = tangent(-1),
      b = tangent(1)
    path.lineTo(a.x, a.y)
    path.quadraticCurveTo(corner.x, corner.y, b.x, b.y)
  }
  path.closePath()
  return path
}

function drivetrain(base: T.Group, map: T.Texture) {
  // The STEP gearbox spans x=-317.5…-111.6. The shoulder belt sweeps out
  // to ±243 mm at deck height, farther than the carbon tube (±175 mm).
  const panel = outline(
    [
      [-368, -368],
      [368, -368],
      [368, 368],
      [-368, 368],
    ],
    14,
  )
  panel.holes.push(
    outline(
      [
        [-329, 20],
        [255, 20],
        [255, 62],
        [187, 62],
        [187, 160],
        [68, 160],
        [68, 198],
        [-68, 198],
        [-68, 160],
        [-329, 160],
      ],
      10,
    ),
  )
  const deck = new T.ExtrudeGeometry(panel, {
    depth: 0.011,
    bevelThickness: 0.001,
    bevelSize: 0.001,
    bevelSegments: 3,
    curveSegments: 6,
  })
  deck.rotateX(Math.PI / 2)
  // The artwork includes the muted electronics under the smoke tint. Map
  // directly onto the machined surface, keeping the cut edges ink-free.
  const { position, uv } = deck.attributes
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, 0.5 - position.getX(i) / 0.736, 0.5 + position.getZ(i) / 0.736)
  }
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 12
  const polycarbonate = new T.MeshPhysicalMaterial({
    map,
    roughness: 0.22,
    clearcoat: 1,
    clearcoatRoughness: 0.055,
  })
  const edge = physical(0x363e45, 0.08, 0.24)
  const plate = new T.Mesh(deck, [polycarbonate, edge])
  plate.position.y = 0.188
  plate.castShadow = plate.receiveShadow = true
  base.add(plate)

  // Hollow chassis with a recessed floor below the gearbox. Leave the
  // corners free for the original wheel modules and their steering travel.
  const frame = outline(
    [
      [-367, -367],
      [367, -367],
      [367, 367],
      [-367, 367],
    ],
    14,
  )
  frame.holes.push(
    outline(
      [
        [-342, -342],
        [342, -342],
        [342, 342],
        [-342, 342],
      ],
      10,
    ),
  )
  const skirt = new T.ExtrudeGeometry(frame, { depth: 0.051, bevelEnabled: false })
  skirt.rotateX(Math.PI / 2)
  mesh(base, skirt, black, 0, 0.176, 0)
  const lining = physical(0x10161e, 0.24, 0.68)
  box(base, lining, 0, 0.037, 0, 0.684, 0.006, 0.46, 0.002)
  for (const side of [-1, 1]) {
    box(base, lining, side * 0.339, 0.106, 0, 0.006, 0.132, 0.46)
    box(base, lining, 0, 0.106, side * 0.227, 0.672, 0.132, 0.006)
  }
  return plate
}

function bumperProfile() {
  // Sweep a padded section around all four sides. One repeat runs from
  // the start of a straight face to the far end of its rounded corner.
  const inner = 0.3695,
    halfHeight = 0.0635,
    roll = 0.014
  const corner = 0.039,
    straight = 2 * (BUMPER - corner)
  const pitch = straight + (corner * Math.PI) / 2
  const height = 2 * (halfHeight - roll)
  const width = BUMPER - inner - 2 * roll
  const arc = (roll * Math.PI) / 2
  const girth = 2 * (height + width) + 4 * arc
  return { inner, roll, corner, straight, pitch, height, width, arc, girth }
}

function bumper(base: T.Group) {
  const { inner, roll, corner, straight, pitch, height, width, arc, girth } = bumperProfile()
  const positions: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const steps = 12,
    cols = steps + 2
  for (let side = 0; side < 4; side++) {
    const angle = (side * Math.PI) / 2
    // Follow the four rolled edges and return to the first row, so the
    // outside face spans the centre of the print without a seam in the ink.
    const offsets = [
      height,
      height + arc + width,
      2 * height + 2 * arc + width,
      girth - arc,
      girth + height,
    ]
    for (let row = 0; row <= 28; row++) {
      const bend = Math.floor(row / 7),
        t = (row % 7) / 6
      const outside = bend === 0 || bend >= 3
      const center = outside ? BUMPER - roll : inner + roll
      const radius = outside ? corner - roll : 0.026
      const theta = (((bend % 4) + t) * Math.PI) / 2
      const out = Math.cos(theta),
        up = Math.sin(theta)
      const y = ((bend % 4 < 2 ? 1 : -1) * height) / 2 + roll * up
      const v = 0.5 + (offsets[bend] + arc * t - height / 2) / girth
      for (let k = 0; k < cols; k++) {
        const turn = Math.max(0, k - 1) / steps
        const a = angle + (turn * Math.PI) / 2
        const x = (k === 0 ? -1 : 1) * (center - radius)
        const z = center - radius
        const r = radius + roll * out
        positions.push(
          x * Math.cos(angle) + z * Math.sin(angle) + r * Math.sin(a),
          y,
          z * Math.cos(angle) - x * Math.sin(angle) + r * Math.cos(a),
        )
        normals.push(out * Math.sin(a), up, out * Math.cos(a))
        uv.push(k === 0 ? 0 : (straight + (pitch - straight) * turn) / pitch, v)
        const i = positions.length / 3 - 1
        if (row > 0 && k > 0) indices.push(i - cols - 1, i - cols, i, i - cols - 1, i, i - 1)
      }
    }
  }
  const ring = new T.BufferGeometry()
  ring.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  ring.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  ring.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  ring.setIndex(indices)
  mesh(base, ring, carbonCloth(), 0, 0.1254, 0).name = 'Carbon bumper'
}

export function carbonCloth(team = 1414, red = false, weave: T.Texture = bumperWeave()) {
  const { straight, pitch, girth } = bumperProfile()
  // Apply the corner folds, stitched seam and ink in the same continuous wrap.
  const ink = texture(2048, 1024, (ctx) => {
    ctx.fillStyle = red ? '#b51526' : '#10379a'
    ctx.fillRect(0, 0, 2048, 1024)
    const seam = (1024 * (pitch + straight)) / pitch
    for (const side of [-1, 1]) {
      for (let j = 0; j < 11; j++) {
        ctx.save()
        ctx.translate(seam + side * (28 + ((j * 31) % 136)), 310 + ((j * 93) % 403))
        ctx.rotate(side * Math.sin(j * 57) * 0.95)
        ctx.scale(1, 0.12 + (j % 4) * 0.04)
        const crease = ctx.createRadialGradient(0, 0, 0, 0, 0, 75)
        crease.addColorStop(0, 'rgba(1,11,46,.27)')
        crease.addColorStop(1, 'rgba(1,11,46,0)')
        ctx.fillStyle = crease
        ctx.fillRect(-75, -75, 150, 150)
        ctx.restore()
      }
    }
    ctx.fillStyle = 'rgba(0,9,46,.44)'
    ctx.fillRect(seam - 3, 0, 6, 1024)
    ctx.fillStyle = red ? 'rgba(255,165,162,.5)' : 'rgba(151,186,255,.5)'
    for (let y = 0; y < 1024; y += 8) ctx.fillRect(seam + 4, y, 2, 5)
    ctx.scale(2048 / pitch, 1024 / girth)
    // All player teams end in 414. Keep the original stencil and give
    // wider leading digits room on the left, away from the right roll.
    ctx.translate(straight - 0.032 - 0.205 / 2, girth / 2)
    ctx.scale(0.001, 0.001)
    ctx.fillStyle = '#fafbff'
    for (const x of [-102.5, 3.5]) {
      ctx.save()
      ctx.translate(x, -51)
      if (x > 0 || team === 1414) {
        ctx.fill(new Path2D('M0 14 L19 0 H36 V102 H15 V24 L0 32 Z'))
      } else {
        const digit = String(team)[0]
        ctx.save()
        ctx.font = '900 128px "Arial Black", Arial, sans-serif'
        const m = ctx.measureText(digit)
        ctx.translate(36, 0)
        ctx.scale(
          55 / (m.actualBoundingBoxLeft + m.actualBoundingBoxRight),
          102 / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent),
        )
        ctx.fillText(digit, -m.actualBoundingBoxRight, m.actualBoundingBoxAscent)
        ctx.restore()
      }
      ctx.fill(
        new Path2D('M43 61 L65 0 H92 V61 H99 V79 H92 V102 H72 V79 H43 Z M60 61 H72 V23 Z'),
        'evenodd',
      )
      ctx.restore()
    }
    ctx.resetTransform()
    ctx.globalCompositeOperation = 'multiply'
    ctx.globalAlpha = 0.58
    ctx.fillStyle = ctx.createPattern(weave.image as HTMLCanvasElement, 'repeat')!
    ctx.fillRect(0, 0, 2048, 1024)
  })
  ink.wrapS = ink.wrapT = T.RepeatWrapping
  const cloth = bumperCloth(weave, ink)
  if (red) cloth.sheenColor.set(0xe07078)
  cloth.name = (red ? 'red' : 'blue') + ' bumper · ' + team
  return cloth
}

function robotDetails(base: T.Group, upper: T.Group, lower: T.Group, hand: T.Group) {
  const wheels: T.Group[] = []
  for (const x of [-0.324, 0.324])
    for (const z of [-0.324, 0.324]) {
      const swivel = group(base, x, 0.038, z)
      wheels.push(swivel)
      batch(swivel, (parts) => {
        cylinder(parts, rubber, 0, 0, 0, 0.038, 0.034)
        for (const sign of [-1, 1]) {
          cylinder(parts, steel, 0, 0, 0.018 * sign, 0.027, 0.004)
          cylinder(parts, black, 0, 0, 0.021 * sign, 0.016, 0.006)
        }
      })
      const patch = shadow(base, 0.26, 0.17, 0.56)
      patch.position.x = x
      patch.position.z = z
    }
  const deckReady = new T.TextureLoader()
    .loadAsync(sponsorDeck)
    .then((map) => drivetrain(base, map))
  bumper(base)
  for (const [root, z, r] of [
    [upper, 0.17, 0.052],
    [lower, 0.043, 0.043],
    [hand, 0.037, 0.035],
  ] as const)
    batch(root, (parts) => {
      cylinder(parts, black, 0, 0, z, r, 0.011)
      cylinder(parts, steel, 0, 0, z + 0.006, r * 0.72, 0.007)
      cylinder(parts, black, 0, 0, z + 0.011, r * 0.49, 0.007)
      cylinder(parts, steel, 0, 0, z + 0.017, 0.008, 0.006)
      for (let i = 0; i < 6; i++)
        cylinder(
          parts,
          steel,
          r * 0.85 * Math.cos((i * TAU) / 6),
          r * 0.85 * Math.sin((i * TAU) / 6),
          z + 0.007,
          0.003,
          0.004,
        )
    })
  const rollers: T.Group[] = []
  const tread = physical(0x242425, 0.015, 0.6)
  for (const side of [-1, 1]) {
    const g = group(hand, HAND, ROLLER_HALF_SPACING * side, 0.001)
    rollers.push(g)
    batch(g, (parts) => {
      cylinder(parts, rubber, 0, 0, 0, 0.017, 0.504)
      for (let i = -3; i <= 3; i++) {
        cylinder(parts, tread, 0, 0, i * 0.063, ROLLER_RADIUS, 0.058)
        for (let j = -2; j <= 2; j++)
          cylinder(parts, rubber, 0, 0, i * 0.063 + j * 0.007, ROLLER_RADIUS + 0.00024, 0.0011)
      }
      box(parts, rubber, 0, ROLLER_RADIUS, 0, 0.002, 0.0009, 0.41)
      cylinder(parts, machined, 0, 0, 0.255, 0.018, 0.018)
      cylinder(parts, steel, 0, 0, 0.267, 0.007, 0.006)
    })
  }
  for (const side of [-1, 1]) box(hand, black, 0.275, 0, side * 0.255, 0.218, 0.037, 0.006, 0.003)
  shadow(base, 1.6, 1.57, 0.29)
  shadow(base, 1.21, 1.16, 0.37)
  return { rollers, wheels, deckReady }
}

export {
  group,
  physical,
  mesh,
  box,
  cylinder,
  batch,
  texture,
  noise,
  shadow,
  steel,
  black,
  blue,
} from '../../../shared/view/model'
export type { Parent } from '../../../shared/view/model'
export { assembly, robotDetails }
