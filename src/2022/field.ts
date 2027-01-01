import type { Alliance, Detail, GameField, GameFixture } from '../../shared/game'
import { surfaces } from '../../shared/materials'
import type { Field } from '../../shared/physics'
import { sin, type Feeder, type Vec3 } from '../../shared/physics/rigid'
import { buildHangars } from './hangar'
import { buildHub } from './hub'
import {
  along,
  endX,
  endZ,
  exits,
  hub,
  inch,
  length,
  radial,
  rings,
  tarmacs,
  teams,
  terminal,
  terminalCut,
  width,
} from './layout'
import { at, beam, box, cylinder, heading, paint, tape, torus } from './parts'

const { plate, dark, bright, white, black, yellow, clear } = paint

function border(side: Alliance, fixtures: GameFixture[], details: Detail[]) {
  const parts: Detail[] = []
  const railLength = length - terminalCut
  const color = paint[side]
  const pos = (x: number, y: number, z: number): Vec3 => [endX(side, x), y, endZ(side, z)]
  const mid = railLength / 2
  // Low transparent guardrail with four gates, rail feet and yellow latches.
  parts.push(
    box(pos(mid, 0.25, -0.012), [railLength, 0.46, 0.024], 'polycarbonate', clear),
    box(pos(mid, 0.025, -0.025), [railLength, 0.05, 0.05], 'aluminum', dark),
    box(pos(mid, 0.488, -0.025), [railLength, 0.04, 0.05], 'aluminum', bright),
  )
  for (let i = 0; i <= 8; i++) {
    const x = (railLength * i) / 8
    details.push(
      box(pos(x, 0.25, -0.047), [0.048, 0.5, 0.045], 'aluminum', plate),
      box(pos(x, 0.018, -0.19), [0.14, 0.036, 0.29], 'rubber', black),
      beam(pos(x, 0.28, -0.069), pos(x, 0.036, -0.31), 0.022, 0.037, 'aluminum', plate),
    )
    if (i === 1 || i === 6) {
      details.push(
        box(pos(x + 0.5, 0.514, -0.027), [0.968, 0.016, 0.055], 'vinyl', yellow),
        box(pos(x + 0.968, 0.25, -0.047), [0.048, 0.5, 0.045], 'aluminum', plate),
        box(pos(x + 0.968, 0.427, -0.078), [0.112, 0.07, 0.041], 'hdpe', yellow),
      )
    }
  }
  const end = width - terminalCut
  const shortWall = 33.625 * inch
  const bay = (end - shortWall) / 3
  const baseHeight = 36.75 * inch
  parts.push(
    box(pos(-0.035, 0.988, shortWall / 2), [0.07, 1.976, shortWall], 'polycarbonate', clear),
    box(
      pos(-0.042, baseHeight / 2, shortWall + 1.5 * bay),
      [0.084, baseHeight, 3 * bay],
      'aluminum',
      plate,
    ),
    box(
      pos(-0.024, baseHeight + 0.534, shortWall + 1.5 * bay),
      [0.048, 1.068, 3 * bay],
      'polycarbonate',
      clear,
    ),
    box(pos(-0.04, 2.005, end / 2), [0.08, 0.04, end], 'aluminum', bright),
  )
  details.push(
    box(pos(-0.044, 0.983, 0), [0.086, 1.966, 0.052], 'steel', plate),
    box(pos(0.006, 0.11, shortWall + 1.5 * bay), [0.014, 0.22, 3 * bay], 'hdpe', color),
    box(
      pos(0.006, baseHeight - 0.04, shortWall + 1.5 * bay),
      [0.017, 0.08, 3 * bay],
      'printed',
      dark,
    ),
    tape({ x: endX(side, -0.8), z: -0.4572 }, { x: endX(side, -0.8), z: width + 0.4572 }, white),
    tape({ x: endX(side, -2.69), z: -0.4572 }, { x: endX(side, -2.69), z: width + 0.4572 }, color),
    tape(
      { x: endX(side, 0.3048), z: endZ(side, end - 1.2192) },
      { x: endX(side, 0.3048), z: endZ(side, end - 0.3048) },
      black,
    ),
  )
  for (let bayId = 0; bayId <= 3; bayId++) {
    const post = shortWall + bayId * bay,
      z = post + bay / 2
    details.push(box(pos(-0.043, 1, post), [0.109, 2, 0.048], 'aluminum', bright))
    if (bayId === 3) break
    details.push(
      box(pos(-0.19, 0.907, z), [0.31, 0.041, 1.75], 'aluminum', plate),
      box(pos(-0.21, 0.931, z), [0.051, 0.007, 1.37], 'felt', black),
      cylinder(pos(-0.203, 0.952, z - 0.745), 0.04, 0.064, 'abs', paint.red),
      box(pos(-0.017, 1.901, z), [0.077, 0.155, 0.735], 'hdpe', color),
      box(pos(-0.023, 2.082, z), [0.082, 0.16, 0.055], 'steel', dark),
      { ...cylinder(pos(-0.02, 2.198, z), 0.048, 0.15, 'abs', color), light: side },
      cylinder(pos(-0.02, 2.099, z), 0.048, 0.044, 'abs', yellow),
    )
    // Seven-segment station numerals, read from the playing surface.
    const numeral = ['bc', 'abged', 'abgcd'][bayId]
    const segments = [
      [0.054, 0, 0.013, 0.063],
      [0.027, -0.03, 0.049, 0.013],
      [-0.027, -0.03, 0.049, 0.013],
      [-0.054, 0, 0.013, 0.063],
      [-0.027, 0.03, 0.049, 0.013],
      [0.027, 0.03, 0.049, 0.013],
      [0, 0, 0.013, 0.063],
    ]
    for (const key of numeral) {
      const [y, offset, h, w] = segments[key.charCodeAt(0) - 97]
      details.push(box(pos(0.024, 1.901 + y, z + offset), [0.004, h, w], 'vinyl', white))
    }
    for (const s of [-1, 1]) {
      details.push(
        box(pos(0.024, 1.9, z + 0.194 * s), [0.004, 0.011, 0.167], 'vinyl', white),
        beam(
          pos(-0.086, 0.682, z + 0.76 * s),
          pos(-0.288, 0.886, z + 0.76 * s),
          0.023,
          0.035,
          'aluminum',
          plate,
        ),
      )
    }
    for (let led = 0; led < 17; led++) {
      const indicator = led < 4 || led >= 14
      details.push({
        ...box(
          pos(0.023, baseHeight - 0.04, z + (led - 8) * 0.098),
          [0.016, 0.041, 0.065],
          'abs',
          indicator ? white : color,
        ),
        light: indicator ? 'timer' : side + '-' + (led - 4),
      })
    }
  }
  fixtures.push({ id: side + 'Wall', parts })
}

