import type { Alliance, Detail } from '../../shared/game'
import { turn, type Feeder, type Region, type Vec3 } from '../../shared/physics/rigid'
import { atan2, hypot } from '../../shared/physics/rigid/math'
import {
  autonomous,
  center,
  cubeHeight,
  duration,
  exchangeZ,
  forward,
  fromWall,
  inch,
  length,
  opposite,
  portalX,
  portalZ,
  sides,
  signs,
  type Sign,
  width,
} from './dimensions'
import { barX, barZ, box, chalk, gold, graphite, lit, paint, type Parts, tube } from './parts'

export const columns = ['force', 'levitate', 'boost'] as const
export type Power = (typeof columns)[number]
export const vaultBottom = 15.5 * inch
export const vaultDepth = 2.69
export const slot = 13.5 * inch
export const vaultZ = (side: Alliance, power: Power) =>
  center + forward(side) * (1 - columns.indexOf(power)) * (slot + 0.014)
export const beltDepth = 23.75 * inch
export const beltHeight = 1.75 * inch

function station(field: Parts, side: Alliance) {
  const f = forward(side)
  const z0 = center - f * 36 * inch
  const low = center - 132 * inch,
    high = center + 132 * inch
  const parts: Detail[] = [],
    trim: Detail[] = []
  const panel = (a: number, b: number) => {
    const z = (a + b) / 2,
      w = b - a
    parts.push(box('aluminum', [-f * 0.019, 18 * inch, z], 0.038, 36 * inch, w, 0x737c8b))
    parts.push(box('polycarbonate', [-f * 0.006, 57 * inch, z], 0.012, 42 * inch, w))
    trim.push(box('aluminum', [-f * 0.021, 78 * inch, z], 0.042, 0.04, w))
  }
  panel(low, z0 - 24 * inch)
  panel(z0 + 24 * inch, high)
  for (const [n, offset] of [-96, 24, 96].entries()) {
    const z = center + f * offset * inch
    for (const s of signs) {
      trim.push(
        box('aluminum', [-f * 0.048, 39 * inch, z + s * 35 * inch], 0.064, 78 * inch, 0.045),
        box('printed', [-f * 0.014, 2.037, z + s * 0.34], 0.102, 0.112, 0.047, lit[side]),
      )
    }
    trim.push(
      box('aluminum', [-f * 0.174, 0.916, z], 0.3048, 0.032, 69 * inch),
      box('felt', [-f * 0.174, 0.936, z], 0.054, 0.006, 54 * inch, graphite),
      box('printed', [-f * 0.035, 2.038, z], 0.082, 0.141, 0.61, graphite),
      box('printed', [-f * 0.075, 0.786, z], 0.012, 0.092, 1.728, paint[side]),
      tube('printed', [-f * 0.215, 0.949, z - f * 0.749], 0.034, 0.029, [0, 0, 0, 1], 0xf02227),
    )
    // Distinct horizontal station markers, visible from the field.
    for (let i = 0; i <= n; i++)
      trim.push(
        box('printed', [f * 0.009, 2.038, z + (i - n / 2) * 0.078], 0.009, 0.069, 0.042, chalk),
      )
  }
  field.assembly(side + 'Wall', [fromWall(side, 0), 0, 0], parts, trim)
}

// A portal's local X axis points from the human player into the field.
export function portal(side: Alliance, s: Sign) {
  const dx = (forward(side) * portalZ) / hypot(portalZ, portalX)
  const dz = (-s * portalX) / hypot(portalZ, portalX)
  const x = fromWall(side, portalX / 2),
    z = s < 0 ? portalZ / 2 : width - portalZ / 2
  return { x, z, dx, dz, yaw: atan2(dz, dx), id: side + 'Portal' + s }
}

