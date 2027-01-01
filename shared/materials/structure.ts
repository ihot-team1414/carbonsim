// Bulk properties for beam flexure. Surface contact and local indentation stay in
// the material catalog. See docs/kickoff/structure.md for sources and limitations.
import type { MaterialId } from './index'

export type StructuralMaterial = {
  /** Young's modulus E and shear modulus G, Pa. */
  young: number
  shear: number
  /** kg/m³ */
  density: number
  /** Nominal onset of permanent set and failure, Pa. Neither is a design allowable. */
  yieldStress: number
  ultimateStress: number
}

type Stock = StructuralMaterial & { name: string; surface: MaterialId; source: string }

// Estimate the missing modulus for isotropic stock only.
function shear(young: number, poisson: number) {
  return young / (2 * (1 + poisson))
}

export const structuralMaterials = {
  polycarbonate: {
    name: 'Solid polycarbonate',
    surface: 'polycarbonate',
    young: 2.3e9,
    shear: shear(2.3e9, 0.37),
    density: 1200,
    yieldStress: 62.5e6,
    ultimateStress: 65e6,
    source: 'Palram PALSUN solid sheet, tensile yield and break. Estimated shear modulus.',
  },
  aluminum6061: {
    name: '6061-T6 aluminum',
    surface: 'aluminum',
    young: 68.3e9,
    shear: shear(68.3e9, 0.33),
    density: 2700,
    yieldStress: 276e6,
    ultimateStress: 310e6,
    source: 'Kaiser Aluminum Soft Alloy Tube & Pipe, 6061-T6 typical. Estimated shear modulus.',
  },
  aluminum6063: {
    name: '6063-T6 aluminum',
    surface: 'aluminum',
    young: 69e9,
    shear: shear(69e9, 0.33),
    density: 2700,
    yieldStress: 215e6,
    ultimateStress: 240e6,
    source: 'Kaiser Aluminum Tube & Pipe 6063-T6 typical. Estimated shear modulus.',
  },
  aluminum5052: {
    name: '5052-H32 aluminum',
    surface: 'aluminum',
    young: 70e9,
    shear: 25.9e9,
    density: 2680,
    yieldStress: 195e6,
    ultimateStress: 230e6,
    source: 'Kaiser 5052-H32 tube. Aluminum Association density and Thomasnet shear modulus.',
  },
  aluminum7075: {
    name: '7075-T6 aluminum',
    surface: 'aluminum',
    young: 71e9,
    shear: shear(71e9, 0.33),
    density: 2800,
    yieldStress: 503e6,
    ultimateStress: 572e6,
    source: 'Kaiser Aluminum Tube & Pipe 7075-T6 typical. Estimated shear modulus.',
  },
  steel: {
    name: 'A36 steel plate',
    surface: 'steel',
    young: 210e9,
    shear: 81e9,
    density: 7850,
    yieldStress: 248e6,
    ultimateStress: 400e6,
    source: 'SSAB A36 plate strength minima. Nominal structural steel elasticity and density.',
  },
  acrylic: {
    name: 'Extruded acrylic',
    surface: 'acrylic',
    young: 3.38e9,
    shear: shear(3.38e9, 0.35),
    density: 1190,
    yieldStress: 76e6,
    ultimateStress: 76e6,
    source: 'Plaskolite OPTIX tensile data. Estimated shear modulus. Assumed brittle fracture.',
  },
  hdpe: {
    name: 'HDPE sheet',
    surface: 'hdpe',
    young: 1.76e9,
    shear: shear(1.76e9, 0.45),
    density: 955,
    yieldStress: 28.3e6,
    ultimateStress: 31e6,
    source: 'King StarBoard tensile data. Estimated shear modulus and failure threshold.',
  },
  uhmw: {
    name: 'Virgin UHMW polyethylene',
    surface: 'uhmw',
    young: 0.75e9,
    shear: shear(0.75e9, 0.46),
    density: 930,
    yieldStress: 19e6,
    ultimateStress: 40e6,
    source: 'MCAM TIVAR 1000 ISO data. Estimated shear modulus and ASTM-based failure threshold.',
  },
  acetal: {
    name: 'Acetal copolymer',
    surface: 'acetal',
    young: 3e9,
    shear: shear(3e9, 0.35),
    density: 1410,
    yieldStress: 66e6,
    ultimateStress: 73e6,
    source: 'MCAM Acetron GP POM-C ISO data. Estimated shear modulus and failure threshold.',
  },
  douglasFir: {
    name: 'Clear coast Douglas-fir along grain',
    surface: 'plywood',
    young: 13.4e9,
    shear: 0.064 * 13.4e9,
    density: 538,
    yieldStress: 49.9e6,
    ultimateStress: 85e6,
    source: 'USDA Wood Handbook ch. 5, 12% moisture. Crushing and bending proxies for strength.',
  },
  plywood: {
    name: 'Douglas-fir plywood',
    surface: 'plywood',
    young: 7.45e9,
    shear: 0.5e9,
    density: 530,
    yieldStress: 39.3e6,
    ultimateStress: 41.37e6,
    source: 'USDA Wood Handbook table 12–2, bending limits. Estimated density and shear modulus.',
  },
} satisfies Record<string, Stock>