export const terminalRing = (side: Alliance) => {
  const center = terminal(side)
  return along(center, center.yaw, 0.254 + 1.5 * inch)
}

function station(side: Alliance, fixtures: GameFixture[], details: Detail[], feeders: Feeder[]) {
  const parts: Detail[] = []
  const { yaw, ...center } = terminal(side)
  const p = (x: number, y: number, z = 0) => at(along(center, yaw, x, z), y)
  const q = heading(yaw)
  const span = 97.125 * inch,
    ch = span / 5
  // Five openings, angled lower return ramp and the higher feed chute.
  parts.push(
    beam(p(0, 0.058), p(0.254, -0.012), 0.024, span, 'hdpe', black),
    beam(p(-0.79, -0.012), p(0, 0.058), 0.024, span, 'polycarbonate', clear),
    box(p(-0.037, 0.399), [0.075, 0.049, span], 'aluminum', bright, q),
    box(p(-0.048, 0.749), [0.035, 0.652, span], 'polycarbonate', clear, q),
    beam(p(-0.042, 1.081), p(-0.78, 1.256), 0.028, span, 'hdpe', 0x94959e),
    box(p(-0.77, 1.544), [0.064, 0.048, span], 'aluminum', bright, q),
  )
  details.push(
    box(p(-0.31, 0.041), [0.051, 0.005, span], 'vinyl', paint.purple, q),
    box(p(0.005, 0.443), [0.019, 0.051, span], 'vinyl', paint.purple, q),
    box(p(-0.787, 1.258), [0.025, 0.024, span], 'foam', black, q),
    box(p(-0.801, 1.544), [0.018, 0.05, span], 'gaffer', paint.purple, q),
    box(p(-0.875, 0.152), [0.028, 0.033, span], 'nylon', black, q),
  )
  for (let i = 0; i <= 5; i++) {
    const z = ch * (i - 2.5)
    parts.push(box(p(-0.035, 0.207, z), [0.069, 0.414, 0.048], 'aluminum', plate, q))
    details.push(
      box(p(-0.05, 0.735, z), [0.054, 0.684, 0.032], 'aluminum', plate, q),
      box(p(-0.774, 1.403, z), [0.056, 0.292, 0.035], 'aluminum', bright, q),
    )
    if (i === 0 || i === 5) {
      parts.push(box(p(-0.403, 0.635, z), [0.75, 1.26, 0.04], 'polycarbonate', clear, q))
      details.push(
        box(p(-0.78, 0.76, z), [0.053, 1.52, 0.05], 'aluminum', plate, q),
        beam(p(-0.78, 0.54, z), p(-0.963, 0.16, z), 0.031, 0.03, 'aluminum', plate),
      )
    }
  }
  // Aluminium dividers share the chute's contact plane.
  for (let i = 0; i <= 15; i++) {
    const z = span * (i / 15 - 0.5)
    details.push(beam(p(-0.78, 1.266, z), p(-0.037, 1.091, z), 0.019, 0.018, 'aluminum', bright))
  }
  const depth = 81 * inch,
    area = 92.5 * inch,
    back = 0.96 + depth
  details.push(
    box(p(depth / 2 - back, -0.016), [depth, 0.038, area], 'carpet', 0x414348, q),
    box(p(-back, 0.005), [0.05, 0.004, area], 'gaffer', paint.purple, q),
    box(p(24 * inch - back, 0.005), [0.05, 0.004, area], 'gaffer', white, q),
  )
  for (const s of [-1, 1])
    details.push(
      box(
        p(depth / 2 - back, 0.006, s * (area / 2 - 0.025)),
        [depth, 0.004, 0.05],
        'gaffer',
        paint.purple,
        q,
      ),
    )
  fixtures.push({ id: side + 'Terminal', parts })
  feeders.push({
    id: side + 'Throw',
    piece: side + 'Cargo',
    at: p(-0.61, 0.21),
    supply: 1,
    gate: true,
  })
}