// A three-digit timer above the chute next to station one on each wall.
// Clockwise from the top, followed by the center segment.
const segments = [
  [0, 2],
  [-1, 1],
  [-1, -1],
  [0, -2],
  [1, -1],
  [1, 1],
  [0, 0],
]
const digits = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f]
function timer(trim: Detail[]) {
  trim.push(
    box('printed', [0.025, 1.606, 0], 0.052, 0.288, 0.558, graphite),
    box('gaffer', [0.053, 1.479, 0], 0.006, 0.023, 0.552, chalk),
  )
  for (const s of signs)
    trim.push(box('printed', [0.057, 1.61 + s * 0.035, 0.066], 0.012, 0.02, 0.02, gold))
  for (const [digit, offset] of [0.161, -0.025, -0.168].entries()) {
    for (const [segment, [x, y]] of segments.entries()) {
      trim.push({
        ...box(
          'printed',
          [0.057, 1.61 + y * 0.049, offset + x * 0.049],
          0.013,
          x ? 0.074 : 0.016,
          x ? 0.016 : 0.086,
        ),
        light: 'timer' + digit + segment,
      })
    }
  }
}
export function timerLights(lights: Record<string, number>, time: number) {
  const left = Math.ceil((time < autonomous ? autonomous : duration) - time)
  const readout = [Math.floor(left / 60), Math.floor((left % 60) / 10), left % 10]
  for (const [i, n] of readout.entries()) {
    for (let j = 0; j < 7; j++) lights['timer' + i + j] = digits[n] & (1 << j) ? 0xff4313 : 0x220d08
  }
}

function playerPortal(field: Parts, side: Alliance, s: Sign, feeders: Feeder[]) {
  const { x, z, dx, dz, yaw, id } = portal(side, s)
  const w = hypot(portalX, portalZ)
  const color = paint[opposite(side)]
  const parts = [
    box('hdpe', [-0.01, 10 * inch, 0], 0.02, 20 * inch, w, color),
    box('polycarbonate', [-0.01, 56 * inch, 0], 0.02, 44 * inch, w),
    box('hdpe', [-0.229, 20 * inch - 0.012, 0], 0.456, 0.024, 14 * inch, 0x7c808a),
  ]
  const trim: Detail[] = []
  for (const sign of signs) {
    parts.push(
      box(
        'hdpe',
        [-0.01, 27 * inch, (sign * (w + 14 * inch)) / 4],
        0.02,
        14 * inch,
        (w - 14 * inch) / 2,
        color,
      ),
      box('polycarbonate', [-0.222, 27 * inch, sign * (7 * inch + 0.005)], 0.443, 14 * inch, 0.01),
    )
    trim.push(box('aluminum', [-0.016, 39 * inch, sign * (w / 2 - 0.02)], 0.056, 78 * inch, 0.045))
    for (let i = 0; i < 15; i++)
      trim.push(
        box(
          'printed',
          [0.013, (i + 0.5) * 0.132, sign * (w / 2 - 0.069)],
          0.018,
          0.115,
          0.085,
          gold,
        ),
      )
  }
  trim.push(
    box('aluminum', [-0.022, 78 * inch, 0], 0.06, 0.046, w),
    box('printed', [0.01, 35 * inch, 0], 0.02, 0.045, w - 0.24, graphite),
    box('printed', [0.011, 0.25, 0], 0.019, 0.165, 0.166, gold),
  )
  if (s === -forward(side)) timer(trim)
  const rotation = turn([0, 1, 0], -yaw)
  field.assembly(id, [x, 0, z], parts, trim, rotation)
  feeders.push({
    id,
    piece: 'powerCube',
    supply: s < 0 ? 5 : 6,
    rotation,
    at: [x - dx * 0.212, 20 * inch + cubeHeight / 2 + 0.008, z - dz * 0.212],
    velocity: [1.65 * dx, 0, 1.65 * dz],
  })
}