/** Centred section normal to local +X. All lengths are in metres. */
export type Section = {
  /** Net area, m². */
  area: number
  /** Centroidal second moments about Y (∫z² dA) and Z (∫y² dA), m⁴. */
  iy: number
  iz: number
  /** Saint-Venant torsion constant J for stiffness GJ, m⁴. */
  torsion: number
  /** Positive extreme fibre distances from the centroid, m. */
  y: number
  z: number
  shape?: 'round' | 'rectangle'
  /** Elastic torsional section modulus for nominal |torque| / modulus, m³. */
  torsionModulus?: number
}

function checkDimensions(height: number, width: number, wall?: number) {
  if (!(Number.isFinite(height) && height > 0 && Number.isFinite(width) && width > 0)) {
    throw new RangeError('Section dimensions must be finite and positive in metres')
  }
  if (
    wall !== undefined &&
    !(Number.isFinite(wall) && wall > 0 && wall < Math.min(height, width) / 2)
  ) {
    throw new RangeError('Wall must be positive and leave an opening. Omit it for a solid section.')
  }
}

// Even finite inputs can underflow or overflow a fourth power.
function checked(section: Required<Section>) {
  const { area, iy, iz, torsion, torsionModulus } = section
  if (![area, iy, iz, torsion, torsionModulus].every((v) => Number.isFinite(v) && v > 0)) {
    throw new RangeError('Section properties are outside the representable range')
  }
  return section
}

// Saint-Venant solution for a solid rectangle, long side a, short side b.
// 32 odd harmonics suffice for the square and converge faster for thin strips.
function solidTorsion(a: number, b: number) {
  let twistSum = 0
  let stressSum = 0
  for (let n = 1; n < 64; n += 2) {
    const angle = (n * Math.PI * a) / (2 * b)
    twistSum += Math.tanh(angle) / n ** 5
    stressSum += 1 / (n ** 2 * Math.cosh(angle))
  }
  const torsion = ((a * b ** 3) / 3) * (1 - (192 * b * twistSum) / (Math.PI ** 5 * a))
  const torsionModulus = torsion / (b * (1 - (8 * stressSum) / Math.PI ** 2))
  return { torsion, torsionModulus }
}

// Sum two full-width flanges and the two webs between them. This is the
// outer minus inner second moment without cancellation for very thin walls.
function boxMoment(depth: number, breadth: number, wall: number) {
  const clear = breadth - 2 * wall
  return (wall / 6) * (depth ** 3 + clear * (3 * (depth - wall) ** 2 + wall ** 2))
}

/** Solid bar or plate strip. Supply a uniform wall for a closed, sharp-cornered box. */
export function rectangle(heightY: number, widthZ: number, wall?: number): Required<Section> {
  const h = heightY
  const w = widthZ
  checkDimensions(h, w, wall)
  const solid = solidTorsion(Math.max(h, w), Math.min(h, w))
  const outer = { shape: 'rectangle' as const, y: h / 2, z: w / 2 }
  if (wall === undefined) {
    return checked({
      ...outer,
      area: h * w,
      iy: (h * w ** 3) / 12,
      iz: (w * h ** 3) / 12,
      ...solid,
    })
  }

  // Thin closed wall, EN 10210-2 §A.3 with zero corner radius. The
  // approximation can exceed solid stiffness for a nearly filled section.
  const midArea = (h - wall) * (w - wall)
  const perimeter = 2 * (h + w - 2 * wall)
  const arm = (2 * midArea) / perimeter
  const torsion = Math.min(solid.torsion, perimeter * wall * (arm ** 2 + wall ** 2 / 3))
  return checked({
    ...outer,
    area: perimeter * wall,
    iy: boxMoment(w, h, wall),
    iz: boxMoment(h, w, wall),
    torsion,
    torsionModulus: torsion / (arm + wall),
  })
}

/** Solid rod or a concentric circular tube, specified by outside diameter. */
export function roundSection(diameter: number, wall?: number): Required<Section> {
  checkDimensions(diameter, diameter, wall)
  const radius = diameter / 2
  const thickness = wall ?? radius
  const inner = radius - thickness
  const area = Math.PI * thickness * (radius + inner)
  const moment = (area * (radius ** 2 + inner ** 2)) / 4
  return checked({
    shape: 'round',
    y: radius,
    z: radius,
    area,
    iy: moment,
    iz: moment,
    torsion: 2 * moment,
    torsionModulus: (2 * moment) / radius,
  })
}

// WestCoast Products plain stock, nominal inches in the names only.
// Y × Z × wall for boxes, outside diameter × wall for round tubes.
const inch = 0.0254
export const frcTubes = {
  '1x1x1/16': rectangle(inch, inch, inch / 16),
  '1x1x1/8': rectangle(inch, inch, inch / 8),
  '1.5x1.5x1/16': rectangle(1.5 * inch, 1.5 * inch, inch / 16),
  '1.5x1.5x1/8': rectangle(1.5 * inch, 1.5 * inch, inch / 8),
  '2x1x1/16': rectangle(2 * inch, inch, inch / 16),
  '2x1x3/32': rectangle(2 * inch, inch, (3 * inch) / 32),
  '2x1x1/8': rectangle(2 * inch, inch, inch / 8),
  '2x2x1/16': rectangle(2 * inch, 2 * inch, inch / 16),
  '2x2x1/8': rectangle(2 * inch, 2 * inch, inch / 8),
  'round0.75x1/16': roundSection(0.75 * inch, inch / 16),
  'round1x1/16': roundSection(inch, inch / 16),
  'round1.25x1/16': roundSection(1.25 * inch, inch / 16),
}