export function createField() {
  const fixtures: GameFixture[] = [
    { id: 'carpet', parts: [box(at(hub, -0.045), [length, 0.09, width], 'carpet', 0x55565b)] },
  ]
  const details: Detail[] = []
  const feeders: Feeder[] = []
  const segments: NonNullable<Field['segments']>[number][] = []
  const walls: Field = { bounds: [0, length, 0, width], segments }
  for (const side of teams) {
    border(side, fixtures, details)
    station(side, fixtures, details, feeders)
    const t = terminal(side)
    const a = along(t, t.yaw, 0, -1.25),
      b = along(t, t.yaw, 0, 1.25)
    segments.push([a.x, a.z, b.x, b.z])
    for (let i = 0; i < 4; i++) {
      // Gated hands for balls sent into a terminal or over a guardrail.
      feeders.push({
        id: side + 'Return' + i,
        piece: side + 'Cargo',
        gate: true,
        at: at(t, 0.25),
        supply: 0,
      })
    }
  }
  buildHangars(fixtures, details, walls)
  buildHub(fixtures, details, walls)
  const a = exits[1]
  const end = width / (2 * sin(a))
  details.push(tape(radial(a, -end), radial(a, end), white))
  // Black HDPE cable cover along the scoring-table half of the centreline.
  const half = 0.089,
    lo = 1.366
  const points: Vec3[] = []
  for (const r of [lo, end]) {
    for (const s of [-1, 1]) {
      points.push(at(radial(a, r, s * half), 0), at(radial(a, r, s * (half - 0.022)), 0.022))
    }
  }
  fixtures.push({
    id: 'cableCover',
    parts: [{ shape: { type: 'hull', points }, surface: 'hdpe', color: black }],
  })
  for (let r = lo + 0.63; r < end; r += 0.63)
    details.push(box(at(radial(a, r), 0.022), [0.009, 0.002, 0.138], 'rubber', dark, heading(a)))
  for (const { corners, side } of tarmacs) {
    for (const [i, p] of corners.entries())
      details.push(tape(p, corners[(i + 1) % corners.length], paint[side], 0.003))
  }
  for (const ring of [...rings, ...teams.map((side) => ({ ...terminalRing(side), side }))]) {
    const color = paint[ring.side]
    details.push(
      box(at(ring, 0.0015), [0.148, 0.003, 0.051], 'gaffer', color),
      box(at(ring, 0.002), [0.051, 0.003, 0.148], 'gaffer', color),
      torus(at(ring, 0.004), 0.0206, 0.0016, 'rubber', black),
    )
  }
  return {
    fixtures,
    details,
    walls,
    surfaces,
    feeders,
    rate: 120,
    robot: surfaces.bumper,
  } satisfies GameField
}
export const field = createField()