function exchange(field: Parts, side: Alliance, regions: Region[], feeders: Feeder[]) {
  const f = forward(side)
  const w = 21 * inch
  const h = beltHeight + 16.25 * inch
  const z = exchangeZ(side)
  const p = (x: number, y: number, dz: number): Vec3 => [f * x, y, f * dz]
  const low = -60 * inch + f * (center - z),
    high = -12 * inch + f * (center - z)
  const parts: Detail[] = [
    box(
      'polycarbonate',
      p(-0.013, ((77.75 + 34) * inch) / 2, (low + high) / 2),
      0.026,
      43.75 * inch,
      high - low,
    ),
    box('hdpe', p(-0.013, (h + 20 * inch) / 2, 0), 0.026, 20 * inch - h, w, paint[side]),
    box('polycarbonate', p(-beltDepth / 2, h + 0.005, 0), beltDepth, 0.01, w),
    box('hdpe', p(-beltDepth / 2, beltHeight - 0.012, 0), beltDepth, 0.024, w, 0x586071),
    box('rubber', p(-beltDepth - 0.016, 0.2, 0), 0.032, 0.4, w, graphite),
    box(
      'hdpe',
      p(3.25 * inch, beltHeight / 2 - 0.005, 0),
      hypot(6.5 * inch, beltHeight),
      0.01,
      w + 0.08,
      paint[side],
      turn([0, 0, 1], -f * atan2(1.75, 6.5)),
    ),
    box('hdpe', p(-0.237, 20 * inch - 0.014, 0), 0.47, 0.028, 14 * inch),
  ]
  const trim: Detail[] = []
  for (const s of signs) {
    const edge = s < 0 ? low : high
    const outer = (edge + (s * w) / 2) / 2
    parts.push(
      box(
        'hdpe',
        p(-0.013, 17 * inch, outer),
        0.026,
        34 * inch,
        Math.abs(edge) - w / 2,
        paint[side],
      ),
      box(
        'hdpe',
        p(-0.013, 27 * inch, s * (w / 4 + 3.5 * inch)),
        0.026,
        14 * inch,
        w / 2 - 7 * inch,
        paint[side],
      ),
      box('polycarbonate', p(-beltDepth / 2, h / 2, s * (w / 2 + 0.007)), beltDepth, h, 0.014),
      box('polycarbonate', p(-0.237, 27 * inch, s * (7 * inch + 0.007)), 0.47, 14 * inch, 0.014),
    )
    trim.push(
      box('aluminum', p(0.001, h / 2, s * (w / 2 + 0.02)), 0.031, h, 0.04),
      box('aluminum', p(0.001, 0.987, edge), 0.029, 1.975, 0.029),
      box('printed', p(0.002, 0.987, edge - s * 0.06), 0.018, 1.975, 0.09, graphite),
    )
    for (let i = 0; i < 16; i++)
      trim.push(
        box('printed', p(0.014, (i + 0.5) * 0.123, edge - s * 0.06), 0.011, 0.105, 0.07, gold),
      )
  }
  for (let i = 0; i < 7; i++)
    trim.push(tube('aluminum', p((-(i + 0.5) * beltDepth) / 7, 0.016, 0), 0.029, w - 0.01, barZ))
  trim.push(
    box('aluminum', p(-0.013, 77.75 * inch, (low + high) / 2), 0.046, 0.038, high - low),
    box('printed', p(0.011, 0.654, -0.465), 0.022, 0.185, 0.178, gold),
    box('printed', p(0.011, 0.254, -0.477), 0.022, 0.065, 0.209, gold),
  )
  for (const s of signs)
    trim.push(
      box(
        'printed',
        p(0.012, 0.254 + s * 0.05, -0.39),
        0.022,
        0.057,
        0.15,
        gold,
        turn([1, 0, 0], (s * f * Math.PI) / 4),
      ),
    )
  field.assembly(side + 'Exchange', [fromWall(side, 0), 0, z], parts, trim)
  regions.push({
    id: side + 'Belt',
    clear: true,
    dwell: 0.1,
    accepts: ['powerCube'],
    volume: box('hdpe', [fromWall(side, -0.345), 0.215, z], 0.372, 0.33, w),
  })
  feeders.push({
    id: side + 'Hand',
    piece: 'powerCube',
    at: [fromWall(side, -0.37), 0.216, z],
    supply: 0,
  })
}

