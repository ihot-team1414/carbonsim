import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Solid } from '../../physics/rigid'

type Section = { bore: number; radius: number; halfHeight: number }

// Hatch and pipe sectors meet on radial planes. Hatch outer vertices lie
// on the stock circle. Pipe cavity panels are tangent at both radii, so
// use their ratio and take the outside measurement from the solid cylinder.
export function ringSection(
  body: readonly Solid[] = [],
  cylinderRadius?: number,
): Section | undefined {
  const shape = body[0]?.shape
  if (shape?.type !== 'hull' || body.length < 3) return
  const radii = shape.points.map(([x, , z]) => Math.hypot(x, z))
  const outer = Math.max(...radii)
  const scale =
    cylinderRadius === undefined ? Math.cos(Math.PI / body.length) : cylinderRadius / outer
  return {
    radius: cylinderRadius ?? outer,
    bore: Math.min(...radii) * scale,
    halfHeight: Math.max(...shape.points.map(([, y]) => Math.abs(y))),
  }
}

/** One continuous profile, including the inward-facing wall. Leave the
 * closing vertex halfway down that wall so both normals agree at the join. */
export function tube({ bore, radius, halfHeight: h }: Section, bevel: number, segments = 64) {
  const b = Math.min(bevel, h * 0.45, (radius - bore) * 0.25)
  const section = [
    [bore, 0],
    [bore, -h + b],
    [bore + b, -h],
    [radius - b, -h],
    [radius, -h + b],
    [radius, h - b],
    [radius - b, h],
    [bore + b, h],
    [bore, h - b],
    [bore, 0],
  ]
  return new T.LatheGeometry(
    section.map(([x, y]) => new T.Vector2(x, y)),
    segments,
  )
}

/** Two-colour cut film. Sweep the ends of each sector across the radius
 * like iris blades. Separate cutouts show real clear stock between them.
 * Reverse the angular advance on the back to register the two faces. */
function film(inside: number, outside: number, height: number) {
  const gold: T.BufferGeometry[] = []
  const black: T.BufferGeometry[] = []
  const pitch = Math.PI / 4
  // At an unusually wide bore the artwork can be only a few mm across.
  // Limit the sweep so each blade's straight edge stays outside its inner arc.
  const sweep = Math.min(0.19, (outside - inside) / (2 * outside))
  function band(ink: T.BufferGeometry[], start: number, end: number, angle = 0, arc = 2 * Math.PI) {
    const steps = Math.ceil((arc * 64) / Math.PI)
    for (const side of [-1, 1]) {
      const strip = new T.PlaneGeometry(1, 1, steps)
      const { position, normal, uv } = strip.attributes
      for (let i = 0; i < position.count; i++) {
        const t = start + (end - start) * uv.getY(i)
        const r = inside + (outside - inside) * t
        const u = side === 1 ? uv.getX(i) : 1 - uv.getX(i)
        const a = angle + arc * u + sweep * t
        position.setXYZ(i, r * Math.cos(a), side * height, r * Math.sin(a))
        normal.setXYZ(i, 0, side, 0)
      }
      ink.push(strip)
    }
  }
  band(black, 0.04, 0.08)
  band(gold, 0.08, 0.21)
  band(black, 0.21, 0.24)
  band(black, 0.86, 0.89)
  for (let i = 0; i < 8; i++) {
    const angle = i * pitch
    band(gold, 0.24, 0.79, angle, 0.69 * pitch)
    band(black, 0.24, 0.79, angle + 0.69 * pitch, 0.12 * pitch)
    band(gold, 0.89, 0.96, angle, 0.81 * pitch)
    for (let tick = 0; tick < 3; tick++) {
      band(black, 0.89, 0.96, angle + (0.84 + tick * 0.055) * pitch, 0.03 * pitch)
    }
  }
  return { gold: mergeGeometries(gold), black: mergeGeometries(black) }
}

export function hatch({ bore, radius, halfHeight }: Section) {
  // The contact envelope includes tape. Beneath it is a 19 in OD sheet,
  // 3/16 in thick. Preserve these proportions when dimensions are edited.
  const sheetRadius = (radius * 19) / 19.25
  const sheetHalf = (halfHeight * 0.1875) / 0.44
  // About an inch of tape folds onto each face. Keep the bore visible even
  // on an edited panel with a much narrower annulus.
  const lip = sheetRadius - Math.min(radius / 9.625, (sheetRadius - bore) * 0.4)
  return {
    sheet: tube({ bore, radius: sheetRadius, halfHeight: sheetHalf }, sheetHalf * 0.15, 96),
    tape: tube({ bore: lip, radius, halfHeight }, halfHeight * 0.24, 96),
    ...film(bore, lip, sheetHalf * 1.04),
  }
}