const lettering = {
  force: ['111', '100', '110', '100', '100'],
  levitate: ['100', '100', '100', '100', '111'],
  boost: ['110', '101', '110', '101', '110'],
}
function vault(field: Parts, side: Alliance, regions: Region[]) {
  const f = forward(side),
    w = slot + 0.014,
    h = 39.25 * inch
  const y = vaultBottom
  const parts = [
    box('hdpe', [0, y / 2, 0], 0.432, y, 3 * w + 0.018, paint[side]),
    box('polycarbonate', [-f * 0.182, y + h / 2, 0], 0.012, h, 3 * w),
    box('hdpe', [0, y + h + 0.108, 0], 0.435, 0.216, 3 * w + 0.028, paint[side]),
  ]
  const trim: Detail[] = []
  for (const i of [-1.5, -0.5, 0.5, 1.5]) {
    parts.push(box('polycarbonate', [0, y + h / 2, w * i], 0.404, h, 0.014))
    trim.push(box('aluminum', [f * 0.206, y + h / 2, w * i], 0.023, h, 0.021))
  }
  for (const power of columns) {
    const z = vaultZ(side, power) - center
    regions.push({
      id: side + power,
      clear: true,
      dwell: 0.15,
      accepts: ['powerCube'],
      volume: box('hdpe', [fromWall(side, -vaultDepth), y + h / 2, center + z], 0.32, h, slot),
    })
    trim.push(
      box('printed', [f * 0.222, y + h + 0.107, z], 0.01, 0.109, 0.303, graphite),
      box('printed', [f * 0.221, 0.197, z], 0.012, 0.207, 0.27, graphite),
      tube('steel', [f * 0.228, 0.197, z - f * 0.055], 0.059, 0.021, barX),
      tube('printed', [f * 0.247, 0.197, z - f * 0.055], 0.047, 0.031, barX, gold),
    )
    for (const [row, mask] of lettering[power].entries()) {
      for (let col = 0; col < 3; col++)
        if (mask[col] === '1') {
          trim.push(
            box(
              'printed',
              [f * 0.231, 0.197 + (2 - row) * 0.024, z + f * (0.068 + (1 - col) * 0.024)],
              0.01,
              0.022,
              0.022,
              chalk,
            ),
          )
        }
    }
    for (let i = 0; i < 5; i++)
      trim.push({
        ...box(
          'printed',
          [f * 0.232, y + h + 0.107, z + f * 0.055 * (2 - i)],
          0.015,
          0.067,
          0.037,
          0x362f27,
        ),
        light: side + power + i,
      })
  }
  field.assembly(side + 'Vault', [fromWall(side, -vaultDepth), 0, center], parts, trim)
}

export function stations(field: Parts) {
  const feeders: Feeder[] = [],
    regions: Region[] = []
  for (const side of sides) {
    station(field, side)
    for (const s of signs) playerPortal(field, side, s, feeders)
    exchange(field, side, regions, feeders)
    vault(field, side, regions)
  }
  const parts: Detail[] = [],
    trim: Detail[] = []
  for (const s of signs) {
    const z = s < 0 ? 0 : width
    const span = length - 2 * portalX
    parts.push(box('polycarbonate', [length / 2, 0.26, z + s * 0.006], span, 0.52, 0.012))
    for (const y of [0.036, 0.507])
      trim.push(box('aluminum', [length / 2, y, z + s * 0.015], span, 0.048, 0.04))
    for (let i = 0; i <= 16; i++) {
      const x = portalX + (span * i) / 16
      trim.push(
        box('aluminum', [x, 0.263, z + s * 0.033], 0.042, 0.523, 0.047),
        box('steel', [x, 0.011, z + s * 0.136], 0.082, 0.021, 0.248, 0x4e5260),
        tube('steel', [x, 0.473, z + s * 0.015], 0.011, 0.067, barZ, graphite),
      )
      if (i === 1 || i === 14)
        trim.push(box('gaffer', [x + 0.478, 0.006, z + s * 0.177], 0.956, 0.006, 0.148, gold))
    }
  }
  field.assembly('guardrails', [0, 0, 0], parts, trim)
  return { regions, feeders }
}
